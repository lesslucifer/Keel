// E-APPBUILD.W8: the epic's own end-to-end walk (F1 and F2 on W1's flow list; the epic plan's e2e-plan) on the sealed
// world of e2e/appbuild-world.ts: Add a project through the main part's dialog seam; the window opens on the
// four panes and no tab row; the left pane holds two epic cards and no notice card; pick the first epic; the
// graph has three part tiles and one dashed dependency; drag a tile and it moves; press a tile and its popup
// opens centred; Escape closes it; answer the question on its card and it shows Sent; press Sign off in W2's
// popup and its run shows as a bottom tab, Running, then ends with exit 0. Run by hand: cd app && pnpm e2e --
// appbuild.e2e.spec.ts (never in keel check, DEC-73: Chromium runs in Keel's box, not the sandbox).
import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { launchApp } from './launch.ts';
import { ANSWER_LINE, makeAppBuildWorld, QUESTION, TITLES } from './appbuild-world.ts';

const PAGE = /^app:\/\/keel\//;

/** The dialog the test answers for the owner: a folder for Add project, and the action's button for every confirm. */
async function seam(app: Awaited<ReturnType<typeof launchApp>>, folder: string): Promise<void> {
  await app.evaluate((electron, dir) => {
    const dialog = electron.dialog as unknown as { showOpenDialog: unknown; showMessageBox: unknown };
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
    dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false });
  }, folder);
}

async function centred(page: Page, selector: string): Promise<void> {
  const box = await page.locator(selector).boundingBox();
  if (box === null) throw new Error(`${selector} has no box`);
  const view = page.viewportSize() ?? (await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight })));
  const x = box.x + box.width / 2 - view.width / 2;
  const y = box.y + box.height / 2 - view.height / 2;
  expect(Math.abs(x)).toBeLessThan(40);
  expect(Math.abs(y)).toBeLessThan(40);
}

