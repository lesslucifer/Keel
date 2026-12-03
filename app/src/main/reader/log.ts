// The router's store, read (local-app.html 'Two sources'; the writer is scripts/router-app.sh, E-APPHIST.W1).
// One file in the project's main checkout, .router/app/store.db (SQLite, rollback journal): changes, one numbered
// row per change holding the contract's line, and router_state, every router value as it stands with the number
// of the last change folded in, and items, the items on Items. The app only reads it, read-only, opened for each
// read and closed after, and never follows a link there (the writer refuses links too).
//
// Applying a change row: a new run drops every router value and reads the state; the next number is applied; a
// number seen is skipped; a missing number reads the state once; a line with an unknown op moves the number and
// changes nothing; an item op or the sync mark reads the state and the items; anything that is not a line is
// skipped. One read is one transaction, so the rows, the state, the items and the alert rows it holds are one
// snapshot: at most CHANGES_CAP change rows past the last seq are read at a time, and a full batch is followed by
// another read. Heard: the newest change's own time is under SILENCE_MS old on the app's clock (the watchdog
// writes a heartbeat each tick, every 5 minutes, so 15 minutes is three silent ticks).

import { lstat } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import type { LiveAlert, RouterView } from '../../shared/contract.ts';
import { codePoints } from '../text.ts';
import { LIVE_CAPS } from '../../shared/live.ts';
import { KEY, WU_ID, WU_SOURCE } from '../../shared/names.ts';

/** Three silent watchdog ticks. */
export const SILENCE_MS = 15 * 60 * 1000;

/** The alerts the writer keeps in its state, and so the reader. */
export const ALERTS_KEPT = 20;

/** The most change rows one read takes; a full batch is followed by another read. */
export const CHANGES_CAP = 2000;

/** The most item alerts the reader holds (the history rows past its last seq, newest kept) and the most one later read takes; a first read takes ALERTS_KEPT. */
export const ITEM_ALERTS_KEPT = 100;

/** The most rows of the items table one read takes, the newest: the store holds at most 100 on Items, so more is a hand-made store, which the screen caps (it is told the store's own count). */
export const ITEM_ROWS_CAP = 500;

/** The items on Items one read takes: the newest ITEM_ROWS_CAP (by the change that last wrote them), each with its parent's code. Bound: the cap. */
export const ITEMS_SQL = `SELECT i.id AS id, i.code AS code, i.type AS type, p.code AS parent, i.name AS name, i.description AS description, i.status AS status, i.needs_user AS needs_user,
        i.links AS links, i.actions AS actions, i.deps AS deps, i.updated_at AS updated_at, i.updated_seq AS updated_seq
   FROM items i LEFT JOIN items p ON p.id = i.parent_id WHERE i.removed_at IS NULL ORDER BY i.updated_seq DESC, i.id DESC LIMIT ?`;

/** The badges of the items ITEMS_SQL reads, and no other (review round 1, I3). Bound: the rows cap, then the rows cap times the badges an item holds. */
export const BADGES_SQL = `SELECT item_id, text, tone FROM item_badges
  WHERE item_id IN (SELECT id FROM items WHERE removed_at IS NULL ORDER BY updated_seq DESC, id DESC LIMIT ?) ORDER BY item_id, pos LIMIT ?`;

/** The alert history rows in a span of changes, newest first (index item_history_kind_seq: review round 1, I5). Bound: its last argument. */
export const ALERTS_SQL = `SELECT h.seq AS seq, h.at AS at, i.code AS code, h.text AS text FROM item_history h JOIN items i ON i.id = h.item_id
  WHERE h.kind = 'alert' AND h.seq > ? AND h.seq <= ? ORDER BY h.seq DESC LIMIT ?`;

// The work unit id and router-app.sh's keys (its key_ok): one grammar, shared/names.ts (epic review round 1, items.ts:172).
export { KEY, WU_ID, WU_SOURCE };
/** A run id as router-app.sh mints it: <router-name>.<YYYYMMDD-HHMMSS>.<pid>. */
const RUN = /^[a-z0-9][a-z0-9-]{0,31}\.[0-9]{8}-[0-9]{6}\.[0-9]{1,10}$/;
const LINK = /^keel:\/\/[A-Za-z0-9._/-]{1,200}$/;

/** An alert as the writer keeps it: its number, its time, and its value (wu and link only when given). */
export interface StoredAlert {
  n: number;
  at: string;
  headline: string;
  lines: string[];
  wu?: string;
  link?: string;
}

