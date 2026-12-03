// E-APPLIST's epic test (DEC-75): Playwright drives the unpackaged app, built by `pnpm build:e2e` (Vite's
// bundles only, the shipped page served from app://keel/ under the packaged content policy), on the
// world of e2e/world.ts: a temp keel project the real router-app.sh, the watchdog's facts step and
// notify-owner.py --send write to, and a temp app folder (KEEL_APP_DIR), so the owner's Keel, its folder
// and its single-instance lock are never touched. Alerts go to KEEL_APP_ALERT_SINK, Open's URLs to
// KEEL_APP_OPEN_SINK, and KEEL_APP_SILENCE_MS shortens the 15 minutes before 'router not heard'.
// Each step of the epic's flow is one named step; a step fails when the screen or a sink does not show
// what it looks for within expect's wait. Run by hand: cd app && pnpm e2e (never in keel check, DEC-73).
// test/integration/e2e-world.test.ts walks the same world through the reader, with no Electron.

import { test, expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_ROOT } from './build.ts';
import { appArgs, launchApp } from './launch.ts';
import { makeWorld, sinkLines, EDITED_HTML, PLAN_UNIT, QUESTION, ROUTER, WORKER_UNIT, type World } from './world.ts';
import { SECOND_LAUNCH } from '../src/main/instance.ts';
import { withStore } from '../test/support/router.ts';

/** Long enough that no step outlives it with the watchdog's tick at each step's start; step 11 waits it out. */
const SILENCE_MS = 45_000;
const PAGE = /^app:\/\/keel\//;
/** A console line the page's content policy writes when it refuses something. */
const REFUSAL = /Content[- ]Security[- ]Policy|Refused to (load|execute|apply|connect|frame|create)/i;

interface Running {
  app: ElectronApplication;
  page: Page;
}

/** The environment the app runs with: the world's seams, and nothing that would make Electron run as Node. */
function appEnv(w: World): Record<string, string> {
  const env = w.appEnv(SILENCE_MS);
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.NODE_OPTIONS;
  return env;
}

/** Launch the app on the world's app folder; every window's console refusals and page errors are collected. */
async function launch(w: World, refusals: string[]): Promise<Running> {
  const app = await launchApp(appEnv(w));
  const watch = (p: Page) => {
    p.on('console', (m) => {
      if (REFUSAL.test(m.text())) refusals.push(`${p.url()}: ${m.text()}`);
    });
    p.on('pageerror', (e) => refusals.push(`${p.url()}: page error: ${e.message}`));
  };
  app.on('window', watch);
  const page = await app.firstWindow();
  watch(page);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  expect(page.url()).toMatch(PAGE);
  return { app, page };
}

/** A group of the list (Yours, Not yours, Sent) by its heading. */
function group(page: Page, name: 'Yours' | 'Not yours' | 'Sent'): Locator {
  return page.locator('section').filter({ has: page.getByRole('heading', { level: 2, name: new RegExp(`^${name}[ :,]`) }) });
}

/** An item row in a group, by its title. */
function item(page: Page, where: 'Yours' | 'Not yours' | 'Sent', title: string): Locator {
  return group(page, where).getByRole('group', { name: title, exact: true });
}

/** The router's state as the project's store holds it: run, last number and keys, for a failed step's printout. */
function routerState(w: World): string {
  const file = path.join(w.project, '.router', 'app', 'store.db');
  if (!existsSync(file)) return '(no store.db: the router has not started)';
  try {
    const st = withStore(w.project, (db) => db.prepare('SELECT run, n, "values" FROM router_state WHERE one = 1').get() as { run: string; n: number; values: string } | undefined);
    return st === undefined ? '(no router state yet)' : JSON.stringify({ run: st.run, n: st.n, values: JSON.parse(st.values) as Record<string, unknown> });
  } catch (e) {
    return `(unreadable: ${e instanceof Error ? e.message : String(e)})`;
  }
}

