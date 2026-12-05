// E-APPRUN's epic test (W3): Playwright drives the unpackaged app on e2e/applive-world.ts's world - a scratch
// project whose main commits .keel/runs.json with a short passing and a short failing command - with the app's
// router (the fake claude in its app mode) started by the app. The walk: a run action's one press opens a run
// terminal inside the window (no dialog, no second window) and the button lists it, then its exit code; the
// output file is under the main checkout's .router/out/; the fake router gets the app's end line; the failing
// command posts failed with its code; a free line shows one Run (never focused) under its line, folder and why,
// and runs only on it. The run view itself is a WebContentsView inside the main window, which Playwright cannot query; the
// owner's live check proves it draws (DEC-73, DEC-78). The owner's command, never a worker's: cd app && pnpm e2e.
import { test, expect, type ElectronApplication, type Page } from '@playwright/test';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { launchApp } from './launch.ts';
import { makeLiveWorld, type LiveWorld } from './applive-world.ts';
import { afterStart, bareItem } from '../test/support/router.ts';
import { routerFiles } from '../src/main/router/args.ts';
import { readRunFile } from '../src/main/router/run-file.ts';

const PAGE = /^app:\/\/keel\//;
const PASS = 'runtest-pass';
const FAIL = 'runtest-fail';
const SLOW = 'runtest-slow';
const PROOF = 'apprun-proof';
const ITEM = 'run-it';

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

const shown = (app: ElectronApplication): Promise<Shown[]> => app.evaluate(() => (globalThis as unknown as { __shown: Shown[] }).__shown);
const answerNext = (app: ElectronApplication, ...labels: string[]) => app.evaluate((_e, l) => void (globalThis as unknown as { __answers: string[] }).__answers.push(...l), labels);
const userLines = (w: LiveWorld): string[] => afterStart(w.record).map((l) => (JSON.parse(l) as { message: { content: string } }).message.content);
const logs = (w: LiveWorld): string[] => {
  const out = path.join(w.project, '.router', 'out');
  return existsSync(out) ? readdirSync(out).filter((n) => n.endsWith('.log')) : [];
};

/** The world's main gets a committed .keel/runs.json the run actions name; the app's store checks it at the put. */
function commitRuns(w: LiveWorld): void {
  const dir = path.join(w.project, '.keel');
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    path.join(dir, 'runs.json'),
    JSON.stringify([
      { id: PASS, label: 'Run the passing command', argv: ['true'], dir: 'scripts', worktrees: 'any', why: 'A short run that passes.' },
      { id: FAIL, label: 'Run the failing command', argv: ['false'], dir: 'scripts', worktrees: 'any', why: 'A short run that fails.', limit: 5 },
      { id: SLOW, label: 'Run a while', argv: ['/bin/sleep', '30'], dir: 'scripts', worktrees: 'any', why: 'A run that keeps going until it is stopped.', limit: 1 },
    ]),
  );
  w.gitIn(w.project, 'add', '.keel/runs.json');
  w.gitIn(w.project, 'commit', '-q', '-m', 'runs: a short passing and failing command');
}

