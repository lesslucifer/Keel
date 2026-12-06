// The router's store at its real boundary: a temp project whose .router/app/store.db is written by the real
// scripts/router-app.sh (test/support/router.ts), read by the reader the app runs (E-APPHIST.W1).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, lstatSync, mkdirSync, readFileSync, symlinkSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { RouterLog, readStore, SILENCE_MS } from '../../src/main/reader/log.ts';
import { mk, snapshot } from '../support/fs.ts';
import { routerProject, routerApp, routerItem, bareItem, appDir, routerState as state, routerChanges, storeFile, withStore } from '../support/router.ts';

const project = (t: { after: (fn: () => void) => void }) => routerProject(t, 'router-log');

/** A started store with a stage, a worker, a question, an alert and a delete. */
function busyLog(dir: string): void {
  routerApp(dir, 'start', 'keel-1c');
  routerApp(dir, 'stage', 'E-APPLIST.W5', 'plan-to-read', 'abc1234');
  routerApp(dir, 'set', 'worker/e-applist-w5', '{"state":"busy","branch":"wu/E-APPLIST/w5-reader-watcher"}');
  routerApp(dir, 'set', 'question/merge-order', '{"headline":"Merge W5 first?","lines":["W6 builds on it."]}');
  routerApp(dir, 'alert', '{"headline":"Plan to read","lines":["E-APPLIST.W5"],"wu":"E-APPLIST.W5","link":"keel://wu/E-APPLIST.W5"}');
  routerApp(dir, 'set', 'router', '{"name":"keel-1c","state":"busy","workers":1}');
  routerApp(dir, 'del', 'question/merge-order');
}

test('the reader folds the real store to exactly the values and alerts router_state holds, and writes nothing', async (t) => {
  const dir = project(t);
  busyLog(dir);
  const before = snapshot(dir);
  const bytes = readFileSync(storeFile(dir));
  const log = new RouterLog({ root: dir });
  assert.equal(await log.refresh(), true);
  const s = state(dir);
  const v = log.view();
  assert.deepEqual({ run: v.run, n: v.n, values: v.values, lastAt: v.lastAt, problem: v.problem }, { run: s.run, n: s.n, values: s.values, lastAt: s.at, problem: null });
  assert.deepEqual(log.alerts(), s.alerts);
  assert.deepEqual(v.values['wu/E-APPLIST.W5/stage'], { stage: 'plan to read', tip: 'abc1234' });
  assert.equal(v.heard, true);
  assert.equal(await log.refresh(), false, 'nothing new: no change');
  assert.deepEqual(snapshot(dir), before);
  assert.deepEqual(readFileSync(storeFile(dir)), bytes, 'store.db is byte for byte what the writer left');
  assert.equal(existsSync(`${storeFile(dir)}-journal`) || existsSync(`${storeFile(dir)}-wal`) || existsSync(`${storeFile(dir)}-shm`), false, 'no journal, wal or shm file from a reader');
});

test('store.db is 0600 and is the only file the writer makes: no state.json, log.jsonl, wal or shm', (t) => {
  const dir = project(t);
  busyLog(dir);
  assert.equal(lstatSync(storeFile(dir)).mode & 0o777, 0o600);
  assert.deepEqual(readdirSync(appDir(dir)).filter((f) => !f.startsWith('.')).sort(), ['store.db']);
});

test('changes written after the first read are followed, one refresh each, with no read of the state or the items', async (t) => {
  const dir = project(t);
  routerApp(dir, 'start', 'keel-1c');
  const log = new RouterLog({ root: dir });
  await log.refresh();
  const reads = log.stats.stateReads;
  routerApp(dir, 'stage', 'E-APPLIST.W5', 'building');
  assert.equal(await log.refresh(), true);
  assert.deepEqual(log.view().values, { 'wu/E-APPLIST.W5/stage': { stage: 'building' } });
  routerApp(dir, 'del', 'wu/E-APPLIST.W5/stage');
  assert.equal(await log.refresh(), true);
  assert.deepEqual(log.view().values, {});
  assert.equal(log.view().n, state(dir).n);
  assert.equal(log.stats.stateReads, reads);
});

