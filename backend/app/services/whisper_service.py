import importlib.util
import io
import os
from pathlib import Path
import subprocess
import tempfile
import threading
import time
from typing import Any, Literal

from dotenv import dotenv_values
import yt_dlp

from app.database import (
    get_cached_transcript,
    update_cached_whisper_transcript,
)
from app.services.transcript_parser import (
    _enforce_non_overlapping_words,
    attach_translations,
    clean_text,
    split_words_proportionally,
)
from app.services.youtube_service import (
    _SilentYtdlpLogger,
    format_extraction_error,
    get_ytdlp_auth_config,
)

BACKEND_DIR = Path(__file__).resolve().parent.parent.parent
ROOT_DIR = BACKEND_DIR.parent

WhisperStatusLiteral = Literal[
    "idle",
    "queued",
    "downloading_audio",
    "loading_model",
    "transcribing",
    "saving",
    "completed",
    "error",
    "unavailable",
]

_ACTIVE_STATUSES = {
    "queued",
    "downloading_audio",
    "loading_model",
    "transcribing",
    "saving",
}

_JOBS_LOCK = threading.Lock()
_JOBS: dict[str, dict[str, Any]] = {}

_MODEL_LOCK = threading.Lock()
_MODEL_CACHE: dict[tuple[str, str, str], Any] = {}


def is_faster_whisper_installed() -> bool:
    return importlib.util.find_spec("faster_whisper") is not None


def _read_env_setting(key: str, default: str) -> str:
    for env_path in (BACKEND_DIR / ".env", ROOT_DIR / ".env"):
        if env_path.is_file():
            values = dotenv_values(env_path)
            raw = values.get(key)
            if isinstance(raw, str) and raw.strip():
                return raw.strip()
    env_val = (os.getenv(key) or "").strip()
    return env_val or default


def _resolve_whisper_runtime() -> tuple[str, str, str]:
    model_name = _read_env_setting("WHISPER_MODEL", "small")
    requested_device = _read_env_setting("WHISPER_DEVICE", "auto").lower()
    requested_compute = _read_env_setting("WHISPER_COMPUTE_TYPE", "auto").lower()

    if requested_device == "auto":
        device = "cpu"
        try:
            import ctranslate2

            if ctranslate2.get_cuda_device_count() > 0:
                device = "cuda"
        except Exception:
            device = "cpu"
    else:
        device = requested_device

    if requested_compute == "auto":
        compute_type = "float16" if device == "cuda" else "int8"
    else:
        compute_type = requested_compute

    return model_name, device, compute_type


def _decode_audio_to_16k_mono(audio_path: Path) -> Any:
    """
    Decode audio_path into a 1D float32 numpy array at 16 kHz mono.
    Avoids faster-whisper's internal av.open(..., metadata_errors='ignore') call
    which breaks under PyAV 19+ (where metadata_errors was removed), with an
    automatic ffmpeg CLI fallback.
    """
    import numpy as np

    pyav_error: Exception | None = None
    try:
        import av

        resampler = av.audio.resampler.AudioResampler(
            format="s16",
            layout="mono",
            rate=16000,
        )
        raw_buffer = io.BytesIO()
        with av.open(str(audio_path), mode="r") as container:
            for frame in container.decode(audio=0):
                frame.pts = None
                for resampled in resampler.resample(frame):
                    raw_buffer.write(resampled.to_ndarray().tobytes())
            for flushed in resampler.resample(None):
                raw_buffer.write(flushed.to_ndarray().tobytes())

        pcm_bytes = raw_buffer.getvalue()
        if pcm_bytes:
            return np.frombuffer(pcm_bytes, dtype=np.int16).astype(np.float32) / 32768.0
    except Exception as exc:
        pyav_error = exc

    try:
        proc = subprocess.run(
            [
                "ffmpeg",
                "-nostdin",
                "-v",
                "error",
                "-i",
                str(audio_path),
                "-f",
                "s16le",
                "-acodec",
                "pcm_s16le",
                "-ac",
                "1",
                "-ar",
                "16000",
                "-",
            ],
            capture_output=True,
            check=True,
            timeout=180,
        )
        if proc.stdout:
            return np.frombuffer(proc.stdout, dtype=np.int16).astype(np.float32) / 32768.0
    except Exception as ffmpeg_exc:
        raise RuntimeError(
            f"No se pudo decodificar el audio para Whisper ({pyav_error or ffmpeg_exc})."
        ) from ffmpeg_exc

    raise RuntimeError("El archivo de audio descargado no contiene muestras decodificables.")


