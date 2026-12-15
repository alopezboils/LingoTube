import json
import os
from pathlib import Path
import time
from typing import Any, Literal
import warnings

from dotenv import dotenv_values, load_dotenv
from pydantic import BaseModel, Field
import requests

# Silence Pydantic v2 ABCMeta.register shadowing warning while preserving the API field name "register"
warnings.filterwarnings(
    "ignore",
    message=r'Field name "register" in ".*" shadows an attribute in parent "BaseModel"',
    category=UserWarning,
)

BACKEND_DIR = Path(__file__).resolve().parent.parent.parent
ROOT_DIR = BACKEND_DIR.parent

# Load backend/.env first, then workspace .env as fallback (without overriding system env vars)
load_dotenv(BACKEND_DIR / ".env")
load_dotenv(ROOT_DIR / ".env")

DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite"
FALLBACK_GEMINI_MODELS: tuple[str, ...] = (
    "gemini-3.5-flash-lite",
    "gemini-3.5-flash",
    "gemini-3.1-flash-lite",
)
GEMINI_TIMEOUT_MS = 25_000
FREE_TRANSLATE_TIMEOUT_SEC = 10

_RESOLVED_MODEL_CACHE: dict[str, str] = {}

RegisterLevel = Literal["Coloquial", "Neutro", "Formal"]

_LANGUAGE_NAMES: dict[str, str] = {
    "es": "Español",
    "en": "Inglés",
    "fr": "Francés",
    "de": "Alemán",
    "it": "Italiano",
    "pt": "Portugués",
    "ja": "Japonés",
    "ko": "Coreano",
    "zh": "Chino",
}


class GeminiExplanationSchema(BaseModel):
    meaning: str = Field(
        description="Significado natural, conciso y preciso de la palabra o expresión en ese contexto concreto."
    )
    is_idiom: bool = Field(
        description="True si es una frase hecha, modismo, phrasal verb idiomático o expresión figurada."
    )
    literal_translation: str | None = Field(
        default=None,
        description="Traducción literal breve solo si es un modismo (o null si no aplica).",
    )
    register: RegisterLevel = Field(
        description="Registro lingüístico en este contexto: Coloquial, Neutro o Formal."
    )
    extra_example: str = Field(
        description="Una frase nueva y natural de ejemplo en el idioma original seguida de su traducción entre paréntesis o tras un guion."
    )


class SegmentTranslationItem(BaseModel):
    id: int = Field(description="ID numérico exacto del segmento original.")
    translation: str = Field(
        description="Traducción natural y fluida al idioma destino respetando el contexto de la conversación."
    )


class GeminiBatchTranslationSchema(BaseModel):
    translations: list[SegmentTranslationItem]


def _read_env_setting(key: str) -> str:
    for env_path in (BACKEND_DIR / ".env", ROOT_DIR / ".env"):
        if env_path.is_file():
            values = dotenv_values(env_path)
            raw = values.get(key)
            if isinstance(raw, str) and raw.strip():
                return raw.strip()
    return (os.getenv(key) or "").strip()


def _get_api_key() -> str | None:
    key = _read_env_setting("GEMINI_API_KEY")
    if not key or key.lower().startswith("your_") or key.lower() == "tu_api_key":
        return None
    return key


def _get_model_name() -> str:
    return _read_env_setting("GEMINI_MODEL") or DEFAULT_GEMINI_MODEL


def _is_model_not_found_error(exc: Exception) -> bool:
    code = getattr(exc, "code", None) or getattr(exc, "status_code", None)
    if code == 404:
        return True
    msg = str(exc).lower()
    return (
        "404" in msg
        or "not_found" in msg
        or "no longer available" in msg
        or "is not found for api version" in msg
    )


def _is_retryable_model_error(exc: Exception) -> bool:
    code = getattr(exc, "code", None) or getattr(exc, "status_code", None)
    if isinstance(code, int) and code in {429, 500, 502, 503, 504}:
        return True
    cls_name = type(exc).__name__.lower()
    if "servererror" in cls_name or "timeout" in cls_name:
        return True
    msg = str(exc).lower()
    return any(
        token in msg
        for token in (
            "503",
            "500",
            "502",
            "504",
            "429",
            "unavailable",
            "overloaded",
            "resource_exhausted",
            "internal",
            "deadline",
        )
    )