export type AlertValue = Omit<StoredAlert, 'n' | 'at'>;

interface Head {
  run: string;
  n: number;
  at: string;
}

/** One line of the log, as the reader takes it; 'skip' is a well-formed line it does not know (a newer writer's). */
export type Line =
  | (Head & { op: 'start' })
  | (Head & { op: 'set'; key: string; value: unknown })
  | (Head & { op: 'del'; key: string })
  | (Head & { op: 'alert'; value: AlertValue })
  | (Head & { op: 'live' })
  | (Head & { op: 'skip' });

/** What the reader holds: the run, the last number folded in and its time, the values, the alerts; the items on Items as {n, at, item} by code, the item as its row holds it, unchecked (shared/live.ts checks each), how many the store holds on Items (more than the items read only in a hand-made store), and the sync mark's since. */
export interface Fold {
  run: string | null;
  n: number;
  at: string | null;
  values: Record<string, unknown>;
  alerts: StoredAlert[];
  items: Record<string, unknown>;
  total: number;
  sync: string | null;
}

export function emptyFold(): Fold {
  return { run: null, n: 0, at: null, values: {}, alerts: [], items: {}, total: 0, sync: null };
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** A string of `lo` to `hi` code points: the writers count code points (router-app.sh's jq length, notify-owner.py's len). */
const str = (v: unknown, lo: number, hi: number): v is string => typeof v === 'string' && codePoints(v) >= lo && codePoints(v) <= hi;
const count = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 1;

/** An alert's value as router-app.sh's alert_ok takes it, or null. */
export function alertValue(v: unknown): AlertValue | null {
  if (!isObject(v)) return null;
  if (Object.keys(v).some((k) => !['headline', 'lines', 'wu', 'link'].includes(k))) return null;
  if (!str(v.headline, 1, 80)) return null;
  if (!Array.isArray(v.lines) || v.lines.length < 1 || v.lines.length > 2 || !v.lines.every((l) => str(l, 1, 200))) return null;
  if ('wu' in v && !(typeof v.wu === 'string' && WU_ID.test(v.wu))) return null;
  if ('link' in v && !(typeof v.link === 'string' && LINK.test(v.link))) return null;
  const out: AlertValue = { headline: v.headline, lines: [...(v.lines as string[])] };
  if (typeof v.wu === 'string') out.wu = v.wu;
  if (typeof v.link === 'string') out.link = v.link;
  return out;
}

function head(v: Record<string, unknown>): Head | null {
  if (typeof v.run !== 'string' || !RUN.test(v.run) || !count(v.n) || typeof v.at !== 'string') return null;
  return { run: v.run, n: v.n, at: v.at };
}

/** One line of text as a Line, or null for anything that is not one. */
export function parseLine(text: string): Line | null {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObject(v)) return null;
  const h = head(v);
  if (h === null) return null;
  switch (v.op) {
    case 'start':
      return { ...h, op: 'start' };
    case 'set':
      if (typeof v.key !== 'string' || !('value' in v) || v.value === null) return null;
      return KEY.test(v.key) ? { ...h, op: 'set', key: v.key, value: v.value } : { ...h, op: 'skip' };
    case 'del':
      if (typeof v.key !== 'string') return null;
      return KEY.test(v.key) ? { ...h, op: 'del', key: v.key } : { ...h, op: 'skip' };
    case 'alert': {
      const value = alertValue(v.value);
      return value === null ? null : { ...h, op: 'alert', value };
    }
    // An item op (put, taken down, noted, tied to a worker) or the sync mark set or cleared: the items table holds
    // the item, never the line, so the state and the items are read for it (the same read as a missing number).
    case 'item':
    case 'item-del':
    case 'item-note':
    case 'item-worker':
    case 'sync':
      return { ...h, op: 'live' };
    default:
      return typeof v.op === 'string' ? { ...h, op: 'skip' } : null;
  }
}

/** One router_state row as sqlite hands it over. */
export interface StateRow {
  seq: number;
  run: string;
  n: number;
  values: string;
  alerts: string;
  sync_since: string | null;
}

/** One items row as sqlite hands it over (the parent as its code), and its badges in order. */
export interface ItemRow {
  code: string;
  type: unknown;
  parent: string | null;
  name: unknown;
  description: unknown;
  status: unknown;
  needs_user: unknown;
  links: unknown;
  actions: unknown;
  deps: unknown;
  updated_at: string;
  updated_seq: number;
}

