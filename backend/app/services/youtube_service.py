from http.cookiejar import MozillaCookieJar
import json
import os
from pathlib import Path
import re
import time
from typing import Any
from urllib.parse import parse_qs, quote, urlparse
import urllib.request

from dotenv import dotenv_values
import requests
import yt_dlp

from app.database import (
    get_cached_transcript,
    get_video_progress,
    get_video_sync_offset,
    save_cached_transcript,
    touch_video_history,
)
from app.services.transcript_parser import (
    attach_translations,
    normalize_transcript_snippets,
    parse_json3_transcript,
    parse_vtt_transcript,
)

BACKEND_DIR = Path(__file__).resolve().parent.parent.parent
ROOT_DIR = BACKEND_DIR.parent

_YOUTUBE_ID_RE = re.compile(r"^[A-Za-z0-9_-]{11}$")
# Matches standard ANSI CSI escape sequences and stray SGR codes like [0;31m / [0m
_ANSI_ESCAPE_RE = re.compile(
    r"\x1b\[[0-9;?]*[ -/]*[@-~]|\[(?:\d{1,3}(?:;\d{1,3})*)m"
)
_YTDLP_PREFIX_RE = re.compile(r"^(?:ERROR:\s*)?(?:\[youtube\]\s*[A-Za-z0-9_-]{11}:\s*)?", re.IGNORECASE)

_VALID_BROWSERS = {
    "brave",
    "chrome",
    "chromium",
    "edge",
    "firefox",
    "opera",
    "safari",
    "vivaldi",
    "whale",
}


class VideoExtractionError(Exception):
    """Raised when video metadata or subtitles cannot be extracted."""


class TranscriptNotAvailableError(Exception):
    """Raised when no usable subtitles exist for the video."""


def strip_ansi(text: str) -> str:
    """Remove terminal ANSI escape sequences and normalize whitespace."""
    cleaned = _ANSI_ESCAPE_RE.sub("", text)
    cleaned = cleaned.replace("\r", " ").strip()
    return re.sub(r"[ \t]{2,}", " ", cleaned)


def _read_env_value(key: str) -> str:
    """Read config dynamically from backend/.env, root .env, or process environment."""
    for env_path in (BACKEND_DIR / ".env", ROOT_DIR / ".env"):
        if env_path.is_file():
            values = dotenv_values(env_path)
            raw = values.get(key)
            if isinstance(raw, str) and raw.strip():
                return raw.strip()
    return (os.getenv(key) or "").strip()


def _resolve_cookie_file(raw_path: str) -> Path:
    candidate = Path(raw_path).expanduser()
    if candidate.is_absolute():
        return candidate
    backend_candidate = BACKEND_DIR / candidate
    if backend_candidate.is_file():
        return backend_candidate
    root_candidate = ROOT_DIR / candidate
    if root_candidate.is_file():
        return root_candidate
    return backend_candidate


def _parse_cookies_browser(raw_value: str) -> tuple[str, ...]:
    """
    Parse YTDLP_COOKIES_BROWSER values such as 'chrome', 'firefox', or 'chrome:Default'
    into the tuple expected by yt-dlp's cookiesfrombrowser option.
    """
    parts = [p.strip() for p in raw_value.split(":", 1)]
    browser = parts[0].lower()
    if browser not in _VALID_BROWSERS:
        valid_str = ", ".join(sorted(_VALID_BROWSERS))
        raise VideoExtractionError(
            f"El valor de YTDLP_COOKIES_BROWSER ('{raw_value}') no es válido. "
            f"Usa uno de estos navegadores: {valid_str}."
        )
    if len(parts) == 2 and parts[1]:
        return (browser, parts[1])
    return (browser,)


