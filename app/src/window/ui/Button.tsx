/**
 * Button — one pressed control: a label and one act, the same box in every state.
 * @tier T1 — a label and an act; it knows nothing of Keel
 * @use any act the owner presses: a sign-off, a pin, a fold bar, a choice
 * @avoid a word inside a line of text that opens something — use Link · a label that is only read — use Pill
 * @states rest · hover · pressed · off · focused · solid · small
 * @madeof —
 */
export interface ButtonProps {
  label: string;
  onPress: () => void;
  /** An act that cannot run now: dimmed, still read, out of the Tab order. */
  off?: boolean;
  /** A pin or a held choice: the wash stays on, and aria-pressed says it. */
  pressed?: boolean;
  /** A fold bar: aria-expanded says whether its region is open. */
  expanded?: boolean;
  /** The one dark pill of a group. */
  solid?: boolean;
  small?: boolean;
}

/** Whole class strings: the box is the same in every state, only the fill and the size change. */
const FILL = {
  plain: 'border-outline text-ink hover:bg-ink/hover',
  held: 'border-outline bg-ink/hover text-ink',
  solid: 'border-primary bg-primary text-on-primary',
} as const;
const SIZE = { normal: 'min-h-control px-md py-half text-ui', small: 'min-h-badge px-sm py-0 text-legal' } as const;

export function Button({ label, onPress, off = false, pressed, expanded, solid = false, small = false }: ButtonProps) {
  const fill = solid ? FILL.solid : pressed === true ? FILL.held : FILL.plain;
  return (
    <button
      type="button"
      disabled={off}
      aria-pressed={pressed}
      aria-expanded={expanded}
      onClick={onPress}
      className={`inline-flex max-w-full shrink-0 cursor-pointer items-center rounded-pill border font-ui text-left focus-visible:outline focus-visible:outline-primary disabled:opacity-disabled ${SIZE[small ? 'small' : 'normal']} ${fill}`}
    >
      {label}
    </button>
  );
}
