import html
import re
from typing import Any

_WHITESPACE_RE = re.compile(r"\s+")
_ZERO_WIDTH_RE = re.compile(r"[\u200b\u200c\u200d\ufeff]")
_VTT_TIME_RE = re.compile(
    r"(?:(\d{1,2}):)?(\d{2}):(\d{2})[.,](\d{3})\s*-->\s*(?:(\d{1,2}):)?(\d{2}):(\d{2})[.,](\d{3})"
)
_VTT_TAG_RE = re.compile(r"<[^>]+>")


def clean_text(raw: str) -> str:
    text = html.unescape(raw)
    text = _ZERO_WIDTH_RE.sub("", text)
    text = text.replace("\r", " ").replace("\n", " ")
    text = _WHITESPACE_RE.sub(" ", text).strip()
    return text


def _enforce_non_overlapping_words(
    words: list[dict[str, Any]],
    seg_start: float,
    seg_end: float,
) -> list[dict[str, Any]]:
    """Guarantee monotonic, non-overlapping word bounds strictly within [seg_start, seg_end]."""
    if not words:
        return []

    safe_seg_start = round(max(0.0, seg_start), 3)
    safe_seg_end = round(max(safe_seg_start, seg_end), 3)

    normalized: list[dict[str, Any]] = []
    prev_start = safe_seg_start
    for w in words:
        w_start = round(min(max(float(w["start"]), prev_start), safe_seg_end), 3)
        w_end = round(min(max(float(w["end"]), w_start), safe_seg_end), 3)
        normalized.append({"word": w["word"], "start": w_start, "end": w_end})
        prev_start = w_start

    # Strictly trim each word's end so it never exceeds the next word's start
    for idx in range(len(normalized) - 1):
        next_start = normalized[idx + 1]["start"]
        if normalized[idx]["end"] > next_start:
            normalized[idx]["end"] = next_start
        if normalized[idx]["end"] < normalized[idx]["start"]:
            normalized[idx]["end"] = normalized[idx]["start"]

    # Clamp final word end cleanly to seg_end
    normalized[-1]["end"] = round(
        min(max(normalized[-1]["end"], normalized[-1]["start"]), safe_seg_end), 3
    )
    return normalized


def split_words_proportionally(
    text: str,
    start: float,
    end: float,
) -> list[dict[str, Any]]:
    """Divide [start, end] across words proportionally to each word's character length."""
    tokens = [tok for tok in clean_text(text).split(" ") if tok]
    if not tokens:
        return []

    safe_start = round(max(0.0, start), 3)
    safe_end = round(max(safe_start, end), 3)
    total_duration = safe_end - safe_start

    if len(tokens) == 1:
        return [{"word": tokens[0], "start": safe_start, "end": safe_end}]

    weights = [max(len(tok), 1) for tok in tokens]
    total_weight = sum(weights)

    words: list[dict[str, Any]] = []
    elapsed_weight = 0
    for idx, (tok, weight) in enumerate(zip(tokens, weights)):
        w_start = safe_start + (total_duration * (elapsed_weight / total_weight))
        elapsed_weight += weight
        if idx == len(tokens) - 1:
            w_end = safe_end
        else:
            w_end = safe_start + (total_duration * (elapsed_weight / total_weight))

        w_start_r = round(w_start, 3)
        w_end_r = round(max(w_start_r, w_end), 3)
        words.append({"word": tok, "start": w_start_r, "end": w_end_r})

    return _enforce_non_overlapping_words(words, safe_start, safe_end)


def _extract_word_timings(
    segs: list[dict[str, Any]],
    seg_start: float,
    seg_end: float,
    full_text: str,
) -> list[dict[str, Any]]:
    """
    Extract exact per-word timings (tStartMs + tOffsetMs) from json3 segs whenever
    available, strictly clamping overlaps, or fall back to proportional splitting.
    """
    non_empty_segs: list[tuple[str, float | None]] = []
    has_word_offsets = False

    for seg in segs:
        if not isinstance(seg, dict):
            continue
        raw_utf8 = seg.get("utf8")
        if not isinstance(raw_utf8, str):
            continue
        cleaned = clean_text(raw_utf8)
        if not cleaned:
            continue

        offset_ms = seg.get("tOffsetMs")
        offset_sec: float | None = None
        if isinstance(offset_ms, (int, float)) and offset_ms >= 0:
            offset_sec = float(offset_ms) / 1000.0
            if offset_sec > 0 or len(non_empty_segs) > 0:
                has_word_offsets = True

        non_empty_segs.append((cleaned, offset_sec))

    if not non_empty_segs:
        return split_words_proportionally(full_text, seg_start, seg_end)

    # Fallback when json3 only has phrase-level timestamps (no tOffsetMs offsets)
    if not has_word_offsets or len(non_empty_segs) == 1:
        return split_words_proportionally(full_text, seg_start, seg_end)

    # Build monotonic real word timestamps from (seg_start + tOffsetMs), clamped to seg_end
    chunk_starts: list[float] = []
    for idx, (_chunk_text, offset_sec) in enumerate(non_empty_segs):
        if offset_sec is not None:
            candidate = seg_start + offset_sec
        elif idx == 0:
            candidate = seg_start
        else:
            candidate = chunk_starts[-1]

        if chunk_starts and candidate < chunk_starts[-1]:
            candidate = chunk_starts[-1]
        chunk_starts.append(round(min(candidate, seg_end), 3))

    words: list[dict[str, Any]] = []
    for idx, (chunk_text, _offset_sec) in enumerate(non_empty_segs):
        c_start = chunk_starts[idx]
        if idx + 1 < len(non_empty_segs):
            c_end = max(c_start, chunk_starts[idx + 1])
        else:
            c_end = max(c_start, seg_end)

        chunk_words = split_words_proportionally(chunk_text, c_start, c_end)
        words.extend(chunk_words)

    if not words:
        return split_words_proportionally(full_text, seg_start, seg_end)

    return _enforce_non_overlapping_words(words, seg_start, seg_end)