test('an app restart (a new reader on the same store) rebuilds the same view', async (t) => {
  const dir = project(t);
  busyLog(dir);
  const first = new RouterLog({ root: dir });
  await first.refresh();
  const again = new RouterLog({ root: dir });
  await again.refresh();
  assert.deepEqual(again.view(), first.view());
  assert.deepEqual(again.alerts(), first.alerts());
});

test('a router restart (start) is a new run: every router value is back at its default, the earlier runs\' rows are all kept', async (t) => {
  const dir = project(t);
  busyLog(dir);
  const log = new RouterLog({ root: dir });
  await log.refresh();
  const oldRun = log.view().run;
  const rows = routerChanges(dir).length;
  routerApp(dir, 'start', 'keel-1c');
  assert.equal(await log.refresh(), true);
  const v = log.view();
  assert.notEqual(v.run, oldRun);
  assert.equal(v.run, state(dir).run);
  assert.deepEqual(v.values, {});
  assert.deepEqual(log.alerts(), []);
  assert.equal(routerChanges(dir).length, rows + 1, 'no row of the first run is gone');
});

test('a missing number (a change row lost from the store) makes the reader read the state once, and it lands on the state', async (t) => {
  const dir = project(t);
  routerApp(dir, 'start', 'keel-1c');
  const log = new RouterLog({ root: dir });
  await log.refresh();
  const reads = log.stats.stateReads;
  routerApp(dir, 'set', 'facts', '{"a":1}');
  routerApp(dir, 'set', 'router', '{"name":"keel-1c"}');
  // As no script would: the facts row is deleted by hand.
  withStore(dir, (db) => db.exec("DELETE FROM changes WHERE key = 'facts'"), { write: true });
  assert.equal(await log.refresh(), true);
  assert.equal(log.stats.stateReads, reads + 1);
  assert.deepEqual(log.view().values, state(dir).values);
  assert.equal(log.view().n, state(dir).n);
});

test('alerts the writer takes at its caps in code points (an 80-emoji headline; a 200-character line with emoji) are folded, not lost', async (t) => {
  const dir = project(t);
  routerApp(dir, 'start', 'keel-1c');
  routerApp(dir, 'alert', JSON.stringify({ headline: '😀'.repeat(80), lines: ['l'] }));
  routerApp(dir, 'alert', JSON.stringify({ headline: 'h', lines: ['a'.repeat(190) + '😀'.repeat(10)] }));
  const log = new RouterLog({ root: dir });
  await log.refresh();
  assert.equal(state(dir).alerts.length, 2);
  assert.deepEqual(log.alerts(), state(dir).alerts);
});

test('a change row with an unknown op moves n and changes nothing: the state is not read for it', async (t) => {
  const dir = project(t);
  routerApp(dir, 'start', 'keel-1c');
  const log = new RouterLog({ root: dir });
  await log.refresh();
  const reads = log.stats.stateReads;
  const s = state(dir);
  withStore(
    dir,
    (db) => {
      const line = JSON.stringify({ run: s.run, n: s.n + 1, at: s.at, op: 'newer-op', key: 'newthing/x', value: 1 });
      const seq = Number(db.prepare('INSERT INTO changes(run, n, at, op, code, key, line) VALUES (?, ?, ?, ?, NULL, NULL, ?)').run(s.run, s.n + 1, s.at, 'newer-op', line).lastInsertRowid);
      db.prepare('UPDATE router_state SET seq = ?, n = ? WHERE one = 1').run(seq, s.n + 1);
    },
    { write: true },
  );
  await log.refresh();
  assert.deepEqual(log.view().values, {});
  assert.equal(log.view().n, s.n + 1);
  assert.equal(log.stats.stateReads, reads);
});

