// History's filters as queries (E-APPHIST.W2): a time range, a kind and a text, turned into the SQL each source runs,
// every value bound, never spliced. Times are compared as unix seconds through SQLite's unixepoch(): the store writes
// local times with their offset (router-app.sh), the record UTC ones, so text never orders them.

import type { HistoryKind, HistoryRange } from '../../shared/contract.ts';

/** One query: its text and its bound values. */
export interface Query {
  sql: string;
  args: Array<string | number | null>;
}

export interface Filter {
  range: HistoryRange;
  kind: HistoryKind;
  /** The text to find, or null for none. */
  text: string | null;
  /** How many rows a source gives at most; one more is asked, to tell whether more wait. */
  limit: number;
}

/** The start of `range` as unix seconds at `now` (today: the app's local midnight), or null for all. */
export function sinceOf(range: HistoryRange, now: Date): number | null {
  switch (range) {
    case 'all':
      return null;
    case 'today': {
      const d = new Date(now);
      d.setHours(0, 0, 0, 0);
      return Math.floor(d.getTime() / 1000);
    }
    case '7d':
      return Math.floor(now.getTime() / 1000) - 7 * 86_400;
    case '30d':
      return Math.floor(now.getTime() / 1000) - 30 * 86_400;
  }
}

/** A LIKE pattern finding `text` anywhere, its %, _ and \ escaped (the queries say ESCAPE '\'). */
export function likeOf(text: string): string {
  return `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/** Whether `kind` lists `source`. */
export function lists(kind: HistoryKind, source: 'items' | 'answers' | 'presses' | 'messages' | 'runs'): boolean {
  return kind === 'all' ? true : source === kind;
}

/** The time and text conditions on `at` and `cols` (each a text column, or a condition holding one LIKE ?), joined with AND; '1' when none. */
function where(f: Filter, now: Date, at: string, cols: ReadonlyArray<string | { cond: string }>): Query {
  const parts: string[] = [];
  const args: Array<string | number | null> = [];
  const since = sinceOf(f.range, now);
  if (since !== null) {
    parts.push(`unixepoch(${at}) >= ?`);
    args.push(since);
  }
  if (f.text !== null) {
    parts.push(`(${cols.map((c) => (typeof c === 'string' ? `${c} LIKE ? ESCAPE '\\'` : c.cond)).join(' OR ')})`);
    for (let i = 0; i < cols.length; i++) args.push(likeOf(f.text));
  }
  return { sql: parts.length === 0 ? '1' : parts.join(' AND '), args };
}

/**
 * The store's items, removed ones too, newest change first. Review round 1, I6: read down items_updated (the store's
 * index on updated_seq), so the read stops at limit + 1 matches, and a note is found by EXISTS through
 * item_history_item, stopping at its first match, never by gluing every note of every item.
 */
export function itemsQuery(f: Filter, now: Date): Query {
  const notes = { cond: "EXISTS (SELECT 1 FROM item_history h WHERE h.item_id = i.id AND h.text LIKE ? ESCAPE '\\')" };
  const w = where(f, now, 'i.updated_at', ['i.code', 'i.name', 'i.description', 'i.status', notes]);
  return {
    sql: `SELECT i.id AS id, i.code AS code, i.type AS type, i.name AS name, i.status AS status, i.updated_at AS at, i.created_at AS created, i.removed_at AS removed FROM items i WHERE ${w.sql} ORDER BY i.updated_seq DESC, i.id DESC LIMIT ?`,
    args: [...w.args, f.limit + 1],
  };
}

/** The store's runs, newest first (a text finds a run by its name). */
export function runsQuery(f: Filter, now: Date): Query {
  const w = where(f, now, 'started', ['run', 'router']);
  return { sql: `SELECT run, router, started AS at FROM runs WHERE ${w.sql} ORDER BY rowid DESC LIMIT ?`, args: [...w.args, f.limit + 1] };
}

/** The record's answers, newest first. */
export function answersQuery(f: Filter, now: Date): Query {
  const w = where(f, now, 'at', ['item', 'action', 'choice', 'text', 'why']);
  return { sql: `SELECT * FROM answers WHERE ${w.sql} ORDER BY seq DESC LIMIT ?`, args: [...w.args, f.limit + 1] };
}

/** The record's presses, newest first. */
export function pressesQuery(f: Filter, now: Date): Query {
  const w = where(f, now, 'at', ['item', 'action', 'kind', 'branch', 'line', 'why']);
  return { sql: `SELECT * FROM presses WHERE ${w.sql} ORDER BY seq DESC LIMIT ?`, args: [...w.args, f.limit + 1] };
}

/** The record's messages, newest first. */
export function messagesQuery(f: Filter, now: Date): Query {
  const w = where(f, now, 'at', ['id', 'text']);
  return { sql: `SELECT * FROM messages WHERE ${w.sql} ORDER BY n DESC LIMIT ?`, args: [...w.args, f.limit + 1] };
}
