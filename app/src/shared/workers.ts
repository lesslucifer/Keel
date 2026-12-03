// The router's workers as the app shows them (E-APPWORK.W2; docs/local-app.html 'Workers'; DEC-95). The router's
// watchdog writes worker/<name> (its state, waiting, session, branch, tip, dirty, active and, from E-APPWORK.W1,
// context and task) and worker/<name>/report (its last report) every 5 minutes; nothing else writes them. Here they
// become rows: the state word by the watchdog's own rule, on the state alone (scripts/router-worker.sh state_jq: busy
// and quiet 15 minutes or more is stuck; a state but busy, idle or waiting is stuck), the work unit or epic from the branch, and the facts
// as of the router's last line. And an item is tied to its workers by what it already names. Pure: no import but
// the contract's types and names.ts, so the main part and the window read the store the same way. Every text here is
// drawn as React text through visible(): never markup, a link, a button's action or a typed line.

import type { GitWorktree, Item, LiveItem, LiveTone, RouterView } from './contract.ts';
import { EPIC_SOURCE, epicOfBranch, routerKey, WU_ID, WU_SOURCE, wuOfBranch } from './names.ts';

/** The watchdog's stuck rule: a busy worker whose transcript has not changed for this many minutes. */
export const QUIET_LIMIT_MIN = 15;
/** The most worker lines one item shows (the owner's default of 2026-12-02); the rest are on Workers. */
export const LINE_CAP = 3;
/** The longest task, waiting and report text a row keeps (W1 trims to these; a longer one is cut, never refused). */
export const TASK_CAP = 120;
export const REPORT_CAP = 300;
const WAITING_CAP = 200;
const STATE_CAP = 60;

/** A session id as the watchdog stores it (worker/<name>.session, claude agents' full UUID): the store check. */
export const SESSION = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/;
/** The id claude attach takes: the session's first 8 hex, the job's short id (E-APPRUN.W1). */
const SHORT = /^[0-9a-f]{8}/;

/**
 * E-APPRUN.W1: the short id claude attach takes for a stored session - its first 8 characters when the session passes
 * the store check and they are 8 hex [0-9a-f], lower case as stored; else null (claude attach answers "No job
 * matching" to the full UUID). The one rule for all three Attach paths: the Workers row, an item's worker line and a
 * router item's attach action (live/act.ts attachWorker).
 */
export function shortSession(session: unknown): string | null {
  if (typeof session !== 'string' || !SESSION.test(session)) return null;
  const m = SHORT.exec(session);
  return m === null ? null : m[0];
}
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
const HEX = /^[0-9a-f]{4,40}$/;
/** E-APPHIST's optional work field on an item: an epic or a work unit id. */
const WORK = new RegExp(`^(?:${WU_SOURCE}|${EPIC_SOURCE})$`);
const WU_IN_TEXT = new RegExp(`(?:^|[^A-Za-z0-9])(${WU_SOURCE})(?![A-Za-z0-9])`);

export type WorkerState = 'busy' | 'idle' | 'waits' | 'stuck';

export interface WorkerReport {
  /** When it was sent (ISO 8601). */
  at: string;
  /** Whom it was sent to, or null. */
  to: string | null;
  text: string;
}

/** One live worker, as a row of the Workers screen and a line on an item. */
export interface WorkerRow {
  name: string;
  state: WorkerState;
  /** Its state in words: Busy, Idle, Waits on you, Stuck? quiet 18m, Stuck: <state>. */
  word: string;
  tone: LiveTone;
  /** Minutes since its last activity at `now`, or null when unknown. */
  quiet: number | null;
  /** Its last activity (ISO 8601), or null. */
  active: string | null;
  /** What it waits on, or null. */
  waiting: string | null;
  /** The router names a session with a short id claude attach takes (shortSession): Attach is offered. */
  attachable: boolean;
  /** The work unit (E-X.W2) or epic (E-X) its branch carries, or null. */
  unit: string | null;
  branch: string | null;
  tip: string | null;
  /** Its uncommitted files, or null when unknown. */
  dirty: number | null;
  /** E-APPWORK.W1: the brief's title, or null. */
  task: string | null;
  /** E-APPWORK.W1: its context in tokens, or null. */
  context: number | null;
  /** E-APPWORK.W1: its last report, or null. */
  report: WorkerReport | null;
}