def get_ytdlp_auth_config() -> tuple[Path | None, tuple[str, ...] | None]:
    """Return (cookie_file_path, cookies_from_browser_tuple) configured in .env."""
    raw_file = _read_env_value("YTDLP_COOKIES_FILE")
    if raw_file:
        resolved = _resolve_cookie_file(raw_file)
        if not resolved.is_file():
            raise VideoExtractionError(
                f"No se encontró el archivo de cookies configurado en YTDLP_COOKIES_FILE ({resolved}). "
                "Comprueba la ruta en backend/.env o exporta cookies.txt en formato Netscape."
            )
        return resolved, None

    raw_browser = _read_env_value("YTDLP_COOKIES_BROWSER")
    if raw_browser:
        return None, _parse_cookies_browser(raw_browser)

    return None, None


def format_extraction_error(raw_error: str, used_browser_cookies: bool = False) -> str:
    """Strip ANSI codes and translate technical YouTube/yt-dlp errors into actionable Spanish."""
    cleaned = strip_ansi(raw_error)
    lower = cleaned.lower()

    if (
        "sign in to confirm you're not a bot" in lower
        or "confirm you're not a bot" in lower
        or "confirm you’re not a bot" in lower
        or "use --cookies-from-browser" in lower
        or "not a bot" in lower
    ):
        return (
            "YouTube ha solicitado verificación de sesión para este vídeo (protección anti-bot).\n"
            "Para solucionarlo, configura tus cookies en backend/.env:\n"
            "• Opción recomendada en Windows: exporta tus cookies de YouTube a backend/cookies.txt y añade YTDLP_COOKIES_FILE=cookies.txt\n"
            "• Opción alternativa: añade YTDLP_COOKIES_BROWSER=firefox (o chrome, edge, brave) con sesión iniciada en YouTube."
        )

    if used_browser_cookies and (
        "cookie database" in lower
        or "could not copy" in lower
        or "dpapi" in lower
        or "could not find" in lower
        or "permission denied" in lower
    ):
        return (
            "No se pudieron leer las cookies del navegador configurado en YTDLP_COOKIES_BROWSER "
            "(en Windows, Chrome y Edge bloquean su base de datos mientras están abiertos).\n"
            "Cierra el navegador, prueba con YTDLP_COOKIES_BROWSER=firefox o exporta un archivo "
            "cookies.txt y configúralo con YTDLP_COOKIES_FILE=cookies.txt en backend/.env."
        )

    if "private video" in lower:
        return "Este vídeo es privado. Si tienes acceso con tu cuenta, configura tus cookies en backend/.env."

    if "members-only" in lower or "join this channel" in lower:
        return "Este vídeo es exclusivo para miembros del canal. Configura tus cookies de sesión en backend/.env si tienes acceso."

    if "sign in to confirm your age" in lower or "age-restricted" in lower:
        return "Este vídeo tiene restricción de edad. Configura YTDLP_COOKIES_FILE o YTDLP_COOKIES_BROWSER en backend/.env."

    if "video unavailable" in lower or "this video is not available" in lower:
        return "El vídeo no está disponible o fue eliminado de YouTube."

    concise = _YTDLP_PREFIX_RE.sub("", cleaned).strip()
    return f"No se pudo extraer el vídeo de YouTube: {concise}" if concise else "No se pudo extraer el vídeo de YouTube."


def extract_youtube_id(url: str) -> str | None:
    """Quickly extract an 11-char YouTube video ID locally when possible."""
    trimmed = url.strip()
    if _YOUTUBE_ID_RE.match(trimmed):
        return trimmed

    parsed = urlparse(trimmed)
    host = (parsed.hostname or "").lower()
    if host.startswith("www."):
        host = host[4:]
    if host.startswith("m."):
        host = host[2:]

    if host == "youtu.be":
        candidate = parsed.path.strip("/").split("/")[0]
        return candidate if _YOUTUBE_ID_RE.match(candidate) else None

    if host in {"youtube.com", "music.youtube.com", "youtube-nocookie.com"}:
        if parsed.path == "/watch":
            vid = parse_qs(parsed.query).get("v", [None])[0]
            return vid if vid and _YOUTUBE_ID_RE.match(vid) else None

        parts = [p for p in parsed.path.split("/") if p]
        if len(parts) >= 2 and parts[0] in {"shorts", "embed", "live", "v"}:
            candidate = parts[1]
            return candidate if _YOUTUBE_ID_RE.match(candidate) else None

    return None


