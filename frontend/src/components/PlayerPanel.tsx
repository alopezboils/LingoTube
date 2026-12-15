import { useState, type RefObject } from 'react';
import {
  AlertCircle,
  Database,
  Eye,
  EyeOff,
  Gauge,
  Languages,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Repeat,
  RotateCcw,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  X,
  Youtube,
} from 'lucide-react';
import type { SavedItemCategory, TranscriptSegment, VideoData } from '../types';
import { CATEGORY_STYLES } from '../utils/highlights';
import { formatTimestamp } from '../utils/transcriptSync';

const PLAYBACK_SPEEDS = [0.5, 0.75, 1, 1.25, 1.5] as const;

const TARGET_LANGUAGE_OPTIONS = [
  { code: 'es', label: 'Español' },
  { code: 'en', label: 'Inglés' },
  { code: 'fr', label: 'Francés' },
  { code: 'de', label: 'Alemán' },
  { code: 'it', label: 'Italiano' },
  { code: 'pt', label: 'Portugués' },
] as const;

function formatSyncOffset(offset: number): string {
  const rounded = Math.round(offset * 10) / 10;
  if (Object.is(rounded, -0) || rounded === 0) return '0.0s';
  return `${rounded > 0 ? '+' : ''}${rounded.toFixed(1)}s`;
}

function hasActiveTextSelection(): boolean {
  const sel = window.getSelection();
  return Boolean(sel && !sel.isCollapsed && sel.toString().trim().length > 0);
}

interface PlayerPanelProps {
  playerContainerRef: RefObject<HTMLDivElement | null>;
  videoData: VideoData | null;
  isLoading: boolean;
  errorMessage: string | null;
  onDismissError: () => void;
  isPlayerReady: boolean;
  isPlaying: boolean;
  playbackRate: number;
  activeSegment: TranscriptSegment | null;
  activeSegmentIndex: number;
  activeWordIndex: number;
  activeSegmentHighlights?: Record<number, SavedItemCategory>;
  totalSegments: number;
  loopPhrase: boolean;
  hideTranslation: boolean;
  targetLanguage: string;
  isTranslatingBatch: boolean;
  translationNotice: string | null;
  syncOffsetSeconds: number;
  onTargetLanguageChange: (lang: string) => void;
  onImproveTranslation: () => void;
  onReloadNoCache: () => void;
  onAdjustSyncOffset: (delta: number) => void;
  onResetSyncOffset: () => void;
  onToggleHideTranslation: () => void;
  onToggleLoopPhrase: () => void;
  onTogglePlayPause: () => void;
  onSpeedChange: (rate: number) => void;
  onPrevSegment: () => void;
  onNextSegment: () => void;
  onRepeatPhrase: () => void;
  onSeekToWord: (seconds: number, segmentIndex: number, wordIndex: number) => void;
  onTextMouseUp: () => void;
}