def _generate_with_model_fallback(
    client: Any,
    contents: str,
    config: Any,
) -> Any:
    """
    Call Gemini with the configured model:
    - If Google returns 404 (deprecated model such as gemini-2.5-flash), fall back to
      current Flash models and cache the replacement model in memory.
    - If Google returns a transient ServerError / 503 / 429, retry briefly and fall
      back across alternative Flash models so a single busy model does not break UX.
    """
    requested = _get_model_name()
    cached = _RESOLVED_MODEL_CACHE.get(requested)

    candidates: list[str] = []
    for name in (cached, requested, *FALLBACK_GEMINI_MODELS):
        if name and name not in candidates:
            candidates.append(name)

    last_exc: Exception | None = None
    saw_not_found = False
    for idx, candidate in enumerate(candidates):
        try:
            response = client.models.generate_content(
                model=candidate,
                contents=contents,
                config=config,
            )
            if saw_not_found or candidate == requested:
                _RESOLVED_MODEL_CACHE[requested] = candidate
            return response
        except Exception as exc:
            last_exc = exc
            if _is_model_not_found_error(exc):
                saw_not_found = True
                continue
            if _is_retryable_model_error(exc) and idx + 1 < len(candidates):
                time.sleep(0.5)
                continue
            raise

    assert last_exc is not None
    raise last_exc


def _resolve_language_name(code_or_name: str) -> str:
    cleaned = code_or_name.strip()
    if not cleaned:
        return "Español"
    base = cleaned.lower().split("-")[0]
    return _LANGUAGE_NAMES.get(base, cleaned)


def _explain_selection_free_fallback(
    selected_text: str,
    context_sentence: str,
    target_language: str,
    source_language: str | None,
) -> dict[str, Any] | None:
    """Best-effort free translation fallback when Gemini is temporarily unavailable."""
    src = _normalize_translate_lang(source_language, "auto")
    tgt_map = {
        "español": "es",
        "espanol": "es",
        "inglés": "en",
        "ingles": "en",
        "francés": "fr",
        "frances": "fr",
        "alemán": "de",
        "aleman": "de",
        "italiano": "it",
        "portugués": "pt",
        "portugues": "pt",
    }
    tgt_raw = target_language.strip().lower()
    tgt = tgt_map.get(tgt_raw) or _normalize_translate_lang(target_language, "es")

    try:
        meaning = _translate_google_gtx(selected_text.strip(), src, tgt).strip()
    except Exception:
        try:
            meaning = _translate_mymemory(selected_text.strip(), src, tgt).strip()
        except Exception:
            return None

    if not meaning:
        return None

    extra_example: str | None = None
    ctx = context_sentence.strip()
    if ctx:
        try:
            ctx_trans = _translate_google_gtx(ctx, src, tgt).strip()
            if ctx_trans:
                extra_example = f"{ctx} — {ctx_trans}"
        except Exception:
            extra_example = None

    return {
        "available": True,
        "message": None,
        "meaning": meaning,
        "is_idiom": False,
        "literal_translation": None,
        "register": "Neutro",
        "extra_example": extra_example,
    }