def _base_lang(code: str | None) -> str | None:
    if not code:
        return None
    cleaned = code.strip().lower().replace("_", "-")
    if cleaned.endswith("-orig"):
        cleaned = cleaned[:-5]
    return cleaned.split("-")[0] or None


def _get_subtitle_format(formats: list[dict[str, Any]] | None) -> tuple[str, str] | None:
    """Return (url, ext) preferring json3, falling back to vtt when json3 is absent."""
    if not isinstance(formats, list):
        return None
    for preferred_ext in ("json3", "vtt"):
        for fmt in formats:
            if isinstance(fmt, dict) and fmt.get("ext") == preferred_ext and fmt.get("url"):
                return str(fmt["url"]), preferred_ext
    return None


def _get_json3_url(formats: list[dict[str, Any]] | None) -> str | None:
    found = _get_subtitle_format(formats)
    return found[0] if found is not None else None


def _find_matching_track(
    tracks: dict[str, Any],
    preferred_codes: list[str],
    allow_orig_suffix: bool = True,
) -> tuple[str, str, str] | None:
    """Return (lang_code, url, ext) for the first matching track."""
    if not isinstance(tracks, dict) or not tracks:
        return None

    lower_map = {k.lower(): k for k in tracks.keys()}

    # 1. Exact matches (including -orig if enabled)
    for code in preferred_codes:
        c = code.lower()
        candidates = [c]
        if allow_orig_suffix and not c.endswith("-orig"):
            candidates.insert(0, f"{c}-orig")
        for cand in candidates:
            actual_key = lower_map.get(cand)
            if actual_key:
                fmt = _get_subtitle_format(tracks.get(actual_key))
                if fmt:
                    return actual_key, fmt[0], fmt[1]

    # 2. Prefix / base-language matches (e.g., en -> en-US, es -> es-419)
    for code in preferred_codes:
        base = _base_lang(code)
        if not base:
            continue
        for actual_key, formats in tracks.items():
            key_lower = actual_key.lower()
            if not allow_orig_suffix and key_lower.endswith("-orig"):
                continue
            if _base_lang(actual_key) == base:
                fmt = _get_subtitle_format(formats)
                if fmt:
                    return actual_key, fmt[0], fmt[1]

    return None


def _detect_original_language(
    info: dict[str, Any],
    auto_captions: dict[str, Any],
) -> str | None:
    # YouTube automatic_captions marks the spoken original language with "-orig"
    for key in auto_captions.keys():
        if key.lower().endswith("-orig"):
            return key[:-5]

    lang = info.get("language")
    if isinstance(lang, str) and lang.strip():
        return lang.strip()

    return None


def _select_primary_track(
    info: dict[str, Any],
    subtitles: dict[str, Any],
    auto_captions: dict[str, Any],
) -> tuple[str, str, str, str] | None:
    """
    Pick the best primary subtitle track (json3 preferred, vtt fallback).
    Returns (lang_code, url, ext, source['manual'|'automatic']).
    """
    orig_lang = _detect_original_language(info, auto_captions)
    preferred: list[str] = []
    if orig_lang:
        preferred.append(orig_lang)
        base = _base_lang(orig_lang)
        if base and base not in preferred:
            preferred.append(base)

    # 1. Manual subtitles in the original language
    if preferred:
        match = _find_matching_track(subtitles, preferred, allow_orig_suffix=True)
        if match:
            return match[0], match[1], match[2], "manual"

    # 2. Automatic captions in the original language (preferring *-orig)
    if preferred:
        match = _find_matching_track(auto_captions, preferred, allow_orig_suffix=True)
        if match:
            return match[0], match[1], match[2], "automatic"

    # 3. Any manual subtitle (preferring first listed manual track over blind 'en' override)
    for key, formats in subtitles.items():
        fmt = _get_subtitle_format(formats)
        if fmt:
            return key, fmt[0], fmt[1], "manual"

    # 4. Any automatic caption (preferring *-orig, then English, then first available)
    for key, formats in auto_captions.items():
        if key.lower().endswith("-orig"):
            fmt = _get_subtitle_format(formats)
            if fmt:
                return key, fmt[0], fmt[1], "automatic"
    match = _find_matching_track(auto_captions, ["en"], allow_orig_suffix=True)
    if match:
        return match[0], match[1], match[2], "automatic"
    for key, formats in auto_captions.items():
        fmt = _get_subtitle_format(formats)
        if fmt:
            return key, fmt[0], fmt[1], "automatic"

    return None