def parse_json3_transcript(payload: dict[str, Any]) -> list[dict[str, Any]]:
    """
    Parse a YouTube json3 subtitle payload into normalized transcript segments.
    Always trims segment.end <= next_segment.start and word.end <= next_word.start
    to eliminate classic YouTube AUTO rolling-caption overlap.
    """
    raw_events = payload.get("events")
    if not isinstance(raw_events, list):
        return []

    # First pass: collect valid text-bearing events with raw start/duration
    preliminary: list[dict[str, Any]] = []
    for event in raw_events:
        if not isinstance(event, dict):
            continue
        segs = event.get("segs")
        if not isinstance(segs, list) or not segs:
            continue

        start_ms = event.get("tStartMs")
        if not isinstance(start_ms, (int, float)) or start_ms < 0:
            continue

        combined_raw = "".join(
            seg.get("utf8", "") for seg in segs if isinstance(seg, dict)
        )
        text = clean_text(combined_raw)
        if not text:
            continue

        duration_ms = event.get("dDurationMs")
        start_sec = float(start_ms) / 1000.0
        raw_end_sec: float | None = None
        if isinstance(duration_ms, (int, float)) and duration_ms > 0:
            raw_end_sec = start_sec + (float(duration_ms) / 1000.0)

        max_offset_sec = 0.0
        for seg in segs:
            if isinstance(seg, dict) and clean_text(str(seg.get("utf8", ""))):
                off = seg.get("tOffsetMs")
                if isinstance(off, (int, float)) and off > 0:
                    max_offset_sec = max(max_offset_sec, float(off) / 1000.0)

        is_append = bool(event.get("aAppend"))
        if (
            is_append
            and preliminary
            and (start_sec - preliminary[-1]["start"]) <= 2.5
            and not preliminary[-1]["text"].endswith((".", "!", "?"))
        ):
            prev = preliminary[-1]
            delta_ms = max(0.0, (start_sec - prev["start"]) * 1000.0)
            shifted_segs: list[dict[str, Any]] = []
            for seg in segs:
                if not isinstance(seg, dict):
                    continue
                seg_copy = dict(seg)
                base_off = seg_copy.get("tOffsetMs")
                off_val = float(base_off) if isinstance(base_off, (int, float)) and base_off >= 0 else 0.0
                seg_copy["tOffsetMs"] = int(round(delta_ms + off_val))
                shifted_segs.append(seg_copy)
            prev["text"] = clean_text(f'{prev["text"]} {text}')
            prev["segs"] = [*prev["segs"], *shifted_segs]
            if raw_end_sec is not None:
                prev["raw_end"] = max(prev["raw_end"] or raw_end_sec, raw_end_sec)
            prev["max_offset"] = max(prev["max_offset"], (delta_ms / 1000.0) + max_offset_sec)
            continue

        preliminary.append(
            {
                "start": start_sec,
                "raw_end": raw_end_sec,
                "max_offset": max_offset_sec,
                "text": text,
                "segs": segs,
            }
        )

    if not preliminary:
        return []

    preliminary.sort(key=lambda item: item["start"])

    # Second pass: strictly clamp segment.end <= next_segment.start and compute word timings
    segments: list[dict[str, Any]] = []
    for idx, item in enumerate(preliminary):
        start = round(item["start"], 3)
        raw_end = item["raw_end"]
        next_start = (
            round(preliminary[idx + 1]["start"], 3)
            if idx + 1 < len(preliminary)
            else None
        )

        if raw_end is not None:
            end = round(raw_end, 3)
        elif next_start is not None and next_start > start:
            end = round(min(next_start, start + 6.0), 3)
        else:
            end = round(start + max(item["max_offset"] + 0.5, 2.5), 3)

        # Strict non-overlap clamp: segment.end must never exceed next_segment.start
        if next_start is not None and next_start > start:
            end = min(end, next_start)
            end = round(max(end, start), 3)
        else:
            end = round(max(end, start + 0.2), 3)

        words = _extract_word_timings(
            segs=item["segs"],
            seg_start=start,
            seg_end=end,
            full_text=item["text"],
        )

        segments.append(
            {
                "id": len(segments) + 1,
                "start": start,
                "end": end,
                "text": item["text"],
                "translation": None,
                "words": words,
            }
        )

    return segments


