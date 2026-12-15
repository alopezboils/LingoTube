import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { BookOpen, Brain, Captions, Play, WifiOff } from 'lucide-react';
import {
  beaconVideoProgress,
  createSavedItem,
  deleteSavedItem,
  explainWithAI,
  fetchRecentVideos,
  fetchSavedItems,
  fetchWhisperStatus,
  loadVideo,
  saveVideoProgress,
  saveVideoSyncOffset,
  startWhisperTranscription,
  translateVideoBatch,
  updateSavedItem,
} from './api/client';
import { FlashcardModal } from './components/FlashcardModal';
import { HighlightPopover } from './components/HighlightPopover';
import { PlayerPanel } from './components/PlayerPanel';
import { ResizeHandle } from './components/ResizeHandle';
import { ShortcutsModal } from './components/ShortcutsModal';
import { TopBar } from './components/TopBar';
import { TranscriptPanel } from './components/TranscriptPanel';
import { VocabularyPanel } from './components/VocabularyPanel';
import { useYouTubePlayer } from './hooks/useYouTubePlayer';
import type {
  ActiveSyncState,
  PendingSelection,
  RecentVideo,
  SavedItem,
  SavedItemCategory,
  TranscriptSegment,
  UpdateSavedItemPayload,
  VideoData,
  WhisperJobStatus,
  WhisperTranscribeStatus,
} from './types';
import {
  buildSegmentHighlightsMap,
  extractSelectionFromDOM,
} from './utils/highlights';
import {
  clearPendingItemUpdates,
  loadOfflineItemsCache,
  loadPendingItemUpdates,
  queuePendingItemUpdate,
  saveOfflineItemsCache,
} from './utils/offlineCache';
import { findActiveSyncState } from './utils/transcriptSync';

const DEFAULT_LEFT = 25;
const DEFAULT_CENTER = 45;
const DEFAULT_RIGHT = 30;

const MIN_LEFT = 15;
const MIN_CENTER = 28;
const MIN_RIGHT = 18;

const ACTIVE_WHISPER_STATUSES: ReadonlySet<WhisperJobStatus> = new Set([
  'queued',
  'downloading_audio',
  'loading_model',
  'transcribing',
  'saving',
]);

type DividerId = 'left' | 'right' | null;
type MobileTab = 'player' | 'transcript' | 'vocabulary';

