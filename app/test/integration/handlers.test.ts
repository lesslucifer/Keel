// The twelve requests' handlers at their real boundary: through the dispatcher the shell hands to
// ipcMain.handle, with the shell's parts faked (the two dialogs, the test alert, the push), real git
// in temp projects and fake tools in temp folders.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, mkdirSync, readdirSync, existsSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { dispatcher, type EventLike } from '../../src/main/bridge.ts';
import { makeHandlers, prepare, readerParts, keelOf, type Parts } from '../../src/main/handlers.ts';
import { loadSettings } from '../../src/main/settings.ts';
import type { AlertOutcome, Item, LoginPathState, RouterInfo, Tool, View } from '../../src/shared/contract.ts';
import { emptyView } from '../../src/main/reader/view.ts';
import { tempDir, program, realGit, sh, snapshot, mk, recorder, bounded, within, HANG } from '../support/fs.ts';
import { noRouter, fakeClaude, fakeRecord, onPath, routerApp } from '../support/router.ts';
import { RouterApp } from '../../src/main/router/app.ts';
import type { Confirm } from '../../src/main/run/run.ts';
import { pidAlive, psStart, psStartWith, type StartOf } from '../../src/main/router/run-file.ts';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawn } from 'node:child_process';

const GIT = realGit();
const PAGE = 'app://keel/index.html';
const own: EventLike = { sender: { id: 1 }, senderFrame: { url: PAGE, parent: null } };

function keelRepo(dir: string): string {
  mkdirSync(path.join(dir, '.keel'), { recursive: true });
  writeFileSync(path.join(dir, '.keel', 'config.toml'), 'code_paths = ["src/"]\n');
  sh(GIT, dir, ['init', '-q']);
  sh(GIT, dir, ['add', '.']);
  sh(GIT, dir, ['commit', '-q', '-m', 'init']);
  // E-APPBUNDLE.W5: a set-up clone runs Keel's hooks, so Add project has nothing to install or warn about (test/integration/setup.test.ts holds the clones that lack them).
  const hooks = path.join(dir, '.git', 'keel-hooks');
  mkdirSync(hooks);
  sh(GIT, dir, ['config', 'core.hooksPath', realpathSync(hooks)]);
  return dir;
}

/** A world: a temp app folder, a bin folder with fake keel and claude, the real git's folder on the PATH, and recorded shell parts. */
function world(t: { after: (fn: () => void) => void }) {
  const dir = tempDir(t, 'handlers');
  const bin = mk(path.join(dir, 'bin'));
  const keel = program(path.join(bin, 'keel'), '#!/bin/sh\n');
  const claude = program(path.join(bin, 'claude'), '#!/bin/sh\n');
  const loginPath: LoginPathState = { entries: [bin, path.dirname(GIT)], source: 'login-shell', reason: null };
  const seen = { units: [] as string[], changes: [] as string[], diffs: [] as string[], folders: 0, files: [] as Tool[], pushes: 0, alerts: 0, opened: [] as string[], marked: [] as Array<[string, boolean]>, rereads: 0, runs: [] as Array<[string, string, string]>, stops: [] as Array<[string, string | undefined]>, docks: [] as Array<[number, { x: number; y: number; width: number; height: number }]>, closedTabs: [] as number[], focusedTabs: [] as number[], terminals: [] as string[], links: [] as string[], confirms: [] as Confirm[], informs: [] as Array<[string, string]> };
  const answers = { confirm: true, folder: null as string | null, file: null as string | null, alert: 'shown' as AlertOutcome, view: emptyView() as View };
  const parts: Parts = {
    router: noRouter,
    appDir: path.join(dir, 'app-folder'),
    version: '0.1.0',
    build: 'wu/E-X/w1 @ 0123abcd',
    secondLaunch: () => null,
    packaged: false,
    loginPath,
    env: { HOME: mk(path.join(dir, 'home')), LANG: 'C' },
    chooseFolder: async () => { seen.folders++; return answers.folder; },
    chooseFile: async (tool) => { seen.files.push(tool); return answers.file; },
    testAlert: async () => { seen.alerts++; return answers.alert; },
    push: () => { seen.pushes++; },
    view: () => answers.view,
    open: async (item, _view, diff) => { seen.opened.push(item.id); if (diff === true) seen.diffs.push(item.id); return { done: true }; },
    unit: async (item) => { seen.units.push(item.id); return { found: false, why: 'test' }; },
    changes: async (item) => { seen.changes.push(item.id); return { done: true }; },
    mark: async (item, sent) => { seen.marked.push([item.id, sent]); return { done: true }; },
    reread: async () => { seen.rereads++; },
    run: async (kind, item, _view, typed) => { seen.runs.push([kind, item.id, JSON.stringify(typed)]); return { done: true }; },
    stop: async (project, run) => { seen.stops.push([project, run]); return { done: true }; },
    terminals: () => ({ terminals: [{ tab: 601, kind: 'shell', label: 'Shell keel', ended: false, opened: '2026-12-07T09:10:00+07:00' }] }),
    terminalDock: (tab, rect) => { seen.docks.push([tab, rect]); return tab === 999 ? { done: false, why: "that tab's view is not open" } : { done: true }; },
    terminalClose: (tab) => { seen.closedTabs.push(tab); return tab === 999 ? { done: false, why: 'that terminal is not open' } : { done: true }; },
    terminalFocus: (tab) => { seen.focusedTabs.push(tab); return tab === 999 ? { done: false, why: "that tab's view is not open" } : { done: true }; },
    runs: () => ({ runs: [] }),
    terminal: async (item) => { seen.terminals.push(`item:${item.id}`); return { done: true }; },
    terminalProject: async (project) => { seen.terminals.push(`project:${project}`); return { done: true }; },
    terminalHooks: async (project, force) => { seen.terminals.push(`hooks:${project}:${force ? 'force' : 'plain'}`); return { done: true }; },
    confirm: async (c) => { seen.confirms.push(c); return answers.confirm; },
    inform: async (title, text) => { seen.informs.push([title, text]); },
    handoff: async (project) => { seen.terminals.push(`handoff:${project}`); return { done: true }; },
    link: async (link) => { seen.links.push(link); return { done: true }; },
    liveAct: async (args) => { seen.links.push(`act:${JSON.stringify(args)}`); return { done: true }; },
    liveLink: async (args) => { seen.links.push(`live-link:${JSON.stringify(args)}`); return { done: true }; },
    liveCopy: async (args) => { seen.links.push(`copy:${JSON.stringify(args)}`); return { done: true }; },
    attachWorker: async (name) => { seen.terminals.push(`attach:${name}`); return { done: true }; },
  };
  const ask = dispatcher(() => ({ contentsId: 1, pages: [PAGE] }), makeHandlers(parts));
  const call = (name: string, args: Record<string, string> = {}) => ask(own, { name, args });
  return { dir, bin, keel, claude, loginPath, seen, answers, parts, call };
}