test('a note change (the watchdog\'s, on an item) moves n and changes nothing; a seen change row is never applied twice', async (t) => {
  const dir = project(t);
  routerApp(dir, 'start', 'keel-1c');
  routerItem(dir, bareItem('one'));
  routerApp(dir, 'sync', 'end');
  const log = new RouterLog({ root: dir });
  await log.refresh();
  const reads = log.stats.stateReads;
  routerApp(dir, 'note', 'one', 'watchdog', 'worker e-a-w1: busy');
  await log.refresh();
  assert.equal(log.view().n, state(dir).n);
  assert.equal(log.stats.stateReads, reads, 'a note changes nothing the app draws');
  routerApp(dir, 'set', 'facts', '{"a":1}');
  await log.refresh();
  const once = log.view();
  await log.refresh();
  assert.deepEqual(log.view(), once);
});

test('silence: 15 minutes after the newest change the router is not heard; a new change clears it', async (t) => {
  const dir = project(t);
  routerApp(dir, 'start', 'keel-1c');
  let now = 0;
  const log = new RouterLog({ root: dir, now: () => now });
  await log.refresh();
  const at = Date.parse(state(dir).at);
  now = at + SILENCE_MS - 1;
  assert.equal(log.view().heard, true);
  now = at + SILENCE_MS;
  assert.equal(log.view().heard, false);
  routerApp(dir, 'set', 'router', '{"name":"keel-1c"}');
  await log.refresh();
  now = Date.parse(state(dir).at) + 1000;
  assert.equal(log.view().heard, true);
});

test('no store.db yet is no run and no problem; a .router/app or store.db that is a link, or a store.db-journal that is, is no run and says why', async (t) => {
  const dir = project(t);
  const log = new RouterLog({ root: dir });
  await log.refresh();
  assert.deepEqual(log.view(), { run: null, n: 0, values: {}, heard: false, lastAt: null, problem: null });
  assert.equal(await readStore(dir), null);
  // A folder that is a link, holding a real store.
  const elsewhere = project(t);
  routerApp(elsewhere, 'start', 'keel-1c');
  mkdirSync(path.join(dir, '.router'));
  symlinkSync(appDir(elsewhere), appDir(dir));
  await log.refresh();
  const v = log.view();
  assert.deepEqual([v.run, v.values], [null, {}]);
  assert.match(v.problem ?? '', /link/);
  assert.equal(await readStore(dir), null);
  // The same through a link at .router, at store.db and at store.db-journal.
  const two = project(t);
  symlinkSync(path.join(elsewhere, '.router'), path.join(two, '.router'));
  const l2 = new RouterLog({ root: two });
  await l2.refresh();
  assert.match(l2.view().problem ?? '', /link/);
  const three = project(t);
  mk(appDir(three));
  symlinkSync(storeFile(elsewhere), storeFile(three));
  const l3 = new RouterLog({ root: three });
  await l3.refresh();
  assert.deepEqual([l3.view().run, l3.view().problem], [null, 'store.db is a link: not read']);
  assert.equal(await readStore(three), null);
  const four = project(t);
  routerApp(four, 'start', 'keel-1c');
  symlinkSync(path.join(elsewhere, 'x'), `${storeFile(four)}-journal`);
  const l4 = new RouterLog({ root: four });
  await l4.refresh();
  assert.deepEqual([l4.view().run, l4.view().problem], [null, 'store.db-journal is a link: not read']);
});

test('a store of another schema, or a file that is no database, is no run with a problem line, and is left as it is', async (t) => {
  const dir = project(t);
  routerApp(dir, 'start', 'keel-1c');
  withStore(dir, (db) => db.exec("UPDATE meta SET value = '2' WHERE key = 'schema'"), { write: true });
  chmodSync(storeFile(dir), 0o600);
  const bytes = readFileSync(storeFile(dir));
  const log = new RouterLog({ root: dir });
  await log.refresh();
  assert.equal(log.view().run, null);
  assert.match(log.view().problem ?? '', /schema 2/);
  assert.equal(await readStore(dir), null);
  assert.deepEqual(readFileSync(storeFile(dir)), bytes, 'left as it was');
  const other = project(t);
  mk(appDir(other));
  writeFileSync(storeFile(other), 'not a database, and longer than a database header would need to look like one');
  const l2 = new RouterLog({ root: other });
  await l2.refresh();
  assert.equal(l2.view().run, null);
  assert.match(l2.view().problem ?? '', /store\.db/);
  assert.equal(readFileSync(storeFile(other), 'utf8').startsWith('not a database'), true);
});

