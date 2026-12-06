// E-APPBUILD.W3: the window opens on the Board, and the app still opens. Playwright drives the unpackaged app,
// built by `pnpm build:e2e`, on the world of e2e/world.ts (a temp keel project and a temp app folder, KEEL_APP_DIR)
// with that project already listed in the app folder's projects.json. The window opens on app://keel/, has no tab
// row, four regions, the project's name at the top of the left pane (No project when none is listed), and the left
// edge resizes the left pane when it is dragged. W8 adds the epic's own e2e (appbuild.e2e.spec.ts and one spec per
// flow kept: flow-router.e2e.spec.ts needs a real router in the sealed world).
// Run by hand: cd app && pnpm e2e -- frame.e2e.spec.ts (never in keel check, DEC-73).

import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { launchApp } from './launch.ts';
import { makeWorld } from './world.ts';
import { PROJECTS_FILE } from '../src/main/projects.ts';

const PAGE = /^app:\/\/keel\//;

async function leftWidth(page: Page): Promise<number> {
  return Number(await page.getByRole('separator', { name: 'Resize the left pane' }).getAttribute('aria-valuenow'));
}

test('E-APPBUILD.W3: the window opens on the Board: no tab row, four regions, the project named, and the left edge drags', async () => {
  const w = makeWorld('e2e-frame');
  try {
    mkdirSync(w.appDir, { recursive: true });
    writeFileSync(path.join(w.appDir, PROJECTS_FILE), JSON.stringify({ version: 1, projects: [{ id: 'p0a1b2c3d', path: w.project, name: w.name }] }));
    const env = w.appEnv(45_000);
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.NODE_OPTIONS;
    const app = await launchApp(env);
    try {
      const page = await app.firstWindow();
      expect(page.url()).toMatch(PAGE);
      await expect(page.getByRole('heading', { name: w.name })).toBeVisible();
      await expect(page.getByRole('complementary', { name: 'Left pane' })).toBeVisible();
      await expect(page.getByRole('main')).toBeVisible();
      await expect(page.getByRole('complementary', { name: 'Right pane' })).toBeAttached();
      await expect(page.getByRole('region', { name: 'Bottom pane' })).toBeAttached();
      await expect(page.getByRole('navigation')).toHaveCount(0);
      await expect(page.getByRole('tablist')).toHaveCount(0);
      await expect(page.getByRole('separator')).toHaveCount(3);

      // A wide window, so the left pane has room to grow: in the opening 820 px window it is held near its least size.
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(1500, 900));
      await expect.poll(async () => Number(await page.getByRole('separator', { name: 'Resize the left pane' }).getAttribute('aria-valuemax'))).toBeGreaterThan(300);
      const before = await leftWidth(page);
      const box = await page.getByRole('separator', { name: 'Resize the left pane' }).boundingBox();
      if (box === null) throw new Error('the left edge has no box');
      const y = box.y + box.height / 2;
      await page.mouse.move(box.x + box.width / 2, y);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2 + 40, y, { steps: 4 });
      await page.mouse.up();
      expect(await leftWidth(page)).toBeGreaterThan(before);
    } finally {
      await app.close();
    }
  } finally {
    w.close();
  }
});
