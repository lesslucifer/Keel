// One mounted specimen per contracted part, and the made-of spy that proves a part renders its
// members. Each part's specimen is the first box of the parts page (fake/specimens.tsx), so the
// page and the tests draw the same thing.
import type { Entry } from '../../design/contract.js';
import { SPECIMENS as PAGE } from '../../src/window/fake/specimens.tsx';

/** Each contracted part's specimen, by name: its first state on the parts page. */
export const SPECIMENS: Record<string, () => unknown> = Object.fromEntries(
  Object.entries(PAGE).flatMap(([name, specimens]) => (specimens[0] ? [[name, specimens[0].draw]] : [])),
);

/** The @madeof members whose spy was never called while a part rendered. */
export function madeofMissing(entry: Entry, spies: Record<string, { mock: { calls: unknown[] } }>): string[] {
  return entry.madeof.filter((name) => (spies[name]?.mock.calls.length ?? 0) === 0);
}