test('state.get answers the version, whether the app is packaged, the PATH and its source, each tool\'s state and the project list', async (t) => {
  const w = world(t);
  assert.deepEqual(await w.call('state.get'), {
    ok: true,
    value: {
      version: '0.1.0',
      build: 'wu/E-X/w1 @ 0123abcd',
      secondLaunch: null,
      packaged: false,
      path: w.loginPath,
      tools: {
        keel: { path: w.keel, source: 'path', problem: null },
        git: { path: GIT, source: 'path', problem: null },
        claude: { path: w.claude, source: 'path', problem: null },
      },
      projects: [],
    },
  });
});

test('W9: state.get says whether the app is packaged as the shell gives it, so the window names the place macOS files its alerts (Keel or Electron)', async (t) => {
  const w = world(t);
  w.parts.packaged = true;
  const packaged = (await w.call('state.get')) as { ok: true; value: Record<string, unknown> };
  assert.equal(packaged.value.packaged, true);
  assert.deepEqual(Object.keys(packaged.value).sort(), ['build', 'packaged', 'path', 'projects', 'secondLaunch', 'tools', 'version']);
  w.parts.packaged = false;
  assert.equal(((await w.call('state.get')) as { ok: true; value: Record<string, unknown> }).value.packaged, false);
});

test('W5, the owner\'s live check: state.get names the build the window runs and when a second launch last quit in favour of this one', async (t) => {
  const w = world(t);
  let second: string | null = null;
  w.parts.secondLaunch = () => second;
  const state = async () => ((await w.call('state.get')) as { ok: true; value: { build: string; secondLaunch: string | null } }).value;
  assert.deepEqual([(await state()).build, (await state()).secondLaunch], ['wu/E-X/w1 @ 0123abcd', null]);
  second = '22:31';
  assert.equal((await state()).secondLaunch, '22:31');
});

test('projects.add opens the folder dialog, lists a Keel main checkout, pushes once; state.get shows it; remove takes it off and leaves its files', async (t) => {
  const w = world(t);
  const project = keelRepo(path.join(w.dir, 'proj'));
  const before = snapshot(project);
  w.answers.folder = project;
  assert.deepEqual(await w.call('projects.add'), { ok: true, value: { done: true } });
  assert.deepEqual([w.seen.folders, w.seen.pushes], [1, 1]);
  const state = (await w.call('state.get')) as { ok: true; value: { projects: Array<{ id: string; path: string; name: string }> } };
  assert.equal(state.value.projects.length, 1);
  const { id } = state.value.projects[0] as { id: string };
  assert.deepEqual(state.value.projects[0], { id, path: project, name: 'proj' });
  assert.deepEqual(await w.call('projects.remove', { project: id }), { ok: true, value: { done: true } });
  assert.equal(w.seen.pushes, 2);
  assert.deepEqual(await w.call('projects.remove', { project: id }), { ok: true, value: { done: false, why: 'no such project' } });
  assert.equal(w.seen.pushes, 2);
  assert.deepEqual(snapshot(project), before);
});

test('projects.add is refused before any dialog while a project is listed, or while git is not found', async (t) => {
  const w = world(t);
  w.answers.folder = keelRepo(path.join(w.dir, 'proj'));
  await w.call('projects.add');
  const r = (await w.call('projects.add')) as { ok: true; value: { done: false; why: string } };
  assert.equal(r.value.done, false);
  assert.match(r.value.why, /one project/);
  assert.deepEqual([w.seen.folders, w.seen.pushes], [1, 1]);
  const noGit = world(t);
  noGit.loginPath.entries.splice(1);
  const r2 = (await noGit.call('projects.add')) as { ok: true; value: { done: false; why: string } };
  assert.match(r2.value.why, /git/);
  assert.equal(noGit.seen.folders, 0);
});

test('a cancelled dialog changes nothing and pushes nothing; a refused folder says why', async (t) => {
  const w = world(t);
  assert.deepEqual(await w.call('projects.add'), { ok: true, value: { done: false, why: 'cancelled' } });
  assert.deepEqual(await w.call('settings.choose', { tool: 'git' }), { ok: true, value: { done: false, why: 'cancelled' } });
  w.answers.folder = mk(path.join(w.dir, 'plain'));
  assert.deepEqual(await w.call('projects.add'), { ok: true, value: { done: false, why: 'not a git checkout' } });
  assert.equal(w.seen.pushes, 0);
  assert.ok(!readdirSync(w.dir).includes('app-folder'), 'the app folder was written');
});

test('settings.choose opens the file dialog for that tool, saves a good path and pushes once; a bad one is refused; settings.reset drops it and pushes', async (t) => {
  const w = world(t);
  const other = program(path.join(mk(path.join(w.dir, 'other')), 'keel'), '#!/bin/sh\n');
  w.answers.file = other;
  assert.deepEqual(await w.call('settings.choose', { tool: 'keel' }), { ok: true, value: { done: true } });
  assert.deepEqual([w.seen.files, w.seen.pushes], [['keel'], 1]);
  const state = (await w.call('state.get')) as { ok: true; value: { tools: { keel: unknown } } };
  assert.deepEqual(state.value.tools.keel, { path: other, source: 'set', problem: null });
  w.answers.file = w.claude;
  assert.deepEqual(await w.call('settings.choose', { tool: 'git' }), { ok: true, value: { done: false, why: 'the program must be named git' } });
  assert.equal(w.seen.pushes, 1);
  assert.deepEqual(await w.call('settings.reset', { tool: 'keel' }), { ok: true, value: { done: true } });
  assert.equal(w.seen.pushes, 2);
  assert.deepEqual((await loadSettings(w.parts.appDir)).value, { version: 1, tools: {} });
});

test('alert.test answers what the shell\'s alert answered', async (t) => {
  const w = world(t);
  for (const outcome of ['shown', 'not-shown', 'not-supported'] as const) {
    w.answers.alert = outcome;
    assert.deepEqual(await w.call('alert.test'), { ok: true, value: outcome });
  }
  assert.equal(w.seen.alerts, 3);
});

test('waiting.get answers the reader\'s view as it stands, every worker string through plain(), and changes nothing', async (t) => {
  const w = world(t);
  assert.deepEqual(await w.call('waiting.get'), { ok: true, value: emptyView() });
  const view = emptyView();
  view.router.run = 'keel-1c.20261122-090000.42';
  view.router.values = { 'question/q1': { headline: 'Merge\u202e now?\n', lines: ['a\u0007b'] } };
  w.answers.view = view;
  const a = (await w.call('waiting.get')) as { ok: true; value: View };
  assert.equal(a.value.router.run, 'keel-1c.20261122-090000.42');
  assert.deepEqual(a.value.router.values, { 'question/q1': { headline: 'Merge  now? ', lines: ['a b'] } });
  assert.equal(w.seen.pushes, 0);
  assert.equal(existsSync(w.parts.appDir), false);
});

/** An item as the view lists it, for the handlers' lookups. */
function item(over: Partial<Item> & Pick<Item, 'id' | 'kind' | 'open' | 'markable'>): Item {
  return { group: 'yours', wu: null, epic: null, title: 'An item', branch: null, tip: null, since: null, why: 'Why.', worker: null, line: null, text: [], ...over };
}