def _get_or_load_whisper_model(model_name: str, device: str, compute_type: str) -> Any:
    cache_key = (model_name, device, compute_type)
    with _MODEL_LOCK:
        cached = _MODEL_CACHE.get(cache_key)
        if cached is not None:
            return cached

        from faster_whisper import WhisperModel

        model = WhisperModel(model_name, device=device, compute_type=compute_type)
        _MODEL_CACHE[cache_key] = model
        return model


def _set_job(video_id: str, **updates: Any) -> dict[str, Any]:
    with _JOBS_LOCK:
        current = _JOBS.get(video_id, {"video_id": video_id})
        current = {**current, **updates, "updated_at": time.time()}
        _JOBS[video_id] = current
        return dict(current)


def get_whisper_status(video_id: str) -> dict[str, Any]:
    installed = is_faster_whisper_installed()
    with _JOBS_LOCK:
        job = _JOBS.get(video_id)
        if job is not None:
            return dict(job)

    return {
        "video_id": video_id,
        "available": installed,
        "status": "idle" if installed else "unavailable",
        "progress": 0,
        "message": (
            None
            if installed
            else (
                "faster-whisper no está instalado en backend/.venv. "
                "Instálalo opcionalmente con: backend\\.venv\\Scripts\\python.exe -m pip install faster-whisper"
            )
        ),
        "model": None,
        "device": None,
        "language": None,
        "segments_count": None,
    }


def _download_low_quality_audio(
    video_id: str,
    temp_dir: Path,
    progress_cb: Any,
) -> tuple[Path, float | None]:
    """Download only the lowest-bandwidth audio track into temp_dir using yt-dlp."""
    url = f"https://www.youtube.com/watch?v={video_id}"
    cookie_file, cookies_browser = get_ytdlp_auth_config()
    has_auth = cookie_file is not None or cookies_browser is not None

    outtmpl = str(temp_dir / "%(id)s.%(ext)s")

    def hook(data: dict[str, Any]) -> None:
        if data.get("status") == "downloading":
            total = data.get("total_bytes") or data.get("total_bytes_estimate") or 0
            downloaded = data.get("downloaded_bytes") or 0
            if total > 0:
                pct = 10 + int(min(1.0, downloaded / total) * 18)
                progress_cb(pct, "Descargando pista de audio (baja calidad)...")

    def build_opts(player_clients: list[str] | None = None) -> dict[str, Any]:
        opts: dict[str, Any] = {
            "quiet": True,
            "no_warnings": True,
            "no_color": True,
            "noplaylist": True,
            "format": "worstaudio[ext=m4a]/worstaudio[ext=webm]/worstaudio/bestaudio",
            "outtmpl": outtmpl,
            "socket_timeout": 25,
            "logger": _SilentYtdlpLogger(),
            "progress_hooks": [hook],
        }
        if cookie_file is not None:
            opts["cookiefile"] = str(cookie_file)
        elif cookies_browser is not None:
            opts["cookiesfrombrowser"] = cookies_browser
        if player_clients:
            opts["extractor_args"] = {"youtube": {"player_client": player_clients}}
        return opts

    attempts = [build_opts()]
    if has_auth:
        attempts.append(build_opts(["tv", "web_safari"]))
    else:
        attempts.append(build_opts(["android_vr", "tv"]))

    last_error: str | None = None
    for opts in attempts:
        try:
            with yt_dlp.YoutubeDL(opts) as ydl:
                info = ydl.extract_info(url, download=True)
                duration = (
                    float(info["duration"])
                    if isinstance(info, dict) and info.get("duration") is not None
                    else None
                )
            audio_files = [
                p
                for p in temp_dir.iterdir()
                if p.is_file() and not p.name.endswith(".part")
            ]
            if audio_files:
                return audio_files[0], duration
            last_error = "No se generó ningún archivo de audio temporal."
        except Exception as exc:
            last_error = str(exc)

    raise RuntimeError(
        format_extraction_error(
            last_error or "No se pudo descargar el audio del vídeo.",
            used_browser_cookies=cookies_browser is not None,
        )
    )


