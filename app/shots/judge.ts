// The shots checks' judgement, pure and package-free (the node test reaches it): the class names a CSS
// selector names (Tailwind escapes `:`, `/` and `.` with backslashes), the key a red is grouped by, the
// waiver file's reader, judge() on the rule book's four waiver rules, and the summary line.

export const CHECKS = Object.freeze(['unstyled', 'bare', 'console', 'empty'] as const);
export type Check = (typeof CHECKS)[number];

export interface Red {
  readonly check: Check;
  readonly subject: string;
}

export interface Waiver {
  readonly check: Check;
  readonly subject: string;
  readonly reason: string;
}

export interface WaivedGroup {
  readonly check: Check;
  readonly subject: string;
  readonly reason: string;
  readonly cells: number;
}

export interface Judged {
  readonly failing: readonly Red[];
  readonly waived: readonly WaivedGroup[];
  readonly stale: readonly Waiver[];
}

/** A class name's plain characters; `:`, `/` and `.` inside one are always escaped by Tailwind, so an unescaped one ends the name. */
const PLAIN = /[A-Za-z0-9_-]/;

/** Every class a selector names, unescaped (`.hover\:bg-ink\/hover:hover` names `hover:bg-ink/hover`). */
export function classesOf(selectorText: string): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < selectorText.length) {
    if (selectorText[i] !== '.') {
      i++;
      continue;
    }
    i++;
    let name = '';
    while (i < selectorText.length) {
      const c = selectorText[i] as string;
      if (c === '\\' && i + 1 < selectorText.length) {
        name += selectorText[i + 1];
        i += 2;
        continue;
      }
      if (!PLAIN.test(c)) break;
      name += c;
      i++;
    }
    if (name !== '') out.push(name);
  }
  return out;
}

/** The key a red is grouped by: its check and its subject, exactly as the waiver names them. */
export function keyOf(red: Red): string {
  return `${red.check}\u0000${red.subject}`;
}

/** The waiver file's text as waivers; a malformed entry or an empty reason refuses the file. */
export function readWaivers(text: string): Waiver[] {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new Error(`shots/waivers.json is not JSON: ${(e as Error).message}`);
  }
  if (!Array.isArray(raw)) throw new Error('shots/waivers.json must be a list of {check, subject, reason}');
  const seen = new Set<string>();
  return raw.map((v, i) => {
    if (typeof v !== 'object' || v === null) throw new Error(`waiver ${i} is not an object`);
    const { check, subject, reason } = v as Record<string, unknown>;
    if (typeof check !== 'string' || !(CHECKS as readonly string[]).includes(check)) throw new Error(`waiver ${i}: check must be one of ${CHECKS.join(', ')}`);
    if (typeof subject !== 'string' || subject.trim() === '') throw new Error(`waiver ${i}: subject is required`);
    if (typeof reason !== 'string' || reason.trim() === '') throw new Error(`waiver ${i}: a reason is required`);
    const waiver = { check: check as Check, subject, reason };
    const key = keyOf(waiver);
    if (seen.has(key)) throw new Error(`waiver ${i}: duplicate ${waiver.check} ${waiver.subject}`);
    seen.add(key);
    return waiver;
  });
}

/** The four rules: a red no waiver names fails, a waived red is quiet with its reason, a waiver no red needs is stale. */
export function judge(reds: readonly Red[], waivers: readonly Waiver[]): Judged {
  const groups = new Map<string, { red: Red; cells: number }>();
  for (const red of reds) {
    const key = keyOf(red);
    const seen = groups.get(key);
    if (seen === undefined) groups.set(key, { red, cells: 1 });
    else seen.cells++;
  }
  const byKey = new Map(waivers.map((w) => [keyOf(w), w]));
  const failing: Red[] = [];
  const waived: WaivedGroup[] = [];
  for (const [key, { red, cells }] of groups) {
    const waiver = byKey.get(key);
    if (waiver === undefined) failing.push(red);
    else waived.push({ check: red.check, subject: red.subject, reason: waiver.reason, cells });
  }
  const stale = waivers.filter((w) => !groups.has(keyOf(w)));
  return { failing, waived, stale };
}

/** The run's last line. */
export function summaryLine(r: { pictures: number; skipped: number; reds: number; waived: number; stale: number; indexPath: string }): string {
  return `shots: ${r.pictures} pictures, ${r.skipped} skipped, ${r.reds} reds, ${r.waived} waived, ${r.stale} stale - ${r.indexPath}`;
}
