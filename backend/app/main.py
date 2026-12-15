from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Query, status
from fastapi.middleware.cors import CORSMiddleware

from app.database import (
    CATEGORY_DEFAULT_COLORS,
    create_saved_item,
    delete_saved_item,
    get_cached_transcript,
    init_db,
    list_recent_videos,
    list_saved_items,
    update_cached_segment_translations,
    update_saved_item,
    update_video_progress,
    update_video_sync_offset,
)
from app.schemas import (
    AIExplainRequest,
    AIExplainResponse,
    RecentVideoItem,
    SavedItemCategory,
    SavedItemCreate,
    SavedItemResponse,
    SavedItemUpdate,
    TranslateBatchRequest,
    TranslateBatchResponse,
    VideoLoadRequest,
    VideoLoadResponse,
    VideoProgressResponse,
    VideoProgressUpdate,
    VideoSyncOffsetResponse,
    VideoSyncOffsetUpdate,
    WhisperTranscribeRequest,
    WhisperTranscribeStatusResponse,
)
from app.services.ai_service import (
    explain_selection,
    translate_segments_with_fallback,
)
from app.services.whisper_service import (
    get_whisper_status,
    start_whisper_transcription,
)
from app.services.youtube_service import (
    TranscriptNotAvailableError,
    VideoExtractionError,
    load_video_transcript,
)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    yield