def _select_translation_track(
    primary_lang: str,
    target_language: str,
    subtitles: dict[str, Any],
    auto_captions: dict[str, Any],
) -> tuple[str, str, str] | None:
    if not target_language:
        return None
    if _base_lang(primary_lang) == _base_lang(target_language):
        return None

    # Prefer manual subtitles in target language, then automatic translated captions
    match = _find_matching_track(subtitles, [target_language], allow_orig_suffix=False)
    if match:
        return match

    match = _find_matching_track(auto_captions, [target_language], allow_orig_suffix=False)
    if match:
        return match

    return None


def _fetch_subtitle_segments(
    ydl: yt_dlp.YoutubeDL,
    subtitle_url: str,
    subtitle_ext: str = "json3",
) -> list[dict[str, Any]]:
    response = ydl.urlopen(subtitle_url)
    try:
        raw_bytes = response.read()
    finally:
        response.close()
    decoded = raw_bytes.decode("utf-8", errors="replace")
    if subtitle_ext == "vtt":
        return parse_vtt_transcript(decoded)
    return parse_json3_transcript(json.loads(decoded))


def _collect_available_languages(
    subtitles: dict[str, Any],
    auto_captions: dict[str, Any],
) -> list[str]:
    seen: list[str] = []
    for source in (subtitles, auto_captions):
        if not isinstance(source, dict):
            continue
        for lang, formats in source.items():
            if _get_json3_url(formats) and lang not in seen:
                seen.append(lang)
    return seen


def _fetch_oembed_metadata(video_id: str) -> dict[str, Any]:
    """Fetch public title/channel/thumbnail from YouTube's official oEmbed endpoint."""
    watch_url = f"https://www.youtube.com/watch?v={video_id}"
    oembed_url = f"https://www.youtube.com/oembed?url={quote(watch_url, safe='')}&format=json"
    req = urllib.request.Request(
        oembed_url,
        headers={"User-Agent": "LingoTube/1.0"},
    )
    try:
        with urllib.request.urlopen(req, timeout=6) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        if isinstance(data, dict):
            return {
                "title": str(data.get("title") or f"Vídeo {video_id}"),
                "channel": data.get("author_name"),
                "thumbnail": data.get("thumbnail_url"),
            }
    except Exception:
        pass
    return {
        "title": f"Vídeo {video_id}",
        "channel": None,
        "thumbnail": f"https://i.ytimg.com/vi/{video_id}/hqdefault.jpg",
    }


class _SilentYtdlpLogger:
    def debug(self, _msg: str) -> None:
        pass

    def warning(self, _msg: str) -> None:
        pass

    def error(self, _msg: str) -> None:
        pass


def _build_ytdlp_opts(
    cookie_file: Path | None = None,
    cookies_browser: tuple[str, ...] | None = None,
    player_clients: list[str] | None = None,
) -> dict[str, Any]:
    opts: dict[str, Any] = {
        "quiet": True,
        "no_warnings": True,
        "no_color": True,
        "noplaylist": True,
        "skip_download": True,
        "writesubtitles": False,
        "writeautomaticsub": False,
        "extract_flat": False,
        "socket_timeout": 20,
        "logger": _SilentYtdlpLogger(),
    }
    if cookie_file is not None:
        opts["cookiefile"] = str(cookie_file)
    elif cookies_browser is not None:
        opts["cookiesfrombrowser"] = cookies_browser

    if player_clients:
        opts["extractor_args"] = {"youtube": {"player_client": player_clients}}
    return opts


