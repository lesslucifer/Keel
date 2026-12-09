// E-APPBUILD.W8: the router flows on the live world (e2e/applive-world.ts): the app starts its own router,
// which runs the world's fake claude in its script mode; the owner's typed answer on the Ready card reaches
// that router as one user line and puts the plan; the plan's Approve puts the result to sign (F10); Start
// router, Stop router… and Stop the outside router… run the app's own host, stop it, and stop a router started
// outside the app in the main checkout (F11). Run by hand: cd app && pnpm e2e -- flow-router.e2e.spec.ts
// (never in keel check, DEC-73: Chromium runs in Keel's box, not the sandbox).
import { test, expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { answerConfirms, launchApp } from './launch.ts';
import { APPROVE_LINE, LIVE_TITLES, makeLiveWorld, READY_LINE, READY_TEXT, type LiveWorld } from './applive-world.ts';
import { afterStart, userLine } from '../test/support/router.ts';
import { PROJECTS_FILE } from '../src/main/projects.ts';

const PAGE = /^app:\/\/keel\//;

function listed(w: LiveWorld): void {
  mkdirSync(w.liveAppDir, { recursive: true });
  writeFileSync(path.join(w.liveAppDir, PROJECTS_FILE), JSON.stringify({ version: 1, projects: [{ id: 'p0a1b2c3d', path: w.project, name: w.name }] }));
}

function appEnvOf(w: LiveWorld): Record<string, string> {
  const env = w.liveEnv(process.env);
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.NODE_OPTIONS;
  return env;
}

test('F10: the owner\'s answer on the Ready card reaches the router, and the plan\'s Approve puts the result to sign', async () => {
  const w = makeLiveWorld('e2e-router-live');
  try {
    listed(w);
    const app = await launchApp(appEnvOf(w));
    try {
      const page = await app.firstWindow();
      expect(page.url()).toMatch(PAGE);
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(1500, 900));
      await page.getByRole('button', { name: 'Start router' }).click();
      await expect(page.getByText('Running', { exact: true })).toBeVisible({ timeout: 30_000 });
      w.releaseCatchUp();
      const right = page.getByRole('complementary', { name: 'Right pane' });
      const ready = right.getByRole('button', { name: new RegExp(`^Question .*${LIVE_TITLES.ready}`) });
      await expect(ready).toBeVisible({ timeout: 30_000 });
      const card = ready.locator('xpath=..');
      await card.getByRole('textbox', { name: 'Answer' }).fill(READY_TEXT);
      await card.getByRole('textbox', { name: 'Answer' }).press('Enter');
      await expect.poll(() => afterStart(w.record).includes(userLine(READY_LINE)), { timeout: 30_000 }).toBe(true);

      const left = page.getByRole('complementary', { name: 'Left pane' });
      await expect(left.getByRole('button', { name: /^Epic e-a:/ })).toBeVisible({ timeout: 30_000 });
      await left.getByRole('button', { name: /^Epic e-a:/ }).click();
      const plan = page.locator('[data-tile="e-a-w1-plan"]').locator('button[aria-label]').first();
      await expect(plan).toBeVisible({ timeout: 30_000 });
      const box = await plan.boundingBox();
      if (box === null) throw new Error('the plan tile has no box');
      await page.mouse.click(box.x + box.width / 2, box.y + 12);
      const dialog = page.getByRole('dialog', { name: new RegExp(`^Work unit · ${LIVE_TITLES.plan}$`) });
      await expect(dialog).toBeVisible({ timeout: 30_000 });
      await dialog.getByRole('button', { name: 'Approve', exact: true }).click();
      await expect.poll(() => afterStart(w.record).includes(userLine(APPROVE_LINE)), { timeout: 30_000 }).toBe(true);
      // The result is a part of the picked epic: a tile in its graph (the left pane holds root cards only, E-APPBUILD.W3).
      await expect(page.locator('[data-tile="e-a-w1-result"]')).toBeVisible({ timeout: 30_000 });
      await expect(left.getByRole('button', { name: /^Work unit / })).toHaveCount(0);
    } finally {
      await app.close();
    }
  } finally {
    w.close();
  }
});

test('F11: Start router runs the app\'s host, and Stop router… stops it', async () => {
  const w = makeLiveWorld('e2e-router-stop');
  try {
    listed(w);
    const app = await launchApp(appEnvOf(w));
    try {
      const page = await app.firstWindow();
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(1500, 900));
      await answerConfirms(app);
      const left = page.getByRole('complementary', { name: 'Left pane' });
      await page.getByRole('button', { name: 'Start router' }).click();
      await expect(left.getByText('Running', { exact: true })).toBeVisible({ timeout: 30_000 });
      w.releaseCatchUp();
      await page.getByRole('button', { name: 'Stop router…' }).click();
      // A router the app stopped leaves its exit: the chip says Stopped and how it ended (src/shared/router.ts).
      await expect(left.getByText('Stopped', { exact: true })).toBeVisible({ timeout: 30_000 });
      await expect(left.getByText(/^Stopped at \d{2}:\d{2}, exit 0\.$/)).toBeVisible();
    } finally {
      await app.close();
    }
  } finally {
    w.close();
  }
});

test('F11: a router started outside the app shows as Outside the app, and Stop the outside router… stops it', async () => {
  const w = makeLiveWorld('e2e-router-outside');
  let outside: ReturnType<LiveWorld['startOutside']> | null = null;
  try {
    outside = w.startOutside();
    listed(w);
    const app = await launchApp(appEnvOf(w));
    try {
      const page = await app.firstWindow();
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(1500, 900));
      await answerConfirms(app);
      const left = page.getByRole('complementary', { name: 'Left pane' });
      await expect(left.getByText('Outside the app', { exact: true })).toBeVisible({ timeout: 30_000 });
      await page.getByRole('button', { name: 'Stop the outside router…' }).click();
      // Gone either way: the stubborn fake ignores TERM, so the stop's KILL ends it and Node reports a signal, no exit code.
      await expect.poll(() => outside !== null && (outside.exitCode !== null || outside.signalCode !== null), { timeout: 30_000 }).toBe(true);
      await expect(left.getByText('Not running', { exact: true })).toBeVisible({ timeout: 30_000 });
    } finally {
      await app.close();
    }
  } finally {
    w.close();
  }
});
