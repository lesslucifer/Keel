// E-APPWORK.W2 (DEC-95), Attach on a worker at its real boundary: a temp repository (e2e/sign-world.ts) whose store
// the real scripts/router-app.sh writes, as the watchdog does, read by the app's own view reader; live/act.ts's
// attachWorker with a recording terminal. Attach types claude attach <short id> in the main checkout and nothing more:
// the stored session's first 8 hex, the job id claude attach takes (E-APPRUN.W1); a worker gone, a session the check
// refuses or that does not start with 8 hex, or no main checkout opens nothing. A router item's attach action and a
// worker item's line take the same rule: all three build the same line.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ViewReader } from '../../src/main/reader/view.ts';
import { act, attachWorker, readWorktrees, type ActParts } from '../../src/main/live/act.ts';
import { workerRows } from '../../src/shared/workers.ts';
import { makeSignWorld } from '../../e2e/sign-world.ts';
import { routerApp, routerItem } from '../support/router.ts';
import { REPO } from '../support/fs.ts';

function attachWorld(t: { after: (fn: () => void) => void }) {
  const w = makeSignWorld('workers-attach');
  t.after(() => w.close());
  mkdirSync(path.join(w.project, 'scripts'), { recursive: true });
  copyFileSync(path.join(REPO, 'scripts', 'router-app.sh'), path.join(w.project, 'scripts', 'router-app.sh'));
  chmodSync(path.join(w.project, 'scripts', 'router-app.sh'), 0o755);
  writeFileSync(path.join(w.root, 'ignore'), '.router/\nscripts/router-app.sh\n');
  w.gitIn(w.project, 'config', 'core.excludesFile', path.join(w.root, 'ignore'));
  routerApp(w.project, 'start', 'keel-w2');
  routerApp(w.project, 'sync', 'end');
  const runOptions = { path: [path.dirname(w.git), path.dirname(w.keel), '/usr/bin', '/bin'], source: { HOME: w.root, LANG: 'C' } };
  const reader = new ViewReader({ project: async () => ({ id: 'p0work0001', name: w.name, path: w.project }), git: async () => w.git, runOptions });
  const terminal: Array<[string, string | null, unknown]> = [];
  const workers: Array<string | undefined> = [];
  const logged: string[] = [];
  const main = { value: w.project as string | { why: string } };
  const parts: ActParts = {
    view: () => reader.view(),
    main: async () => main.value,
    worktrees: (m) => readWorktrees(w.git, m, runOptions),
    run: async () => ({ done: false, why: 'not here' }),
    terminal: async (folder, line, from, worker) => (terminal.push([folder, line, from]), workers.push(worker), { done: true }),
    answer: async () => ({ done: false, why: 'not here' }),
    open: async () => ({ done: false, why: 'not here' }),
    log: (l) => void logged.push(l),
  };
  /** A worker line as the watchdog writes it (router-app.sh set), then the reader's read. */
  const set = async (name: string, value: Record<string, unknown>) => {
    routerApp(w.project, 'set', `worker/${name}`, JSON.stringify(value));
    await reader.read();
  };
  return { w, reader, terminal, workers, logged, main, parts, set };
}

const UUID = 'd4b28810-1c2d-4e5f-8a9b-0c1d2e3f4a5b';

test('Attach types claude attach with the first 8 hex of the worker\'s stored session in the main checkout, once, never with Return; the reader\'s rows offer it', async (t) => {
  const x = attachWorld(t);
  await x.set('e-appwork-w2', { state: 'busy', session: UUID, branch: 'wu/E-APPWORK/w2-workers-screen', tip: '0ebdf04', dirty: 2, active: new Date().toISOString() });
  const row = workerRows(x.reader.view().router.values, new Date())[0];
  assert.deepEqual([row?.name, row?.state, row?.attachable, row?.unit], ['e-appwork-w2', 'busy', true, 'E-APPWORK.W2']);
  assert.deepEqual(await attachWorker(x.parts, x.reader.view(), 'e-appwork-w2'), { done: true });
  assert.deepEqual(x.terminal, [[x.w.project, 'claude attach d4b28810', undefined]]);
  assert.ok(!(x.terminal[0]?.[1] ?? '').includes('\n') && !(x.terminal[0]?.[1] ?? '').includes('\r'), 'the line carries no Return');
  assert.ok(x.logged.some((l) => l.startsWith('attach e-appwork-w2: typing claude attach d4b28810 ')), 'the log line names the short id');
});

test('Attach refuses with its reason and opens no terminal: a worker gone from the store, a session the check refuses or that does not start with 8 hex, no main checkout', async (t) => {
  const x = attachWorld(t);
  assert.deepEqual(await attachWorker(x.parts, x.reader.view(), 'nobody'), { done: false, why: 'the router names no session claude attach takes for nobody' });
  await x.set('nosession', { state: 'idle' });
  assert.deepEqual(await attachWorker(x.parts, x.reader.view(), 'nosession'), { done: false, why: 'the router names no session claude attach takes for nosession' });
  for (const session of ['a b', 'x;rm -rf ~', '-flag', `a${'b'.repeat(64)}`, "it's", 'abc123', 'd4b2881', 'D4B28810-1c2d', 'd4b2881g-1c2d', 'S-1']) {
    await x.set('bad', { state: 'idle', session });
    assert.deepEqual(await attachWorker(x.parts, x.reader.view(), 'bad'), { done: false, why: 'the router names no session claude attach takes for bad' }, session);
  }
  // The worker leaves the store (the watchdog's del): Attach on its old row is refused.
  await x.set('leaving', { state: 'idle', session: UUID });
  routerApp(x.w.project, 'del', 'worker/leaving');
  await x.reader.read();
  assert.deepEqual(await attachWorker(x.parts, x.reader.view(), 'leaving'), { done: false, why: 'the router names no session claude attach takes for leaving' });
  await x.set('ok', { state: 'idle', session: UUID });
  x.main.value = { why: 'that project is no longer listed' };
  assert.deepEqual(await attachWorker(x.parts, x.reader.view(), 'ok'), { done: false, why: 'that project is no longer listed' });
  assert.deepEqual(x.terminal, [], 'no terminal opened');
});

