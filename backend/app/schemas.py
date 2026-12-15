from typing import Literal
import warnings

from pydantic import BaseModel, Field

warnings.filterwarnings(
    "ignore",
    message=r'Field name "register" in ".*" shadows an attribute in parent "BaseModel"',
    category=UserWarning,
)

SavedItemCategory = Literal["vocabulario", "frase_hecha", "gramatica"]
RegisterLevel = Literal["Coloquial", "Neutro", "Formal"]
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


class VideoLoadRequest(BaseModel):
    url: str = Field(..., min_length=5, description="URL del vídeo de YouTube")
    target_language: str = Field(
        default="es",
        min_length=2,
        max_length=15,
        description="Idioma de traducción deseado (por defecto 'es')",
    )
    force_refresh: bool = Field(
        default=False,
        description="Si es true, ignora la caché y vuelve a extraer los subtítulos",
    )


class WordTiming(BaseModel):
    word: str
    start: float
    end: float


class TranscriptSegment(BaseModel):
    id: int
    start: float
    end: float
    text: str
    translation: str | None = None
    words: list[WordTiming]


class VideoLoadResponse(BaseModel):
    video_id: str
    url: str
    title: str
    channel: str | None = None
    duration: float | None = None
    thumbnail: str | None = None
    language: str | None = None
    subtitle_source: str | None = None
    translation_language: str | None = None
    available_languages: list[str] = Field(default_factory=list)
    cached: bool = False
    last_position_seconds: float = 0.0
    sync_offset_seconds: float = 0.0
    segments: list[TranscriptSegment]


class RecentVideoItem(BaseModel):
    video_id: str
    url: str
    title: str
    channel: str | None = None
    duration: float | None = None
    thumbnail: str | None = None
    language: str | None = None
    last_position_seconds: float = 0.0
    sync_offset_seconds: float = 0.0
    last_watched_at: str | None = None


class VideoProgressUpdate(BaseModel):
    position_seconds: float = Field(..., ge=0.0)


class VideoProgressResponse(BaseModel):
    video_id: str
    last_position_seconds: float


class VideoSyncOffsetUpdate(BaseModel):
    sync_offset_seconds: float = Field(..., ge=-5.0, le=5.0)


class VideoSyncOffsetResponse(BaseModel):
    video_id: str
    sync_offset_seconds: float


class TranslateBatchRequest(BaseModel):
    segment_ids: list[int] = Field(..., min_length=1, max_length=30)
    target_language: str = Field(default="es", min_length=2, max_length=15)
    force: bool = Field(
        default=False,
        description="Si es true, re-traduce con IA incluso los segmentos que ya tienen traducción.",
    )


class TranslateBatchResponse(BaseModel):
    available: bool
    provider: Literal["gemini", "free", "cache"] | None = None
    message: str | None = None
    video_id: str
    target_language: str
    translated_count: int
    translations: dict[int, str] = Field(default_factory=dict)


class WhisperTranscribeRequest(BaseModel):
    target_language: str = Field(
        default="es",
        min_length=2,
        max_length=15,
        description="Idioma de traducción activo en caché para conservar traducciones existentes.",
    )
    language: str | None = Field(
        default=None,
        max_length=20,
        description="Código opcional de idioma del audio (ej. 'de', 'en').",
    )


class WhisperTranscribeStatusResponse(BaseModel):
    video_id: str
    available: bool
    status: WhisperStatusLiteral
    progress: int = Field(default=0, ge=0, le=100)
    message: str | None = None
    model: str | None = None
    device: str | None = None
    language: str | None = None
    segments_count: int | None = None


class SavedItemCreate(BaseModel):
    video_id: str = Field(..., min_length=1)
    video_title: str = Field(default="")
    text: str = Field(..., min_length=1)
    context_sentence: str = Field(default="")
    timestamp: float = Field(default=0.0, ge=0.0)
    category: SavedItemCategory = "vocabulario"
    color: str | None = None
    meaning: str | None = None
    is_idiom: bool = False
    literal_translation: str | None = None
    register: RegisterLevel | None = None
    extra_example: str | None = None
    notes: str | None = None
    mastery_level: int = Field(default=0, ge=0, le=3)


class SavedItemUpdate(BaseModel):
    text: str | None = Field(default=None, min_length=1)
    context_sentence: str | None = None
    timestamp: float | None = Field(default=None, ge=0.0)
    category: SavedItemCategory | None = None
    color: str | None = None
    meaning: str | None = None
    is_idiom: bool | None = None
    literal_translation: str | None = None
    register: RegisterLevel | None = None
    extra_example: str | None = None
    notes: str | None = None
    mastery_level: int | None = Field(default=None, ge=0, le=3)


class SavedItemResponse(BaseModel):
    id: int
    video_id: str
    video_title: str
    text: str
    context_sentence: str
    timestamp: float
    category: SavedItemCategory
    color: str
    meaning: str | None = None
    is_idiom: bool = False
    literal_translation: str | None = None
    register: RegisterLevel | None = None
    extra_example: str | None = None
    notes: str | None = None
    mastery_level: int
    created_at: str


class AIExplainRequest(BaseModel):
    selected_text: str = Field(..., min_length=1)
    context_sentence: str = Field(default="")
    target_language: str = Field(default="Español", min_length=2, max_length=40)
    source_language: str | None = Field(default=None, max_length=20)


class AIExplainResponse(BaseModel):
    available: bool
    message: str | None = None
    meaning: str | None = None
    is_idiom: bool = False
    literal_translation: str | None = None
    register: RegisterLevel | None = None
    extra_example: str | None = None


