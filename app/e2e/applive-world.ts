// E-APPLIVE's epic test world (W4): the items world (e2e/items-world.ts: the sign world, a temp keel project with
// the real keel and git, and the real scripts/router-app.sh in its main checkout) with a committed plan page on
// the epic, the work unit reviewed PASS for its sign-off, and the fake claude (test/support/fake-claude.ts) in
// a folder of its own outside the project, named claude, run in its script mode: the router the app starts
// catches up on the app's start signal, putting the epic and the Ready item (nothing else waits on the owner);
// on the owner's typed answer on Ready it dels Ready and puts the plan, waiting on him; on the plan's Approve it
// moves the plan to building and puts the result with its sign-off at the unit's real tip and its commands.
// Ready never stands beside another item that waits on him (keel-router "Ready for work"); the walk has no idle
// moment after the plan, so Ready is not put back. The app folder is
// short, so the router's socket path stays under the cap. Shared by the Playwright walk (applive.e2e.spec.ts)
// and its keel-check twin (test/integration/live-world.serial.ts). Imports only node: and the test support.

import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { makeItemsWorld, BROKEN, NORMAL_PROOF, REVIEW_PROOF, type ItemsWorld } from './items-world.ts';
import { UNIT, EPIC_BRANCH } from './sign-world.ts';
import { onPath } from './world.ts';
import { bareItem, fakeClaude, withStore } from '../test/support/router.ts';
import { routerFiles, routerFolder, routerName, socketPath, START_TEXT } from '../src/main/router/args.ts';
import { readRunFile } from '../src/main/router/run-file.ts';
import type { FakeScript } from '../test/support/fake-claude.ts';

export { BROKEN, NORMAL_PROOF, REVIEW_PROOF };
export const PLAN_PAGE = 'docs/work/2026-11-30-e-a-w1-plan.html';
export const PUSH_LINE = `git push origin ${UNIT.branch}`;

export const IDS = Object.freeze({ epic: 'e-a', plan: 'e-a-w1-plan', result: 'e-a-w1-result', ready: 'ready', probeChild: 'e-a-probe-child' });
export const LIVE_TITLES = Object.freeze({
  epic: 'E-A: the live world',
  plan: 'W1 plan: the live walk',
  result: 'W1 result: sign off',
  ready: 'Ready for work',
  probeChild: 'A child of the broken item',
});
/** The Ready item's question and its one choice (the keel-router recipe "Ready for work"). */
export const READY_PROMPT = 'What should I start? A backlog row, an epic or a question';
export const READY_CHOICE = 'Nothing now';
/** The one user line the plan's Approve sends, as the host builds it (answer.ts). */
export const APPROVE_LINE = `Owner (app): ${IDS.plan} answer: Approve`;
/** The typed answer on the Ready item that starts the walk's work. */
export const READY_TEXT = 'Start E-A.W1, the live walk';
export const READY_LINE = `Owner (app): ${IDS.ready} answer: ${READY_TEXT}`;

export interface LiveWorld extends ItemsWorld {
  /** The app folder (KEEL_APP_DIR): short, so its router socket path fits. */
  liveAppDir: string;
  /** The fake claude (the wrapper named claude) and its record file. */
  claude: string;
  record: string;
  /** The router's fixed name and folder for this world's main checkout. */
  routerName: string;
  routerFolder: string;
  /** The environment the router needs beyond the app's: the fake's record and script. */
  fakeEnv: Record<string, string>;
  /** End the fake's catch-up (its sync end waits for this), once the test has seen the banner. */
  releaseCatchUp(): void;
  /** The router's store's item ids as they stand. */
  storeItems(): string[];
  /** The broken item, broken by hand in store.db (as no script would), with its child; then one more change row (sync end). */
  breakItem(): void;
  /** A fake router started outside the app in the main checkout (the test's, not the app's); killed by close. */
  startOutside(): ChildProcess;
  /** The app's environment: the sign world's, with the short app folder and the fake's variables. */
  liveEnv(base: Record<string, string | undefined>): Record<string, string>;
}