def explain_selection(
    selected_text: str,
    context_sentence: str,
    target_language: str = "Español",
    source_language: str | None = None,
) -> dict[str, Any]:
    api_key = _get_api_key()
    if not api_key:
        return {
            "available": False,
            "message": (
                "GEMINI_API_KEY no está configurada en backend/.env. "
                "Puedes editar el significado manualmente en la tarjeta."
            ),
            "meaning": None,
            "is_idiom": False,
            "literal_translation": None,
            "register": None,
            "extra_example": None,
        }

    try:
        from google import genai
        from google.genai import types
    except ImportError:
        return {
            "available": False,
            "message": (
                "La librería google-genai no está instalada en el entorno virtual. "
                "Puedes editar el significado manualmente."
            ),
            "meaning": None,
            "is_idiom": False,
            "literal_translation": None,
            "register": None,
            "extra_example": None,
        }

    target_name = _resolve_language_name(target_language)
    system_instruction = (
        f"Eres un profesor experto de idiomas y traductor contextual. "
        f"Explica el significado en {target_name} de forma clara, natural y concisa "
        f"para un estudiante que está viendo un vídeo real. "
        f"Si el texto seleccionado parece contener un pequeño error de transcripción automática "
        f"dentro de la frase, menciona brevemente la palabra real probable y explica su significado en contexto. "
        f"Usa siempre el registro exacto pedido ('Coloquial', 'Neutro' o 'Formal'). "
        f"Si no es un modismo ni expresión idiomática, pon literal_translation en null."
    )

    source_hint = f"Idioma original del vídeo: {source_language}\n" if source_language else ""
    user_prompt = (
        f"{source_hint}"
        f"Idioma de explicación: {target_name}\n"
        f"Texto seleccionado: \"{selected_text.strip()}\"\n"
        f"Frase de contexto completa: \"{context_sentence.strip()}\"\n\n"
        f"Devuelve el análisis estructurado en JSON."
    )

    try:
        client = genai.Client(
            api_key=api_key,
            http_options=types.HttpOptions(timeout=GEMINI_TIMEOUT_MS),
        )
        response = _generate_with_model_fallback(
            client=client,
            contents=user_prompt,
            config=types.GenerateContentConfig(
                system_instruction=system_instruction,
                response_mime_type="application/json",
                response_schema=GeminiExplanationSchema,
                temperature=0.2,
            ),
        )

        parsed_obj = getattr(response, "parsed", None)
        if isinstance(parsed_obj, GeminiExplanationSchema):
            data = parsed_obj.model_dump()
        elif isinstance(parsed_obj, dict):
            data = GeminiExplanationSchema(**parsed_obj).model_dump()
        else:
            raw_text = (getattr(response, "text", None) or "").strip()
            if not raw_text:
                raise ValueError("Respuesta vacía del modelo Gemini.")
            data = GeminiExplanationSchema(**json.loads(raw_text)).model_dump()

        literal = data.get("literal_translation")
        if not data.get("is_idiom") or (isinstance(literal, str) and not literal.strip()):
            literal = None

        return {
            "available": True,
            "message": None,
            "meaning": data["meaning"].strip(),
            "is_idiom": bool(data["is_idiom"]),
            "literal_translation": literal.strip() if isinstance(literal, str) else None,
            "register": data["register"],
            "extra_example": data["extra_example"].strip(),
        }
    except Exception as exc:
        fallback = _explain_selection_free_fallback(
            selected_text=selected_text,
            context_sentence=context_sentence,
            target_language=target_language,
            source_language=source_language,
        )
        if fallback is not None:
            return fallback

        return {
            "available": False,
            "message": (
                f"No se pudo obtener la explicación de Gemini ({type(exc).__name__}). "
                "Puedes editar el significado manualmente."
            ),
            "meaning": None,
            "is_idiom": False,
            "literal_translation": None,
            "register": None,
            "extra_example": None,
        }