/** The router's own line (its heartbeat, the key router): name, state and how many workers. */
export interface RouterBeat {
  name: string | null;
  state: string | null;
  workers: number | null;
}

/** What the Workers screen draws. */
export interface WorkersView {
  /** A router run is read (its update log exists). */
  run: boolean;
  rows: WorkerRow[];
  beat: RouterBeat | null;
  /** The router wrote a line within 15 minutes. */
  heard: boolean;
  /** The newest line's time, or null. */
  lastAt: string | null;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** A one-line text: a string with no control character, trimmed, cut to `cap` code points; else null. */
function line(v: unknown, cap: number): string | null {
  if (typeof v !== 'string' || CONTROL.test(v)) return null;
  const t = v.trim();
  if (t === '') return null;
  // Code points, counted on a bounded head only (review round 1's nit, workers.ts:96): cap code points are at most 2*cap units.
  if (t.length <= cap) return t;
  const head = Array.from(t.slice(0, cap * 2));
  if (t.length <= cap * 2 && head.length <= cap) return t;
  return `${head.slice(0, cap - 1).join('')}…`;
}

const iso = (v: unknown): string | null => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : null);
const count = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null);
const branchOf = (v: unknown): string | null => (typeof v === 'string' && v !== '' && v.length <= 200 && !CONTROL.test(v) ? v : null);

/** The work unit or epic a branch's name carries (wu/E-X/w2-y and its tasks: E-X.W2; epic/E-X: E-X), or null. */
export function unitOf(branch: string | null): string | null {
  if (branch === null) return null;
  return wuOfBranch(branch) ?? epicOfBranch(branch);
}

/** A worker/<name>/report value read, or null when it is not one. */
export function reportOf(v: unknown): WorkerReport | null {
  if (!isObject(v)) return null;
  const at = iso(v.at);
  // A report's text may hold line breaks (a summary rarely does): each is one space here, a row's one line.
  const raw = typeof v.text === 'string' ? v.text.replace(/[\r\n\t]+/g, ' ') : null;
  const text = line(raw, REPORT_CAP);
  if (at === null || text === null) return null;
  return { at, to: line(v.to, 64), text };
}

/**
 * The state, its word and tone, by the watchdog's rule (scripts/router-worker.sh state_jq, docs/app-contract.html
 * 'Workers and Attach'), on the state alone: waiting waits on you; busy is stuck from QUIET_LIMIT_MIN quiet minutes;
 * idle; any other state, or none, is stuck. The waiting text is shown as written, never read as a state (epic review
 * round 1). test/integration/workers-drift.test.ts runs the script's own rule against this one.
 */
function stateOf(state: string | null, quiet: number | null): { state: WorkerState; word: string; tone: LiveTone } {
  if (state === 'waiting') return { state: 'waits', word: 'Waits on you', tone: 'warn' };
  if (state === 'busy') return quiet !== null && quiet >= QUIET_LIMIT_MIN ? { state: 'stuck', word: `Stuck? quiet ${quiet}m`, tone: 'bad' } : { state: 'busy', word: 'Busy', tone: 'info' };
  if (state === 'idle') return { state: 'idle', word: 'Idle', tone: 'neutral' };
  return { state: 'stuck', word: `Stuck: ${state ?? 'unknown'}`, tone: 'bad' };
}

/** Each worker/<name> value that is an object, as a row, by name; its report from worker/<name>/report. */
export function workerRows(values: Record<string, unknown>, now: Date): WorkerRow[] {
  const reports = new Map<string, unknown>();
  const found: Array<[string, Record<string, unknown>]> = [];
  for (const [k, v] of Object.entries(values)) {
    const key = routerKey(k);
    if (key?.kind === 'report') reports.set(key.name, v);
    else if (key?.kind === 'worker' && isObject(v)) found.push([key.name, v]);
  }
  found.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return found.map(([name, v]): WorkerRow => {
    const active = iso(v.active);
    const ms = active === null ? NaN : now.getTime() - Date.parse(active);
    const quiet = Number.isNaN(ms) ? null : Math.max(0, Math.floor(ms / 60000));
    const waiting = line(v.waiting, WAITING_CAP);
    const branch = branchOf(v.branch);
    const tip = typeof v.tip === 'string' && HEX.test(v.tip) ? v.tip.slice(0, 7) : null;
    const s = stateOf(line(v.state, STATE_CAP), quiet);
    return {
      name,
      ...s,
      quiet,
      active,
      waiting,
      attachable: shortSession(v.session) !== null,
      unit: unitOf(branch),
      branch,
      tip,
      dirty: count(v.dirty),
      task: line(v.task, TASK_CAP),
      context: count(v.context),
      report: reportOf(reports.get(name)),
    };
  });
}

