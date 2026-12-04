// E-APPLIVE's epic test twin (W4): the world of e2e/applive-world.ts and the fake router's script, held in keel
// check without Electron. W2's RouterApp starts the real host (host-main.ts, run detached by node) on loopback
// TCP (a worker's sandbox refuses a unix socket) with the fake claude in the world's main checkout; the real
// scripts/router-app.sh writes the store; the app's own ViewReader reads it; live/act.ts's press sends the
// answers through routerAnswer, with the dialogs and the terminal faked. Each step holds here the router state
// and the items the e2e's matching step (applive.e2e.spec.ts) looks for on screen: 1 (no router, no items), 2 (the
// outside router), 3 (the start signal, the banner while it catches up, the epic and Ready alone), 4 (the Ready
// answer and the plan; not the plan's link, held by items-act.test.ts), 5 (the reopen), 6 (Approve, the plan and
// the result), 7, 12 and 13 (the host gone). Steps 8-11 are held by items-act.test.ts and e2e-world.test.ts. A
// serial test: it starts detached hosts, as router-run.serial.ts does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { routerArgs, routerFiles, APP_PROMPT } from '../../src/main/router/args.ts';
import { RouterApp, type RouterAppParts } from '../../src/main/router/app.ts';
import { readExit } from '../../src/main/router/client.ts';
import { lstart, pidAlive, psStart, readRunFile, type StartOf } from '../../src/main/router/run-file.ts';
import { ViewReader } from '../../src/main/reader/view.ts';
import { act, NO_ROUTER, routerAnswer, type ActParts } from '../../src/main/live/act.ts';
import { afterStart, fakeRecord, onPath, routerState, START_LINE } from '../support/router.ts';
import { BROKEN_WHY } from '../../e2e/items-world.ts';
import { makeLiveWorld, APPROVE_LINE, BROKEN, IDS, LIVE_TITLES, PUSH_LINE, READY_CHOICE, READY_LINE, READY_PROMPT, READY_TEXT } from '../../e2e/applive-world.ts';
import { UNIT } from '../../e2e/sign-world.ts';

const HOST = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'main', 'router', 'host-main.ts');
const PROJECT = 'p0live0001';
const STARTED = 'Tue Nov  3 12:00:00 2026';

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
// Waits are on conditions; 30 s only catches a hang under a loaded keel check (E-APPLIVE close).
async function until(what: string, ok: () => boolean | Promise<boolean>, ms = 30_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (await ok()) return;
    await wait(25);
  }
  assert.fail(`timed out waiting for ${what}`);
}