def normalize_whisper_segments(
    raw_segments: list[Any],
) -> list[dict[str, Any]]:
    """
    Convert faster-whisper Segment objects (with word_timestamps=True) into LingoTube's
    normalized non-overlapping segment/word format (Rule R-18).
    """
    preliminary: list[dict[str, Any]] = []
    for seg in raw_segments:
        text = clean_text(str(getattr(seg, "text", "") or ""))
        if not text:
            continue
        start = round(max(0.0, float(getattr(seg, "start", 0.0))), 3)
        end = round(max(start, float(getattr(seg, "end", start + 0.2))), 3)
        raw_words = getattr(seg, "words", None) or []
        preliminary.append(
            {
                "start": start,
                "end": end,
                "text": text,
                "raw_words": raw_words,
            }
        )

    if not preliminary:
        return []

    preliminary.sort(key=lambda item: item["start"])

    segments: list[dict[str, Any]] = []
    for idx, item in enumerate(preliminary):
        start = item["start"]
        end = item["end"]
        next_start = (
            preliminary[idx + 1]["start"] if idx + 1 < len(preliminary) else None
        )

        # Strict non-overlap clamp: segment.end <= next_segment.start
        if next_start is not None and next_start > start:
            end = round(min(end, next_start), 3)
            end = round(max(end, start), 3)
        else:
            end = round(max(end, start + 0.2), 3)

        extracted_words: list[dict[str, Any]] = []
        for w in item["raw_words"]:
            w_text = clean_text(str(getattr(w, "word", "") or ""))
            if not w_text:
                continue
            w_start = getattr(w, "start", None)
            w_end = getattr(w, "end", None)
            if not isinstance(w_start, (int, float)) or not isinstance(w_end, (int, float)):
                continue
            # If Whisper emitted a multi-word token, split cleanly within its span
            extracted_words.extend(
                split_words_proportionally(w_text, float(w_start), float(w_end))
            )

        if extracted_words:
            words = _enforce_non_overlapping_words(extracted_words, start, end)
        else:
            words = split_words_proportionally(item["text"], start, end)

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