/** The router's heartbeat (the key router), or null when it wrote none. */
export function routerBeat(values: Record<string, unknown>): RouterBeat | null {
  const v = values.router;
  if (!isObject(v)) return null;
  return { name: line(v.name, 64), state: line(v.state, 20), workers: count(v.workers) };
}

/** The Workers screen's view of the router: its rows whether heard or not (the screen says how old they are). */
export function workersView(router: RouterView, now: Date): WorkersView {
  return { run: router.run !== null, rows: router.run === null ? [] : workerRows(router.values, now), beat: router.run === null ? null : routerBeat(router.values), heard: router.heard, lastAt: router.lastAt };
}

/**
 * A context size in words: 184k tokens, 1.2M tokens, 900 tokens. The unit is chosen after rounding (review round 1,
 * workers.ts:180): a size that rounds to 1000k (999,500 and up) reads as 1M, never "1000k tokens".
 */
export function contextText(n: number): string {
  if (n < 1000) return `${n} tokens`;
  const k = Math.round(n / 1000);
  if (k < 1000) return `${k}k tokens`;
  return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M tokens`;
}

/** How long a worker has been quiet, in words: 'active now', 'quiet 7m', 'quiet 2h 5m'; '' when unknown. */
export function quietText(quiet: number | null): string {
  if (quiet === null) return '';
  if (quiet < 1) return 'active now';
  return quiet < 60 ? `quiet ${quiet}m` : `quiet ${Math.floor(quiet / 60)}h ${quiet % 60}m`;
}

/** The rows on `unit` (a work unit id: its branches and tasks; an epic id: its epic branch). */
function onUnit(rows: readonly WorkerRow[], unit: string): WorkerRow[] {
  return WU_ID.test(unit) ? rows.filter((r) => r.branch !== null && wuOfBranch(r.branch) === unit) : rows.filter((r) => r.branch !== null && epicOfBranch(r.branch) === unit);
}

/**
 * The workers a router item is tied to, in order, each once: E-APPHIST's work field when the item carries one; an
 * attach action's worker; the branches its sign-off, merge and rule-commit actions and its diff links name; the
 * folders its terminal and command actions name, by git worktree list's branch; a work unit id in a badge. None
 * when it names none of these. All of them: the window draws LINE_CAP and says how many more.
 */
export function tiedTo(item: LiveItem, rows: readonly WorkerRow[], worktrees: readonly GitWorktree[]): WorkerRow[] {
  const out: WorkerRow[] = [];
  const add = (rs: readonly WorkerRow[]) => {
    for (const r of rs) if (!out.includes(r)) out.push(r);
  };
  const onBranch = (b: string) => rows.filter((r) => r.branch === b);
  const work = (item as LiveItem & { work?: unknown }).work;
  if (typeof work === 'string' && WORK.test(work)) add(onUnit(rows, work));
  for (const a of item.actions) if (a.level === 'predefined' && a.kind === 'attach') add(rows.filter((r) => r.name === a.worker));
  for (const a of item.actions) if (a.level === 'predefined' && (a.kind === 'sign-off' || a.kind === 'merge' || a.kind === 'rule-commit')) add(onBranch(a.branch));
  for (const l of item.links) if (l.kind === 'diff') add(onBranch(l.branch));
  for (const a of item.actions) {
    const folder = a.level === 'predefined' ? (a.kind === 'terminal' ? a.folder : null) : a.folder;
    if (folder === null) continue;
    const b = worktrees.find((w) => w.path === folder)?.branch ?? null;
    if (b !== null) add(onBranch(b));
  }
  for (const b of item.badges) {
    const m = WU_IN_TEXT.exec(b.text);
    if (m !== null) add(onUnit(rows, m[1] as string));
  }
  return out;
}

/**
 * The workers on a git item's branch (a result, a review failed, a task, work in motion): items.ts's workerOn, every
 * worker on it. None for a worker waiting (its own item says who, with Attach) or an item with no branch.
 */
export function gitTied(item: Item, rows: readonly WorkerRow[]): WorkerRow[] {
  if (item.kind === 'worker' || item.branch === null) return [];
  return rows.filter((r) => r.branch === item.branch);
}
