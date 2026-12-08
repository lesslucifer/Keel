// E-APPBUILD.W3: the window opens on the Board, and the app still opens. Playwright drives the unpackaged app,
// built by `pnpm build:e2e`, on the world of e2e/world.ts (a temp keel project and a temp app folder, KEEL_APP_DIR)
// with that project already listed in the app folder's projects.json. The window opens on app://keel/, has no tab
// row, four regions, the project's name at the top of the left pane (No project when none is listed), and the left
// edge resizes the left pane when it is dragged. E-APPBUILD.W4: on the items world (a router store with an epic and two
// parts under it) the middle draws the first card's graph: a tile for the epic and each part, a line between them, and
// a tile dragged with the pointer changes place. W8 adds the epic's own e2e (appbuild.e2e.spec.ts and one spec per
// flow kept: flow-router.e2e.spec.ts needs a real router in the sealed world).
// Run by hand: cd app && pnpm e2e -- frame.e2e.spec.ts (never in keel check, DEC-73).

import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { launchApp } from './launch.ts';
import { makeItemsWorld } from './items-world.ts';
import { makeWorld } from './world.ts';
import { PROJECTS_FILE } from '../src/main/projects.ts';
import { bareItem } from '../test/support/router.ts';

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

test('E-APPBUILD.W4: the middle draws the first card\'s graph from the router\'s store, and a tile dragged with the pointer changes place', async () => {
  const w = makeItemsWorld('e2e-graph');
  try {
    w.seed();
    mkdirSync(w.appDir, { recursive: true });
    writeFileSync(path.join(w.appDir, PROJECTS_FILE), JSON.stringify({ version: 1, projects: [{ id: 'p0a1b2c3d', path: w.project, name: w.name }] }));
    const env = w.appEnv(process.env);
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.NODE_OPTIONS;
    const app = await launchApp(env);
    try {
      const page = await app.firstWindow();
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(1500, 900));
      await expect(page.locator('[data-tile]').first()).toBeVisible({ timeout: 30_000 });
      const tiles = page.locator('[data-tile]');
      expect(await tiles.count()).toBeGreaterThanOrEqual(2);
      expect(await page.locator('svg[data-graph] path[data-line]').count()).toBeGreaterThanOrEqual(1);
      const part = page.locator('[data-tile="e-a-w1-plan"]');
      const placeOf = async () => ({ x: Number(await part.getAttribute('x')), y: Number(await part.getAttribute('y')) });
      // The tiles are measured after they draw and the layout settles; drag once two reads of the place agree.
      let last = '';
      await expect
        .poll(async () => {
          const now = JSON.stringify(await placeOf());
          const settled = now === last;
          last = now;
          return settled;
        }, { intervals: [300] })
        .toBe(true);
      const before = await placeOf();
      const box = await part.locator('button[aria-label]').first().boundingBox();
      if (box === null) throw new Error('the part\'s tile has no box');
      await page.mouse.move(box.x + box.width / 2, box.y + 12);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2 + 90, box.y + 12 + 50, { steps: 6 });
      await page.mouse.up();
      await expect.poll(async () => (await placeOf()).x).toBeGreaterThan(before.x + 40);
      expect((await placeOf()).y).toBeGreaterThan(before.y + 20);
      await expect(part.locator('button[aria-label]').first()).not.toHaveAttribute('aria-current', 'true');
      // Review round 1: a plain click on a tile body picks it. A pointer capture taken on the tile sent that click to the tile's
      // element and never to the card's button, so nothing was picked.
      const body = await part.locator('button[aria-label]').first().boundingBox();
      if (body === null) throw new Error('the part\'s tile has no box');
      await page.mouse.click(body.x + body.width / 2, body.y + 12);
      await expect(part.locator('button[aria-label]').first()).toHaveAttribute('aria-current', 'true');
      // E-APPBUILD.W6 made that press open the item's popup, a modal over the graph: closed first, or the drags below
      // press its backdrop and never the tile (the owner's run of 2026-12-08: the tile stayed at 474).
      const popup = page.getByRole('dialog', { name: /^Work unit · W1 plan: the items screen$/ });
      await expect(popup).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(popup).toHaveCount(0);
      // The owner's remark 3: a quick drag and release must drop the tile where it was let go, never snap it back (the browser
      // can take a tile's pointer capture away in the middle of a gesture). One or two moves, then the release at once.
      for (const [steps, toward] of [[1, 1], [2, -1], [1, 1], [2, -1], [1, 1], [2, -1], [1, 1], [2, -1]] as const) {
        const was = await placeOf();
        const now = await part.locator('button[aria-label]').first().boundingBox();
        if (now === null) throw new Error('the part\'s tile has no box');
        await page.mouse.move(now.x + now.width / 2, now.y + 12);
        await page.mouse.down();
        await page.mouse.move(now.x + now.width / 2 + toward * 40, now.y + 12 + toward * 16, { steps });
        await page.mouse.up();
        await expect.poll(async () => (await placeOf()).x, { timeout: 5000 }).toBe(was.x + toward * 40);
        expect((await placeOf()).y).toBe(was.y + toward * 16);
      }
    } finally {
      await app.close();
    }
  } finally {
    w.close();
  }
});

