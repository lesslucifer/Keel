// The router's store reader (E-APPHIST.W1; reader/log.ts): the change-row parser over seq and line (a row past
// the last seq applied, a seen one skipped, a jump in n read as a gap, an unknown op moving n and changing
// nothing, an item op reading the items table), the item row as the item/v2 body it holds, and RouterLog over a
// hand-made store.db (test/support/store-db.ts) - a store no script would write: a link, another schema, a file
// that is no database, thousands of rows, a row broken by hand. The real script's store is the integration tests'.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, lstatSync, mkdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ALERTS_KEPT, applyLine, BADGES_SQL, CHANGES_CAP, emptyFold, ITEM_ROWS_CAP, foldOfStore, followLines, historyAlert, itemOfRow, parseLine, readStore, RouterLog, SILENCE_MS, type Fold, type ItemRow, type Line } from '../../src/main/reader/log.ts';
import { buildLive, LIVE_CAPS, readItem } from '../../src/shared/live.ts';
import { alertKey } from '../../src/shared/live.ts';
import { alertOf, itemWhy } from '../../src/shared/live.ts';
import { mk, snapshot, tempDir } from '../support/fs.ts';
import { HandStore, RUN } from '../support/store-db.ts';

const AT = '2026-12-02T10:00:00+07:00';
const line = (n: number, over: Record<string, unknown> = {}, run = RUN): string => JSON.stringify({ run, n, at: AT, op: 'set', key: 'facts', value: { n }, ...over });
const parsed = (n: number, over: Record<string, unknown> = {}, run = RUN): Line => parseLine(line(n, over, run)) as Line;
const folded = (n: number, run: string | null = RUN): Fold => ({ ...emptyFold(), run, n, at: AT });

test('parseLine: every op the writer has, an unknown op as skip, an item op or sync as live, anything else not a line', () => {
  assert.equal(parsed(1, { op: 'start' }).op, 'start');
  assert.equal(parsed(2).op, 'set');
  assert.equal(parsed(3, { op: 'del', key: 'facts' }).op, 'del');
  assert.equal(parsed(4, { op: 'alert', value: { headline: 'h', lines: ['l'] } }).op, 'alert');
  for (const op of ['item', 'item-del', 'item-note', 'item-worker', 'sync']) assert.equal(parsed(5, { op }).op, 'live', op);
  // The watchdog's note changes nothing the app draws; a newer writer's op is skipped the same way.
  for (const op of ['note', 'newer-op']) assert.equal(parsed(6, { op }).op, 'skip', op);
  assert.equal(parsed(7, { key: 'newthing/x' }).op, 'skip', 'an unknown key');
  for (const bad of ['not json', '[]', '7', JSON.stringify({ run: 'bad run', n: 1, at: AT, op: 'start' }), JSON.stringify({ run: RUN, n: 0, at: AT, op: 'start' }), JSON.stringify({ run: RUN, n: 1, at: AT }), line(1, { op: 'alert', value: { headline: '' } })]) {
    assert.equal(parseLine(bad), null, bad);
  }
});

test('applyLine and followLines: a row past the last seq is applied, a seen one skipped, a jump in n is a gap, an unknown op moves n and changes nothing, an item op reads the items table', () => {
  const next = applyLine(folded(3), parsed(4));
  assert.deepEqual([next.needState, next.fold.n, next.fold.values], [false, 4, { facts: { n: 4 } }]);
  const seen = applyLine(next.fold, parsed(4, { value: 'other' }));
  assert.deepEqual([seen.needState, seen.fold.values], [false, { facts: { n: 4 } }], 'a number seen is skipped');
  assert.equal(applyLine(folded(3), parsed(3)).fold.n, 3);
  assert.equal(applyLine(folded(3), parsed(6)).needState, true, 'a jump in n is a gap');
  const skip = applyLine(folded(3), parsed(4, { op: 'newer-op' }));
  assert.deepEqual([skip.needState, skip.fold.n, skip.fold.values], [false, 4, {}], 'an unknown op moves n and changes nothing');
  assert.equal(applyLine(folded(3), parsed(4, { op: 'item' })).needState, true, 'an item op reads the items');
  assert.equal(applyLine(folded(3), parsed(4, { op: 'sync' })).needState, true);
  assert.equal(applyLine(folded(3), parsed(2, { op: 'item' })).needState, false, 'a seen item op reads nothing');
  assert.equal(applyLine(folded(3), parsed(4, {}, 'keel-t.20261202-110000.1')).needState, true, 'a new run reads the state');
  assert.equal(applyLine(emptyFold(), parsed(1, { op: 'start' })).needState, true, 'the first line reads the state');
  const run = followLines(folded(0), [parsed(1), parsed(2, { op: 'del', key: 'facts' }), parsed(3, { op: 'set', key: 'router', value: { name: 'k' } })]);
  assert.deepEqual([run.gap, run.fold.n, run.fold.values], [false, 3, { router: { name: 'k' } }]);
  const stops = followLines(folded(0), [parsed(1), parsed(2, { op: 'item' }), parsed(3)]);
  assert.deepEqual([stops.gap, stops.fold.n], [true, 1], 'following stops at the line that needs the state');
});

