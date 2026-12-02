// E-APPLIVE.W3's walk of the Items screen (the W3 plan's test-plan.e2e): Playwright drives the unpackaged app,
// built by `pnpm build:e2e`, on the world of e2e/items-world.ts - the sign world with the router's store written
// by the real scripts/router-app.sh - and a temp app folder (KEEL_APP_DIR). Every macOS dialog is answered
// inside the test by Playwright's hold on the main process; the app gains no switch that confirms for it. The
// walk: every place drawn and Items in the nav; the doc link opens the committed page; an answer is refused while
// no router runs and the item still waits; the sync mark's banner and its waiting commands; a needs-review
// command runs nothing on Cancel and runs on Run; a normal command runs on one press in the app's terminal;
// Sign off… runs the checked path in the temp repository; the broken item's problem line.
// The owner's command, never a worker's (his ruling of 2026-11-30, R74): cd app && pnpm e2e -- items.e2e.spec.ts.
// test/integration/e2e-world.test.ts reads the same world through the main part in keel check.

import { NOT_SENT_NO_ROUTER } from '../src/shared/router.ts';
import { test, expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchApp } from './launch.ts';
import { lineAlone, screenOnFail } from './term-screen.ts';
import { sinkLines } from './world.ts';
import { PROMPT, UNIT } from './sign-world.ts';
import { makeItemsWorld, BROKEN, BROKEN_WHY, NORMAL_PROOF, REVIEW_PROOF, TITLES, type ItemsWorld } from './items-world.ts';

const PAGE = /^app:\/\/keel\//;

interface Shown {
  title: string;
  message: string;
  detail: string;
  buttons: string[];
  answered: string;
}

function appEnv(w: ItemsWorld): Record<string, string> {
  const env = w.appEnv(process.env);
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.NODE_OPTIONS;
  return env;
}

/** Every message box the main part shows is recorded and answered with the next label queued (Cancel when none is). */
async function holdDialogs(app: ElectronApplication, w: ItemsWorld): Promise<void> {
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
  }, { project: w.project, queue: [w.keel, w.git] });
}

const answerNext = (app: ElectronApplication, ...labels: string[]) => app.evaluate((_e, l) => void (globalThis as unknown as { __answers: string[] }).__answers.push(...l), labels);
const shown = (app: ElectronApplication): Promise<Shown[]> => app.evaluate(() => (globalThis as unknown as { __shown: Shown[] }).__shown);

function item(page: Page, title: string): Locator {
  return page.getByRole('group', { name: title, exact: true });
}