def _extract_with_ytdlp(
    clean_url: str,
    local_id: str | None,
    norm_target: str,
    force_refresh: bool,
    ydl_opts: dict[str, Any],
) -> dict[str, Any]:
    with yt_dlp.YoutubeDL(ydl_opts) as ydl:
        info = ydl.extract_info(clean_url, download=False)
        if not isinstance(info, dict) or not info.get("id"):
            raise VideoExtractionError("No se pudieron obtener los metadatos del vídeo.")

        video_id = str(info["id"])
        canonical_url = str(
            info.get("webpage_url") or f"https://www.youtube.com/watch?v={video_id}"
        )
        title = str(info.get("title") or f"Vídeo {video_id}")
        channel = info.get("channel") or info.get("uploader")
        duration = float(info["duration"]) if info.get("duration") is not None else None
        thumbnail = info.get("thumbnail")

        # Second cache check in case the input URL couldn't be parsed locally
        if not force_refresh and video_id != local_id:
            cached = get_cached_transcript(video_id, norm_target)
            if cached is not None:
                touch_video_history(
                    cached["video_id"],
                    cached["url"],
                    cached["title"],
                    cached.get("language"),
                )
                cached["last_position_seconds"] = get_video_progress(cached["video_id"])
                cached["sync_offset_seconds"] = get_video_sync_offset(cached["video_id"])
                return cached

        subtitles = info.get("subtitles") or {}
        auto_captions = info.get("automatic_captions") or {}

        primary = _select_primary_track(info, subtitles, auto_captions)
        if primary is None:
            raise TranscriptNotAvailableError(
                "Este vídeo no tiene subtítulos manuales ni automáticos disponibles en formato json3 o vtt."
            )

        primary_lang_raw, primary_url, primary_ext, subtitle_source = primary
        primary_lang = (
            primary_lang_raw[:-5]
            if primary_lang_raw.lower().endswith("-orig")
            else primary_lang_raw
        )

        segments = _fetch_subtitle_segments(ydl, primary_url, primary_ext)
        if not segments:
            raise TranscriptNotAvailableError(
                "Los subtítulos extraídos del vídeo están vacíos o no contienen texto."
            )

        translation_language: str | None = None
        translation_track = _select_translation_track(
            primary_lang=primary_lang,
            target_language=norm_target,
            subtitles=subtitles,
            auto_captions=auto_captions,
        )
        if translation_track is not None:
            trans_lang_raw, trans_url, trans_ext = translation_track
            for attempt in range(2):
                try:
                    trans_segments = _fetch_subtitle_segments(ydl, trans_url, trans_ext)
                    if trans_segments:
                        attach_translations(segments, trans_segments)
                        translation_language = trans_lang_raw
                    break
                except Exception:
                    if attempt == 0:
                        time.sleep(0.6)
                    else:
                        # Keep primary transcript usable; Level 2 Gemini batch handles missing lines
                        translation_language = None

        available_languages = _collect_available_languages(subtitles, auto_captions)

        return {
            "video_id": video_id,
            "url": canonical_url,
            "title": title,
            "channel": channel,
            "duration": duration,
            "thumbnail": thumbnail,
            "language": primary_lang,
            "subtitle_source": subtitle_source,
            "translation_language": translation_language,
            "available_languages": available_languages,
            "cached": False,
            "last_position_seconds": get_video_progress(video_id),
            "sync_offset_seconds": get_video_sync_offset(video_id),
            "segments": segments,
        }


