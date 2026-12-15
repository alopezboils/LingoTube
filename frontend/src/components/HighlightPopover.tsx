import { useEffect, useRef, useState } from 'react';
import { Highlighter, Loader2, StickyNote, X } from 'lucide-react';
import type { PendingSelection, SavedItemCategory } from '../types';
import { CATEGORY_LIST } from '../utils/highlights';
import { formatTimestamp } from '../utils/transcriptSync';

interface HighlightPopoverProps {
  selection: PendingSelection;
  isSaving: boolean;
  onSave: (category: SavedItemCategory, color: string, notes: string) => void;
  onDismiss: () => void;
}

const POPOVER_WIDTH = 344;

export function HighlightPopover({
  selection,
  isSaving,
  onSave,
  onDismiss,
}: HighlightPopoverProps) {
  const [notes, setNotes] = useState('');
  const popoverRef = useRef<HTMLDivElement>(null);
  const savingGuardRef = useRef(false);

  // Reset sync guard if selection changes or saving finishes
  useEffect(() => {
    if (!isSaving) {
      savingGuardRef.current = false;
    }
  }, [isSaving, selection]);

  const handleTriggerSave = (
    category: SavedItemCategory,
    color: string,
    rawNotes: string
  ) => {
    if (isSaving || savingGuardRef.current) return;
    savingGuardRef.current = true;
    onSave(category, color, rawNotes);
  };

  // Close on click/tap outside, Escape key, or external container scroll (prevents floating detachment)
  useEffect(() => {
    const handleOutsidePress = (event: MouseEvent | TouchEvent) => {
      if (
        popoverRef.current &&
        event.target instanceof Node &&
        !popoverRef.current.contains(event.target)
      ) {
        onDismiss();
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onDismiss();
      }
    };

    const handleScroll = (event: Event) => {
      if (
        popoverRef.current &&
        event.target instanceof Node &&
        popoverRef.current.contains(event.target)
      ) {
        return;
      }
      onDismiss();
    };

    document.addEventListener('mousedown', handleOutsidePress);
    document.addEventListener('touchstart', handleOutsidePress, { passive: true });
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('scroll', handleScroll, true);
    return () => {
      document.removeEventListener('mousedown', handleOutsidePress);
      document.removeEventListener('touchstart', handleOutsidePress);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [onDismiss]);

  // Compute safe fixed coordinates centered above the selected text (clamped for mobile screens)
  const viewportW = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const effectiveWidth = Math.min(POPOVER_WIDTH, Math.max(260, viewportW - 24));
  const centerX = selection.anchorRect.left + selection.anchorRect.width / 2;
  const left = Math.min(
    Math.max(12, centerX - effectiveWidth / 2),
    Math.max(12, viewportW - effectiveWidth - 12)
  );
  const showBelow = selection.anchorRect.top < 140;
  const top = showBelow
    ? selection.anchorRect.bottom + 10
    : selection.anchorRect.top - 10;

  return (
    <div
      ref={popoverRef}
      role="dialog"
      aria-label="Subrayar y guardar selección"
      data-testid="highlight-popover"
      onMouseDown={(event) => event.stopPropagation()}
      onTouchStart={(event) => event.stopPropagation()}
      style={{
        position: 'fixed',
        left: `${left}px`,
        top: `${top}px`,
        width: `${effectiveWidth}px`,
        transform: showBelow ? 'translateY(0)' : 'translateY(-100%)',
      }}
      className="z-50 rounded-xl border border-zinc-700/90 bg-zinc-900/98 p-3 shadow-2xl shadow-black/80 backdrop-blur-md"
    >
      {/* Header: selected text preview + timestamp + close */}
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <Highlighter className="h-3.5 w-3.5 shrink-0 text-amber-400" />
          <span
            data-testid="highlight-popover-text"
            className="truncate text-xs font-medium text-zinc-100"
            title={selection.text}
          >
            “{selection.text}”
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <span className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
            {formatTimestamp(selection.timestamp)}
          </span>
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Cerrar subrayador"
            className="cursor-pointer rounded p-0.5 text-zinc-500 transition-colors hover:bg-zinc-800 hover:text-zinc-200"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Category color buttons */}
      <div className="mt-2.5 grid grid-cols-3 gap-1.5">
        {CATEGORY_LIST.map((cat) => (
          <button
            key={cat.id}
            type="button"
            disabled={isSaving}
            data-testid={`highlight-btn-${cat.id}`}
            onClick={() => handleTriggerSave(cat.id, cat.color, notes.trim())}
            className={`flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border px-2 py-1.5 text-[11px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${cat.buttonClass}`}
          >
            {isSaving ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <span className={`h-2 w-2 shrink-0 rounded-full ${cat.dotClass}`} />
            )}
            <span className="truncate">{cat.label}</span>
          </button>
        ))}
      </div>

      {/* Optional quick note input */}
      <div className="relative mt-2.5">
        <StickyNote className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
        <input
          type="text"
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !isSaving) {
              event.preventDefault();
              handleTriggerSave('vocabulario', 'yellow', notes.trim());
            }
          }}
          placeholder="Nota rápida opcional..."
          aria-label="Nota rápida opcional"
          data-testid="highlight-note-input"
          className="h-8 w-full rounded-lg border border-zinc-800 bg-zinc-950/90 pl-8 pr-2.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-indigo-500/60 focus:outline-none"
        />
      </div>
    </div>
  );
}
