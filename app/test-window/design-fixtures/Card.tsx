/**
 * Card — a card.
 * @tier T2 — a Keel part
 * @use a card
 * @avoid nothing — use Box
 * @states plain
 * @madeof Box
 */
import { Box } from './Box.tsx';

export function Card({ children }: { children?: unknown }) {
  return (
    <div>
      <Box>{children}</Box>
    </div>
  );
}
