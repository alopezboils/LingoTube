import {
  memo,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  AlertCircle,
  Captions,
  CheckCircle2,
  LocateFixed,
  Lock,
  Loader2,
  Unlock,
  Wand2,
  X,
} from 'lucide-react';
import type {
  SavedItemCategory,
  TranscriptSegment,
  WhisperTranscribeStatus,
} from '../types';
import { CATEGORY_STYLES } from '../utils/highlights';
import { formatTimestamp } from '../utils/transcriptSync';

const AUTO_SCROLL_PAUSE_MS = 5000;

function hasActiveTextSelection(): boolean {
  const sel = window.getSelection();
  return Boolean(sel && !sel.isCollapsed && sel.toString().trim().length > 0);
}

interface TranscriptRowProps {
  segment: TranscriptSegment;
  segmentIndex: number;
  isActive: boolean;
  activeWordIndex: number;
  wordHighlights?: Record<number, SavedItemCategory>;
  onSeekToWord: (seconds: number, segmentIndex: number, wordIndex: number) => void;
  registerRow: (index: number, node: HTMLDivElement | null) => void;
}

const TranscriptRow = memo(function TranscriptRow({
  segment,
  segmentIndex,
  isActive,
  activeWordIndex,
  wordHighlights,
  onSeekToWord,
  registerRow,
}: TranscriptRowProps) {
  const setRef = useCallback(
    (node: HTMLDivElement | null) => {
      registerRow(segmentIndex, node);
    },
    [registerRow, segmentIndex]
  );

  return (
    <div
      ref={setRef}
      data-segment-index={segmentIndex}
      data-active={isActive ? 'true' : 'false'}
      onClick={() => {
        if (hasActiveTextSelection()) return;
        onSeekToWord(segment.start, segmentIndex, 0);
      }}
      className={`group relative flex w-full cursor-pointer items-start gap-3 rounded-lg px-3 py-2.5 text-left transition-colors duration-150 ${
        isActive
          ? 'bg-indigo-500/12 ring-1 ring-indigo-500/35'
          : 'hover:bg-zinc-900/90'
      }`}
    >
      {/* Left accent indicator for active phrase */}
      {isActive && (
        <span className="absolute bottom-2 left-0 top-2 w-0.5 rounded-r bg-indigo-400" />
      )}

      {/* Timestamp (excluded from text selection so multi-row drags stay clean) */}
      <button
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          onSeekToWord(segment.start, segmentIndex, 0);
        }}
        title={`Saltar a ${formatTimestamp(segment.start)}`}
        className={`mt-0.5 shrink-0 cursor-pointer select-none font-mono text-[11px] tabular-nums transition-colors ${
          isActive
            ? 'font-semibold text-indigo-300'
            : 'text-zinc-500 group-hover:text-zinc-300'
        }`}
      >
        {formatTimestamp(segment.start)}
      </button>

      {/* Karaoke + Highlightable words */}
      <div className="min-w-0 flex-1">
        <p
          data-highlightable-segment={segmentIndex}
          className="text-[13px] leading-relaxed select-text"
        >
          {segment.words.length > 0 ? (
            segment.words.map((wordItem, wIdx) => {
              const isWordActive = isActive && wIdx === activeWordIndex;
              const highlightCategory = wordHighlights?.[wIdx];
              const highlightMeta = highlightCategory
                ? CATEGORY_STYLES[highlightCategory]
                : null;

              let wordClass: string;
              if (isWordActive) {
                wordClass = `bg-amber-400 text-zinc-950 shadow-[0_0_10px_rgba(251,191,36,0.45)] ${
                  highlightMeta ? highlightMeta.wordActiveHighlightRing : ''
                }`;
              } else if (highlightMeta) {
                wordClass = `${highlightMeta.wordHighlightClass} hover:brightness-110`;
              } else if (isActive) {
                wordClass = 'text-zinc-100 hover:bg-indigo-500/30 hover:text-white';
              } else {
                wordClass = 'text-zinc-300 hover:bg-zinc-800 hover:text-white';
              }

              return (
                <span key={`${segment.id}-${wIdx}`}>
                  <span
                    role="button"
                    tabIndex={-1}
                    data-word-index={wIdx}
                    data-word-start={wordItem.start}
                    data-word-active={isWordActive ? 'true' : 'false'}
                    data-highlighted-category={highlightCategory ?? undefined}
                    onClick={(event) => {
                      event.stopPropagation();
                      if (hasActiveTextSelection()) return;
                      onSeekToWord(wordItem.start, segmentIndex, wIdx);
                    }}
                    title={`${wordItem.word} (${formatTimestamp(wordItem.start)})`}
                    className={`inline rounded px-0.5 py-px transition-colors duration-75 ${wordClass}`}
                  >
                    {wordItem.word}
                  </span>
                  {wIdx < segment.words.length - 1 ? ' ' : ''}
                </span>
              );
            })
          ) : (
            <span className={isActive ? 'text-zinc-100' : 'text-zinc-300'}>
              {segment.text}
            </span>
          )}
        </p>
      </div>
    </div>
  );
});

