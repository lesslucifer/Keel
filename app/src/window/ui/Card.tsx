/**
 * Card — a surface the owner presses to pick or open what it holds, drawn picked or not, with an optional foot of controls beside the press.
 * @tier T1 — a surface, its content, one press and a foot; it knows nothing of Keel
 * @use a whole item pressed to pick or open it: a root item in the left pane, an item in the graph
 * @avoid a small act with a word — use Button · a word in a line of text — use Link · a group that is only read — use Section
 * @states rest · picked · hover · focused · with a foot · long value wraps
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
  /** Controls beside the press: drawn inside the card's edge under the content, never inside the button, and not part of the press. */
  foot?: ReactNode;
}

/** Whole class strings: the edge is as thick in both states, so a pick moves nothing; only its colour changes. */
const EDGE = { rest: 'border-edge', picked: 'border-ink' } as const;
const FACE = 'flex w-full cursor-pointer flex-col gap-xs text-left font-regular text-ui-sm text-ink focus-visible:outline focus-visible:outline-primary';
const WASH = 'hover:bg-ink/hover';

export function Card({ label, onPress, picked = false, children, foot }: CardProps) {
  const edge = picked ? EDGE.picked : EDGE.rest;
  const current = picked ? 'true' : undefined;
  if (foot === undefined || foot === null) {
    return (
      <button type="button" aria-label={label} aria-current={current} onClick={onPress} className={`${FACE} ${WASH} rounded-card border border-thick bg-card p-sm ${edge}`}>
        {children}
      </button>
    );
  }
  return (
    <div className={`flex w-full flex-col rounded-card border border-thick bg-card ${WASH} ${edge}`}>
      <button type="button" aria-label={label} aria-current={current} onClick={onPress} className={`${FACE} rounded-card border-0 bg-transparent p-sm`}>
        {children}
      </button>
      <div data-foot="" className="flex flex-col gap-xs px-sm pb-sm text-ui-sm text-ink">{foot}</div>
    </div>
  );
}
