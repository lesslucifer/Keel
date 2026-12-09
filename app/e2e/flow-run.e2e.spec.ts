// E-APPBUILD.W8: the bottom pane's flows on the items world (e2e/items-world.ts). F15: a needs-review
// command the app added to the store runs from its popup's step in a bottom tab, and Fold, Show and Stop…
// change that pane. F16: New terminal opens a shell in the project's main folder, and an item's Terminal
// action opens a shell in its work unit's worktree; a pwd typed into each proves the folder. The old screen's
// hand-off (terminal.handoff: a line typed into a tab, no Return) is not reached by the four-pane screen; the
// flow table and the WU result record it, and this spec walks the two terminal paths the screen does send.
// Run by hand: cd app && pnpm e2e -- flow-run.e2e.spec.ts (never in keel check, DEC-73: Chromium runs in
// Keel's box, not the sandbox).
import { test, expect, type ElectronApplication } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { answerConfirms, launchApp } from './launch.ts';
import { makeItemsWorld } from './items-world.ts';
import { PROJECTS_FILE } from '../src/main/projects.ts';

const PAGE = /^app:\/\/keel\//;
const SLOW_LINE = 'sleep 8; pwd > slow-ran.txt';

function listed(w: { appDir: string; project: string; name: string }): void {
  mkdirSync(w.appDir, { recursive: true });
  writeFileSync(path.join(w.appDir, PROJECTS_FILE), JSON.stringify({ version: 1, projects: [{ id: 'p0a1b2c3d', path: w.project, name: w.name }] }));
}

function appEnvOf(w: ReturnType<typeof makeItemsWorld>): Record<string, string> {
  const env = w.appEnv(process.env);
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.NODE_OPTIONS;
  return env;
}

/** The text Keel's terminal views drew, one string per view, in the window's order. */
async function screens(app: ElectronApplication): Promise<string[]> {
  return (await app.evaluate(({ BrowserWindow }) => {
    type Kid = { webContents: { getURL(): string; executeJavaScript(script: string): Promise<unknown> } };
    const views = BrowserWindow.getAllWindows().flatMap((win) => (win.contentView.children ?? []) as unknown as Kid[]).filter((v) => v.webContents.getURL().startsWith('app://terminal/'));
    return Promise.all(views.map((v) => v.webContents.executeJavaScript("document.querySelector('.xterm-rows')?.innerText ?? ''")));
  })) as string[];
}

/** Type `line` and a Return into the last terminal view Keel opened. */
async function typeInLast(app: ElectronApplication, line: string): Promise<void> {
  await app.evaluate(({ BrowserWindow }, typed) => {
    type Wc = { focus(): void; sendInputEvent(event: unknown): void; getURL(): string };
    type Kid = { webContents: Wc };
    const views = BrowserWindow.getAllWindows().flatMap((win) => (win.contentView.children ?? []) as unknown as Kid[]).filter((v) => v.webContents.getURL().startsWith('app://terminal/'));
    const wc = views.at(-1)?.webContents;
    wc?.focus();
    for (const ch of typed) wc?.sendInputEvent({ type: 'char', keyCode: ch });
    wc?.sendInputEvent({ type: 'keyDown', keyCode: 'Return' });
  }, line);
}

const flat = (text: string): string => text.replace(/\s+/g, ' ').trim();