export function App() {
  // Responsive breakpoint (desktop keeps 3 resizable columns; mobile uses bottom tabs)
  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window !== 'undefined'
      ? window.matchMedia('(min-width: 1024px)').matches
      : true
  );
  const [mobileTab, setMobileTab] = useState<MobileTab>('player');
  const [isOfflineMode, setIsOfflineMode] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(min-width: 1024px)');
    const onChange = (event: MediaQueryListEvent) => {
      setIsDesktop(event.matches);
    };
    setIsDesktop(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // Column widths in percentages (always sum to 100)
  const [widths, setWidths] = useState<[number, number, number]>([
    DEFAULT_LEFT,
    DEFAULT_CENTER,
    DEFAULT_RIGHT,
  ]);
  const [activeDivider, setActiveDivider] = useState<DividerId>(null);
  const workspaceRef = useRef<HTMLDivElement>(null);

  // Backend video + transcript + recent history + saved items state
  const [urlInput, setUrlInput] = useState('');
  const [videoData, setVideoData] = useState<VideoData | null>(null);
  const [recentVideos, setRecentVideos] = useState<RecentVideo[]>([]);
  const [savedItems, setSavedItems] = useState<SavedItem[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Highlighter popover state
  const [pendingSelection, setPendingSelection] =
    useState<PendingSelection | null>(null);
  const [isSavingHighlight, setIsSavingHighlight] = useState(false);

  // Background AI enrichment status per saved item ID
  const [analyzingIds, setAnalyzingIds] = useState<Set<number>>(
    () => new Set()
  );
  const [aiStatusById, setAiStatusById] = useState<Record<number, string>>({});

  // Flashcard review modal (IDs resolved live against savedItems) & shortcuts modal state
  const [reviewItemIds, setReviewItemIds] = useState<number[] | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [hideTranslation, setHideTranslation] = useState(true);

  // Target translation language, batch AI translation state & per-video sync offset
  const [targetLanguage, setTargetLanguage] = useState('es');
  const [isTranslatingBatch, setIsTranslatingBatch] = useState(false);
  const [translationNotice, setTranslationNotice] = useState<string | null>(
    null
  );
  const [syncOffset, setSyncOffset] = useState(0);
  const [whisperStatus, setWhisperStatus] =
    useState<WhisperTranscribeStatus | null>(null);

  // Initial seek configuration when loading a video from history or saved card
  const [playerStartConfig, setPlayerStartConfig] = useState<{
    startSeconds: number;
    autoPlay: boolean;
    loadNonce: number;
  }>({ startSeconds: 0, autoPlay: false, loadNonce: 0 });

  // Active karaoke position — updated ONLY when segmentIndex or wordIndex actually changes
  const [syncState, setSyncState] = useState<ActiveSyncState>({
    segmentIndex: -1,
    wordIndex: -1,
  });
  const [loopPhrase, setLoopPhrase] = useState(false);

  // Refs for zero-re-render access inside the ~60ms requestAnimationFrame loop
  const segmentsRef = useRef<TranscriptSegment[]>([]);
  const savedItemsRef = useRef<SavedItem[]>([]);
  const videoIdRef = useRef<string | null>(null);
  const targetLanguageRef = useRef<string>('es');
  const syncOffsetRef = useRef<number>(0);
  const latestTimeRef = useRef<number>(0);
  const lastSavedPosRef = useRef<number>(0);
  const lastSavedAtRef = useRef<number>(0);
  const syncStateRef = useRef<ActiveSyncState>(syncState);
  const loopPhraseRef = useRef(loopPhrase);
  const loopSegmentIndexRef = useRef<number>(-1);
  const seekCooldownUntilRef = useRef<number>(0);
  const loadRequestSeqRef = useRef<number>(0);
  const loadAbortRef = useRef<AbortController | null>(null);
  const isPlayingRef = useRef(false);
  const pendingSelectionRef = useRef<PendingSelection | null>(null);
  const wasPlayingBeforeHighlightRef = useRef(false);
  const inFlightBatchIdsRef = useRef<Set<string>>(new Set());
  const aiTranslateUnavailableRef = useRef<boolean>(false);
  const seekToRef = useRef<(seconds: number, autoPlay?: boolean) => void>(
    () => {}
  );

  segmentsRef.current = videoData?.segments ?? [];
  savedItemsRef.current = savedItems;
  videoIdRef.current = videoData?.video_id ?? null;
  targetLanguageRef.current = targetLanguage;
  syncOffsetRef.current = syncOffset;
  syncStateRef.current = syncState;
  loopPhraseRef.current = loopPhrase;
  pendingSelectionRef.current = pendingSelection;

  const persistProgress = useCallback(
    (videoId: string | null, seconds: number, force = false) => {
      if (!videoId || !Number.isFinite(seconds) || seconds < 0) return;
      const now = Date.now();
      if (
        !force &&
        (now - lastSavedAtRef.current < 3000 ||
          Math.abs(seconds - lastSavedPosRef.current) < 1)
      ) {
        return;
      }
      lastSavedAtRef.current = now;
      lastSavedPosRef.current = seconds;
      void saveVideoProgress(videoId, seconds).catch(() => {
        // Ignore transient network errors during background progress saves
      });
      // Rule R-02: never mutate recentVideos inside the 60ms rAF loop; update only on force (pause/switch)
      if (force) {
        setRecentVideos((prev) =>
          prev.map((v) =>
            v.video_id === videoId
              ? { ...v, last_position_seconds: seconds }
              : v
          )
        );
      }
    },
    []
  );

  const handleTimeSample = useCallback(
    (currentTime: number) => {
      latestTimeRef.current = currentTime;
      if (videoIdRef.current && currentTime > 0) {
        persistProgress(videoIdRef.current, currentTime, false);
      }

      const segments = segmentsRef.current;
      if (segments.length === 0) return;

      // Rule R-05: ignore stale YouTube getCurrentTime() ticks during seek/buffering cooldown
      if (performance.now() < seekCooldownUntilRef.current) {
        return;
      }

      const adjustedTime = Math.max(0, currentTime + syncOffsetRef.current);
      const prev = syncStateRef.current;

      // Shadowing Mode (A-B phrase loop): lock onto the active phrase and repeat continuously
      if (loopPhraseRef.current) {
        const targetIdx =
          loopSegmentIndexRef.current >= 0
            ? loopSegmentIndexRef.current
            : Math.max(0, prev.segmentIndex);
        const loopSeg = segments[targetIdx];
        if (loopSeg) {
          if (adjustedTime >= loopSeg.end - 0.04) {
            const seekTarget = Math.max(0, loopSeg.start - syncOffsetRef.current);
            seekCooldownUntilRef.current = performance.now() + 450;
            seekToRef.current(seekTarget, true);
            return;
          }
          // Keep sync locked inside the shadowed phrase while looping
          const clampedTime = Math.max(loopSeg.start, adjustedTime);
          const next = findActiveSyncState(segments, clampedTime, targetIdx);
          const lockedNext: ActiveSyncState = {
            segmentIndex: targetIdx,
            wordIndex: next.segmentIndex === targetIdx ? next.wordIndex : 0,
          };
          if (
            lockedNext.segmentIndex !== prev.segmentIndex ||
            lockedNext.wordIndex !== prev.wordIndex
          ) {
            syncStateRef.current = lockedNext;
            setSyncState(lockedNext);
          }
          return;
        }
      }

      const next = findActiveSyncState(segments, adjustedTime, prev.segmentIndex);
      if (
        next.segmentIndex !== prev.segmentIndex ||
        next.wordIndex !== prev.wordIndex
      ) {
        syncStateRef.current = next;
        setSyncState(next);
      }
    },
    [persistProgress]
  );

  const {
    containerRef: playerContainerRef,
    isReady: isPlayerReady,
    isPlaying,
    playbackRate,
    play,
    pause,
    togglePlayPause,
    seekTo,
    setSpeed,
  } = useYouTubePlayer({
    videoId: videoData?.video_id ?? null,
    startSeconds: playerStartConfig.startSeconds,
    autoPlayOnLoad: playerStartConfig.autoPlay,
    loadNonce: playerStartConfig.loadNonce,
    onTimeSample: handleTimeSample,
    pollIntervalMs: 60,
  });

  isPlayingRef.current = isPlaying;
  seekToRef.current = seekTo;

  // Flush playback position immediately whenever video pauses
  useEffect(() => {
    if (!isPlaying && videoIdRef.current && latestTimeRef.current > 0) {
      persistProgress(videoIdRef.current, latestTimeRef.current, true);
    }
  }, [isPlaying, persistProgress]);

  // Flush playback position on tab close / pagehide via sendBeacon
  useEffect(() => {
    const handleUnload = () => {
      if (videoIdRef.current && latestTimeRef.current > 0) {
        beaconVideoProgress(videoIdRef.current, latestTimeRef.current);
      }
    };
    window.addEventListener('pagehide', handleUnload);
    window.addEventListener('beforeunload', handleUnload);
    return () => {
      window.removeEventListener('pagehide', handleUnload);
      window.removeEventListener('beforeunload', handleUnload);
    };
  }, []);

  const refreshRecentVideos = useCallback(async (retries = 0) => {
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const list = await fetchRecentVideos(15);
        setRecentVideos(list);
        return;
      } catch {
        if (attempt < retries) {
          await new Promise((resolve) => window.setTimeout(resolve, 1200));
        }
      }
    }
  }, []);

  const refreshSavedItems = useCallback(async (retries = 0) => {
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        // Flush any queued offline Flashcard ratings before reading fresh state
        const pending = loadPendingItemUpdates();
        if (pending.length > 0) {
          const syncedIds = new Set<number>();
          for (const entry of pending) {
            try {
              await updateSavedItem(entry.id, entry.payload);
              syncedIds.add(entry.id);
            } catch {
              // Keep unsynced entries queued for the next reconnect
            }
          }
          if (syncedIds.size > 0) {
            clearPendingItemUpdates(syncedIds);
          }
        }

        const items = await fetchSavedItems();
        setSavedItems(items);
        saveOfflineItemsCache(items);
        setIsOfflineMode(false);
        return;
      } catch {
        if (attempt < retries) {
          await new Promise((resolve) => window.setTimeout(resolve, 1200));
        }
      }
    }

    // Backend unreachable (e.g., mobile PWA away from PC): serve cached Flashcards offline
    const cachedItems = loadOfflineItemsCache();
    setIsOfflineMode(true);
    if (cachedItems.length > 0) {
      setSavedItems(cachedItems);
      setMobileTab('vocabulary');
    }
  }, []);

  useEffect(() => {
    void refreshRecentVideos(2);
    void refreshSavedItems(2);
  }, [refreshRecentVideos, refreshSavedItems]);

  // Re-sync queued offline Flashcard ratings automatically when connection returns
  useEffect(() => {
    const handleOnline = () => {
      void refreshSavedItems(1);
      void refreshRecentVideos(1);
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [refreshSavedItems, refreshRecentVideos]);

  // Precompute permanent word highlights for the current video (preserves React.memo on rows)
  const segments = videoData?.segments ?? [];
  const currentVideoItems = useMemo(() => {
    if (!videoData?.video_id) return [];
    return savedItems.filter((item) => item.video_id === videoData.video_id);
  }, [savedItems, videoData?.video_id]);

  const highlightsBySegment = useMemo(
    () => buildSegmentHighlightsMap(segments, currentVideoItems),
    [segments, currentVideoItems]
  );

  // Column divider resize logic
  const startResize = useCallback(
    (divider: Exclude<DividerId, null>) =>
      (event: ReactPointerEvent<HTMLDivElement>) => {
        event.preventDefault();
        setActiveDivider(divider);
      },
    []
  );

  const resetWidths = useCallback(() => {
    setWidths([DEFAULT_LEFT, DEFAULT_CENTER, DEFAULT_RIGHT]);
  }, []);

  useEffect(() => {
    if (!activeDivider) return;

    // Rule R-03: batch pointermove column width updates via requestAnimationFrame
    let rafId: number | null = null;
    let pendingClientX = 0;

    const applyResize = () => {
      rafId = null;
      const container = workspaceRef.current;
      if (!container) return;

      const rect = container.getBoundingClientRect();
      if (rect.width <= 0) return;

      const pointerPercent = ((pendingClientX - rect.left) / rect.width) * 100;

      setWidths(([left, _center, right]) => {
        if (activeDivider === 'left') {
          const maxLeft = 100 - right - MIN_CENTER;
          const nextLeft = Math.min(Math.max(pointerPercent, MIN_LEFT), maxLeft);
          const nextCenter = 100 - nextLeft - right;
          return [nextLeft, nextCenter, right];
        } else {
          const minDividerPos = left + MIN_CENTER;
          const maxDividerPos = 100 - MIN_RIGHT;
          const clampedPos = Math.min(
            Math.max(pointerPercent, minDividerPos),
            maxDividerPos
          );
          const nextCenter = clampedPos - left;
          const nextRight = 100 - clampedPos;
          return [left, nextCenter, nextRight];
        }
      });
    };

    const handlePointerMove = (event: PointerEvent) => {
      pendingClientX = event.clientX;
      if (rafId === null) {
        rafId = window.requestAnimationFrame(applyResize);
      }
    };

    const handlePointerUp = () => {
      setActiveDivider(null);
    };

    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);

    return () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, [activeDivider]);

  // Load video metadata & synchronized transcript from POST /api/video/load
  const handleLoadVideo = useCallback(
    async (
      rawUrl: string,
      seekAfterLoad?: number,
      autoPlayAfterLoad = false,
      overrideTargetLang?: string,
      forceRefresh = false
    ) => {
      const trimmed = rawUrl.trim();
      if (!trimmed) return;

      const langToLoad = (overrideTargetLang ?? targetLanguageRef.current).trim() || 'es';

      // Save progress of currently open video before switching
      if (videoIdRef.current && latestTimeRef.current > 0) {
        persistProgress(videoIdRef.current, latestTimeRef.current, true);
      }

      // Rule R-07: cancel any previous in-flight video load and guard with sequence counter
      loadAbortRef.current?.abort();
      const abortController = new AbortController();
      loadAbortRef.current = abortController;
      const reqSeq = ++loadRequestSeqRef.current;

      setPendingSelection(null);
      wasPlayingBeforeHighlightRef.current = false;
      setLoopPhrase(false);
      loopSegmentIndexRef.current = -1;
      inFlightBatchIdsRef.current.clear();
      aiTranslateUnavailableRef.current = false;
      setTranslationNotice(null);
      setWhisperStatus(null);
      setIsLoading(true);
      setErrorMessage(null);

      try {
        const data = await loadVideo(
          trimmed,
          langToLoad,
          forceRefresh,
          abortController.signal
        );
        if (reqSeq !== loadRequestSeqRef.current) {
          return;
        }
        const resumeSeconds =
          seekAfterLoad != null
            ? seekAfterLoad
            : data.last_position_seconds >= 1
            ? data.last_position_seconds
            : 0;
        const loadedOffset = Number.isFinite(data.sync_offset_seconds)
          ? data.sync_offset_seconds
          : 0;

        setPlayerStartConfig((prev) => ({
          startSeconds: resumeSeconds,
          autoPlay: autoPlayAfterLoad || seekAfterLoad != null,
          loadNonce: prev.loadNonce + 1,
        }));
        syncOffsetRef.current = loadedOffset;
        setSyncOffset(loadedOffset);
        latestTimeRef.current = resumeSeconds;
        lastSavedPosRef.current = resumeSeconds;
        lastSavedAtRef.current = Date.now();

        setVideoData(data);
        setUrlInput(data.url);
        const adjustedResume = Math.max(0, resumeSeconds + loadedOffset);
        const initialSync: ActiveSyncState =
          resumeSeconds > 0
            ? findActiveSyncState(data.segments, adjustedResume, 0)
            : data.segments.length > 0
            ? { segmentIndex: 0, wordIndex: -1 }
            : { segmentIndex: -1, wordIndex: -1 };
        syncStateRef.current = initialSync;
        setSyncState(initialSync);
        void refreshRecentVideos();

        // Re-attach progress bar if a background Whisper job is already running for this video
        void fetchWhisperStatus(data.video_id)
          .then((statusRes) => {
            if (
              videoIdRef.current === data.video_id &&
              ACTIVE_WHISPER_STATUSES.has(statusRes.status)
            ) {
              setWhisperStatus(statusRes);
            }
          })
          .catch(() => {
            // Ignore transient status lookup failures on load
          });
      } catch (err) {
        if (
          reqSeq !== loadRequestSeqRef.current ||
          (err instanceof DOMException && err.name === 'AbortError')
        ) {
          return;
        }
        const message =
          err instanceof Error
            ? err.message
            : 'No se pudo cargar el vídeo. Comprueba que el backend está activo.';
        setErrorMessage(message);
      } finally {
        if (reqSeq === loadRequestSeqRef.current) {
          setIsLoading(false);
        }
      }
    },
    [refreshRecentVideos, persistProgress]
  );

  // Level 2: Batch contextual translation with Gemini (current + next 19 segments), cached in SQLite
  const requestBatchTranslation = useCallback(
    async (startIndex: number, force = false) => {
      const currentVideoId = videoIdRef.current;
      const segs = segmentsRef.current;
      const lang = targetLanguageRef.current;
      if (!currentVideoId || segs.length === 0) return;

      if (!force && aiTranslateUnavailableRef.current) return;

      const safeStart = Math.max(0, Math.min(startIndex, segs.length - 1));
      const slice = segs.slice(safeStart, safeStart + 20);
      const targetIds: number[] = [];

      for (const seg of slice) {
        const key = `${currentVideoId}:${lang}:${seg.id}`;
        if (inFlightBatchIdsRef.current.has(key)) continue;
        if (!force && seg.translation && seg.translation.trim()) continue;
        targetIds.push(seg.id);
      }

      if (targetIds.length === 0) return;

      const inflightKeys = targetIds.map((id) => `${currentVideoId}:${lang}:${id}`);
      for (const k of inflightKeys) inFlightBatchIdsRef.current.add(k);

      setIsTranslatingBatch(true);
      if (force) {
        aiTranslateUnavailableRef.current = false;
        setTranslationNotice(null);
      }

      try {
        const res = await translateVideoBatch({
          videoId: currentVideoId,
          segmentIds: targetIds,
          targetLanguage: lang,
          force,
        });

        // Ignore stale response if user switched videos or language meanwhile
        if (
          videoIdRef.current !== currentVideoId ||
          targetLanguageRef.current !== lang
        ) {
          return;
        }

        if (res.available && Object.keys(res.translations).length > 0) {
          aiTranslateUnavailableRef.current = false;
          setTranslationNotice(res.message ?? null);
          const nextLabel =
            res.provider === 'gemini' ? `${lang}-ai` : `${lang}-free`;
          setVideoData((prev) => {
            if (!prev || prev.video_id !== currentVideoId) return prev;
            const updatedSegments = prev.segments.map((seg) => {
              const translated = res.translations[String(seg.id)];
              return translated ? { ...seg, translation: translated } : seg;
            });
            return {
              ...prev,
              translation_language:
                res.provider === 'gemini'
                  ? nextLabel
                  : prev.translation_language ?? nextLabel,
              segments: updatedSegments,
            };
          });
        } else if (!res.available) {
          aiTranslateUnavailableRef.current = true;
          setTranslationNotice(
            res.message ??
              'No se pudo traducir este bloque ahora mismo. Comprueba tu conexión.'
          );
        }
      } catch (err) {
        setTranslationNotice(
          err instanceof Error
            ? err.message
            : 'No se pudo traducir este bloque con IA.'
        );
      } finally {
        for (const k of inflightKeys) inFlightBatchIdsRef.current.delete(k);
        setIsTranslatingBatch(inFlightBatchIdsRef.current.size > 0);
      }
    },
    []
  );

  // Automatically fetch Gemini batch translations when current segment has no translation yet
  useEffect(() => {
    if (!videoData || videoData.segments.length === 0) return;
    const idx = Math.max(0, syncState.segmentIndex);
    const seg = videoData.segments[idx];
    if (!seg || (seg.translation && seg.translation.trim())) return;

    const srcBase = (videoData.language ?? '').toLowerCase().split('-')[0];
    const tgtBase = targetLanguage.toLowerCase().split('-')[0];
    if (srcBase && tgtBase && srcBase === tgtBase) return;

    void requestBatchTranslation(idx, false);
  }, [
    videoData?.video_id,
    videoData?.language,
    syncState.segmentIndex,
    targetLanguage,
    requestBatchTranslation,
  ]);

  const handleTargetLanguageChange = useCallback(
    (newLang: string) => {
      setTargetLanguage(newLang);
      targetLanguageRef.current = newLang;
      if (videoData?.url) {
        void handleLoadVideo(
          videoData.url,
          latestTimeRef.current,
          isPlayingRef.current,
          newLang,
          false
        );
      }
    },
    [videoData?.url, handleLoadVideo]
  );

  const handleReloadNoCache = useCallback(() => {
    if (!videoData?.url) return;
    void handleLoadVideo(
      videoData.url,
      latestTimeRef.current,
      isPlayingRef.current,
      targetLanguageRef.current,
      true
    );
  }, [videoData?.url, handleLoadVideo]);

  const applySyncOffset = useCallback(
    (nextOffset: number) => {
      const clamped = Math.round(Math.max(-5, Math.min(5, nextOffset)) * 10) / 10;
      const cleanOffset = Object.is(clamped, -0) ? 0 : clamped;
      syncOffsetRef.current = cleanOffset;
      setSyncOffset(cleanOffset);
      handleTimeSample(latestTimeRef.current);

      const vid = videoIdRef.current;
      if (vid) {
        void saveVideoSyncOffset(vid, cleanOffset).catch(() => {
          // Ignore transient network errors while persisting sync offset
        });
      }
    },
    [handleTimeSample]
  );

  const handleAdjustSyncOffset = useCallback(
    (delta: number) => {
      applySyncOffset(syncOffsetRef.current + delta);
    },
    [applySyncOffset]
  );

  const handleResetSyncOffset = useCallback(() => {
    applySyncOffset(0);
  }, [applySyncOffset]);

  // On-demand local Whisper transcription improvement (runs in backend background thread)
  const handleImproveWithWhisper = useCallback(async () => {
    const currentVideo = videoData;
    if (!currentVideo) return;
    if (whisperStatus && ACTIVE_WHISPER_STATUSES.has(whisperStatus.status)) {
      return;
    }

    try {
      const res = await startWhisperTranscription({
        videoId: currentVideo.video_id,
        targetLanguage: targetLanguageRef.current,
        language: currentVideo.language,
      });
      if (videoIdRef.current === currentVideo.video_id) {
        setWhisperStatus(res);
      }
    } catch (err) {
      if (videoIdRef.current === currentVideo.video_id) {
        setWhisperStatus({
          video_id: currentVideo.video_id,
          available: false,
          status: 'error',
          progress: 0,
          message:
            err instanceof Error
              ? err.message
              : 'No se pudo iniciar la transcripción con Whisper.',
          model: null,
          device: null,
          language: currentVideo.language,
          segments_count: null,
        });
      }
    }
  }, [videoData, whisperStatus]);

  // Poll Whisper background job status until completed / error / unavailable
  useEffect(() => {
    const activeVideoId = videoData?.video_id;
    const activeVideoUrl = videoData?.url;
    if (
      !activeVideoId ||
      !activeVideoUrl ||
      !whisperStatus ||
      whisperStatus.video_id !== activeVideoId ||
      !ACTIVE_WHISPER_STATUSES.has(whisperStatus.status)
    ) {
      return;
    }

    let cancelled = false;

    const poll = async () => {
      try {
        const nextStatus = await fetchWhisperStatus(activeVideoId);
        if (cancelled || videoIdRef.current !== activeVideoId) return;

        setWhisperStatus(nextStatus);

        if (nextStatus.status === 'completed') {
          const refreshed = await loadVideo(
            activeVideoUrl,
            targetLanguageRef.current,
            false
          );
          if (cancelled || videoIdRef.current !== activeVideoId) return;

          inFlightBatchIdsRef.current.clear();
          setVideoData(refreshed);
          const adjustedNow = Math.max(
            0,
            latestTimeRef.current + syncOffsetRef.current
          );
          const nextSync = findActiveSyncState(
            refreshed.segments,
            adjustedNow,
            0
          );
          syncStateRef.current = nextSync;
          setSyncState(nextSync);
        }
      } catch {
        // Keep polling on transient network hiccups
      }
    };

    const timerId = window.setInterval(() => {
      void poll();
    }, 1500);

    return () => {
      cancelled = true;
      window.clearInterval(timerId);
    };
  }, [videoData?.video_id, videoData?.url, whisperStatus?.video_id, whisperStatus?.status]);

  const handleSelectRecent = useCallback(
    (video: RecentVideo) => {
      setUrlInput(video.url);
      const resumeAt =
        video.last_position_seconds >= 1 ? video.last_position_seconds : undefined;
      void handleLoadVideo(video.url, resumeAt, resumeAt != null);
    },
    [handleLoadVideo]
  );

  // Stable callback so memoized TranscriptRow items never break memoization
  const handleSeekToWord = useCallback(
    (seconds: number, segmentIndex: number, wordIndex: number) => {
      const next: ActiveSyncState = { segmentIndex, wordIndex };
      syncStateRef.current = next;
      if (loopPhraseRef.current) {
        loopSegmentIndexRef.current = segmentIndex;
      }
      seekCooldownUntilRef.current = performance.now() + 220;
      setSyncState(next);
      seekTo(seconds, true);
    },
    [seekTo]
  );

  const handleToggleLoopPhrase = useCallback(() => {
    setLoopPhrase((prev) => {
      const next = !prev;
      if (next) {
        const idx = Math.max(0, syncStateRef.current.segmentIndex);
        loopSegmentIndexRef.current = idx;
        const target = segmentsRef.current[idx];
        if (target) {
          const nextSync: ActiveSyncState = { segmentIndex: idx, wordIndex: 0 };
          syncStateRef.current = nextSync;
          setSyncState(nextSync);
          seekToRef.current(target.start, true);
        }
      } else {
        loopSegmentIndexRef.current = -1;
      }
      return next;
    });
  }, []);

  const handlePrevSegment = useCallback(() => {
    const segs = segmentsRef.current;
    const prevIdx = Math.max(0, syncStateRef.current.segmentIndex - 1);
    const target = segs[prevIdx];
    if (!target) return;
    handleSeekToWord(target.start, prevIdx, 0);
  }, [handleSeekToWord]);

  const handleNextSegment = useCallback(() => {
    const segs = segmentsRef.current;
    if (segs.length === 0) return;
    const nextIdx = Math.min(
      segs.length - 1,
      syncStateRef.current.segmentIndex + 1
    );
    const target = segs[nextIdx];
    if (!target) return;
    handleSeekToWord(target.start, nextIdx, 0);
  }, [handleSeekToWord]);

  const handleRepeatPhrase = useCallback(() => {
    const segs = segmentsRef.current;
    const idx = Math.max(0, syncStateRef.current.segmentIndex);
    const target = segs[idx];
    if (!target) return;
    handleSeekToWord(target.start, idx, 0);
  }, [handleSeekToWord]);

  // --- Highlighter Mechanics ---
  const closePopoverAndMaybeResume = useCallback(() => {
    window.getSelection()?.removeAllRanges();
    setPendingSelection(null);
    if (wasPlayingBeforeHighlightRef.current) {
      wasPlayingBeforeHighlightRef.current = false;
      play();
    }
  }, [play]);

  const handleTextMouseUp = useCallback(() => {
    const extracted = extractSelectionFromDOM(segmentsRef.current);
    if (!extracted) return;

    // Auto-pause only on entering highlight mode, remembering prior playing state
    if (!pendingSelectionRef.current) {
      wasPlayingBeforeHighlightRef.current = isPlayingRef.current;
      if (isPlayingRef.current) {
        pause();
      }
    }

    setPendingSelection(extracted);
  }, [pause]);

  // Rule R-09: capture mouseup at document level whenever a drag starts inside a
  // highlightable transcript/subtitle block, so releasing outside <p> still opens the popover.
  useEffect(() => {
    const handleMouseDown = (event: MouseEvent) => {
      const target = event.target as Element | null;
      if (!target?.closest('[data-highlightable-segment]')) return;

      const handleDocMouseUp = () => {
        handleTextMouseUp();
      };
      document.addEventListener('mouseup', handleDocMouseUp, { once: true });
    };

    document.addEventListener('mousedown', handleMouseDown);
    return () => document.removeEventListener('mousedown', handleMouseDown);
  }, [handleTextMouseUp]);

  // Mobile touch selection support inside highlightable transcript/subtitle blocks
  useEffect(() => {
    let touchTimer: number | null = null;
    const handleTouchEnd = (event: TouchEvent) => {
      const target = event.target as Element | null;
      if (!target?.closest('[data-highlightable-segment]')) return;
      if (touchTimer !== null) window.clearTimeout(touchTimer);
      touchTimer = window.setTimeout(() => {
        touchTimer = null;
        handleTextMouseUp();
      }, 90);
    };
    document.addEventListener('touchend', handleTouchEnd, { passive: true });
    return () => {
      if (touchTimer !== null) window.clearTimeout(touchTimer);
      document.removeEventListener('touchend', handleTouchEnd);
    };
  }, [handleTextMouseUp]);

  // Deep-link support for browser extension & mobile sharing: /?url=<yt_url>&t=<seconds>
  const deepLinkHandledRef = useRef(false);
  useEffect(() => {
    if (deepLinkHandledRef.current || typeof window === 'undefined') return;
    deepLinkHandledRef.current = true;

    const params = new URLSearchParams(window.location.search);
    const rawTarget = (params.get('url') ?? params.get('v') ?? '').trim();
    if (!rawTarget) return;

    const normalizedUrl = /^[A-Za-z0-9_-]{11}$/.test(rawTarget)
      ? `https://www.youtube.com/watch?v=${rawTarget}`
      : rawTarget;

    const rawTime = Number(params.get('t') ?? '');
    const seekAt =
      Number.isFinite(rawTime) && rawTime > 0 ? Math.floor(rawTime) : undefined;

    setUrlInput(normalizedUrl);
    setMobileTab('player');
    void handleLoadVideo(normalizedUrl, seekAt, false);

    // Clean query string so refreshing later does not override user's progress
    window.history.replaceState({}, '', window.location.pathname);
  }, [handleLoadVideo]);

  const enrichItemWithAI = useCallback(
    async (item: SavedItem, sourceLanguage?: string | null) => {
      setAnalyzingIds((prev) => {
        const next = new Set(prev);
        next.add(item.id);
        return next;
      });
      setAiStatusById((prev) => {
        if (!(item.id in prev)) return prev;
        const copy = { ...prev };
        delete copy[item.id];
        return copy;
      });

      try {
        const explanation = await explainWithAI({
          selectedText: item.text,
          contextSentence: item.context_sentence,
          targetLanguage: 'Español',
          sourceLanguage: sourceLanguage ?? null,
        });

        // Skip update if user already deleted this card while AI was working
        const latestItem = savedItemsRef.current.find((i) => i.id === item.id);
        if (!latestItem) return;

        if (explanation.available && explanation.meaning) {
          const updated = await updateSavedItem(item.id, {
            meaning: latestItem.meaning || explanation.meaning,
            is_idiom: explanation.is_idiom,
            literal_translation: explanation.literal_translation,
            register: explanation.register,
            extra_example: explanation.extra_example,
          });
          setSavedItems((prev) => {
            const next = prev.map((entry) =>
              entry.id === item.id ? updated : entry
            );
            saveOfflineItemsCache(next);
            return next;
          });
        } else if (explanation.message) {
          setAiStatusById((prev) => ({
            ...prev,
            [item.id]: explanation.message as string,
          }));
        }
      } catch {
        setAiStatusById((prev) => ({
          ...prev,
          [item.id]:
            'No se pudo analizar con IA. Haz clic para editar manualmente.',
        }));
      } finally {
        setAnalyzingIds((prev) => {
          const next = new Set(prev);
          next.delete(item.id);
          return next;
        });
      }
    },
    []
  );

  const handleSaveHighlight = useCallback(
    async (category: SavedItemCategory, color: string, notes: string) => {
      const sel = pendingSelectionRef.current;
      if (!sel || !videoData) return;

      setIsSavingHighlight(true);
      try {
        const created = await createSavedItem({
          video_id: videoData.video_id,
          video_title: videoData.title,
          text: sel.text,
          context_sentence: sel.contextSentence,
          timestamp: sel.timestamp,
          category,
          color,
          notes: notes || null,
        });
        setSavedItems((prev) => {
          const next = [created, ...prev];
          saveOfflineItemsCache(next);
          return next;
        });
        closePopoverAndMaybeResume();

        // Fire-and-forget contextual AI explanation in the background (zero UI latency)
        void enrichItemWithAI(created, videoData.language);
      } catch (err) {
        setErrorMessage(
          err instanceof Error
            ? err.message
            : 'No se pudo guardar el elemento subrayado.'
        );
      } finally {
        setIsSavingHighlight(false);
      }
    },
    [videoData, closePopoverAndMaybeResume, enrichItemWithAI]
  );

  const handleUpdateSavedItem = useCallback(
    async (id: number, payload: UpdateSavedItemPayload) => {
      try {
        const updated = await updateSavedItem(id, payload);
        setIsOfflineMode(false);
        setSavedItems((prev) => {
          const next = prev.map((item) => (item.id === id ? updated : item));
          saveOfflineItemsCache(next);
          return next;
        });
      } catch (err) {
        // Offline Flashcard fallback: apply rating locally and queue sync for reconnect
        queuePendingItemUpdate(id, payload);
        setIsOfflineMode(true);
        setSavedItems((prev) => {
          const next = prev.map((item) =>
            item.id === id ? { ...item, ...payload } : item
          );
          saveOfflineItemsCache(next);
          return next;
        });
        if (!('mastery_level' in payload)) {
          setErrorMessage(
            err instanceof Error
              ? err.message
              : 'Sin conexión con el PC: el cambio se sincronizará al reconectar.'
          );
        }
      }
    },
    []
  );

  const handleDeleteSavedItem = useCallback(async (id: number) => {
    try {
      await deleteSavedItem(id);
      setSavedItems((prev) => {
        const next = prev.filter((item) => item.id !== id);
        saveOfflineItemsCache(next);
        return next;
      });
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'No se pudo eliminar la tarjeta guardada.'
      );
    }
  }, []);

  const handleJumpToSavedItem = useCallback(
    (item: SavedItem) => {
      setMobileTab('player');
      // Seek 1 second before the exact timestamp so the user hears the surrounding context
      const contextStart = Math.max(0, Number((item.timestamp - 1).toFixed(3)));
      if (videoData?.video_id === item.video_id) {
        const target = findActiveSyncState(
          segmentsRef.current,
          contextStart,
          syncStateRef.current.segmentIndex
        );
        handleSeekToWord(
          contextStart,
          Math.max(0, target.segmentIndex),
          Math.max(0, target.wordIndex)
        );
      } else {
        const url = `https://www.youtube.com/watch?v=${item.video_id}`;
        setUrlInput(url);
        void handleLoadVideo(url, contextStart);
      }
    },
    [videoData?.video_id, handleSeekToWord, handleLoadVideo]
  );

  const handleStartReview = useCallback(
    (itemsToReview: SavedItem[]) => {
      if (itemsToReview.length === 0) return;
      if (isPlayingRef.current) {
        pause();
      }
      setShortcutsOpen(false);
      setReviewItemIds(itemsToReview.map((item) => item.id));
    },
    [pause]
  );

  const reviewDeck = useMemo(() => {
    if (reviewItemIds === null) return null;
    const allowed = new Set(reviewItemIds);
    return savedItems.filter((item) => allowed.has(item.id));
  }, [reviewItemIds, savedItems]);

  // Stable callbacks for memoized TopBar & VocabularyPanel (Rule R-01)
  const handleTopBarLoadVideo = useCallback(
    (url: string) => {
      void handleLoadVideo(url);
    },
    [handleLoadVideo]
  );

  const handleOpenShortcuts = useCallback(() => {
    setShortcutsOpen(true);
  }, []);

  const handleRetryExplain = useCallback(
    (item: SavedItem) => {
      const lang =
        item.video_id === videoIdRef.current
          ? (videoData?.language ?? null)
          : null;
      void enrichItemWithAI(item, lang);
    },
    [enrichItemWithAI, videoData?.language]
  );

  // Global keyboard shortcuts (automatically disabled inside input/textarea/select/contentEditable
  // and while Flashcard review modal is active)
  useEffect(() => {
    const isTypingTarget = (target: EventTarget | null): boolean => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      return (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        target.isContentEditable ||
        Boolean(target.closest('input, textarea, select, [contenteditable="true"]'))
      );
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (isTypingTarget(event.target)) return;
      if (reviewDeck !== null) return;

      if (event.key === '?') {
        event.preventDefault();
        setShortcutsOpen((prev) => !prev);
        return;
      }

      if (event.key === 'Escape' && shortcutsOpen) {
        event.preventDefault();
        setShortcutsOpen(false);
        return;
      }

      if (shortcutsOpen) return;

      if (event.code === 'Space' || event.key === ' ') {
        if (!videoIdRef.current) return;
        event.preventDefault();
        togglePlayPause();
      } else if (event.key === 'ArrowLeft') {
        if (segmentsRef.current.length === 0) return;
        event.preventDefault();
        handlePrevSegment();
      } else if (event.key === 'ArrowRight') {
        if (segmentsRef.current.length === 0) return;
        event.preventDefault();
        handleNextSegment();
      } else if (event.key === 'r' || event.key === 'R') {
        if (segmentsRef.current.length === 0) return;
        event.preventDefault();
        handleToggleLoopPhrase();
      } else if (event.key === 'b' || event.key === 'B') {
        event.preventDefault();
        setHideTranslation((prev) => !prev);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    reviewDeck,
    shortcutsOpen,
    togglePlayPause,
    handlePrevSegment,
    handleNextSegment,
    handleToggleLoopPhrase,
  ]);

  const activeSegment =
    syncState.segmentIndex >= 0
      ? (segments[syncState.segmentIndex] ?? null)
      : null;

  const activeSegmentHighlights = activeSegment
    ? highlightsBySegment.get(activeSegment.id)
    : undefined;

  return (
    <div className="flex h-dvh w-screen flex-col overflow-hidden bg-zinc-950 text-zinc-100 lg:h-screen">
      <TopBar
        urlInput={urlInput}
        onUrlInputChange={setUrlInput}
        onLoadVideo={handleTopBarLoadVideo}
        isLoading={isLoading}
        recentVideos={recentVideos}
        activeVideoId={videoData?.video_id ?? null}
        onSelectRecent={handleSelectRecent}
        onOpenShortcuts={handleOpenShortcuts}
      />

      {/* Offline Flashcards Banner (when PC/backend is unreachable on mobile PWA) */}
      {isOfflineMode && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-amber-500/25 bg-amber-950/35 px-3 py-1.5 text-[11px] text-amber-200 sm:px-4">
          <div className="flex items-center gap-1.5">
            <WifiOff className="h-3.5 w-3.5 shrink-0 text-amber-400" />
            <span>
              Modo sin conexión ·{' '}
              {savedItems.length > 0
                ? `${savedItems.length} tarjetas disponibles para repasar offline`
                : 'Enciende LingoTube en tu PC para cargar vídeos'}
            </span>
          </div>
          {savedItems.length > 0 && (
            <button
              type="button"
              onClick={() => handleStartReview(savedItems)}
              className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-amber-500/20 px-2 py-0.5 text-[11px] font-medium text-amber-100 ring-1 ring-amber-400/40 hover:bg-amber-500/30"
            >
              <Brain className="h-3 w-3" />
              Repasar ahora
            </button>
          )}
        </div>
      )}

      {/* Main 3-Column Resizable Workspace on Desktop / Tabbed Workspace on Mobile */}
      <div
        ref={workspaceRef}
        className="flex flex-1 min-h-0 w-full overflow-hidden"
      >
        {/* Left Column (25% initial on desktop / 'vocabulary' tab on mobile) */}
        <div
          style={isDesktop ? { width: `${widths[0]}%` } : undefined}
          className={`h-full min-h-0 min-w-0 shrink-0 overflow-hidden ${
            isDesktop || mobileTab === 'vocabulary' ? 'flex-1 lg:flex-none' : 'hidden'
          }`}
        >
          <VocabularyPanel
            items={savedItems}
            currentVideoId={videoData?.video_id ?? null}
            analyzingIds={analyzingIds}
            aiStatusById={aiStatusById}
            onJumpToItem={handleJumpToSavedItem}
            onUpdateItem={handleUpdateSavedItem}
            onDeleteItem={handleDeleteSavedItem}
            onRetryExplain={handleRetryExplain}
            onStartReview={handleStartReview}
          />
        </div>

        <div className="hidden lg:flex">
          <ResizeHandle
            onPointerDown={startResize('left')}
            onDoubleClick={resetWidths}
            isActive={activeDivider === 'left'}
            ariaLabel="Ajustar ancho entre vocabulario y reproductor"
          />
        </div>

        {/* Center Column (45% initial on desktop / 'player' tab on mobile) */}
        <div
          style={isDesktop ? { width: `${widths[1]}%` } : undefined}
          className={`h-full min-h-0 min-w-0 flex-1 overflow-hidden ${
            isDesktop || mobileTab === 'player' ? 'block' : 'hidden'
          }`}
        >
          <PlayerPanel
            playerContainerRef={playerContainerRef}
            videoData={videoData}
            isLoading={isLoading}
            errorMessage={errorMessage}
            onDismissError={() => setErrorMessage(null)}
            isPlayerReady={isPlayerReady}
            isPlaying={isPlaying}
            playbackRate={playbackRate}
            activeSegment={activeSegment}
            activeSegmentIndex={syncState.segmentIndex}
            activeWordIndex={syncState.wordIndex}
            activeSegmentHighlights={activeSegmentHighlights}
            totalSegments={segments.length}
            loopPhrase={loopPhrase}
            hideTranslation={hideTranslation}
            targetLanguage={targetLanguage}
            isTranslatingBatch={isTranslatingBatch}
            translationNotice={translationNotice}
            syncOffsetSeconds={syncOffset}
            onTargetLanguageChange={handleTargetLanguageChange}
            onImproveTranslation={() =>
              void requestBatchTranslation(Math.max(0, syncState.segmentIndex), true)
            }
            onReloadNoCache={handleReloadNoCache}
            onAdjustSyncOffset={handleAdjustSyncOffset}
            onResetSyncOffset={handleResetSyncOffset}
            onToggleHideTranslation={() => setHideTranslation((prev) => !prev)}
            onToggleLoopPhrase={handleToggleLoopPhrase}
            onTogglePlayPause={togglePlayPause}
            onSpeedChange={setSpeed}
            onPrevSegment={handlePrevSegment}
            onNextSegment={handleNextSegment}
            onRepeatPhrase={handleRepeatPhrase}
            onSeekToWord={handleSeekToWord}
            onTextMouseUp={handleTextMouseUp}
          />
        </div>

        <div className="hidden lg:flex">
          <ResizeHandle
            onPointerDown={startResize('right')}
            onDoubleClick={resetWidths}
            isActive={activeDivider === 'right'}
            ariaLabel="Ajustar ancho entre reproductor y transcripción"
          />
        </div>

        {/* Right Column (30% initial on desktop / 'transcript' tab on mobile) */}
        <div
          style={isDesktop ? { width: `${widths[2]}%` } : undefined}
          className={`h-full min-h-0 min-w-0 shrink-0 overflow-hidden ${
            isDesktop || mobileTab === 'transcript' ? 'flex-1 lg:flex-none' : 'hidden'
          }`}
        >
          <TranscriptPanel
            videoId={videoData?.video_id ?? null}
            segments={segments}
            activeSegmentIndex={syncState.segmentIndex}
            activeWordIndex={syncState.wordIndex}
            highlightsBySegment={highlightsBySegment}
            language={videoData?.language ?? null}
            subtitleSource={videoData?.subtitle_source ?? null}
            isLoading={isLoading}
            whisperStatus={whisperStatus}
            onImproveWithWhisper={() => void handleImproveWithWhisper()}
            onDismissWhisperStatus={() => setWhisperStatus(null)}
            onSeekToWord={handleSeekToWord}
            onTextMouseUp={handleTextMouseUp}
          />
        </div>
      </div>

      {/* Mobile Bottom Navigation Bar (hidden on lg+ desktop) */}
      <nav
        aria-label="Navegación móvil"
        className="flex shrink-0 items-center justify-around border-t border-zinc-800/90 bg-zinc-950/95 px-2 py-1.5 backdrop-blur lg:hidden"
        style={{ paddingBottom: 'max(0.375rem, env(safe-area-inset-bottom))' }}
      >
        <button
          type="button"
          onClick={() => setMobileTab('player')}
          className={`flex flex-1 cursor-pointer flex-col items-center gap-0.5 rounded-lg py-1 text-[11px] font-medium transition-colors ${
            mobileTab === 'player'
              ? 'text-indigo-400'
              : 'text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <Play className="h-4 w-4" />
          <span>Vídeo</span>
        </button>

        <button
          type="button"
          onClick={() => setMobileTab('transcript')}
          className={`flex flex-1 cursor-pointer flex-col items-center gap-0.5 rounded-lg py-1 text-[11px] font-medium transition-colors ${
            mobileTab === 'transcript'
              ? 'text-indigo-400'
              : 'text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <div className="relative">
            <Captions className="h-4 w-4" />
            {segments.length > 0 && (
              <span className="absolute -right-3 -top-1 rounded-full bg-zinc-800 px-1 text-[9px] text-zinc-300">
                {segments.length}
              </span>
            )}
          </div>
          <span>Transcripción</span>
        </button>

        <button
          type="button"
          onClick={() => setMobileTab('vocabulary')}
          className={`flex flex-1 cursor-pointer flex-col items-center gap-0.5 rounded-lg py-1 text-[11px] font-medium transition-colors ${
            mobileTab === 'vocabulary'
              ? 'text-indigo-400'
              : 'text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <div className="relative">
            <BookOpen className="h-4 w-4" />
            {savedItems.length > 0 && (
              <span className="absolute -right-2.5 -top-1 rounded-full bg-indigo-500/80 px-1 text-[9px] font-semibold text-white">
                {savedItems.length}
              </span>
            )}
          </div>
          <span>Vocabulario</span>
        </button>

        {savedItems.length > 0 && (
          <button
            type="button"
            onClick={() => handleStartReview(savedItems)}
            className="flex flex-1 cursor-pointer flex-col items-center gap-0.5 rounded-lg py-1 text-[11px] font-medium text-emerald-400 transition-colors hover:text-emerald-300"
          >
            <Brain className="h-4 w-4" />
            <span>Repasar</span>
          </button>
        )}
      </nav>

      {/* Floating Highlighter Popover */}
      {pendingSelection && (
        <HighlightPopover
          selection={pendingSelection}
          isSaving={isSavingHighlight}
          onSave={(category, color, notes) =>
            void handleSaveHighlight(category, color, notes)
          }
          onDismiss={closePopoverAndMaybeResume}
        />
      )}

      {/* Integrated Flashcard Review Modal */}
      {reviewDeck && reviewDeck.length > 0 && (
        <FlashcardModal
          items={reviewDeck}
          onRateItem={handleUpdateSavedItem}
          onClose={() => setReviewItemIds(null)}
        />
      )}

      {/* Keyboard Shortcuts Cheatsheet Modal */}
      {shortcutsOpen && (
        <ShortcutsModal onClose={() => setShortcutsOpen(false)} />
      )}
    </div>
  );
}

export default App;
