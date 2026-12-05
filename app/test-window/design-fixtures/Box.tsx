/**
 * Box — a box.
 * @tier T1 — knows nothing of Keel
 * @use a box
 * @avoid nothing — use Box
 * @states plain
 * @madeof —
 */
export function Box({ children }: { children?: unknown }) {
  return <span>{children as never}</span>;
}
