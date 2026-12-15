export type SavedItemCategory = 'vocabulario' | 'frase_hecha' | 'gramatica';

export type RegisterLevel = 'Coloquial' | 'Neutro' | 'Formal';

export type VocabFilter = 'all' | SavedItemCategory;

export interface WordTiming {
  word: string;
  start: number;
  end: number;
}

export interface TranscriptSegment {
  id: number;
  start: number;
  end: number;
  text: string;
  translation: string | null;
  words: WordTiming[];
}

export interface VideoData {
  video_id: string;
  url: string;
  title: string;
  channel: string | null;
  duration: number | null;
  thumbnail: string | null;
  language: string | null;
  subtitle_source: string | null;
  translation_language: string | null;
  available_languages: string[];
  cached: boolean;
  last_position_seconds: number;
  sync_offset_seconds: number;
  segments: TranscriptSegment[];
}

export interface RecentVideo {
  video_id: string;
  url: string;
  title: string;
  channel: string | null;
  duration: number | null;
  thumbnail: string | null;
  language: string | null;
  last_position_seconds: number;
  sync_offset_seconds: number;
  last_watched_at: string | null;
}

export interface TranslateBatchResponse {
  available: boolean;
  provider?: 'gemini' | 'free' | 'cache' | null;
  message: string | null;
  video_id: string;
  target_language: string;
  translated_count: number;
  translations: Record<string, string>;
}

export type WhisperJobStatus =
  | 'idle'
  | 'queued'
  | 'downloading_audio'
  | 'loading_model'
  | 'transcribing'
  | 'saving'
  | 'completed'
  | 'error'
  | 'unavailable';

export interface WhisperTranscribeStatus {
  video_id: string;
  available: boolean;
  status: WhisperJobStatus;
  progress: number;
  message: string | null;
  model: string | null;
  device: string | null;
  language: string | null;
  segments_count: number | null;
}

export interface ActiveSyncState {
  segmentIndex: number;
  wordIndex: number;
}

export interface SavedItem {
  id: number;
  video_id: string;
  video_title: string;
  text: string;
  context_sentence: string;
  timestamp: number;
  category: SavedItemCategory;
  color: string;
  meaning: string | null;
  is_idiom: boolean;
  literal_translation: string | null;
  register: RegisterLevel | null;
  extra_example: string | null;
  notes: string | null;
  mastery_level: number;
  created_at: string;
}

export interface CreateSavedItemPayload {
  video_id: string;
  video_title: string;
  text: string;
  context_sentence: string;
  timestamp: number;
  category: SavedItemCategory;
  color?: string;
  meaning?: string | null;
  is_idiom?: boolean;
  literal_translation?: string | null;
  register?: RegisterLevel | null;
  extra_example?: string | null;
  notes?: string | null;
  mastery_level?: number;
}

export interface UpdateSavedItemPayload {
  text?: string;
  category?: SavedItemCategory;
  color?: string;
  meaning?: string | null;
  is_idiom?: boolean;
  literal_translation?: string | null;
  register?: RegisterLevel | null;
  extra_example?: string | null;
  notes?: string | null;
  mastery_level?: number;
}

export interface AIExplainResponse {
  available: boolean;
  message: string | null;
  meaning: string | null;
  is_idiom: boolean;
  literal_translation: string | null;
  register: RegisterLevel | null;
  extra_example: string | null;
}

export interface PendingSelection {
  text: string;
  contextSentence: string;
  timestamp: number;
  anchorRect: {
    top: number;
    bottom: number;
    left: number;
    right: number;
    width: number;
    height: number;
  };
}