/** A JSON column as its value; the text itself when it is not JSON, which no item check takes (a hand-broken row is one problem line). */
function jsonOr(v: unknown): unknown {
  if (typeof v !== 'string') return v;
  try {
    return JSON.parse(v);
  } catch {
    return v;
  }
}

/**
 * An items row as the item/v2 body it holds, unchecked (shared/live.ts readItem checks it): the description's lines
 * split on the newline they are joined with, the badges in their order, the parent as its code, needs_user as a
 * boolean, links, actions and deps as their JSON; deps for a wu always (its list, empty or not), for any other type only when it holds codes.
 */
export function itemOfRow(row: ItemRow, badges: ReadonlyArray<{ text: string; tone: string }>): Record<string, unknown> {
  const deps = jsonOr(row.deps);
  const item: Record<string, unknown> = { schema: 'item/v2', code: row.code, type: row.type };
  if (row.parent !== null) item.parent = row.parent;
  item.name = row.name;
  item.description = typeof row.description === 'string' ? (row.description === '' ? [] : row.description.split('\n')) : row.description;
  item.status = row.status;
  item.badges = badges.map((b) => ({ text: b.text, tone: b.tone }));
  item.links = jsonOr(row.links);
  item.actions = jsonOr(row.actions);
  item['needs-user'] = row.needs_user === 1 ? true : row.needs_user === 0 ? false : row.needs_user;
  if (row.type === 'wu' || !(Array.isArray(deps) && deps.length === 0)) item.deps = deps;
  return item;
}

/** An item's alert as the store keeps it in its history: {headline, lines}, or null when the text is anything else. */
export function historyAlert(text: unknown): { headline: string; lines: string[] } | null {
  let v: unknown;
  try {
    v = JSON.parse(String(text));
  } catch {
    return null;
  }
  if (!isObject(v) || Object.keys(v).some((k) => k !== 'headline' && k !== 'lines')) return null;
  // An item's alert is item/v2's alert field: its caps are LIVE_CAPS's (review round 1, I6), never copied here.
  if (!str(v.headline, 1, LIVE_CAPS.headline)) return null;
  if (!Array.isArray(v.lines) || v.lines.length < 1 || v.lines.length > LIVE_CAPS.alertLines || !v.lines.every((l) => str(l, 1, LIVE_CAPS.alertLine))) return null;
  return { headline: v.headline, lines: [...(v.lines as string[])] };
}

/**
 * The fold the store's tables hold: router_state's row (its values and alerts as the writer keeps them, unknown keys
 * and bad alerts dropped), the items on Items by code, the sync mark's since, and the time of the last change folded in.
 */
export function foldOfStore(state: StateRow, at: string | null, items: Record<string, unknown>, total: number = Object.keys(items).length): Fold {
  const values: Record<string, unknown> = {};
  const raw = jsonOr(state.values);
  if (isObject(raw)) for (const [k, x] of Object.entries(raw)) if (KEY.test(k) && x !== null) values[k] = x;
  const alerts: StoredAlert[] = [];
  const list = jsonOr(state.alerts);
  if (Array.isArray(list)) {
    for (const a of list) {
      if (!isObject(a) || !count(a.n) || typeof a.at !== 'string') continue;
      const { n, at: when, ...rest } = a;
      const value = alertValue(rest);
      if (value !== null) alerts.push({ n, at: when, ...value });
    }
  }
  return { run: state.run, n: state.n, at, values, alerts: alerts.slice(-ALERTS_KEPT), items, total, sync: state.sync_since };
}

/** Apply one line to `fold`: the new fold, and whether the state must be read (a new run, a missing number). */
export function applyLine(fold: Fold, line: Line): { fold: Fold; needState: boolean } {
  if (line.run !== fold.run) return { fold: emptyFold(), needState: true };
  if (line.n <= fold.n) return { fold, needState: false };
  if (line.n !== fold.n + 1) return { fold, needState: true };
  if (line.op === 'live') return { fold, needState: true };
  const next: Fold = { ...fold, n: line.n, at: line.at };
  switch (line.op) {
    case 'start':
      next.values = {};
      next.alerts = [];
      break;
    case 'set':
      next.values = { ...fold.values, [line.key]: line.value };
      break;
    case 'del': {
      const values = { ...fold.values };
      delete values[line.key];
      next.values = values;
      break;
    }
    case 'alert':
      next.alerts = [...fold.alerts, { n: line.n, at: line.at, ...line.value }].slice(-ALERTS_KEPT);
      break;
    case 'skip':
      break;
  }
  return { fold: next, needState: false };
}

