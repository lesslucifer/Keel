// E-APPRUN.W3's runs at their boundary: a keel action's press opens a run terminal in the branch's worktree
// with no dialog, and its end line reaches the poster; a sign-off, after its own dialog, runs in a run terminal
// with no limit and posts its end; a quit stops a run and posts stopped. The real git and keel (e2e/sign-world),
// the real store script, the app's reader, and terminal/views.ts over an injected pty: no window opens.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ViewReader } from '../../src/main/reader/view.ts';
import { Runs, folderOfBranch, headOfFolder, type Confirm, type CommandStart, type CommandStarter, type RunParts } from '../../src/main/run/run.ts';
import { act, readWorktrees, type ActParts } from '../../src/main/live/act.ts';
import { RunTerminals, type RunViewLike } from '../../src/main/terminal/views.ts';
import type { PtyLike } from '../../src/main/terminal/host.ts';
import type { Change } from '../../src/shared/contract.ts';
import { makeSignWorld, UNIT } from '../../e2e/sign-world.ts';
import { bareItem as bare, routerApp, routerItem } from '../support/router.ts';
import { REPO } from '../support/fs.ts';

const PROJECT = 'p0runrec1';

class FakePty implements PtyLike {
  killed: string[] = [];
  readonly file: string;
  readonly args: readonly string[];
  readonly cwd: string;
  private data: Array<(d: string) => void> = [];
  private exit: Array<(c: number | null) => void> = [];
  constructor(file: string, args: readonly string[], cwd: string) {
    this.file = file;
    this.args = args;
    this.cwd = cwd;
  }
  onData(cb: (d: string) => void): void { this.data.push(cb); }
  onExit(cb: (c: number | null) => void): void { this.exit.push(cb); }
  write(): void {}
  resize(): void {}
  kill(s?: string): void { this.killed.push(s ?? 'SIGTERM'); }
  pause(): void {}
  resume(): void {}
  say(d: string): void { for (const cb of this.data) cb(d); }
  end(code: number): void { for (const cb of this.exit) cb(code); }
}

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
async function until(ok: () => boolean, ms = 5000): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (ok()) return;
    await wait(10);
  }
  assert.fail('timed out');
}

function world(t: { after: (fn: () => void) => void }) {
  const w = makeSignWorld('run-records');
  t.after(() => w.close());
  mkdirSync(path.join(w.project, 'scripts'), { recursive: true });
  copyFileSync(path.join(REPO, 'scripts', 'router-app.sh'), path.join(w.project, 'scripts', 'router-app.sh'));
  chmodSync(path.join(w.project, 'scripts', 'router-app.sh'), 0o755);
  writeFileSync(path.join(w.root, 'ignore'), '.router/\nscripts/router-app.sh\n');
  w.gitIn(w.project, 'config', 'core.excludesFile', path.join(w.root, 'ignore'));
  routerApp(w.project, 'start', 'keel-w3');
  routerApp(w.project, 'sync', 'end');
  const runOptions = { path: [path.dirname(w.git), path.dirname(w.keel), '/usr/bin', '/bin'], source: { HOME: w.root, LANG: 'C' } };
  const reader = new ViewReader({ project: async () => ({ id: PROJECT, name: w.name, path: w.project }), git: async () => w.git, runOptions });
  const ptys: FakePty[] = [];
  const views: Array<{ id: number; destroyed: boolean }> = [];
  const lines: string[] = [];
  let next = 500;
  const terms = new RunTerminals({
    spawn: (file, args, o) => {
      const p = new FakePty(file, args, o.cwd);
      ptys.push(p);
      return p;
    },
    shell: '/bin/zsh',
    env: { PATH: '/usr/bin:/bin' },
    pages: ['app://terminal/index.html'],
    makeView: (): RunViewLike => {
      const v = { id: next++, destroyed: false };
      views.push(v);
      return { contentsId: v.id, isDestroyed: () => v.destroyed, send: () => undefined, focus: () => undefined, destroy: () => void (v.destroyed = true) };
    },
    post: (text) => void lines.push(text),
  });
  const starter: CommandStarter = {
    start: (req: CommandStart) => terms.start({ project: req.project, main: req.main, item: req.item, action: req.action, kind: req.kind, label: req.label, folder: req.folder, program: req.program, args: req.args, limitMin: req.limitMin, branch: req.branch, ...(req.from === undefined ? {} : { from: req.from }), ...(req.onEnd === undefined ? {} : { onEnd: req.onEnd }) }),
    stop: (id) => void terms.stop(id),
    stopAll: () => terms.stopAll(),
    running: (project) => terms.list(project).some((r) => r.state === 'running'),
  };
  const confirms: Confirm[] = [];
  const said = { confirm: false };
  const runs = new Runs(() => undefined);
  const runParts: RunParts = { appDir: w.appDir, project: { id: PROJECT, path: w.project }, git: w.git, keel: w.keel, runOptions, confirm: async (c) => (confirms.push(c), said.confirm), choose: async () => 0, command: starter, main: w.project };
  const parts = (): ActParts => ({
    view: () => reader.view(),
    main: async () => w.project,
    worktrees: async (main) => readWorktrees(w.git, main, runOptions),
    run: (kind, item, view, typed) => runs.start(kind, item, view, typed, runParts),
    terminal: async () => ({ done: true }),
    command: (req) => starter.start({ project: req.project, main: req.main, item: req.item, action: req.action, kind: req.kind, label: req.label, folder: req.folder, program: req.program as string, args: req.args ?? [], limitMin: req.limitMin, branch: req.branch }),
    folderOf: (branch) => folderOfBranch({ project: { id: PROJECT, path: w.project }, git: w.git, runOptions }, branch),
    headOf: (folder) => headOfFolder({ project: { id: PROJECT, path: w.project }, git: w.git, runOptions }, folder),
    // The configured keel path, as a sign-off runs it (review round 1's nit).
    program: async (name) => (name === 'keel' ? '/opt/keel/keel' : name),
    answer: async () => ({ done: false, why: 'no router' }),
    open: async () => ({ done: true }),
  });
  const put = async (item: Record<string, unknown>) => {
    routerItem(w.project, item);
    await reader.read();
  };
  return { w, reader, ptys, terms, lines, views, starter, runParts, runs, parts, put, confirms, said };
}

