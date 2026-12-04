// The app's record (E-APPHIST.W2): what the owner did, kept per project in <app folder>/router/<key>/app.db, the
// router host's 0700 folder. SQLite through node:sqlite, rollback journal, the file 0600. Only the main part writes
// it, through this module: one connection per folder, kept open while the app runs; node:sqlite is synchronous, so
// writes are one at a time, and each is one statement or one transaction. No row is ever deleted, but a sent mark
// (state, not history: it goes once its item leaves the list). Nothing is imported: messages.jsonl and sent.json,
// the files before it, are never read again and are left as they are.
//
// Tables: messages (the owner's messages to the router, no cap; Items shows the last 50), answers (his answers to
// a router item, with where they went and how they ended), presses (a press that ran or typed something: an
// item's action or a screen's button, with its end), marks (Mark sent, per project). The store's items are named
// by the store (its first run), the item's code, its row id there and the change that last wrote it at the press.

import { chmodSync, closeSync, existsSync, lstatSync, mkdirSync, openSync, readSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { INBOX_FILE_SOURCE, type OwnerMessage, type RunKind, type RunState } from '../../shared/contract.ts';
import { answerTextOk, MESSAGE_ID_SOURCE } from '../../shared/live.ts';

export const RECORD_FILE = 'app.db';
/** The record's schema number, in meta; a record of another number is never written. */
export const RECORD_SCHEMA = '1';
/** How many messages Items shows (E-APPTALK.W2's MESSAGES_KEPT): the record keeps every one. */
export const MESSAGES_SHOWN = 50;

/** The schema, made when the file is new; the same text the drift test reads. */
export const RECORD_SQL = `
CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE messages(n INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, at TEXT NOT NULL, text TEXT NOT NULL, sent TEXT, why TEXT, line TEXT, answered TEXT, inbox TEXT, read TEXT, refused TEXT);
CREATE TABLE answers(seq INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, store TEXT NOT NULL, item TEXT NOT NULL, item_id INTEGER, item_seq INTEGER, action TEXT NOT NULL, choice TEXT, text TEXT, route TEXT CHECK (route IN ('host','inbox')), inbox TEXT, line TEXT, sent TEXT, read TEXT, refused TEXT, why TEXT);
CREATE TABLE presses(seq INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, source TEXT NOT NULL CHECK (source IN ('item','screen')), store TEXT NOT NULL, item TEXT NOT NULL, item_id INTEGER, item_seq INTEGER, action TEXT NOT NULL, kind TEXT NOT NULL, level TEXT, branch TEXT, tip TEXT, folder TEXT, line TEXT, state TEXT NOT NULL CHECK (state IN ('started','refused','typed','opened','done','failed','stopped','not-started')), exit INTEGER, ended TEXT, why TEXT);
CREATE TABLE marks(project TEXT NOT NULL, item TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (project, item));
CREATE INDEX answers_item ON answers(store, item);
CREATE INDEX answers_at ON answers(at);
CREATE INDEX presses_item ON presses(store, item);
CREATE INDEX presses_at ON presses(at);
CREATE INDEX messages_at ON messages(at);
`;

/**
 * The indexes made on each open, IF NOT EXISTS, so a record made before one was added gets it (review round 1, I4):
 * the inbox answers whose end is still open, read on each History read, found without a scan of every answer.
 */
export const RECORD_INDEXES = `
CREATE INDEX IF NOT EXISTS answers_open ON answers(seq) WHERE route = 'inbox' AND inbox IS NOT NULL AND read IS NULL AND refused IS NULL;
`;

/** The inbox answers still open, newest first, at most 200: its WHERE is answers_open's, so the index serves it. */
export const INBOX_OPEN_SQL = "SELECT * FROM answers WHERE route = 'inbox' AND inbox IS NOT NULL AND read IS NULL AND refused IS NULL ORDER BY seq DESC LIMIT 200";

/** Why the record cannot be opened or written; its message is the owner's words. */
export class RecordError extends Error {}

/** Where an answer went: the app's router (its host), or the inbox of a router started outside the app. */
export type Route = 'host' | 'inbox';

/** An answer as the record keeps it. */
export interface AnswerRow {
  seq: number;
  at: string;
  store: string;
  item: string;
  item_id: number | null;
  item_seq: number | null;
  action: string;
  choice: string | null;
  text: string | null;
  route: Route | null;
  inbox: string | null;
  line: string | null;
  sent: string | null;
  read: string | null;
  refused: string | null;
  why: string | null;
}

/** Where a press stands: started (a run going), refused by its checks, typed in a terminal for the owner's Return, a terminal opened, or a run's end. */
export type PressState = 'started' | 'refused' | 'typed' | 'opened' | Exclude<RunState, 'running'>;
export const PRESS_STATES: readonly PressState[] = Object.freeze(['started', 'refused', 'typed', 'opened', 'done', 'failed', 'stopped', 'not-started', 'timed-out', 'lost']);

/** A press as the record keeps it. */
export interface PressRow {
  seq: number;
  at: string;
  /** item: a router item's action; screen: a button on a git item (Waits on you, a work unit's screen). */
  source: 'item' | 'screen';
  store: string;
  item: string;
  item_id: number | null;
  item_seq: number | null;
  action: string;
  kind: string;
  level: string | null;
  branch: string | null;
  tip: string | null;
  folder: string | null;
  line: string | null;
  state: PressState;
  exit: number | null;
  ended: string | null;
  why: string | null;
}

/** Where a store item stood at a press: the store's name (its first run), the item's row id and the change that last wrote it; '' and nulls when not read. */
export interface Stamp {
  store: string;
  item_id: number | null;
  item_seq: number | null;
}
export const NO_STAMP: Stamp = Object.freeze({ store: '', item_id: null, item_seq: null });

export type NewAnswer = Omit<AnswerRow, 'seq' | 'route' | 'inbox' | 'line' | 'sent' | 'read' | 'refused' | 'why'>;
export type AnswerEnd = Partial<Pick<AnswerRow, 'route' | 'inbox' | 'line' | 'sent' | 'read' | 'refused' | 'why'>>;
export type NewPress = Omit<PressRow, 'seq' | 'state' | 'exit' | 'ended' | 'why'> & { state?: PressState; why?: string | null; ended?: string | null };
/** A press's end; a run's folder and line, known only once its checks passed, fill the row's when given. */
export type PressEnd = { state: PressState; exit?: number | null; ended?: string | null; why?: string | null; folder?: string | null; line?: string | null };

const MESSAGE_ID = new RegExp(MESSAGE_ID_SOURCE);
const ROUTES: readonly string[] = ['host', 'inbox'];
const INBOX = new RegExp(INBOX_FILE_SOURCE);
/** An inbox file's name as the app writes it, or null. */
const inboxOr = (v: unknown): v is string | null => v === null || (typeof v === 'string' && INBOX.test(v));

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const textOr = (v: unknown, cap: number): v is string | null => v === null || (typeof v === 'string' && v.length <= cap);
const time = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 40;
const timeOr = (v: unknown): v is string | null => v === null || time(v);
/** An exit code as a process gives it (0-255), or null (killed by a signal, or not ended). */
const exitOr = (v: unknown): v is number | null => v === null || (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 255);
const pos = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 1;
const posOr = (v: unknown): v is number | null => v === null || pos(v);
const name = (v: unknown, cap = 200): v is string => typeof v === 'string' && v.length > 0 && v.length <= cap;

/** A messages row as a message, or null when a column is off its shape (a hand-broken row is left out, never thrown). */
export function messageOfRow(r: unknown): OwnerMessage | null {
  if (!isObj(r)) return null;
  if (typeof r.id !== 'string' || !MESSAGE_ID.test(r.id) || !time(r.at) || !answerTextOk(r.text)) return null;
  if (!timeOr(r.sent) || !textOr(r.why, 2000) || !textOr(r.line, 5000) || !timeOr(r.answered) || !inboxOr(r.inbox) || !timeOr(r.read) || !textOr(r.refused, 2000)) return null;
  return { id: r.id, at: r.at, text: r.text, sent: r.sent, why: r.why, line: r.line, answered: r.answered, inbox: r.inbox, read: r.read, refused: r.refused };
}

/** An answers row, or null when a column is off its shape. */
export function answerOfRow(r: unknown): AnswerRow | null {
  if (!isObj(r)) return null;
  if (!pos(r.seq) || !time(r.at) || typeof r.store !== 'string' || r.store.length > 100 || !name(r.item, 100) || !name(r.action, 100)) return null;
  if (!posOr(r.item_id) || !posOr(r.item_seq) || !textOr(r.choice, 4000) || !textOr(r.text, 4000)) return null;
  if (!(r.route === null || (typeof r.route === 'string' && ROUTES.includes(r.route)))) return null;
  if (!inboxOr(r.inbox) || !textOr(r.line, 5000) || !timeOr(r.sent) || !timeOr(r.read) || !textOr(r.refused, 2000) || !textOr(r.why, 2000)) return null;
  return {
    seq: r.seq, at: r.at, store: r.store, item: r.item, item_id: r.item_id, item_seq: r.item_seq, action: r.action, choice: r.choice, text: r.text,
    route: r.route as Route | null, inbox: r.inbox, line: r.line, sent: r.sent, read: r.read, refused: r.refused, why: r.why,
  };
}

/** A presses row, or null when a column is off its shape. */
export function pressOfRow(r: unknown): PressRow | null {
  if (!isObj(r)) return null;
  if (!pos(r.seq) || !time(r.at) || (r.source !== 'item' && r.source !== 'screen')) return null;
  if (typeof r.store !== 'string' || r.store.length > 100 || !name(r.item, 100) || !name(r.action, 100) || !name(r.kind, 40)) return null;
  if (!posOr(r.item_id) || !posOr(r.item_seq) || !textOr(r.level, 40) || !textOr(r.branch, 300) || !textOr(r.tip, 64) || !textOr(r.folder, 4096) || !textOr(r.line, 5000)) return null;
  if (typeof r.state !== 'string' || !(PRESS_STATES as readonly string[]).includes(r.state) || !exitOr(r.exit) || !timeOr(r.ended) || !textOr(r.why, 2000)) return null;
  return {
    seq: r.seq, at: r.at, source: r.source, store: r.store, item: r.item, item_id: r.item_id, item_seq: r.item_seq, action: r.action, kind: r.kind,
    level: r.level, branch: r.branch, tip: r.tip, folder: r.folder, line: r.line, state: r.state as PressState, exit: r.exit, ended: r.ended, why: r.why,
  };
}

/** A press's end from a run's end (run.ts): its state, exit code, when, and its note as why. */
export function runEnd(run: { state: RunState; code: number | null; endedAt: string | null; note: string }): PressEnd {
  return { state: run.state === 'running' ? 'started' : run.state, exit: run.code, ended: run.endedAt, why: run.note === '' ? null : run.note.slice(0, 2000) };
}

/** A press's kind for a screen button (run.ts's kinds). */
export const SCREEN_KINDS: readonly RunKind[] = Object.freeze(['sign', 'waive', 'waive-confirm', 'accept', 'merge', 'push', 'commit']);

/** Whether `p` is a link (a missing path is not). */
function isLink(p: string): boolean {
  try {
    return lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
}

/** The files the record refuses as links (the writer's list, as store.db's). */
export function recordFiles(folder: string): string[] {
  const file = path.join(folder, RECORD_FILE);
  return [folder, file, `${file}-journal`, `${file}-wal`, `${file}-shm`];
}

/** Why `file` (of `size` bytes) is in WAL mode, which the record never is, or null: read from its header and the files beside it, nothing opened by sqlite. */
export function walWhy(file: string, size: number): string | null {
  if (existsSync(`${file}-wal`)) return `${RECORD_FILE}-wal stands beside it (the app's record is never in WAL mode)`;
  if (size < 100) return null;
  const head = Buffer.alloc(100);
  const fd = openSync(file, 'r');
  try {
    readSync(fd, head, 0, 100, 0);
  } finally {
    closeSync(fd);
  }
  // The SQLite header: bytes 18 and 19 are the write and read versions, 2 for WAL.
  if (head.subarray(0, 16).toString('latin1') === 'SQLite format 3\0' && (head[18] === 2 || head[19] === 2)) return `${RECORD_FILE} is in WAL mode (the app's record never is)`;
  return null;
}

function bindable(v: unknown): string | number | null {
  return v === undefined ? null : (v as string | number | null);
}

/** One project's record, open. */
export class AppRecord {
  readonly folder: string;
  readonly #db: DatabaseSync;

  private constructor(folder: string, db: DatabaseSync) {
    this.folder = folder;
    this.#db = db;
  }

  /**
   * The record in `folder` (a router folder), made when missing: the folder 0700, app.db 0600, the schema in one
   * transaction. Throws RecordError, writing nothing, for a link on the way or in the folder, a file that is no
   * file, a record of another schema, or one sqlite cannot open.
   */
  static open(folder: string): AppRecord {
    if (isLink(path.dirname(folder))) throw new RecordError(`${path.dirname(folder)} is a link: the record is not written`);
    for (const p of recordFiles(folder)) if (isLink(p)) throw new RecordError(`${path.basename(p)} is a link: the record is not written`);
    try {
      mkdirSync(folder, { recursive: true, mode: 0o700 });
      chmodSync(folder, 0o700);
    } catch (e) {
      throw new RecordError(`the record's folder could not be made: ${(e as Error).message}`);
    }
    const file = path.join(folder, RECORD_FILE);
    try {
      // Made 0600 before sqlite opens it, so it never stands readable by others.
      closeSync(openSync(file, 'wx', 0o600));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw new RecordError(`app.db could not be made: ${(e as Error).message}`);
    }
    const st = lstatSync(file);
    if (st.isSymbolicLink()) throw new RecordError('app.db is a link: the record is not written');
    if (!st.isFile()) throw new RecordError('app.db is not a file: the record is not written');
    // Review round 1, B1: what sqlite would write on open is judged from the file's bytes first. The record is never
    // in WAL mode, so a file that is (its header says so, or a -wal stands beside it) is another's: opening it would
    // write it (recovery, a checkpoint on close), so it is refused before sqlite touches it.
    const wal = walWhy(file, st.size);
    if (wal !== null) throw new RecordError(`${wal}: the record is not written`);
    let db: DatabaseSync;
    try {
      db = new DatabaseSync(file, { timeout: 5000 });
    } catch (e) {
      throw new RecordError(`app.db could not be opened: ${(e as Error).message}`);
    }
    try {
      // The schema is read before anything is written (review round 1, B1): a record of another schema, or a file
      // that holds tables but no meta, is refused as it stands; only an empty file is made a record.
      const has = db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type = 'table' AND name = 'meta'").get() as { n: number };
      const any = db.prepare('SELECT count(*) AS n FROM sqlite_master').get() as { n: number };
      if (has.n === 0 && any.n > 0) throw new RecordError('app.db holds tables but no schema: it is not the app\'s record, and the record is not written');
      if (has.n === 1) {
        const held = db.prepare("SELECT value FROM meta WHERE key = 'schema'").get() as { value?: unknown } | undefined;
        if (held?.value !== RECORD_SCHEMA) throw new RecordError(`app.db is of schema ${held === undefined ? 'none' : String(held.value)}, not ${RECORD_SCHEMA}: the record is not written`);
      }
      db.exec('PRAGMA journal_mode = DELETE');
      if (has.n === 0) {
        db.exec('BEGIN IMMEDIATE');
        try {
          db.exec(RECORD_SQL);
          db.prepare("INSERT INTO meta(key, value) VALUES ('schema', ?)").run(RECORD_SCHEMA);
          db.exec('COMMIT');
        } catch (e) {
          db.exec('ROLLBACK');
          throw e;
        }
      }
      // Review round 1, I4: indexes added after a record was made are made on open (a schema-1 record, so it is ours).
      db.exec(RECORD_INDEXES);
    } catch (e) {
      db.close();
      throw e instanceof RecordError ? e : new RecordError(`app.db is not the app's record: ${(e as Error).message}`);
    }
    chmodSync(file, 0o600);
    return new AppRecord(folder, db);
  }

  close(): void {
    try {
      this.#db.close();
    } catch {
      // Closed already.
    }
  }

  /** A read: the rows of `sql`, each through `parse`, a row that fails it left out. */
  rows<T>(sql: string, args: ReadonlyArray<string | number | null>, parse: (r: unknown) => T | null): T[] {
    return (this.#db.prepare(sql).all(...args) as unknown[]).flatMap((r) => {
      const v = parse(r);
      return v === null ? [] : [v];
    });
  }

  // ---- Messages ----

  /** The last `n` messages, oldest first. */
  messages(n = MESSAGES_SHOWN): OwnerMessage[] {
    return this.rows('SELECT * FROM (SELECT * FROM messages ORDER BY n DESC LIMIT ?) ORDER BY n', [n], messageOfRow);
  }

  message(id: string): OwnerMessage | null {
    return this.rows('SELECT * FROM messages WHERE id = ?', [id], messageOfRow)[0] ?? null;
  }

  /** The highest message number kept, 0 for none. */
  topMessage(): number {
    return (this.#db.prepare('SELECT max(n) AS n FROM messages').get() as { n: number | null }).n ?? 0;
  }

  /** Keep a new message with the next id (above every kept one and `floor`, the highest reply the store holds), not yet sent. */
  addMessage(text: string, at: string, floor = 0): OwnerMessage {
    const n = Math.max(this.topMessage(), floor) + 1;
    const m: OwnerMessage = { id: `m${n}`, at, text, sent: null, why: null, line: null, answered: null, inbox: null, read: null, refused: null };
    this.#db.prepare('INSERT INTO messages(n, id, at, text) VALUES (?, ?, ?, ?)').run(n, m.id, at, text);
    return m;
  }

  /** Change the kept message `id` by `patch` (its ends only); null when none is kept. */
  updateMessage(id: string, patch: Partial<Pick<OwnerMessage, 'sent' | 'why' | 'line' | 'answered' | 'inbox' | 'read' | 'refused'>>): OwnerMessage | null {
    const keys = (['sent', 'why', 'line', 'answered', 'inbox', 'read', 'refused'] as const).filter((k) => k in patch);
    if (keys.length > 0) this.#db.prepare(`UPDATE messages SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map((k) => bindable(patch[k])), id);
    return this.message(id);
  }

  // ---- Answers ----

  /** Keep an answer before it goes; its seq. */
  addAnswer(a: NewAnswer): number {
    const r = this.#db
      .prepare('INSERT INTO answers(at, store, item, item_id, item_seq, action, choice, text) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(a.at, a.store, a.item, a.item_id, a.item_seq, a.action, a.choice, a.text);
    return Number(r.lastInsertRowid);
  }

  /** Fill an answer's end: where it went and how. */
  endAnswer(seq: number, end: AnswerEnd): void {
    const keys = (['route', 'inbox', 'line', 'sent', 'read', 'refused', 'why'] as const).filter((k) => k in end);
    if (keys.length > 0) this.#db.prepare(`UPDATE answers SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE seq = ?`).run(...keys.map((k) => bindable(end[k])), seq);
  }

  answer(seq: number): AnswerRow | null {
    return this.rows('SELECT * FROM answers WHERE seq = ?', [seq], answerOfRow)[0] ?? null;
  }

  /** The answers written into an inbox whose watch has not yet taken or refused them. */
  inboxAnswersOpen(): AnswerRow[] {
    return this.rows(INBOX_OPEN_SQL, [], answerOfRow);
  }

  // ---- Presses ----

  /** Keep a press as it starts (or, given a state, as it stands); its seq. */
  addPress(p: NewPress): number {
    const r = this.#db
      .prepare('INSERT INTO presses(at, source, store, item, item_id, item_seq, action, kind, level, branch, tip, folder, line, state, ended, why) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(p.at, p.source, p.store, p.item, p.item_id, p.item_seq, p.action, p.kind, p.level, p.branch, p.tip, p.folder, p.line, p.state ?? 'started', p.ended ?? null, p.why ?? null);
    return Number(r.lastInsertRowid);
  }

  /** Fill a press's end. */
  endPress(seq: number, end: PressEnd): void {
    this.#db
      .prepare('UPDATE presses SET state = ?, exit = ?, ended = ?, why = ?, folder = coalesce(?, folder), line = coalesce(?, line) WHERE seq = ?')
      .run(end.state, end.exit ?? null, end.ended ?? null, end.why ?? null, end.folder ?? null, end.line ?? null, seq);
  }

  press(seq: number): PressRow | null {
    return this.rows('SELECT * FROM presses WHERE seq = ?', [seq], pressOfRow)[0] ?? null;
  }

  // ---- Sent marks ----

  /** The item ids marked sent for `project`. */
  marks(project: string): Set<string> {
    const rows = this.#db.prepare('SELECT item FROM marks WHERE project = ?').all(project) as Array<{ item: unknown }>;
    return new Set(rows.flatMap((r) => (typeof r.item === 'string' ? [r.item] : [])));
  }

  /**
   * Mark `item` sent (or take the mark back) for `project`, in one transaction: this project's marks whose item is
   * not in `listed` are dropped (the one delete: a mark is state, not history), a mark is held once, and the newest
   * `cap` kept.
   */
  setMark(project: string, item: string, sent: boolean, listed: ReadonlySet<string>, at: string, cap: number): void {
    this.#db.exec('BEGIN IMMEDIATE');
    try {
      const held = this.#db.prepare('SELECT item FROM marks WHERE project = ?').all(project) as Array<{ item: string }>;
      const drop = this.#db.prepare('DELETE FROM marks WHERE project = ? AND item = ?');
      for (const h of held) if (h.item === item || !listed.has(h.item)) drop.run(project, h.item);
      if (sent) this.#db.prepare('INSERT INTO marks(project, item, at) VALUES (?, ?, ?)').run(project, item, at);
      this.#db.prepare('DELETE FROM marks WHERE project = ? AND rowid NOT IN (SELECT rowid FROM marks WHERE project = ? ORDER BY at DESC, rowid DESC LIMIT ?)').run(project, project, cap);
      this.#db.exec('COMMIT');
    } catch (e) {
      this.#db.exec('ROLLBACK');
      throw e;
    }
  }
}

/** The open records, by folder: one connection per folder while the app runs. */
const open = new Map<string, AppRecord>();

/** The record in `folder`, opened once and kept; throws RecordError (nothing kept) when it cannot be opened. */
export function recordAt(folder: string): AppRecord {
  const had = open.get(folder);
  if (had !== undefined) return had;
  const r = AppRecord.open(folder);
  open.set(folder, r);
  return r;
}

/** Close every open record (the app's quit; a test's end). */
export function closeRecords(): void {
  for (const r of open.values()) r.close();
  open.clear();
}

/** Why a record call failed, in the owner's words. */
export function recordWhy(e: unknown): string {
  return e instanceof RecordError ? e.message : `the app's record could not be written: ${e instanceof Error ? e.message : String(e)}`;
}
