import type React from 'react';
import { cn } from '@/lib/utils';

interface ResizeHandleProps {
  side: 'left' | 'right';
  width: number;
  min: number;
  max: number;
  defaultWidth: number;
  onWidthChange: (next: number) => void;
  onResizingChange?: (active: boolean) => void;
  label: string;
  className?: string;
}

/**
 * Draggable vertical split-pane handle (double-click to reset to default width).
 */
export function ResizeHandle({
  side,
  width,
  min,
  max,
  defaultWidth,
  onWidthChange,
  onResizingChange,
  label,
  className,
}: ResizeHandleProps) {
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = width;
    onResizingChange?.(true);
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';

    const onMove = (ev: PointerEvent) => {
      const delta = ev.clientX - startX;
      const raw = side === 'left' ? startWidth + delta : startWidth - delta;
      const clamped = Math.max(min, Math.min(max, Math.round(raw)));
      onWidthChange(clamped);
    };

    const onUp = () => {
      onResizingChange?.(false);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={width}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onDoubleClick={() => onWidthChange(defaultWidth)}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          onWidthChange(Math.max(min, Math.min(max, side === 'left' ? width - 16 : width + 16)));
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          onWidthChange(Math.max(min, Math.min(max, side === 'left' ? width + 16 : width - 16)));
        }
      }}
      className={cn(
        'group relative z-10 w-1 shrink-0 cursor-col-resize select-none bg-transparent transition-colors hover:bg-primary/40 active:bg-primary/60',
        className,
      )}
    >
      <div className="absolute inset-y-0 -left-1 -right-1" />
    </div>
  );
}