test('E-APPLIVE.W3: the Items screen - every place, the doc link, an answer with no router, the catch-up banner, a needs-review and a normal command, Sign off…, the broken item', async () => {
  const w = makeItemsWorld('e2e-items');
  w.seed();
  let app: ElectronApplication | null = null;
  let page: Page | null = null;
  const win = (): Page => {
    if (page === null) throw new Error('no window: step 1 did not launch the app');
    return page;
  };
  const main = (): ElectronApplication => {
    if (app === null) throw new Error('no app: step 1 did not launch it');
    return app;
  };
  const step = (title: string, body: () => Promise<void>) =>
    test.step(title, async () => {
      try {
        await body();
      } catch (e) {
        const text = page === null ? '(no window)' : await page.locator('body').innerText({ timeout: 2_000 }).catch((err: unknown) => `(unreadable: ${String(err)})`);
        const boxes = app === null ? [] : await shown(app).catch(() => []);
        console.error([`--- step ${title.split(' ')[0]} failed; the window shows:`, text, '--- dialogs:', JSON.stringify(boxes, null, 1), '--- open sink:', JSON.stringify(sinkLines(w.openSink)), '---'].join('\n'));
        throw e;
      }
    });
  try {
    await step('1. Launch on a temp app folder; keel and git chosen; the project added; Items in place of Waits on you', async () => {
      app = await launchApp(appEnv(w));
      page = await main().firstWindow();
      expect(page.url()).toMatch(PAGE);
      await holdDialogs(main(), w);
      await expect(win().getByRole('heading', { level: 1, name: 'Projects' })).toBeVisible();
      for (const tool of ['keel', 'git']) {
        await win().getByRole('group', { name: tool }).getByRole('button', { name: 'Choose…' }).click();
        await expect(win().getByText('Saved: Keel uses the chosen file.')).toBeVisible();
      }
      await win().getByRole('button', { name: 'Add a project…' }).click();
      await expect(win().getByText('Project added.')).toBeVisible();
      await win().getByRole('button', { name: /^Items \(\d+\)$/ }).click({ timeout: 75_000 });
      await expect(win().getByRole('heading', { level: 1, name: 'Items' })).toBeVisible();
      await expect(win().getByRole('button', { name: /^Waits on you/ })).toHaveCount(0);
    });

    await step('2. Every place drawn: the epic card with its plan and result inside, their statuses, badges (the former tags among them), description and links; the broken item\'s line with its child', async () => {
      for (const title of [TITLES.epic, TITLES.plan, TITLES.result, TITLES.probeChild]) await expect(item(win(), title)).toBeVisible();
      const epic = item(win(), TITLES.epic);
      for (const words of ['building', '1 part', 'epic', 'W1 to sign.']) await expect(epic.getByText(words, { exact: true })).toBeVisible();
      await expect(item(win(), TITLES.plan).getByText('Waits on you', { exact: true })).toBeVisible();
      await expect(win().getByText(`An item could not be read: ${BROKEN}: ${BROKEN_WHY}`)).toBeVisible();
      const result = item(win(), TITLES.result);
      await expect(result.getByText(`Run the tests: pwd > ${NORMAL_PROOF}, in ${w.folders.unit}`)).toBeVisible();
      await expect(result.getByText(`Remove the scratch: touch ${REVIEW_PROOF}, in ${w.project}`)).toBeVisible();
    });

    await step('3. The doc link opens the committed page: a copy from the tip under the app folder', async () => {
      await item(win(), TITLES.epic).getByRole('button', { name: 'Result page' }).click();
      await expect.poll(() => sinkLines(w.openSink).length).toBe(1);
      const file = fileURLToPath(sinkLines(w.openSink)[0]?.url as string);
      expect(file.startsWith(w.appDir + path.sep)).toBe(true);
      expect(file.endsWith(UNIT.report)).toBe(true);
      expect(readFileSync(file, 'utf8')).toContain('The result.');
    });

    await step('4. An answer while no router runs is refused in W2\'s words; the item still waits', async () => {
      const plan = item(win(), TITLES.plan);
      await plan.getByRole('button', { name: 'Approve', exact: true }).click();
      // E-APPTALK.W1, A23: the answer's state under the item, with what to do.
      await expect(plan.getByText(NOT_SENT_NO_ROUTER)).toBeVisible();
      await expect(plan.getByText('Waits on you', { exact: true })).toBeVisible();
    });

    await step('5. The sync mark set: the banner, and the commands wait; cleared, they come back', async () => {
      w.router('start', 'keel-w3');
      await expect(win().getByText(/^The router is catching up since .+: commands wait; sign-offs and links work\.$/)).toBeVisible({ timeout: 30_000 });
      const result = item(win(), TITLES.result);
      await expect(result.getByRole('button', { name: 'Run the tests' })).toBeDisabled();
      await expect(result.getByRole('button', { name: 'Remove the scratch…' })).toBeDisabled();
      await expect(result.getByRole('button', { name: 'Sign off…' })).toBeEnabled();
      w.router('sync', 'end');
      await expect(win().getByText(/^The router is catching up since/)).toHaveCount(0, { timeout: 30_000 });
      await expect(result.getByRole('button', { name: 'Run the tests' })).toBeEnabled();
    });

    await step('6. A needs-review command: its dialog shows the line, the folder and why; Cancel runs nothing; Type it types it in the app\'s terminal, run only on his Return', async () => {
      const result = item(win(), TITLES.result);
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
      // Typed, never run (the owner's ruling of 2026-11-30): nothing until his Return.
      await term.waitForTimeout(2_000);
      expect(existsSync(path.join(w.project, REVIEW_PROOF))).toBe(false);
      await lineAlone(term, PROMPT, `touch ${REVIEW_PROOF}`);
      await term.keyboard.press('Enter');
      await screenOnFail(term, 'after Return', () => expect.poll(() => existsSync(path.join(w.project, REVIEW_PROOF)), { timeout: 30_000 }).toBe(true));
      await term.close();
    });

    await step('7. A normal command is typed on one press in the app\'s terminal, in its folder, and runs on his Return', async () => {
      const n = (await shown(main())).length;
      const opened = main().waitForEvent('window');
      await item(win(), TITLES.result).getByRole('button', { name: 'Run the tests' }).click();
      const term = await opened;
      await term.waitForTimeout(2_000);
      expect(existsSync(path.join(w.folders.unit, NORMAL_PROOF))).toBe(false);
      await lineAlone(term, PROMPT, `pwd > ${NORMAL_PROOF}`);
      await term.keyboard.press('Enter');
      await screenOnFail(term, 'after Return', () => expect.poll(() => (existsSync(path.join(w.folders.unit, NORMAL_PROOF)) ? readFileSync(path.join(w.folders.unit, NORMAL_PROOF), 'utf8').trim() : ''), { timeout: 30_000 }).toBe(w.folders.unit));
      expect((await shown(main())).length).toBe(n);
      await term.close();
    });

    await step('8. Sign off… runs the checked path in the temp repository: today\'s dialog, then the sign-off note', async () => {
      const n = (await shown(main())).length;
      await answerNext(main(), 'Sign off the work unit');
      await item(win(), TITLES.result).getByRole('button', { name: 'Sign off…' }).click();
      await expect.poll(async () => (await shown(main())).length).toBe(n + 1);
      const box = (await shown(main()))[n] as Shown;
      expect(box.title).toBe('Sign off the work unit');
      expect(box.detail).toContain(`keel mr confirm wu ${w.tip(UNIT.branch)}`);
      await expect.poll(() => w.hasNote('mr', UNIT.branch), { timeout: 90_000 }).toBe(true);
    });
  } finally {
    if (app !== null) await (app as ElectronApplication).close().catch(() => undefined);
    w.close();
  }
});