def _fetch_transcript_track_segments(
    session: requests.Session,
    track: Any,
) -> list[dict[str, Any]]:
    """
    Prefer YouTube's json3 payload (real per-word tOffsetMs timestamps) via the track URL;
    fall back cleanly to youtube-transcript-api's standard snippet fetch.
    """
    track_url = getattr(track, "_url", None)
    if isinstance(track_url, str) and track_url.startswith("http"):
        sep = "&" if "?" in track_url else "?"
        json3_url = track_url if "fmt=json3" in track_url else f"{track_url}{sep}fmt=json3"
        try:
            resp = session.get(json3_url, timeout=12)
            if resp.ok and resp.text.strip():
                payload = resp.json()
                parsed = parse_json3_transcript(payload)
                if parsed:
                    return parsed
        except Exception:
            pass

    raw_snippets = track.fetch().to_raw_data()
    return normalize_transcript_snippets(raw_snippets)


def _find_translatable_target_code(track: Any, norm_target: str) -> str | None:
    """Resolve an available translation language code (exact or base match) on a Transcript."""
    target_base = _base_lang(norm_target)
    if not target_base:
        return None
    trans_langs = getattr(track, "translation_languages", None) or []
    exact_match: str | None = None
    base_match: str | None = None
    for entry in trans_langs:
        code = getattr(entry, "language_code", None)
        if not isinstance(code, str) or not code.strip():
            continue
        if code.lower() == norm_target.lower():
            exact_match = code
            break
        if base_match is None and _base_lang(code) == target_base:
            base_match = code
    return exact_match or base_match


def _extract_with_transcript_api(
    video_id: str,
    norm_target: str,
    cookie_file: Path | None = None,
) -> dict[str, Any]:
    """Fallback transcript extractor using youtube-transcript-api (preferring json3) + oEmbed."""
    from youtube_transcript_api import YouTubeTranscriptApi

    session = requests.Session()
    if cookie_file is not None:
        jar = MozillaCookieJar(str(cookie_file))
        jar.load(ignore_discard=True, ignore_expires=True)
        session.cookies = jar  # type: ignore[assignment]

    api = YouTubeTranscriptApi(http_client=session)
    transcript_list = api.list(video_id)
    all_transcripts = list(transcript_list)
    if not all_transcripts:
        raise TranscriptNotAvailableError(
            "Este vídeo no tiene subtítulos manuales ni automáticos disponibles."
        )

    manual_tracks = [t for t in all_transcripts if not t.is_generated]
    auto_tracks = [t for t in all_transcripts if t.is_generated]

    # Prefer manual transcripts first, then automatic captions
    primary_track = manual_tracks[0] if manual_tracks else auto_tracks[0]
    subtitle_source = "automatic" if primary_track.is_generated else "manual"
    primary_lang = str(primary_track.language_code)

    segments = _fetch_transcript_track_segments(session, primary_track)
    if not segments:
        raise TranscriptNotAvailableError(
            "Los subtítulos extraídos del vídeo están vacíos o no contienen texto."
        )

    # Level 1 translation: prefer manual/existing track in target language, else YouTube auto-translate
    translation_language: str | None = None
    if norm_target and _base_lang(primary_lang) != _base_lang(norm_target):
        try:
            target_track = None
            for candidate in manual_tracks + auto_tracks:
                if _base_lang(candidate.language_code) == _base_lang(norm_target):
                    target_track = candidate
                    break

            trans_segments: list[dict[str, Any]] = []
            trans_lang_code: str | None = None

            if target_track is not None:
                trans_segments = _fetch_transcript_track_segments(session, target_track)
                trans_lang_code = str(target_track.language_code)
            elif getattr(primary_track, "is_translatable", False):
                matched_code = _find_translatable_target_code(primary_track, norm_target)
                if matched_code:
                    translated = primary_track.translate(matched_code)
                    trans_segments = _fetch_transcript_track_segments(session, translated)
                    trans_lang_code = matched_code

            if trans_segments and trans_lang_code:
                attach_translations(segments, trans_segments)
                translation_language = trans_lang_code
        except Exception:
            translation_language = None

    oembed = _fetch_oembed_metadata(video_id)
    canonical_url = f"https://www.youtube.com/watch?v={video_id}"
    available_languages: list[str] = []
    for t in all_transcripts:
        code = str(t.language_code)
        if code not in available_languages:
            available_languages.append(code)

    estimated_duration = segments[-1]["end"] if segments else None

    return {
        "video_id": video_id,
        "url": canonical_url,
        "title": oembed["title"],
        "channel": oembed["channel"],
        "duration": estimated_duration,
        "thumbnail": oembed["thumbnail"],
        "language": primary_lang,
        "subtitle_source": subtitle_source,
        "translation_language": translation_language,
        "available_languages": available_languages,
        "cached": False,
        "last_position_seconds": get_video_progress(video_id),
        "sync_offset_seconds": get_video_sync_offset(video_id),
        "segments": segments,
    }


