import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Brain,
  CheckCircle2,
  Clock,
  Quote,
  RotateCw,
  Sparkles,
  StickyNote,
  X,
} from 'lucide-react';
import type { SavedItem, UpdateSavedItemPayload } from '../types';
import { CATEGORY_STYLES } from '../utils/highlights';
import { formatTimestamp } from '../utils/transcriptSync';

interface FlashcardModalProps {
  items: SavedItem[];
  onRateItem: (id: number, payload: UpdateSavedItemPayload) => Promise<void>;
  onClose: () => void;
}

const REGISTER_BADGE: Record<string, string> = {
  Coloquial: 'bg-orange-500/12 text-orange-300 ring-1 ring-orange-500/25',
  Neutro: 'bg-zinc-800/90 text-zinc-300 ring-1 ring-zinc-700/80',
  Formal: 'bg-emerald-500/12 text-emerald-300 ring-1 ring-emerald-500/25',
};

function renderContextWithHighlight(
  sentence: string,
  target: string,
  highlightClass: string
) {
  if (!sentence || !target) return sentence;
  const idx = sentence.toLowerCase().indexOf(target.toLowerCase());
  if (idx === -1) return sentence;

  const before = sentence.slice(0, idx);
  const match = sentence.slice(idx, idx + target.length);
  const after = sentence.slice(idx + target.length);
  return (
    <>
      {before}
      <span className={`rounded px-1 py-0.5 ${highlightClass}`}>{match}</span>
      {after}
    </>
  );
}

