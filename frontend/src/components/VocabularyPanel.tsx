import { memo, useMemo, useState } from 'react';
import {
  Bookmark,
  BookOpen,
  Brain,
  Check,
  Download,
  Filter,
  Loader2,
  Pencil,
  Play,
  Quote,
  Search,
  Sparkles,
  StickyNote,
  Trash2,
  X,
} from 'lucide-react';
import type {
  SavedItem,
  SavedItemCategory,
  UpdateSavedItemPayload,
  VocabFilter,
} from '../types';
import { downloadAnkiCsv } from '../utils/ankiExport';
import { CATEGORY_LIST, CATEGORY_STYLES } from '../utils/highlights';
import { formatTimestamp } from '../utils/transcriptSync';

interface VocabularyPanelProps {
  items: SavedItem[];
  currentVideoId: string | null;
  analyzingIds: Set<number>;
  aiStatusById: Record<number, string>;
  onJumpToItem: (item: SavedItem) => void;
  onUpdateItem: (id: number, payload: UpdateSavedItemPayload) => Promise<void>;
  onDeleteItem: (id: number) => Promise<void>;
  onRetryExplain: (item: SavedItem) => void;
  onStartReview: (itemsToReview: SavedItem[]) => void;
}

const FILTER_OPTIONS: { id: VocabFilter; label: string; dotClass?: string }[] = [
  { id: 'all', label: 'Todas' },
  { id: 'vocabulario', label: 'Vocabulario', dotClass: 'bg-amber-400' },
  { id: 'frase_hecha', label: 'Frase hecha', dotClass: 'bg-purple-400' },
  { id: 'gramatica', label: 'Gramática', dotClass: 'bg-sky-400' },
];

const REGISTER_BADGE: Record<string, string> = {
  Coloquial: 'bg-orange-500/12 text-orange-300 ring-1 ring-orange-500/25',
  Neutro: 'bg-zinc-800/90 text-zinc-300 ring-1 ring-zinc-700/80',
  Formal: 'bg-emerald-500/12 text-emerald-300 ring-1 ring-emerald-500/25',
};

type MasteryBucket = 'nuevo' | 'repasando' | 'dominado';

const MASTERY_OPTIONS: {
  id: MasteryBucket;
  label: string;
  levelValue: number;
  activeClass: string;
}[] = [
  {
    id: 'nuevo',
    label: 'Nuevo',
    levelValue: 0,
    activeClass: 'bg-zinc-700/90 text-zinc-100',
  },
  {
    id: 'repasando',
    label: 'Repasando',
    levelValue: 1,
    activeClass: 'bg-amber-500/25 text-amber-200 ring-1 ring-amber-400/40',
  },
  {
    id: 'dominado',
    label: 'Dominado',
    levelValue: 3,
    activeClass: 'bg-emerald-500/25 text-emerald-200 ring-1 ring-emerald-400/40',
  },
];

function getMasteryBucket(level: number): MasteryBucket {
  if (level >= 3) return 'dominado';
  if (level >= 1) return 'repasando';
  return 'nuevo';
}