def load_video_transcript(
    url: str,
    target_language: str = "es",
    force_refresh: bool = False,
) -> dict[str, Any]:
    clean_url = url.strip()
    norm_target = target_language.strip().lower() or "es"

    # Layer 0: Fast cache lookup using locally parsed YouTube ID (avoids any network call)
    local_id = extract_youtube_id(clean_url)
    if local_id and not force_refresh:
        cached = get_cached_transcript(local_id, norm_target)
        if cached is not None:
            touch_video_history(
                cached["video_id"],
                cached["url"],
                cached["title"],
                cached.get("language"),
            )
            cached["last_position_seconds"] = get_video_progress(cached["video_id"])
            cached["sync_offset_seconds"] = get_video_sync_offset(cached["video_id"])
            return cached

    cookie_file, cookies_browser = get_ytdlp_auth_config()
    has_auth = cookie_file is not None or cookies_browser is not None

    # Build ordered yt-dlp attempts:
    # 1) Default client (with cookies if configured in .env)
    # 2) Alternative YouTube player clients as automatic Plan B
    ytdlp_attempts: list[dict[str, Any]] = [
        _build_ytdlp_opts(
            cookie_file=cookie_file,
            cookies_browser=cookies_browser,
        )
    ]
    if has_auth:
        ytdlp_attempts.append(
            _build_ytdlp_opts(
                cookie_file=cookie_file,
                cookies_browser=cookies_browser,
                player_clients=["tv", "web_safari"],
            )
        )
    else:
        ytdlp_attempts.append(
            _build_ytdlp_opts(player_clients=["android_vr", "tv"])
        )

    last_error: str | None = None
    no_subtitles_error: TranscriptNotAvailableError | None = None

    for opts in ytdlp_attempts:
        try:
            result = _extract_with_ytdlp(
                clean_url=clean_url,
                local_id=local_id,
                norm_target=norm_target,
                force_refresh=force_refresh,
                ydl_opts=opts,
            )
            if not result.get("cached"):
                save_cached_transcript(result, target_language=norm_target)
                touch_video_history(
                    result["video_id"],
                    result["url"],
                    result["title"],
                    result.get("language"),
                )
            return result
        except TranscriptNotAvailableError as exc:
            no_subtitles_error = exc
            break
        except Exception as exc:
            last_error = str(exc)

    # Layer 3: Automatic Plan B via youtube-transcript-api when yt-dlp fails
    # (or when yt-dlp couldn't find json3 tracks) and we have a YouTube video_id
    if local_id:
        try:
            result = _extract_with_transcript_api(
                video_id=local_id,
                norm_target=norm_target,
                cookie_file=cookie_file,
            )
            save_cached_transcript(result, target_language=norm_target)
            touch_video_history(
                result["video_id"],
                result["url"],
                result["title"],
                result.get("language"),
            )
            return result
        except TranscriptNotAvailableError as exc:
            if no_subtitles_error is not None:
                raise no_subtitles_error from exc
            raise
        except Exception as fallback_exc:
            if no_subtitles_error is not None:
                raise no_subtitles_error from fallback_exc
            if not last_error:
                last_error = str(fallback_exc)

    if no_subtitles_error is not None:
        raise no_subtitles_error

    raise VideoExtractionError(
        format_extraction_error(
            last_error or "Error desconocido al extraer el vídeo.",
            used_browser_cookies=cookies_browser is not None,
        )
    )
