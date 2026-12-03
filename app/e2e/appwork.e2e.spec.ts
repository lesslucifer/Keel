// E-APPWORK's epic test (the epic plan's e2e-plan; written in W2, its open point 4): Playwright drives the unpackaged
// app, built by `pnpm build:e2e`, on the world of e2e/appwork-world.ts - the sign world with the real
// scripts/router-app.sh and scripts/router-worker.sh in its main checkout; the watchdog's facts hook run once against a
// fake claude listing two workers (one busy with a report, one waiting on a prompt) and their fixture transcripts -
// and a temp app folder (KEEL_APP_DIR). The walk: the Workers tab lists both with their states, work units, branches,
// tasks, context and report; a router item with a diff link on the busy worker's branch shows its line; Attach on the
// waiting worker opens Keel's terminal in the main checkout with claude attach and its short id (its session's first 8 hex, E-APPRUN.W1) typed, and the shell's
// line holds that line alone: no Return was sent, nothing ran. The task, context and report come from E-APPWORK.W1's
// facts: this test passes once W1 is on the epic branch.
// The owner's command, never a worker's (his ruling of 2026-11-30, R74): cd app && pnpm e2e -- appwork.e2e.spec.ts.

import { test, expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { launchApp } from './launch.ts';
import { lineAlone } from './term-screen.ts';
import { PROMPT, UNIT } from './sign-world.ts';
import { makeWorkWorld, BUSY, TIED_TITLE, WAITING, type WorkWorld } from './appwork-world.ts';

const PAGE = /^app:\/\/keel\//;

function appEnv(w: WorkWorld): Record<string, string> {
  const env = w.appEnv(process.env);
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.NODE_OPTIONS;
  return env;
}

/** The file choices (keel, then git) and the project folder come from the world; any message box is cancelled. */
async function holdDialogs(app: ElectronApplication, w: WorkWorld): Promise<void> {
  await app.evaluate(({ dialog }, files) => {
    dialog.showMessageBox = (async (...args: unknown[]) => {
      const o = (args.length > 1 ? args[1] : args[0]) as { cancelId?: number };
      return { response: o.cancelId ?? 0, checkboxChecked: false };
    }) as unknown as typeof dialog.showMessageBox;
    dialog.showOpenDialog = (async (...args: unknown[]) => {
      const o = (args.length > 1 ? args[1] : args[0]) as { properties?: string[] };
      const file = o.properties?.includes('openFile') ? files.queue.shift() : files.project;
      return { canceled: file === undefined, filePaths: file === undefined ? [] : [file] };
    }) as unknown as typeof dialog.showOpenDialog;
  }, { project: w.project, queue: [w.keel, w.git] });
}

const group = (page: Page, name: string): Locator => page.getByRole('group', { name, exact: true });

test('E-APPWORK: the Workers screen lists the router\'s workers with their facts, an item shows its worker, and Attach types the line for your Return', async () => {
  const w = makeWorkWorld('e2e-appwork');
  w.seedWork();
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
        console.error([`--- step ${title.split(' ')[0]} failed; the window shows:`, text, '---'].join('\n'));
        throw e;
      }
    });
  try {
    await step('1. Launch on a temp app folder; keel and git chosen; the project added; the Workers tab counts two', async () => {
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
      await win().getByRole('button', { name: 'Workers (2)' }).click({ timeout: 75_000 });
      await expect(win().getByRole('heading', { level: 1, name: 'Workers' })).toBeVisible();
    });

    await step('2. Each worker\'s row: state, work unit, branch, task, context and last report; the router\'s line under them', async () => {
      const busy = group(win(), BUSY.name);
      await expect(busy.getByText('Busy', { exact: true })).toBeVisible();
      await expect(busy.getByText(new RegExp(`^${UNIT.wu.replace('.', '\\.')} · ${UNIT.branch} · tip [0-9a-f]{7} · clean · quiet \\d+m$`))).toBeVisible();
      await expect(busy.getByText(`Task: ${BUSY.task}`)).toBeVisible();
      await expect(busy.getByText('Context: 184k tokens')).toBeVisible();
      await expect(busy.getByText(new RegExp(`^Last report, .+ to keel-w2: ${BUSY.report}`))).toBeVisible();
      const waiting = group(win(), WAITING.name);
      await expect(waiting.getByText('Waits on you', { exact: true })).toBeVisible();
      await expect(waiting.getByText(`On ${WAITING.waiting}`)).toBeVisible();
      await expect(win().getByText(/^Router keel-w2: idle, 2 workers, last heard at /)).toBeVisible();
    });

    await step('3. The router item with a diff link on the busy worker\'s branch shows that worker\'s line, with Attach', async () => {
      await win().getByRole('button', { name: /^Items \(\d+\)$/ }).click();
      const tied = group(win(), TIED_TITLE);
      await expect(tied.getByText(new RegExp(`^Worker ${BUSY.name} · quiet \\d+m$`))).toBeVisible();
      await expect(tied.getByRole('button', { name: 'Attach' })).toBeVisible();
    });

    await step('4. Attach on the waiting worker: Keel\'s terminal opens in the main checkout with claude attach and its short id typed, alone on the line: no Return sent, nothing ran', async () => {
      await win().getByRole('button', { name: /^Workers \(/ }).click();
      const opened = main().waitForEvent('window');
      await group(win(), WAITING.name).getByRole('button', { name: 'Attach' }).click();
      const term = await opened;
      await term.waitForTimeout(2_000);
      await lineAlone(term, PROMPT, `claude attach ${WAITING.session.slice(0, 8)}`);
      await expect(win().getByText(/^Opened Keel's terminal with the attach line typed: press Return there to attach/)).toBeVisible();
      await term.close();
    });
  } finally {
    if (app !== null) await (app as ElectronApplication).close().catch(() => undefined);
    w.close();
  }
});
