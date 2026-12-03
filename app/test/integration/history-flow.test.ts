// E-APPHIST.W2, History at its real boundary: a temp main checkout whose store is written by the real
// scripts/router-app.sh, a temp app folder whose record the app's own code writes (RouterApp's answer, the press
// recorder, the message store), and History's reads (history/read.ts) over both - the plan's case: an epic, a part
// under it changed, noted, tied to a worker, answered, pressed, then merged and taken off Items, a router restart,
// and a second part depending on the first. store.db is only read: its bytes and time never change.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { RouterApp } from '../../src/main/router/app.ts';
import { routerFolder } from '../../src/main/router/args.ts';
import { MessageStore } from '../../src/main/router/messages.ts';
import { closeRecords } from '../../src/main/history/record.ts';
import { PressRecorder } from '../../src/main/history/presses.ts';
import { historyItem, historyLink, historyList, NEEDED_BY, RELATED_CAP, relatedSql } from '../../src/main/history/read.ts';
import { itemsQuery } from '../../src/main/history/filter.ts';
import { NO_ROUTER } from '../../src/shared/live.ts';
import type { HistoryKind, HistoryRange } from '../../src/shared/contract.ts';
import { tempDir, mk } from '../support/fs.ts';
import { bareItem, routerApp, routerItem, routerProject, storeFile, withStore } from '../support/router.ts';
import { handRecord } from '../support/record.ts';

const TIP = 'a'.repeat(40);
const ANSWER = { id: 'plan', label: 'Approve or change', level: 'predefined', kind: 'answer', prompt: 'Approve the plan?', choices: ['Approve', 'Change'], typed: true };

/** The plan's world: the store written by the real script, the record by the app's code; History's reads over both. */
async function world(t: { after: (fn: () => void) => void }) {
  t.after(closeRecords);
  const dir = routerProject(t, 'history');
  const real = realpathSync(dir);
  const appDir = mk(path.join(tempDir(t, 'history-app'), 'Keel'));
  const folder = routerFolder(appDir, real);
  // Files from before the record: never read, left as they are.
  mk(folder);
  writeFileSync(path.join(folder, 'messages.jsonl'), `${JSON.stringify({ id: 'm1', at: '2026-11-30T10:00:00Z', text: 'an old message', sent: null, why: 'x', line: null, answered: null })}\n`, { mode: 0o600 });
  writeFileSync(path.join(appDir, 'sent.json'), JSON.stringify({ version: 1, marks: [] }));
  const router = new RouterApp({ appDir, claude: async () => '/nowhere/claude', env: () => ({}), hostCommand: ['/nowhere/node'], confirm: async () => true, ps: () => '' });
  const presses = new PressRecorder({ appDir });
  routerApp(dir, 'start', 'keel-1c');
  routerItem(dir, bareItem('e-x', { type: 'epic', name: 'E-X · Keep the history', status: 'building' }));
  const w1 = { type: 'wu', parent: 'e-x', name: 'W1 · The store', status: 'to-read', deps: [], 'needs-user': true, actions: [ANSWER], links: [{ label: 'Plan', kind: 'doc', path: 'docs/work/w1-plan.html', tip: TIP }] };
  routerItem(dir, bareItem('e-x-w1', w1));
  // He answers it (no router runs: kept, not sent, with why), and writes a message.
  assert.deepEqual(await router.answer(dir, { item: 'e-x-w1', action: 'plan', kind: 'choice', value: 'Approve' }), { done: false, why: NO_ROUTER });
  await new MessageStore(folder).add('look at the slow test', new Date().toISOString());
  routerItem(dir, bareItem('e-x-w1', { ...w1, status: 'building', 'needs-user': false }));
  routerApp(dir, 'item', 'worker', 'e-x-w1', 'w1');
  routerApp(dir, 'note', 'e-x-w1', 'watchdog', 'w1 committed the reader');
  // He presses its merge (a run to its end).
  const h = await presses.start(dir, { source: 'item', item: 'e-x-w1', action: 'merge', kind: 'merge', level: 'predefined', branch: 'wu/E-X/w1-store', tip: 'abcdef0', folder: null, line: null });
  h.end({ state: 'done', exit: 0, folder: dir, line: 'git merge --no-ff wu/E-X/w1-store' });
  routerItem(dir, bareItem('e-x-w1', { ...w1, status: 'merged', 'needs-user': false }));
  routerApp(dir, 'item', 'del', 'e-x-w1');
  routerApp(dir, 'start', 'keel-1c');
  routerItem(dir, bareItem('e-x-w2', { type: 'wu', parent: 'e-x', name: 'W2 · History', status: 'building', deps: ['e-x-w1'] }));
  routerItem(dir, bareItem('reply-m1', { name: 'Reply', status: 'done', description: ['Looked: it was the cold cache.'] }));
  const filter = (range: HistoryRange, kind: HistoryKind, text: string | null = null, limit = 100) => ({ range, kind, text, limit });
  return { dir, real, appDir, folder, filter };
}

