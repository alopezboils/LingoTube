import type {
  AIExplainResponse,
  CreateSavedItemPayload,
  RecentVideo,
  SavedItem,
  SavedItemCategory,
  TranslateBatchResponse,
  UpdateSavedItemPayload,
  VideoData,
  WhisperTranscribeStatus,
} from '../types';

function resolveApiBaseUrl(): string {
  const configured = (import.meta.env.VITE_API_URL as string | undefined)?.replace(
    /\/+$/,
    ''
  );
  if (configured) {
    return configured;
  }
  if (typeof window !== 'undefined') {
    const host = window.location.hostname;
    if (host && host !== 'localhost' && host !== '127.0.0.1') {
      const protocol =
        window.location.protocol === 'https:' ? 'https:' : 'http:';
      return `${protocol}//${host}:8000`;
    }
  }
  return 'http://127.0.0.1:8000';
}

const API_BASE_URL = resolveApiBaseUrl();

// Defensive cleanup in case any backend/upstream error contains terminal ANSI codes
const ANSI_ESCAPE_RE =
  // eslint-disable-next-line no-control-regex
  /\x1b\[[0-9;?]*[ -/]*[@-~]|\[(?:\d{1,3}(?:;\d{1,3})*)m/g;

function stripAnsiCodes(text: string): string {
  return text.replace(ANSI_ESCAPE_RE, '').trim();
}

async function parseErrorMessage(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { detail?: string };
    if (typeof body.detail === 'string' && body.detail.trim()) {
      return stripAnsiCodes(body.detail);
    }
  } catch {
    // Fallback to HTTP status text
  }
  return `Error del servidor (HTTP ${response.status})`;
}

export async function loadVideo(
  url: string,
  targetLanguage = 'es',
  forceRefresh = false,
  signal?: AbortSignal
): Promise<VideoData> {
  const response = await fetch(`${API_BASE_URL}/api/video/load`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify({
      url,
      target_language: targetLanguage,
      force_refresh: forceRefresh,
    }),
  });

  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }

  return (await response.json()) as VideoData;
}

export async function fetchRecentVideos(limit = 15): Promise<RecentVideo[]> {
  const response = await fetch(
    `${API_BASE_URL}/api/videos/recent?limit=${encodeURIComponent(limit)}`
  );

  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }

  return (await response.json()) as RecentVideo[];
}

export async function saveVideoProgress(
  videoId: string,
  positionSeconds: number
): Promise<void> {
  if (!videoId || !Number.isFinite(positionSeconds) || positionSeconds < 0) {
    return;
  }
  await fetch(
    `${API_BASE_URL}/api/video/${encodeURIComponent(videoId)}/progress`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ position_seconds: positionSeconds }),
    }
  );
}

export async function saveVideoSyncOffset(
  videoId: string,
  syncOffsetSeconds: number
): Promise<void> {
  if (!videoId || !Number.isFinite(syncOffsetSeconds)) {
    return;
  }
  await fetch(
    `${API_BASE_URL}/api/video/${encodeURIComponent(videoId)}/sync-offset`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sync_offset_seconds: syncOffsetSeconds }),
    }
  );
}

export async function translateVideoBatch(params: {
  videoId: string;
  segmentIds: number[];
  targetLanguage: string;
  force?: boolean;
}): Promise<TranslateBatchResponse> {
  const response = await fetch(
    `${API_BASE_URL}/api/video/${encodeURIComponent(params.videoId)}/translate-batch`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        segment_ids: params.segmentIds,
        target_language: params.targetLanguage,
        force: params.force ?? false,
      }),
    }
  );

  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }

  return (await response.json()) as TranslateBatchResponse;
}

export async function startWhisperTranscription(params: {
  videoId: string;
  targetLanguage?: string;
  language?: string | null;
}): Promise<WhisperTranscribeStatus> {
  const response = await fetch(
    `${API_BASE_URL}/api/video/${encodeURIComponent(params.videoId)}/transcribe-whisper`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        target_language: params.targetLanguage ?? 'es',
        language: params.language ?? null,
      }),
    }
  );

  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }

  return (await response.json()) as WhisperTranscribeStatus;
}

export async function fetchWhisperStatus(
  videoId: string
): Promise<WhisperTranscribeStatus> {
  const response = await fetch(
    `${API_BASE_URL}/api/video/${encodeURIComponent(videoId)}/transcribe-status`
  );

  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }

  return (await response.json()) as WhisperTranscribeStatus;
}

export function beaconVideoProgress(
  videoId: string,
  positionSeconds: number
): void {
  if (!videoId || !Number.isFinite(positionSeconds) || positionSeconds < 0) {
    return;
  }
  const url = `${API_BASE_URL}/api/video/${encodeURIComponent(videoId)}/progress`;
  // Rule R-14: fetch(..., { keepalive: true }) supports CORS + PATCH reliably on pagehide/beforeunload
  void fetch(url, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ position_seconds: positionSeconds }),
    keepalive: true,
  }).catch(() => {
    // Best-effort save on page unload
  });
}

export async function fetchSavedItems(params?: {
  videoId?: string;
  category?: SavedItemCategory;
  search?: string;
}): Promise<SavedItem[]> {
  const query = new URLSearchParams();
  if (params?.videoId) query.set('video_id', params.videoId);
  if (params?.category) query.set('category', params.category);
  if (params?.search?.trim()) query.set('q', params.search.trim());

  const qs = query.toString();
  const response = await fetch(
    `${API_BASE_URL}/api/items${qs ? `?${qs}` : ''}`
  );

  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }

  return (await response.json()) as SavedItem[];
}

export async function createSavedItem(
  payload: CreateSavedItemPayload
): Promise<SavedItem> {
  const response = await fetch(`${API_BASE_URL}/api/items`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }

  return (await response.json()) as SavedItem;
}

export async function updateSavedItem(
  id: number,
  payload: UpdateSavedItemPayload
): Promise<SavedItem> {
  const response = await fetch(`${API_BASE_URL}/api/items/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }

  return (await response.json()) as SavedItem;
}

export async function deleteSavedItem(id: number): Promise<void> {
  const response = await fetch(`${API_BASE_URL}/api/items/${id}`, {
    method: 'DELETE',
  });

  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }
}

export async function explainWithAI(params: {
  selectedText: string;
  contextSentence: string;
  targetLanguage?: string;
  sourceLanguage?: string | null;
}): Promise<AIExplainResponse> {
  const response = await fetch(`${API_BASE_URL}/api/ai/explain`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      selected_text: params.selectedText,
      context_sentence: params.contextSentence,
      target_language: params.targetLanguage ?? 'Español',
      source_language: params.sourceLanguage ?? null,
    }),
  });

  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }

  return (await response.json()) as AIExplainResponse;
}