def _run_whisper_job(
    video_id: str,
    target_language: str,
    language_hint: str | None,
) -> None:
    try:
        cached = get_cached_transcript(video_id=video_id, target_language=target_language)
        if cached is None:
            _set_job(
                video_id,
                available=True,
                status="error",
                progress=0,
                message="Carga primero el vídeo antes de mejorarlo con Whisper.",
            )
            return

        model_name, device, compute_type = _resolve_whisper_runtime()
        source_lang = (language_hint or cached.get("language") or "").strip().lower()
        lang_base = source_lang.split("-")[0] if source_lang else None

        _set_job(
            video_id,
            available=True,
            status="downloading_audio",
            progress=10,
            message="Descargando pista de audio (baja calidad)...",
            model=model_name,
            device=device,
        )

        # TemporaryDirectory guarantees deletion of the downloaded audio file on exit/error
        with tempfile.TemporaryDirectory(prefix="lingotube_whisper_") as tmp_str:
            temp_dir = Path(tmp_str)
            audio_path, downloaded_duration = _download_low_quality_audio(
                video_id=video_id,
                temp_dir=temp_dir,
                progress_cb=lambda pct, msg: _set_job(
                    video_id,
                    status="downloading_audio",
                    progress=pct,
                    message=msg,
                ),
            )

            total_duration = downloaded_duration or cached.get("duration") or 0.0

            _set_job(
                video_id,
                status="loading_model",
                progress=30,
                message=f"Cargando modelo Whisper ({model_name} en {device})...",
            )

            model = _get_or_load_whisper_model(model_name, device, compute_type)

            _set_job(
                video_id,
                status="transcribing",
                progress=35,
                message="Decodificando y transcribiendo audio con Whisper (tiempos por palabra)...",
            )

            audio_array = _decode_audio_to_16k_mono(audio_path)

            segments_iter, info = model.transcribe(
                audio_array,
                language=lang_base or None,
                word_timestamps=True,
                vad_filter=True,
            )

            detected_lang = getattr(info, "language", None) or lang_base
            info_duration = getattr(info, "duration", None)
            effective_duration = float(info_duration or total_duration or 0.0)

            collected: list[Any] = []
            last_reported_pct = 35
            for seg in segments_iter:
                collected.append(seg)
                if effective_duration > 0:
                    ratio = min(1.0, max(0.0, float(getattr(seg, "end", 0.0)) / effective_duration))
                    pct = 35 + int(ratio * 60)
                    if pct > last_reported_pct:
                        last_reported_pct = pct
                        _set_job(
                            video_id,
                            status="transcribing",
                            progress=pct,
                            message=f"Transcribiendo con Whisper ({pct}%)...",
                            language=detected_lang,
                            segments_count=len(collected),
                        )

        _set_job(
            video_id,
            status="saving",
            progress=97,
            message="Guardando transcripción corregida en SQLite...",
        )

        normalized = normalize_whisper_segments(collected)
        if not normalized:
            raise RuntimeError("Whisper no detectó voz transcribible en el audio del vídeo.")

        # Preserve any existing translations from the previous cached transcript
        existing_translated = [
            {
                "start": seg["start"],
                "end": seg["end"],
                "text": seg["translation"],
            }
            for seg in cached.get("segments", [])
            if isinstance(seg.get("translation"), str) and seg["translation"].strip()
        ]
        if existing_translated:
            attach_translations(normalized, existing_translated)

        update_cached_whisper_transcript(
            video_id=video_id,
            target_language=target_language,
            segments=normalized,
            language=detected_lang,
        )

        _set_job(
            video_id,
            available=True,
            status="completed",
            progress=100,
            message=f"Transcripción mejorada con Whisper ({len(normalized)} frases).",
            model=model_name,
            device=device,
            language=detected_lang,
            segments_count=len(normalized),
        )
    except Exception as exc:
        _set_job(
            video_id,
            available=is_faster_whisper_installed(),
            status="error",
            progress=0,
            message=str(exc) or "Error inesperado al transcribir con Whisper.",
        )


def start_whisper_transcription(
    video_id: str,
    target_language: str = "es",
    language_hint: str | None = None,
) -> dict[str, Any]:
    if not is_faster_whisper_installed():
        return {
            "video_id": video_id,
            "available": False,
            "status": "unavailable",
            "progress": 0,
            "message": (
                "faster-whisper no está instalado en backend/.venv. "
                "Para activarlo, ejecuta en tu terminal: "
                "backend\\.venv\\Scripts\\python.exe -m pip install faster-whisper"
            ),
            "model": None,
            "device": None,
            "language": None,
            "segments_count": None,
        }

    norm_target = target_language.strip().lower() or "es"
    cached = get_cached_transcript(video_id=video_id, target_language=norm_target)
    if cached is None:
        raise LookupError("Transcripción no encontrada en caché para este vídeo.")

    with _JOBS_LOCK:
        existing = _JOBS.get(video_id)
        if existing is not None and existing.get("status") in _ACTIVE_STATUSES:
            return dict(existing)

        model_name, device, _compute = _resolve_whisper_runtime()
        job = {
            "video_id": video_id,
            "available": True,
            "status": "queued",
            "progress": 5,
            "message": f"Preparando transcripción local con Whisper ({model_name} en {device})...",
            "model": model_name,
            "device": device,
            "language": language_hint or cached.get("language"),
            "segments_count": None,
            "updated_at": time.time(),
        }
        _JOBS[video_id] = job

    worker = threading.Thread(
        target=_run_whisper_job,
        args=(video_id, norm_target, language_hint),
        daemon=True,
        name=f"whisper-{video_id}",
    )
    worker.start()
    return dict(job)
