// @ts-check
// The waiver list: today's known reds, each with its reason, printed on every run. A waiver no
// red needs is stale and fails; a red no waiver names is open and fails; a waiver whose shape,
// reason or check is bad fails. Pure: parsed JSON in, objects out.

/** The checks a waiver may name; only today's code's part checks are waivable. */
export const WAIVABLE = [
  'no-contract',
  'bad-contract',
  'no-index',
  'index-mismatch',
  'madeof-unknown',
  'madeof-tier',
  'unresolved',
  't1-imports',
  'state-colour',
  'hand-drawn',
];

/**
 * @typedef {{check: string, subject: string, reason: string}} Waiver
 * @typedef {{check: string, subject?: string, text: string}} Red
 */

/**
 * @param {unknown} json
 * @returns {{waivers: Waiver[], bad: {n: number, why: string}[]}}
 */
export function readWaivers(json) {
  if (!Array.isArray(json)) return { waivers: [], bad: [{ n: 1, why: 'not {check, subject, reason}' }] };
  /** @type {Waiver[]} */
  const waivers = [];
  /** @type {{n: number, why: string}[]} */
  const bad = [];
  /** @type {Map<string, number>} */
  const seen = new Map();
  json.forEach((item, index) => {
    const n = index + 1;
    if (item === null || typeof item !== 'object' || Array.isArray(item)) {
      bad.push({ n, why: 'not {check, subject, reason}' });
      return;
    }
    const { check, subject, reason } = /** @type {{check?: unknown, subject?: unknown, reason?: unknown}} */ (item);
    if (typeof check !== 'string' || typeof subject !== 'string' || typeof reason !== 'string') {
      bad.push({ n, why: 'not {check, subject, reason}' });
      return;
    }
    if (reason.trim() === '') {
      bad.push({ n, why: 'reason is empty' });
      return;
    }
    if (!WAIVABLE.includes(check)) {
      bad.push({ n, why: `check ${check} is not waivable` });
      return;
    }
    const key = `${check}\u0000${subject}`;
    const first = seen.get(key);
    if (first !== undefined) {
      bad.push({ n, why: `duplicate of waiver ${first}` });
      return;
    }
    seen.set(key, n);
    waivers.push({ check, subject, reason });
  });
  return { waivers, bad };
}

/**
 * Pair reds with waivers: a waived red keeps its reason, a red with no waiver is open, a waiver
 * with no red is stale.
 * @param {Red[]} reds
 * @param {Waiver[]} waivers
 * @returns {{waived: {red: Red, reason: string}[], open: Red[], stale: Waiver[]}}
 */
export function applyWaivers(reds, waivers) {
  /** @type {Map<string, Waiver[]>} */
  const byKey = new Map();
  for (const waiver of waivers) {
    const key = `${waiver.check}\u0000${waiver.subject}`;
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key)?.push(waiver);
  }
  /** @type {{red: Red, reason: string}[]} */
  const waived = [];
  /** @type {Red[]} */
  const open = [];
  for (const red of reds) {
    const key = `${red.check}\u0000${red.subject ?? ''}`;
    const list = byKey.get(key);
    const waiver = list?.shift();
    if (waiver) waived.push({ red, reason: waiver.reason });
    else open.push(red);
  }
  /** @type {Waiver[]} */
  const stale = [...byKey.values()].flat();
  return { waived, open, stale };
}
