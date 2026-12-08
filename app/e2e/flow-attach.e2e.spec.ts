// E-APPBUILD.W8: the Attach flow (F14) on appwork's world (e2e/appwork-world.ts): the router's store holds a
// worker e-a-w1 busy with a session, and an epic item carries the attach action the screen draws on its tile;
// pressing Attach sends live.act, and the main part opens one Attach tab in the main checkout and types
// claude attach <the session's first 8 hex> there, with no Return (the owner presses it). A second press shows
// that tab and types nothing. Run by hand: cd app && pnpm e2e -- flow-attach.e2e.spec.ts (never in keel check,
// DEC-73: Chromium runs in Keel's box, not the sandbox).
import { test, expect, type ElectronApplication } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { launchApp } from './launch.ts';
import { BUSY, makeWorkWorld } from './appwork-world.ts';
import { PROMPT, UNIT } from './sign-world.ts';
import { PROJECTS_FILE } from '../src/main/projects.ts';

const PAGE = /^app:\/\/keel\//;
const SHORT = BUSY.session.slice(0, 8);

function listed(w: { appDir: string; project: string; name: string }): void {
  mkdirSync(w.appDir, { recursive: true });
  writeFileSync(path.join(w.appDir, PROJECTS_FILE), JSON.stringify({ version: 1, projects: [{ id: 'p0a1b2c3d', path: w.project, name: w.name }] }));
}

/** The text Keel's terminal views drew, one string per view, in the window's order. */
async function screens(app: ElectronApplication): Promise<string[]> {
  return (await app.evaluate(({ BrowserWindow }) => {
    type Kid = { webContents: { getURL(): string; executeJavaScript(script: string): Promise<unknown> } };
    const views = BrowserWindow.getAllWindows().flatMap((win) => (win.contentView.children ?? []) as unknown as Kid[]).filter((v) => v.webContents.getURL().startsWith('app://terminal/'));
    return Promise.all(views.map((v) => v.webContents.executeJavaScript("document.querySelector('.xterm-rows')?.innerText ?? ''")));
  })) as string[];
}

const flat = (text: string): string => text.replace(/\s+/g, ' ').trim();

test('F14: Attach opens an Attach tab with claude attach and the session\'s first 8 hex typed, no Return, and a second press types nothing', async () => {
  const w = makeWorkWorld('e2e-attach');
  try {
    w.seedWork();
    w.put({
      schema: 'item/v2',
      code: 'e-a-work',
      type: 'epic',
      name: 'E-A: the busy worker',
      status: 'building',
      description: ['Its worker builds W1.'],
      badges: [],
      links: [{ label: 'Changes', kind: 'diff', branch: UNIT.branch }],
      actions: [{ id: 'attach', label: 'Attach', level: 'predefined', kind: 'attach', worker: BUSY.name }],
      'needs-user': false,
    });
    listed(w);
    const env = w.appEnv(process.env);
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.NODE_OPTIONS;
    const app = await launchApp(env);
    try {
      const page = await app.firstWindow();
      expect(page.url()).toMatch(PAGE);
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(1500, 900));
      const left = page.getByRole('complementary', { name: 'Left pane' });
      const epic = left.getByRole('button', { name: /^Epic e-a-work:/ });
      await expect(epic).toBeVisible({ timeout: 30_000 });
      await epic.click();
      const tile = page.locator('[data-tile="e-a-work"]').locator('button[aria-label]').first();
      const box = await tile.boundingBox();
      if (box === null) throw new Error('the epic tile has no box');
      await page.mouse.click(box.x + box.width / 2, box.y + 12);
      const dialog = page.getByRole('dialog', { name: /^Epic · E-A: the busy worker$/ });
      await expect(dialog).toBeVisible({ timeout: 30_000 });
      await dialog.getByRole('button', { name: 'Attach' }).click();

      const bottom = page.getByRole('region', { name: 'Bottom pane' });
      const tab = bottom.getByRole('button', { name: `Attach ${BUSY.name}`, exact: true });
      await expect(tab).toBeVisible({ timeout: 30_000 });
      // The popup is modal (E-APPBUILD.W6) and a terminal view shows only where nothing covers the bottom pane (W7's
      // dock): an unshown view draws no rows, so the popup is closed before the screen is read.
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await expect.poll(async () => (await screens(app)).some((s) => flat(s).endsWith(`${PROMPT}claude attach ${SHORT}`)), { timeout: 30_000 }).toBe(true);
      const typed = (await screens(app)).map(flat);

      await page.mouse.click(box.x + box.width / 2, box.y + 12);
      await expect(dialog).toBeVisible({ timeout: 30_000 });
      await dialog.getByRole('button', { name: 'Attach' }).click();
      await page.waitForTimeout(1000);
      await expect(tab).toHaveCount(1);
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await page.waitForTimeout(500);
      expect((await screens(app)).map(flat)).toEqual(typed);
    } finally {
      await app.close();
    }
  } finally {
    w.close();
  }
});