test('F15: a needs-review command runs in a bottom tab, Running, and Fold, Show and Stop… change the pane', async () => {
  const w = makeItemsWorld('e2e-run-fast');
  try {
    w.seed();
    w.put({
      schema: 'item/v2',
      code: 'e-a-w1-slow',
      type: 'wu',
      parent: 'e-a',
      name: 'W1 slow: a command to watch',
      status: 'building',
      description: [],
      badges: [],
      links: [],
      actions: [{ id: 'slow', label: 'Run the slow check', level: 'needs-review', line: SLOW_LINE, folder: w.folders.unit, why: 'It sleeps a while, so its tab can be watched.' }],
      'needs-user': false,
    });
    listed(w);
    const app = await launchApp(appEnvOf(w));
    try {
      await answerConfirms(app);
      const page = await app.firstWindow();
      expect(page.url()).toMatch(PAGE);
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(1500, 900));
      const left = page.getByRole('complementary', { name: 'Left pane' });
      await left.getByRole('button', { name: /^Epic e-a:/ }).click();
      const tile = page.locator('[data-tile="e-a-w1-slow"]').locator('button[aria-label]').first();
      await expect(tile).toBeVisible({ timeout: 30_000 });
      await tile.click();
      const dialog = page.getByRole('dialog', { name: /^Work unit · W1 slow: a command to watch$/ });
      await expect(dialog).toBeVisible({ timeout: 30_000 });
      await dialog.getByRole('button', { name: 'Run the slow check…' }).click();
      const bottom = page.getByRole('region', { name: 'Bottom pane' });
      // A run's tab is its button word and its item's code (src/window/terminals.ts runLabel, E-APPBUILD.W7).
      const tab = bottom.getByRole('button', { name: 'Run e-a-w1-slow', exact: true });
      await expect(tab).toBeVisible({ timeout: 30_000 });
      await expect(bottom.getByText('Running', { exact: true })).toBeVisible({ timeout: 30_000 });
      // The popup is modal (E-APPBUILD.W6): its backdrop covers the bottom pane, so it is closed before the pane is used
      // and opened again to read how the run ended.
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await bottom.getByRole('button', { name: 'Fold' }).click();
      await expect(bottom.getByRole('button', { name: 'Show' })).toBeVisible();
      await bottom.getByRole('button', { name: 'Show' }).click();
      await expect(bottom.getByRole('button', { name: 'Fold' })).toBeVisible();
      await bottom.getByRole('button', { name: 'Stop…' }).click();
      await expect(tab).toHaveCount(0, { timeout: 30_000 });
      await tile.click();
      // Stop… interrupts it, and the run's note says so on its action (src/window/acts.ts runLine: a run's note first).
      await expect(dialog.getByText('You stopped it.', { exact: true })).toBeVisible({ timeout: 30_000 });
    } finally {
      await app.close();
    }
  } finally {
    w.close();
  }
});

test('F16: New terminal opens a shell in the main folder, and an item\'s Terminal opens one in its worktree', async () => {
  const w = makeItemsWorld('e2e-run-term');
  try {
    w.seed();
    w.put({
      schema: 'item/v2',
      code: 'e-a-w1-term',
      type: 'wu',
      parent: 'e-a',
      name: 'W1 term: a terminal in its worktree',
      status: 'building',
      description: [],
      badges: [],
      links: [],
      actions: [{ id: 'term', label: 'Terminal', level: 'predefined', kind: 'terminal', folder: w.folders.unit }],
      'needs-user': false,
    });
    listed(w);
    const app = await launchApp(appEnvOf(w));
    try {
      await answerConfirms(app);
      const page = await app.firstWindow();
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(1500, 900));
      // The main part opens a terminal only on the project it has read (index.ts terminalProject): the press waits for
      // the board's first read, or it is refused as not the listed project (the owner's run of 2026-12-08).
      await expect(page.getByRole('complementary', { name: 'Left pane' }).getByRole('button', { name: /^Epic e-a:/ })).toBeVisible({ timeout: 30_000 });
      const bottom = page.getByRole('region', { name: 'Bottom pane' });
      await bottom.getByRole('button', { name: 'New terminal' }).click();
      await expect.poll(async () => (await screens(app)).length, { timeout: 30_000 }).toBe(1);
      await expect.poll(async () => (await screens(app)).some((s) => /[%$#❯>]/.test(flat(s))), { timeout: 30_000 }).toBe(true);
      await typeInLast(app, 'pwd');
      await expect.poll(async () => {
        const s = await screens(app);
        return s.length === 1 && flat(s[0] as string).includes(w.project);
      }, { timeout: 30_000 }).toBe(true);

      const left = page.getByRole('complementary', { name: 'Left pane' });
      await left.getByRole('button', { name: /^Epic e-a:/ }).click();
      const tile = page.locator('[data-tile="e-a-w1-term"]').locator('button[aria-label]').first();
      await expect(tile).toBeVisible({ timeout: 30_000 });
      await tile.click();
      const dialog = page.getByRole('dialog', { name: /^Work unit · W1 term: a terminal in its worktree$/ });
      await expect(dialog).toBeVisible({ timeout: 30_000 });
      await dialog.getByRole('button', { name: 'Terminal' }).click();
      await expect.poll(async () => (await screens(app)).length, { timeout: 30_000 }).toBe(2);
      // The popup is modal and covers the bottom pane, whose views are then hidden and draw nothing (W7's dock): closed.
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      // As for the first shell: its prompt is drawn before a key is typed, or the line can reach a shell not yet reading.
      await expect.poll(async () => /[%$#❯>]/.test(flat((await screens(app))[1] ?? '')), { timeout: 30_000 }).toBe(true);
      await typeInLast(app, 'pwd');
      await expect.poll(async () => {
        const s = await screens(app);
        return s.length === 2 && flat(s[1] as string).includes(w.folders.unit) && !flat(s[0] as string).includes(w.folders.unit);
      }, { timeout: 30_000 }).toBe(true);
    } finally {
      await app.close();
    }
  } finally {
    w.close();
  }
});