const ROW: ItemRow = { code: 'w1', type: 'wu', parent: 'e', name: 'W1', description: 'one\ntwo', status: 'building', needs_user: 1, links: '[]', actions: '[]', deps: '["w0"]', updated_at: AT, updated_seq: 9 };

test('itemOfRow: the item/v2 body a row holds - lines split, badges in order, the parent as its code, JSON columns parsed, deps for a wu, else only when it holds codes', () => {
  assert.deepEqual(itemOfRow(ROW, [{ text: 'b', tone: 'info' }, { text: 'a', tone: 'neutral' }]), {
    schema: 'item/v2',
    code: 'w1',
    type: 'wu',
    parent: 'e',
    name: 'W1',
    description: ['one', 'two'],
    status: 'building',
    badges: [{ text: 'b', tone: 'info' }, { text: 'a', tone: 'neutral' }],
    links: [],
    actions: [],
    'needs-user': true,
    deps: ['w0'],
  });
  const plain = itemOfRow({ ...ROW, type: 'notice', parent: null, description: '', deps: '[]', needs_user: 0 }, []);
  assert.deepEqual(itemOfRow({ ...ROW, deps: '[]' }, []).deps, [], 'a wu always holds its list');
  assert.deepEqual([plain.description, 'parent' in plain, 'deps' in plain, plain['needs-user']], [[], false, false, false]);
  assert.ok(readItem(itemOfRow(ROW, []), 'w1').ok);
  // A column broken by hand stays what it is, which no item check takes: one problem line, never a half-drawn item.
  for (const broken of [{ links: 'not json' }, { actions: '{' }, { deps: '"x"' }, { status: 'bogus' }, { needs_user: 5 }, { name: '' }, { type: 'epic' }]) {
    const r = readItem(itemOfRow({ ...ROW, ...broken }, []), 'w1');
    assert.equal(r.ok, false, JSON.stringify(broken));
  }
});

test('historyAlert takes the alert text the script writes ({headline, lines}) and nothing else', () => {
  assert.deepEqual(historyAlert('{"headline":"h","lines":["a","b"]}'), { headline: 'h', lines: ['a', 'b'] });
  for (const bad of ['', 'x', '[]', '{"headline":"h"}', '{"headline":"h","lines":[]}', '{"headline":"h","lines":["a","b","c"]}', '{"headline":"h","lines":["a"],"wu":"E-A.W1"}', `{"headline":"${'h'.repeat(81)}","lines":["a"]}`]) {
    assert.equal(historyAlert(bad), null, bad);
  }
});

test("historyAlert is itemWhy's alert rule, not a copy of it (epic review round 1, I6): every value the item check takes is an alert the history keeps, and every one it refuses is not", () => {
  // The one item/v2 draft that differs only in its alert: itemWhy accepts it exactly when the alert is one.
  const draft = (alert: unknown) => ({ schema: 'item/v2', code: 'one', type: 'notice', name: 'N', description: [], status: 'planning', badges: [], links: [], actions: [], 'needs-user': false, alert });
  for (const alert of [
    { headline: 'h', lines: ['a'] },
    { headline: 'h', lines: ['a', 'b'] },
    { headline: 'h', lines: [] },
    { headline: 'h' },
    { lines: ['a'] },
    { headline: '', lines: ['a'] },
    { headline: 'h', lines: [''] },
    { headline: 'h', lines: ['a', 'b', 'c'] },
    { headline: 'h'.repeat(LIVE_CAPS.headline), lines: ['a'.repeat(LIVE_CAPS.alertLine)] },
    { headline: 'h'.repeat(LIVE_CAPS.headline + 1), lines: ['a'] },
    { headline: 'h', lines: ['a'.repeat(LIVE_CAPS.alertLine + 1)] },
    { headline: 'h', lines: ['a'], wu: 'E-A.W1' },
    { headline: 'h', lines: ['a'], link: 'keel://x' },
    'an alert',
    [],
    null,
  ]) {
    const taken = itemWhy(draft(alert), 'one') === null;
    const kept = historyAlert(JSON.stringify(alert)) !== null;
    assert.equal(kept, taken, JSON.stringify(alert));
    // The one rule itself: what it takes, it gives back as the same {headline, lines}.
    assert.deepEqual(alertOf(alert), taken ? { headline: (alert as { headline: string }).headline, lines: (alert as { lines: string[] }).lines } : null, JSON.stringify(alert));
  }
});