test('a router item\'s attach action and Attach on the worker are one path: the same line, the same refusal', async (t) => {
  const x = attachWorld(t);
  routerItem(x.w.project, { schema: 'item/v2', code: 'w2', type: 'notice', name: 'W2 builds', description: [], status: 'building', badges: [], links: [], actions: [{ id: 'attach', label: 'Attach', level: 'predefined', kind: 'attach', worker: 'e-a-w2' }], 'needs-user': false });
  await x.reader.read();
  assert.deepEqual(await act(x.parts, { item: 'w2', action: 'attach' }), await attachWorker(x.parts, x.reader.view(), 'e-a-w2'));
  await x.set('e-a-w2', { state: 'waiting', waiting: 'a permission prompt', session: 'S-1' });
  assert.deepEqual(await act(x.parts, { item: 'w2', action: 'attach' }), { done: false, why: 'the router names no session claude attach takes for e-a-w2' }, 'E-APPRUN.W1: no 8 hex, the same refusal');
  await x.set('e-a-w2', { state: 'waiting', waiting: 'a permission prompt', session: UUID });
  assert.deepEqual(await act(x.parts, { item: 'w2', action: 'attach' }), { done: true });
  assert.deepEqual(await attachWorker(x.parts, x.reader.view(), 'e-a-w2'), { done: true });
  assert.deepEqual(x.terminal, [
    [x.w.project, 'claude attach d4b28810', { code: 'w2', action: 'attach', kind: 'attach', level: 'predefined' }],
    [x.w.project, 'claude attach d4b28810', undefined],
  ]);
  // A worker item ("Worker waits on you") shows the line Attach types: the same short id, read by the same reader.
  const waits = x.reader.view().items.find((i) => i.kind === 'worker' && i.worker === 'e-a-w2');
  assert.equal(waits?.line, 'claude attach d4b28810');
  await x.set('e-a-w2', { state: 'waiting', waiting: 'a permission prompt', session: 'S-1' });
  assert.equal(x.reader.view().items.find((i) => i.kind === 'worker' && i.worker === 'e-a-w2')?.line, null, 'no 8 hex: no line');
});

test('two router items whose attach actions share the id each hand their own worker to the terminal (fix round 1, index.ts:612)', async (t) => {
  const x = attachWorld(t);
  const item = (code: string, worker: string) => ({ schema: 'item/v2', code, type: 'notice', name: `${code} builds`, description: [], status: 'building', badges: [], links: [], actions: [{ id: 'attach', label: 'Attach', level: 'predefined', kind: 'attach', worker }], 'needs-user': false });
  routerItem(x.w.project, item('wa', 'e-a-wa'));
  routerItem(x.w.project, item('wb', 'e-a-wb'));
  await x.set('e-a-wa', { state: 'busy', session: UUID });
  await x.set('e-a-wb', { state: 'busy', session: '11111111-2222-4333-8444-555555555555' });
  await x.reader.read();
  assert.deepEqual(await act(x.parts, { item: 'wa', action: 'attach' }), { done: true });
  assert.deepEqual(await act(x.parts, { item: 'wb', action: 'attach' }), { done: true });
  assert.deepEqual(x.workers, ['e-a-wa', 'e-a-wb'], 'each action carries its own worker, not a store row found by the shared id');
  assert.deepEqual(x.terminal.map(([folder, line]) => [folder, line]), [
    [x.w.project, 'claude attach d4b28810'],
    [x.w.project, 'claude attach 11111111'],
  ]);
  assert.deepEqual(x.terminal.map(([, , from]) => (from as { code: string }).code), ['wa', 'wb']);
});

test('the press each attach keeps: a router item\'s comes from its code, action, kind and level; the Workers screen\'s names the worker, a screen press', async (t) => {
  const x = attachWorld(t);
  routerItem(x.w.project, { schema: 'item/v2', code: 'w2', type: 'notice', name: 'W2 builds', description: [], status: 'building', badges: [], links: [], actions: [{ id: 'attach', label: 'Attach', level: 'predefined', kind: 'attach', worker: 'e-a-w2' }], 'needs-user': false });
  await x.set('e-a-w2', { state: 'busy', session: UUID });
  await x.reader.read();
  await act(x.parts, { item: 'w2', action: 'attach' });
  await attachWorker(x.parts, x.reader.view(), 'e-a-w2', { item: 'e-a-w2', action: 'attach', kind: 'attach' });
  assert.deepEqual(x.terminal, [
    [x.w.project, 'claude attach d4b28810', { code: 'w2', action: 'attach', kind: 'attach', level: 'predefined' }],
    [x.w.project, 'claude attach d4b28810', { item: 'e-a-w2', action: 'attach', kind: 'attach' }],
  ]);
});
