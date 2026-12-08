// E-APPBUILD.W8's epic world: the items world (e2e/items-world.ts: the sign world - a temp keel project
// with the real keel and git, the real scripts/router-app.sh in its main checkout) holding a router store
// shaped for the four-pane screen: two epics, the first with three work units and one dependency (W3 on
// W1), a question notice with choices and one worker on W2. The work unit W2 carries the sign-off of the
// items world's reviewed unit, so the walk's Sign off lands today's run. The app's own router runs on a fake
// claude (test/support/fake-claude.ts): its catch-up starts a new run (the items stay) and ends sync at
// once, so the question's answer reaches it as one user line. The Playwright walk (appbuild.e2e.spec.ts)
// drives the app on it; test/integration/appbuild-world.test.ts reads the same world without Electron in
// keel check, and test/unit/appbuild-world.test.ts holds the pure builders' item/v2 rows.
//
// Imports only node: built-ins and the test support (keel check's node tests reach it).

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { makeItemsWorld, type ItemsWorld } from './items-world.ts';
import { UNIT } from './sign-world.ts';
import { onPath } from './world.ts';
import { bareItem, fakeClaude } from '../test/support/router.ts';
import { routerFiles, routerFolder, socketPath, START_TEXT } from '../src/main/router/args.ts';
import { readRunFile } from '../src/main/router/run-file.ts';
import type { FakeScript } from '../test/support/fake-claude.ts';

export const ROUTER = 'keel-w8';
/** The one worker, on W2's branch. */
export const WORKER = Object.freeze({ name: 'keel-a-w2', session: '7a1b2c3d-0000-4000-8000-0000000000c2' });
export const TITLES = Object.freeze({
  first: 'E-BUILD: the four-pane screen',
  second: 'E-OTHER: the next screen',
  w1: 'W1: the board and its graph',
  w2: 'W2: the graph and its tiles',
  w3: 'W3: the popup over the screen',
  question: 'Which epic starts next?',
});
export const QUESTION = Object.freeze({ code: 'q-next', prompt: 'Which epic starts next?', choices: ['Start it', 'Wait'] });
/** The epic's answer line, as the host builds it (answer.ts). */
export const ANSWER_LINE = `Owner (app): ${QUESTION.code} answer: ${QUESTION.choices[0]}`;

const TIP = 'abcdef0123456789abcdef0123456789abcdef01';

/** One item/v2 draft; `over` replaces fields. */
const draft = (code: string, over: Record<string, unknown>): Record<string, unknown> => bareItem(code, { name: code, ...over });

/**
 * The store's items as item/v2 drafts, in put order: the first epic with its three work units (W2 to sign,
 * W3 depending on W1), the second epic, and the question notice. `tip` is the reviewed unit's full tip the
 * sign-off names (the pure unit test passes its own).
 */
export function epicDrafts(tip: string = TIP): Array<Record<string, unknown>> {
  return [
    draft('e-build', { type: 'epic', name: TITLES.first, status: 'building', badges: [{ text: '3 parts', tone: 'info' }], description: ['The screen, built from parts.'] }),
    draft('e-build-w1', { type: 'wu', parent: 'e-build', name: TITLES.w1, status: 'merged' }),
    draft('e-build-w2', {
      type: 'wu',
      parent: 'e-build',
      name: TITLES.w2,
      status: 'to-sign',
      links: [{ label: 'Changes', kind: 'diff', branch: 'wu/E-A/w2-open' }],
      actions: [{ id: 'sign', label: 'Sign off', level: 'predefined', kind: 'sign-off', branch: UNIT.branch, tip }],
      'needs-user': true,
    }),
    draft('e-build-w3', { type: 'wu', parent: 'e-build', name: TITLES.w3, status: 'building', deps: ['e-build-w1'] }),
    draft('e-other', { type: 'epic', name: TITLES.second, status: 'planning' }),
    draft(QUESTION.code, {
      type: 'notice',
      name: TITLES.question,
      status: 'waiting',
      description: ['Two epics are ready; one starts.'],
      actions: [{ id: 'answer', label: 'Answer', level: 'predefined', kind: 'answer', prompt: QUESTION.prompt, choices: [...QUESTION.choices], typed: false }],
      'needs-user': true,
    }),
  ];
}