test('foldOfStore: the router_state row as the fold - unknown keys and bad alerts dropped, the items and the sync mark carried', () => {
  const state = { seq: 5, run: RUN, n: 3, values: JSON.stringify({ router: { a: 1 }, 'newthing/x': 1, facts: null }), alerts: JSON.stringify([{ n: 2, at: AT, headline: 'h', lines: ['l'] }, { n: 3, at: AT, headline: '' }]), sync_since: AT };
  const f = foldOfStore(state, AT, { a: { n: 1, at: AT, item: {} } });
  assert.deepEqual(f, { run: RUN, n: 3, at: AT, values: { router: { a: 1 } }, alerts: [{ n: 2, at: AT, headline: 'h', lines: ['l'] }], items: { a: { n: 1, at: AT, item: {} } }, total: 1, sync: AT });
  assert.deepEqual(foldOfStore({ ...state, values: 'x', alerts: 'y', sync_since: null }, null, {}).values, {});
});

// ---- RouterLog over a hand-made store ----

const project = (t: { after: (fn: () => void) => void }) => mk(path.join(tempDir(t, 'router-log-unit'), 'proj'));
const draft = (code: string, over: Record<string, unknown> = {}): Record<string, unknown> => ({ schema: 'item/v2', code, type: 'notice', name: `Item ${code}`, description: [], status: 'planning', badges: [], links: [], actions: [], 'needs-user': false, ...over });

test('no store.db is no run, and no problem; an empty file (the writer\'s first transaction) is the same', async (t) => {
  const dir = project(t);
  const log = new RouterLog({ root: dir });
  assert.equal(await log.refresh(), false);
  assert.deepEqual(log.view(), { run: null, n: 0, values: {}, heard: false, lastAt: null, problem: null });
  assert.equal(await readStore(dir), null);
  mkdirSync(path.join(dir, '.router', 'app'), { recursive: true });
  writeFileSync(path.join(dir, '.router', 'app', 'store.db'), '');
  await log.refresh();
  assert.deepEqual(log.view(), { run: null, n: 0, values: {}, heard: false, lastAt: null, problem: null });
});

test('the first read takes the state and the items; the next rows are followed with no read of either; a delete and an item op read them again', async (t) => {
  const dir = project(t);
  const s = new HandStore(dir);
  t.after(() => s.close());
  s.start();
  s.set('router', { name: 'keel-t' });
  s.put(draft('one', { badges: [{ text: 'b', tone: 'info' }], description: ['a', 'b'] }));
  const log = new RouterLog({ root: dir });
  assert.equal(await log.refresh(), true);
  assert.equal(log.stats.stateReads, 1);
  assert.deepEqual([log.view().run, log.view().n, log.view().values], [RUN, 3, { router: { name: 'keel-t' } }]);
  assert.deepEqual(Object.keys(log.live().items), ['one']);
  assert.deepEqual(log.live().sync, s.sync);
  const one = log.live().items.one as { n: number; item: unknown };
  assert.deepEqual(one.item, draft('one', { badges: [{ text: 'b', tone: 'info' }], description: ['a', 'b'] }));
  assert.equal(await log.refresh(), false, 'nothing new: no change');
  s.set('facts', { a: 1 });
  s.del('router');
  assert.equal(await log.refresh(), true);
  assert.deepEqual([log.view().n, log.view().values], [5, { facts: { a: 1 } }]);
  assert.equal(log.stats.stateReads, 1, 'set and del lines read neither the state nor the items');
  s.put(draft('two'));
  s.syncMark('end');
  await log.refresh();
  assert.equal(log.stats.stateReads, 2, 'an item op reads them once, the sync mark with it');
  assert.deepEqual(Object.keys(log.live().items).sort(), ['one', 'two']);
  assert.equal(log.live().sync, null);
  s.remove('two');
  await log.refresh();
  assert.deepEqual(Object.keys(log.live().items), ['one'], 'removed_at set: off Items');
  s.put(draft('two', { name: 'Back' }));
  await log.refresh();
  assert.equal(((log.live().items.two as { item: { name: string } }).item).name, 'Back', 'a put clears it');
});

