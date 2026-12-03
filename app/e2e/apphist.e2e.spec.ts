// E-APPHIST's epic test (the epic plan's e2e-plan; written by W2, the epic's last part): Playwright drives the
// unpackaged app, built by `pnpm build:e2e`, on the world of e2e/items-world.ts - a temp repository whose router's
// store is written by the real scripts/router-app.sh - and a temp app folder (KEEL_APP_DIR) holding an old
// messages.jsonl the app must never read. No router runs: the store is written by the script as the router would,
// and the owner's answer is kept in the app's record as not sent. The walk: (1) an epic and its part e-x-w1 on
// Items; (2) he answers the part and writes a message; (3) the part moves to building, the watchdog notes it, it
// merges and leaves Items, the router restarts; (4) History lists it as left, its page shows its notes, the status
// change, his answer and when it left; (5) a second part depending on it shows under Related, and its History link
// on Items opens its page; (6) the filters narrow the list; (7) the app restarts and the history is still there,
// the old messages.jsonl still unread. The owner's live check after it: his real router checkout, History over a
// day's work (no gate reviews it).
// The owner's command, never a worker's (his ruling of 2026-11-30, R74): cd app && pnpm e2e -- apphist.e2e.spec.ts.

import { test, expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { launchApp } from './launch.ts';
import { makeItemsWorld, type ItemsWorld } from './items-world.ts';
import { routerFolder } from '../src/main/router/args.ts';
import { bareItem } from '../test/support/router.ts';

const PAGE = /^app:\/\/keel\//;
const EPIC = 'E-X · Keep the history';
const W1 = 'W1 · The store';
const W2 = 'W2 · History';
const MESSAGE = 'look at the slow test';
const OLD_MESSAGE = 'an old message from before the record';
const NOTE = 'w1 committed the reader';
const ANSWER = { id: 'plan', label: 'Approve or change', level: 'predefined', kind: 'answer', prompt: 'Approve the W1 plan?', choices: ['Approve', 'Change'], typed: true };

function appEnv(w: ItemsWorld): Record<string, string> {
  const env = w.appEnv(process.env);
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.NODE_OPTIONS;
  return env;
}

/** Every file dialog answers with the next tool, then the project; a message box is cancelled (none is expected). */
async function holdDialogs(app: ElectronApplication, w: ItemsWorld): Promise<void> {
  await app.evaluate(({ dialog }, files) => {
    dialog.showMessageBox = (async (...args: unknown[]) => {
      const o = (args.length > 1 ? args[1] : args[0]) as { cancelId?: number };
      return { response: o.cancelId ?? 0, checkboxChecked: false };
    }) as unknown as typeof dialog.showMessageBox;
    dialog.showOpenDialog = (async (...args: unknown[]) => {
      const o = (args.length > 1 ? args[1] : args[0]) as { properties?: string[] };
      const file = o.properties?.includes('openFile') ? files.queue.shift() : files.project;
      return { canceled: file === undefined, filePaths: file === undefined ? [] : [file] };
    }) as unknown as typeof dialog.showOpenDialog;
  }, { project: w.project, queue: [w.keel, w.git] });
}

const item = (page: Page, title: string): Locator => page.getByRole('group', { name: title, exact: true });

test('E-APPHIST: the epic\'s walk - a part answered, noted, merged and taken off Items, a restart; History shows its timeline, its related part and survives the app\'s restart; an old messages.jsonl is never read', async () => {
  test.setTimeout(6 * 60_000);
  const w = makeItemsWorld('e2e-apphist');
  // An old message file in the app's router folder for this project: the record starts empty and never reads it.
  const folder = routerFolder(w.appDir, realpathSync(w.project));
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const oldFile = path.join(folder, 'messages.jsonl');
  const oldText = `${JSON.stringify({ id: 'm1', at: '2026-11-30T10:00:00Z', text: OLD_MESSAGE, sent: null, why: 'x', line: null, answered: null })}\n`;
  writeFileSync(oldFile, oldText, { mode: 0o600 });
  const w1 = { type: 'wu', parent: 'e-x', name: W1, status: 'to-read', deps: [], 'needs-user': true, actions: [ANSWER] };
  let app: ElectronApplication | null = null;
  let page: Page | null = null;
  const win = (): Page => {
    if (page === null) throw new Error('no window');
    return page;
  };
  const main = (): ElectronApplication => {
    if (app === null) throw new Error('no app');
    return app;
  };
  const tab = (name: string | RegExp) => win().getByRole('navigation', { name: 'Screens' }).getByRole('button', { name });
  const history = async () => {
    await tab('History').click();
    await expect(win().getByRole('heading', { level: 1, name: 'History' })).toBeVisible();
  };
  const list = () => win().getByRole('list', { name: 'History' });
  const step = (title: string, body: () => Promise<void>) =>
    test.step(title, async () => {
      try {
        await body();
      } catch (e) {
        const text = page === null ? '(no window)' : await page.locator('body').innerText({ timeout: 2_000 }).catch(() => '(unreadable)');
        console.error([`--- step ${title.split(' ')[0]} failed; the window shows:`, text, '---'].join('\n'));
        throw e;
      }
    });
  try {
    await step('1. The router puts an epic and its part; the app lists the project and Items shows them', async () => {
      w.router('start', 'keel-hist');
      w.put(bareItem('e-x', { type: 'epic', name: EPIC, status: 'building' }));
      w.put(bareItem('e-x-w1', w1));
      app = await launchApp(appEnv(w));
      page = await main().firstWindow();
      expect(page.url()).toMatch(PAGE);
      await holdDialogs(main(), w);
      for (const tool of ['keel', 'git']) {
        await win().getByRole('group', { name: tool }).getByRole('button', { name: 'Choose…' }).click();
        await expect(win().getByText('Saved: Keel uses the chosen file.')).toBeVisible();
      }
      await win().getByRole('button', { name: 'Add a project…' }).click();
      await expect(win().getByText('Project added.')).toBeVisible();
      await tab(/^Items \(\d+\)$/).click({ timeout: 75_000 });
      await expect(item(win(), W1)).toBeVisible({ timeout: 30_000 });
    });

    await step('2. He answers the part and writes a message: both kept, not sent (no router runs)', async () => {
      await item(win(), W1).getByRole('button', { name: 'Approve', exact: true }).click();
      await expect(item(win(), W1).getByText(/not sent|not running/i).first()).toBeVisible();
      const box = win().getByRole('form', { name: 'Your messages to the router' });
      await box.getByRole('textbox', { name: 'Tell the router' }).fill(MESSAGE);
      await box.getByRole('button', { name: 'Send' }).click();
      await expect(box.getByText(MESSAGE)).toBeVisible();
      await expect(box.getByText(OLD_MESSAGE)).toHaveCount(0);
    });

    await step('3. The part builds, the watchdog notes it, it merges and leaves Items; the router restarts', async () => {
      w.put(bareItem('e-x-w1', { ...w1, status: 'building', 'needs-user': false }));
      w.router('note', 'e-x-w1', 'watchdog', NOTE);
      w.put(bareItem('e-x-w1', { ...w1, status: 'merged', 'needs-user': false }));
      w.router('item', 'del', 'e-x-w1');
      w.router('start', 'keel-hist');
      await expect(item(win(), W1)).toHaveCount(0, { timeout: 30_000 });
    });

    await step('4. History lists the part as left; its page shows its notes, the status change, his answer and when it left', async () => {
      await history();
      const row = list().getByRole('listitem').filter({ hasText: W1 }).first();
      await expect(row).toBeVisible({ timeout: 30_000 });
      await expect(row.getByText('left Items')).toBeVisible();
      await row.getByRole('button', { name: W1 }).click();
      await expect(win().getByRole('heading', { level: 2, name: W1 })).toBeVisible();
      const timeline = win().getByRole('list', { name: 'Timeline' });
      for (const words of ['Put on Items', 'status: to-read → building', 'You answered plan: Approve', NOTE, 'status: building → merged', 'Taken off Items']) {
        await expect(timeline.getByText(words, { exact: true })).toBeVisible();
      }
      await expect(win().getByText('Its actions, pressed only on Items: Approve or change')).toBeVisible();
      await expect(win().getByRole('main').getByRole('button', { name: /Approve/ })).toHaveCount(0);
    });

    await step('5. A second part depending on it shows under Related; its History link on Items opens its page', async () => {
      w.put(bareItem('e-x-w2', { type: 'wu', parent: 'e-x', name: W2, status: 'building', deps: ['e-x-w1'] }));
      await win().getByRole('button', { name: 'Back to the list' }).click();
      await list().getByRole('button', { name: W1 }).first().click();
      const related = win().getByRole('list', { name: 'Related' });
      await expect(related.getByRole('button', { name: W2 })).toBeVisible({ timeout: 30_000 });
      await expect(related.getByRole('button', { name: EPIC })).toBeVisible();
      await tab(/^Items \(\d+\)$/).click();
      await item(win(), W2).getByRole('button', { name: `History of ${W2}` }).click();
      await expect(win().getByRole('heading', { level: 2, name: W2 })).toBeVisible();
      await expect(win().getByRole('list', { name: 'Related' }).getByRole('button', { name: W1 })).toBeVisible();
    });

    await step('6. The filters narrow the list: his answers alone, today, a text that matches nothing', async () => {
      await win().getByRole('button', { name: 'Back to the list' }).click();
      await win().getByRole('button', { name: 'Your answers' }).click();
      await expect(list().getByRole('listitem')).toHaveCount(1);
      await expect(list().getByText(/You answered e-x-w1 plan: Approve/)).toBeVisible();
      await win().getByRole('button', { name: 'Today' }).click();
      await expect(list().getByRole('listitem')).toHaveCount(1);
      await win().getByRole('button', { name: 'Everything' }).click();
      await win().getByLabel(/Find a text/).fill('nothing has this text');
      await win().getByRole('button', { name: 'Find' }).click();
      await expect(win().getByText('Nothing in this time and kind with that text.')).toBeVisible();
    });

    await step('7. The app restarts: the history is still there, his message among it; the old messages.jsonl still unread and unchanged', async () => {
      await main().close();
      app = await launchApp(appEnv(w));
      page = await main().firstWindow();
      await holdDialogs(main(), w);
      await history();
      await expect(list().getByRole('listitem').filter({ hasText: W1 }).first()).toBeVisible({ timeout: 30_000 });
      await win().getByRole('button', { name: 'Your messages' }).click();
      await expect(list().getByText(new RegExp(MESSAGE))).toBeVisible();
      await expect(list().getByText(new RegExp(OLD_MESSAGE))).toHaveCount(0);
      expect(readFileSync(oldFile, 'utf8')).toBe(oldText);
    });
  } finally {
    if (app !== null) await (app as ElectronApplication).close().catch(() => undefined);
    w.close();
  }
});