/** The router value one worker on W2 writes: its state, session and branch (the watchdog's shape). */
export function workerValue(tip: string = TIP, active = '2026-12-08T09:00:00+07:00'): Record<string, unknown> {
  return { state: 'busy', session: WORKER.session, branch: 'wu/E-A/w2-open', tip: tip.slice(0, 7), dirty: 0, active };
}

export interface AppBuildWorld extends ItemsWorld {
  /** The items world's app folder, short enough for the app router's unix socket. */
  liveAppDir: string;
  /** The fake claude wrapper and its record file. */
  claude: string;
  record: string;
  fakeEnv: Record<string, string>;
  /** The store seeded: the reviewed unit, the two epics and their parts, the question, the worker; sync ended. */
  seedBuild(): void;
  /** The app's environment: the items world's, with the short app folder, the app's node and the fake's variables. */
  liveEnv(base: Record<string, string | undefined>): Record<string, string>;
}

/** Build the world under a fresh temp folder; the app's own router folder is short (a unix socket's cap). */
export function makeAppBuildWorld(tag = 'appbuild', appBase = '/tmp'): AppBuildWorld {
  const w = makeItemsWorld(tag);
  let liveAppDir: string | null = null;
  const close = w.close.bind(w);
  try {
    liveAppDir = realpathSync(mkdtempSync(path.join(appBase, 'kl-')));
    const folder = routerFolder(liveAppDir, w.project);
    socketPath(folder);
    const bin = path.join(w.root, 'fake-bin');
    mkdirSync(bin);
    const claude = fakeClaude(bin);
    // The app finds claude on its login shell's PATH (tools.ts), where the world's startup files put this folder first.
    w.loginPathFirst(bin);
    w.keelFolder();
    const record = path.join(w.root, 'record.jsonl');
    const script: FakeScript = {
      startText: START_TEXT,
      path: [path.dirname(w.git), path.dirname(onPath('jq')), path.dirname(onPath('sqlite3')), '/usr/bin', '/bin'].join(':'),
      home: w.root,
      release: path.join(w.root, 'release-catch-up'),
      start: [],
      on: [],
    };
    // The catch-up ends sync at once: the items are already there, and the store's sync mark is not held.
    writeFileSync(script.release, '');
    const scriptFile = path.join(w.root, 'script.json');
    writeFileSync(scriptFile, JSON.stringify(script));
    const fakeEnv = { FAKE_CLAUDE_RECORD: record, FAKE_CLAUDE_SCRIPT: scriptFile };
    const live = liveAppDir;
    const world: AppBuildWorld = Object.assign(w, {
      liveAppDir: live,
      claude,
      record,
      fakeEnv,
      seedBuild() {
        w.review(w.folders.unit);
        const tip = w.tip(UNIT.branch);
        w.router('start', ROUTER);
        for (const item of epicDrafts(tip)) w.put(item);
        w.router('set', `worker/${WORKER.name}`, JSON.stringify(workerValue(tip)));
        w.router('sync', 'end');
      },
      liveEnv(base: Record<string, string | undefined>) {
        return { ...w.appEnv(base), KEEL_APP_DIR: live, KEEL_APP_NODE: process.execPath, ...fakeEnv };
      },
      close() {
        const run = readRunFile(routerFiles(folder).run);
        for (const pid of [run?.claudePid, run?.pid]) if (pid !== undefined) try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ }
        rmSync(live, { recursive: true, force: true });
        close();
      },
    });
    return world;
  } catch (e) {
    if (liveAppDir !== null) rmSync(liveAppDir, { recursive: true, force: true });
    close();
    throw e;
  }
}
