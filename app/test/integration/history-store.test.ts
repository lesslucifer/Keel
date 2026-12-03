// E-APPHIST.W2, the app's record at its real boundary, a temp app folder: app.db made 0600 in the 0700 router
// folder with its schema; a link at the folder, app.db or its journal, or a record of another schema, refused with
// why and nothing written; a message, an answer refused whole when the record cannot be written (nothing sent goes
// unkept); the record read back by a new open; and the files before it (messages.jsonl, sent.json) never read and
// left byte for byte.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { AppRecord, closeRecords, INBOX_OPEN_SQL, recordAt, RECORD_FILE, RECORD_SCHEMA, RECORD_SQL, RecordError } from '../../src/main/history/record.ts';
import { RouterApp } from '../../src/main/router/app.ts';
import { routerFolder } from '../../src/main/router/args.ts';
import { MessageStore } from '../../src/main/router/messages.ts';
import { tempDir, mk } from '../support/fs.ts';
import { routerProject } from '../support/router.ts';

function folderIn(t: { after: (fn: () => void) => void }, name: string): { appDir: string; folder: string } {
  t.after(closeRecords);
  const appDir = mk(path.join(tempDir(t, name), 'Keel'));
  return { appDir, folder: path.join(appDir, 'router', 'abcdef012345') };
}

test('the record is made 0600 in a 0700 folder with its schema, and a new open reads back what was kept', (t) => {
  const { folder } = folderIn(t, 'record-make');
  const r = recordAt(folder);
  r.addMessage('one', '2026-12-03T09:00:00.000Z');
  const seq = r.addPress({ at: 'T', source: 'screen', store: '', item: 'result/E-X.W1@abcdef0', item_id: null, item_seq: null, action: 'sign', kind: 'sign', level: null, branch: 'wu/E-X/w1', tip: 'abcdef0', folder: null, line: null });
  r.endPress(seq, { state: 'done', exit: 0, ended: 'E', folder: '/w', line: 'keel mr confirm wu abcdef0' });
  assert.equal(statSync(folder).mode & 0o777, 0o700);
  assert.equal(statSync(path.join(folder, RECORD_FILE)).mode & 0o777, 0o600);
  closeRecords();
  const again = recordAt(folder);
  assert.deepEqual(again.messages().map((m) => m.text), ['one']);
  assert.deepEqual([again.press(seq)?.state, again.press(seq)?.exit, again.press(seq)?.folder, again.press(seq)?.line], ['done', 0, '/w', 'keel mr confirm wu abcdef0']);
  // The schema the drift test holds: the same tables as RECORD_SQL makes.
  const db = new DatabaseSync(path.join(folder, RECORD_FILE), { readOnly: true });
  const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as Array<{ name: string }>).map((x) => x.name);
  assert.equal((db.prepare("SELECT value FROM meta WHERE key = 'schema'").get() as { value: string }).value, RECORD_SCHEMA);
  db.close();
  assert.deepEqual(tables, [...RECORD_SQL.matchAll(/CREATE TABLE (\w+)\(/g)].map((m) => m[1]).sort());
});

test('a link at the folder, its parent, app.db or its journal is refused with why, and nothing is written there', (t) => {
  const { appDir, folder } = folderIn(t, 'record-links');
  const elsewhere = mk(path.join(path.dirname(appDir), 'elsewhere'));
  mk(path.dirname(folder));
  symlinkSync(elsewhere, folder);
  assert.throws(() => AppRecord.open(folder), (e: unknown) => e instanceof RecordError && /abcdef012345 is a link/.test(e.message));
  rmSync(folder);
  mk(folder);
  symlinkSync(path.join(elsewhere, 'x.db'), path.join(folder, RECORD_FILE));
  assert.throws(() => AppRecord.open(folder), (e: unknown) => e instanceof RecordError && /app\.db is a link/.test(e.message));
  rmSync(path.join(folder, RECORD_FILE));
  symlinkSync(path.join(elsewhere, 'j'), path.join(folder, `${RECORD_FILE}-journal`));
  assert.throws(() => AppRecord.open(folder), (e: unknown) => e instanceof RecordError && /app\.db-journal is a link/.test(e.message));
  assert.equal(existsSync(path.join(elsewhere, 'x.db')), false, 'nothing written through a link');
  const other = folderIn(t, 'record-parent');
  const realRouter = mk(path.join(path.dirname(other.appDir), 'real-router'));
  symlinkSync(realRouter, path.join(other.appDir, 'router'));
  assert.throws(() => AppRecord.open(other.folder), (e: unknown) => e instanceof RecordError && /router is a link/.test(e.message));
});

test('a record of another schema is never written: every write refused with its number', (t) => {
  const { folder } = folderIn(t, 'record-schema');
  mk(folder);
  const db = new DatabaseSync(path.join(folder, RECORD_FILE));
  db.exec("CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT NOT NULL); INSERT INTO meta VALUES ('schema', '2');");
  db.close();
  const before = readFileSync(path.join(folder, RECORD_FILE));
  assert.throws(() => AppRecord.open(folder), (e: unknown) => e instanceof RecordError && e.message === 'app.db is of schema 2, not 1: the record is not written');
  assert.deepEqual(readFileSync(path.join(folder, RECORD_FILE)), before);
  const notOurs = folderIn(t, 'record-not-ours');
  mk(notOurs.folder);
  writeFileSync(path.join(notOurs.folder, RECORD_FILE), 'not a database at all, just text that is long enough to be read as a header');
  assert.throws(() => AppRecord.open(notOurs.folder), RecordError);
});

