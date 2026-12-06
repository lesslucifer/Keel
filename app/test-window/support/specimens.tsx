// One mounted specimen per contracted part, and the made-of spy that proves a part renders its
// members. Empty after the E-APPBUILD.W1 reset: no part exists until W2 builds them, and each part
// adds its specimen here with its contract.
import type { Entry } from '../../design/contract.js';

/** Each contracted part's specimen, by name. */
export const SPECIMENS: Record<string, () => unknown> = {};

/** The @madeof members whose spy was never called while a part rendered. */
export function madeofMissing(entry: Entry, spies: Record<string, { mock: { calls: unknown[] } }>): string[] {
  return entry.madeof.filter((name) => (spies[name]?.mock.calls.length ?? 0) === 0);
}