def translate_segments_batch(
    segments: list[dict[str, Any]],
    target_language: str = "es",
    source_language: str | None = None,
) -> dict[str, Any]:
    """
    Translate a contiguous batch of subtitle segments with conversational context
    using Gemini (gemini-2.5-flash). Degrades gracefully if GEMINI_API_KEY is absent.
    """
    if not segments:
        return {"available": True, "message": None, "translations": {}}

    api_key = _get_api_key()
    if not api_key:
        return {
            "available": False,
            "message": (
                "Configura GEMINI_API_KEY en backend/.env para traducir bloques "
                "automáticamente con IA."
            ),
            "translations": {},
        }

    try:
        from google import genai
        from google.genai import types
    except ImportError:
        return {
            "available": False,
            "message": "La librería google-genai no está instalada en backend/.venv.",
            "translations": {},
        }

    target_name = _resolve_language_name(target_language)
    source_name = _resolve_language_name(source_language) if source_language else "el idioma original"

    lines = [
        f'{seg["id"]}: {str(seg.get("text", "")).strip()}'
        for seg in segments
        if seg.get("id") is not None and str(seg.get("text", "")).strip()
    ]
    if not lines:
        return {"available": True, "message": None, "translations": {}}

    system_instruction = (
        f"Eres un traductor profesional de subtítulos de {source_name} a {target_name}. "
        f"Recibirás un bloque consecutivo de líneas de subtítulos numeradas por su ID. "
        f"Traduce cada línea de forma natural, fiel al contexto de las líneas vecinas y "
        f"fácil de leer como subtítulo. Respeta el ID exacto de cada línea y no omitas ninguna. "
        f"Si una línea es solo una etiqueta sonora como [Musik] o [Música], tradúcela brevemente "
        f"(p. ej. [Música])."
    )
    user_prompt = (
        f"Traduce al {target_name} cada una de estas líneas devolviendo su ID exacto:\n\n"
        + "\n".join(lines)
    )

    valid_ids = {int(seg["id"]) for seg in segments if seg.get("id") is not None}

    try:
        client = genai.Client(
            api_key=api_key,
            http_options=types.HttpOptions(timeout=GEMINI_TIMEOUT_MS),
        )
        response = _generate_with_model_fallback(
            client=client,
            contents=user_prompt,
            config=types.GenerateContentConfig(
                system_instruction=system_instruction,
                response_mime_type="application/json",
                response_schema=GeminiBatchTranslationSchema,
                temperature=0.2,
            ),
        )

        parsed_obj = getattr(response, "parsed", None)
        if isinstance(parsed_obj, GeminiBatchTranslationSchema):
            items = parsed_obj.translations
        elif isinstance(parsed_obj, dict):
            items = GeminiBatchTranslationSchema(**parsed_obj).translations
        else:
            raw_text = (getattr(response, "text", None) or "").strip()
            if not raw_text:
                raise ValueError("Respuesta vacía de Gemini.")
            items = GeminiBatchTranslationSchema(**json.loads(raw_text)).translations

        translations: dict[int, str] = {}
        for item in items:
            if item.id in valid_ids and item.translation.strip():
                translations[int(item.id)] = item.translation.strip()

        return {
            "available": True,
            "message": None,
            "translations": translations,
        }
    except Exception as exc:
        return {
            "available": False,
            "message": f"No se pudo traducir el bloque con Gemini ({type(exc).__name__}).",
            "translations": {},
        }


def _normalize_translate_lang(code: str | None, fallback: str) -> str:
    if not code or not code.strip():
        return fallback
    cleaned = code.strip().lower().replace("_", "-")
    if cleaned.endswith("-orig"):
        cleaned = cleaned[:-5]
    if cleaned in {"zh-cn", "zh-tw", "zh-hans", "zh-hant"}:
        return "zh-CN" if "tw" not in cleaned and "hant" not in cleaned else "zh-TW"
    return cleaned.split("-")[0] or fallback


def _translate_google_gtx(
    text: str,
    source_lang: str,
    target_lang: str,
) -> str:
    resp = requests.post(
        "https://translate.googleapis.com/translate_a/single",
        params={
            "client": "gtx",
            "sl": source_lang,
            "tl": target_lang,
            "dt": "t",
        },
        data={"q": text},
        headers={"User-Agent": "LingoTube/1.0"},
        timeout=FREE_TRANSLATE_TIMEOUT_SEC,
    )
    resp.raise_for_status()
    payload = resp.json()
    if not isinstance(payload, list) or not payload or not isinstance(payload[0], list):
        raise ValueError("Respuesta inesperada del traductor gratuito.")
    parts = [str(chunk[0]) for chunk in payload[0] if isinstance(chunk, list) and chunk and chunk[0]]
    return "".join(parts)


def _translate_mymemory(
    text: str,
    source_lang: str,
    target_lang: str,
) -> str:
    src = source_lang if source_lang != "auto" else "en"
    resp = requests.get(
        "https://api.mymemory.translated.net/get",
        params={"q": text, "langpair": f"{src}|{target_lang}"},
        headers={"User-Agent": "LingoTube/1.0"},
        timeout=FREE_TRANSLATE_TIMEOUT_SEC,
    )
    resp.raise_for_status()
    payload = resp.json()
    translated = (payload.get("responseData") or {}).get("translatedText")
    if isinstance(translated, str) and translated.strip():
        return translated.strip()
    raise ValueError("MyMemory no devolvió texto traducido.")