test('a new run drops every router value; a gap (a row missing) reads the state once and lands on it; an unknown op moves n and changes nothing', async (t) => {
  const dir = project(t);
  const s = new HandStore(dir);
  t.after(() => s.close());
  s.start();
  s.set('router', { a: 1 });
  s.alert({ headline: 'h', lines: ['l'] });
  const log = new RouterLog({ root: dir });
  await log.refresh();
  assert.equal(log.alerts().length, 1);
  s.start('keel-t.20261202-120000.7');
  assert.equal(await log.refresh(), true);
  assert.deepEqual([log.view().run, log.view().values, log.alerts()], ['keel-t.20261202-120000.7', {}, []]);
  const reads = log.stats.stateReads;
  s.change('newer-op', {});
  await log.refresh();
  assert.equal(log.view().n, 2);
  assert.equal(log.stats.stateReads, reads, 'an unknown op reads nothing');
  // A gap: n jumps by two (a change row lost), so the state is read once and the reader lands on it.
  s.n += 1;
  s.set('facts', { a: 2 });
  await log.refresh();
  assert.equal(log.stats.stateReads, reads + 1);
  assert.deepEqual([log.view().n, log.view().values], [4, { facts: { a: 2 } }]);
});

test('heard: 15 minutes after the newest change the router is not heard; a new change clears it', async (t) => {
  const dir = project(t);
  const s = new HandStore(dir);
  t.after(() => s.close());
  s.start();
  let now = 0;
  const log = new RouterLog({ root: dir, now: () => now });
  await log.refresh();
  const at = Date.parse(log.view().lastAt as string);
  now = at + SILENCE_MS - 1;
  assert.equal(log.view().heard, true);
  now = at + SILENCE_MS;
  assert.equal(log.view().heard, false);
  s.set('router', { a: 1 });
  await log.refresh();
  now = Date.parse(log.view().lastAt as string) + 1000;
  assert.equal(log.view().heard, true);
});

test('more rows than one read takes (the writer keeps them all: 2,100 changes) are all read, a full batch followed by another read, the state read once', async (t) => {
  const dir = project(t);
  const s = new HandStore(dir);
  t.after(() => s.close());
  s.start();
  const log = new RouterLog({ root: dir });
  await log.refresh();
  assert.equal(log.stats.stateReads, 1);
  for (let i = 0; i < CHANGES_CAP + 100; i++) s.set('facts', { i });
  assert.equal(await log.refresh(), true);
  assert.deepEqual([log.view().n, log.view().values], [CHANGES_CAP + 101, { facts: { i: CHANGES_CAP + 99 } }]);
  assert.equal(log.stats.stateReads, 1, 'set lines are followed, not read');
  // A store made again with fewer changes (moved aside) is read whole.
  s.close();
  renameSync(s.file, `${s.file}.old`);
  const fresh = new HandStore(dir);
  t.after(() => fresh.close());
  fresh.start('keel-t.20261202-130000.9');
  fresh.set('router', { again: true });
  await log.refresh();
  assert.deepEqual([log.view().run, log.view().values], ['keel-t.20261202-130000.9', { router: { again: true } }]);
});