test('E-APPLIST: from a router line to the item on screen and out again, alerts, Open, Mark sent, restarts and silence', async () => {
  const w = makeWorld('e2e-walk');
  const refusals: string[] = [];
  let running: Running | null = null;
  const alerts = () => sinkLines(w.alertSink);
  let page: Page | null = null;
  /** One named step; when it fails, what the window shows, the two sinks and the router's state are printed with the error. */
  const step = (title: string, body: () => Promise<void>) =>
    test.step(title, async () => {
      try {
        await body();
      } catch (e) {
        const shown = page === null ? '(no window)' : await page.locator('body').innerText({ timeout: 2_000 }).catch((err: unknown) => `(unreadable: ${String(err)})`);
        console.error(
          [`--- step ${title.split(' ')[0]} failed; the window shows:`, shown, '--- alert sink:', JSON.stringify(alerts()), '--- open sink:', JSON.stringify(sinkLines(w.openSink)), '--- router state:', routerState(w), '---'].join('\n'),
        );
        throw e;
      }
    });
  /** The window, once step 1 has launched it. */
  const win = (): Page => {
    if (page === null) throw new Error('no window: step 1 did not launch the app');
    return page;
  };
  try {
    const planTip = w.tip(PLAN_UNIT.branch);

    await step('1. Launch on a temp app folder; Projects: Add (the folder dialog answered in the main part); Waits on you, empty', async () => {
      running = await launch(w, refusals);
      page = running.page;
      await running.app.evaluate(({ dialog }, dir) => {
        dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [dir] })) as unknown as typeof dialog.showOpenDialog;
      }, w.project);
      await expect(win().getByRole('heading', { level: 1, name: 'Projects' })).toBeVisible();
      await win().getByRole('button', { name: 'Add a project…' }).click();
      await expect(win().getByText('Project added.')).toBeVisible();
      await expect(win().getByText(w.name, { exact: true }).first()).toBeVisible();
      await win().getByRole('button', { name: /^Waits on you/ }).click();
      await expect(win().getByRole('heading', { level: 1, name: 'Waits on you' })).toBeVisible();
      await expect(win().getByText(/^The router has not started here/)).toBeVisible();
      await expect(win().getByRole('heading', { level: 2, name: 'Yours (0)' })).toBeVisible();
    });

    await step('2. Router start; the watchdog\'s tick (one busy worker on E-A.W2) and the stage building: work in motion under Not yours, naming the worker', async () => {
      w.routerApp('start', ROUTER);
      w.routerApp('stage', WORKER_UNIT.wu, 'building');
      w.tick();
      // The project had no .router/app/ when it was added, so nothing watched for it: the app reads the router's
      // first start at its minute's re-read (watcher/watch.ts), then watches the folder. A fresh heartbeat after
      // that read, since the minute may outlast KEEL_APP_SILENCE_MS.
      await expect(win().getByText(/^The router has not started here/)).toHaveCount(0, { timeout: 75_000 });
      w.tick();
      const building = item(win(), 'Not yours', 'Building');
      await expect(building).toBeVisible();
      // E-APPWORK.W2 (UC-APP-11): the worker line - its state, name and quiet time, with Attach - in place of 'Its worker: <name>'.
      await expect(building.getByText(new RegExp(`^Worker ${WORKER_UNIT.worker}( · quiet \\d+m)?$`))).toBeVisible();
      await expect(building.getByText('Busy', { exact: true })).toBeVisible();
      await expect(building.getByRole('button', { name: 'Attach' })).toBeVisible();
      await expect(building).not.toContainText(`Its worker: ${WORKER_UNIT.worker}`);
      await expect(building).toContainText(WORKER_UNIT.wu);
    });

    await step('3. Plan to read on E-A.W1, and the sender\'s message: under Yours; exactly one alert line, the project as subtitle', async () => {
      w.tick();
      w.routerApp('stage', PLAN_UNIT.wu, 'plan-to-read', planTip.slice(0, 7));
      const sent = w.send(`wu: ${PLAN_UNIT.wu}\nPlan to read: ${PLAN_UNIT.wu}\nThe plan is committed.`);
      expect(sent.stderr).toMatch(/the desk alert was written \(n \d+\)/);
      await expect(item(win(), 'Yours', 'Plan to read')).toBeVisible();
      await expect.poll(() => alerts().length).toBe(1);
      expect(alerts()[0]).toMatchObject({ title: `Plan to read: ${PLAN_UNIT.wu}`, subtitle: w.name, body: 'The plan is committed.', wu: PLAN_UNIT.wu });
    });

    await step('4. The plan\'s working page edited, then Open: one file URL under the app folder, holding the page as committed', async () => {
      w.editPlanPage(EDITED_HTML);
      await item(win(), 'Yours', 'Plan to read').getByRole('button', { name: 'Open the plan' }).click();
      await expect(win().getByText('Opened in your browser.')).toBeVisible();
      await expect.poll(() => sinkLines(w.openSink).length).toBe(1);
      const url = sinkLines(w.openSink)[0]?.url as string;
      expect(url).toMatch(/^file:\/\//);
      const file = fileURLToPath(url);
      expect(file.startsWith(w.appDir + path.sep)).toBe(true);
      expect(readFileSync(file).equals(w.committedPage(PLAN_UNIT.branch))).toBe(true);
    });

    await step('5. Mark sent: under Sent. Quit and launch again on the same app folder: still under Sent, and no alert again', async () => {
      w.tick();
      await item(win(), 'Yours', 'Plan to read').getByRole('button', { name: 'Mark sent' }).click();
      await expect(item(win(), 'Sent', 'Plan to read')).toBeVisible();
      await (running as Running).app.close();
      running = null;
      w.tick();
      running = await launch(w, refusals);
      page = running.page;
      await expect(win().getByRole('heading', { level: 1, name: 'Waits on you' })).toBeVisible();
      await expect(item(win(), 'Sent', 'Plan to read')).toBeVisible();
      await expect(item(win(), 'Not yours', 'Building')).toBeVisible();
      expect(alerts()).toHaveLength(1);
    });

    await step('6. A second launch on the same app folder while the first runs: it says so on stderr and quits; the first window stays', async () => {
      const electronPath = createRequire(import.meta.url)('electron') as string;
      const second = spawn(electronPath, appArgs(), { cwd: APP_ROOT, env: appEnv(w), stdio: ['ignore', 'pipe', 'pipe'] });
      let stderr = '';
      second.stderr.setEncoding('utf8').on('data', (d: string) => (stderr += d));
      second.stdout.resume();
      const exited = await new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => resolve(false), 30_000);
        second.on('exit', () => {
          clearTimeout(timer);
          resolve(true);
        });
      });
      if (!exited) second.kill('SIGKILL');
      expect(exited, 'the second launch quits within 30 s').toBe(true);
      expect(stderr).toContain(SECOND_LAUNCH);
      await expect(win().getByRole('heading', { level: 1, name: 'Waits on you' })).toBeVisible();
      await expect(item(win(), 'Sent', 'Plan to read')).toBeVisible();
    });

    await step('7. Plan approved: the plan leaves', async () => {
      w.tick();
      w.routerApp('stage', PLAN_UNIT.wu, 'plan-approved', planTip.slice(0, 7));
      await expect(win().getByRole('heading', { level: 2, name: 'Sent, waiting for a sign (0)' })).toBeVisible();
      await expect(win().getByRole('group', { name: 'Plan to read', exact: true })).toHaveCount(0);
    });

    await step('8. A PASS review note on E-A.W1\'s tip: result to sign; the sign-off note: to merge; the merge into the epic: it leaves', async () => {
      w.tick();
      w.git('notes', '--ref=cr', 'add', '-m', JSON.stringify({ schema: 'cr/v1', verdict: 'PASS', blockers: 0, importants: 0, code_diff_hash: 'x' }), PLAN_UNIT.branch);
      await expect(item(win(), 'Yours', 'Result to sign')).toBeVisible();
      w.git('notes', '--ref=mr', 'add', '-m', '{"schema":"mr/v1"}', PLAN_UNIT.branch);
      await expect(item(win(), 'Yours', 'Result to merge')).toBeVisible();
      w.merge(PLAN_UNIT.branch, 'epic/E-A');
      await expect(win().getByRole('group', { name: /^Result to (sign|merge)$/ })).toHaveCount(0);
      await expect(win().getByRole('heading', { level: 2, name: 'Yours (0)' })).toBeVisible();
    });

    await step('9. A question by the sender: it enters, Show the question gives its text; one more alert line; the router deletes it: it leaves', async () => {
      w.tick();
      const asked = w.send(`question: ${QUESTION.name}\n${QUESTION.headline}\n${QUESTION.lines[0]}`);
      expect(asked.stderr).toMatch(/the desk alert was written \(n \d+\)/);
      const question = item(win(), 'Yours', 'Question from the router');
      await expect(question).toBeVisible();
      await expect(question).toContainText(QUESTION.headline);
      await question.getByRole('button', { name: 'Show the question' }).click();
      await expect(question.getByRole('list', { name: 'The question' })).toHaveText(QUESTION.lines[0]);
      await expect.poll(() => alerts().length).toBe(2);
      expect(alerts()[1]).toMatchObject({ title: QUESTION.headline, subtitle: w.name, body: QUESTION.lines[0], wu: null });
      w.routerApp('del', `question/${QUESTION.name}`);
      await expect(win().getByRole('group', { name: 'Question from the router', exact: true })).toHaveCount(0);
    });

    await step('10. Main moves (not pushed); the router restarts: the worker and the stage are gone, git\'s item stays', async () => {
      w.tick();
      w.git('commit', '-q', '--allow-empty', '-m', 'on main');
      await expect(item(win(), 'Yours', 'Main not pushed')).toBeVisible();
      w.routerApp('start', ROUTER);
      await expect(win().getByRole('heading', { level: 2, name: 'Not yours: a worker acts (0)' })).toBeVisible();
      await expect(item(win(), 'Yours', 'Main not pushed')).toBeVisible();
      expect(alerts()).toHaveLength(2);
    });

    await step(`11. No router line for ${SILENCE_MS / 1000} s (KEEL_APP_SILENCE_MS): 'router not heard'; one heartbeat: the bar goes`, async () => {
      const notHeard = win().getByText(/^The router is not heard/);
      await win().waitForTimeout(SILENCE_MS + 1_000);
      // A branch the list does not show, so the app reads now rather than at its minute's re-read.
      w.git('branch', 'e2e-nudge');
      await expect(notHeard).toBeVisible();
      await expect(item(win(), 'Yours', 'Main not pushed')).toBeVisible();
      w.tick();
      await expect(notHeard).toHaveCount(0);
      expect(alerts()).toHaveLength(2);
    });

    await step('Throughout: no content-policy refusal or page error; the page is app://keel/', async () => {
      expect(win().url()).toMatch(PAGE);
      await win().getByRole('button', { name: 'Projects' }).click();
      await expect(win().getByRole('heading', { level: 1, name: 'Projects' })).toBeVisible();
      expect(refusals).toEqual([]);
    });
  } finally {
    if (running !== null) await (running as Running).app.close().catch(() => undefined);
    w.close();
  }
});
