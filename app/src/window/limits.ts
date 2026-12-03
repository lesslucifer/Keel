// History's Show more steps through the contract's HISTORY_LIMITS (shared/contract.ts holds the plain list and the
// HistoryLimit type); the stepping itself is the window's behaviour, so it lives here, not in the contract.

import { HISTORY_LIMITS, type HistoryLimit } from '../shared/contract.ts';

/** The limit after `l` in HISTORY_LIMITS, or `l` at the last (History's Show more steps through them and stops). */
export function nextLimit(l: HistoryLimit): HistoryLimit {
  return HISTORY_LIMITS[Math.min(HISTORY_LIMITS.indexOf(l) + 1, HISTORY_LIMITS.length - 1)] as HistoryLimit;
}
