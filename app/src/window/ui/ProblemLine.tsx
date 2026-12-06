/**
 * ProblemLine — one problem in words, in the problem colour; it draws nothing when there is no problem.
 * @tier T2 — owns the problem colour and the rule that a problem is always words
 * @use under an item or in an area when something failed: a gate, a conflict, a read, a run
 * @avoid a state word of an item — use StatusPill · a short label — use Pill
 * @states gate failed · conflict · read error · run failed · long value wraps
 * @madeof —
 */
export function ProblemLine({ text }: { text?: string | null }) {
  if (text === undefined || text === null || text.trim() === '') return null;
  return <p className="m-0 break-words font-medium text-ui-sm text-problem">{text}</p>;
}