/** Apply `lines` in order from `fold` until one needs the state: the fold so far, and whether one did (gap). */
export function followLines(fold: Fold, lines: readonly Line[]): { fold: Fold; gap: boolean } {
  let f = fold;
  for (const line of lines) {
    const r = applyLine(f, line);
    if (r.needState) return { fold: f, gap: true };
    f = r.fold;
  }
  return { fold: f, gap: false };
}

/** Whether a line at `at` (else, when it does not parse, at the file time `fileMs`) is under `silenceMs` old at `now`. */
export function heardAt(at: string | null, now: number, fileMs: number | null, silenceMs: number = SILENCE_MS): boolean {
  if (at === null) return false;
  const parsed = Date.parse(at);
  const t = Number.isFinite(parsed) ? parsed : fileMs;
  return t !== null && now - t < silenceMs;
}

export interface RouterLogOptions {
  /** The project's main checkout. */
  root: string;
  now?: () => number;
  silenceMs?: number;
}

export type Opened = { kind: 'missing' } | { kind: 'problem'; why: string } | { kind: 'ok'; db: DatabaseSync; mtimeMs: number };

/** Whether `p` is a link (a missing path is not). */
async function isLink(p: string): Promise<boolean> {
  try {
    return (await lstat(p)).isSymbolicLink();
  } catch {
    return false;
  }
}

/**
 * store.db under `root` (a main checkout) opened read-only with a 5 s busy timeout, never following a link: .router,
 * .router/app, store.db, store.db-journal, store.db-wal and store.db-shm are lstat-checked first (the writer's list). Missing (or empty, as the writer's first
 * transaction makes it) is no run; a link, a file that is no file, or one sqlite cannot open is a problem. The
 * caller closes the database.
 */
export async function openStore(root: string): Promise<Opened> {
  const dir = path.join(root, '.router', 'app');
  if ((await isLink(path.dirname(dir))) || (await isLink(dir))) return { kind: 'problem', why: '.router or .router/app is a link: not read' };
  const file = path.join(dir, 'store.db');
  for (const end of ['journal', 'wal', 'shm']) if (await isLink(`${file}-${end}`)) return { kind: 'problem', why: `store.db-${end} is a link: not read` };
  let st;
  try {
    st = await lstat(file);
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT' || (e as NodeJS.ErrnoException).code === 'ENOTDIR' ? { kind: 'missing' } : { kind: 'problem', why: 'store.db unreadable' };
  }
  if (st.isSymbolicLink()) return { kind: 'problem', why: 'store.db is a link: not read' };
  if (!st.isFile()) return { kind: 'problem', why: 'store.db is not a file' };
  if (st.size === 0) return { kind: 'missing' };
  try {
    return { kind: 'ok', db: new DatabaseSync(file, { readOnly: true, timeout: 5000 }), mtimeMs: st.mtimeMs };
  } catch {
    return { kind: 'problem', why: 'store.db unreadable' };
  }
}

/** Thrown inside a read for a store that is not the router's: the schema's number, or why. */
export class NotTheStore extends Error {}

/** The schema number in meta, or throws NotTheStore. */
export function checkSchema(db: DatabaseSync): void {
  let row: { value?: unknown } | undefined;
  try {
    row = db.prepare("SELECT value FROM meta WHERE key = 'schema'").get() as { value?: unknown } | undefined;
  } catch {
    throw new NotTheStore('store.db is not the router\'s store');
  }
  if (row?.value !== '1') throw new NotTheStore(`store.db is of schema ${row === undefined ? 'none' : String(row.value)}, not 1: not read`);
}

/** The router_state row, the time of the change it holds, and the items on Items by code, in the open read transaction. */
function readFold(db: DatabaseSync): Fold | null {
  const state = db.prepare('SELECT seq, run, n, "values", alerts, sync_since FROM router_state WHERE one = 1').get() as StateRow | undefined;
  if (state === undefined) return null;
  const at = (db.prepare('SELECT at FROM changes WHERE seq = ?').get(state.seq) as { at?: unknown } | undefined)?.at;
  // The newest ITEM_ROWS_CAP and only their badges (review round 1, I3, I4); the count is the store's, so the screen's cap line says it.
  const rows = db.prepare(ITEMS_SQL).all(ITEM_ROWS_CAP) as unknown as Array<ItemRow & { id: number }>;
  const total = (db.prepare('SELECT count(*) AS n FROM items WHERE removed_at IS NULL').get() as { n: number }).n;
  const badges = new Map<number, Array<{ text: string; tone: string }>>();
  for (const b of db.prepare(BADGES_SQL).all(ITEM_ROWS_CAP, ITEM_ROWS_CAP * LIVE_CAPS.badges) as unknown as Array<{ item_id: number; text: string; tone: string }>) {
    badges.set(b.item_id, [...(badges.get(b.item_id) ?? []), { text: b.text, tone: b.tone }]);
  }
  const items: Record<string, unknown> = {};
  for (const r of [...rows].reverse()) items[r.code] = { n: r.updated_seq, at: r.updated_at, item: itemOfRow(r, badges.get(r.id) ?? []) };
  return foldOfStore(state, typeof at === 'string' ? at : null, items, total);
}