/** An item/v2 draft named after its code. */
const bare = (code: string, over: Record<string, unknown> = {}): Record<string, unknown> => bareItem(code, { name: code, ...over });

/** The Ready item the keel-router recipe keeps while nothing waits on the owner. */
export function readyItem(): Record<string, unknown> {
  return bare(IDS.ready, {
    name: LIVE_TITLES.ready,
    status: 'waiting',
    actions: [{ id: 'answer', label: 'Start work', level: 'predefined', kind: 'answer', prompt: READY_PROMPT, choices: [READY_CHOICE], typed: true }],
    'needs-user': true,
  });
}

/**
 * The world. `appBase` is where the short app folder is made: /tmp by default (the e2e's unix socket);
 * keel check's twin passes a folder of its own sandbox (it listens on loopback TCP).
 */
export function makeLiveWorld(tag = 'applive', appBase = '/tmp'): LiveWorld {
  const w = makeItemsWorld(tag);
  let liveAppDir: string | null = null;
  const outside: ChildProcess[] = [];
  const close = w.close.bind(w);
  try {
    liveAppDir = realpathSync(mkdtempSync(path.join(appBase, 'kl-')));
    const folder = routerFolder(liveAppDir, w.project);
    // Asserted: the unix socket the app's host listens on fits macOS's cap.
    socketPath(folder);
    // The plan page, committed on the epic: Open the plan opens it at its tip.
    mkdirSync(path.join(w.folders.epic, 'docs', 'work'), { recursive: true });
    writeFileSync(path.join(w.folders.epic, PLAN_PAGE), '<!doctype html>\n<title>E-A.W1 plan</title>\n<p>The committed plan of the live walk.</p>\n');
    w.gitIn(w.folders.epic, 'add', PLAN_PAGE);
    w.gitIn(w.folders.epic, 'commit', '-q', '-m', 'docs(E-A.W1): plan');
    w.review(w.folders.unit);
    const tip = w.tip(UNIT.branch);
    const planTip = w.tip(EPIC_BRANCH);
    const bin = path.join(w.root, 'fake-bin');
    mkdirSync(bin);
    const claude = fakeClaude(bin);
    // The app finds claude on its login shell's PATH (tools.ts), where the world's startup files put this folder first.
    w.loginPathFirst(bin);
    w.keelFolder();
    const record = path.join(w.root, 'record.jsonl');
    const planLink = { label: 'The plan', kind: 'doc', path: PLAN_PAGE, tip: planTip };
    const plan = (status: string, waits: boolean): Record<string, unknown> =>
      bare(IDS.plan, {
        type: 'wu',
        parent: IDS.epic,
        name: LIVE_TITLES.plan,
        status,
        badges: [{ text: 'E-A.W1', tone: 'neutral' }, { text: 'plan', tone: 'neutral' }],
        description: ['The live walk, from plan to sign-off.'],
        links: [planLink],
        actions: waits
          ? [
              { id: 'open', label: 'Open the plan', level: 'predefined', kind: 'open', link: { kind: 'doc', path: PLAN_PAGE, tip: planTip } },
              { id: 'answer', label: 'Approve or change', level: 'predefined', kind: 'answer', prompt: 'Approve the W1 plan?', choices: ['Approve', 'Change'], typed: true },
            ]
          : [],
        'needs-user': waits,
      });
    const script: FakeScript = {
      startText: START_TEXT,
      path: [path.dirname(w.git), path.dirname(onPath('jq')), path.dirname(onPath('sqlite3')), '/usr/bin', '/bin'].join(':'),
      home: w.root,
      release: path.join(w.root, 'release-catch-up'),
      start: [
        bare(IDS.epic, { type: 'epic', name: LIVE_TITLES.epic, status: 'planning', badges: [{ text: '1 part', tone: 'neutral' }, { text: 'epic', tone: 'neutral' }], description: ['W1 to plan.'] }),
        readyItem(),
        bare(BROKEN, { name: 'The probe' }),
        bare(IDS.probeChild, { parent: BROKEN, name: LIVE_TITLES.probeChild }),
      ],
      on: [
        {
          line: READY_LINE,
          del: [IDS.ready],
          put: [plan('to-read', true)],
        },
        {
          line: APPROVE_LINE,
          put: [
            plan('building', false),
            bare(IDS.result, {
              type: 'wu',
              parent: IDS.epic,
              name: LIVE_TITLES.result,
              status: 'to-sign',
              actions: [
                { id: 'sign', label: 'Sign off', level: 'predefined', kind: 'sign-off', branch: UNIT.branch, tip },
                { id: 'test', label: 'Run the tests', level: 'needs-review', line: `pwd > ${NORMAL_PROOF}`, folder: w.folders.unit, why: 'Check it once more.' },
                { id: 'clean', label: 'Remove the scratch', level: 'needs-review', line: `touch ${REVIEW_PROOF}`, folder: w.project, why: 'It writes in the main folder; read it first.' },
                { id: 'push', label: 'Push the branch', level: 'needs-review', line: PUSH_LINE, folder: w.folders.unit, why: 'Share it.' },
              ],
              'needs-user': true,
            }),
          ],
        },
      ],
    };
    const scriptFile = path.join(w.root, 'script.json');
    writeFileSync(scriptFile, JSON.stringify(script));
    const fakeEnv = { FAKE_CLAUDE_RECORD: record, FAKE_CLAUDE_SCRIPT: scriptFile };
    const live: Omit<LiveWorld, keyof ItemsWorld> = {
      liveAppDir,
      claude,
      record,
      routerName: routerName(w.project),
      routerFolder: folder,
      fakeEnv,
      releaseCatchUp: () => writeFileSync(path.join(w.root, 'release-catch-up'), ''),
      storeItems: () => withStore(w.project, (db) => (db.prepare('SELECT code FROM items WHERE removed_at IS NULL ORDER BY code').all() as Array<{ code: string }>).map((r) => r.code)),
      breakItem() {
        // One badge over its cap, inserted into the store's own table; then one more change row, as items-world's seed does: the reader reads the items again on an item op or sync.
        withStore(w.project, (db) => db.prepare("INSERT INTO item_badges(item_id, text, tone, pos) SELECT id, ?, 'info', 0 FROM items WHERE code = ?").run('x'.repeat(25), BROKEN), { write: true });
        w.router('sync', 'end');
      },
      startOutside() {
        // The wrapper in the main checkout, as a router started in a terminal runs; no script, no record.
        const c = spawn(claude, [], { cwd: w.project, env: { PATH: '/usr/bin:/bin', FAKE_CLAUDE_MODE: 'stubborn' }, stdio: ['pipe', 'ignore', 'ignore'] });
        c.on('error', () => {});
        outside.push(c);
        return c;
      },
      liveEnv(base) {
        // B1: unpackaged, the app runs its router's host on KEEL_APP_NODE (this test's own node), never on Electron.
        return { ...w.appEnv(base), KEEL_APP_DIR: liveAppDir as string, KEEL_APP_NODE: process.execPath, ...fakeEnv };
      },
    };
    return Object.assign(w, live, {
      close() {
        for (const c of outside) c.kill('SIGKILL');
        // Never leave the app's router behind a failed walk: its host and claude, from the run file.
        const run = readRunFile(routerFiles(folder).run);
        for (const pid of [run?.claudePid, run?.pid]) if (pid !== undefined) try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ }
        if (liveAppDir !== null) rmSync(liveAppDir, { recursive: true, force: true });
        close();
      },
    });
  } catch (e) {
    if (liveAppDir !== null) rmSync(liveAppDir, { recursive: true, force: true });
    close();
    throw e;
  }
}
