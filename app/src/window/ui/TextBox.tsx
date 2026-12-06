/**
 * TextBox — a one-line box the owner types into; Return sends, not while composing.
 * @tier T1 — a value and a send; it knows nothing of Keel
 * @use words the owner types: an answer, a message to the router, a search
 * @avoid a choice among a few fixed answers — use Button · a line the owner only reads — use Pill
 * @states empty · filled · focused · off
 * @madeof —
 */
export interface TextBoxProps {
  /** What the box shows; the caller holds it and clears it when a send worked. */
  value: string;
  onChange: (value: string) => void;
  /** The send key. */
  onEnter?: () => void;
  /** The hint while the value is empty; never the box's name. */
  placeholder?: string;
  /** No typing and no focus; the value still reads. */
  off?: boolean;
  /** The accessible name: every box has one, none is drawn above it. */
  label: string;
}

/** A key press as the box reads it (a KeyboardEvent has all three). */
export interface KeyPress {
  readonly key: string;
  readonly shiftKey: boolean;
  readonly isComposing: boolean;
}

/** Return sends; Shift-Return and any key while an input method is composing do not. */
export function shouldSend(press: KeyPress): boolean {
  return press.key === 'Enter' && !press.shiftKey && !press.isComposing;
}

export function TextBox({ value, onChange, onEnter, placeholder, off = false, label }: TextBoxProps) {
  return (
    <input
      type="text"
      value={value}
      placeholder={placeholder}
      disabled={off}
      aria-label={label}
      autoComplete="off"
      spellCheck={false}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={(event) => {
        if (onEnter !== undefined && shouldSend({ key: event.key, shiftKey: event.shiftKey, isComposing: event.nativeEvent.isComposing })) {
          event.preventDefault();
          onEnter();
        }
      }}
      className="h-control w-full rounded-pill border border-outline bg-card px-md font-light text-ui text-ink placeholder:text-ink-secondary focus-visible:outline focus-visible:outline-primary disabled:opacity-disabled"
    />
  );
}