test('item.open opens only an item the view lists now, and only a page or an epic result; a gone, moved, text or empty item opens nothing', async (t) => {
  const w = world(t);
  const view = emptyView();
  view.items = [
    item({ id: 'result/E-A.W1@0f1e2d3', kind: 'result', open: 'page', markable: false }),
    item({ id: 'epic-result/E-A@a1b2c3d', kind: 'epic-result', open: 'archive', markable: false }),
    item({ id: 'question/q1@a1b2c3d4', kind: 'question', open: 'text', markable: true }),
    item({ id: 'push/main@9a8b7c6', kind: 'push', open: 'none', markable: false }),
  ];
  w.answers.view = view;
  assert.deepEqual(await w.call('item.open', { item: 'result/E-A.W1@0f1e2d3' }), { ok: true, value: { done: true } });
  assert.deepEqual(await w.call('item.open', { item: 'epic-result/E-A@a1b2c3d' }), { ok: true, value: { done: true } });
  assert.deepEqual(w.seen.opened, ['result/E-A.W1@0f1e2d3', 'epic-result/E-A@a1b2c3d']);
  const left = (await w.call('item.open', { item: 'result/E-A.W1@1111111' })) as { ok: true; value: { done: false; why: string } };
  assert.equal(left.value.done, false);
  assert.match(left.value.why, /left the list or moved on/);
  assert.deepEqual(await w.call('item.open', { item: 'question/q1@a1b2c3d4' }), { ok: true, value: { done: false, why: 'a question shows its text in the list itself' } });
  assert.deepEqual(await w.call('item.open', { item: 'push/main@9a8b7c6' }), { ok: true, value: { done: false, why: 'this item has nothing to open' } });
  assert.deepEqual(await w.call('item.open', { item: '../../etc/passwd' }), { ok: false, refused: 'bad-slot:item' });
  assert.deepEqual(w.seen.opened, ['result/E-A.W1@0f1e2d3', 'epic-result/E-A@a1b2c3d']);
});

test('item.mark marks only a markable item the view lists now, yes or no', async (t) => {
  const w = world(t);
  const view = emptyView();
  view.items = [item({ id: 'plan/E-A.W2@0f1e2d3', kind: 'plan', open: 'page', markable: true }), item({ id: 'result/E-A.W1@0f1e2d3', kind: 'result', open: 'page', markable: false })];
  w.answers.view = view;
  assert.deepEqual(await w.call('item.mark', { item: 'plan/E-A.W2@0f1e2d3', sent: 'yes' }), { ok: true, value: { done: true } });
  assert.deepEqual(await w.call('item.mark', { item: 'plan/E-A.W2@0f1e2d3', sent: 'no' }), { ok: true, value: { done: true } });
  assert.deepEqual(await w.call('item.mark', { item: 'result/E-A.W1@0f1e2d3', sent: 'yes' }), { ok: true, value: { done: false, why: 'only a plan to read or a question can be marked sent' } });
  const left = (await w.call('item.mark', { item: 'plan/E-A.W2@1111111', sent: 'yes' })) as { ok: true; value: { done: boolean } };
  assert.equal(left.value.done, false);
  assert.deepEqual(w.seen.marked, [['plan/E-A.W2@0f1e2d3', true], ['plan/E-A.W2@0f1e2d3', false]]);
  assert.equal(w.seen.rereads, 2, 'a read again after each mark made, none after a refused one');
});

test('epic review round 1 (index.ts:266): a mark holds the queue only for its write; the read again after it waits outside the queue, and the mark answers once that read is done', async (t) => {
  const w = world(t);
  const view = emptyView();
  view.items = [item({ id: 'plan/E-A.W2@0f1e2d3', kind: 'plan', open: 'page', markable: true })];
  w.answers.view = view;
  // An explicit hold: the read after the mark ends only when the test releases it (a watcher read waiting on git).
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => (release = resolve));
  let reread = false;
  w.parts.reread = async () => {
    reread = true;
    await held;
  };
  let answered = false;
  const marking = w.call('item.mark', { item: 'plan/E-A.W2@0f1e2d3', sent: 'yes' }).then((a) => {
    answered = true;
    return a;
  });
  // The queue answers while the read is held: state.get, settings.reset and projects.remove each go through it.
  assert.equal(((await w.call('state.get')) as { ok: boolean }).ok, true);
  assert.deepEqual(await w.call('settings.reset', { tool: 'keel' }), { ok: true, value: { done: true } });
  assert.deepEqual(await w.call('projects.remove', { project: 'p00000000' }), { ok: true, value: { done: false, why: 'no such project' } });
  assert.deepEqual(w.seen.marked, [['plan/E-A.W2@0f1e2d3', true]], 'the mark was written in the queue');
  assert.equal(reread, true, 'the read again started');
  assert.equal(answered, false, 'the mark answers only after that read');
  release();
  assert.deepEqual(await marking, { ok: true, value: { done: true } });
});

test('the reader\'s parts give the listed project with its main checkout, and the usable git; none while unlisted or unusable', async (t) => {
  const w = world(t);
  const rp = readerParts({ appDir: w.parts.appDir, loginPath: w.loginPath, env: w.parts.env as Record<string, string> });
  assert.equal(await rp.project(), null);
  assert.equal(await rp.git(), GIT);
  assert.deepEqual(rp.runOptions, { path: w.loginPath.entries, source: w.parts.env });
  const project = keelRepo(path.join(w.dir, 'proj'));
  w.answers.folder = project;
  await w.call('projects.add');
  const listed = await rp.project();
  assert.deepEqual(listed && { name: listed.name, path: listed.path }, { name: 'proj', path: project });
  assert.match(listed?.id ?? '', /^p[0-9a-f]{8}$/);
  const unusable = readerParts({ appDir: w.parts.appDir, loginPath: { entries: [w.bin], source: 'login-shell', reason: null } });
  assert.equal(await unusable.git(), null, 'no git on that PATH');
});

test('W12 (owner ruling 2026-11-23): the keel Open asks for doc roles is the usable keel, set or found on the PATH; none when unusable', async (t) => {
  const w = world(t);
  assert.equal(await keelOf({ appDir: w.parts.appDir, loginPath: w.loginPath })(), w.keel);
  const empty = mk(path.join(w.dir, 'empty'));
  assert.equal(await keelOf({ appDir: w.parts.appDir, loginPath: { entries: [empty], source: 'login-shell', reason: null } })(), null, 'no keel on that PATH');
});

test('changes run one at a time: two projects.add at once list one project', async (t) => {
  const w = world(t);
  const a = keelRepo(path.join(w.dir, 'a'));
  const b = keelRepo(path.join(w.dir, 'b'));
  let n = 0;
  w.parts.chooseFolder = async () => (n++ === 0 ? a : b);
  const [ra, rb] = await Promise.all([w.call('projects.add'), w.call('projects.add')]);
  assert.deepEqual(ra, { ok: true, value: { done: true } });
  assert.equal((rb as { ok: true; value: { done: boolean } }).value.done, false);
  const state = (await w.call('state.get')) as { ok: true; value: { projects: unknown[] } };
  assert.equal(state.value.projects.length, 1);
  assert.equal(w.seen.pushes, 1);
});