/** One item/v2 put and the sync mark. */
function put(dir: string, code: string, over: Record<string, unknown> = {}): void {
  routerItem(dir, bareItem(code, over));
}

test('item, item-del and sync changes leave the values and alerts as they were, and make the reader read the state and the items', async (t) => {
  const dir = project(t);
  busyLog(dir);
  const log = new RouterLog({ root: dir });
  await log.refresh();
  const values = log.view().values;
  const alerts = log.alerts();
  const reads = log.stats.stateReads;
  put(dir, 'p1', { name: 'Plan to read', status: 'to-read', 'needs-user': true });
  routerApp(dir, 'sync', 'end');
  routerApp(dir, 'item', 'del', 'p1');
  put(dir, 'p1', { name: 'Plan to read', status: 'to-read', 'needs-user': true });
  routerApp(dir, 'sync', 'begin');
  await log.refresh();
  assert.deepEqual(log.view().values, values);
  assert.deepEqual(log.alerts(), alerts);
  assert.equal(log.view().n, state(dir).n);
  // The first change that needed the items read them, and landed on a state that held the rest: one read.
  assert.equal(log.stats.stateReads, reads + 1);
  assert.deepEqual(Object.keys(log.live().items), ['p1']);
  assert.equal(log.live().sync, state(dir).sync_since);
  assert.notEqual(log.live().sync, null);
  const fresh = new RouterLog({ root: dir });
  await fresh.refresh();
  assert.deepEqual(fresh.view().values, values, 'a new reader on a store with items reads the same values');
  assert.deepEqual(fresh.alerts(), alerts);
  assert.equal(fresh.view().problem, null);
  assert.deepEqual(fresh.live(), log.live());
  // One at a time, each item op is read as it lands.
  put(dir, 'p2');
  await log.refresh();
  assert.deepEqual(Object.keys(log.live().items).sort(), ['p1', 'p2']);
  assert.equal(log.stats.stateReads, reads + 2);
});

test('readStore returns the router state and the items on Items (an item taken off Items is not among them), and the store is never changed by it', async (t) => {
  const dir = project(t);
  routerApp(dir, 'start', 'keel-1c');
  routerApp(dir, 'set', 'router', '{"name":"keel-1c"}');
  put(dir, 'one', { name: 'One', badges: [{ text: 'b', tone: 'info' }], description: ['a', 'b'] });
  put(dir, 'two');
  routerApp(dir, 'item', 'del', 'two');
  const bytes = readFileSync(storeFile(dir));
  const fold = await readStore(dir);
  assert.equal(fold?.run, state(dir).run);
  assert.deepEqual(fold?.values, { router: { name: 'keel-1c' } });
  assert.deepEqual(Object.keys(fold?.items ?? {}), ['one']);
  assert.deepEqual((fold?.items.one as { item: unknown }).item, bareItem('one', { name: 'One', badges: [{ text: 'b', tone: 'info' }], description: ['a', 'b'] }));
  assert.deepEqual(readFileSync(storeFile(dir)), bytes);
});

test('many changes by the real script are all kept in changes and all followed, with no read of the state (the 2,000-row batch is the unit test\'s)', async (t) => {
  const dir = project(t);
  routerApp(dir, 'start', 'keel-1c');
  const log = new RouterLog({ root: dir });
  await log.refresh();
  const reads = log.stats.stateReads;
  const script = path.join(dir, 'scripts', 'router-app.sh');
  const env = { PATH: process.env.PATH ?? '', HOME: dir, LANG: 'C' };
  for (let i = 0; i < 40; i++) execFileSync(script, ['set', 'facts', `{"i":${i}}`], { env, cwd: dir });
  await log.refresh();
  assert.equal(log.view().n, 41);
  assert.equal(routerChanges(dir).length, 41);
  assert.deepEqual(log.view().values, { facts: { i: 39 } });
  assert.equal(log.stats.stateReads, reads, 'set lines are followed, never read');
});
