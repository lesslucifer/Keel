// E-APPRUN's epic test (W3): Playwright drives the unpackaged app on e2e/applive-world.ts's world - a scratch
// project whose main commits .keel/runs.json with a short passing and a short failing command - with the app's
// router (the fake claude in its app mode) started by the app. The walk: a run action's one press opens a run
// terminal inside the window (no dialog, no second window) and the button lists it, then its exit code; the
// output file is under the main checkout's .router/out/; the fake router gets the app's end line; the failing
// command posts failed with its code; a free line shows one Copy command (never focused) under its line, folder and
// why, and puts "cd <folder> && <line>" on the clipboard, running nothing. The run view itself is a WebContentsView inside the main window, which Playwright cannot query; the
// owner's live check proves it draws (DEC-73, DEC-78). The owner's command, never a worker's: cd app && pnpm e2e.
import { test, expect, type ElectronApplication, type Page } from '@playwright/test';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { launchApp } from './launch.ts';
import { makeLiveWorld, type LiveWorld } from './applive-world.ts';
import { afterStart, bareItem } from '../test/support/router.ts';
import { routerFiles } from '../src/main/router/args.ts';
import { readRunFile } from '../src/main/router/run-file.ts';
import { shQuote } from '../src/shared/items.ts';

const PAGE = /^app:\/\/keel\//;
const PASS = 'runtest-pass';
const FAIL = 'runtest-fail';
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
const clipboardText = (app: ElectronApplication): Promise<string> => app.evaluate(({ clipboard }) => clipboard.readText());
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
    });

    await step('3. The failing command posts failed with its own exit code, and the list shows it ended exit 1', async () => {
      const before = userLines(w).length;
      await item().getByRole('button', { name: 'Run the failing command', exact: true }).click();
      await expect.poll(() => userLines(w).slice(before), { timeout: 30_000 }).toContainEqual(expect.stringMatching(/ended: failed exit 1 after \d+s; output /));
      await expect(item().getByText(/^Run the failing command: false: failed, exit 1 at /)).toBeVisible({ timeout: 30_000 });
    });

    await step('4. A free line: one Copy command under it, no Cancel, nothing focused; a press copies "cd <folder> && <line>" and nothing runs', async () => {
      const proof = path.join(w.project, PROOF);
      await expect(item().getByRole('button', { name: 'Cancel', exact: true })).toHaveCount(0);
      const copy = item().getByRole('button', { name: 'Copy command', exact: true });
      await expect(copy).toHaveCount(1);
      await expect(copy).not.toBeFocused();
      const before = userLines(w).length;
      await copy.click();
      await expect.poll(() => clipboardText(main()), { timeout: 30_000 }).toBe(`cd ${shQuote(w.project)} && touch ${PROOF}`);
      await expect(copy).toHaveText('Copied');
      expect(existsSync(proof)).toBe(false);
      // Nothing ran: no end line was posted, and no view or dialog opened.
      expect(userLines(w).slice(before)).toEqual([]);
    });
  } finally {
    if (app !== null) await (app as ElectronApplication).close().catch(() => undefined);
    w.close();
    const run = readRunFile(routerFiles(w.routerFolder).run);
    for (const p of [run?.claudePid, run?.pid]) if (p !== undefined) try { process.kill(p, 'SIGKILL'); } catch { /* gone */ }
  }
});