test('the epic\'s walk at the main part\'s boundary: an outside router stopped, Start with the fixed name, the catch-up\'s items, an answer, the reopen, a second start refused, the broken item, Stop', async (t) => {
  const w = makeLiveWorld('live-world', os.tmpdir());
  t.after(() => w.close());
  // ps is refused in a worker's sandbox: the outside router's start time is ps's own text through the
  // production parser; every other pid reads as the host wrote it (ps's, or '' where ps is refused).
  let outsidePid = -1;
  const startOf: StartOf = (pid) => (!pidAlive(pid) ? null : pid === outsidePid ? lstart(STARTED) : (psStart(pid) ?? ''));
  const ps = (): string => (outsidePid > 0 && pidAlive(outsidePid) ? `${outsidePid} ${STARTED} claude\n` : '');
  const confirms: Array<[string, string]> = [];
  const parts: RouterAppParts = {
    appDir: w.liveAppDir,
    claude: async () => w.claude,
    env: () => ({ PATH: [path.dirname(w.git), path.dirname(onPath('jq')), '/usr/bin', '/bin'].join(':'), HOME: w.root, LANG: 'C', ...w.fakeEnv }),
    hostCommand: [process.execPath, HOST],
    confirm: async (m, d) => (confirms.push([m, d]), true),
    // Step 13 asserts exit 0: claude must end by its input closing, so TERM waits 10 s, not a loaded machine's 0.4 s.
    listen: 'tcp', startOf, ps, cwdOf: () => w.project, stopWaitMs: 10_000, killWaitMs: 300,
  };
  const router = new RouterApp(parts);
  const runOptions = { path: [path.dirname(w.git), path.dirname(w.keel), '/usr/bin', '/bin'], source: { HOME: w.root, LANG: 'C' } };
  const reader = new ViewReader({ project: async () => ({ id: PROJECT, name: w.name, path: w.project }), git: async () => w.git, runOptions });
  const actParts = (r: RouterApp): ActParts => ({
    view: () => reader.view(),
    main: async () => w.project,
    worktrees: async () => ({ why: 'no command runs in this test' }),
    run: async () => ({ done: false, why: 'no command runs in this test' }),
    terminal: async () => ({ done: true }),
    review: async () => false,
    answer: routerAnswer(async () => w.project, (c, a) => r.answer(c, a)),
    open: async () => ({ done: true }),
  });
  const waiting = (v: { rows: Array<{ id: string; item: { 'needs-user': boolean } | null }> }): string[] => v.rows.filter((r) => r.item?.['needs-user'] === true).map((r) => r.id).sort();
  const userLine = (content: string): string => JSON.stringify({ type: 'user', message: { role: 'user', content } });
  const live = async () => (await reader.read(), reader.view().live);

  // 1: no router; the store is empty, so Waits on you shows.
  assert.equal((await router.status(w.project)).state, 'not-running');
  assert.equal((await live()).present, false);

  // 2: an outside router found; Start refused; stopped only after the confirm, which names its pid.
  const outside = w.startOutside();
  outsidePid = outside.pid as number;
  await until('the outside fake', () => pidAlive(outsidePid));
  const seen = await router.status(w.project);
  assert.deepEqual(seen.outside, [{ pid: outsidePid, started: lstart(STARTED) }]);
  assert.deepEqual(await router.start(w.project), { done: false, why: 'a router started outside the app is running: stop it first' });
  assert.deepEqual(await router.stopOutside(w.project), { done: true });
  assert.equal(confirms.length, 1);
  assert.match(confirms[0]?.[1] ?? '', new RegExp(`pid ${outsidePid}`));
  await until('the outside router gone', () => !pidAlive(outsidePid));
  assert.deepEqual((await router.status(w.project)).outside, []);

  // 3: Start: the fixed args with -n router-<key>, the main checkout and the marker; the catch-up puts the
  // epic, the Ready item and the probe pair (the item step 12 breaks, and its child), holds the banner until
  // the test releases it, and ends sync; the view's live.present, with Ready alone waiting.
  assert.deepEqual(await router.start(w.project), { done: true });
  await until('the fake\'s record', () => fakeRecord(w.record).length > 0);
  const first = fakeRecord(w.record)[0] as { argv: string[]; cwd: string; mode: string; pid: number };
  assert.deepEqual(first.argv, routerArgs(w.routerName));
  assert.deepEqual(first.argv.slice(-2), ['-n', w.routerName]);
  assert.match(w.routerName, /^router-[0-9a-f]{12}$/);
  assert.ok(first.argv.includes(APP_PROMPT));
  assert.equal(first.cwd, w.project);
  assert.equal(first.mode, 'app');
  // The app's start signal is claude's first input; the catch-up runs on it, its banner set until sync end.
  await until('the start signal', () => fakeRecord(w.record).some((r) => r.line === START_LINE));
  assert.equal(fakeRecord(w.record).find((r) => typeof r.line === 'string')?.line, START_LINE);
  await until('the catch-up\'s start', () => fakeRecord(w.record).some((r) => Array.isArray(r.script) && r.script[0] === 'start'));
  await until('the catch-up\'s last put', () => fakeRecord(w.record).some((r) => JSON.stringify(r.script) === '["item","put","e-a-probe-child"]'));
  assert.notEqual((await live()).catchingUp, null, 'the banner while it catches up');
  await wait(300);
  assert.equal(fakeRecord(w.record).some((r) => JSON.stringify(r.script) === '["sync","end"]'), false, 'the catch-up waits for its release');
  w.releaseCatchUp();
  await until('the catch-up\'s sync end', () => fakeRecord(w.record).some((r) => JSON.stringify(r.script) === '["sync","end"]'));
  assert.ok(routerState(w.project).run.startsWith(`${w.routerName}.`), 'the store\'s run names the router');
  const caught = await live();
  assert.equal(caught.present, true);
  assert.equal(caught.catchingUp, null);
  for (const id of [IDS.epic, IDS.ready]) assert.ok(caught.rows.some((r) => r.id === id && r.item !== null), id);
  assert.deepEqual(waiting(caught), [IDS.ready], 'Ready alone waits on the owner');
  const ready = caught.rows.find((r) => r.id === IDS.ready)?.item;
  assert.equal(ready?.name, LIVE_TITLES.ready);
  assert.equal(ready?.['needs-user'], true);
  assert.deepEqual(ready?.actions.map((a) => ['kind' in a ? a.kind : null, 'prompt' in a ? a.prompt : null, 'choices' in a ? a.choices : null, 'typed' in a ? a.typed : null]), [['answer', READY_PROMPT, [READY_CHOICE], true]]);
  const status = await router.status(w.project);
  assert.equal(status.state, 'running');

  // 4: the typed answer on Ready reaches the fake as one user line; Ready goes before the plan is put, waiting.
  assert.deepEqual(await act(actParts(router), { item: IDS.ready, action: 'answer', text: READY_TEXT }), { done: true });
  await until('the plan', () => w.storeItems().includes(IDS.plan));
  assert.deepEqual(afterStart(w.record), [userLine(READY_LINE)]);
  const planned = await live();
  assert.deepEqual(waiting(planned), [IDS.plan], 'Ready never stands beside the plan');
  assert.equal(planned.rows.find((r) => r.id === IDS.plan)?.item?.status, 'to-read');

  // 5: the reopen: a second RouterApp on the same app folder reads running with the same pid and session.
  const reopened = new RouterApp(parts);
  const again = await reopened.status(w.project);
  assert.ok(status.state === 'running' && again.state === 'running');
  assert.equal(again.since, status.since);
  assert.equal(again.session, status.session);
  assert.notEqual(again.session, null);
  const run = readRunFile(routerFiles(w.routerFolder).run);
  assert.equal(run?.claudePid, first.pid);

  // 6: Approve through the reopened app reaches the same fake as exactly one more line; the plan moves to building;
  // the result is put with its sign-off at the unit's real tip, a normal and a needs-review command, a push raised.
  assert.deepEqual(await act(actParts(reopened), { item: IDS.plan, action: 'answer', choice: 'Approve' }), { done: true });
  await until('the result item', () => w.storeItems().includes(IDS.result));
  assert.deepEqual(afterStart(w.record), [userLine(READY_LINE), userLine(APPROVE_LINE)]);
  assert.equal(fakeRecord(w.record).filter((r) => 'argv' in r).length, 1, 'one claude, started once');
  const moved = await live();
  assert.equal(moved.rows.find((r) => r.id === IDS.plan)?.item?.status, 'building');
  assert.deepEqual(waiting(moved), [IDS.result], 'no Ready beside the result');
  const result = moved.rows.find((r) => r.id === IDS.result);
  assert.equal(result?.item?.parent, IDS.epic);
  assert.deepEqual(result?.item?.actions.find((a) => a.id === 'sign'), { id: 'sign', label: 'Sign off', level: 'predefined', kind: 'sign-off', branch: UNIT.branch, tip: w.tip(UNIT.branch) });
  assert.deepEqual(result?.acts.map((a) => [a.id, a.level, a.raised]), [['sign', 'predefined', null], ['test', 'needs-review', null], ['clean', 'needs-review', null], ['push', 'needs-review', 'it pushes']]);
  assert.equal(result?.item?.actions.find((a) => a.id === 'push' && 'line' in a && a.line === PUSH_LINE)?.level, 'needs-review', 'a free line is never normal (E-APPRUN.W2 rule 8)');

  // 7: a second start is refused while it runs.
  assert.deepEqual(await reopened.start(w.project), { done: false, why: 'a router is already running for this project' });

  // 12: the hand-broken item is one problem line; its child still draws under it.
  w.breakItem();
  const broken = await live();
  assert.equal(broken.problems.length, 1);
  assert.equal(broken.problems[0]?.id, BROKEN);
  assert.equal(broken.rows.find((r) => r.id === BROKEN)?.problem, BROKEN_WHY);
  assert.equal(broken.rows.find((r) => r.id === IDS.probeChild)?.item?.name, LIVE_TITLES.probeChild);

  // 13: Stop: the confirm; exit.json written with 0, run.json gone, the items kept; an answer refused in W2's words.
  const before = w.storeItems();
  assert.deepEqual(await reopened.stop(w.project), { done: true });
  assert.equal(confirms.at(-1)?.[0], 'Stop the router?');
  assert.equal(readExit(w.routerFolder)?.code, 0);
  await until('the host and claude gone', () => !pidAlive(run?.pid ?? 0) && !pidAlive(first.pid));
  assert.equal(existsSync(routerFiles(w.routerFolder).run), false);
  assert.deepEqual(w.storeItems(), before);
  const stopped = await router.status(w.project);
  assert.equal(stopped.state, 'stopped');
  assert.deepEqual(await router.answer(w.project, { item: IDS.result, action: 'answer', kind: 'text', value: 'go' }), { done: false, why: NO_ROUTER });
  // Every router-app.sh call of the fake's script was taken.
  assert.deepEqual(fakeRecord(w.record).filter((r) => 'scriptFailed' in r), []);
});