test('a keel action opens a run terminal in the worktree with no dialog and its limit, and its end line reaches the poster', async (t) => {
  const x = world(t);
  const tip = x.w.tip(UNIT.branch);
  await x.put(bare('check-it', { actions: [{ id: 'check', label: 'Run keel check', level: 'predefined', kind: 'keel', verb: 'check', branch: UNIT.branch, tip, limit: 60 }] }));
  assert.equal((await act(x.parts(), { item: 'check-it', action: 'check' })).done, true);
  const p = x.ptys[0];
  assert.ok(p !== undefined);
  // Input closed: a fixed sh wrapper around the configured keel path and its argv (finding 5 and the nit).
  assert.deepEqual([p.file, p.args.slice(0, 2), p.args.slice(2), p.cwd], ['/bin/sh', ['-c', 'exec "$0" "$@" < /dev/null'], ['/opt/keel/keel', 'check'], x.w.folders.unit]);
  assert.equal(x.confirms.length, 0, 'no dialog for a listed command');
  const run = x.terms.list(PROJECT)[0];
  assert.equal(run?.kind, 'keel');
  p.say('all green\n');
  p.end(0);
  await until(() => x.lines.some((l) => l.includes('ended: done')));
  const end = x.lines.find((l) => l.includes('ended: done')) as string;
  assert.match(end, /^App: run check-it check ended: done exit 0 after \d+s; output .*\.router\/out\/check-it-check-.*\.log\n\| all green$/);
});

test('E-APPBUILD.W9: a sign-off pressed on a router item keeps that press on its run, in the run terminal and the record, to its end', async (t) => {
  const x = world(t);
  x.w.review(x.w.folders.unit);
  await x.put(bare('w1-result', { 'needs-user': true, actions: [{ id: 'sign', label: 'Sign off', level: 'predefined', kind: 'sign-off', branch: UNIT.branch, tip: x.w.tip(UNIT.branch) }] }));
  const item = x.reader.view().items.find((i) => i.kind === 'result');
  assert.ok(item !== undefined);
  x.said.confirm = true;
  const pressed = { item: 'w1-result', action: 'sign' };
  assert.equal((await x.runs.start('sign', item, x.reader.view(), {}, { ...x.runParts, pressed })).done, true);
  assert.deepEqual(x.terms.list(PROJECT)[0]?.from, pressed);
  assert.deepEqual(x.runs.list(PROJECT)[0]?.from, pressed);
  (x.ptys[0] as FakePty).end(0);
  await until(() => x.runs.list(PROJECT).some((r) => r.state === 'done'));
  assert.deepEqual(x.runs.list(PROJECT)[0]?.from, pressed);
  const plain = world(t);
  plain.w.review(plain.w.folders.unit);
  await plain.put(bare('w1-result', { 'needs-user': true, actions: [{ id: 'sign', label: 'Sign off', level: 'predefined', kind: 'sign-off', branch: UNIT.branch, tip: plain.w.tip(UNIT.branch) }] }));
  plain.said.confirm = true;
  const listed = plain.reader.view().items.find((i) => i.kind === 'result');
  assert.ok(listed !== undefined);
  assert.equal((await plain.runs.start('sign', listed, plain.reader.view(), {}, plain.runParts)).done, true);
  assert.equal(plain.terms.list(PROJECT)[0]?.from, undefined);
});