test('projects.add refuses a git inside the folder being added, set or found on the PATH, before it runs there', async (t) => {
  const w = world(t);
  const project = keelRepo(path.join(w.dir, 'proj'));
  const record = path.join(w.dir, 'record.json');
  const shim = recorder(path.join(mk(path.join(project, 'bin')), 'git'), record, 0, `${project}\n`);
  w.answers.folder = project;
  // Set while nothing is listed: the tool check passes, for no project holds it yet.
  w.answers.file = shim;
  assert.deepEqual(await w.call('settings.choose', { tool: 'git' }), { ok: true, value: { done: true } });
  const set = (await w.call('projects.add')) as { ok: true; value: { done: false; why: string } };
  assert.equal(set.value.done, false);
  assert.match(set.value.why, /^git is inside the project proj/);
  assert.ok(!existsSync(record), 'the set git was run on the folder');
  // Unset, and found first on a PATH entry inside the folder.
  await w.call('settings.reset', { tool: 'git' });
  w.loginPath.entries.unshift(path.dirname(shim));
  const found = (await w.call('projects.add')) as { ok: true; value: { done: false; why: string } };
  assert.match(found.value.why, /^git is inside the project proj/);
  assert.ok(!existsSync(record), 'the git found on the PATH was run on the folder');
  assert.deepEqual((await w.call('state.get') as { ok: true; value: { projects: unknown[] } }).value.projects, []);
});

test('state.get answers while a folder or file dialog stays open; the change goes on when the dialog answers', async (t) => {
  const w = world(t);
  const project = keelRepo(path.join(w.dir, 'proj'));
  const keel = program(path.join(mk(path.join(w.dir, 'other')), 'keel'), '#!/bin/sh\n');
  let answerFolder: (v: string | null) => void = () => undefined;
  let answerFile: (v: string | null) => void = () => undefined;
  let open = 0;
  w.parts.chooseFolder = () => { open++; return new Promise((r) => { answerFolder = r; }); };
  w.parts.chooseFile = () => { open++; return new Promise((r) => { answerFile = r; }); };
  t.after(() => { answerFolder(null); answerFile(null); });
  const adding = w.call('projects.add');
  assert.ok(await within(5_000, () => open === 1), 'the folder dialog never opened');
  const during = (await bounded(3_000, 'state.get while the folder dialog is open', w.call('state.get'))) as { ok: true; value: { projects: unknown[] } };
  assert.deepEqual(during.value.projects, []);
  answerFolder(project);
  assert.deepEqual(await adding, { ok: true, value: { done: true } });
  const choosing = w.call('settings.choose', { tool: 'keel' });
  assert.ok(await within(5_000, () => open === 2), 'the file dialog never opened');
  const again = (await bounded(3_000, 'state.get while the file dialog is open', w.call('state.get'))) as { ok: true; value: { projects: unknown[] } };
  assert.equal(again.value.projects.length, 1);
  answerFile(keel);
  assert.deepEqual(await choosing, { ok: true, value: { done: true } });
  assert.equal(w.seen.pushes, 2);
});

test('state.get, remove and reset answer while projects.add waits on a git that hangs', async (t) => {
  const w = world(t);
  const project = keelRepo(path.join(w.dir, 'proj'));
  const pidFile = path.join(w.dir, 'git-pid');
  program(path.join(w.bin, 'git'), `#!/bin/sh\necho $$ > ${pidFile}\n${HANG}\n`);
  const end = () => {
    try {
      process.kill(-Number(readFileSync(pidFile, 'utf8')), 'SIGKILL');
    } catch {
      // gone
    }
  };
  t.after(end);
  w.answers.folder = project;
  const adding = w.call('projects.add');
  assert.ok(await within(5_000, () => existsSync(pidFile) && readFileSync(pidFile, 'utf8').trim() !== ''), 'git never ran');
  const state = (await bounded(3_000, 'state.get while git hangs', w.call('state.get'))) as { ok: true; value: { projects: unknown[] } };
  assert.deepEqual(state.value.projects, []);
  assert.deepEqual(await bounded(3_000, 'settings.reset while git hangs', w.call('settings.reset', { tool: 'keel' })), { ok: true, value: { done: true } });
  assert.deepEqual(await bounded(3_000, 'projects.remove while git hangs', w.call('projects.remove', { project: 'p00000000' })), { ok: true, value: { done: false, why: 'no such project' } });
  end();
  const r = (await adding) as { ok: true; value: { done: boolean } };
  assert.equal(r.value.done, false);
});

test('prepare() loads the settings, then reads the PATH with the set tools\' folders for its fallback', async (t) => {
  const w = world(t);
  const other = program(path.join(mk(path.join(w.dir, 'tools')), 'keel'), '#!/bin/sh\n');
  w.answers.file = other;
  await w.call('settings.choose', { tool: 'keel' });
  let given: readonly string[] = [];
  const loginPath = await prepare(w.parts.appDir, async (toolDirs) => {
    given = toolDirs;
    return { entries: ['/usr/bin'], source: 'fallback', reason: 'test' };
  });
  assert.deepEqual(given, [path.dirname(other)]);
  assert.deepEqual(loginPath, { entries: ['/usr/bin'], source: 'fallback', reason: 'test' });
});

test('W6 review round 1 (handlers.ts:167): item.open runs one at a time in the main part, so two Opens of one tip (a reloaded window) never copy at once', async (t) => {
  const w = world(t);
  const view = emptyView();
  view.items = [item({ id: 'result/E-A.W1@0f1e2d3', kind: 'result', open: 'page', markable: false })];
  w.answers.view = view;
  const events: string[] = [];
  let release: () => void = () => undefined;
  let calls = 0;
  w.parts.open = async (it) => {
    calls += 1;
    const n = calls;
    events.push(`start ${n}`);
    if (n === 1) await new Promise<void>((resolve) => (release = resolve));
    events.push(`end ${n} ${it.id}`);
    return { done: true };
  };
  const first = w.call('item.open', { item: 'result/E-A.W1@0f1e2d3' });
  const second = w.call('item.open', { item: 'result/E-A.W1@0f1e2d3' });
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(events, ['start 1'], 'the second waits for the first');
  release();
  assert.deepEqual(await Promise.all([first, second]), [{ ok: true, value: { done: true } }, { ok: true, value: { done: true } }]);
  assert.deepEqual(events, ['start 1', 'end 1 result/E-A.W1@0f1e2d3', 'start 2', 'end 2 result/E-A.W1@0f1e2d3']);
});

