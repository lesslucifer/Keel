// E-APPLIVE's epic test (W4, the W4 plan's details.e2e): Playwright drives the unpackaged app, built by
// `pnpm build:e2e` (router-host.cjs among its outputs), on the world of e2e/applive-world.ts and a short temp
// app folder (KEEL_APP_DIR). The router is the fake claude in its script mode, chosen as the app's claude and
// started by the app itself through the real host on a real unix socket. Every macOS dialog is answered inside
// the test by Playwright's hold on the main process; the app gains no switch that confirms for it. The walk:
// an outside router found and stopped; Start router with the fixed name and the app's start signal; the
// catch-up's banner, the epic and Ready; a typed answer on Ready puts the plan; the plan's link; quit and reopen
// with the router still running; Approve reaches the same router; a second start refused; Sign
// off…; a normal and a needs-review command typed without Return; a push raised; the broken item; Stop router.
// The owner's command, never a worker's (DEC-88, R74): cd app && pnpm e2e (or pnpm e2e applive.e2e.spec.ts).
// test/integration/live-world.serial.ts holds steps 1-3, 4 (not the link), 5-7, 12 and 13 of the same world in keel check.

import { NOT_SENT_NO_ROUTER } from '../src/shared/router.ts';
import { test, expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchApp } from './launch.ts';
import { lineAlone, screenOnFail } from './term-screen.ts';
import { sinkLines } from './world.ts';
import { PROMPT, UNIT } from './sign-world.ts';
import { BROKEN_WHY } from './items-world.ts';
import { makeLiveWorld, APPROVE_LINE, BROKEN, IDS, LIVE_TITLES, NORMAL_PROOF, PLAN_PAGE, PUSH_LINE, READY_LINE, READY_TEXT, REVIEW_PROOF, type LiveWorld } from './applive-world.ts';
import { afterStart, fakeRecord, START_LINE } from '../test/support/router.ts';
import { routerArgs, routerFiles } from '../src/main/router/args.ts';
import { readRunFile } from '../src/main/router/run-file.ts';
import { readExit } from '../src/main/router/client.ts';

const PAGE = /^app:\/\/keel\//;

interface Shown {
  title: string;
  message: string;
  detail: string;
  buttons: string[];
  answered: string;
}

function appEnv(w: LiveWorld): Record<string, string> {
  const env = w.liveEnv(process.env);
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.NODE_OPTIONS;
  return env;
}

/** Every message box the main part shows is recorded and answered with the next label queued (Cancel when none is); file choices come from the queue. */
async function holdDialogs(app: ElectronApplication, w: LiveWorld, queue: string[]): Promise<void> {
  await app.evaluate(({ dialog }, files) => {
    const g = globalThis as unknown as { __shown: Shown[]; __answers: string[] };
    g.__shown = [];
    g.__answers = [];
    dialog.showMessageBox = (async (...args: unknown[]) => {
      const o = (args.length > 1 ? args[1] : args[0]) as { title?: string; message: string; detail?: string; buttons: string[]; cancelId?: number };
      const want = g.__answers.shift() ?? 'Cancel';
      const at = o.buttons.indexOf(want);
      g.__shown.push({ title: o.title ?? '', message: o.message, detail: o.detail ?? '', buttons: [...o.buttons], answered: at < 0 ? 'Cancel' : want });
      return { response: at < 0 ? (o.cancelId ?? 0) : at, checkboxChecked: false };
    }) as unknown as typeof dialog.showMessageBox;
    dialog.showOpenDialog = (async (...args: unknown[]) => {
      const o = (args.length > 1 ? args[1] : args[0]) as { properties?: string[] };
      const file = o.properties?.includes('openFile') ? files.queue.shift() : files.project;
      return { canceled: file === undefined, filePaths: file === undefined ? [] : [file] };
    }) as unknown as typeof dialog.showOpenDialog;
  }, { project: w.project, queue });
}

const answerNext = (app: ElectronApplication, ...labels: string[]) => app.evaluate((_e, l) => void (globalThis as unknown as { __answers: string[] }).__answers.push(...l), labels);
const shown = (app: ElectronApplication): Promise<Shown[]> => app.evaluate(() => (globalThis as unknown as { __shown: Shown[] }).__shown);