def translate_segments_free(
    segments: list[dict[str, Any]],
    target_language: str = "es",
    source_language: str | None = None,
) -> dict[str, Any]:
    """
    Translate a batch of subtitle segments without requiring any API key,
    using Google Translate's public GTX endpoint (with MyMemory fallback).
    """
    if not segments:
        return {"available": True, "provider": "free", "message": None, "translations": {}}

    src = _normalize_translate_lang(source_language, "auto")
    tgt = _normalize_translate_lang(target_language, "es")

    valid_items: list[tuple[int, str]] = []
    for seg in segments:
        seg_id = seg.get("id")
        clean_line = " ".join(str(seg.get("text", "")).splitlines()).strip()
        if seg_id is not None and clean_line:
            valid_items.append((int(seg_id), clean_line))

    if not valid_items:
        return {"available": True, "provider": "free", "message": None, "translations": {}}

    # Chunk under ~2400 characters so each POST stays fast and reliable
    chunks: list[list[tuple[int, str]]] = []
    current_chunk: list[tuple[int, str]] = []
    current_len = 0
    for item in valid_items:
        item_len = len(item[1]) + 1
        if current_chunk and current_len + item_len > 2400:
            chunks.append(current_chunk)
            current_chunk = [item]
            current_len = item_len
        else:
            current_chunk.append(item)
            current_len += item_len
    if current_chunk:
        chunks.append(current_chunk)

    translations: dict[int, str] = {}
    last_error: str | None = None

    for chunk in chunks:
        joined = "\n".join(text for _sid, text in chunk)
        try:
            translated_blob = _translate_google_gtx(joined, src, tgt)
            lines = translated_blob.splitlines()
            if len(lines) == len(chunk):
                for (seg_id, _orig), trans_line in zip(chunk, lines):
                    cleaned = trans_line.strip()
                    if cleaned:
                        translations[seg_id] = cleaned
                continue
        except Exception as exc:
            last_error = f"{type(exc).__name__}"

        # Per-line fallback if batch line count mismatched or batch POST failed
        for seg_id, orig_text in chunk:
            try:
                single = _translate_google_gtx(orig_text, src, tgt).strip()
                if single:
                    translations[seg_id] = single
                    continue
            except Exception as exc:
                last_error = f"{type(exc).__name__}"

            try:
                mm = _translate_mymemory(orig_text, src, tgt).strip()
                if mm:
                    translations[seg_id] = mm
            except Exception as exc:
                last_error = f"{type(exc).__name__}"

    if translations:
        return {
            "available": True,
            "provider": "free",
            "message": None,
            "translations": translations,
        }

    return {
        "available": False,
        "provider": None,
        "message": (
            f"No se pudo traducir el bloque ({last_error or 'error de red'}). "
            "Comprueba tu conexión a internet."
        ),
        "translations": {},
    }


def translate_segments_with_fallback(
    segments: list[dict[str, Any]],
    target_language: str = "es",
    source_language: str | None = None,
    force_ai: bool = False,
) -> dict[str, Any]:
    """
    Translate subtitle segments preferring Gemini when GEMINI_API_KEY is configured,
    and automatically falling back to free no-API-key translation whenever Gemini is
    absent or fails.
    """
    if not segments:
        return {"available": True, "provider": "cache", "message": None, "translations": {}}

    gemini_notice: str | None = None
    if _get_api_key():
        ai_res = translate_segments_batch(
            segments=segments,
            target_language=target_language,
            source_language=source_language,
        )
        if ai_res.get("available") and ai_res.get("translations"):
            return {
                "available": True,
                "provider": "gemini",
                "message": None,
                "translations": ai_res["translations"],
            }
        gemini_notice = ai_res.get("message")
    elif force_ai:
        gemini_notice = (
            "GEMINI_API_KEY no está configurada en backend/.env; usando traducción gratuita."
        )

    free_res = translate_segments_free(
        segments=segments,
        target_language=target_language,
        source_language=source_language,
    )
    if free_res.get("available") and free_res.get("translations"):
        return {
            "available": True,
            "provider": "free",
            "message": gemini_notice if force_ai else None,
            "translations": free_res["translations"],
        }

    return {
        "available": False,
        "provider": None,
        "message": free_res.get("message") or gemini_notice or "No se pudo traducir este bloque.",
        "translations": {},
    }