const fingerprint = (dir: string) => ({ hash: createHash('sha256').update(readFileSync(storeFile(dir))).digest('hex'), mtime: statSync(storeFile(dir)).mtimeMs });

test("History lists every item, the one taken off Items too, with the record's answer, press and message and both router starts; the store is never written", async (t) => {
  const w = await world(t);
  const before = fingerprint(w.dir);
  const all = await historyList(w.real, w.folder, w.filter('all', 'all'));
  assert.equal(all.problem, null);
  const items = all.rows.filter((r) => r.kind === 'item');
  assert.deepEqual(items.map((r) => [r.code, r.status, r.left]).sort(), [['e-x', 'building', false], ['e-x-w1', 'merged', true], ['e-x-w2', 'building', false], ['reply-m1', 'done', false]]);
  assert.match(items.find((r) => r.code === 'e-x-w1')?.text ?? '', /^Taken off Items at /);
  assert.equal(all.rows.filter((r) => r.kind === 'run').length, 2, 'both router starts');
  const answer = all.rows.find((r) => r.kind === 'answer');
  assert.equal(answer?.code, 'e-x-w1');
  assert.match(answer?.text ?? '', /You answered e-x-w1 plan: Approve \(not sent: The router is not running/);
  assert.match(all.rows.find((r) => r.kind === 'press')?.text ?? '', /You pressed merge on e-x-w1: Done, exit 0/);
  const messages = all.rows.filter((r) => r.kind === 'message');
  assert.deepEqual(messages.map((m) => m.text), ['You wrote to the router (m1): look at the slow test (not sent)'], 'only the message the record keeps: the old messages.jsonl is not read');
  assert.ok(!messages.some((m) => m.text.includes('an old message')));
  assert.equal(all.more, false);
  // Newest first.
  const times = all.rows.map((r) => Date.parse(r.at));
  assert.deepEqual(times, [...times].sort((a, b) => b - a));
  assert.deepEqual(fingerprint(w.dir), before, 'store.db is read, never written');
});

test('each filter narrows the list: a kind, a text (found literally), a range, a limit with more', async (t) => {
  const w = await world(t);
  const kinds = async (kind: HistoryKind) => [...new Set((await historyList(w.real, w.folder, w.filter('all', kind))).rows.map((r) => r.kind))];
  assert.deepEqual(await kinds('items'), ['item']);
  assert.deepEqual(await kinds('answers'), ['answer']);
  assert.deepEqual(await kinds('presses'), ['press']);
  assert.deepEqual(await kinds('messages'), ['message']);
  const store = await historyList(w.real, w.folder, w.filter('all', 'all', 'The store'));
  assert.deepEqual(store.rows.map((r) => [r.kind, r.code]), [['item', 'e-x-w1']], 'found by its name');
  const note = await historyList(w.real, w.folder, w.filter('all', 'items', 'committed the reader'));
  assert.deepEqual(note.rows.map((r) => r.code), ['e-x-w1'], 'an item is found by its history notes too');
  assert.deepEqual((await historyList(w.real, w.folder, w.filter('all', 'all', '100%'))).rows, [], 'a % is a character, not a wildcard');
  // An answer from 40 days back, kept by hand as an older record would hold it: the 30 days leave it out, all keeps it.
  handRecord(w.folder, "INSERT INTO answers(at, store, item, action, choice) VALUES (?, '', 'e-x-w0', 'plan', 'Approve')", new Date(Date.now() - 40 * 86_400_000).toISOString());
  assert.equal((await historyList(w.real, w.folder, w.filter('30d', 'answers'))).rows.length, 1);
  assert.equal((await historyList(w.real, w.folder, w.filter('all', 'answers'))).rows.length, 2);
  assert.equal((await historyList(w.real, w.folder, w.filter('today', 'items'))).rows.length, 4, 'every item was written today');
  const capped = await historyList(w.real, w.folder, w.filter('all', 'all', null, 3));
  assert.deepEqual([capped.rows.length, capped.more], [3, true]);
});

test("an item's page: its timeline from the store and the record in time order, its related items both ways, its links; the parent path from the epic", async (t) => {
  const w = await world(t);
  const before = fingerprint(w.dir);
  const one = await historyItem(w.real, w.folder, 'e-x-w1');
  assert.equal(one.found, true);
  assert.equal(one.unreadable, null);
  assert.deepEqual([one.type, one.name, one.status], ['wu', 'W1 · The store', 'merged']);
  assert.notEqual(one.left, null);
  assert.deepEqual(one.actions, ['Approve or change'], 'its actions as text only');
  assert.deepEqual(one.links.map((l) => l.label), ['Plan']);
  // The store's rows in their order and the record's in theirs, merged by the second (the store writes whole seconds).
  const store = ['came', 'changed', 'worker', 'note', 'changed', 'left', 'worker'];
  assert.deepEqual(one.timeline.filter((e) => store.includes(e.kind)).map((e) => e.kind), store);
  assert.deepEqual(one.timeline.filter((e) => e.by === 'you').map((e) => e.kind), ['answer', 'press']);
  const secs = one.timeline.map((e) => Math.floor(Date.parse(e.at) / 1000));
  assert.deepEqual(secs, [...secs].sort((a, b) => a - b), 'in time order');
  assert.ok(one.timeline.some((e) => e.kind === 'changed' && e.lines.includes('status: to-read → building')));
  assert.ok(one.timeline.some((e) => e.kind === 'changed' && e.lines.includes('status: building → merged')));
  assert.deepEqual(one.timeline.find((e) => e.kind === 'note'), { at: one.timeline.find((e) => e.kind === 'note')?.at, kind: 'note', by: 'watchdog', text: 'w1 committed the reader', lines: [] });
  assert.deepEqual(one.timeline.filter((e) => e.kind === 'worker').map((e) => e.text), ['Worker w1 took it', 'Worker w1 left it'], 'the restart ended the tie');
  assert.deepEqual(one.related, [
    { code: 'e-x', name: 'E-X · Keep the history', status: 'building', left: false, how: 'parent' },
    { code: 'e-x-w2', name: 'W2 · History', status: 'building', left: false, how: 'needed by' },
  ]);
  const two = await historyItem(w.real, w.folder, 'e-x-w2');
  assert.deepEqual(two.related.map((r) => [r.how, r.code, r.left]), [['parent', 'e-x', false], ['depends on', 'e-x-w1', true]]);
  const epic = await historyItem(w.real, w.folder, 'e-x');
  assert.deepEqual(epic.related.map((r) => [r.how, r.code]), [['child', 'e-x-w1'], ['child', 'e-x-w2']]);
  // A reply-m<n> item names the message it answers.
  assert.equal((await historyItem(w.real, w.folder, 'reply-m1')).message?.text, 'look at the slow test');
  assert.deepEqual(await historyLink(w.real, 'e-x-w1', 0), { kind: 'doc', path: 'docs/work/w1-plan.html', tip: TIP });
  assert.deepEqual(await historyLink(w.real, 'e-x-w1', 3), { why: 'that item has no such link' });
  const none = await historyItem(w.real, w.folder, 'e-x-w9');
  assert.deepEqual([none.found, none.why], [false, 'the store holds no item e-x-w9']);
  assert.deepEqual(fingerprint(w.dir), before, 'store.db is read, never written');
});

test('an old item the check no longer reads is shown as plain text with why, never hidden, and opens no link', async (t) => {
  const w = await world(t);
  // A row as a newer or broken writer could leave it: a status the app does not know.
  withStore(w.dir, (db) => db.prepare("UPDATE items SET status = 'archived' WHERE code = 'e-x-w1'").run(), { write: true });
  const one = await historyItem(w.real, w.folder, 'e-x-w1');
  assert.equal(one.found, true);
  assert.match(one.unreadable ?? '', /status must be one of/);
  assert.deepEqual([one.name, one.status, one.links, one.actions], ['W1 · The store', 'archived', [], []]);
  assert.ok(one.timeline.length > 0, 'its timeline still shows');
  assert.ok((await historyList(w.real, w.folder, w.filter('all', 'items'))).rows.some((r) => r.code === 'e-x-w1'), 'still listed');
  assert.match((await historyLink(w.real, 'e-x-w1', 0) as { why: string }).why, /^the item does not read: /);
});

test('no store yet: the list says nothing of items and still shows the record; an item says why', async (t) => {
  t.after(closeRecords);
  const dir = routerProject(t, 'history-none');
  const real = realpathSync(dir);
  const folder = routerFolder(mk(path.join(tempDir(t, 'history-none-app'), 'Keel')), real);
  await new MessageStore(folder).add('hello', new Date().toISOString());
  const list = await historyList(real, folder, { range: 'all', kind: 'all', text: null, limit: 100 });
  assert.deepEqual([list.problem, list.rows.map((r) => r.kind)], [null, ['message']]);
  assert.deepEqual((await historyItem(real, folder, 'e-x')).why, 'the router has kept no store yet');
});

test('review round 1, B2: a store row whose deps is not JSON never makes an item not found; it is passed over as naming none', async (t) => {
  const w = await world(t);
  withStore(w.dir, (db) => db.prepare("UPDATE items SET deps = 'not json' WHERE code = 'e-x-w2'").run(), { write: true });
  const one = await historyItem(w.real, w.folder, 'e-x-w1');
  assert.deepEqual([one.found, one.why], [true, null]);
  assert.deepEqual(one.related.map((r) => [r.how, r.code]), [['parent', 'e-x']], 'w2 no longer reads as naming it');
  const two = await historyItem(w.real, w.folder, 'e-x-w2');
  assert.deepEqual([two.found, two.related.map((r) => [r.how, r.code])], [true, [['parent', 'e-x']]]);
});

test('review round 1, I2: related items come in id order, each kind cut at its cap, and the cut is said', async (t) => {
  const w = await world(t);
  const small = await historyItem(w.real, w.folder, 'e-x');
  assert.equal(small.relatedCut, false);
  withStore(
    w.dir,
    (db) => {
      const { id, seq } = db.prepare("SELECT id, (SELECT max(seq) FROM changes) AS seq FROM items WHERE code = 'e-x'").get() as { id: number; seq: number };
      const add = db.prepare("INSERT INTO items(code, type, parent_id, path, name, description, status, needs_user, links, actions, deps, created_at, updated_at, created_seq, updated_seq) VALUES (?, 'wu', ?, ?, ?, '', 'building', 0, '[]', '[]', '[]', '2026-12-03T09:00:00Z', '2026-12-03T09:00:00Z', ?, ?)");
      for (let i = 0; i < RELATED_CAP + 5; i++) add.run(`e-x-z${i}`, id, JSON.stringify([id]), `Z${i}`, seq, seq);
    },
    { write: true },
  );
  const epic = await historyItem(w.real, w.folder, 'e-x');
  assert.equal(epic.relatedCut, true);
  const kids = epic.related.filter((r) => r.how === 'child').map((r) => r.code);
  assert.equal(kids.length, RELATED_CAP);
  assert.deepEqual(kids.slice(0, 3), ['e-x-w1', 'e-x-w2', 'e-x-z0'], 'the oldest first, by id');
  assert.equal(kids.at(-1), `e-x-z${RELATED_CAP - 3}`);
});

test('review round 1, I3, I6: who needs an item is found through items_parent, and the list reads down items_updated with notes found by EXISTS', async (t) => {
  const w = await world(t);
  const plan = (sql: string) => withStore(w.dir, (db) => (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...sql.split('?').slice(1).map(() => 1)) as Array<{ detail: string }>).map((r) => r.detail));
  const needed = plan(relatedSql(NEEDED_BY));
  assert.ok(needed.some((d) => /SEARCH items USING INDEX items_parent/.test(d)), needed.join(' | '));
  assert.ok(!needed.some((d) => /^SCAN items/.test(d)), needed.join(' | '));
  const list = plan(itemsQuery({ range: 'all', kind: 'items', text: 'x', limit: 50 }, new Date()).sql);
  assert.ok(list.some((d) => /SCAN i USING INDEX items_updated/.test(d)), list.join(' | '));
  assert.ok(!list.some((d) => /TEMP B-TREE/.test(d)), list.join(' | '));
  assert.ok(list.some((d) => /SEARCH h USING INDEX item_history_item/.test(d)), list.join(' | '));
  // A note is still found by its words.
  const found = await historyList(w.real, w.folder, w.filter('all', 'items', 'committed the reader'));
  assert.deepEqual(found.rows.map((r) => r.code), ['e-x-w1']);
});

test("review round 1, I5: an item's page says why when the record cannot be opened, and still shows the store's side", async (t) => {
  const w = await world(t);
  closeRecords();
  const aside = `${w.folder}-aside`;
  symlinkSync(aside, `${w.folder}-link`);
  rmSync(path.join(w.folder, 'app.db'));
  symlinkSync(`${w.folder}-link`, path.join(w.folder, 'app.db'));
  const one = await historyItem(w.real, w.folder, 'e-x-w1');
  assert.equal(one.found, true);
  assert.match(one.problem ?? '', /app\.db is a link/);
  assert.ok(one.timeline.some((e) => e.kind === 'came'), "the store's timeline still shows");
  assert.equal(one.timeline.some((e) => e.by === 'you'), false);
  const fine = await world(t);
  assert.equal((await historyItem(fine.real, fine.folder, 'e-x-w1')).problem, null);
});