// The epic review, I1: a router item's link (a doc at its tip, a branch's diff) and a predefined open action copy
// and write under the app folder as Open does; they run in the Opens' queue, inside the dialogs' one, so they
// never race item.open, unit.changes or a project's removal.
test('the epic review I1: live.link and live.act\'s open run in the Opens\' queue: an item.open waits for them, and they for it', async (t) => {
  const w = world(t);
  const view = emptyView();
  view.items = [item({ id: 'result/E-A.W1@0f1e2d3', kind: 'result', open: 'page', markable: false })];
  w.answers.view = view;
  const events: string[] = [];
  let release: () => void = () => undefined;
  w.parts.liveLink = async (_args, inOpens) => inOpens(async () => {
    events.push('link start');
    await new Promise<void>((resolve) => (release = resolve));
    events.push('link end');
    return { done: true };
  });
  w.parts.liveAct = async (_args, inOpens) => inOpens(async () => (events.push('act open'), { done: true }));
  w.parts.open = async () => (events.push('item.open'), { done: true });
  const link = w.call('live.link', { item: 'e-a-plan', index: '0' });
  await new Promise((r) => setImmediate(r));
  const opened = w.call('item.open', { item: 'result/E-A.W1@0f1e2d3' });
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(events, ['link start'], 'item.open waits for the link\'s copy');
  release();
  assert.deepEqual(await Promise.all([link, opened]), [{ ok: true, value: { done: true } }, { ok: true, value: { done: true } }]);
  assert.deepEqual(events, ['link start', 'link end', 'item.open']);
  assert.deepEqual(await w.call('live.act', { item: 'e-a-plan', action: 'open' }), { ok: true, value: { done: true } });
  assert.deepEqual(events.at(-1), 'act open');
});

test('W6 review round 1 (open.ts:78): removing a project removes its copies of committed docs from the app folder', async (t) => {
  const w = world(t);
  const project = keelRepo(path.join(w.dir, 'proj'));
  w.answers.folder = project;
  await w.call('projects.add');
  const state = (await w.call('state.get')) as { ok: true; value: { projects: Array<{ id: string }> } };
  const id = state.value.projects[0]?.id as string;
  const copies = path.join(w.parts.appDir, 'open', id, 'a'.repeat(40));
  mkdirSync(copies, { recursive: true });
  writeFileSync(path.join(copies, 'x.html'), 'x\n');
  mkdirSync(path.join(w.parts.appDir, 'open', 'p99999999'), { recursive: true });
  assert.deepEqual(await w.call('projects.remove', { project: id }), { ok: true, value: { done: true } });
  assert.equal(existsSync(path.join(w.parts.appDir, 'open', id)), false);
  assert.equal(existsSync(path.join(w.parts.appDir, 'open', 'p99999999')), true, 'only that project\'s copies');
});

test('W6 review rounds 2 and 3 (handlers.ts:143, :144): removing a project removes its copies only after an Open in flight ends, and never holds the settings queue while it waits', async (t) => {
  const w = world(t);
  const project = keelRepo(path.join(w.dir, 'proj'));
  w.answers.folder = project;
  await w.call('projects.add');
  const state = (await w.call('state.get')) as { ok: true; value: { projects: Array<{ id: string }> } };
  const id = state.value.projects[0]?.id as string;
  const copies = path.join(w.parts.appDir, 'open', id);
  mkdirSync(copies, { recursive: true });
  const view = emptyView();
  view.items = [item({ id: 'result/E-A.W1@0f1e2d3', kind: 'result', open: 'page', markable: false })];
  w.answers.view = view;
  // An explicit hold: the Open ends only when the test releases it.
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => (release = resolve));
  w.parts.open = async () => {
    await held;
    return { done: true };
  };
  const opening = w.call('item.open', { item: 'result/E-A.W1@0f1e2d3' });
  const removing = w.call('projects.remove', { project: id });
  // The settings queue answers while the Open is held: the removal's wait is outside it.
  const bound = new Promise<'held'>((resolve) => setTimeout(() => resolve('held'), 3000));
  const answered = await Promise.race([w.call('state.get').then((a) => (a as { ok: boolean }).ok), bound]);
  assert.equal(answered, true, 'state.get answered with the Open still held');
  const listed = (await w.call('state.get')) as { ok: true; value: { projects: unknown[] } };
  assert.deepEqual(listed.value.projects, [], 'the project left the list');
  assert.equal(existsSync(copies), true, 'its copies wait for the Open in flight');
  release();
  await opening;
  assert.deepEqual(await removing, { ok: true, value: { done: true } });
  assert.equal(existsSync(copies), false);
});

test('W6 review round 3 (alerts.ts:152): waiting.get tells the shell which focus it handed the page, so a reload or a new window clears only a focus a page has read', async (t) => {
  const w = world(t);
  const seen: number[] = [];
  w.parts.seen = (seq) => seen.push(seq);
  await w.call('waiting.get');
  const view = emptyView();
  view.focus = { wu: 'E-A.W1', seq: 4 };
  w.answers.view = view;
  await w.call('waiting.get');
  assert.deepEqual(seen, [4], 'only a focus the answer carried');
});

test('E-APPSIGN.W4: terminal.open opens only for an item the view lists now; terminal.project and terminal.handoff name a project; link.open hands the link to the link rule; none takes a path or a line', async (t) => {
  const w = world(t);
  const view = emptyView();
  view.items = [item({ id: 'result/E-A.W1@0f1e2d3', kind: 'result', open: 'page', markable: false })];
  view.project = { id: 'p0a1b2c3d', name: 'proj' };
  w.answers.view = view;
  // Review round 1 nit: a hand-off of a project not listed now opens nothing.
  assert.deepEqual(await w.call('terminal.handoff', { project: 'p99999999' }), { ok: true, value: { done: false, why: 'that project is not the listed one' } });
  assert.deepEqual(await w.call('terminal.open', { item: 'result/E-A.W1@0f1e2d3' }), { ok: true, value: { done: true } });
  const gone = (await w.call('terminal.open', { item: 'result/E-A.W1@1111111' })) as { ok: true; value: { done: false; why: string } };
  assert.equal(gone.value.done, false);
  assert.deepEqual(await w.call('terminal.project', { project: 'p0a1b2c3d' }), { ok: true, value: { done: true } });
  assert.deepEqual(await w.call('terminal.handoff', { project: 'p0a1b2c3d' }), { ok: true, value: { done: true } });
  assert.deepEqual(await w.call('link.open', { link: 'https://example.com/a' }), { ok: true, value: { done: true } });
  assert.deepEqual(w.seen.terminals, ['item:result/E-A.W1@0f1e2d3', 'project:p0a1b2c3d', 'handoff:p0a1b2c3d']);
  assert.deepEqual(w.seen.links, ['https://example.com/a']);
  // A folder, a line, a control character: refused by the bridge, nothing ran.
  assert.deepEqual(await w.call('terminal.open', { item: '/Users/x' }), { ok: false, refused: 'bad-slot:item' });
  assert.deepEqual(await w.call('terminal.project', { project: '/tmp' }), { ok: false, refused: 'bad-slot:project' });
  assert.deepEqual(await w.call('terminal.open', { item: 'result/E-A.W1@0f1e2d3', line: 'rm -rf ~' }), { ok: false, refused: 'bad-args' });
  assert.deepEqual(await w.call('link.open', { link: 'https://example.com/\u0007' }), { ok: false, refused: 'bad-slot:link' });
  assert.deepEqual(await w.call('link.open', { link: 'x'.repeat(2049) }), { ok: false, refused: 'bad-slot:link' });
  assert.deepEqual(w.seen.terminals.length, 3);
  assert.deepEqual(w.seen.links, ['https://example.com/a']);
});