test('an alert history row past the last seq is one item alert, a seen one none; a first read takes the newest ALERTS_KEPT; an alert is never on the item', async (t) => {
  const dir = project(t);
  const s = new HandStore(dir);
  t.after(() => s.close());
  s.start();
  for (let i = 0; i < ALERTS_KEPT + 5; i++) s.put(draft(`a${i}`, { alert: { headline: `h${i}`, lines: ['l'] } }));
  const log = new RouterLog({ root: dir });
  await log.refresh();
  const first = log.itemAlertRows();
  assert.equal(first.length, ALERTS_KEPT, 'the newest ones');
  assert.equal(first.at(-1)?.code, `a${ALERTS_KEPT + 4}`);
  assert.deepEqual(Object.keys(first[0] as object).sort(), ['at', 'code', 'headline', 'lines', 'seq', 'store']);
  // review round 1, I2: each alert names its store by the store's first run, so a store made again is another store
  assert.equal(first[0]?.store, RUN);
  await log.refresh();
  assert.deepEqual(log.itemAlertRows(), first, 'a seen one is not raised again');
  s.put(draft('late', { alert: { headline: 'Late', lines: ['one', 'two'] } }));
  await log.refresh();
  const rows = log.itemAlertRows();
  assert.equal(rows.length, ALERTS_KEPT + 1);
  const last = rows.at(-1);
  assert.deepEqual([last?.code, last?.headline, last?.lines], ['late', 'Late', ['one', 'two']]);
  assert.equal(new Set(rows.map((r) => alertKey(r, 'p'))).size, rows.length, 'one key each');
  const stored = log.live().items.late as { item: Record<string, unknown> };
  assert.equal('alert' in stored.item, false);
  // A put with no alert, or the same item put again, adds none.
  s.put(draft('late'));
  await log.refresh();
  assert.equal(log.itemAlertRows().length, ALERTS_KEPT + 1);
});

