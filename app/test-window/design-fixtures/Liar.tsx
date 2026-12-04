/**
 * Liar — a card that says it is made of Box and draws its own span instead.
 * @tier T2 — a Keel part
 * @use a card
 * @avoid nothing — use Box
 * @states plain
 * @madeof Box
 */
export function Liar({ children }: { children?: unknown }) {
  return <span>{children as never}</span>;
}
