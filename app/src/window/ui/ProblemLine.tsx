/**
 * ProblemLine — one problem in words, in the problem colour: a heavy lead and a lighter detail; it draws nothing when there is no problem.
 * @tier T2 — owns the problem colour and the rule that a problem is always words
 * @use under an item or in an area when something failed: a gate, a conflict, a read, a run
 * @avoid a state word of an item — use StatusPill · a short label — use Pill
 * @states gate failed · conflict · read error · run failed · lead only · long value wraps
 * @madeof —
 */
export function ProblemLine({ text, detail }: { text?: string | null; detail?: string | null }) {
  if (text === undefined || text === null || text.trim() === '') return null;
  const more = detail === undefined || detail === null || detail.trim() === '' ? null : detail;
  return (
    <p className="m-0 break-words leading-body text-ui-sm text-problem">
      <span className="font-medium underline">{text}</span>
      {more === null ? null : <span className="font-regular">{` ${more}`}</span>}
    </p>
  );
}