export function FlashcardModal({
  items,
  onRateItem,
  onClose,
}: FlashcardModalProps) {
  // Keep an ordered list of item IDs while reading live card fields from `items`
  // so background AI updates and "Repasar de nuevo" always use fresh mastery_level data.
  const [deckIds, setDeckIds] = useState<number[]>(() =>
    [...items]
      .sort((a, b) => a.mastery_level - b.mastery_level)
      .map((item) => item.id)
  );
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isFlipped, setIsFlipped] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [sessionStats, setSessionStats] = useState({
    forgot: 0,
    hard: 0,
    mastered: 0,
  });

  const liveItemsById = useMemo(
    () => new Map(items.map((item) => [item.id, item])),
    [items]
  );

  const deck = useMemo(
    () =>
      deckIds
        .map((id) => liveItemsById.get(id))
        .filter((item): item is SavedItem => item !== undefined),
    [deckIds, liveItemsById]
  );

  const isCompleted = currentIndex >= deck.length;
  const currentCard = !isCompleted ? deck[currentIndex] : null;
  const progressPct = useMemo(() => {
    if (deck.length === 0) return 0;
    return Math.min(100, Math.round((currentIndex / deck.length) * 100));
  }, [currentIndex, deck.length]);

  const handleRate = useCallback(
    async (rating: 'forgot' | 'hard' | 'mastered') => {
      if (!currentCard || isSubmitting) return;

      const masteryLevel =
        rating === 'forgot' ? 0 : rating === 'hard' ? 1 : 3;

      setIsSubmitting(true);
      try {
        await onRateItem(currentCard.id, { mastery_level: masteryLevel });
        setSessionStats((prev) => ({
          ...prev,
          [rating]: prev[rating] + 1,
        }));
        setIsFlipped(false);
        setCurrentIndex((prev) => prev + 1);
      } finally {
        setIsSubmitting(false);
      }
    },
    [currentCard, isSubmitting, onRateItem]
  );

  // Keyboard shortcuts: Space to flip, 1/2/3 to rate once flipped, Escape to close
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')
      ) {
        return;
      }

      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }

      if (isCompleted) return;

      if (event.code === 'Space' || event.key === ' ') {
        event.preventDefault();
        setIsFlipped((prev) => !prev);
      } else if (isFlipped && !isSubmitting) {
        if (event.key === '1') {
          event.preventDefault();
          void handleRate('forgot');
        } else if (event.key === '2') {
          event.preventDefault();
          void handleRate('hard');
        } else if (event.key === '3') {
          event.preventDefault();
          void handleRate('mastered');
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isCompleted, isFlipped, isSubmitting, handleRate, onClose]);

  const handleRestart = () => {
    setDeckIds(
      [...items]
        .sort((a, b) => a.mastery_level - b.mastery_level)
        .map((item) => item.id)
    );
    setCurrentIndex(0);
    setIsFlipped(false);
    setSessionStats({ forgot: 0, hard: 0, mastered: 0 });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Modo repaso con flashcards"
      data-testid="flashcard-modal"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
    >
      <div className="flex w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-950 shadow-2xl shadow-black/80">
        {/* Modal Header */}
        <div className="flex items-center justify-between border-b border-zinc-800/80 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-500/15 text-indigo-400 ring-1 ring-indigo-500/30">
              <Brain className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-zinc-100">
                Modo Repaso · Flashcards
              </h2>
              <p className="text-[11px] text-zinc-500">
                {isCompleted
                  ? 'Sesión finalizada'
                  : `Tarjeta ${currentIndex + 1} de ${deck.length}`}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar repaso"
            className="cursor-pointer rounded-lg p-1.5 text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Progress Bar */}
        <div className="h-1 w-full bg-zinc-900">
          <div
            style={{ width: `${isCompleted ? 100 : progressPct}%` }}
            className="h-full bg-indigo-500 transition-all duration-300"
          />
        </div>

        {/* Modal Body */}
        <div className="p-5 sm:p-6">
          {isCompleted || !currentCard ? (
            <div
              data-testid="flashcard-summary"
              className="flex flex-col items-center py-6 text-center"
            >
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-500/30">
                <CheckCircle2 className="h-6 w-6" />
              </div>
              <h3 className="mt-4 text-lg font-semibold text-zinc-100">
                ¡Sesión de repaso completada!
              </h3>
              <p className="mt-1 text-xs text-zinc-400">
                Has repasado {deck.length}{' '}
                {deck.length === 1 ? 'tarjeta' : 'tarjetas'} y actualizado tu
                progreso en SQLite.
              </p>

              <div className="mt-5 grid w-full max-w-sm grid-cols-3 gap-2">
                <div className="rounded-xl border border-rose-500/20 bg-rose-500/8 p-3">
                  <p className="text-lg font-semibold text-rose-300">
                    {sessionStats.forgot}
                  </p>
                  <p className="text-[10px] text-zinc-400">No recordaba</p>
                </div>
                <div className="rounded-xl border border-amber-500/20 bg-amber-500/8 p-3">
                  <p className="text-lg font-semibold text-amber-300">
                    {sessionStats.hard}
                  </p>
                  <p className="text-[10px] text-zinc-400">Me costó</p>
                </div>
                <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/8 p-3">
                  <p className="text-lg font-semibold text-emerald-300">
                    {sessionStats.mastered}
                  </p>
                  <p className="text-[10px] text-zinc-400">Dominadas</p>
                </div>
              </div>

              <div className="mt-6 flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={handleRestart}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-4 py-2 text-xs font-medium text-zinc-200 transition-colors hover:border-zinc-700 hover:bg-zinc-800"
                >
                  <RotateCw className="h-3.5 w-3.5" />
                  Repasar de nuevo
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="cursor-pointer rounded-lg bg-indigo-600 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-indigo-500"
                >
                  Volver al estudio
                </button>
              </div>
            </div>
          ) : (
            (() => {
              const catMeta = CATEGORY_STYLES[currentCard.category];
              return (
                <div>
                  {/* Card Meta */}
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium ${catMeta.badgeClass}`}
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${catMeta.dotClass}`}
                        />
                        {catMeta.label}
                      </span>
                      {currentCard.video_title && (
                        <span className="max-w-[260px] truncate text-[11px] text-zinc-500">
                          {currentCard.video_title}
                        </span>
                      )}
                    </div>
                    <span className="inline-flex items-center gap-1 rounded bg-zinc-900 px-2 py-0.5 font-mono text-[11px] text-zinc-400 ring-1 ring-zinc-800">
                      <Clock className="h-3 w-3" />
                      {formatTimestamp(currentCard.timestamp)}
                    </span>
                  </div>

                  {/* Interactive Flippable Flashcard */}
                  <div
                    role="button"
                    tabIndex={0}
                    data-testid="flashcard-surface"
                    data-flipped={isFlipped ? 'true' : 'false'}
                    onClick={() => setIsFlipped((prev) => !prev)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        setIsFlipped((prev) => !prev);
                      }
                    }}
                    className={`flex min-h-[260px] cursor-pointer flex-col justify-between rounded-2xl border p-6 transition-all duration-200 select-none ${
                      isFlipped
                        ? 'border-indigo-500/45 bg-zinc-900/95 shadow-lg shadow-indigo-950/30'
                        : 'border-zinc-800 bg-zinc-900/65 hover:border-zinc-700 hover:bg-zinc-900/85'
                    }`}
                  >
                    {!isFlipped ? (
                      /* FRONT (Anverso): Expression + Context sentence (meaning hidden) */
                      <div className="my-auto flex flex-col items-center text-center">
                        <span className="text-[10px] font-semibold uppercase tracking-widest text-zinc-500">
                          Anverso
                        </span>
                        <p
                          data-testid="flashcard-front-text"
                          className="mt-3 text-2xl font-semibold tracking-tight text-zinc-50 sm:text-3xl"
                        >
                          {currentCard.text}
                        </p>

                        {currentCard.context_sentence && (
                          <p className="mt-4 max-w-md text-sm leading-relaxed text-zinc-400">
                            “
                            {renderContextWithHighlight(
                              currentCard.context_sentence,
                              currentCard.text,
                              catMeta.wordHighlightClass
                            )}
                            ”
                          </p>
                        )}
                      </div>
                    ) : (
                      /* BACK (Reverso): Meaning + Register + Idiom/Literal + Extra Example */
                      <div
                        data-testid="flashcard-back"
                        className="my-auto flex flex-col gap-3 text-left"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-zinc-400">
                            {currentCard.text}
                          </span>
                          <div className="flex items-center gap-1.5">
                            {currentCard.is_idiom && (
                              <span className="rounded bg-fuchsia-500/15 px-2 py-0.5 text-[10px] font-medium text-fuchsia-300 ring-1 ring-fuchsia-500/30">
                                Modismo
                              </span>
                            )}
                            {currentCard.register && (
                              <span
                                className={`rounded px-2 py-0.5 text-[10px] font-medium ${
                                  REGISTER_BADGE[currentCard.register] ??
                                  REGISTER_BADGE.Neutro
                                }`}
                              >
                                {currentCard.register}
                              </span>
                            )}
                          </div>
                        </div>

                        <p className="text-lg font-medium leading-snug text-zinc-100">
                          {currentCard.meaning || (
                            <span className="text-sm italic text-zinc-500">
                              Sin significado guardado aún — puedes añadirlo
                              haciendo clic en la tarjeta del glosario.
                            </span>
                          )}
                        </p>

                        {currentCard.is_idiom &&
                          currentCard.literal_translation && (
                            <p className="text-xs text-zinc-400">
                              <span className="font-medium text-zinc-500">
                                Traducción literal:
                              </span>{' '}
                              “{currentCard.literal_translation}”
                            </p>
                          )}

                        {currentCard.extra_example && (
                          <div className="flex items-start gap-2 rounded-xl bg-zinc-950/80 p-3 text-xs leading-relaxed text-zinc-300 ring-1 ring-zinc-800">
                            <Quote className="mt-0.5 h-3.5 w-3.5 shrink-0 text-indigo-400" />
                            <span>{currentCard.extra_example}</span>
                          </div>
                        )}

                        {currentCard.notes && (
                          <div className="flex items-start gap-2 text-xs text-zinc-400">
                            <StickyNote className="mt-0.5 h-3.5 w-3.5 shrink-0 text-zinc-500" />
                            <span>{currentCard.notes}</span>
                          </div>
                        )}
                      </div>
                    )}

                    <div className="mt-5 flex items-center justify-center gap-1.5 text-[11px] text-zinc-500">
                      <Sparkles className="h-3 w-3" />
                      <span>
                        {isFlipped
                          ? 'Evalúa tu recuerdo abajo o pulsa 1 / 2 / 3'
                          : 'Pulsa Espacio o haz clic en la tarjeta para girar'}
                      </span>
                    </div>
                  </div>

                  {/* Rating Controls */}
                  <div className="mt-4">
                    {!isFlipped ? (
                      <button
                        type="button"
                        data-testid="flashcard-reveal-btn"
                        onClick={() => setIsFlipped(true)}
                        className="w-full cursor-pointer rounded-xl bg-indigo-600 py-2.5 text-xs font-medium text-white transition-colors hover:bg-indigo-500"
                      >
                        Mostrar respuesta (Espacio)
                      </button>
                    ) : (
                      <div className="grid grid-cols-3 gap-2">
                        <button
                          type="button"
                          disabled={isSubmitting}
                          data-testid="flashcard-rate-forgot"
                          onClick={() => void handleRate('forgot')}
                          className="flex cursor-pointer flex-col items-center gap-0.5 rounded-xl border border-rose-500/35 bg-rose-500/12 px-3 py-2.5 text-rose-200 transition-colors hover:border-rose-400/70 hover:bg-rose-500/22 disabled:opacity-50"
                        >
                          <span className="text-xs font-semibold">
                            No me acordaba
                          </span>
                          <span className="text-[10px] text-rose-300/70">
                            Tecla 1 · Nuevo
                          </span>
                        </button>

                        <button
                          type="button"
                          disabled={isSubmitting}
                          data-testid="flashcard-rate-hard"
                          onClick={() => void handleRate('hard')}
                          className="flex cursor-pointer flex-col items-center gap-0.5 rounded-xl border border-amber-500/35 bg-amber-500/12 px-3 py-2.5 text-amber-200 transition-colors hover:border-amber-400/70 hover:bg-amber-500/22 disabled:opacity-50"
                        >
                          <span className="text-xs font-semibold">
                            Me costó
                          </span>
                          <span className="text-[10px] text-amber-300/70">
                            Tecla 2 · Repasando
                          </span>
                        </button>

                        <button
                          type="button"
                          disabled={isSubmitting}
                          data-testid="flashcard-rate-mastered"
                          onClick={() => void handleRate('mastered')}
                          className="flex cursor-pointer flex-col items-center gap-0.5 rounded-xl border border-emerald-500/35 bg-emerald-500/12 px-3 py-2.5 text-emerald-200 transition-colors hover:border-emerald-400/70 hover:bg-emerald-500/22 disabled:opacity-50"
                        >
                          <span className="text-xs font-semibold">
                            Dominada
                          </span>
                          <span className="text-[10px] text-emerald-300/70">
                            Tecla 3 · Dominado
                          </span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })()
          )}
        </div>
      </div>
    </div>
  );
}