/**
 * The router's store as the reader takes it: the router state and the items on Items, read once in one read
 * transaction with no link followed; null for no store, no router state, a link, or a store that is not the
 * router's. The router's host reads an item to answer through this, never by a path of its own.
 */
export async function readStore(root: string): Promise<Fold | null> {
  const opened = await openStore(root);
  if (opened.kind !== 'ok') return null;
  const { db } = opened;
  try {
    db.exec('BEGIN');
    try {
      checkSchema(db);
      return readFold(db);
    } finally {
      db.exec('COMMIT');
    }
  } catch {
    return null;
  } finally {
    db.close();
  }
}

/** What one read transaction found. */
interface Found {
  /** The change rows past the reader's last seq, oldest first, at most CHANGES_CAP: each seq with its line, parsed (a row that is no line is left out). */
  rows: Array<{ seq: number; line: Line }>;
  /** The seq of the last row read, or null when none. */
  last: number | null;
  /** The fold needed the state and the items (a first read, a new run, a gap, an item op or the sync mark): read, and what it held (null: no router_state row). */
  stateRead: boolean;
  state: Fold | null;
  /** The seq router_state holds, when read. */
  stateSeq: number | null;
  /** The alert history rows in the batch's span, oldest first. */
  alerts: LiveAlert[];
  /** The batch was full: more rows wait. */
  more: boolean;
}

/** The reader of one project's store: refresh() reads what is new, view() and alerts() show the fold. */
export class RouterLog {
  /** stateReads: the reads that took router_state and the items (a first read, a new run, a gap, an item op or the sync mark). */
  readonly stats = { stateReads: 0 };
  private fold: Fold = emptyFold();
  private problem: string | null = null;
  private needState = true;
  /** The seq of the last change row folded in. */
  private seq = 0;
  private fileMs: number | null = null;
  private itemAlerts: LiveAlert[] = [];
  private readonly root: string;
  private readonly now: () => number;
  private readonly silenceMs: number;

  constructor(opts: RouterLogOptions) {
    this.root = opts.root;
    this.now = opts.now ?? Date.now;
    this.silenceMs = opts.silenceMs ?? SILENCE_MS;
  }

  /** Read what is new (the view's reader: it needs no answer, so nothing is compared - the epic review's nit). */
  async update(): Promise<void> {
    await this.read();
  }

  /** Read what is new; whether the fold, or the problem, changed (the tests' check). */
  async refresh(): Promise<boolean> {
    const before = JSON.stringify([this.fold, this.problem, this.itemAlerts]);
    await this.read();
    return JSON.stringify([this.fold, this.problem, this.itemAlerts]) !== before;
  }

  private async read(): Promise<void> {
    // A full batch is followed by another read; a store that outruns this many is read on at the next refresh.
    for (let i = 0; i < 50; i++) {
      const opened = await openStore(this.root);
      if (opened.kind === 'missing') return this.reset();
      if (opened.kind === 'problem') return this.stop(opened.why);
      this.fileMs = opened.mtimeMs;
      let found: Found;
      try {
        found = this.snapshot(opened.db);
      } catch (e) {
        return this.stop(e instanceof NotTheStore ? e.message : 'store.db unreadable');
      } finally {
        try {
          opened.db.close();
        } catch {
          // Closed already.
        }
      }
      this.apply(found);
      if (!found.more) return;
    }
  }

