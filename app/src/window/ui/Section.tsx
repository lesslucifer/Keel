/**
 * Section — a labelled area inside a card or a popup: an optional label, then its content.
 * @tier T1 — a label and content; it knows nothing of Keel
 * @use a group in a card or a popup: identity, checks, a name, a list
 * @avoid a region the owner folds away — use Fold
 * @states with label · without label
 * @madeof —
 */
import { useId, type ReactNode } from 'react';

export function Section({ label, children }: { label?: string; children?: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={label ? id : undefined} className="flex flex-col gap-half">
      {label ? (
        <span id={id} className="break-words text-legal text-ink-secondary">
          {label}
        </span>
      ) : null}
      {children}
    </section>
  );
}
