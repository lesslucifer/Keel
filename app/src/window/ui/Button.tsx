/**
 * Button — one pressed control: a label and one act, with an optional icon, the same box in every state.
 * @tier T1 — a label, an act and an icon; it knows nothing of Keel
 * @use any act the owner presses: a sign-off, a pin, a fold bar, a choice, a close
 * @avoid a word inside a line of text that opens something — use Link · a label that is only read — use Pill
 * @states rest · hover · active · pressed · off · busy · focused · solid · small · icon and text · icon only
 * @madeof —
 */
import type { ReactNode } from 'react';

export interface ButtonProps {
  /** The act's word: drawn, or (icon only) the accessible name. */
  label: string;
  onPress: () => void;
  /** An act that cannot run now: dimmed, still read, out of the Tab order. */
  off?: boolean;
  /** An act that is running: dimmed, aria-busy, ignores a press, and stays in the Tab order. */
  busy?: boolean;
  /** A pin or a held choice: the wash stays on, and aria-pressed says it. */
  pressed?: boolean;
  /** A fold bar: aria-expanded says whether its region is open. */
  expanded?: boolean;
  /** The one dark pill of a group. */
  solid?: boolean;
  small?: boolean;
  /** A picture the caller draws, before the label; hidden from a screen reader. */
  icon?: ReactNode;
  /** The picture alone: the label stays as the accessible name. Without an icon the label is drawn. */
  iconOnly?: boolean;
  /** A long label wraps inside the button instead of widening it (a terminal tab's name). */
  wrap?: boolean;
}

/** Whole class strings: the box is the same in every state, only the fill and the size change. */
const FILL = {
  plain: 'border-outline text-ink hover:bg-ink/hover active:bg-ink/hover',
  held: 'border-outline bg-ink/hover text-ink',
  solid: 'border-primary bg-primary text-on-primary',
} as const;
const SIZE = {
  normal: 'min-h-bar min-w-button px-lg py-half text-ui',
  small: 'min-h-control min-w-button-small px-md py-half text-legal',
  round: 'h-bar w-bar px-0 py-0 text-ui',
  smallRound: 'h-control w-control px-0 py-0 text-legal',
} as const;

export function Button({ label, onPress, off = false, busy = false, pressed, expanded, solid = false, small = false, icon, iconOnly = false, wrap = false }: ButtonProps) {
  const fill = solid ? FILL.solid : pressed === true ? FILL.held : FILL.plain;
  // Icon only needs an icon: with none the label is drawn, so the button is never empty.
  const pictureOnly = iconOnly && icon !== undefined && icon !== null;
  const size = pictureOnly ? (small ? SIZE.smallRound : SIZE.round) : small ? SIZE.small : SIZE.normal;
  return (
    <button
      type="button"
      disabled={off}
      aria-pressed={pressed}
      aria-expanded={expanded}
      aria-busy={busy || undefined}
      onClick={busy ? undefined : onPress}
      className={`inline-flex max-w-full ${wrap ? 'min-w-0 break-words whitespace-normal' : 'shrink-0'} cursor-pointer items-center justify-center gap-half rounded-pill border font-ui text-left focus-visible:outline focus-visible:outline-primary disabled:opacity-disabled ${busy ? 'opacity-disabled' : ''} ${size} ${fill}`}
    >
      {icon !== undefined && icon !== null ? (
        <span aria-hidden="true" className="inline-flex shrink-0 items-center">
          {icon}
        </span>
      ) : null}
      {pictureOnly ? <span className="sr-only">{label}</span> : label}
    </button>
  );
}