function item(page: Page, title: string): Locator {
  return page.getByRole('group', { name: title, exact: true });
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const userLines = (w: LiveWorld): string[] => afterStart(w.record).map((l) => (JSON.parse(l) as { message: { content: string } }).message.content);

test('E-APPLIVE: the epic\'s walk - an outside router stopped, Start router with its name, the catch-up, Approve, quit and reopen, Sign off…, the commands, the broken item, Stop router', async () => {
  test.setTimeout(10 * 60_000);
  const w = makeLiveWorld('e2e-applive');
  let app: ElectronApplication | null = null;
  let page: Page | null = null;
  const win = (): Page => {
    if (page === null) throw new Error('no window: the app was not launched');
    return page;
  };
  const main = (): ElectronApplication => {
    if (app === null) throw new Error('no app: it was not launched');
    return app;
  };
  const projects = async () => {
    await win().getByRole('navigation', { name: 'Screens' }).getByRole('button', { name: 'Projects', exact: true }).click();
    await expect(win().getByRole('heading', { level: 1, name: 'Projects' })).toBeVisible();
  };
  const items = async () => {
    await win().getByRole('button', { name: /^Items \(\d+\)$/ }).click({ timeout: 75_000 });
    await expect(win().getByRole('heading', { level: 1, name: 'Items' })).toBeVisible();
  };
  const step = (title: string, body: () => Promise<void>) =>
    test.step(title, async () => {
      try {
        await body();
      } catch (e) {
        const text = page === null ? '(no window)' : await page.locator('body').innerText({ timeout: 2_000 }).catch((err: unknown) => `(unreadable: ${String(err)})`);
        const boxes = app === null ? [] : await shown(app).catch(() => []);
        const host = existsSync(routerFiles(w.routerFolder).err) ? readFileSync(routerFiles(w.routerFolder).err, 'utf8').slice(-4000) : '(no host.log)';
        console.error([`--- step ${title.split(' ')[0]} failed; the window shows:`, text, '--- dialogs:', JSON.stringify(boxes, null, 1), '--- the fake\'s record:', JSON.stringify(fakeRecord(w.record), null, 1), '--- host.log:', host, '---'].join('\n'));
        throw e;
      }
    });
  let since = '';
  let hostPid = 0;
  let claudePid = 0;
  try {
    await step('1. Launch on the world; keel, git and the fake claude chosen; the project added: the Router card reads Not running; Waits on you shows (the store is empty)', async () => {
      app = await launchApp(appEnv(w));
      page = await main().firstWindow();
      expect(page.url()).toMatch(PAGE);
      await holdDialogs(main(), w, [w.keel, w.git, w.claude]);
      await expect(win().getByRole('heading', { level: 1, name: 'Projects' })).toBeVisible();
      for (const tool of ['keel', 'git', 'claude']) {
        await win().getByRole('group', { name: tool }).getByRole('button', { name: 'Choose…' }).click();
        await expect(win().getByText('Saved: Keel uses the chosen file.')).toBeVisible();
      }
      await win().getByRole('button', { name: 'Add a project…' }).click();
      await expect(win().getByText('Project added.')).toBeVisible();
      await expect(win().getByText('Not running.', { exact: true })).toBeVisible({ timeout: 30_000 });
      await expect(win().getByRole('button', { name: /^Waits on you/ })).toBeVisible();
    });

    await step('2. An outside router: the card shows its pid; Start router is off; Stop the outside router names the pid; on Stop it is gone and Start is on', async () => {
      const outside = w.startOutside();
      const pid = outside.pid as number;
      // A reload opens Waits on you, the window's first screen: the Router card is on Projects (the owner's run, 2026-12-01).
      await win().reload();
      await projects();
      await expect(win().getByText(new RegExp(`^A router started outside the app is running, since .+, pid ${pid}\\.$`))).toBeVisible({ timeout: 30_000 });
      await expect(win().getByRole('button', { name: 'Start router' })).toHaveCount(0);
      const n = (await shown(main())).length;
      await answerNext(main(), 'Stop');
      await win().getByRole('button', { name: 'Stop the outside router…' }).click();
      await expect.poll(async () => (await shown(main())).length).toBe(n + 1);
      // The main part's choice dialog puts its words in the message, not the detail (the owner's run, 2026-12-01).
      const box = (await shown(main()))[n] as Shown;
      expect(`${box.message} ${box.detail}`).toContain(`pid ${pid}`);
      await expect.poll(() => alive(pid), { timeout: 30_000 }).toBe(false);
      await expect(win().getByRole('button', { name: 'Start router' })).toBeVisible({ timeout: 30_000 });
    });

    await step('3. Start router: Running since <time>; the fake holds the fixed args with -n router-<key>, the main checkout and the marker, and the app\'s start signal as its first input; the catch-up\'s banner, then Items with the epic and Ready alone waiting', async () => {
      await win().getByRole('button', { name: 'Start router' }).click();
      await expect(win().getByText(/^Running since \d\d:\d\d\.$/)).toBeVisible({ timeout: 30_000 });
      since = (await win().getByText(/^Running since \d\d:\d\d\.$/).innerText()).trim();
      await expect.poll(() => fakeRecord(w.record).length, { timeout: 30_000 }).toBeGreaterThan(0);
      const first = fakeRecord(w.record)[0] as { argv: string[]; cwd: string; mode: string; pid: number };
      expect(first.argv).toEqual(routerArgs(w.routerName));
      expect(first.argv.slice(-2)).toEqual(['-n', w.routerName]);
      expect(first.cwd).toBe(w.project);
      expect(first.mode).toBe('app');
      await expect.poll(() => fakeRecord(w.record).find((r) => typeof r.line === 'string')?.line, { timeout: 30_000 }).toBe(START_LINE);
      const run = readRunFile(routerFiles(w.routerFolder).run);
      expect(run).not.toBeNull();
      hostPid = run?.pid as number;
      claudePid = run?.claudePid as number;
      expect(claudePid).toBe(first.pid);
      // The banner first: the fake holds its catch-up until the test releases it (the owner's third run: a timed
      // hold raced the app's file watcher and the banner was never drawn), then sync end clears it.
      await items();
      await expect(win().getByText(/^The router is catching up since .+: commands wait; sign-offs and links work\.$/)).toBeVisible({ timeout: 30_000 });
      w.releaseCatchUp();
      await expect(win().getByText(/^The router is catching up since/)).toHaveCount(0, { timeout: 30_000 });
      for (const title of [LIVE_TITLES.epic, LIVE_TITLES.ready]) await expect(item(win(), title)).toBeVisible();
      await expect(item(win(), LIVE_TITLES.plan)).toHaveCount(0);
      await expect(win().getByRole('button', { name: /^Waits on you/ })).toHaveCount(0);
    });

    await step('4. A typed answer on Ready reaches the fake as one user line; Ready goes and the plan appears with its status, badge, tag, text and link; Open the plan opens the committed page at its tip', async () => {
      const ready = item(win(), LIVE_TITLES.ready);
      await ready.getByRole('textbox', { name: 'Or type your answer' }).fill(READY_TEXT);
      await ready.getByRole('button', { name: 'Send' }).click();
      await expect.poll(() => userLines(w), { timeout: 30_000 }).toEqual([READY_LINE]);
      await expect(item(win(), LIVE_TITLES.plan)).toBeVisible({ timeout: 30_000 });
      await expect(item(win(), LIVE_TITLES.ready)).toHaveCount(0);
      const plan = item(win(), LIVE_TITLES.plan);
      for (const words of ['plan to read', 'E-A.W1', 'plan', 'The live walk, from plan to sign-off.']) await expect(plan.getByText(words, { exact: true })).toBeVisible();
      await plan.getByRole('button', { name: /^Open the plan/ }).click();
      await expect.poll(() => sinkLines(w.openSink).length, { timeout: 30_000 }).toBe(1);
      const file = fileURLToPath(sinkLines(w.openSink)[0]?.url as string);
      expect(file.startsWith(w.liveAppDir + path.sep)).toBe(true);
      expect(file.endsWith(PLAN_PAGE)).toBe(true);
      expect(readFileSync(file, 'utf8')).toContain('The committed plan of the live walk.');
    });

    await step('5. Quit the app; the host and the fake live on; launch again on the same app folder: Running since the same time, the same session', async () => {
      const session = readRunFile(routerFiles(w.routerFolder).run)?.session;
      expect(session).toBeTruthy();
      await main().close();
      app = null;
      page = null;
      expect(alive(hostPid)).toBe(true);
      expect(alive(claudePid)).toBe(true);
      app = await launchApp(appEnv(w));
      page = await main().firstWindow();
      await holdDialogs(main(), w, []);
      await projects();
      await expect(win().getByText(since, { exact: true })).toBeVisible({ timeout: 30_000 });
      const run = readRunFile(routerFiles(w.routerFolder).run);
      expect([run?.pid, run?.claudePid, run?.session]).toEqual([hostPid, claudePid, session]);
    });

    await step('6. Approve on the plan after the reopen reaches the same fake as exactly one more line; the plan moves to building; the result item appears under the epic', async () => {
      await items();
      await item(win(), LIVE_TITLES.plan).getByRole('button', { name: 'Approve', exact: true }).click();
      await expect.poll(() => userLines(w), { timeout: 30_000 }).toEqual([READY_LINE, APPROVE_LINE]);
      expect(fakeRecord(w.record).filter((r) => 'argv' in r).map((r) => r.pid)).toEqual([claudePid]);
      await expect(item(win(), LIVE_TITLES.plan).getByText('building', { exact: true })).toBeVisible({ timeout: 30_000 });
      await expect(item(win(), LIVE_TITLES.result)).toBeVisible({ timeout: 30_000 });
      // Under the epic: its card is a section named for it (a region), each item a group inside (Items.tsx).
      await expect(win().getByRole('region', { name: LIVE_TITLES.epic, exact: true }).getByRole('group', { name: LIVE_TITLES.result, exact: true })).toBeVisible();
      await expect(item(win(), LIVE_TITLES.ready)).toHaveCount(0);
    });

    await step('7. Start router is off while it runs (a second start is refused)', async () => {
      await projects();
      await expect(win().getByText(since, { exact: true })).toBeVisible();
      await expect(win().getByRole('button', { name: 'Start router' })).toHaveCount(0);
      await items();
    });

    await step('8. Sign off on the result item: the checked path in the temp repository, its confirm answered Sign off; the mr note at the tip', async () => {
      const n = (await shown(main())).length;
      await answerNext(main(), 'Sign off the work unit');
      await item(win(), LIVE_TITLES.result).getByRole('button', { name: 'Sign off…' }).click();
      await expect.poll(async () => (await shown(main())).length).toBe(n + 1);
      const box = (await shown(main()))[n] as Shown;
      expect(box.title).toBe('Sign off the work unit');
      expect(box.detail).toContain(`keel mr confirm wu ${w.tip(UNIT.branch)}`);
      await expect.poll(() => w.hasNote('mr', UNIT.branch), { timeout: 90_000 }).toBe(true);
    });

    await step('9. A normal command: one press types its line in Keel\'s terminal in its folder, without Return; the test presses Return; the proof file appears', async () => {
      const n = (await shown(main())).length;
      const opened = main().waitForEvent('window');
      await item(win(), LIVE_TITLES.result).getByRole('button', { name: 'Run the tests' }).click();
      const term = await opened;
      await term.waitForTimeout(2_000);
      expect(existsSync(path.join(w.folders.unit, NORMAL_PROOF))).toBe(false);
      await lineAlone(term, PROMPT, `pwd > ${NORMAL_PROOF}`);
      await term.keyboard.press('Enter');
      await screenOnFail(term, 'after Return', () => expect.poll(() => (existsSync(path.join(w.folders.unit, NORMAL_PROOF)) ? readFileSync(path.join(w.folders.unit, NORMAL_PROOF), 'utf8').trim() : ''), { timeout: 30_000 }).toBe(w.folders.unit));
      expect((await shown(main())).length).toBe(n);
      await term.close();
    });

    await step('10. A needs-review command: the dialog shows the line, the folder and why; Cancel runs nothing; Type it types it, without Return; Return runs it', async () => {
      const result = item(win(), LIVE_TITLES.result);
      const n = (await shown(main())).length;
      await answerNext(main(), 'Cancel');
      await result.getByRole('button', { name: 'Remove the scratch…' }).click();
      await expect.poll(async () => (await shown(main())).length).toBe(n + 1);
      const box = (await shown(main()))[n] as Shown;
      expect(box.title).toBe('Review before it is typed: Remove the scratch');
      expect(box.buttons).toEqual(['Cancel', 'Type it']);
      for (const part of [`touch ${REVIEW_PROOF}`, w.project, 'It writes in the main folder; read it first.']) expect(box.detail).toContain(part);
      await expect(result.getByText('Not done: cancelled: nothing ran.')).toBeVisible();
      expect(existsSync(path.join(w.project, REVIEW_PROOF))).toBe(false);
      await answerNext(main(), 'Type it');
      const opened = main().waitForEvent('window');
      await result.getByRole('button', { name: 'Remove the scratch…' }).click();
      const term = await opened;
      await term.waitForTimeout(2_000);
      expect(existsSync(path.join(w.project, REVIEW_PROOF))).toBe(false);
      await lineAlone(term, PROMPT, `touch ${REVIEW_PROOF}`);
      await term.keyboard.press('Enter');
      await screenOnFail(term, 'after Return', () => expect.poll(() => existsSync(path.join(w.project, REVIEW_PROOF)), { timeout: 30_000 }).toBe(true));
      await term.close();
    });

    await step('11. A normal command naming git push shows as needs review, with the app\'s reason', async () => {
      const result = item(win(), LIVE_TITLES.result);
      await expect(result.getByText(`Push the branch: ${PUSH_LINE}, in ${w.folders.unit}`)).toBeVisible();
      await expect(result.getByRole('button', { name: 'Push the branch…' })).toBeVisible();
      await expect(result.getByText(/it pushes/)).toBeVisible();
    });

    await step('12. The hand-broken item is one problem line; its child draws under it', async () => {
      w.breakItem();
      await expect(win().getByText(`An item could not be read: ${BROKEN}: ${BROKEN_WHY}`)).toBeVisible({ timeout: 30_000 });
      await expect(item(win(), LIVE_TITLES.probeChild)).toBeVisible();
    });

    await step('13. Stop router: the confirm; Stopped at <time>, exit 0; the host and the fake gone; the items stay; an answer is refused', async () => {
      await projects();
      const n = (await shown(main())).length;
      await answerNext(main(), 'Stop');
      await win().getByRole('button', { name: 'Stop router…' }).click();
      await expect.poll(async () => (await shown(main())).length).toBe(n + 1);
      await expect(win().getByText(/^Stopped at \d\d:\d\d, exit 0\.$/)).toBeVisible({ timeout: 60_000 });
      expect(readExit(w.routerFolder)?.code).toBe(0);
      expect(existsSync(routerFiles(w.routerFolder).run)).toBe(false);
      await expect.poll(() => alive(hostPid) || alive(claudePid), { timeout: 30_000 }).toBe(false);
      expect(w.storeItems()).toEqual(expect.arrayContaining([IDS.epic, IDS.plan, IDS.result]));
      w.put({ schema: 'item/v1', id: 'after-stop', parent: IDS.epic, title: 'A question after the stop', status: { word: 'Waiting', tone: 'info' }, badges: [], tags: [], text: [], links: [], actions: [{ id: 'answer', label: 'Answer', level: 'predefined', kind: 'answer', prompt: 'Go on?', choices: ['yes', 'no'], typed: true }], 'needs-you': true });
      await items();
      const q = item(win(), 'A question after the stop');
      await q.getByRole('button', { name: 'yes', exact: true }).click();
      // E-APPTALK.W1, A23: the answer's state under the item, with what to do.
      await expect(q.getByText(NOT_SENT_NO_ROUTER)).toBeVisible();
    });
  } finally {
    if (app !== null) await (app as ElectronApplication).close().catch(() => undefined);
    w.close();
  }
});