/** E-APPLIVE.W2 (plan case 10): the four router requests (an answer goes through live.act since the join: items-act.test.ts) through the dispatcher, with the real host and the fake claude over loopback TCP (a worker's sandbox refuses ps and a unix socket bind: a start time is read from the pid's life, ps from a listing the test writes). */
test('router.status, start, stop and stop-outside: Start refused while one runs or one runs outside the app; Stop and the outside Stop only after a confirm; the window has no router.answer', async (t) => {
  const w = world(t);
  const project = keelRepo(path.join(w.dir, 'proj'));
  mkdirSync(path.join(project, 'scripts'), { recursive: true });
  writeFileSync(path.join(project, 'scripts', 'router-app.sh'), readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'scripts', 'router-app.sh')));
  execFileSync('chmod', ['755', path.join(project, 'scripts', 'router-app.sh')]);
  routerApp(project, 'start', 'router-test');
  w.answers.folder = project;
  await w.call('projects.add');
  const id = ((await w.call('state.get')) as { ok: true; value: { projects: Array<{ id: string }> } }).value.projects[0]?.id as string;
  const claude = fakeClaude(mk(path.join(w.dir, 'fake-bin')));
  const record = path.join(w.dir, 'record.jsonl');
  // ps is refused in a worker's sandbox: the outside router's start time is ps's own text, day-padded as ps
  // prints days 1-9, read through the production parsers on both sides (psStartWith, parsePs): review round 1.
  const RAW = 'Tue Nov  3 12:00:00 2026';
  let outsidePid = 0;
  const outsideStart = psStartWith(() => `${RAW}\n`);
  const startOf: StartOf = (pid) => (!pidAlive(pid) ? null : pid === outsidePid ? outsideStart(pid) : (psStart(pid) ?? ''));
  const outside = (): string => (outsidePid > 0 && pidAlive(outsidePid) ? `${outsidePid} ${RAW} claude --no-warnings /x/fake-claude.ts` : '');
  const asked: string[] = [];
  const details: string[] = [];
  let yes = false;
  w.parts.router = new RouterApp({
    appDir: w.parts.appDir,
    claude: async () => claude,
    env: () => ({ PATH: [path.dirname(GIT), path.dirname(onPath('jq')), '/usr/bin', '/bin'].join(':'), HOME: w.dir, LANG: 'C', FAKE_CLAUDE_RECORD: record }),
    hostCommand: [process.execPath, path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'main', 'router', 'host-main.ts')],
    confirm: async (message, detail) => {
      asked.push(message);
      details.push(detail);
      return yes;
    },
    // The test asserts exit 0 after Stop: claude ends by its input closing, so TERM waits 10 s, not 0.4 s, which a
    // loaded machine can pass before a booted fake exits (E-APPLIVE close).
    listen: 'tcp', startOf, ps: outside, cwdOf: () => project, stopWaitMs: 10_000, killWaitMs: 300,
  });
  t.after(async () => {
    yes = true;
    await w.call('router.stop', { project: id });
  });
  const status = async () => ((await w.call('router.status', { project: id })) as { ok: true; value: { state: string; outside: unknown[]; code?: number } }).value;
  assert.equal((await status()).state, 'not-running');
  assert.deepEqual(await w.call('router.start', { project: id }), { ok: true, value: { done: true } });
  assert.equal((await status()).state, 'running');
  // The fake booted (its argv note, the first thing it records, written) before Stop: a fake still booting when its
  // input closes is ended by TERM, not exit 0 (W4, 2026-12-01).
  const booted = (): boolean => fakeRecord(record).some((r) => 'argv' in r);
  for (const deadline = Date.now() + 15_000; Date.now() < deadline && !booted(); ) await new Promise((r) => setTimeout(r, 20));
  assert.ok(booted(), 'the fake booted within 15 s');
  assert.deepEqual(await w.call('router.start', { project: id }), { ok: true, value: { done: false, why: 'a router is already running for this project' } });
  // Stop asks first: a No leaves it running.
  assert.deepEqual(await w.call('router.stop', { project: id }), { ok: true, value: { done: false, why: 'cancelled' } });
  assert.equal((await status()).state, 'running');
  yes = true;
  assert.deepEqual(await w.call('router.stop', { project: id }), { ok: true, value: { done: true } });
  const stopped = await status();
  assert.deepEqual([stopped.state, stopped.code], ['stopped', 0]);
  // A router started outside the app (a live process the test's ps lists in the checkout): Start refused, its Stop after a confirm.
  const other = spawn(claude, [], { cwd: project, env: { PATH: '/usr/bin:/bin' }, stdio: ['pipe', 'ignore', 'ignore'] });
  t.after(() => other.kill('SIGKILL'));
  for (let i = 0; i < 100 && !pidAlive(other.pid as number); i++) await new Promise((r) => setTimeout(r, 20));
  outsidePid = other.pid as number;
  assert.deepEqual((await status()).outside, [{ pid: other.pid, started: 'Tue Nov 3 12:00:00 2026' }]);
  assert.deepEqual(await w.call('router.start', { project: id }), { ok: true, value: { done: false, why: 'a router started outside the app is running: stop it first' } });
  yes = false;
  assert.deepEqual(await w.call('router.stop-outside', { project: id }), { ok: true, value: { done: false, why: 'not confirmed' } });
  assert.ok(pidAlive(other.pid as number));
  yes = true;
  const ended = new Promise((r) => other.on('exit', r));
  assert.deepEqual(await w.call('router.stop-outside', { project: id }), { ok: true, value: { done: true } });
  await ended;
  assert.deepEqual(asked, ['Stop the router?', 'Stop the router?', 'Stop the router started outside the app?', 'Stop the router started outside the app?']);
  // Review round 1 (app.ts:98): the confirms state the waits the host and the outside Stop use, here the test's.
  assert.match(details[0] as string, /ended after 10 s if it has not stopped, and killed 0\.3 s later/);
  assert.match(details[2] as string, /killed 0\.3 s later if it is still running/);
});

test('E-APPTALK.W1, A23: live.copy names an item, an action and the answer only, through the bridge\'s slots; a line or a path is refused, nothing copied', async (t) => {
  const w = world(t);
  assert.deepEqual(await w.call('live.copy', { item: 'e-applive-w3', action: 'answer', choice: 'Approve' }), { ok: true, value: { done: true } });
  assert.deepEqual(await w.call('live.copy', { item: 'e-applive-w3', action: 'answer', text: 'Change point two' }), { ok: true, value: { done: true } });
  assert.deepEqual(w.seen.links, ['copy:{"item":"e-applive-w3","action":"answer","choice":"Approve"}', 'copy:{"item":"e-applive-w3","action":"answer","text":"Change point two"}']);
  assert.deepEqual(await w.call('live.copy', { item: 'e-applive-w3', action: 'answer', line: 'rm -rf ~' }), { ok: false, refused: 'bad-args' });
  assert.deepEqual(await w.call('live.copy', { item: '/Users/x', action: 'answer', choice: 'Approve' }), { ok: false, refused: 'bad-slot:item' });
  assert.equal(w.seen.links.length, 2, 'nothing copied on a refusal');
});

