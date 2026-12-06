/**
 * Splitter — the edge between two panes, dragged or moved by keys to resize one of them between its least and its most size.
 * @tier T1 — a line, a size and its bounds; it knows nothing of Keel
 * @use the edge between two panes of a screen: left and middle, middle and right, above the bottom
 * @avoid a region the owner folds away — use Fold · an act with a word — use Button
 * @states rest · hover · dragging · focused · at least · at most · vertical · horizontal
 * @madeof —
 */
import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

export interface SplitterProps {
  /** Vertical between side-by-side panes (the edge is a vertical line), horizontal above the bottom pane. */
  orientation: 'vertical' | 'horizontal';
  /** The pane's size in px now; the caller holds it. */
  size: number;
  min: number;
  max: number;
  /** The new size, already held between min and max; called only when it differs from `size`. */
  onResize: (size: number) => void;
  /** What a screen reader says: Resize the left pane. */
  label: string;
  /** Which way the edge moves to make the pane larger: toward the end (a pane before the edge: the left) or toward the start (a pane after it: the right, the bottom). */
  grows: 'start' | 'end';
}

/** One arrow press moves the edge this far, and one with Shift this far. */
export const STEP = 16;
export const BIG_STEP = 64;

/** Whole class strings: the same hairline at rest, firmer under the pointer, while dragged and at focus. */
const BOX = {
  vertical: 'h-full w-grip shrink-0 cursor-col-resize border-l',
  horizontal: 'h-snug w-full shrink-0 cursor-row-resize border-t',
} as const;
const EDGE = { rest: 'border-edge hover:border-ink hover:bg-ink/hover', held: 'border-ink bg-ink/hover' } as const;

export function Splitter({ orientation, size, min, max, onResize, label, grows }: SplitterProps) {
  const [dragging, setDragging] = useState(false);
  const start = useRef<{ at: number; size: number } | null>(null);
  const vertical = orientation === 'vertical';
  const sign = grows === 'end' ? 1 : -1;
  const set = (next: number) => {
    const held = Math.min(Math.max(Math.round(next), min), max);
    if (held !== size) onResize(held);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const step = event.shiftKey ? BIG_STEP : STEP;
    const toward = vertical ? { ArrowRight: 1, ArrowLeft: -1 } : { ArrowDown: 1, ArrowUp: -1 };
    const key = event.key as keyof typeof toward;
    if (Object.hasOwn(toward, key)) set(size + sign * (toward[key] as number) * step);
    else if (event.key === 'Home') set(min);
    else if (event.key === 'End') set(max);
    else return;
    event.preventDefault();
  };

  const at = (event: PointerEvent<HTMLDivElement>) => (vertical ? event.clientX : event.clientY);
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    start.current = { at: at(event), size };
    setDragging(true);
    if (event.currentTarget.setPointerCapture !== undefined) event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (start.current !== null) set(start.current.size + sign * (at(event) - start.current.at));
  };
  const onPointerEnd = (event: PointerEvent<HTMLDivElement>) => {
    start.current = null;
    setDragging(false);
    if (event.currentTarget.releasePointerCapture !== undefined && event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };

  return (
    <div
      role="separator"
      tabIndex={0}
      aria-orientation={orientation}
      aria-valuenow={size}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-label={label}
      onKeyDown={onKeyDown}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onLostPointerCapture={onPointerEnd}
      className={`${BOX[orientation]} ${dragging ? EDGE.held : EDGE.rest} focus-visible:outline focus-visible:outline-primary`}
    />
  );
}
