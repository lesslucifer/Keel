// E-APPTALK's epic test (the epic plan's e2e-plan; written by W3, the epic's last part): Playwright drives the
// unpackaged app on the world of e2e/applive-world.ts. The app folder (KEEL_APP_DIR) lies where the inbox script
// looks for it, under a short temp HOME, so the real scripts/router-app.sh inbox wait finds the same folder the app
// writes. The walk: (1) a message on Items reaches the app's router, shows Sent, and its reply shows under it;
// Projects counts what Items counts. (2) The app's router is stopped; a fake outside router runs in the checkout
// and the real watch runs in a loop as its background command, logging each line; the Items line names it with its
// pid and says its watch is on; an answer and a message both reach the log as their exact lines and show Read; the
// reply the router puts shows under the message. (3) A claude that writes to its error output and exits shows
// that reason on the Router card. (4) A free line's Copy command puts its command on the clipboard and reaches
// the router nothing.
// The owner's command, never a worker's (owner ruling 2026-11-30, option B): cd app && pnpm e2e apptalk.e2e.spec.ts.

import { test, expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import path from 'node:path';
import { launchApp } from './launch.ts';
import { onPath } from './world.ts';
import { makeLiveWorld, IDS, LIVE_TITLES, READY_TEXT, type LiveWorld } from './applive-world.ts';
import { afterStart, fakeRecord } from '../test/support/router.ts';
import { routerFiles, routerFolder } from '../src/main/router/args.ts';
import { readRunFile } from '../src/main/router/run-file.ts';
import { shQuote } from '../src/shared/items.ts';

const PAGE = /^app:\/\/keel\//;
/** A message the fake router answers with its reply item (its REPLY rule). */
const MESSAGE = 'Also look at the slow test run, REPLY please';
const OUTSIDE_MESSAGE = 'go on with E-A.W1 while I am away';
const ERR_LINE = 'Error: this folder is not trusted';

interface Shown {
  message: string;
  detail: string;
  buttons: string[];
}

/** Every message box is answered with the next queued label (Cancel when none is); file choices come from the queue. */
async function holdDialogs(app: ElectronApplication, project: string, queue: string[]): Promise<void> {
  await app.evaluate(({ dialog }, files) => {
    const g = globalThis as unknown as { __shown: Shown[]; __answers: string[] };
    g.__shown = [];
    g.__answers = [];
    dialog.showMessageBox = (async (...args: unknown[]) => {
      const o = (args.length > 1 ? args[1] : args[0]) as { message: string; detail?: string; buttons: string[]; cancelId?: number };
      const want = g.__answers.shift() ?? 'Cancel';
      const at = o.buttons.indexOf(want);
      g.__shown.push({ message: o.message, detail: o.detail ?? '', buttons: [...o.buttons] });
      return { response: at < 0 ? (o.cancelId ?? 0) : at, checkboxChecked: false };
    }) as unknown as typeof dialog.showMessageBox;
    dialog.showOpenDialog = (async (...args: unknown[]) => {
      const o = (args.length > 1 ? args[1] : args[0]) as { properties?: string[] };
      const file = o.properties?.includes('openFile') ? files.queue.shift() : files.project;
      return { canceled: file === undefined, filePaths: file === undefined ? [] : [file] };
    }) as unknown as typeof dialog.showOpenDialog;
  }, { project, queue });
}
const answerNext = (app: ElectronApplication, ...labels: string[]) => app.evaluate((_e, l) => void (globalThis as unknown as { __answers: string[] }).__answers.push(...l), labels);
const shownCount = (app: ElectronApplication): Promise<number> => app.evaluate(() => (globalThis as unknown as { __shown: Shown[] }).__shown.length);
const clipboardText = (app: ElectronApplication): Promise<string> => app.evaluate(({ clipboard }) => clipboard.readText());

const item = (page: Page, title: string): Locator => page.getByRole('group', { name: title, exact: true });
const userLines = (w: LiveWorld): string[] => afterStart(w.record).map((l) => (JSON.parse(l) as { message: { content: string } }).message.content);
const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

test('E-APPTALK: the epic\'s walk - a message and its reply, an answer and a message to a router outside the app through its inbox, a start that fails says why, a command\'s Done', async () => {
  test.setTimeout(10 * 60_000);
  const w = makeLiveWorld('e2e-apptalk');
  // HOME for the outside watch, holding the app folder where the script looks for it (short, for the app's socket).
  const home = realpathSync(mkdtempSync('/tmp/kh-'));
  chmodSync(home, 0o700);
  const appDir = process.platform === 'darwin' ? path.join(home, 'Library', 'Application Support', 'Keel') : path.join(home, '.config', 'Keel');
  mkdirSync(appDir, { recursive: true, mode: 0o700 });
  const folder = routerFolder(appDir, w.project);
  const watchLog = path.join(w.root, 'watch.log');
  const loop: { child: ChildProcess | null } = { child: null };
  const stopLoop = () => {
    const pid = loop.child?.pid;
    if (pid !== undefined) try { process.kill(-pid, 'SIGKILL'); } catch { /* gone */ }
    loop.child = null;
  };
  let app: ElectronApplication | null = null;
  let page: Page | null = null;
  const win = (): Page => {
    if (page === null) throw new Error('no window');
    return page;
  };
  const main = (): ElectronApplication => {
    if (app === null) throw new Error('no app');
    return app;
  };
  const envOf = (more: Record<string, string> = {}): Record<string, string> => {
    const env: Record<string, string> = { ...w.liveEnv(process.env), KEEL_APP_DIR: appDir, ...more };
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.NODE_OPTIONS;
    return env;
  };
  const projects = async () => {
    await win().getByRole('navigation', { name: 'Screens' }).getByRole('button', { name: 'Projects', exact: true }).click();
    await expect(win().getByRole('heading', { level: 1, name: 'Projects' })).toBeVisible();
  };
  const items = async () => {
    await win().getByRole('button', { name: /^Items \(\d+\)$/ }).click({ timeout: 75_000 });
    await expect(win().getByRole('heading', { level: 1, name: 'Items' })).toBeVisible();
  };
  const box = () => win().getByRole('form', { name: 'Your messages to the router' });
  const send = async (text: string) => {
    await box().getByRole('textbox', { name: 'Tell the router' }).fill(text);
    await box().getByRole('button', { name: 'Send' }).click();
  };
  const step = (title: string, body: () => Promise<void>) =>
    test.step(title, async () => {
      try {
        await body();
      } catch (e) {
        const text = page === null ? '(no window)' : await page.locator('body').innerText({ timeout: 2_000 }).catch(() => '(unreadable)');
        const log = existsSync(watchLog) ? readFileSync(watchLog, 'utf8') : '(no watch log)';
        console.error([`--- step ${title.split(' ')[0]} failed; the window shows:`, text, '--- the watch log:', log, '--- the fake\'s record:', JSON.stringify(fakeRecord(w.record), null, 1), '---'].join('\n'));
        throw e;
      }
    });
  try {
    await step('1. Start router; a message shows Sent, the fake\'s reply shows under it and it reads Answered; Projects counts what Items counts', async () => {
      app = await launchApp(envOf());
      page = await main().firstWindow();
      expect(page.url()).toMatch(PAGE);
      await holdDialogs(main(), w.project, [w.keel, w.git, w.claude]);
      for (const tool of ['keel', 'git', 'claude']) {
        await win().getByRole('group', { name: tool }).getByRole('button', { name: 'Choose…' }).click();
        await expect(win().getByText('Saved: Keel uses the chosen file.')).toBeVisible();
      }
      await win().getByRole('button', { name: 'Add a project…' }).click();
      await expect(win().getByText('Project added.')).toBeVisible();
      await win().getByRole('button', { name: 'Start router' }).click();
      await expect(win().getByText(/^Running since \d\d:\d\d\.$/)).toBeVisible({ timeout: 30_000 });
      await items();
      w.releaseCatchUp();
      await expect(item(win(), LIVE_TITLES.ready)).toBeVisible({ timeout: 30_000 });
      await send(MESSAGE);
      await expect.poll(() => userLines(w), { timeout: 30_000 }).toContain(`Owner (app): message m1: ${MESSAGE}`);
      const m1 = box().getByRole('group', { name: 'Message m1' });
      await expect(m1.getByText(/^Sent at \d\d:\d\d( [AP]M)?\. Answered at \d\d:\d\d( [AP]M)?\.$/)).toBeVisible({ timeout: 30_000 });
      await expect(m1.getByLabel("The router's reply to m1")).toBeVisible();
      const n = (await win().getByRole('button', { name: /^Items \(\d+\)$/ }).innerText()).match(/\((\d+)\)/)?.[1];
      await projects();
      await expect(win().getByRole('button', { name: `${n} wait on you` })).toBeVisible();
    });

    await step('2. Stop the app\'s router; a router outside the app with its watch running: an answer and a message reach the watch as their exact lines and show Read; its reply shows under the message', async () => {
      const n = await shownCount(main());
      await answerNext(main(), 'Stop');
      await win().getByRole('button', { name: 'Stop router…' }).click();
      await expect.poll(() => shownCount(main())).toBe(n + 1);
      await expect(win().getByText(/^Stopped at \d\d:\d\d, exit 0\.$/)).toBeVisible({ timeout: 60_000 });
      const outside = w.startOutside();
      const pid = outside.pid as number;
      // The outside router's background command: the real watch, re-armed after each wake, as keel-router says.
      const env = { PATH: [path.dirname(w.git), path.dirname(onPath('jq')), '/usr/bin', '/bin'].join(':'), HOME: home, LANG: 'C', ROUTER_APP_INBOX_POLL: '1' };
      loop.child = spawn('/bin/sh', ['-c', `while :; do "$0" inbox wait >> "$1" 2>&1; sleep 1; done`, path.join(w.project, 'scripts', 'router-app.sh'), watchLog], { env, stdio: 'ignore', detached: true });
      await items();
      await expect(win().getByText(new RegExp(`^Your router runs outside the app \\(pid ${pid}, since .+\\)\\. Its inbox watch is on: your answers and messages reach it there\\.$`))).toBeVisible({ timeout: 60_000 });
      const ready = item(win(), LIVE_TITLES.ready);
      await ready.getByRole('textbox', { name: 'Or type your answer' }).fill(READY_TEXT);
      await ready.getByRole('button', { name: 'Send' }).click();
      await expect.poll(() => (existsSync(watchLog) ? readFileSync(watchLog, 'utf8') : ''), { timeout: 30_000 }).toContain(`Owner (app): ${IDS.ready} answer: ${READY_TEXT}\n`);
      await expect(ready.getByText(/^Read by your router at \d\d:\d\d( [AP]M)?: /)).toBeVisible({ timeout: 30_000 });
      await send(OUTSIDE_MESSAGE);
      await expect.poll(() => readFileSync(watchLog, 'utf8'), { timeout: 30_000 }).toContain(`Owner (app): message m2: ${OUTSIDE_MESSAGE}\n`);
      const m2 = box().getByRole('group', { name: 'Message m2' });
      await expect(m2.getByText(/Read at \d\d:\d\d/)).toBeVisible({ timeout: 30_000 });
      // The router outside the app answers by the recipe: its reply item, put with the real script.
      w.put({ schema: 'item/v2', code: 'reply-m2', type: 'notice', name: 'Reply to m2', description: ['On it.'], status: 'done', badges: [], links: [], actions: [], 'needs-user': false });
      await expect(m2.getByText('On it.')).toBeVisible({ timeout: 30_000 });
      await expect(m2.getByText(/Answered at \d\d:\d\d/)).toBeVisible();
      // Nothing reached the app's stopped router.
      expect(userLines(w).filter((l) => l.includes(OUTSIDE_MESSAGE))).toEqual([]);
      outside.kill('SIGKILL');
    });

    await step('3. A claude that writes to its error output and exits: the Router card says it could not start, with what it said', async () => {
      stopLoop();
      await main().close();
      app = await launchApp(envOf({ FAKE_CLAUDE_MODE: 'die', FAKE_CLAUDE_STDERR: ERR_LINE }));
      page = await main().firstWindow();
      await holdDialogs(main(), w.project, []);
      await projects();
      await win().getByRole('button', { name: 'Start router' }).click();
      await expect(win().getByText('Could not start', { exact: true })).toBeVisible({ timeout: 60_000 });
      await expect(win().getByText(new RegExp(`claude said: ${ERR_LINE}\\. If claude has not run in this folder before`))).toBeVisible();
      await expect(win().getByText(/^Running since/)).toHaveCount(0);
    });

    await step('4. A free line: one Copy command puts its command on the clipboard and sends the router nothing', async () => {
      await main().close();
      rmSync(routerFiles(folder).exit, { force: true });
      app = await launchApp(envOf());
      page = await main().firstWindow();
      await holdDialogs(main(), w.project, []);
      await projects();
      await win().getByRole('button', { name: 'Start router' }).click();
      await expect(win().getByText(/^Running since \d\d:\d\d\.$/)).toBeVisible({ timeout: 30_000 });
      const before = userLines(w).length;
      w.put({
        schema: 'item/v2', code: 'run-tests', type: 'notice', name: 'Run the tests', description: [], status: 'waiting', badges: [], links: [],
        actions: [
          { id: 'test', label: 'Run the tests', level: 'needs-review', line: 'true', folder: w.project, why: 'Check it once more.' },
        ],
        'needs-user': true,
      });
      await items();
      const run = item(win(), 'Run the tests');
      await expect(run.getByRole('button', { name: 'Cancel', exact: true })).toHaveCount(0);
      await run.getByRole('button', { name: 'Copy command', exact: true }).click();
      await expect.poll(() => clipboardText(main()), { timeout: 30_000 }).toBe(`cd ${shQuote(w.project)} && true`);
      // Nothing ran in the app and nothing reached the router.
      expect(userLines(w).slice(before)).toEqual([]);
      const r = readRunFile(routerFiles(folder).run);
      for (const p of [r?.claudePid, r?.pid]) if (p !== undefined && alive(p)) process.kill(p, 'SIGKILL');
    });
  } finally {
    stopLoop();
    if (app !== null) await (app as ElectronApplication).close().catch(() => undefined);
    const r = readRunFile(routerFiles(folder).run);
    for (const p of [r?.claudePid, r?.pid]) if (p !== undefined) try { process.kill(p, 'SIGKILL'); } catch { /* gone */ }
    rmSync(home, { recursive: true, force: true });
    w.close();
  }
});