test('E-APPTALK.W1, A25: router.status arms the watcher again while a router runs, the app\'s or one outside it, and not while none does', async (t) => {
  const w = world(t);
  const project = keelRepo(path.join(w.dir, 'proj'));
  w.answers.folder = project;
  await w.call('projects.add');
  const id = ((await w.call('state.get')) as { ok: true; value: { projects: Array<{ id: string }> } }).value.projects[0]?.id as string;
  let rearms = 0;
  let info: RouterInfo = { state: 'not-running', outside: [] } as RouterInfo;
  w.parts.rearm = () => void (rearms += 1);
  w.parts.router = { ...noRouter, status: async () => info };
  const status = () => w.call('router.status', { project: id });
  assert.deepEqual(await status(), { ok: true, value: info });
  assert.equal(rearms, 0, 'no router: nothing armed');
  info = { state: 'running', since: '2026-12-01T10:00:00Z', session: null, outside: [] };
  await status();
  assert.equal(rearms, 1, 'the app\'s router');
  info = { state: 'not-running', outside: [{ pid: 4242, started: 'Tue Dec  1 09:15:00 2026' }] };
  await status();
  assert.equal(rearms, 2, 'a router outside the app');
  info = { state: 'stopped', at: '2026-12-01T10:00:00Z', code: 0, signal: null, outside: [] };
  await status();
  assert.equal(rearms, 2, 'a stopped router: nothing armed');
});

test('E-APPTALK.W2: router.messages, live.message and live.copy-message reach the router parts with the listed project\'s checkout; a project not listed reaches nothing', async (t) => {
  const w = world(t);
  const project = keelRepo(path.join(w.dir, 'proj'));
  w.answers.folder = project;
  await w.call('projects.add');
  const id = ((await w.call('state.get')) as { ok: true; value: { projects: Array<{ id: string }> } }).value.projects[0]?.id as string;
  const seen: string[] = [];
  const kept = { id: 'm1', at: '2026-12-01T14:00:00Z', text: 'hi', sent: '2026-12-01T14:00:01Z', why: null, line: null, answered: null };
  w.parts.router = {
    ...noRouter,
    messages: async (c) => (seen.push(`messages ${c}`), [kept]),
    message: async (c, text) => (seen.push(`message ${c} ${text}`), { ok: true, message: { ...kept, text } }),
    copyMessage: async (c, m) => (seen.push(`copy ${c} ${m}`), { done: true }),
  };
  assert.deepEqual(await w.call('router.messages', { project: id }), { ok: true, value: [kept] });
  assert.deepEqual(await w.call('live.message', { project: id, text: '-n Also look at it' }), { ok: true, value: { ok: true, message: { ...kept, text: '-n Also look at it' } } });
  assert.deepEqual(await w.call('live.copy-message', { project: id, message: 'm1' }), { ok: true, value: { done: true } });
  const real = realpathSync(project);
  assert.deepEqual(seen.map((s) => s.replace(real, '<p>').replace(project, '<p>')), ['messages <p>', 'message <p> -n Also look at it', 'copy <p> m1']);
  // Another project id: nothing reaches the parts.
  assert.deepEqual(await w.call('router.messages', { project: 'p00c0ffee' }), { ok: true, value: [] });
  assert.deepEqual(await w.call('live.message', { project: 'p00c0ffee', text: 'hi' }), { ok: true, value: { ok: false, why: 'that project is not the listed one' } });
  assert.deepEqual(await w.call('live.copy-message', { project: 'p00c0ffee', message: 'm1' }), { ok: true, value: { done: false, why: 'that project is not the listed one' } });
  // A text the bridge refuses never reaches the handler.
  assert.deepEqual(await w.call('live.message', { project: id, text: 'two\nlines' }), { ok: false, refused: 'bad-slot:text' });
  assert.equal(seen.length, 3);
});

test('E-APPBUILD.W7: terminal.get lists the tabs; dock, close and focus turn the whole tab into a tab and reach their parts; a value off the whole rule or an extra key never reaches them; run.stop passes the run\'s id', async (t) => {
  const w = world(t);
  assert.deepEqual(await w.call('terminal.get'), { ok: true, value: { terminals: [{ tab: 601, kind: 'shell', label: 'Shell keel', ended: false, opened: '2026-12-07T09:10:00+07:00' }] } });
  assert.deepEqual(await w.call('terminal.dock', { tab: '601', x: '0', y: '497', width: '1024', height: '271' }), { ok: true, value: { done: true } });
  assert.deepEqual(w.seen.docks, [[601, { x: 0, y: 497, width: 1024, height: 271 }]]);
  assert.deepEqual(await w.call('terminal.dock', { tab: '999', x: '0', y: '0', width: '0', height: '0' }), { ok: true, value: { done: false, why: "that tab's view is not open" } });
  assert.deepEqual(await w.call('terminal.close', { tab: '601' }), { ok: true, value: { done: true } });
  assert.deepEqual(await w.call('terminal.close', { tab: '999' }), { ok: true, value: { done: false, why: 'that terminal is not open' } });
  assert.deepEqual(await w.call('terminal.focus', { tab: '601' }), { ok: true, value: { done: true } });
  assert.deepEqual(await w.call('terminal.focus', { tab: '999' }), { ok: true, value: { done: false, why: "that tab's view is not open" } });
  assert.deepEqual(w.seen.closedTabs, [601, 999]);
  assert.deepEqual(w.seen.focusedTabs, [601, 999]);
  assert.deepEqual(await w.call('run.stop', { project: 'p0a1b2c3d', run: '500' }), { ok: true, value: { done: true } });
  assert.deepEqual(w.seen.stops, [['p0a1b2c3d', '500']]);
  // A fraction, a negative, an extra key and a missing one never reach a part.
  assert.deepEqual(await w.call('terminal.dock', { tab: '601', x: '0', y: '0', width: '0', height: '0.5' }), { ok: false, refused: 'bad-slot:height' });
  assert.deepEqual(await w.call('terminal.close', { tab: '601', line: 'rm -rf ~' }), { ok: false, refused: 'bad-args' });
  assert.deepEqual(await w.call('terminal.focus', { tab: '-1' }), { ok: false, refused: 'bad-slot:tab' });
  assert.deepEqual(await w.call('terminal.focus', {}), { ok: false, refused: 'bad-args' });
  assert.deepEqual(w.seen.docks.length, 2);
  assert.deepEqual(w.seen.closedTabs, [601, 999]);
  assert.deepEqual(w.seen.focusedTabs, [601, 999]);
});

