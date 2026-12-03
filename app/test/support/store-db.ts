// A hand-made router store for the reader's tests that need a store no script would write (a link, another
// schema, thousands of rows, a row broken by hand): store.db with the tables of the E-APPHIST.W1 plan's
// details.store.schema, and a small writer that keeps the rows the way the script's transaction does (a change
// row for each change, router_state replaced, an items row with its badges and its changelog). It is a test
// double: the reader's tests against the real script are test/integration/router-log.test.ts and items-store.test.ts.
import { mkdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';

/** The store's tables and indexes, as the script's DDL has them (test/integration/items-store.test.ts compares the two). */
export const SCHEMA = `
CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE runs(run TEXT PRIMARY KEY, router TEXT NOT NULL, started TEXT NOT NULL);
CREATE TABLE changes(seq INTEGER PRIMARY KEY AUTOINCREMENT, run TEXT NOT NULL REFERENCES runs(run), n INTEGER NOT NULL,
  at TEXT NOT NULL, op TEXT NOT NULL, code TEXT, key TEXT, line TEXT NOT NULL);
CREATE TABLE items(id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE, type TEXT NOT NULL CHECK (type IN ('epic','wu','step','notice')),
  parent_id INTEGER REFERENCES items(id), path TEXT NOT NULL, name TEXT NOT NULL, description TEXT NOT NULL, status TEXT NOT NULL,
  needs_user INTEGER NOT NULL CHECK (needs_user IN (0,1)), links TEXT NOT NULL, actions TEXT NOT NULL, deps TEXT NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, removed_at TEXT,
  created_seq INTEGER NOT NULL REFERENCES changes(seq), updated_seq INTEGER NOT NULL REFERENCES changes(seq));
CREATE TABLE item_badges(item_id INTEGER NOT NULL REFERENCES items(id), text TEXT NOT NULL, tone TEXT NOT NULL, pos INTEGER NOT NULL, PRIMARY KEY (item_id, text));
CREATE TABLE item_history(id INTEGER PRIMARY KEY, item_id INTEGER NOT NULL REFERENCES items(id), seq INTEGER NOT NULL REFERENCES changes(seq),
  at TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('note','alert')), by TEXT NOT NULL, text TEXT NOT NULL);
CREATE TABLE item_changelog(id INTEGER PRIMARY KEY, item_id INTEGER NOT NULL REFERENCES items(id), seq INTEGER NOT NULL REFERENCES changes(seq), at TEXT NOT NULL, changes TEXT NOT NULL);
CREATE TABLE item_workers(item_id INTEGER NOT NULL REFERENCES items(id), worker TEXT NOT NULL, from_seq INTEGER NOT NULL REFERENCES changes(seq),
  to_seq INTEGER REFERENCES changes(seq), PRIMARY KEY (item_id, worker, from_seq));
CREATE TABLE router_state(one INTEGER PRIMARY KEY CHECK (one = 1), seq INTEGER NOT NULL REFERENCES changes(seq), run TEXT NOT NULL,
  n INTEGER NOT NULL, "values" TEXT NOT NULL, alerts TEXT NOT NULL, sync_since TEXT);
CREATE INDEX changes_code ON changes(code);
CREATE INDEX changes_run ON changes(run);
CREATE INDEX items_parent ON items(parent_id);
CREATE INDEX items_removed ON items(removed_at);
CREATE INDEX items_updated ON items(updated_seq);
CREATE INDEX item_history_item ON item_history(item_id);
CREATE INDEX item_history_kind_seq ON item_history(kind, seq);
CREATE INDEX item_changelog_item ON item_changelog(item_id);
CREATE INDEX item_workers_worker ON item_workers(worker);
INSERT INTO meta VALUES ('schema', '1');
`;

/** A run id as the script mints it. */
export const RUN = 'keel-t.20261202-100000.4242';

export class HandStore {
  readonly db: DatabaseSync;
  readonly file: string;
  run = RUN;
  n = 0;
  values: Record<string, unknown> = {};
  alerts: unknown[] = [];
  sync: string | null = null;
  private tick = 0;

  /** Makes <root>/.router/app/store.db with the schema; `schema` other than '1' writes that number into meta instead. */
  constructor(root: string, opts: { schema?: string } = {}) {
    const dir = path.join(root, '.router', 'app');
    mkdirSync(dir, { recursive: true });
    this.file = path.join(dir, 'store.db');
    this.db = new DatabaseSync(this.file);
    this.db.exec('PRAGMA synchronous = OFF');
    this.db.exec(SCHEMA);
    if (opts.schema !== undefined) this.db.prepare("UPDATE meta SET value = ? WHERE key = 'schema'").run(opts.schema);
  }

  close(): void {
    if (this.db.isOpen) this.db.close();
  }

  /** The next change's time: one second after the last, from a fixed day, so a test can judge silence. */
  at(): string {
    return new Date(Date.UTC(2026, 11, 2, 3, 0, 0) + this.tick++ * 1000).toISOString();
  }

  /** One change row with its line and the router_state row that holds it; the change's seq. */
  change(op: string, body: Record<string, unknown>, code: string | null = null, key: string | null = null, line?: string): number {
    this.n += 1;
    const at = this.at();
    const text = line ?? JSON.stringify({ run: this.run, n: this.n, at, op, ...body });
    this.db.exec('BEGIN IMMEDIATE');
    const seq = Number(this.db.prepare('INSERT INTO changes(run, n, at, op, code, key, line) VALUES (?, ?, ?, ?, ?, ?, ?)').run(this.run, this.n, at, op, code, key, text).lastInsertRowid);
    this.db
      .prepare('INSERT INTO router_state(one, seq, run, n, "values", alerts, sync_since) VALUES (1, ?, ?, ?, ?, ?, ?) ON CONFLICT(one) DO UPDATE SET seq = excluded.seq, run = excluded.run, n = excluded.n, "values" = excluded."values", alerts = excluded.alerts, sync_since = excluded.sync_since')
      .run(seq, this.run, this.n, JSON.stringify(this.values), JSON.stringify(this.alerts), this.sync);
    this.db.exec('COMMIT');
    return seq;
  }

  /** A new run: the values and alerts wiped, the sync mark set, the items left as they are. */
  start(run: string = RUN): number {
    this.run = run;
    this.n = 0;
    this.values = {};
    this.alerts = [];
    this.db.prepare('INSERT OR IGNORE INTO runs(run, router, started) VALUES (?, ?, ?)').run(run, 'keel-t', this.at());
    this.sync = this.at();
    return this.change('start', { name: 'keel-t' });
  }

  set(key: string, value: unknown): number {
    this.values = { ...this.values, [key]: value };
    return this.change('set', { key, value }, null, key);
  }

  del(key: string): number {
    const { [key]: _gone, ...rest } = this.values;
    this.values = rest;
    return this.change('del', { key }, null, key);
  }

  alert(value: { headline: string; lines: string[] }): number {
    this.alerts = [...this.alerts, { n: this.n + 1, at: this.at(), ...value }];
    return this.change('alert', { value }, null, null);
  }

  syncMark(value: 'begin' | 'end'): number {
    this.sync = value === 'begin' ? this.at() : null;
    return this.change('sync', { value });
  }

  /** An item/v2 draft put: the items row inserted or updated, its badges replaced, and an alert as a history row; the change's seq. */
  put(draft: Record<string, unknown>, parentCode: string | null = null): number {
    const code = draft.code as string;
    const seq = this.change('item', { id: code }, code);
    const at = this.at();
    const parent = parentCode === null ? null : (this.db.prepare('SELECT id FROM items WHERE code = ?').get(parentCode) as { id: number }).id;
    const description = (draft.description as string[]).join('\n');
    const fields = [draft.type, parent, '[]', draft.name, description, draft.status, draft['needs-user'] === true ? 1 : 0, JSON.stringify(draft.links), JSON.stringify(draft.actions), JSON.stringify(draft.deps ?? [])];
    const found = this.db.prepare('SELECT id FROM items WHERE code = ?').get(code) as { id: number } | undefined;
    let id: number;
    if (found === undefined) {
      id = Number(
        this.db
          .prepare('INSERT INTO items(code, type, parent_id, path, name, description, status, needs_user, links, actions, deps, created_at, updated_at, created_seq, updated_seq) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .run(code, ...(fields as never[]), at, at, seq, seq).lastInsertRowid,
      );
    } else {
      id = found.id;
      this.db
        .prepare('UPDATE items SET type = ?, parent_id = ?, path = ?, name = ?, description = ?, status = ?, needs_user = ?, links = ?, actions = ?, deps = ?, updated_at = ?, updated_seq = ?, removed_at = NULL WHERE id = ?')
        .run(...(fields as never[]), at, seq, id);
    }
    this.db.prepare('DELETE FROM item_badges WHERE item_id = ?').run(id);
    for (const [pos, b] of (draft.badges as Array<{ text: string; tone: string }>).entries()) this.db.prepare('INSERT INTO item_badges(item_id, text, tone, pos) VALUES (?, ?, ?, ?)').run(id, b.text, b.tone, pos);
    const alert = draft.alert as { headline: string; lines: string[] } | undefined;
    if (alert !== undefined) this.db.prepare("INSERT INTO item_history(item_id, seq, at, kind, by, text) VALUES (?, ?, ?, 'alert', 'router', ?)").run(id, seq, at, JSON.stringify(alert));
    return seq;
  }

  /** item del: removed_at set. */
  remove(code: string): number {
    const seq = this.change('item-del', { id: code }, code);
    this.db.prepare('UPDATE items SET removed_at = ?, updated_seq = ? WHERE code = ?').run(this.at(), seq, code);
    return seq;
  }
}