def normalize_transcript_snippets(
    snippets: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """
    Normalize flat transcript cues ({text, start, duration}) — such as those returned
    by youtube-transcript-api — into LingoTube segments with proportional word timings.
    """
    preliminary: list[dict[str, Any]] = []
    for item in snippets:
        if not isinstance(item, dict):
            continue
        text = clean_text(str(item.get("text") or ""))
        if not text:
            continue
        raw_start = item.get("start")
        if not isinstance(raw_start, (int, float)) or raw_start < 0:
            continue
        raw_duration = item.get("duration")
        duration = (
            float(raw_duration)
            if isinstance(raw_duration, (int, float)) and raw_duration > 0
            else None
        )
        preliminary.append(
            {
                "start": float(raw_start),
                "raw_end": float(raw_start) + duration if duration is not None else None,
                "text": text,
            }
        )

    if not preliminary:
        return []

    preliminary.sort(key=lambda entry: entry["start"])

    segments: list[dict[str, Any]] = []
    for idx, entry in enumerate(preliminary):
        start = round(entry["start"], 3)
        raw_end = entry["raw_end"]
        next_start = (
            round(preliminary[idx + 1]["start"], 3)
            if idx + 1 < len(preliminary)
            else None
        )

        if raw_end is not None:
            end = round(raw_end, 3)
        elif next_start is not None and next_start > start:
            end = round(min(next_start, start + 6.0), 3)
        else:
            end = round(start + 2.5, 3)

        if next_start is not None and next_start > start:
            end = min(end, next_start)
            end = round(max(end, start), 3)
        else:
            end = round(max(end, start + 0.2), 3)

        words = split_words_proportionally(entry["text"], start, end)

        segments.append(
            {
                "id": len(segments) + 1,
                "start": start,
                "end": end,
                "text": entry["text"],
                "translation": None,
                "words": words,
            }
        )

    return segments


def _vtt_parts_to_seconds(h: str | None, m: str, s: str, ms: str) -> float:
    hours = int(h) if h else 0
    return round(hours * 3600 + int(m) * 60 + int(s) + int(ms) / 1000.0, 3)


def parse_vtt_transcript(vtt_text: str) -> list[dict[str, Any]]:
    """
    Fallback parser for WebVTT (.vtt) subtitles when YouTube does not expose json3.
    Produces non-overlapping normalized segments with proportional word timings.
    """
    if not vtt_text or not vtt_text.strip():
        return []

    blocks = re.split(r"\r?\n\s*\r?\n", vtt_text.strip())
    snippets: list[dict[str, Any]] = []
    for block in blocks:
        lines = [line.strip() for line in block.splitlines() if line.strip()]
        if not lines:
            continue

        time_idx = -1
        match = None
        for idx, line in enumerate(lines):
            m = _VTT_TIME_RE.search(line)
            if m:
                time_idx = idx
                match = m
                break
        if match is None or time_idx + 1 >= len(lines):
            continue

        start_sec = _vtt_parts_to_seconds(match.group(1), match.group(2), match.group(3), match.group(4))
        end_sec = _vtt_parts_to_seconds(match.group(5), match.group(6), match.group(7), match.group(8))
        raw_text = " ".join(lines[time_idx + 1 :])
        cleaned = clean_text(_VTT_TAG_RE.sub("", raw_text))
        if not cleaned:
            continue

        # Deduplicate consecutive identical cues common in rolling WebVTT captions
        if snippets and snippets[-1]["text"] == cleaned and abs(snippets[-1]["start"] - start_sec) < 0.5:
            continue

        snippets.append(
            {
                "text": cleaned,
                "start": start_sec,
                "duration": max(0.2, round(end_sec - start_sec, 3)),
            }
        )

    return normalize_transcript_snippets(snippets)


def attach_translations(
    segments: list[dict[str, Any]],
    translation_segments: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """Align translated subtitle segments onto primary segments by temporal overlap."""
    if not segments or not translation_segments:
        return segments

    assigned: list[list[str]] = [[] for _ in segments]

    for t_seg in translation_segments:
        t_start = t_seg["start"]
        t_end = t_seg["end"]
        t_text = t_seg["text"]
        if not t_text:
            continue

        best_idx = -1
        best_overlap = 0.0
        for idx, p_seg in enumerate(segments):
            overlap = min(p_seg["end"], t_end) - max(p_seg["start"], t_start)
            if overlap > best_overlap:
                best_overlap = overlap
                best_idx = idx

        if best_idx != -1:
            assigned[best_idx].append(t_text)

    for idx, p_seg in enumerate(segments):
        if assigned[idx]:
            p_seg["translation"] = clean_text(" ".join(assigned[idx]))
            continue

        # Fallback: check if a single longer translation cue spans this segment's midpoint
        midpoint = (p_seg["start"] + p_seg["end"]) / 2.0
        for t_seg in translation_segments:
            if t_seg["start"] <= midpoint <= t_seg["end"]:
                p_seg["translation"] = t_seg["text"]
                break

    return segments