test('E-APPBUILD.W8: the epic walk - two epics, three parts and a dashed dependency, drag, popup, an answer, and a sign-off tab', async () => {
  const w = makeAppBuildWorld('e2e-appbuild');
  try {
    w.seedBuild();
    // The sign-off's run lasts long enough for the walk to see its tab and Running (keel signs a fixture in a tenth of a second).
    w.slowKeel(3);
    mkdirSync(w.liveAppDir, { recursive: true, mode: 0o700 });
    const env = w.liveEnv(process.env);
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.NODE_OPTIONS;
    const app = await launchApp(env);
    try {
      await seam(app, w.project);
      const page = await app.firstWindow();
      expect(page.url()).toMatch(PAGE);
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(1500, 900));

      // The four panes and no tab row.
      await expect(page.getByRole('complementary', { name: 'Left pane' })).toBeVisible({ timeout: 30_000 });
      await expect(page.getByRole('main')).toBeVisible();
      await expect(page.getByRole('complementary', { name: 'Right pane' })).toBeAttached();
      await expect(page.getByRole('region', { name: 'Bottom pane' })).toBeAttached();
      await expect(page.getByRole('navigation')).toHaveCount(0);
      await expect(page.getByRole('tablist')).toHaveCount(0);

      // F2: Add a project through the main part's dialog seam.
      await page.getByRole('button', { name: 'Add project' }).click();
      await expect(page.getByRole('heading', { name: w.name })).toBeVisible({ timeout: 30_000 });
      const left = page.getByRole('complementary', { name: 'Left pane' });
      await expect(left.getByRole('button', { name: `Epic e-build: ${TITLES.first}` })).toBeVisible({ timeout: 30_000 });
      // The window's Start router runs the world's fake; its start keeps the items and ends sync.
      await page.getByRole('button', { name: 'Start router' }).click();
      await expect(page.getByText('Running', { exact: true })).toBeVisible({ timeout: 30_000 });

      // Two epic cards, none for the question notice.
      await expect(left.getByRole('button', { name: /^Epic / })).toHaveCount(2);
      await expect(left.getByRole('button', { name: /q-next/ })).toHaveCount(0);

      // Pick the first epic: three part tiles and one dashed dependency; the root is the fourth tile.
      await left.getByRole('button', { name: `Epic e-build: ${TITLES.first}` }).click();
      await expect(page.locator('[data-tile="e-build-w1"]')).toBeVisible({ timeout: 30_000 });
      await expect.poll(async () => page.locator('[data-tile]').count()).toBe(4);
      for (const code of ['e-build-w1', 'e-build-w2', 'e-build-w3']) await expect(page.locator(`[data-tile="${code}"]`)).toHaveCount(1);
      await expect(page.locator('path[data-line="depends"]')).toHaveCount(1);
      expect(await page.locator('path[data-line="depends"]').evaluateAll((lines) => lines.map((l) => `${l.getAttribute('data-from')}>${l.getAttribute('data-to')}`))).toEqual(['e-build-w1>e-build-w3']);

      // Drag a tile: it moves with the pointer, and a plain press afterwards still opens it.
      const tile = page.locator('[data-tile="e-build-w3"]');
      const place = async () => ({ x: Number(await tile.getAttribute('x')), y: Number(await tile.getAttribute('y')) });
      let last = '';
      await expect
        .poll(async () => {
          const now = JSON.stringify(await place());
          const settled = now === last;
          last = now;
          return settled;
        }, { intervals: [300] })
        .toBe(true);
      const before = await place();
      const handle = tile.locator('button[aria-label]').first();
      // The graph is wider than the middle pane, which scrolls: the tile is brought into view as the owner would scroll to
      // it, or the pointer lands on the right pane over it (the mouse's moves scroll nothing).
      await handle.scrollIntoViewIfNeeded();
      const box = await handle.boundingBox();
      if (box === null) throw new Error('the tile has no box');
      await page.mouse.move(box.x + box.width / 2, box.y + 12);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2 + 80, box.y + 12 + 40, { steps: 6 });
      await page.mouse.up();
      await expect.poll(async () => (await place()).x).toBeGreaterThan(before.x + 40);
      expect((await place()).y).toBeGreaterThan(before.y + 20);

      // A plain press opens the item's popup, centred; Escape closes it and the tile has the focus.
      const body = await tile.locator('button[aria-label]').first().boundingBox();
      if (body === null) throw new Error('the tile has no box');
      await page.mouse.click(body.x + body.width / 2, body.y + 12);
      const dialog = page.getByRole('dialog', { name: `Work unit · ${TITLES.w3}` });
      await expect(dialog).toBeVisible();
      await centred(page, '[data-popup] [role="dialog"]');
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await expect(tile.locator('button[aria-label]').first()).toBeFocused();

      // The question on its card: its choice reaches the app's router as one line, and the card shows Sent.
      const right = page.getByRole('complementary', { name: 'Right pane' });
      const question = right.getByRole('button', { name: new RegExp(`^Question .*${QUESTION.code}:`) });
      await expect(question).toBeVisible({ timeout: 30_000 });
      const card = question.locator('xpath=..');
      await card.getByRole('button', { name: QUESTION.choices[0] }).click();
      await expect(card.getByText(/^Sent at /)).toBeVisible({ timeout: 30_000 });
      await expect
        .poll(() => readFileSync(w.record, 'utf8').includes(ANSWER_LINE), { timeout: 30_000 })
        .toBe(true);

      // Sign off in W2's popup: its run is a bottom tab while it goes, then ends with exit 0.
      const w2 = page.locator('[data-tile="e-build-w2"]').locator('button[aria-label]').first();
      const w2box = await w2.boundingBox();
      if (w2box === null) throw new Error('the W2 tile has no box');
      await page.mouse.click(w2box.x + w2box.width / 2, w2box.y + 12);
      const w2dialog = page.getByRole('dialog', { name: `Work unit · ${TITLES.w2}` });
      await expect(w2dialog).toBeVisible();
      await w2dialog.getByRole('button', { name: 'Sign off…' }).click();
      const bottom = page.getByRole('region', { name: 'Bottom pane' });
      // Its tab: Sign off and the run code of the unit's result id, its branch hash in it (terminals.ts runLabel, shared/run.ts itemRunCode).
      const tab = bottom.getByRole('button', { name: /^Sign off result-e-a-w1-[0-9a-f]{8}-[0-9a-f]{12}$/ });
      await expect(tab).toBeVisible({ timeout: 30_000 });
      await expect(bottom.getByText('Running', { exact: true })).toBeVisible({ timeout: 30_000 });
      await expect(tab).toHaveCount(0, { timeout: 60_000 });
      await expect(w2dialog.getByText(/^Ended after .*: exit 0\.$/)).toBeVisible({ timeout: 60_000 });
    } finally {
      await app.close();
    }
  } finally {
    w.close();
  }
});
