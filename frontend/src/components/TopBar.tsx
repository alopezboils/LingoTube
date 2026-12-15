import { memo, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ChevronDown,
  Clock,
  History,
  Keyboard,
  Link2,
  Loader2,
  Play,
  Sparkles,
  X,
} from 'lucide-react';
import type { RecentVideo } from '../types';
import { formatTimestamp } from '../utils/transcriptSync';

interface TopBarProps {
  urlInput: string;
  onUrlInputChange: (value: string) => void;
  onLoadVideo: (url: string) => void;
  isLoading: boolean;
  recentVideos: RecentVideo[];
  activeVideoId: string | null;
  onSelectRecent: (video: RecentVideo) => void;
  onOpenShortcuts: () => void;
}

export const TopBar = memo(function TopBar({
  urlInput,
  onUrlInputChange,
  onLoadVideo,
  isLoading,
  recentVideos,
  activeVideoId,
  onSelectRecent,
  onOpenShortcuts,
}: TopBarProps) {
  const [historyOpen, setHistoryOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleOutsideClick(event: MouseEvent) {
      if (
        dropdownRef.current &&
        !dropdownRef.current.contains(event.target as Node)
      ) {
        setHistoryOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setHistoryOpen(false);
      }
    }

    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = urlInput.trim();
    if (!trimmed || isLoading) return;
    onLoadVideo(trimmed);
  };

  return (
    <header className="z-30 flex h-13 shrink-0 items-center justify-between gap-2 border-b border-zinc-800/80 bg-zinc-950/95 px-2.5 backdrop-blur sm:gap-3 sm:px-4">
      {/* Brand */}
      <div className="flex shrink-0 items-center gap-2">
        <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-500/15 text-indigo-400 ring-1 ring-indigo-500/30">
          <Play className="h-3.5 w-3.5 fill-current" />
        </div>
        <div className="hidden items-baseline gap-1.5 sm:flex">
          <span className="text-sm font-semibold tracking-tight text-zinc-100">
            LingoTube
          </span>
          <span className="hidden rounded bg-zinc-900 px-1.5 py-0.5 text-[10px] font-medium text-zinc-500 ring-1 ring-zinc-800 md:inline-block">
            Studio
          </span>
        </div>
      </div>

      {/* URL input + Load button */}
      <form
        onSubmit={handleSubmit}
        className="flex min-w-0 flex-1 max-w-2xl items-center gap-1.5 sm:gap-2"
      >
        <div className="relative flex min-w-0 flex-1 items-center">
          <Link2 className="pointer-events-none absolute left-2.5 h-4 w-4 text-zinc-500 sm:left-3" />
          <input
            type="text"
            value={urlInput}
            onChange={(event) => onUrlInputChange(event.target.value)}
            placeholder="Pega una URL de YouTube..."
            aria-label="URL de YouTube"
            disabled={isLoading}
            className="h-8.5 w-full rounded-lg border border-zinc-800 bg-zinc-900/90 pl-8 pr-7 text-xs text-zinc-100 placeholder:text-zinc-500 transition-colors focus:border-indigo-500/70 focus:bg-zinc-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 disabled:opacity-60 sm:pl-9 sm:pr-8"
          />
          {urlInput && !isLoading && (
            <button
              type="button"
              onClick={() => onUrlInputChange('')}
              aria-label="Limpiar URL"
              className="absolute right-2 cursor-pointer rounded p-0.5 text-zinc-500 transition-colors hover:bg-zinc-800 hover:text-zinc-300"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <button
          type="submit"
          disabled={isLoading || !urlInput.trim()}
          className="inline-flex h-8.5 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg bg-indigo-600 px-2.5 text-xs font-medium text-white shadow-sm transition-colors hover:bg-indigo-500 active:bg-indigo-600 disabled:cursor-not-allowed disabled:opacity-50 sm:px-3.5"
        >
          {isLoading ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Sparkles className="h-3.5 w-3.5" />
          )}
          <span className="hidden sm:inline">
            {isLoading ? 'Cargando...' : 'Cargar vídeo'}
          </span>
          <span className="sm:hidden">{isLoading ? '...' : 'Cargar'}</span>
        </button>
      </form>

      {/* Right actions: Shortcuts cheatsheet + Recent history selector */}
      <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
        <button
          type="button"
          onClick={onOpenShortcuts}
          aria-label="Ver atajos de teclado"
          title="Atajos de teclado (?)"
          data-testid="open-shortcuts-btn"
          className="hidden h-8.5 w-8.5 cursor-pointer items-center justify-center rounded-lg border border-zinc-800 bg-zinc-900/70 text-zinc-400 transition-colors hover:border-zinc-700 hover:bg-zinc-900 hover:text-zinc-100 sm:inline-flex"
        >
          <Keyboard className="h-4 w-4" />
        </button>

        <div ref={dropdownRef} className="relative shrink-0">
        <button
          type="button"
          onClick={() => setHistoryOpen((prev) => !prev)}
          aria-expanded={historyOpen}
          aria-haspopup="listbox"
          className={`inline-flex h-8.5 cursor-pointer items-center gap-1.5 rounded-lg border px-2 text-xs font-medium transition-colors sm:gap-2 sm:px-3 ${
            historyOpen
              ? 'border-indigo-500/60 bg-zinc-900 text-zinc-100'
              : 'border-zinc-800 bg-zinc-900/70 text-zinc-300 hover:border-zinc-700 hover:bg-zinc-900 hover:text-zinc-100'
          }`}
        >
          <History className="h-3.5 w-3.5 text-zinc-400" />
          <span className="hidden md:inline">Historial reciente</span>
          {recentVideos.length > 0 && (
            <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-400">
              {recentVideos.length}
            </span>
          )}
          <ChevronDown
            className={`h-3.5 w-3.5 text-zinc-500 transition-transform duration-150 ${
              historyOpen ? 'rotate-180' : ''
            }`}
          />
        </button>

        {historyOpen && (
          <div
            role="listbox"
            aria-label="Historial de vídeos recientes"
            className="absolute right-0 mt-2 w-84 overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900/98 shadow-2xl shadow-black/60 backdrop-blur"
          >
            <div className="flex items-center justify-between border-b border-zinc-800/80 px-3.5 py-2.5">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                Vídeos recientes
              </span>
              <span className="text-[11px] text-zinc-500">
                {recentVideos.length}{' '}
                {recentVideos.length === 1 ? 'vídeo' : 'vídeos'}
              </span>
            </div>

            {recentVideos.length === 0 ? (
              <div className="px-4 py-6 text-center text-xs text-zinc-500">
                Aún no has cargado ningún vídeo. Pega una URL de YouTube arriba
                para empezar.
              </div>
            ) : (
              <div className="max-h-72 overflow-y-auto custom-scrollbar divide-y divide-zinc-800/60">
                {recentVideos.map((video) => {
                  const isSelected = activeVideoId === video.video_id;
                  return (
                    <button
                      key={video.video_id}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      onClick={() => {
                        onSelectRecent(video);
                        setHistoryOpen(false);
                      }}
                      className={`flex w-full cursor-pointer flex-col gap-1 px-3.5 py-2.5 text-left transition-colors ${
                        isSelected
                          ? 'bg-indigo-500/12'
                          : 'hover:bg-zinc-800/70'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="line-clamp-1 text-xs font-medium text-zinc-100">
                          {video.title}
                        </span>
                        {video.language && (
                          <span className="shrink-0 rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-zinc-300">
                            {video.language}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-500">
                        <span className="truncate">
                          {video.channel ?? video.video_id}
                        </span>
                        <div className="flex shrink-0 items-center gap-1.5 font-mono">
                          {video.last_position_seconds >= 1 && (
                            <span className="rounded bg-indigo-500/15 px-1.5 py-0.5 text-[10px] text-indigo-300">
                              ▶ {formatTimestamp(video.last_position_seconds)}
                            </span>
                          )}
                          {video.duration != null && (
                            <span className="flex items-center gap-1">
                              <Clock className="h-3 w-3" />
                              {formatTimestamp(video.duration)}
                            </span>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
        </div>
      </div>
    </header>
  );
});