test('E-APPBUILD.W5: the right pane draws the store\'s notices under the label Alerts, newest first', async () => {
  const w = makeItemsWorld('e2e-notices');
  try {
    w.seed();
    w.put(bareItem('n-first', { type: 'notice', name: 'First notice', status: 'done' }));
    w.put(bareItem('n-second', { type: 'notice', name: 'Second notice', status: 'done' }));
    mkdirSync(w.appDir, { recursive: true });
    writeFileSync(path.join(w.appDir, PROJECTS_FILE), JSON.stringify({ version: 1, projects: [{ id: 'p0a1b2c3d', path: w.project, name: w.name }] }));
    const env = w.appEnv(process.env);
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.NODE_OPTIONS;
    const app = await launchApp(env);
    try {
      const page = await app.firstWindow();
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(1500, 900));
      const right = page.getByRole('complementary', { name: 'Right pane' });
      await expect(right.getByText('Alerts', { exact: true })).toBeVisible({ timeout: 30_000 });
      await expect.poll(async () => right.getByRole('button', { name: /^Alert / }).count(), { timeout: 30_000 }).toBeGreaterThanOrEqual(3);
      const labels = await right.getByRole('button', { name: /^Alert / }).evaluateAll((buttons) => buttons.map((b) => b.getAttribute('aria-label') ?? ''));
      expect(labels.some((label) => label.includes('Second notice'))).toBe(true);
      expect(labels.some((label) => label.includes('First notice'))).toBe(true);
      expect(labels.findIndex((label) => label.includes('Second notice'))).toBeLessThan(labels.findIndex((label) => label.includes('First notice')));
    } finally {
      await app.close();
    }
  } finally {
    w.close();
  }
});

test("E-APPBUILD.W6: a tile press opens the popup of its item, named by the item; Escape closes it and the tile has the focus", async () => {
  const w = makeItemsWorld('e2e-popup');
  try {
    w.seed();
    mkdirSync(w.appDir, { recursive: true });
    writeFileSync(path.join(w.appDir, PROJECTS_FILE), JSON.stringify({ version: 1, projects: [{ id: 'p0a1b2c3d', path: w.project, name: w.name }] }));
    const env = w.appEnv(process.env);
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.NODE_OPTIONS;
    const app = await launchApp(env);
    try {
      const page = await app.firstWindow();
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(1500, 900));
      const part = page.locator('[data-tile="e-a-w1-plan"]');
      await expect(part).toBeVisible({ timeout: 30_000 });
      const tile = part.locator('button[aria-label]').first();
      const box = await tile.boundingBox();
      if (box === null) throw new Error('the part\'s tile has no box');
      await page.mouse.click(box.x + box.width / 2, box.y + 12);
      const dialog = page.getByRole('dialog', { name: /^Work unit · W1 plan: the items screen$/ });
      await expect(dialog).toBeVisible();
      await expect(dialog).toHaveAttribute('aria-modal', 'true');
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await expect(tile).toBeFocused();
    } finally {
      await app.close();
    }
  } finally {
    w.close();
  }
});