test('a store of another schema, a file that is no database, a link at .router/app, store.db or store.db-journal: no run, one problem line, nothing read', async (t) => {
  const reads = async (dir: string): Promise<{ run: string | null; problem: string | null }> => {
    const log = new RouterLog({ root: dir });
    await log.refresh();
    assert.equal(await readStore(dir), null);
    const { run, problem } = log.view();
    return { run, problem };
  };
  // Another schema.
  let dir = project(t);
  let s = new HandStore(dir, { schema: '2' });
  s.start();
  s.close();
  let r = await reads(dir);
  assert.equal(r.run, null);
  assert.match(r.problem ?? '', /schema 2/);
  // No database.
  dir = project(t);
  mk(path.join(dir, '.router', 'app'));
  writeFileSync(path.join(dir, '.router', 'app', 'store.db'), 'this is not a database file at all, but longer than a header would be');
  r = await reads(dir);
  assert.equal(r.run, null);
  assert.match(r.problem ?? '', /store\.db/);
  // A database that is not the router's.
  dir = project(t);
  s = new HandStore(dir);
  s.db.exec('DROP TABLE meta');
  s.close();
  assert.match((await reads(dir)).problem ?? '', /not the router's store/);
  // Links.
  const elsewhere = mk(path.join(path.dirname(dir), 'elsewhere'));
  const real = new HandStore(elsewhere);
  real.start();
  real.close();
  dir = project(t);
  mkdirSync(path.join(dir, '.router'));
  symlinkSync(path.join(elsewhere, '.router', 'app'), path.join(dir, '.router', 'app'));
  assert.match((await reads(dir)).problem ?? '', /\.router\/app is a link/);
  dir = project(t);
  mk(path.join(dir, '.router', 'app'));
  symlinkSync(path.join(elsewhere, '.router', 'app', 'store.db'), path.join(dir, '.router', 'app', 'store.db'));
  assert.match((await reads(dir)).problem ?? '', /store\.db is a link/);
  dir = project(t);
  s = new HandStore(dir);
  s.start();
  s.close();
  symlinkSync(path.join(elsewhere, 'nothing'), path.join(dir, '.router', 'app', 'store.db-journal'));
  assert.match((await reads(dir)).problem ?? '', /store\.db-journal is a link/);
  // review round 1's nit (log.ts:317): store.db-wal and store.db-shm too, as the writer refuses them
  for (const end of ['wal', 'shm']) {
    dir = project(t);
    s = new HandStore(dir);
    s.start();
    s.close();
    symlinkSync(path.join(elsewhere, 'nothing'), path.join(dir, '.router', 'app', `store.db-${end}`));
    assert.match((await reads(dir)).problem ?? '', new RegExp(`store\\.db-${end} is a link`));
  }
  dir = project(t);
  symlinkSync(elsewhere, path.join(dir, '.router'));
  assert.match((await reads(dir)).problem ?? '', /is a link/);
});

test('the reader opens store.db read-only and never writes: its bytes, mode and the folder are as they were; no journal is left; a problem clears when the file is right', async (t) => {
  const dir = project(t);
  const s = new HandStore(dir);
  s.start();
  s.put(draft('one'));
  s.alert({ headline: 'h', lines: ['l'] });
  s.close();
  chmodSync(path.join(dir, '.router', 'app', 'store.db'), 0o600);
  const file = path.join(dir, '.router', 'app', 'store.db');
  const bytes = readFileSync(file);
  const before = snapshot(dir);
  const mode = lstatSync(file).mode;
  const log = new RouterLog({ root: dir });
  await log.refresh();
  await readStore(dir);
  s.put; // the writer is closed: only the reader runs
  await log.refresh();
  assert.deepEqual(readFileSync(file), bytes);
  assert.equal(lstatSync(file).mode, mode);
  assert.deepEqual(snapshot(dir), before);
  // Read-only: a reader cannot write even by mistake - the same open refuses an UPDATE.
  const { DatabaseSync } = await import('node:sqlite');
  const ro = new DatabaseSync(file, { readOnly: true });
  assert.throws(() => ro.exec("UPDATE meta SET value = '9'"), /readonly/i);
  ro.close();
});

test('an items row broken by hand (an UPDATE, as no script would) is one problem line on the screen; the others and its child still draw', async (t) => {
  const dir = project(t);
  const s = new HandStore(dir);
  t.after(() => s.close());
  s.start();
  s.put(draft('good'));
  s.put(draft('bad'));
  s.put(draft('kid', { parent: 'bad' }), 'bad');
  s.put(draft('epic', { type: 'epic' }));
  s.put(draft('part', { type: 'wu', parent: 'epic' }), 'epic');
  s.db.prepare("UPDATE items SET status = 'bogus' WHERE code = 'bad'").run();
  s.db.prepare("UPDATE items SET links = 'not json' WHERE code = 'part'").run();
  s.set('router', { a: 1 });
  const log = new RouterLog({ root: dir });
  await log.refresh();
  const live = log.live();
  const v = buildLive(live.items, live.sync);
  assert.deepEqual(v.problems.map((p) => p.id).sort(), ['bad', 'part']);
  assert.match(v.problems.find((p) => p.id === 'bad')?.why ?? '', /^status must be one of planning\|to-read/);
  const by = Object.fromEntries(v.rows.map((r) => [r.id, r]));
  assert.equal(by.kid?.depth, 1);
  assert.ok(by.good?.item !== null && by.kid?.item !== null && by.epic?.item !== null);
});

test('readStore returns the router state and the items on Items, read once; null for no run', async (t) => {
  const dir = project(t);
  const s = new HandStore(dir);
  t.after(() => s.close());
  assert.equal(await readStore(dir), null);
  s.start();
  s.set('router', { a: 1 });
  s.put(draft('one'));
  s.put(draft('two'));
  s.remove('two');
  const fold = await readStore(dir);
  assert.deepEqual([fold?.run, fold?.n, fold?.values, Object.keys(fold?.items ?? {})], [RUN, 5, { router: { a: 1 } }, ['one']]);
});

test('past ITEM_ROWS_CAP items on Items (a hand-made store), the newest are read with only their badges, and the screen says how many the store holds (review round 1, I3, I4)', async (t) => {
  const dir = project(t);
  const s = new HandStore(dir);
  t.after(() => s.close());
  s.start();
  const count = ITEM_ROWS_CAP + 20;
  for (let i = 0; i < count; i++) s.put(draft(`i${i}`, { badges: [{ text: 'b', tone: 'info' }] }));
  const log = new RouterLog({ root: dir });
  await log.refresh();
  const live = log.live();
  const codes = Object.keys(live.items);
  assert.equal(codes.length, ITEM_ROWS_CAP);
  assert.ok(codes.includes(`i${count - 1}`) && !codes.includes('i0'), 'the oldest were kept');
  assert.equal(live.total, count);
  assert.deepEqual(((live.items[`i${count - 1}`] as { item: { badges: unknown } }).item.badges), [{ text: 'b', tone: 'info' }]);
  const view = buildLive(live.items, live.sync, undefined, live.total);
  assert.match(view.problems[0]?.why ?? '', new RegExp(`holds ${count} items, over the cap of ${LIVE_CAPS.items}: the ${count - LIVE_CAPS.items} older`));
  // the badge read is bounded to the rows read
  const badges = s.db.prepare(BADGES_SQL).all(ITEM_ROWS_CAP, ITEM_ROWS_CAP * LIVE_CAPS.badges) as Array<{ item_id: number }>;
  assert.equal(badges.length, ITEM_ROWS_CAP);
  const first = (s.db.prepare("SELECT id FROM items WHERE code = 'i0'").get() as { id: number }).id;
  assert.ok(badges.every((b) => b.item_id !== first), 'the badges of an item not read were read');
});
