// E-APPBUILD.W8: the sign-off flows on the items world (e2e/items-world.ts): one world whose unit's review
// note is FAIL (F6: the popup's waiver step, its unit, and Code changes writing the unit's diff page through
// the open seam; F7's waive press, whose run shows as a bottom tab), and one world whose review is PASS (F7's
// Sign off, whose run shows as a bottom tab and ends with exit 0). The signed-off unit's result item is
// e-a-w1-result under the epic e-a. The two-step waiver code (Show the waiver… then Confirm the waiver…) is
// walked by the window test on a stub (app/test-window/integration/flows.test.tsx): keel's one-run waiver
// (E-WALKWU) writes at the preview, so an e2e that typed a code would test a UI keel no longer asks for; the
// owner's run of this spec records that gap. Run by hand: cd app && pnpm e2e -- flow-sign.e2e.spec.ts (never
// in keel check, DEC-73: Chromium runs in Keel's box, not the sandbox).
import { test, expect, type Page } from '@playwright/test';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { answerConfirms, launchApp } from './launch.ts';
import { makeItemsWorld } from './items-world.ts';
import { PROJECTS_FILE } from '../src/main/projects.ts';

const PAGE = /^app:\/\/keel\//;

/** A sign-off's or waiver's run tab: Sign off and the run code of the unit's result id, its branch hash in it (src/window/terminals.ts runLabel, shared/run.ts itemRunCode). */
const SIGN_TAB = /^Sign off result-e-a-w1-[0-9a-f]{8}-[0-9a-f]{12}$/;

/** The failed review's open findings: keel counts the blockers and importants from them (it refuses a count beside an empty list). */
const OPEN_FINDINGS = [
  { location: 'src/a.py:1', claim: 'a is 1 where the plan says 2', severity: 'blocker', evidence: 'the plan' },
  { location: 'src/b.py:1', claim: 'b is never read', severity: 'blocker', evidence: 'grep' },
  { location: 'src/a.py:1', claim: 'a has no test', severity: 'important', evidence: 'no test file' },
];

function listed(w: { appDir: string; project: string; name: string }): void {
  mkdirSync(w.appDir, { recursive: true });
  writeFileSync(path.join(w.appDir, PROJECTS_FILE), JSON.stringify({ version: 1, projects: [{ id: 'p0a1b2c3d', path: w.project, name: w.name }] }));
}

function jsonLines(file: string): Array<Record<string, unknown>> {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8').split('\n').filter((line) => line !== '').map((line) => JSON.parse(line) as Record<string, unknown>);
}

function appEnvOf(w: ReturnType<typeof makeItemsWorld>): Record<string, string> {
  const env = w.appEnv(process.env);
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.NODE_OPTIONS;
  return env;
}

async function openResult(page: Page): Promise<void> {
  const left = page.getByRole('complementary', { name: 'Left pane' });
  await left.getByRole('button', { name: /^Epic e-a:/ }).click();
  const tile = page.locator('[data-tile="e-a-w1-result"]').locator('button[aria-label]').first();
  await expect(tile).toBeVisible({ timeout: 30_000 });
  const box = await tile.boundingBox();
  if (box === null) throw new Error('the result tile has no box');
  await page.mouse.click(box.x + box.width / 2, box.y + 12);
  await expect(page.getByRole('dialog', { name: /^Work unit · W1 result: sign off$/ })).toBeVisible({ timeout: 30_000 });
}

test('F6 and F7: a review that did not pass shows its unit, Code changes opens the unit\'s diff page, and Show the waiver… runs', async () => {
  const w = makeItemsWorld('e2e-sign-waive');
  try {
    w.seed();
    // Its run lasts long enough for the walk to see its tab and Running (keel signs a fixture in a tenth of a second).
    w.slowKeel(3);
    w.keelIn(w.folders.unit, ['notes', 'write', 'cr', '--verdict', 'FAIL', '--findings', JSON.stringify(OPEN_FINDINGS), '--refuted', '[]', '--nits', '[]']);
    listed(w);
    const app = await launchApp(appEnvOf(w));
    try {
      await answerConfirms(app);
      const page = await app.firstWindow();
      expect(page.url()).toMatch(PAGE);
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(1500, 900));
      await openResult(page);
      const dialog = page.getByRole('dialog', { name: /^Work unit · W1 result: sign off$/ });
      await expect(dialog.getByText('The review did not pass: 2 blockers, 1 importants.')).toBeVisible({ timeout: 30_000 });
      await dialog.getByRole('button', { name: 'Code changes' }).click();
      await expect.poll(() => jsonLines(w.openSink).some((o) => String(o.url).includes('/changes/')), { timeout: 30_000 }).toBe(true);
      await dialog.getByRole('textbox', { name: 'Why the review is waived' }).fill('owner ruling: a fixture with no review');
      await dialog.getByRole('button', { name: 'Show the waiver…' }).click();
      const bottom = page.getByRole('region', { name: 'Bottom pane' });
      await expect(bottom.getByRole('button', { name: SIGN_TAB })).toBeVisible({ timeout: 30_000 });
      await expect(dialog.getByText(/^Ended after .*: exit 0\.$/)).toBeVisible({ timeout: 60_000 });
    } finally {
      await app.close();
    }
  } finally {
    w.close();
  }
});

test('F7: Sign off on a review that passed runs in a bottom tab and ends with exit 0', async () => {
  const w = makeItemsWorld('e2e-sign-pass');
  try {
    w.seed();
    // Its run lasts long enough for the walk to see its tab and Running (keel signs a fixture in a tenth of a second).
    w.slowKeel(3);
    listed(w);
    const app = await launchApp(appEnvOf(w));
    try {
      await answerConfirms(app);
      const page = await app.firstWindow();
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(1500, 900));
      await openResult(page);
      const dialog = page.getByRole('dialog', { name: /^Work unit · W1 result: sign off$/ });
      // A review that passed has no waiver step (src/window/acts.ts unitOfSignOff): Sign off… alone, no reason to type.
      await expect(dialog.getByRole('button', { name: 'Sign off…' })).toBeVisible({ timeout: 30_000 });
      await expect(dialog.getByRole('textbox', { name: 'Why the review is waived' })).toHaveCount(0);
      await dialog.getByRole('button', { name: 'Sign off…' }).click();
      const bottom = page.getByRole('region', { name: 'Bottom pane' });
      const tab = bottom.getByRole('button', { name: SIGN_TAB });
      await expect(tab).toBeVisible({ timeout: 30_000 });
      await expect(bottom.getByText('Running', { exact: true })).toBeVisible({ timeout: 30_000 });
      await expect(tab).toHaveCount(0, { timeout: 60_000 });
      await expect(dialog.getByText(/^Ended after .*: exit 0\.$/)).toBeVisible({ timeout: 60_000 });
    } finally {
      await app.close();
    }
  } finally {
    w.close();
  }
});
