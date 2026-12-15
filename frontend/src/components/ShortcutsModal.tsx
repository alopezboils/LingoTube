import { Keyboard, X } from 'lucide-react';

interface ShortcutsModalProps {
  onClose: () => void;
}

const GLOBAL_SHORTCUTS: { keys: string[]; description: string }[] = [
  { keys: ['Espacio'], description: 'Reproducir / Pausar el vídeo' },
  { keys: ['←'], description: 'Retroceder a la frase anterior' },
  { keys: ['→'], description: 'Avanzar a la frase siguiente' },
  { keys: ['R'], description: 'Activar / desactivar bucle de frase (Shadowing)' },
  { keys: ['B'], description: 'Alternar efecto borroso (blur) de traducción' },
  { keys: ['?'], description: 'Mostrar u ocultar esta chuleta de atajos' },
];

const REVIEW_SHORTCUTS: { keys: string[]; description: string }[] = [
  { keys: ['Espacio'], description: 'Girar tarjeta (mostrar respuesta)' },
  { keys: ['1', '2', '3'], description: 'Calificar: No recordaba / Me costó / Dominada' },
  { keys: ['Esc'], description: 'Cerrar modal o subrayador' },
];

export function ShortcutsModal({ onClose }: ShortcutsModalProps) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Atajos de teclado"
      data-testid="shortcuts-modal"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
    >
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-950 shadow-2xl shadow-black/80">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-zinc-800/80 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-500/15 text-indigo-400 ring-1 ring-indigo-500/30">
              <Keyboard className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-zinc-100">
                Atajos de teclado
              </h2>
              <p className="text-[11px] text-zinc-500">
                Se desactivan automáticamente al escribir en un campo de texto
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar atajos"
            className="cursor-pointer rounded-lg p-1.5 text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex flex-col gap-5 p-5">
          <div>
            <h3 className="mb-2.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
              Estudio y reproducción
            </h3>
            <div className="flex flex-col divide-y divide-zinc-800/70 rounded-xl border border-zinc-800/80 bg-zinc-900/45">
              {GLOBAL_SHORTCUTS.map((item) => (
                <div
                  key={item.description}
                  className="flex items-center justify-between gap-3 px-3.5 py-2.5"
                >
                  <span className="text-xs text-zinc-300">
                    {item.description}
                  </span>
                  <div className="flex shrink-0 items-center gap-1">
                    {item.keys.map((key) => (
                      <kbd
                        key={key}
                        className="rounded-md border border-zinc-700 bg-zinc-950 px-2 py-0.5 font-mono text-[11px] font-medium text-zinc-200 shadow-inner"
                      >
                        {key}
                      </kbd>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div>
            <h3 className="mb-2.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
              Modo Repaso (Flashcards)
            </h3>
            <div className="flex flex-col divide-y divide-zinc-800/70 rounded-xl border border-zinc-800/80 bg-zinc-900/45">
              {REVIEW_SHORTCUTS.map((item) => (
                <div
                  key={item.description}
                  className="flex items-center justify-between gap-3 px-3.5 py-2.5"
                >
                  <span className="text-xs text-zinc-300">
                    {item.description}
                  </span>
                  <div className="flex shrink-0 items-center gap-1">
                    {item.keys.map((key) => (
                      <kbd
                        key={key}
                        className="rounded-md border border-zinc-700 bg-zinc-950 px-2 py-0.5 font-mono text-[11px] font-medium text-zinc-200 shadow-inner"
                      >
                        {key}
                      </kbd>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
