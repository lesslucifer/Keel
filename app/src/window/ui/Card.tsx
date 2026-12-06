/**
 * Card — a surface the owner presses to pick or open what it holds, drawn picked or not.
 * @tier T1 — a surface, its content and one press; it knows nothing of Keel
 * @use a whole item pressed to pick or open it: a root item in the left pane
 * @avoid a small act with a word — use Button · a word in a line of text — use Link · a group that is only read — use Section
 * @states rest · picked · hover · focused · long value wraps
 * @madeof —
 */
import type { ReactNode } from 'react';

export interface CardProps {
  /** The press's accessible name: the content is several lines, so the caller names what a press picks. */
  label: string;
  onPress: () => void;
  /** The card the screen shows: the firmer edge, and aria-current says it. */
  picked?: boolean;
  /** What the card holds: text and parts that read, never a control of their own. */
  children?: ReactNode;
}

/** Whole class strings: the edge is as thick in both states, so a pick moves nothing; only its colour changes. */
const EDGE = { rest: 'border-edge', picked: 'border-ink' } as const;

export function Card({ label, onPress, picked = false, children }: CardProps) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-current={picked ? 'true' : undefined}
      onClick={onPress}
      className={`flex w-full cursor-pointer flex-col gap-xs rounded-card border border-thick bg-card p-sm text-left font-regular text-ui-sm text-ink hover:bg-ink/hover focus-visible:outline focus-visible:outline-primary ${picked ? EDGE.picked : EDGE.rest}`}
    >
      {children}
    </button>
  );
}