test('a sign-off whose output asks for a passphrase fails and offers its checked line in the owner\'s terminal (input closed)', async (t) => {
  const x = world(t);
  x.w.review(x.w.folders.unit);
  await x.put(bare('w1-result', { 'needs-user': true, actions: [{ id: 'sign', label: 'Sign off', level: 'predefined', kind: 'sign-off', branch: UNIT.branch, tip: x.w.tip(UNIT.branch) }] }));
  const item = x.reader.view().items.find((i) => i.kind === 'result');
  assert.ok(item !== undefined);
  x.said.confirm = true;
  assert.equal((await x.runs.start('sign', item, x.reader.view(), {}, x.runParts)).done, true);
  const p = x.ptys[0] as FakePty;
  p.say('Enter passphrase for key /Users/you/.ssh/id_ed25519:\n');
  p.end(1);
  await until(() => x.runs.list(PROJECT).some((r) => r.state !== 'running'));
  await wait(50);
  const run = x.runs.list(PROJECT)[0];
  assert.equal(run?.state, 'failed');
  assert.equal(run?.needsInput, true, 'the words say it needed input');
  assert.match(run?.note ?? '', /run its line in a terminal/);
});

test('a moved tip opens nothing and posts nothing: the worktree\'s HEAD must be the tip the action names', async (t) => {
  const x = world(t);
  const tip = x.w.tip(UNIT.branch);
  await x.put(bare('check-it', { actions: [{ id: 'check', label: 'Run keel check', level: 'predefined', kind: 'keel', verb: 'check', branch: UNIT.branch, tip, limit: 60 }] }));
  // A tip that is not HEAD (a well-formed id of another branch's tip stands for a moved branch).
  const other = x.w.tip('main');
  await x.put(bare('check-it', { actions: [{ id: 'check', label: 'Run keel check', level: 'predefined', kind: 'keel', verb: 'check', branch: UNIT.branch, tip: other, limit: 60 }] }));
  const r = await act(x.parts(), { item: 'check-it', action: 'check' });
  assert.equal(r.done, false);
  assert.match(r.done === false ? r.why : '', /has HEAD .*not .*: nothing ran/);
  assert.equal(x.ptys.length, 0);
  assert.equal(x.lines.length, 0);
});

test('a sign-off runs in a run terminal after its dialog, with no limit, and posts its end; a quit stops a run and posts stopped', async (t) => {
  const x = world(t);
  x.w.review(x.w.folders.unit);
  await x.put(bare('w1-result', { 'needs-user': true, actions: [{ id: 'sign', label: 'Sign off', level: 'predefined', kind: 'sign-off', branch: UNIT.branch, tip: x.w.tip(UNIT.branch) }] }));
  const item = x.reader.view().items.find((i) => i.kind === 'result');
  assert.ok(item !== undefined);
  assert.deepEqual(await x.runs.start('sign', item, x.reader.view(), {}, x.runParts), { done: false, why: 'cancelled: nothing ran' });
  assert.equal(x.ptys.length, 0);
  x.said.confirm = true;
  assert.equal((await x.runs.start('sign', item, x.reader.view(), {}, x.runParts)).done, true);
  const p = x.ptys[0];
  assert.ok(p !== undefined);
  assert.ok(p.args.includes('--as'), 'a sign-off argv');
  const run = x.terms.list(PROJECT)[0];
  assert.equal(run?.kind, 'sign');
  // No limit: ten minutes' worth of test time passes with no kill.
  await wait(30);
  assert.deepEqual(p.killed, []);
  // A quit: the run is stopped and its end says stopped.
  x.terms.stopAll();
  assert.deepEqual(p.killed, ['SIGINT']);
  p.end(130);
  await until(() => x.lines.some((l) => l.includes('ended: stopped')));
  assert.match(x.lines.find((l) => l.includes('ended: stopped')) as string, /^App: run result-e-a-w1-.* sign ended: stopped exit 130/);
});