export function PlayerPanel({
  playerContainerRef,
  videoData,
  isLoading,
  errorMessage,
  onDismissError,
  isPlayerReady,
  isPlaying,
  playbackRate,
  activeSegment,
  activeSegmentIndex,
  activeWordIndex,
  activeSegmentHighlights,
  totalSegments,
  loopPhrase,
  hideTranslation,
  targetLanguage,
  isTranslatingBatch,
  translationNotice,
  syncOffsetSeconds,
  onTargetLanguageChange,
  onImproveTranslation,
  onReloadNoCache,
  onAdjustSyncOffset,
  onResetSyncOffset,
  onToggleHideTranslation,
  onToggleLoopPhrase,
  onTogglePlayPause,
  onSpeedChange,
  onPrevSegment,
  onNextSegment,
  onRepeatPhrase,
  onSeekToWord,
  onTextMouseUp,
}: PlayerPanelProps) {
  const [repeatPulse, setRepeatPulse] = useState(false);

  const handleRepeatClick = () => {
    setRepeatPulse(true);
    onRepeatPhrase();
    window.setTimeout(() => setRepeatPulse(false), 300);
  };

  const hasVideo = Boolean(videoData?.video_id);

  return (
    <main className="flex h-full min-h-0 min-w-0 flex-col overflow-y-auto custom-scrollbar bg-zinc-950">
      {/* Upper Zone: 16:9 Official YouTube IFrame Player */}
      <div className="shrink-0 border-b border-zinc-800/80 bg-black/50 p-4">
        <div className="relative mx-auto aspect-video w-full overflow-hidden rounded-xl border border-zinc-800/90 bg-zinc-950 shadow-lg">
          <div
            ref={playerContainerRef}
            className={`h-full w-full ${hasVideo ? 'block' : 'hidden'}`}
          />

          {!hasVideo && !isLoading && (
            <div className="relative flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-zinc-900 via-zinc-950 to-zinc-900 px-6 text-center">
              <div
                className="pointer-events-none absolute inset-0 opacity-[0.06]"
                style={{
                  backgroundImage:
                    'radial-gradient(circle at 1px 1px, rgb(255 255 255) 1px, transparent 0)',
                  backgroundSize: '20px 20px',
                }}
              />
              <div className="relative flex h-14 w-14 items-center justify-center rounded-2xl bg-zinc-900/90 text-indigo-400 ring-1 ring-zinc-700/80 shadow-lg">
                <Youtube className="h-7 w-7" />
              </div>
              <p className="relative mt-3 text-sm font-medium text-zinc-200">
                Reproductor de YouTube (16:9)
              </p>
              <p className="relative mt-1 max-w-sm text-xs text-zinc-500">
                Pega una URL de YouTube en la barra superior o elige un vídeo del
                historial para comenzar tu sesión de estudio.
              </p>
            </div>
          )}

          {isLoading && (
            <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-zinc-950/85 px-6 text-center backdrop-blur-sm">
              <Loader2 className="h-7 w-7 animate-spin text-indigo-400" />
              <p className="mt-3 text-sm font-medium text-zinc-100">
                Cargando vídeo y subtítulos...
              </p>
              <p className="mt-1 text-xs text-zinc-400">
                Extrayendo metadatos y marcas de tiempo con yt-dlp
              </p>
            </div>
          )}
        </div>

        {videoData && (
          <div className="mt-2.5 flex items-center justify-between gap-3 px-0.5">
            <div className="min-w-0">
              <h1 className="truncate text-xs font-semibold text-zinc-100">
                {videoData.title}
              </h1>
              <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-zinc-500">
                {videoData.channel && (
                  <span className="truncate">{videoData.channel}</span>
                )}
                {videoData.language && (
                  <span className="uppercase text-zinc-400">
                    Idioma: {videoData.language}
                  </span>
                )}
                {videoData.translation_language && (
                  <span className="uppercase text-zinc-400">
                    Traducción: {videoData.translation_language}
                  </span>
                )}
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {videoData.cached && (
                <span
                  title="Cargado al instante desde la caché local SQLite"
                  className="inline-flex shrink-0 items-center gap-1 rounded-md bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-300 ring-1 ring-emerald-500/25"
                >
                  <Database className="h-3 w-3" />
                  <span>Caché local</span>
                </span>
              )}

              <button
                type="button"
                onClick={onReloadNoCache}
                disabled={isLoading}
                data-testid="reload-no-cache-btn"
                title="Recargar transcripción sin caché (re-extraer desde YouTube)"
                className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-zinc-800 bg-zinc-900/80 px-2 py-0.5 text-[10px] font-medium text-zinc-300 transition-colors hover:border-indigo-500/50 hover:bg-zinc-800 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
              >
                <RefreshCw
                  className={`h-3 w-3 ${isLoading ? 'animate-spin' : ''}`}
                />
                <span className="hidden sm:inline">Recargar sin caché</span>
              </button>
            </div>
          </div>
        )}

        {errorMessage && (
          <div
            role="alert"
            className="mt-3 flex items-start justify-between gap-3 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2.5 text-xs text-red-200"
          >
            <div className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
              <span className="whitespace-pre-line leading-relaxed">
                {errorMessage}
              </span>
            </div>
            <button
              type="button"
              onClick={onDismissError}
              aria-label="Cerrar error"
              className="shrink-0 cursor-pointer rounded p-0.5 text-red-300/80 hover:bg-red-500/20 hover:text-red-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Lower Zone: Large Subtitles + Blur Translation + Study Controls */}
      <div className="flex flex-1 min-h-[250px] flex-col justify-between gap-4 p-4 lg:p-5">
        <section
          aria-label="Subtítulo actual"
          className={`flex flex-1 flex-col justify-center rounded-xl border bg-zinc-900/45 px-5 py-5 transition-colors duration-200 ${
            repeatPulse
              ? 'border-amber-400/70 bg-amber-400/5'
              : 'border-zinc-800/80'
          }`}
        >
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="rounded bg-indigo-500/15 px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums text-indigo-300 ring-1 ring-indigo-500/25">
                {activeSegment ? formatTimestamp(activeSegment.start) : '00:00'}
              </span>
              {totalSegments > 0 && activeSegmentIndex >= 0 && (
                <span className="text-[11px] text-zinc-500">
                  Frase {activeSegmentIndex + 1} de {totalSegments}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {/* Target translation language selector */}
              <div
                title="Idioma destino de la traducción"
                className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900/80 px-2 py-1 text-[11px] text-zinc-300"
              >
                <Languages className="h-3 w-3 text-zinc-500" />
                <select
                  aria-label="Idioma de traducción"
                  data-testid="target-language-select"
                  value={targetLanguage}
                  onChange={(event) => onTargetLanguageChange(event.target.value)}
                  disabled={isLoading}
                  className="cursor-pointer bg-transparent text-[11px] font-medium text-zinc-200 focus:outline-none disabled:opacity-50"
                >
                  {TARGET_LANGUAGE_OPTIONS.map((opt) => (
                    <option
                      key={opt.code}
                      value={opt.code}
                      className="bg-zinc-900 text-zinc-100"
                    >
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              {/* Improve / translate current block with Gemini AI */}
              {hasVideo && activeSegment && (
                <button
                  type="button"
                  onClick={onImproveTranslation}
                  disabled={isTranslatingBatch}
                  data-testid="improve-translation-btn"
                  title="Traducir o mejorar este bloque de 20 frases con Gemini IA"
                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-indigo-500/35 bg-indigo-500/10 px-2 py-1 text-[11px] font-medium text-indigo-300 transition-colors hover:border-indigo-400/70 hover:bg-indigo-500/20 hover:text-indigo-200 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {isTranslatingBatch ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Sparkles className="h-3 w-3" />
                  )}
                  <span className="hidden sm:inline">
                    {isTranslatingBatch
                      ? 'Traduciendo...'
                      : 'Mejorar traducción con IA'}
                  </span>
                </button>
              )}

              <button
                type="button"
                role="switch"
                aria-checked={hideTranslation}
                onClick={onToggleHideTranslation}
                title="Alternar efecto borroso (atajo: B)"
                className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-900/80 px-2.5 py-1 text-[11px] font-medium text-zinc-300 transition-colors hover:border-zinc-700 hover:text-zinc-100"
              >
                {hideTranslation ? (
                  <EyeOff className="h-3.5 w-3.5 text-indigo-400" />
                ) : (
                  <Eye className="h-3.5 w-3.5 text-zinc-400" />
                )}
                <span>Ocultar traducción</span>
                <span
                  className={`relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors ${
                    hideTranslation ? 'bg-indigo-600' : 'bg-zinc-700'
                  }`}
                >
                  <span
                    className={`inline-block h-3 w-3 transform rounded-full bg-white transition-transform ${
                      hideTranslation ? 'translate-x-3.5' : 'translate-x-0.5'
                    }`}
                  />
                </span>
              </button>
            </div>
          </div>

          {activeSegment ? (
            <div className="my-auto flex flex-col items-center">
              <p
                data-testid="active-subtitle-text"
                data-highlightable-segment={activeSegmentIndex}
                onMouseUp={onTextMouseUp}
                className="select-text text-center text-xl font-medium leading-relaxed tracking-tight text-zinc-100 lg:text-2xl"
              >
                {activeSegment.words.length > 0 ? (
                  activeSegment.words.map((wordItem, wIdx) => {
                    const isWordActive = wIdx === activeWordIndex;
                    const highlightCategory = activeSegmentHighlights?.[wIdx];
                    const highlightMeta = highlightCategory
                      ? CATEGORY_STYLES[highlightCategory]
                      : null;

                    let wordClass: string;
                    if (isWordActive) {
                      wordClass = `bg-amber-400 text-zinc-950 shadow-[0_0_14px_rgba(251,191,36,0.45)] ${
                        highlightMeta ? highlightMeta.wordActiveHighlightRing : ''
                      }`;
                    } else if (highlightMeta) {
                      wordClass = `${highlightMeta.wordHighlightClass} hover:brightness-110`;
                    } else {
                      wordClass = 'text-zinc-100 hover:bg-indigo-500/25 hover:text-white';
                    }

                    return (
                      <span key={`${activeSegment.id}-main-${wIdx}`}>
                        <span
                          role="button"
                          tabIndex={-1}
                          data-word-index={wIdx}
                          data-word-start={wordItem.start}
                          data-main-word-active={isWordActive ? 'true' : 'false'}
                          data-highlighted-category={highlightCategory ?? undefined}
                          onClick={() => {
                            if (hasActiveTextSelection()) return;
                            onSeekToWord(
                              wordItem.start,
                              activeSegmentIndex,
                              wIdx
                            );
                          }}
                          title={`Saltar a ${formatTimestamp(wordItem.start)} · Arrastra para subrayar`}
                          className={`inline cursor-pointer rounded-md px-1 py-0.5 transition-colors duration-75 ${wordClass}`}
                        >
                          {wordItem.word}
                        </span>
                        {wIdx < activeSegment.words.length - 1 ? ' ' : ''}
                      </span>
                    );
                  })
                ) : (
                  <span>{activeSegment.text}</span>
                )}
              </p>

              {activeSegment.translation ? (
                <div className="mt-4 max-w-2xl text-center">
                  <p
                    data-testid="subtitle-translation"
                    data-blurred={hideTranslation ? 'true' : 'false'}
                    title={
                      hideTranslation
                        ? 'Pasa el ratón por encima para ver la traducción'
                        : undefined
                    }
                    className={`inline-block rounded-lg px-2.5 py-1 text-sm leading-relaxed text-zinc-300 transition-[filter] duration-100 ${
                      hideTranslation
                        ? 'blur-[6px] select-none hover:blur-none'
                        : 'blur-0'
                    }`}
                  >
                    {activeSegment.translation}
                  </p>
                </div>
              ) : isTranslatingBatch ? (
                <div
                  data-testid="batch-translating-indicator"
                  className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-indigo-500/10 px-3 py-1 text-xs text-indigo-300 ring-1 ring-indigo-500/25"
                >
                  <Loader2 className="h-3 w-3 animate-spin" />
                  <span>Traduciendo bloque con IA...</span>
                </div>
              ) : (
                <p
                  data-testid="translation-fallback-notice"
                  className="mt-3 max-w-md text-center text-xs text-zinc-500"
                >
                  {translationNotice ??
                    (videoData?.translation_language
                      ? '—'
                      : 'Sin traducción aún. Pulsa «Mejorar traducción con IA» para traducir este bloque.')}
                </p>
              )}
            </div>
          ) : (
            <div className="my-auto py-4 text-center">
              <p className="text-base font-medium text-zinc-400">
                Los subtítulos sincronizados aparecerán aquí
              </p>
              <p className="mt-1 text-xs text-zinc-500">
                Carga un vídeo de YouTube para activar el modo karaoke y subrayar vocabulario.
              </p>
            </div>
          )}
        </section>

        {/* Study Controls Bar */}
        <section
          aria-label="Controles de estudio"
          className="shrink-0 rounded-xl border border-zinc-800/80 bg-zinc-900/70 p-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={onPrevSegment}
                disabled={!hasVideo || activeSegmentIndex <= 0}
                aria-label="Frase anterior"
                title="Frase anterior"
                className="inline-flex h-8.5 w-8.5 cursor-pointer items-center justify-center rounded-lg border border-zinc-800 bg-zinc-900 text-zinc-300 transition-colors hover:border-zinc-700 hover:bg-zinc-800 hover:text-zinc-100 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <SkipBack className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={onTogglePlayPause}
                disabled={!hasVideo || !isPlayerReady}
                aria-label={isPlaying ? 'Pausar' : 'Reproducir'}
                title={isPlaying ? 'Pausar' : 'Reproducir'}
                className="inline-flex h-8.5 w-8.5 cursor-pointer items-center justify-center rounded-lg bg-indigo-600 text-white transition-colors hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {isPlaying ? (
                  <Pause className="h-4 w-4" />
                ) : (
                  <Play className="h-4 w-4 fill-current" />
                )}
              </button>

              <button
                type="button"
                onClick={onNextSegment}
                disabled={
                  !hasVideo ||
                  totalSegments === 0 ||
                  activeSegmentIndex >= totalSegments - 1
                }
                aria-label="Frase siguiente"
                title="Frase siguiente"
                className="inline-flex h-8.5 w-8.5 cursor-pointer items-center justify-center rounded-lg border border-zinc-800 bg-zinc-900 text-zinc-300 transition-colors hover:border-zinc-700 hover:bg-zinc-800 hover:text-zinc-100 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <SkipForward className="h-4 w-4" />
              </button>

              <div className="mx-1 h-5 w-px bg-zinc-800" />

              <button
                type="button"
                onClick={handleRepeatClick}
                disabled={!hasVideo || !activeSegment}
                title="Volver al inicio de la frase actual una vez"
                className="inline-flex h-8.5 cursor-pointer items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 text-xs font-medium text-zinc-200 transition-colors hover:border-indigo-500/50 hover:bg-zinc-800 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
              >
                <RotateCcw className="h-3.5 w-3.5 text-indigo-400" />
                <span className="hidden xl:inline">Repetir frase</span>
              </button>

              <button
                type="button"
                onClick={onToggleLoopPhrase}
                disabled={!hasVideo || !activeSegment}
                aria-pressed={loopPhrase}
                data-testid="shadowing-loop-btn"
                title={
                  loopPhrase
                    ? 'Desactivar modo Shadowing (bucle A-B)'
                    : 'Activar modo Shadowing: repetir esta frase en bucle A-B'
                }
                className={`inline-flex h-8.5 cursor-pointer items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                  loopPhrase
                    ? 'border-amber-400/70 bg-amber-400/15 text-amber-200 shadow-[0_0_12px_rgba(251,191,36,0.2)]'
                    : 'border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-indigo-500/50 hover:bg-zinc-800 hover:text-white'
                }`}
              >
                <Repeat
                  className={`h-3.5 w-3.5 ${
                    loopPhrase ? 'text-amber-300' : 'text-indigo-400'
                  }`}
                />
                <span>Repetir frase en bucle (A-B)</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              {/* Sync Offset Control (-0.2s / 0.0s reset / +0.2s) */}
              <div className="flex items-center gap-1.5">
                <SlidersHorizontal className="h-3.5 w-3.5 text-zinc-500" />
                <div
                  role="group"
                  aria-label="Ajuste de sincronización de subtítulos"
                  className="flex items-center rounded-lg border border-zinc-800 bg-zinc-950/90 p-0.5 text-[11px]"
                >
                  <button
                    type="button"
                    disabled={!hasVideo}
                    data-testid="sync-offset-minus"
                    onClick={() => onAdjustSyncOffset(-0.2)}
                    title="Retrasar subtítulos 0.2 s"
                    className="cursor-pointer rounded-md px-1.5 py-1 font-mono text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-zinc-100 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    -0.2s
                  </button>
                  <button
                    type="button"
                    disabled={!hasVideo}
                    data-testid="sync-offset-reset"
                    onClick={onResetSyncOffset}
                    title="Restablecer sincronización a 0.0 s"
                    className={`cursor-pointer rounded-md px-2 py-1 font-mono font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                      syncOffsetSeconds !== 0
                        ? 'bg-indigo-500/20 text-indigo-200 hover:bg-indigo-500/30'
                        : 'text-zinc-300 hover:bg-zinc-800'
                    }`}
                  >
                    Offset: {formatSyncOffset(syncOffsetSeconds)}
                  </button>
                  <button
                    type="button"
                    disabled={!hasVideo}
                    data-testid="sync-offset-plus"
                    onClick={() => onAdjustSyncOffset(0.2)}
                    title="Adelantar subtítulos 0.2 s"
                    className="cursor-pointer rounded-md px-1.5 py-1 font-mono text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-zinc-100 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    +0.2s
                  </button>
                </div>
              </div>

              {/* Playback Speed Selector */}
              <div className="flex items-center gap-2">
                <div className="flex items-center gap-1 text-[11px] font-medium text-zinc-400">
                  <Gauge className="h-3.5 w-3.5 text-zinc-500" />
                  <span className="hidden sm:inline">Velocidad</span>
                </div>
                <div
                  role="group"
                  aria-label="Velocidad de reproducción"
                  className="flex items-center rounded-lg border border-zinc-800 bg-zinc-950/90 p-0.5"
                >
                  {PLAYBACK_SPEEDS.map((option) => {
                    const isActive = playbackRate === option;
                    return (
                      <button
                        key={option}
                        type="button"
                        onClick={() => onSpeedChange(option)}
                        className={`cursor-pointer rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                          isActive
                            ? 'bg-indigo-600 text-white'
                            : 'text-zinc-400 hover:text-zinc-100'
                        }`}
                      >
                        {option}x
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}