  /** One read transaction: the rows past the last seq, then, when the fold needs them, the state and the items, then the alert rows of the span. */
  private snapshot(db: DatabaseSync): Found {
    db.exec('BEGIN');
    try {
      checkSchema(db);
      // A store with fewer changes than the last seq read is another store (moved aside, made again): read it whole.
      const top = (db.prepare('SELECT max(seq) AS top FROM changes').get() as { top: number | null }).top ?? 0;
      if (top < this.seq) {
        this.seq = 0;
        this.needState = true;
      }
      const from = this.seq;
      const rows = db.prepare('SELECT seq, line FROM changes WHERE seq > ? ORDER BY seq LIMIT ?').all(from, CHANGES_CAP) as unknown as Array<{ seq: number; line: string }>;
      const parsed = rows.flatMap((r) => {
        const line = parseLine(r.line);
        return line === null ? [] : [{ seq: r.seq, line }];
      });
      const last = rows.length === 0 ? null : (rows[rows.length - 1] as { seq: number }).seq;
      const gap = this.needState || followLines(this.fold, parsed.map((r) => r.line)).gap;
      let state: Fold | null = null;
      let stateSeq: number | null = null;
      if (gap) {
        state = readFold(db);
        stateSeq = state === null ? null : (db.prepare('SELECT seq FROM router_state WHERE one = 1').get() as { seq: number }).seq;
      }
      const upper = Math.max(last ?? from, stateSeq ?? 0);
      const alerts: LiveAlert[] = [];
      if (upper > from) {
        // The store's name: its first run, which a store made again does not share (review round 1, I2: seq restarts there).
        const store = (db.prepare('SELECT run FROM runs ORDER BY rowid LIMIT 1').get() as { run?: unknown } | undefined)?.run;
        const found = db.prepare(ALERTS_SQL).all(from, upper, from === 0 ? ALERTS_KEPT : ITEM_ALERTS_KEPT) as unknown as Array<{ seq: number; at: string; code: string; text: string }>;
        for (const r of found.reverse()) {
          const a = historyAlert(r.text);
          if (a !== null) alerts.push({ store: typeof store === 'string' ? store : '', seq: r.seq, at: r.at, code: r.code, headline: a.headline, lines: a.lines });
        }
      }
      return { rows: parsed, last, stateRead: gap, state, stateSeq, alerts, more: !gap && rows.length === CHANGES_CAP };
    } finally {
      db.exec('COMMIT');
    }
  }

  private apply(f: Found): void {
    this.problem = null;
    if (f.stateRead) {
      this.stats.stateReads += 1;
      // The state and the items are the snapshot's: change rows at or under the state's seq are folded in already; any past it are followed on it.
      const stateSeq = f.stateSeq ?? 0;
      const again = followLines(f.state ?? emptyFold(), f.rows.filter((r) => r.seq > stateSeq).map((r) => r.line));
      this.fold = again.fold;
      // No state row, or a row past it that does not follow: the state is read again at the next refresh.
      this.needState = again.gap || f.state === null;
      this.seq = again.gap ? stateSeq : Math.max(stateSeq, f.last ?? 0);
    } else {
      this.fold = followLines(this.fold, f.rows.map((r) => r.line)).fold;
      if (f.last !== null) this.seq = f.last;
    }
    if (f.alerts.length > 0) this.itemAlerts = [...this.itemAlerts, ...f.alerts].slice(-ITEM_ALERTS_KEPT);
  }

  /** No store: no run, nothing read (not a problem: the router has not started). */
  private reset(): void {
    this.fold = emptyFold();
    this.problem = null;
    this.needState = true;
    this.seq = 0;
    this.itemAlerts = [];
  }

  /** Nothing is read: every router field at its default, and why. The next refresh starts again from the state. */
  private stop(why: string): void {
    this.reset();
    this.problem = why;
  }

  /** The router's part of the view, heard judged at this moment. */
  view(): RouterView {
    const f = this.fold;
    return {
      run: f.run,
      n: f.n,
      values: structuredClone(f.values),
      heard: f.run !== null && heardAt(f.at, this.now(), this.fileMs, this.silenceMs),
      lastAt: f.at,
      problem: this.problem,
    };
  }

  /** The items on Items as the store holds them (unchecked; the newest ITEM_ROWS_CAP), how many it holds, and the sync mark's since. */
  live(): { items: Record<string, unknown>; total: number; sync: string | null } {
    return { items: structuredClone(this.fold.items), total: this.fold.total, sync: this.fold.sync };
  }

  /** The router's last alerts, oldest first, as its state keeps them. */
  alerts(): StoredAlert[] {
    return structuredClone(this.fold.alerts);
  }

  /** The alerts the router sent with item puts, as the items' histories hold them: the newest ones read, oldest first. */
  itemAlertRows(): LiveAlert[] {
    return structuredClone(this.itemAlerts);
  }
}
