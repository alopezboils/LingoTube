import type { PointerEvent as ReactPointerEvent } from 'react';

interface ResizeHandleProps {
  onPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onDoubleClick?: () => void;
  isActive: boolean;
  ariaLabel: string;
}

export function ResizeHandle({
  onPointerDown,
  onDoubleClick,
  isActive,
  ariaLabel,
}: ResizeHandleProps) {
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={ariaLabel}
      title="Arrastra para ajustar el ancho (doble clic para restablecer)"
      onPointerDown={onPointerDown}
      onDoubleClick={onDoubleClick}
      className="group relative z-20 flex w-1.5 shrink-0 cursor-col-resize items-center justify-center bg-transparent select-none touch-none"
    >
      {/* Base 1px divider line */}
      <div
        className={`h-full w-px transition-colors duration-150 ${
          isActive
            ? 'bg-indigo-400'
            : 'bg-zinc-800/90 group-hover:bg-indigo-500/70'
        }`}
      />
      {/* Subtle pill grip shown on hover or drag */}
      <div
        className={`pointer-events-none absolute h-10 w-1 rounded-full transition-all duration-150 ${
          isActive
            ? 'bg-indigo-400 opacity-100 scale-y-110'
            : 'bg-indigo-500/80 opacity-0 group-hover:opacity-100'
        }`}
      />
    </div>
  );
}