export const VocabularyPanel = memo(function VocabularyPanel({
  items,
  currentVideoId,
  analyzingIds,
  aiStatusById,
  onJumpToItem,
  onUpdateItem,
  onDeleteItem,
  onRetryExplain,
  onStartReview,
}: VocabularyPanelProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [activeFilter, setActiveFilter] = useState<VocabFilter>('all');
  const [onlyCurrentVideo, setOnlyCurrentVideo] = useState(false);

  // Inline edit state for a saved card
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editMeaning, setEditMeaning] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [editCategory, setEditCategory] =
    useState<SavedItemCategory>('vocabulario');
  const [savingEdit, setSavingEdit] = useState(false);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (onlyCurrentVideo && currentVideoId && item.video_id !== currentVideoId) {
        return false;
      }
      if (activeFilter !== 'all' && item.category !== activeFilter) {
        return false;
      }
      if (q) {
        const hay = [
          item.text,
          item.context_sentence,
          item.meaning ?? '',
          item.literal_translation ?? '',
          item.extra_example ?? '',
          item.notes ?? '',
          item.video_title,
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [items, onlyCurrentVideo, currentVideoId, activeFilter, searchQuery]);

  const startEditing = (item: SavedItem) => {
    setEditingId(item.id);
    setEditMeaning(item.meaning ?? '');
    setEditNotes(item.notes ?? '');
    setEditCategory(item.category);
  };

  const cancelEditing = () => {
    setEditingId(null);
    setEditMeaning('');
    setEditNotes('');
  };

  const handleSaveEdit = async (itemId: number) => {
    setSavingEdit(true);
    try {
      await onUpdateItem(itemId, {
        meaning: editMeaning.trim() || null,
        notes: editNotes.trim() || null,
        category: editCategory,
        color: CATEGORY_STYLES[editCategory].color,
      });
      setEditingId(null);
    } finally {
      setSavingEdit(false);
    }
  };

  return (
    <aside className="flex h-full min-h-0 min-w-0 flex-col bg-zinc-950/60">
      {/* Column Header */}
      <div className="shrink-0 border-b border-zinc-800/80 px-4 py-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <Bookmark className="h-4 w-4 shrink-0 text-indigo-400" />
            <h2 className="truncate text-xs font-semibold tracking-wide text-zinc-100">
              Mi Vocabulario y Frases
            </h2>
            <span
              data-testid="saved-items-count"
              className="rounded-full bg-zinc-900 px-2 py-0.5 text-[11px] font-medium text-zinc-400 ring-1 ring-zinc-800"
            >
              {filteredItems.length}
            </span>
          </div>

          <button
            type="button"
            disabled={filteredItems.length === 0}
            data-testid="open-review-btn"
            onClick={() => onStartReview(filteredItems)}
            title="Iniciar sesión de repaso con flashcards"
            className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg bg-indigo-600 px-2.5 py-1 text-[11px] font-medium text-white shadow-sm transition-colors hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Brain className="h-3.5 w-3.5" />
            <span>Repasar</span>
          </button>
        </div>

        {/* Search input */}
        <div className="relative mt-2.5">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
          <input
            type="text"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            placeholder="Buscar palabra, frase o nota..."
            aria-label="Buscar vocabulario"
            className="h-8 w-full rounded-lg border border-zinc-800 bg-zinc-900/80 pl-8 pr-7 text-xs text-zinc-100 placeholder:text-zinc-500 transition-colors focus:border-indigo-500/60 focus:bg-zinc-900 focus:outline-none"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Limpiar búsqueda"
              className="absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer rounded p-0.5 text-zinc-500 hover:text-zinc-300"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>

        {/* Category Filter Pills */}
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          <Filter className="mr-0.5 h-3 w-3 shrink-0 text-zinc-500" />
          {FILTER_OPTIONS.map((option) => {
            const isActive = activeFilter === option.id;
            return (
              <button
                key={option.id}
                type="button"
                onClick={() => setActiveFilter(option.id)}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                  isActive
                    ? 'bg-indigo-500/15 text-indigo-300 ring-1 ring-indigo-500/40'
                    : 'bg-zinc-900/70 text-zinc-400 ring-1 ring-zinc-800/80 hover:bg-zinc-800/80 hover:text-zinc-200'
                }`}
              >
                {option.dotClass && (
                  <span className={`h-1.5 w-1.5 rounded-full ${option.dotClass}`} />
                )}
                <span>{option.label}</span>
              </button>
            );
          })}
        </div>

        {/* Video Scope Toggle + Export Anki CSV */}
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
          <div
            role="group"
            aria-label="Filtro por vídeo"
            className="inline-flex rounded-lg border border-zinc-800 bg-zinc-900/70 p-0.5 text-[10px]"
          >
            <button
              type="button"
              onClick={() => setOnlyCurrentVideo(false)}
              className={`cursor-pointer rounded-md px-2 py-1 font-medium transition-colors ${
                !onlyCurrentVideo
                  ? 'bg-zinc-800 text-zinc-100'
                  : 'text-zinc-500 hover:text-zinc-300'
              }`}
            >
              Todos los vídeos
            </button>
            <button
              type="button"
              disabled={!currentVideoId}
              onClick={() => setOnlyCurrentVideo(true)}
              className={`cursor-pointer rounded-md px-2 py-1 font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                onlyCurrentVideo && currentVideoId
                  ? 'bg-indigo-600 text-white'
                  : 'text-zinc-500 hover:text-zinc-300'
              }`}
            >
              Solo de este vídeo
            </button>
          </div>

          <button
            type="button"
            disabled={filteredItems.length === 0}
            data-testid="export-anki-btn"
            onClick={() => downloadAnkiCsv(filteredItems)}
            title="Descargar vocabulario en formato CSV listo para importar en Anki"
            className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900/80 px-2 py-1 text-[10px] font-medium text-zinc-300 transition-colors hover:border-zinc-700 hover:bg-zinc-800 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Download className="h-3 w-3 text-indigo-400" />
            <span>Exportar CSV (Anki)</span>
          </button>
        </div>
      </div>

      {/* Scrollable Cards List */}
      <div className="flex flex-1 min-h-0 flex-col overflow-y-auto custom-scrollbar p-3">
        {filteredItems.length === 0 ? (
          <div className="my-auto flex flex-col items-center justify-center rounded-xl border border-dashed border-zinc-800/90 bg-zinc-900/30 px-5 py-10 text-center">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-zinc-900 text-zinc-500 ring-1 ring-zinc-800">
              <BookOpen className="h-5 w-5" />
            </div>

            <p className="mt-3 text-xs font-medium text-zinc-200">
              {searchQuery || activeFilter !== 'all' || onlyCurrentVideo
                ? 'Sin elementos con este filtro'
                : 'Tu glosario está vacío'}
            </p>

            <p className="mt-1.5 max-w-[230px] text-[11px] leading-relaxed text-zinc-500">
              {searchQuery || activeFilter !== 'all' || onlyCurrentVideo
                ? 'Prueba a limpiar el buscador o cambiar la categoría seleccionada.'
                : 'Selecciona cualquier palabra o frase en la transcripción o en los subtítulos para subrayarla y guardarla aquí.'}
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-2.5">
            {filteredItems.map((item) => {
              const catMeta = CATEGORY_STYLES[item.category];
              const isEditing = editingId === item.id;
              const isAnalyzing = analyzingIds.has(item.id);
              const aiHint = aiStatusById[item.id];
              const currentBucket = getMasteryBucket(item.mastery_level);

              return (
                <article
                  key={item.id}
                  data-testid="saved-item-card"
                  data-item-id={item.id}
                  data-mastery-level={item.mastery_level}
                  onClick={() => {
                    if (!isEditing) {
                      startEditing(item);
                    }
                  }}
                  title={
                    isEditing
                      ? undefined
                      : 'Haz clic para editar significado o notas'
                  }
                  className={`group rounded-xl border border-zinc-800/80 border-l-2 bg-zinc-900/55 p-3 transition-colors ${
                    isEditing
                      ? 'border-indigo-500/50 bg-zinc-900/90'
                      : 'cursor-pointer hover:border-zinc-700/80 hover:bg-zinc-900/85'
                  } ${catMeta.cardBorderClass}`}
                >
                  {/* Card Top: Term + Badges + Direct Actions */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="break-words text-sm font-semibold leading-snug text-zinc-100">
                        {item.text}
                      </p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        <span
                          className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium ${catMeta.badgeClass}`}
                        >
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${catMeta.dotClass}`}
                          />
                          {catMeta.label}
                        </span>

                        {item.is_idiom && (
                          <span className="rounded bg-fuchsia-500/15 px-1.5 py-0.5 text-[10px] font-medium text-fuchsia-300 ring-1 ring-fuchsia-500/30">
                            Modismo
                          </span>
                        )}

                        {item.register && (
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                              REGISTER_BADGE[item.register] ??
                              REGISTER_BADGE.Neutro
                            }`}
                          >
                            {item.register}
                          </span>
                        )}

                        {/* Play button with exact timestamp (seeks to timestamp - 1s) */}
                        <button
                          type="button"
                          data-testid="card-play-timestamp"
                          onClick={(event) => {
                            event.stopPropagation();
                            onJumpToItem(item);
                          }}
                          title={
                            item.video_id === currentVideoId
                              ? `Reproducir desde 1s antes de ${formatTimestamp(item.timestamp)}`
                              : `Cargar vídeo y reproducir en ${formatTimestamp(item.timestamp)}`
                          }
                          className="inline-flex cursor-pointer items-center gap-1 rounded bg-indigo-500/15 px-1.5 py-0.5 font-mono text-[10px] font-medium text-indigo-300 ring-1 ring-indigo-500/30 transition-colors hover:bg-indigo-600 hover:text-white"
                        >
                          <Play className="h-2.5 w-2.5 fill-current" />
                          <span>{formatTimestamp(item.timestamp)}</span>
                        </button>
                      </div>
                    </div>

                    <div
                      onClick={(event) => event.stopPropagation()}
                      className="flex shrink-0 items-center gap-0.5 opacity-70 transition-opacity group-hover:opacity-100"
                    >
                      {!isAnalyzing && !item.meaning && (
                        <button
                          type="button"
                          onClick={() => onRetryExplain(item)}
                          aria-label="Analizar contexto con IA"
                          title="Analizar contexto con Gemini"
                          className="cursor-pointer rounded p-1 text-indigo-400 transition-colors hover:bg-indigo-500/15 hover:text-indigo-300"
                        >
                          <Sparkles className="h-3.5 w-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          isEditing ? cancelEditing() : startEditing(item)
                        }
                        aria-label="Editar elemento"
                        title="Editar significado o nota"
                        className="cursor-pointer rounded p-1 text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-zinc-100"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void onDeleteItem(item.id)}
                        aria-label="Eliminar elemento"
                        title="Eliminar elemento"
                        className="cursor-pointer rounded p-1 text-zinc-400 transition-colors hover:bg-red-500/15 hover:text-red-300"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Background AI analyzing status */}
                  {isAnalyzing && (
                    <div
                      data-testid="ai-analyzing-badge"
                      className="mt-2 inline-flex items-center gap-1.5 rounded-md bg-indigo-500/10 px-2 py-1 text-[11px] font-medium text-indigo-300 ring-1 ring-indigo-500/20"
                    >
                      <Loader2 className="h-3 w-3 animate-spin" />
                      <span>Analizando contexto...</span>
                    </div>
                  )}

                  {/* Inline Editor or Meaning / Example / Notes display */}
                  {isEditing ? (
                    <div
                      onClick={(event) => event.stopPropagation()}
                      data-testid="saved-item-editor"
                      className="mt-2.5 flex flex-col gap-2 rounded-lg border border-zinc-800 bg-zinc-950/90 p-2.5"
                    >
                      <div className="flex gap-1">
                        {CATEGORY_LIST.map((cat) => (
                          <button
                            key={cat.id}
                            type="button"
                            onClick={() => setEditCategory(cat.id)}
                            className={`flex-1 cursor-pointer rounded px-1.5 py-1 text-[10px] font-medium transition-colors ${
                              editCategory === cat.id
                                ? cat.badgeClass
                                : 'bg-zinc-900 text-zinc-500 hover:text-zinc-300'
                            }`}
                          >
                            {cat.label}
                          </button>
                        ))}
                      </div>

                      <textarea
                        rows={2}
                        value={editMeaning}
                        onChange={(e) => setEditMeaning(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') {
                            e.preventDefault();
                            cancelEditing();
                          }
                        }}
                        placeholder="Significado en este contexto..."
                        aria-label="Editar significado"
                        data-testid="edit-meaning-input"
                        autoFocus
                        className="resize-none rounded border border-zinc-800 bg-zinc-900 px-2 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-indigo-500/60 focus:outline-none"
                      />

                      <input
                        type="text"
                        value={editNotes}
                        onChange={(e) => setEditNotes(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !savingEdit) {
                            e.preventDefault();
                            void handleSaveEdit(item.id);
                          } else if (e.key === 'Escape') {
                            e.preventDefault();
                            cancelEditing();
                          }
                        }}
                        placeholder="Notas personales..."
                        aria-label="Editar notas"
                        data-testid="edit-notes-input"
                        className="h-7 rounded border border-zinc-800 bg-zinc-900 px-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-indigo-500/60 focus:outline-none"
                      />

                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => onRetryExplain(item)}
                          disabled={isAnalyzing}
                          className="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-1 text-[10px] font-medium text-indigo-300 hover:bg-indigo-500/15 disabled:opacity-40"
                        >
                          <Sparkles className="h-3 w-3" />
                          <span>Analizar IA</span>
                        </button>

                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            onClick={cancelEditing}
                            className="cursor-pointer rounded px-2 py-1 text-[11px] text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200"
                          >
                            Cancelar
                          </button>
                          <button
                            type="button"
                            disabled={savingEdit}
                            data-testid="save-edit-btn"
                            onClick={() => void handleSaveEdit(item.id)}
                            className="inline-flex cursor-pointer items-center gap-1 rounded bg-indigo-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
                          >
                            <Check className="h-3 w-3" />
                            Guardar
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <>
                      {item.meaning ? (
                        <p
                          data-testid="saved-item-meaning"
                          className="mt-2 text-xs leading-relaxed text-zinc-200"
                        >
                          {item.meaning}
                        </p>
                      ) : (
                        !isAnalyzing && (
                          <p
                            data-testid="saved-item-ai-hint"
                            className="mt-2 text-[11px] text-zinc-500"
                          >
                            {aiHint ??
                              'Haz clic para añadir significado o notas'}
                          </p>
                        )
                      )}

                      {item.is_idiom && item.literal_translation && (
                        <p className="mt-1 text-[11px] text-zinc-400">
                          <span className="font-medium text-zinc-500">
                            Lit.:
                          </span>{' '}
                          “{item.literal_translation}”
                        </p>
                      )}

                      {item.context_sentence && (
                        <p className="mt-2 line-clamp-2 border-l border-zinc-800 pl-2 text-[11px] italic leading-relaxed text-zinc-400">
                          “{item.context_sentence}”
                        </p>
                      )}

                      {item.extra_example && (
                        <div className="mt-2 flex items-start gap-1.5 rounded-lg bg-zinc-950/70 px-2.5 py-1.5 text-[11px] leading-snug text-zinc-300 ring-1 ring-zinc-800/70">
                          <Quote className="mt-0.5 h-3 w-3 shrink-0 text-indigo-400/70" />
                          <span>{item.extra_example}</span>
                        </div>
                      )}

                      {item.notes && (
                        <div className="mt-2 flex items-start gap-1.5 text-[11px] text-zinc-400">
                          <StickyNote className="mt-0.5 h-3 w-3 shrink-0 text-zinc-500" />
                          <span className="leading-snug">{item.notes}</span>
                        </div>
                      )}
                    </>
                  )}

                  {/* Footer: Visual Mastery Selector (Nuevo / Repasando / Dominado) + Video Title */}
                  <div className="mt-2.5 flex flex-col gap-2 border-t border-zinc-800/60 pt-2">
                    <div
                      onClick={(event) => event.stopPropagation()}
                      role="group"
                      aria-label="Nivel de dominio"
                      className="grid grid-cols-3 gap-1 rounded-lg bg-zinc-950/80 p-0.5 ring-1 ring-zinc-800/80"
                    >
                      {MASTERY_OPTIONS.map((opt) => {
                        const isSelected = currentBucket === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            data-testid={`mastery-btn-${opt.id}`}
                            onClick={() =>
                              void onUpdateItem(item.id, {
                                mastery_level: opt.levelValue,
                              })
                            }
                            className={`cursor-pointer rounded-md px-1.5 py-1 text-[10px] font-medium transition-colors ${
                              isSelected
                                ? opt.activeClass
                                : 'text-zinc-500 hover:bg-zinc-900 hover:text-zinc-300'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>

                    <span
                      className="truncate text-[10px] text-zinc-500"
                      title={item.video_title}
                    >
                      {item.video_title || item.video_id}
                    </span>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </aside>
  );
});
