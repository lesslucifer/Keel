// E-APPWORK.W2 (DEC-95), Attach on a worker at its real boundary: a temp repository (e2e/sign-world.ts) whose store
// the real scripts/router-app.sh writes, as the watchdog does, read by the app's own view reader; live/act.ts's
// attachWorker with a recording terminal. Attach types claude attach <session> in the main checkout and nothing more;
// a worker gone, a session the check refuses or no main checkout opens nothing. A router item's attach action takes
// the same function: both build the same line.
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
  const logged: string[] = [];
  const main = { value: w.project as string | { why: string } };
  const parts: ActParts = {
    view: () => reader.view(),
    main: async () => main.value,
    worktrees: (m) => readWorktrees(w.git, m, runOptions),
    run: async () => ({ done: false, why: 'not here' }),
    terminal: async (folder, line, from) => (terminal.push([folder, line, from]), { done: true }),
    review: async () => false,
    answer: async () => ({ done: false, why: 'not here' }),
    open: async () => ({ done: false, why: 'not here' }),
    log: (l) => void logged.push(l),
  };
  /** A worker line as the watchdog writes it (router-app.sh set), then the reader's read. */
  const set = async (name: string, value: Record<string, unknown>) => {
    routerApp(w.project, 'set', `worker/${name}`, JSON.stringify(value));
    await reader.read();
  };
  return { w, reader, terminal, logged, main, parts, set };
}

test('Attach types claude attach with the worker\'s session in the main checkout, once, never with Return; the reader\'s rows offer it', async (t) => {
  const x = attachWorld(t);
  await x.set('e-appwork-w2', { state: 'busy', session: '0f1e2d3c-4b5a', branch: 'wu/E-APPWORK/w2-workers-screen', tip: '0ebdf04', dirty: 2, active: new Date().toISOString() });
  const row = workerRows(x.reader.view().router.values, new Date())[0];
  assert.deepEqual([row?.name, row?.state, row?.attachable, row?.unit], ['e-appwork-w2', 'busy', true, 'E-APPWORK.W2']);
  assert.deepEqual(await attachWorker(x.parts, x.reader.view(), 'e-appwork-w2'), { done: true });
  assert.deepEqual(x.terminal, [[x.w.project, 'claude attach 0f1e2d3c-4b5a', undefined]]);
  assert.ok(!(x.terminal[0]?.[1] ?? '').includes('\n') && !(x.terminal[0]?.[1] ?? '').includes('\r'), 'the line carries no Return');
  assert.ok(x.logged.some((l) => l.startsWith('attach e-appwork-w2:')));
});

test('Attach refuses with its reason and opens no terminal: a worker gone from the store, a session the check refuses, no main checkout', async (t) => {
  const x = attachWorld(t);
  assert.deepEqual(await attachWorker(x.parts, x.reader.view(), 'nobody'), { done: false, why: 'the router names no session for nobody' });
  await x.set('nosession', { state: 'idle' });
  assert.deepEqual(await attachWorker(x.parts, x.reader.view(), 'nosession'), { done: false, why: 'the router names no session for nosession' });
  for (const session of ['a b', 'x;rm -rf ~', '-flag', `a${'b'.repeat(64)}`, "it's"]) {
    await x.set('bad', { state: 'idle', session });
    assert.deepEqual(await attachWorker(x.parts, x.reader.view(), 'bad'), { done: false, why: 'the router names no session for bad' }, session);
  }
  // The worker leaves the store (the watchdog's del): Attach on its old row is refused.
  await x.set('leaving', { state: 'idle', session: 'abc123' });
  routerApp(x.w.project, 'del', 'worker/leaving');
  await x.reader.read();
  assert.deepEqual(await attachWorker(x.parts, x.reader.view(), 'leaving'), { done: false, why: 'the router names no session for leaving' });
  await x.set('ok', { state: 'idle', session: 'abc123' });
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
  assert.deepEqual(await act(x.parts, { item: 'w2', action: 'attach' }), { done: true });
  assert.deepEqual(await attachWorker(x.parts, x.reader.view(), 'e-a-w2'), { done: true });
  assert.deepEqual(x.terminal, [[x.w.project, 'claude attach S-1', { code: 'w2', action: 'attach', kind: 'attach', level: 'predefined' }], [x.w.project, 'claude attach S-1', undefined]]);
});

test('the press each attach keeps: a router item\'s comes from its code, action, kind and level; the Workers screen\'s names the worker, a screen press', async (t) => {
  const x = attachWorld(t);
  routerItem(x.w.project, { schema: 'item/v2', code: 'w2', type: 'notice', name: 'W2 builds', description: [], status: 'building', badges: [], links: [], actions: [{ id: 'attach', label: 'Attach', level: 'predefined', kind: 'attach', worker: 'e-a-w2' }], 'needs-user': false });
  await x.set('e-a-w2', { state: 'busy', session: 'S-1' });
  await x.reader.read();
  await act(x.parts, { item: 'w2', action: 'attach' });
  await attachWorker(x.parts, x.reader.view(), 'e-a-w2', { item: 'e-a-w2', action: 'attach', kind: 'attach' });
  assert.deepEqual(x.terminal, [
    [x.w.project, 'claude attach S-1', { code: 'w2', action: 'attach', kind: 'attach', level: 'predefined' }],
    [x.w.project, 'claude attach S-1', { item: 'e-a-w2', action: 'attach', kind: 'attach' }],
  ]);
});