test('E-APPBUILD.W7: the bottom pane opens a shell tab whose view sits in the room, echoes a typed line, and the main page never reaches it; no second window', async () => {
  const w = makeWorld('e2e-terminals');
  try {
    mkdirSync(w.appDir, { recursive: true });
    writeFileSync(path.join(w.appDir, PROJECTS_FILE), JSON.stringify({ version: 1, projects: [{ id: 'p0a1b2c3d', path: w.project, name: w.name }] }));
    const env = w.appEnv(45_000);
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.NODE_OPTIONS;
    const app = await launchApp(env);
    try {
      const page = await app.firstWindow();
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(1500, 900));
      const bottom = page.getByRole('region', { name: 'Bottom pane' });
      await expect(bottom.getByText('No terminal open.')).toBeVisible({ timeout: 30_000 });
      await bottom.getByRole('button', { name: 'New terminal' }).click();
      await expect(bottom.getByRole('button', { name: /^Shell / })).toBeVisible({ timeout: 30_000 });
      // The room is what the pane leaves below its tab bar (src/window/ui/TerminalTabs.tsx); it carries no mark of its own.
      const pane = await bottom.boundingBox();
      const bar = await bottom.getByRole('group', { name: 'Terminal tabs' }).boundingBox();
      if (pane === null || bar === null) throw new Error('the bottom pane or its tab bar has no box');
      const room = { x: pane.x, y: bar.y + bar.height, width: pane.width, height: pane.y + pane.height - (bar.y + bar.height) };
      expect(room.height).toBeGreaterThan(0);
      // The tab is listed as soon as its view exists; the view's page commits its URL when it loads. The walk waits for
      // that load (did-finish-load), never a sleep: the owner's run of 2026-12-08 read an empty URL (E-APPBUILD.W9).
      await app.evaluate(async ({ BrowserWindow }) => {
        type Wc = { getURL(): string; isLoading(): boolean; once(event: 'did-finish-load', listener: () => void): void };
        const wc = (BrowserWindow.getAllWindows()[0]?.contentView.children[0] as unknown as { webContents: Wc } | undefined)?.webContents;
        if (wc === undefined || (wc.getURL() !== '' && !wc.isLoading())) return;
        await new Promise<void>((resolve) => wc.once('did-finish-load', resolve));
      });
      // One window, and the shell's own view is a child of it, inside the room the page measured.
      const views = await app.evaluate(({ BrowserWindow }) => {
        const wins = BrowserWindow.getAllWindows();
        type Kid = { getBounds(): { x: number; y: number; width: number; height: number }; webContents: { getURL(): string } };
        const kids = (wins[0]?.contentView.children ?? []) as unknown as Kid[];
        return { windows: wins.length, kids: kids.map((v) => ({ bounds: v.getBounds(), url: v.webContents.getURL() })) };
      });
      expect(views.windows).toBe(1);
      expect(views.kids).toHaveLength(1);
      expect(views.kids[0]?.url).toMatch(/^app:\/\/terminal\//);
      const b = views.kids[0]?.bounds as { x: number; y: number; width: number; height: number };
      expect(b.x).toBeGreaterThanOrEqual(Math.floor((room as { x: number }).x) - 1);
      expect(b.y).toBeGreaterThanOrEqual(Math.floor((room as { y: number }).y) - 1);
      expect(b.width).toBeLessThanOrEqual(Math.ceil((room as { width: number }).width) + 1);
      expect(b.height).toBeLessThanOrEqual(Math.ceil((room as { height: number }).height) + 1);
      const screenText = async (): Promise<string> =>
        (await app.evaluate(({ BrowserWindow }) => {
          type Kid = { webContents: { executeJavaScript(script: string): Promise<unknown> } };
          const view = (BrowserWindow.getAllWindows()[0]?.contentView.children[0] ?? null) as unknown as Kid | null;
          return view === null ? '' : (view.webContents.executeJavaScript("document.querySelector('.xterm-rows')?.innerText ?? ''") as Promise<string>);
        })) as string;
      // The view draws a prompt; a line typed into the view reaches only that shell and echoes.
      await expect.poll(screenText, { timeout: 30_000 }).toMatch(/[%$#❯>]/);
      await app.evaluate(({ BrowserWindow }) => {
        type Wc = { focus(): void; sendInputEvent(event: unknown): void };
        type Kid = { webContents: Wc };
        const wc = (BrowserWindow.getAllWindows()[0]?.contentView.children[0] as unknown as Kid | undefined)?.webContents;
        wc?.focus();
        for (const ch of 'echo keel-w7-ok') wc?.sendInputEvent({ type: 'char', keyCode: ch });
        wc?.sendInputEvent({ type: 'keyDown', keyCode: 'Return' });
      });
      await expect.poll(screenText, { timeout: 30_000 }).toContain('keel-w7-ok');
      // A send of the terminal input channel from the main window's page is refused: the shell does not see it.
      await app.evaluate(({ BrowserWindow, ipcMain }) => {
        const win = BrowserWindow.getAllWindows()[0];
        if (win === undefined) return;
        ipcMain.emit('keel:term-in', { sender: win.webContents, senderFrame: win.webContents.mainFrame }, 'echo keel-w7-hacked\r');
      });
      await page.waitForTimeout(1000);
      expect(await screenText()).not.toContain('keel-w7-hacked');
    } finally {
      await app.close();
    }
  } finally {
    w.close();
  }
});