test("E-APPRUN: the app runs a listed command and a free line inside its window, and the router hears each end", async () => {
  test.setTimeout(10 * 60_000);
  const w = makeLiveWorld('e2e-apprun');
  commitRuns(w);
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
  const items = async () => {
    await win().getByRole('button', { name: /^Items \(\d+\)$/ }).click({ timeout: 75_000 });
    await expect(win().getByRole('heading', { level: 1, name: 'Items' })).toBeVisible();
  };
  const item = () => win().getByRole('group', { name: 'Run it', exact: true });
  // E-RUNFIX.W5: the run panel at the window's bottom; a tab per open run (the run's item and its state word).
  const panel = () => win().getByRole('region', { name: 'Run panel' });
  const step = (title: string, body: () => Promise<void>) =>
    test.step(title, async () => {
      try {
        await body();
      } catch (e) {
        const text = page === null ? '(no window)' : await page.locator('body').innerText({ timeout: 2_000 }).catch((err: unknown) => `(unreadable: ${String(err)})`);
        const boxes = app === null ? [] : await shown(app).catch(() => []);
        console.error([`--- step failed; the window shows:`, text, '--- dialogs:', JSON.stringify(boxes, null, 1), '---'].join('\n'));
        throw e;
      }
    });
  try {
    await step('1. Launch on the world; keel, git and the fake claude chosen; the project added; the router started', async () => {
      app = await launchApp(appEnv(w));
      page = await main().firstWindow();
      expect(page.url()).toMatch(PAGE);
      await holdDialogs(main(), w, [w.keel, w.git, w.claude]);
      await expect(win().getByRole('heading', { level: 1, name: 'Projects' })).toBeVisible();
      for (const tool of ['keel', 'git', 'claude']) {
        await win().getByRole('group', { name: tool, exact: true }).getByRole('button', { name: 'Choose…', exact: true }).click();
        await expect(win().getByText('Saved: Keel uses the chosen file.')).toBeVisible();
      }
      await win().getByRole('button', { name: 'Add a project…' }).click();
      await expect(win().getByText('Project added.')).toBeVisible({ timeout: 30_000 });
      await win().getByRole('button', { name: 'Start router' }).click();
      await expect(win().getByText(/^Running since \d\d:\d\d\.$/)).toBeVisible({ timeout: 30_000 });
      await items();
      // The live world's fake holds its catch-up until released: the banner first, then sync end clears it.
      await expect(win().getByText(/^The router is catching up since .+: commands wait; sign-offs and links work\.$/)).toBeVisible({ timeout: 30_000 });
      w.releaseCatchUp();
      await expect(win().getByText(/^The router is catching up since/)).toHaveCount(0, { timeout: 30_000 });
    });

    await step("2. A run action's press: no dialog, no other window; the button lists it running, then ended exit 0; the output file is under .router/out/; the router gets the end line", async () => {
      const tip = w.tip('main');
      w.put(bareItem(ITEM, {
        name: 'Run it',
        actions: [
          { id: 'pass', label: 'Run the passing command', level: 'predefined', kind: 'run', run: PASS, branch: 'main', tip },
          { id: 'fail', label: 'Run the failing command', level: 'predefined', kind: 'run', run: FAIL, branch: 'main', tip },
          { id: 'slow', label: 'Run a while', level: 'predefined', kind: 'run', run: SLOW, branch: 'main', tip },
          { id: 'line', label: 'Write a proof', level: 'needs-review', line: `touch ${PROOF}`, folder: w.project, why: 'It writes a file; read it first.' },
        ],
      }));
      await expect(item()).toBeVisible({ timeout: 30_000 });
      const before = userLines(w).length;
      const dialogs = (await shown(main())).length;
      const windows = main().windows().length;
      await item().getByRole('button', { name: 'Run the passing command', exact: true }).click();
      // No macOS dialog and no second window: the run opens a view inside the main window.
      expect((await shown(main())).length).toBe(dialogs);
      expect(main().windows().length).toBe(windows);
      await expect.poll(() => logs(w).filter((n) => n.startsWith(`${ITEM}-pass-`)).length, { timeout: 30_000 }).toBe(1);
      await expect.poll(() => userLines(w).slice(before), { timeout: 30_000 }).toContainEqual(expect.stringMatching(new RegExp(`^App: run ${ITEM} pass ended: done exit 0 after \\d+s; output .*${ITEM}-pass-.*\\.log$`)));
      await expect(item().getByText(/^Run the passing command: true: ended, exit 0 at /)).toBeVisible({ timeout: 30_000 });
      // E-RUNFIX.W5: the run shows in the bottom panel; its tab keeps the end while the view is open.
      await expect(panel().getByRole('button', { name: /^run-it / })).toHaveCount(1, { timeout: 30_000 });
      await expect(panel().getByRole('button', { name: 'run-it · done' })).toBeVisible({ timeout: 30_000 });
    });

    await step('3. The failing command posts failed with its own exit code, the list shows it ended exit 1, and the panel adds a second tab while the first stays', async () => {
      const before = userLines(w).length;
      await item().getByRole('button', { name: 'Run the failing command', exact: true }).click();
      await expect.poll(() => userLines(w).slice(before), { timeout: 30_000 }).toContainEqual(expect.stringMatching(/ended: failed exit 1 after \d+s; output /));
      await expect(item().getByText(/^Run the failing command: false: failed, exit 1 at /)).toBeVisible({ timeout: 30_000 });
      // The panel's press above proves the item under it still takes a click; its two runs keep two tabs.
      await expect(panel().getByRole('button', { name: /^run-it · / })).toHaveCount(2, { timeout: 30_000 });
      await expect(panel().getByRole('button', { name: 'run-it · failed' })).toBeVisible({ timeout: 30_000 });
    });

    await step('4. Ended runs keep their tabs with no stage; a running run: Fold shows Show and the stage says Show to see the run., Show clears it; dragging the separator 100 px up moves the bar up 100 px; Stop… closes its terminal and keeps its tab', async () => {
      // E-RUNFIX.W5's owner feedback: an ended run closes its own terminal, so the bar shows and no stage
      // (the page's empty canvas is absent) is reserved.
      await expect(panel().getByRole('button', { name: 'run-it · done' })).toBeVisible();
      await expect(panel().getByRole('button', { name: 'run-it · failed' })).toBeVisible();
      await expect.poll(() => win().locator('canvas').count()).toBe(0);
      // A run that keeps going: its tab is selected and its stage is the panel's.
      await item().getByRole('button', { name: 'Run a while', exact: true }).click();
      const running = panel().getByRole('button', { name: 'run-it · running' });
      await expect(running).toBeVisible({ timeout: 30_000 });
      await expect(running).toHaveAttribute('aria-pressed', 'true');
      expect(await win().locator('canvas').count()).toBe(1);
      const bar = panel();
      const before = await bar.boundingBox();
      if (before === null) throw new Error('the run panel has no box');
      await bar.getByRole('button', { name: 'Fold' }).click();
      await expect(bar.getByRole('button', { name: 'Show' })).toBeVisible();
      await expect(win().getByText('Show to see the run.')).toBeVisible();
      await bar.getByRole('button', { name: 'Show' }).click();
      await expect(win().getByText('Show to see the run.')).toHaveCount(0);
      const handle = await win().getByRole('separator', { name: 'Resize the run panel' }).boundingBox();
      if (handle === null) throw new Error('the drag handle has no box');
      await win().mouse.move(handle.x + handle.width / 2, handle.y + 2);
      await win().mouse.down();
      await win().mouse.move(handle.x + handle.width / 2, handle.y + 2 - 100, { steps: 5 });
      await win().mouse.up();
      await expect.poll(async () => (await bar.boundingBox())?.y ?? before.y, { timeout: 10_000 }).toBeLessThan(before.y - 90);
      // Stop… ends it: its terminal closes, its tab keeps the end state, the stage goes.
      await answerNext(main(), 'Stop the run');
      await panel().getByRole('button', { name: 'Stop…' }).click();
      await expect(panel().getByRole('button', { name: 'run-it · stopped' })).toBeVisible({ timeout: 30_000 });
      await expect.poll(() => win().locator('canvas').count(), { timeout: 10_000 }).toBe(0);
    });

    await step('5. A free line: one Run under it, no Cancel, nothing focused; Run runs it in its folder', async () => {
      const proof = path.join(w.project, PROOF);
      await expect(item().getByRole('button', { name: 'Cancel', exact: true })).toHaveCount(0);
      const run = item().getByRole('button', { name: 'Run', exact: true });
      await expect(run).toHaveCount(1);
      // The plan's contract: nothing on the row holds the focus, History and every other control included.
      expect(await item().evaluate((el) => el.contains(document.activeElement))).toBe(false);
      expect(existsSync(proof)).toBe(false);
      const before = userLines(w).length;
      await run.click();
      await expect.poll(() => existsSync(proof), { timeout: 30_000 }).toBe(true);
      await expect.poll(() => userLines(w).slice(before), { timeout: 30_000 }).toContainEqual(expect.stringMatching(new RegExp(`^App: run ${ITEM} line ended: done exit 0 after \\d+s`)));
    });
  } finally {
    if (app !== null) await (app as ElectronApplication).close().catch(() => undefined);
    w.close();
    const run = readRunFile(routerFiles(w.routerFolder).run);
    for (const p of [run?.claudePid, run?.pid]) if (p !== undefined) try { process.kill(p, 'SIGKILL'); } catch { /* gone */ }
  }
});
