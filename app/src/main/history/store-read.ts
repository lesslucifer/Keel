// The router's store as History reads it (E-APPHIST.W2): store.db in the project's main checkout, opened by the
// live reader's own open (reader/log.ts openStore: read-only, a 5 s busy timeout, no link followed) and its schema
// check, one read transaction per call, closed after. Nothing here writes the store.

import type { DatabaseSync } from 'node:sqlite';
import { checkSchema, openStore } from '../reader/log.ts';
import { NO_STAMP, type Stamp } from './record.ts';

/** What a read in the store found: its value, no store (no run yet), or why it was not read. */
export type StoreRead<T> = { kind: 'ok'; value: T } | { kind: 'missing' } | { kind: 'problem'; why: string };

/** Run `f` in one read transaction on the store under `root`, closing it after. */
export async function inStore<T>(root: string, f: (db: DatabaseSync) => T): Promise<StoreRead<T>> {
  const opened = await openStore(root);
  if (opened.kind !== 'ok') return opened;
  const { db } = opened;
  try {
    db.exec('BEGIN');
    try {
      checkSchema(db);
      return { kind: 'ok', value: f(db) };
    } finally {
      db.exec('COMMIT');
    }
  } catch (e) {
    return { kind: 'problem', why: e instanceof Error ? e.message : String(e) };
  } finally {
    db.close();
  }
}

/** The store's name: its first run, which a store made again does not share (W1 review round 1, I2). */
export function storeName(db: DatabaseSync): string {
  const run = (db.prepare('SELECT run FROM runs ORDER BY rowid LIMIT 1').get() as { run?: unknown } | undefined)?.run;
  return typeof run === 'string' ? run : '';
}

/** Where the item `code` stands in the store now, for a record row: the store's name, its row id and the change that last wrote it; NO_STAMP when it is not read. */
export async function stampOf(root: string, code: string): Promise<Stamp> {
  const r = await inStore(root, (db) => {
    const row = db.prepare('SELECT id, updated_seq FROM items WHERE code = ?').get(code) as { id?: unknown; updated_seq?: unknown } | undefined;
    const num = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) && v >= 1 ? v : null);
    return { store: storeName(db), item_id: num(row?.id), item_seq: num(row?.updated_seq) };
  });
  return r.kind === 'ok' ? r.value : NO_STAMP;
}
