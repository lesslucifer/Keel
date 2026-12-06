/**
 * Link — a word in a line of text that the owner presses to open something; it opens nothing itself.
 * @tier T1 — a label and a call; it knows nothing of Keel
 * @use a link inside a line of text: a doc, a url, a path
 * @avoid an act with a box of its own — use Button
 * @states rest · hover · focused · long value wraps
 * @madeof —
 */
export function Link({ label, onOpen }: { label: string; onOpen: () => void }) {
  // A native button, never an anchor: an href would leave the window by itself, and the app opens links.
  return (
    <button
      type="button"
      onClick={onOpen}
      className="inline max-w-full break-words cursor-pointer rounded-mark border-0 bg-transparent p-0 text-left font-regular leading-body text-ui-sm text-ink underline hover:bg-ink/hover focus-visible:outline focus-visible:outline-primary"
    >
      {label}
    </button>
  );
}
