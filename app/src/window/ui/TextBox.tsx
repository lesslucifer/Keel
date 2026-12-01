// A box the owner types into (E-APPSIGN.W3: a commit message, a waiver's reason, the code keel showed):
// it starts empty, takes one line, and is labelled; the app never fills it from a worker's text.
import { useId } from 'react';

/** `maxLength`: 500 for a message or a reason (the typed slot); an answer takes 1,000 (the answer rule). */
/** `onEnter` (E-APPTALK.W2, the message box): Return sends, as the box's button does. */
export function TextBox({ label, value, onChange, disabled, maxLength = 500, onEnter }: { label: string; value: string; onChange: (v: string) => void; disabled: boolean; maxLength?: number; onEnter?: () => void }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-half">
      <label htmlFor={id} className="text-ui-sm text-ink-secondary">
        {label}
      </label>
      <input
        id={id}
        type="text"
        value={value}
        disabled={disabled}
        maxLength={maxLength}
        autoComplete="off"
        spellCheck={false}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onEnter === undefined ? undefined : (e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            e.preventDefault();
            onEnter();
          }
        }}
        className="h-control w-full rounded-pill border border-outline bg-card px-md font-ui text-ui text-ink focus-visible:outline focus-visible:outline-primary disabled:opacity-disabled"
      />
    </div>
  );
}
