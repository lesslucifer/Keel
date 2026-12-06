/**
 * Fold — a region that folds: a bar with a title, and its content below while open.
 * @tier T1 — a bar, a title and content; it knows nothing of Keel
 * @use a region the owner folds away: the notices frame, the terminal frame
 * @avoid a region that is always shown — use Section · the act of folding itself on another control — use Button
 * @states open · folded · folded with last line
 * @madeof Button
 */
import type { ReactNode } from 'react';
import { Button } from './Button.tsx';

/** The chevron every fold shares: right while folded, down while open. */
function Chevron({ open }: { open: boolean }) {
  return (
    <svg viewBox="0 0 12 12" className="h-sm w-sm" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d={open ? 'M2 4l4 4 4-4' : 'M4 2l4 4-4 4'} />
    </svg>
  );
}

export interface FoldProps {
  title: string;
  /** Whether the content shows; the caller holds it and flips it on onToggle. */
  open: boolean;
  onToggle: () => void;
  /** The frame's latest line, shown beside the bar only while folded. */
  lastLine?: string;
  children?: ReactNode;
}

export function Fold({ title, open, onToggle, lastLine, children }: FoldProps) {
  return (
    <div className="flex flex-col gap-xs">
      <div className="flex flex-wrap items-center gap-sm">
        <Button label={title} onPress={onToggle} expanded={open} icon={<Chevron open={open} />} />
        {!open && lastLine ? <span className="min-w-0 break-words font-regular text-ui-sm text-ink-secondary">{lastLine}</span> : null}
      </div>
      {open ? <div>{children}</div> : null}
    </div>
  );
}
