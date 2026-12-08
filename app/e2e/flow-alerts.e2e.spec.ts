// E-APPBUILD.W8: the alerts flow (F4) and the popup link flow (F5) on the items world (e2e/items-world.ts):
// the app's window opens on the Board with the project listed in its app folder; the alerter's file sink
// (KEEL_APP_ALERT_SINK) records the plan's one alert line as the window's first look; a press on that alert's
// card in the right pane opens the item's popup, the same focus path a macOS alert's click takes (the file sink
// hands no click back, so the card is pressed). A popup link is pressed and opens through the open seam
// (KEEL_APP_OPEN_SINK), which records the page the app would hand the browser. Run by hand: cd app && pnpm e2e --
// flow-alerts.e2e.spec.ts (never in keel check, DEC-73: Chromium runs in Keel's box, not the sandbox).
import { test, expect } from '@playwright/test';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { launchApp } from './launch.ts';
import { makeItemsWorld } from './items-world.ts';
import { PROJECTS_FILE } from '../src/main/projects.ts';

const PAGE = /^app:\/\/keel\//;

/** The plan's desk alert: its headline, its line and its unit, whose item the card's press opens. */
const DESK_ALERT = { headline: 'A plan to read', lines: ['E-A.W1: the items screen'], wu: 'E-A.W1' };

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

test('F4: the alerter records the plan\'s alert, and a press on its card opens the item\'s popup', async () => {
  const w = makeItemsWorld('e2e-alerts');
  try {
    w.seed();
    // The desk alert, as the router's sender writes it (keel router notify: router-app.sh alert): the right pane draws
    // the update log's alerts and the store's notices (notices.ts alertsOf); an item's own alert reaches the macOS
    // alerter only, so the plan's alert line alone never made a card (E-APPBUILD.W9).
    w.router('alert', JSON.stringify(DESK_ALERT));
    listed(w);
    const app = await launchApp(appEnvOf(w));
    try {
      const page = await app.firstWindow();
      expect(page.url()).toMatch(PAGE);
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(1500, 900));
      const right = page.getByRole('complementary', { name: 'Right pane' });
      const card = right.getByRole('button', { name: /^Alert .*A plan to read/ });
      await expect(card).toBeVisible({ timeout: 30_000 });
      await expect.poll(() => jsonLines(w.alertSink).some((a) => String(a.title).includes('A plan to read')), { timeout: 30_000 }).toBe(true);
      await card.click();
      await expect(page.getByRole('dialog', { name: /^Work unit · W1 plan: the items screen$/ })).toBeVisible();
    } finally {
      await app.close();
    }
  } finally {
    w.close();
  }
});

test('F5: a link in the popup opens through the open seam, which records the page the app hands the browser', async () => {
  const w = makeItemsWorld('e2e-open');
  try {
    w.seed();
    listed(w);
    const app = await launchApp(appEnvOf(w));
    try {
      const page = await app.firstWindow();
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(1500, 900));
      const left = page.getByRole('complementary', { name: 'Left pane' });
      await left.getByRole('button', { name: /^Epic e-a:/ }).click();
      const tile = page.locator('[data-tile="e-a"]').locator('button[aria-label]').first();
      const box = await tile.boundingBox();
      if (box === null) throw new Error('the epic tile has no box');
      await page.mouse.click(box.x + box.width / 2, box.y + 12);
      const dialog = page.getByRole('dialog', { name: /^Epic · E-A: the sign world$/ });
      await expect(dialog).toBeVisible({ timeout: 30_000 });
      await dialog.getByRole('button', { name: 'Result page' }).click();
      await expect.poll(() => jsonLines(w.openSink).some((o) => String(o.url).includes('e-a-w1-result.html')), { timeout: 30_000 }).toBe(true);
    } finally {
      await app.close();
    }
  } finally {
    w.close();
  }
});
