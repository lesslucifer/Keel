/**
 * Pill — a small label: one short text and one tone, always in words.
 * @tier T1 — a text and a tone; it knows nothing of Keel
 * @use a short label in a card, a row or a popup: a badge, a count, a state word
 * @avoid something the owner presses — use Button
 * @states outline · set · found · missing · warn · bold · long value wraps
 * @madeof —
 */
export type PillTone = 'outline' | 'set' | 'found' | 'missing' | 'warn';

/** Whole class strings, chosen by a lookup: every tone has the same edge, so the tones differ by fill only. */
const TONE: Record<PillTone, string> = {
  outline: 'border-ink-secondary text-ink-secondary',
  set: 'border-set bg-set text-on-set',
  found: 'border-found bg-found text-on-found',
  missing: 'border-missing bg-missing text-on-missing',
  warn: 'border-warn bg-warn text-on-warn',
};

export function Pill({ text, tone = 'outline', bold = false }: { text: string; tone?: PillTone; bold?: boolean }) {
  return (
    <span className={`inline-flex min-h-badge max-w-full items-center break-words rounded-pill border px-md py-snug ${bold ? 'font-medium' : 'font-regular'} text-legal ${TONE[tone]}`}>{text}</span>
  );
}