test('review round 1, B1: a record in WAL mode or holding tables but no schema is refused before sqlite writes a byte', (t) => {
  const { folder } = folderIn(t, 'record-wal');
  const maker = mk(path.join(path.dirname(folder), 'maker'));
  // A schema-2 record in WAL mode, its meta row only in the -wal: copied while its writer is open, so the -wal stays.
  const w = new DatabaseSync(path.join(maker, RECORD_FILE));
  w.exec("PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0; CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT NOT NULL); INSERT INTO meta VALUES ('schema', '2');");
  mk(folder);
  copyFileSync(path.join(maker, RECORD_FILE), path.join(folder, RECORD_FILE));
  copyFileSync(path.join(maker, `${RECORD_FILE}-wal`), path.join(folder, `${RECORD_FILE}-wal`));
  w.close();
  const snap = () => readdirSync(folder).sort().map((f) => [f, readFileSync(path.join(folder, f)).toString('base64')]);
  const before = snap();
  assert.throws(() => AppRecord.open(folder), (e: unknown) => e instanceof RecordError && /app\.db-wal stands beside it/.test(e.message));
  assert.deepEqual(snap(), before, 'app.db and its -wal byte for byte, no -shm made');
  // With its -wal gone, the header alone says WAL.
  rmSync(path.join(folder, `${RECORD_FILE}-wal`));
  const header = snap();
  assert.throws(() => AppRecord.open(folder), (e: unknown) => e instanceof RecordError && /app\.db is in WAL mode/.test(e.message));
  assert.deepEqual(snap(), header);
  // A database of another's tables and no meta is never given the record's schema.
  const other = folderIn(t, 'record-foreign');
  mk(other.folder);
  const f = new DatabaseSync(path.join(other.folder, RECORD_FILE));
  f.exec('CREATE TABLE notes(x TEXT); INSERT INTO notes VALUES (1);');
  f.close();
  const foreign = readFileSync(path.join(other.folder, RECORD_FILE));
  assert.throws(() => AppRecord.open(other.folder), (e: unknown) => e instanceof RecordError && /holds tables but no schema/.test(e.message));
  assert.deepEqual(readFileSync(path.join(other.folder, RECORD_FILE)), foreign);
});

test('review round 1, I4: the open inbox answers are found through answers_open, made on open in a record that predates it', (t) => {
  const { folder } = folderIn(t, 'record-index');
  recordAt(folder).addAnswer({ at: 'T', store: '', item: 'x', item_id: null, item_seq: null, action: 'a', choice: null, text: 't' });
  closeRecords();
  const raw = new DatabaseSync(path.join(folder, RECORD_FILE));
  raw.exec('DROP INDEX answers_open');
  raw.close();
  recordAt(folder);
  const db = new DatabaseSync(path.join(folder, RECORD_FILE), { readOnly: true });
  const plan = (db.prepare(`EXPLAIN QUERY PLAN ${INBOX_OPEN_SQL}`).all() as Array<{ detail: string }>).map((r) => r.detail).join(' | ');
  db.close();
  assert.match(plan, /USING (COVERING )?INDEX answers_open/, plan);
  assert.doesNotMatch(plan, /SCAN answers(?! USING)/, plan);
});

test('nothing he sends goes unkept: with the record refused, a message and an answer are refused with why and nothing is sent', async (t) => {
  t.after(closeRecords);
  const dir = routerProject(t, 'record-refused');
  const appDir = mk(path.join(tempDir(t, 'record-refused-app'), 'Keel'));
  const folder = routerFolder(appDir, realpathSync(dir));
  mk(folder);
  const db = new DatabaseSync(path.join(folder, RECORD_FILE));
  db.exec("CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT NOT NULL); INSERT INTO meta VALUES ('schema', '9');");
  db.close();
  const app = new RouterApp({ appDir, claude: async () => '/nowhere/claude', env: () => ({}), hostCommand: ['/nowhere/node'], confirm: async () => true, ps: () => '' });
  const m = await app.message(dir, 'hello');
  assert.equal(m.ok, false);
  assert.match((m as { why: string }).why, /^the message could not be kept: app\.db is of schema 9, not 1/);
  assert.deepEqual(await app.answer(dir, { item: 'e-x-w1', action: 'plan', kind: 'choice', value: 'Approve' }), { done: false, why: 'app.db is of schema 9, not 1: the record is not written' });
  assert.deepEqual(await app.messages(dir).catch((e: Error) => e.message), 'app.db is of schema 9, not 1: the record is not written');
});

test('the files before the record are never read and stay byte for byte', async (t) => {
  const { appDir, folder } = folderIn(t, 'record-old');
  mk(folder);
  const oldMessages = `${JSON.stringify({ id: 'm7', at: '2026-11-30T10:00:00Z', text: 'old', sent: null, why: 'x', line: null, answered: null })}\n`;
  writeFileSync(path.join(folder, 'messages.jsonl'), oldMessages, { mode: 0o600 });
  const oldSent = JSON.stringify({ version: 1, marks: [{ project: 'p0a1b2c3d', item: 'plan/E-A.W1@abcdef0' }] });
  writeFileSync(path.join(appDir, 'sent.json'), oldSent);
  const store = new MessageStore(folder);
  assert.deepEqual(store.list(), [], 'the old message is not read');
  assert.equal((await store.add('new', 'T')).id, 'm1', 'its id is not counted');
  assert.equal(readFileSync(path.join(folder, 'messages.jsonl'), 'utf8'), oldMessages);
  assert.equal(readFileSync(path.join(appDir, 'sent.json'), 'utf8'), oldSent);
});
