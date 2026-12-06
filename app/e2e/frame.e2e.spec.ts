// E-APPBUILD.W1: the window after the reset is an empty frame, and the app still opens. Playwright drives the
// unpackaged app, built by `pnpm build:e2e`, on the world of e2e/world.ts (a temp keel project and a temp app
// folder, KEEL_APP_DIR) with that project already listed in the app folder's projects.json, since the frame has
// no button to add one. The window opens on app://keel/, has no tab row and no button, and its one line names
// the world's project. W8 adds the epic's own e2e (appbuild.e2e.spec.ts and one spec per flow kept).
// Run by hand: cd app && pnpm e2e -- frame.e2e.spec.ts (never in keel check, DEC-73).

import { test, expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { launchApp } from './launch.ts';
import { makeWorld } from './world.ts';
import { PROJECTS_FILE } from '../src/main/projects.ts';

const PAGE = /^app:\/\/keel\//;

test('E-APPBUILD.W1: the window opens as an empty frame that names the project, with no tab row and no button', async () => {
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
      await expect(page.getByRole('heading', { level: 1, name: 'Keel' })).toBeVisible();
      expect(page.url()).toMatch(PAGE);
      await expect(page.getByText(w.name, { exact: true })).toBeVisible();
      await expect(page.getByRole('navigation')).toHaveCount(0);
      await expect(page.getByRole('button')).toHaveCount(0);
    } finally {
      await app.close();
    }
  } finally {
    w.close();
  }
});