interface TranscriptPanelProps {
  videoId: string | null;
  segments: TranscriptSegment[];
  activeSegmentIndex: number;
  activeWordIndex: number;
  highlightsBySegment: Map<number, Record<number, SavedItemCategory>>;
  language: string | null;
  subtitleSource: string | null;
  isLoading: boolean;
  whisperStatus: WhisperTranscribeStatus | null;
  onImproveWithWhisper: () => void;
  onDismissWhisperStatus: () => void;
  onSeekToWord: (seconds: number, segmentIndex: number, wordIndex: number) => void;
  onTextMouseUp: () => void;
}

const ACTIVE_WHISPER_STATUSES = new Set([
  'queued',
  'downloading_audio',
  'loading_model',
  'transcribing',
  'saving',
]);

export function TranscriptPanel({
  videoId,
  segments,
  activeSegmentIndex,
  activeWordIndex,
  highlightsBySegment,
  language,
  subtitleSource,
  isLoading,
  whisperStatus,
  onImproveWithWhisper,
  onDismissWhisperStatus,
  onSeekToWord,
  onTextMouseUp,
}: TranscriptPanelProps) {
  const [autoScrollEnabled, setAutoScrollEnabled] = useState(true);
  const [isScrollPaused, setIsScrollPaused] = useState(false);

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const rowRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const programmaticUntilRef = useRef<number>(0);
  const pauseTimerRef = useRef<number | null>(null);
  const activeSegmentIndexRef = useRef(activeSegmentIndex);
  activeSegmentIndexRef.current = activeSegmentIndex;

  const registerRow = useCallback((index: number, node: HTMLDivElement | null) => {
    if (node) {
      rowRefs.current.set(index, node);
    } else {
      rowRefs.current.delete(index);
    }
  }, []);

  const clearPauseTimer = useCallback(() => {
    if (pauseTimerRef.current !== null) {
      window.clearTimeout(pauseTimerRef.current);
      pauseTimerRef.current = null;
    }
  }, []);

  const centerSegment = useCallback((index: number, behavior: ScrollBehavior = 'smooth') => {
    if (index < 0) return;
    const container = scrollContainerRef.current;
    const row = rowRefs.current.get(index);
    if (!container || !row) return;

    const containerRect = container.getBoundingClientRect();
    const rowRect = row.getBoundingClientRect();
    const rowTopRelative = rowRect.top - containerRect.top + container.scrollTop;
    const targetTop = Math.max(
      0,
      rowTopRelative - container.clientHeight / 2 + rowRect.height / 2
    );

    programmaticUntilRef.current = performance.now() + 700;
    container.scrollTo({ top: targetTop, behavior });
  }, []);

  useEffect(() => {
    if (!autoScrollEnabled || isScrollPaused || activeSegmentIndex < 0) return;
    centerSegment(activeSegmentIndex, 'smooth');
  }, [activeSegmentIndex, autoScrollEnabled, isScrollPaused, centerSegment]);

  useEffect(() => {
    clearPauseTimer();
    setIsScrollPaused(false);
    if (scrollContainerRef.current) {
      programmaticUntilRef.current = performance.now() + 300;
      scrollContainerRef.current.scrollTop = 0;
    }
  }, [videoId, clearPauseTimer]);

  useEffect(() => {
    return () => clearPauseTimer();
  }, [clearPauseTimer]);

  const handleManualScrollIntent = useCallback(() => {
    if (!autoScrollEnabled || segments.length === 0) return;

    setIsScrollPaused(true);
    clearPauseTimer();
    pauseTimerRef.current = window.setTimeout(() => {
      pauseTimerRef.current = null;
      setIsScrollPaused(false);
      centerSegment(activeSegmentIndexRef.current, 'smooth');
    }, AUTO_SCROLL_PAUSE_MS);
  }, [autoScrollEnabled, segments.length, clearPauseTimer, centerSegment]);

  const handleContainerScroll = useCallback(() => {
    if (performance.now() <= programmaticUntilRef.current) {
      return;
    }
    handleManualScrollIntent();
  }, [handleManualScrollIntent]);

  const handleResumeAutoScroll = useCallback(() => {
    clearPauseTimer();
    setIsScrollPaused(false);
    setAutoScrollEnabled(true);
    centerSegment(activeSegmentIndexRef.current, 'smooth');
  }, [clearPauseTimer, centerSegment]);

  const activeSegment =
    activeSegmentIndex >= 0 ? segments[activeSegmentIndex] : null;
  const showReturnButton =
    segments.length > 0 && (isScrollPaused || !autoScrollEnabled);
  const isWhisperActive = Boolean(
    whisperStatus && ACTIVE_WHISPER_STATUSES.has(whisperStatus.status)
  );
  const isWhisperSource = subtitleSource?.toUpperCase() === 'WHISPER';
  const showWhisperButton =
    segments.length > 0 && !isLoading && !isWhisperSource;

  return (
    <aside className="relative flex h-full min-h-0 min-w-0 flex-col bg-zinc-950/60">
      {/* Column Header */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-zinc-800/80 px-4 py-3">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <Captions className="h-4 w-4 shrink-0 text-indigo-400" />
          <h2 className="truncate text-xs font-semibold tracking-wide text-zinc-100">
            Transcripción en vivo
          </h2>
          {(language || isWhisperSource) && (
            <span
              className={`rounded px-1.5 py-0.5 text-[10px] font-medium uppercase ring-1 ${
                isWhisperSource
                  ? 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/35'
                  : 'bg-zinc-900 text-zinc-400 ring-zinc-800'
              }`}
            >
              {language ?? ''}
              {language && (subtitleSource === 'automatic' || isWhisperSource)
                ? ' · '
                : ''}
              {isWhisperSource
                ? 'WHISPER'
                : subtitleSource === 'automatic'
                ? 'AUTO'
                : ''}
            </span>
          )}
          {showWhisperButton && (
            <button
              type="button"
              data-testid="whisper-improve-btn"
              disabled={isWhisperActive}
              onClick={onImproveWithWhisper}
              title="Re-transcribir localmente con faster-whisper para obtener puntuación, mayúsculas y tiempos exactos por palabra"
              className={`inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium transition-colors ring-1 disabled:cursor-wait ${
                isWhisperActive
                  ? 'bg-indigo-500/15 text-indigo-300 ring-indigo-500/35'
                  : 'bg-zinc-900 text-zinc-300 ring-zinc-800 hover:bg-indigo-500/15 hover:text-indigo-200 hover:ring-indigo-500/40'
              }`}
            >
              {isWhisperActive ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Wand2 className="h-3 w-3 text-indigo-400" />
              )}
              <span>
                {isWhisperActive
                  ? `Whisper ${whisperStatus?.progress ?? 0}%`
                  : 'Mejorar con Whisper'}
              </span>
            </button>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={() => {
              const next = !autoScrollEnabled;
              setAutoScrollEnabled(next);
              clearPauseTimer();
              setIsScrollPaused(false);
              if (next) {
                centerSegment(activeSegmentIndexRef.current, 'smooth');
              }
            }}
            title={
              autoScrollEnabled
                ? 'Seguimiento automático activado'
                : 'Seguimiento automático desactivado'
            }
            className={`inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
              autoScrollEnabled && !isScrollPaused
                ? 'bg-indigo-500/15 text-indigo-300 ring-1 ring-indigo-500/30'
                : 'bg-zinc-900 text-zinc-400 ring-1 ring-zinc-800 hover:text-zinc-200'
            }`}
          >
            {autoScrollEnabled ? (
              <Lock className="h-3 w-3" />
            ) : (
              <Unlock className="h-3 w-3" />
            )}
            <span className="hidden xl:inline">Auto-scroll</span>
          </button>

          <span className="rounded-full bg-zinc-900 px-2 py-0.5 text-[11px] font-medium text-zinc-400 ring-1 ring-zinc-800">
            {segments.length}
          </span>
        </div>
      </div>

      {/* Whisper progress / status strip */}
      {whisperStatus && isWhisperActive && (
        <div
          data-testid="whisper-progress-bar"
          className="shrink-0 border-b border-indigo-500/25 bg-indigo-950/35 px-3.5 py-2"
        >
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="flex min-w-0 items-center gap-1.5 truncate text-indigo-200">
              <Loader2 className="h-3 w-3 shrink-0 animate-spin text-indigo-400" />
              <span className="truncate">
                {whisperStatus.message ?? 'Transcribiendo con Whisper...'}
              </span>
            </span>
            <span className="shrink-0 font-mono text-[10px] font-semibold tabular-nums text-indigo-300">
              {whisperStatus.progress}%
            </span>
          </div>
          <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-zinc-800">
            <div
              className="h-full rounded-full bg-indigo-400 transition-all duration-300"
              style={{ width: `${Math.max(4, Math.min(100, whisperStatus.progress))}%` }}
            />
          </div>
        </div>
      )}

      {whisperStatus && whisperStatus.status === 'completed' && (
        <div className="flex shrink-0 items-start justify-between gap-2 border-b border-emerald-500/25 bg-emerald-950/30 px-3.5 py-2 text-[11px] text-emerald-200">
          <div className="flex min-w-0 items-start gap-1.5">
            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
            <span className="leading-snug">
              {whisperStatus.message ??
                'Transcripción actualizada con Whisper.'}
            </span>
          </div>
          <button
            type="button"
            onClick={onDismissWhisperStatus}
            aria-label="Cerrar aviso de Whisper"
            className="shrink-0 cursor-pointer rounded p-0.5 text-emerald-300/70 hover:bg-emerald-500/15 hover:text-emerald-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {whisperStatus &&
        (whisperStatus.status === 'unavailable' ||
          whisperStatus.status === 'error') && (
          <div className="flex shrink-0 items-start justify-between gap-2 border-b border-amber-500/25 bg-amber-950/30 px-3.5 py-2 text-[11px] text-amber-200">
            <div className="flex min-w-0 items-start gap-1.5">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
              <span className="min-w-0 whitespace-pre-line break-words leading-snug">
                {whisperStatus.message ??
                  'No se pudo ejecutar la transcripción con Whisper.'}
              </span>
            </div>
            <button
              type="button"
              onClick={onDismissWhisperStatus}
              aria-label="Cerrar aviso de Whisper"
              className="shrink-0 cursor-pointer rounded p-0.5 text-amber-300/70 hover:bg-amber-500/15 hover:text-amber-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

      {/* Scrollable Transcript Feed */}
      <div
        ref={scrollContainerRef}
        onWheel={handleManualScrollIntent}
        onTouchMove={handleManualScrollIntent}
        onScroll={handleContainerScroll}
        onMouseUp={onTextMouseUp}
        className="flex-1 min-h-0 overflow-y-auto custom-scrollbar p-2.5 pb-14"
      >
        {isLoading ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-4 text-center">
            <Loader2 className="h-6 w-6 animate-spin text-indigo-400" />
            <div>
              <p className="text-xs font-medium text-zinc-200">
                Extrayendo transcripción sincronizada...
              </p>
              <p className="mt-1 text-[11px] text-zinc-500">
                Obteniendo subtítulos y marcas de tiempo por palabra
              </p>
            </div>
          </div>
        ) : segments.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center px-6 text-center">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-zinc-900 text-zinc-500 ring-1 ring-zinc-800">
              <Captions className="h-5 w-5" />
            </div>
            <p className="mt-3 text-xs font-medium text-zinc-300">
              Sin transcripción cargada
            </p>
            <p className="mt-1 max-w-[230px] text-[11px] leading-relaxed text-zinc-500">
              Pega una URL de YouTube arriba para ver la transcripción interactiva con efecto karaoke y subrayador.
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-1">
            {segments.map((segment, index) => (
              <TranscriptRow
                key={segment.id}
                segment={segment}
                segmentIndex={index}
                isActive={index === activeSegmentIndex}
                activeWordIndex={index === activeSegmentIndex ? activeWordIndex : -1}
                wordHighlights={highlightsBySegment.get(segment.id)}
                onSeekToWord={onSeekToWord}
                registerRow={registerRow}
              />
            ))}
          </div>
        )}
      </div>

      {/* Floating button shown when user manually scrolls away */}
      {showReturnButton && (
        <div className="pointer-events-none absolute inset-x-0 bottom-4 z-20 flex justify-center px-4">
          <button
            type="button"
            onClick={handleResumeAutoScroll}
            className="pointer-events-auto inline-flex cursor-pointer items-center gap-2 rounded-full border border-indigo-500/50 bg-zinc-900/95 px-3.5 py-2 text-xs font-medium text-indigo-200 shadow-xl shadow-black/70 backdrop-blur transition-all hover:border-indigo-400 hover:bg-indigo-600 hover:text-white"
          >
            <LocateFixed className="h-3.5 w-3.5" />
            <span>Volver al minuto actual</span>
            {activeSegment && (
              <span className="rounded bg-zinc-950/70 px-1.5 py-0.5 font-mono text-[10px] text-indigo-300">
                {formatTimestamp(activeSegment.start)}
              </span>
            )}
          </button>
        </div>
      )}
    </aside>
  );
}