app = FastAPI(
    title="LingoTube API",
    version="0.2.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ],
    # Allow private Wi-Fi LAN and Tailscale origins on port 5173 for mobile PWA access
    allow_origin_regex=(
        r"^https?://("
        r"localhost|127\.0\.0\.1|"
        r"192\.168\.\d{1,3}\.\d{1,3}|"
        r"10\.\d{1,3}\.\d{1,3}\.\d{1,3}|"
        r"172\.(?:1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}|"
        r"100\.\d{1,3}\.\d{1,3}\.\d{1,3}|"
        r"[a-zA-Z0-9-]+\.ts\.net"
        r"):5173$"
    ),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/")
def root() -> dict[str, str]:
    return {"app": "LingoTube API", "status": "ok"}


@app.get("/api/health")
def health_check() -> dict[str, str]:
    return {"status": "ok", "database": "sqlite"}


@app.get("/api/videos/recent", response_model=list[RecentVideoItem])
def get_recent_videos(limit: int = 15) -> list[RecentVideoItem]:
    safe_limit = max(1, min(limit, 50))
    return [RecentVideoItem(**row) for row in list_recent_videos(limit=safe_limit)]


@app.patch("/api/video/{video_id}/progress", response_model=VideoProgressResponse)
@app.post("/api/video/{video_id}/progress", response_model=VideoProgressResponse)
def save_video_progress(
    video_id: str,
    payload: VideoProgressUpdate,
) -> VideoProgressResponse:
    saved = update_video_progress(video_id=video_id, position_seconds=payload.position_seconds)
    return VideoProgressResponse(video_id=video_id, last_position_seconds=saved)


@app.patch("/api/video/{video_id}/sync-offset", response_model=VideoSyncOffsetResponse)
@app.post("/api/video/{video_id}/sync-offset", response_model=VideoSyncOffsetResponse)
def save_video_sync_offset(
    video_id: str,
    payload: VideoSyncOffsetUpdate,
) -> VideoSyncOffsetResponse:
    saved = update_video_sync_offset(
        video_id=video_id,
        offset_seconds=payload.sync_offset_seconds,
    )
    return VideoSyncOffsetResponse(video_id=video_id, sync_offset_seconds=saved)


@app.post(
    "/api/video/{video_id}/translate-batch",
    response_model=TranslateBatchResponse,
)
def translate_video_batch(
    video_id: str,
    payload: TranslateBatchRequest,
) -> TranslateBatchResponse:
    norm_target = payload.target_language.strip().lower() or "es"
    cached = get_cached_transcript(video_id=video_id, target_language=norm_target)
    if cached is None:
        raise HTTPException(
            status_code=404,
            detail="Transcripción no encontrada en caché para este vídeo e idioma.",
        )

    requested_ids = list(dict.fromkeys(payload.segment_ids))
    by_id = {int(seg["id"]): seg for seg in cached["segments"] if "id" in seg}

    existing_translations: dict[int, str] = {}
    to_translate: list[dict] = []

    for seg_id in requested_ids:
        seg = by_id.get(seg_id)
        if seg is None:
            continue
        current_trans = seg.get("translation")
        if not payload.force and isinstance(current_trans, str) and current_trans.strip():
            existing_translations[seg_id] = current_trans.strip()
        else:
            to_translate.append(seg)

    if not to_translate:
        return TranslateBatchResponse(
            available=True,
            provider="cache",
            message=None,
            video_id=video_id,
            target_language=norm_target,
            translated_count=len(existing_translations),
            translations=existing_translations,
        )

    trans_result = translate_segments_with_fallback(
        segments=to_translate,
        target_language=norm_target,
        source_language=cached.get("language"),
        force_ai=payload.force,
    )

    provider = trans_result.get("provider")
    new_translations: dict[int, str] = trans_result.get("translations") or {}
    if trans_result.get("available") and new_translations:
        lang_label = (
            f"{norm_target}-ai" if provider == "gemini" else f"{norm_target}-free"
        )
        update_cached_segment_translations(
            video_id=video_id,
            target_language=norm_target,
            translations_by_id=new_translations,
            translation_language_label=lang_label,
        )

    combined = {**existing_translations, **new_translations}
    return TranslateBatchResponse(
        available=bool(trans_result.get("available")),
        provider=provider,
        message=trans_result.get("message"),
        video_id=video_id,
        target_language=norm_target,
        translated_count=len(combined),
        translations=combined,
    )


@app.post(
    "/api/video/{video_id}/transcribe-whisper",
    response_model=WhisperTranscribeStatusResponse,
)
def transcribe_video_whisper(
    video_id: str,
    payload: WhisperTranscribeRequest | None = None,
) -> WhisperTranscribeStatusResponse:
    req = payload or WhisperTranscribeRequest()
    try:
        result = start_whisper_transcription(
            video_id=video_id,
            target_language=req.target_language,
            language_hint=req.language,
        )
        return WhisperTranscribeStatusResponse(**result)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.get(
    "/api/video/{video_id}/transcribe-status",
    response_model=WhisperTranscribeStatusResponse,
)
def transcribe_video_whisper_status(video_id: str) -> WhisperTranscribeStatusResponse:
    return WhisperTranscribeStatusResponse(**get_whisper_status(video_id))


@app.post("/api/video/load", response_model=VideoLoadResponse)
def load_video(payload: VideoLoadRequest) -> VideoLoadResponse:
    try:
        result = load_video_transcript(
            url=payload.url,
            target_language=payload.target_language,
            force_refresh=payload.force_refresh,
        )
        return VideoLoadResponse(**result)
    except TranscriptNotAvailableError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except VideoExtractionError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/items", response_model=list[SavedItemResponse])
def get_items(
    video_id: str | None = Query(default=None),
    category: SavedItemCategory | None = Query(default=None),
    q: str | None = Query(default=None, description="Búsqueda de texto"),
    search: str | None = Query(default=None, description="Alias de búsqueda de texto"),
) -> list[SavedItemResponse]:
    query_text = q if q is not None else search
    rows = list_saved_items(
        video_id=video_id,
        category=category,
        search=query_text,
    )
    return [SavedItemResponse(**row) for row in rows]


@app.post(
    "/api/items",
    response_model=SavedItemResponse,
    status_code=status.HTTP_201_CREATED,
)
def post_item(payload: SavedItemCreate) -> SavedItemResponse:
    text = payload.text.strip()
    if not text:
        raise HTTPException(status_code=422, detail="El texto subrayado no puede estar vacío.")

    data = payload.model_dump()
    data["text"] = text
    data["color"] = payload.color or CATEGORY_DEFAULT_COLORS[payload.category]
    created = create_saved_item(data)
    return SavedItemResponse(**created)


@app.patch("/api/items/{item_id}", response_model=SavedItemResponse)
def patch_item(item_id: int, payload: SavedItemUpdate) -> SavedItemResponse:
    updates = payload.model_dump(exclude_unset=True)
    if "text" in updates and updates["text"] is not None:
        cleaned = updates["text"].strip()
        if not cleaned:
            raise HTTPException(status_code=422, detail="El texto no puede quedar vacío.")
        updates["text"] = cleaned

    if "category" in updates and updates["category"] is not None and "color" not in updates:
        updates["color"] = CATEGORY_DEFAULT_COLORS[updates["category"]]

    updated = update_saved_item(item_id, updates)
    if updated is None:
        raise HTTPException(status_code=404, detail="Elemento guardado no encontrado.")
    return SavedItemResponse(**updated)


@app.delete("/api/items/{item_id}")
def remove_item(item_id: int) -> dict[str, int | bool]:
    deleted = delete_saved_item(item_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Elemento guardado no encontrado.")
    return {"deleted": True, "id": item_id}


@app.post("/api/ai/explain", response_model=AIExplainResponse)
def explain_text(payload: AIExplainRequest) -> AIExplainResponse:
    selected = payload.selected_text.strip()
    if not selected:
        raise HTTPException(status_code=422, detail="El texto seleccionado no puede estar vacío.")

    result = explain_selection(
        selected_text=selected,
        context_sentence=payload.context_sentence,
        target_language=payload.target_language,
        source_language=payload.source_language,
    )
    return AIExplainResponse(**result)