test('E-APPWORK.W2: workers.attach reaches the attach part with the worker\'s name for the listed project only; a name off the grammar or an extra slot never reaches it', async (t) => {
  const w = world(t);
  const project = keelRepo(path.join(w.dir, 'proj'));
  w.answers.folder = project;
  await w.call('projects.add');
  const id = ((await w.call('state.get')) as { ok: true; value: { projects: Array<{ id: string }> } }).value.projects[0]?.id as string;
  assert.deepEqual(await w.call('workers.attach', { project: id, name: 'e-appwork-w2' }), { ok: true, value: { done: true } });
  assert.deepEqual(w.seen.terminals, ['attach:e-appwork-w2']);
  // Another project id: refused in the words live.message uses, and nothing reaches the part.
  assert.deepEqual(await w.call('workers.attach', { project: 'p00c0ffee', name: 'e-appwork-w2' }), { ok: true, value: { done: false, why: 'that project is not the listed one' } });
  // The bridge refuses a session, a line or a path in the name slot, and any slot but the two.
  assert.deepEqual(await w.call('workers.attach', { project: id, name: '0f1e2d3c-4B5a' }), { ok: false, refused: 'bad-slot:name' });
  assert.deepEqual(await w.call('workers.attach', { project: id, name: 'x; rm -rf ~' }), { ok: false, refused: 'bad-slot:name' });
  assert.deepEqual(await w.call('workers.attach', { project: id, name: 'e-a', session: 'abc' }), { ok: false, refused: 'bad-args' });
  assert.deepEqual(w.seen.terminals, ['attach:e-appwork-w2']);
});

test('E-APPBUNDLE.W5: state.get marks a listed project whose git does not run Keel\'s hooks as not gated, and the mark goes when they are installed; the window\'s one way to the fix is terminal.hooks, naming the project only, and the line is the state\'s', async (t) => {
  const w = world(t);
  const project = keelRepo(path.join(w.dir, 'proj'));
  w.answers.folder = project;
  await w.call('projects.add');
  const entry = async () => ((await w.call('state.get')) as { ok: true; value: { projects: Array<Record<string, unknown>> } }).value.projects[0] as Record<string, unknown>;
  const id = (await entry()).id as string;
  assert.equal((await entry()).warning, undefined, 'Keel\'s hooks: no warning');
  assert.deepEqual(await w.call('terminal.hooks', { project: id }), { ok: true, value: { done: false, why: 'Keel\'s hooks are already installed here' } });
  // Nothing set: not gated, and the plain install is the line (nobody else's hooks are in the way).
  sh(GIT, project, ['config', '--unset', 'core.hooksPath']);
  assert.equal((await entry()).warning, 'not gated: hooks not installed');
  assert.deepEqual(await w.call('terminal.hooks', { project: id }), { ok: true, value: { done: true } });
  // Another tool's: not gated, and only now is --force the line.
  sh(GIT, project, ['config', 'core.hooksPath', '/somewhere/.husky/_']);
  assert.equal((await entry()).warning, 'not gated: hooks not installed');
  assert.deepEqual(await w.call('terminal.hooks', { project: id }), { ok: true, value: { done: true } });
  assert.deepEqual(w.seen.terminals, [`hooks:${id}:plain`, `hooks:${id}:force`]);
  sh(GIT, project, ['config', 'core.hooksPath', realpathSync(path.join(project, '.git', 'keel-hooks'))]);
  assert.equal((await entry()).warning, undefined);
  // The one request: the project's id, never a folder or a line; a project that is not listed is refused.
  assert.deepEqual(await w.call('terminal.hooks', { project: 'p0a1b2c3d' }), { ok: true, value: { done: false, why: 'that project is not the listed one' } });
  assert.deepEqual(await w.call('terminal.hooks', { project: '/tmp' }), { ok: false, refused: 'bad-slot:project' });
  assert.deepEqual(await w.call('terminal.hooks', { project: id, line: 'keel hooks install --force' }), { ok: false, refused: 'bad-args' });
  const index = readFileSync(path.join(import.meta.dirname, '..', '..', 'src', 'main', 'index.ts'), 'utf8');
  assert.match(index, /terminals\.open\(project\.path, force \? 'keel hooks install --force' : 'keel hooks install'\)/);
});

test('review finding 10: a state.get whose git read hangs holds nothing of the queue - a project removed meanwhile is done at once', async (t) => {
  const w = world(t);
  const project = keelRepo(path.join(w.dir, 'proj'));
  w.answers.folder = project;
  const slow = program(path.join(mk(path.join(w.dir, 'slowbin')), 'git'), `#!/bin/sh\ncase "$*" in *core.hooksPath*) [ -e ${w.dir}/slow ] && sleep 1.5;; esac\nexec ${GIT} "$@"\n`);
  (w.loginPath as { entries: string[] }).entries = [path.dirname(slow), w.bin];
  assert.deepEqual(await w.call('projects.add'), { ok: true, value: { done: true } });
  writeFileSync(path.join(w.dir, 'slow'), '');
  const id = (((await w.call('state.get')) as { ok: true; value: { projects: Array<{ id: string }> } }).value.projects[0] as { id: string }).id;
  const state = w.call('state.get').then(() => 'state.get');
  const removed = w.call('projects.remove', { project: id }).then(() => 'projects.remove');
  assert.equal(await Promise.race([state, removed]), 'projects.remove', 'the hung read must not hold the queue');
  await state;
});

test('E-APPBUNDLE.W5: projects.add on a checkout with no policy asks, runs keel init, lists nothing and pushes nothing; the owner\'s commit and a second press add it', async (t) => {
  const w = world(t);
  const repo = path.join(w.dir, 'fresh');
  mkdirSync(repo);
  sh(GIT, repo, ['init', '-q']);
  writeFileSync(path.join(repo, 'README'), 'x\n');
  sh(GIT, repo, ['add', '.']);
  sh(GIT, repo, ['commit', '-q', '-m', 'init']);
  const log = path.join(w.dir, 'keel.log');
  program(w.keel, `#!/bin/sh\nPATH="$PATH:/usr/bin:/bin"\necho "$*" >> ${log}\ncase "$1" in init) mkdir -p .keel && echo 'code_paths = ["src/"]' > .keel/config.toml; echo wrote;; hooks) mkdir -p .git/keel-hooks && git config core.hooksPath "$(cd .git/keel-hooks && pwd -P)";; esac\nexit 0\n`);
  w.answers.folder = repo;
  const first = (await w.call('projects.add')) as { ok: true; value: { done: false; why: string } };
  assert.equal(first.value.done, false);
  assert.match(first.value.why, /commit what it wrote/);
  assert.deepEqual([w.seen.confirms.map((c) => c.line), w.seen.informs.map(([title]) => title), w.seen.pushes], [['keel init'], ['Keel is set up here'], 0]);
  assert.deepEqual(readFileSync(log, 'utf8').split('\n').filter(Boolean), ['init']);
  sh(GIT, repo, ['add', '.keel']);
  sh(GIT, repo, ['commit', '-q', '-m', 'policy']);
  assert.deepEqual(await w.call('projects.add'), { ok: true, value: { done: true } });
  assert.deepEqual(readFileSync(log, 'utf8').split('\n').filter(Boolean), ['init', 'mr roster commit', 'hooks install']);
  assert.equal(w.seen.pushes, 1);
  assert.deepEqual(w.seen.confirms.map((c) => c.line), ['keel init', 'keel hooks install']);
});
