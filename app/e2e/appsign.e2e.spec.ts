// E-APPSIGN's epic test (W5, DEC-75): Playwright drives the unpackaged app, built by `pnpm build:e2e`, on
// the world of e2e/sign-world.ts - a temp keel project with a committed roster, a bare upstream, an epic, a
// work unit and a task in folders of their own, the real keel (target/debug) and real git - and a temp app
// folder (KEEL_APP_DIR). Every macOS dialog the main part shows is answered inside the test by Playwright's
// hold on the main process (dialog.showMessageBox replaced there, each dialog recorded); the app gains no
// switch that confirms for it. The walk: Merge task… refused, then confirmed, its words kept in its output file
// (E-APPRUN.W3: a run's words show in a run view inside the window, which Playwright cannot query, and its links
// are judged there as in Keel's terminal - test/integration/terminal.test.ts 'links: …'; the view's drawing is
// the owner's live check); a command typed in Keel's terminal runs in the project's folder; screen 3
// and Code changes; Commit… of a staged rule file with a typed message; Sign off… landing the sign-off (the
// path the owner saw do nothing at W4's live check); Merge…; Sign off the epic…, Merge into main…, Push…;
// a second launch said in the window; the build in the footer. Each item leaves on its own source.
// Run by hand: cd app && pnpm e2e (never in keel check, DEC-73); test/integration/sign-world.serial.ts walks
// the same world through the main part in keel check.

import { test, expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_ROOT } from './build.ts';
import { appArgs, launchApp } from './launch.ts';
import { lineAlone, screenOnFail } from './term-screen.ts';
import { sinkLines } from './world.ts';
import { makeSignWorld, PROMPT, EPIC_BRANCH, LINK, OTHER_SCHEME, RULE_FILE, RULE_MESSAGE, SIGNER, TASK, UNIT, type SignWorld } from './sign-world.ts';
import { SECOND_LAUNCH, SECOND_LAUNCH_SHOWN } from '../src/main/instance.ts';

const PAGE = /^app:\/\/keel\//;
const REFUSAL = /Content[- ]Security[- ]Policy|Refused to (load|execute|apply|connect|frame|create)/i;

interface Shown {
  title: string;
  message: string;
  detail: string;
  buttons: string[];
  answered: string;
}

function appEnv(w: SignWorld): Record<string, string> {
  const env = w.appEnv(process.env);
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.NODE_OPTIONS;
  return env;
}

/** Every message box the main part shows is recorded and answered with the next label queued (Cancel when none is). */
async function holdDialogs(app: ElectronApplication, w: SignWorld): Promise<void> {
  await app.evaluate(({ dialog }, files) => {
    const g = globalThis as unknown as { __shown: Shown[]; __answers: string[] };
    g.__shown = [];
    g.__answers = [];
    dialog.showMessageBox = (async (...args: unknown[]) => {
      const o = (args.length > 1 ? args[1] : args[0]) as { title?: string; message: string; detail?: string; buttons: string[]; cancelId?: number };
      const want = g.__answers.shift() ?? 'Cancel';
      const at = o.buttons.indexOf(want);
      g.__shown.push({ title: o.title ?? '', message: o.message, detail: o.detail ?? '', buttons: [...o.buttons], answered: at < 0 ? 'Cancel' : want });
      return { response: at < 0 ? (o.cancelId ?? 0) : at, checkboxChecked: false };
    }) as unknown as typeof dialog.showMessageBox;
    // Projects: Add answers the project's folder; Choose… answers the next file queued (keel, then git).
    dialog.showOpenDialog = (async (...args: unknown[]) => {
      const o = (args.length > 1 ? args[1] : args[0]) as { properties?: string[] };
      const file = o.properties?.includes('openFile') ? files.queue.shift() : files.project;
      return { canceled: file === undefined, filePaths: file === undefined ? [] : [file] };
    }) as unknown as typeof dialog.showOpenDialog;
  }, { project: w.project, queue: [w.keel, w.git] });
}

const answerNext = (app: ElectronApplication, ...labels: string[]) => app.evaluate((_e, l) => void (globalThis as unknown as { __answers: string[] }).__answers.push(...l), labels);
const shown = (app: ElectronApplication): Promise<Shown[]> => app.evaluate(() => (globalThis as unknown as { __shown: Shown[] }).__shown);

function group(page: Page, name: 'Yours'): Locator {
  return page.locator('section').filter({ has: page.getByRole('heading', { level: 2, name: new RegExp(`^${name}[ :,(]`) }) });
}
function item(page: Page, title: string): Locator {
  return group(page, 'Yours').getByRole('group', { name: title, exact: true });
}

test('E-APPSIGN: a task, a rule file, a work unit and its epic signed, merged and pushed from the app; its terminal and a link', async () => {
  const w = makeSignWorld('e2e-sign');
  const refusals: string[] = [];
  let app: ElectronApplication | null = null;
  let page: Page | null = null;
  const win = (): Page => {
    if (page === null) throw new Error('no window: step 1 did not launch the app');
    return page;
  };
  const main = (): ElectronApplication => {
    if (app === null) throw new Error('no app: step 1 did not launch it');
    return app;
  };
  const step = (title: string, body: () => Promise<void>) =>
    test.step(title, async () => {
      try {
        await body();
      } catch (e) {
        const text = page === null ? '(no window)' : await page.locator('body').innerText({ timeout: 2_000 }).catch((err: unknown) => `(unreadable: ${String(err)})`);
        const boxes = app === null ? [] : await shown(app).catch(() => []);
        console.error([`--- step ${title.split(' ')[0]} failed; the window shows:`, text, '--- dialogs:', JSON.stringify(boxes, null, 1), '--- open sink:', JSON.stringify(sinkLines(w.openSink)), '---'].join('\n'));
        throw e;
      }
    });
  /**
   * The run panel's truth (E-RUNFIX.W5): run.get holds the command whose line carries `fragment`, and it ended
   * with exit 0. Read through the page's own bridge, the same runs the dock draws its tabs from.
   */
  const endedOk = async (fragment: string) => {
    await expect
      .poll(
        () =>
          win().evaluate(async (word) => {
            const bridge = (window as unknown as { keel: { ask: (name: string, args: Record<string, string>) => Promise<{ ok: boolean; value?: { runs: Array<{ line: string; state: string; code: number | null }> } }> } }).keel;
            const r = await bridge.ask('run.get', {});
            return r.ok && r.value !== undefined && r.value.runs.some((x) => x.line.includes(word) && x.state === 'done' && x.code === 0);
          }, fragment),
        { timeout: 90_000 },
      )
      .toBe(true);
  };
  try {
    await step('1. Launch on a temp app folder; keel and git chosen; the project added; Waits on you: the task, under Yours', async () => {
      app = await launchApp(appEnv(w));
      const watch = (p: Page) => {
        p.on('console', (m) => {
          if (REFUSAL.test(m.text())) refusals.push(`${p.url()}: ${m.text()}`);
        });
        p.on('pageerror', (e) => refusals.push(`${p.url()}: page error: ${e.message}`));
      };
      main().on('window', watch);
      page = await main().firstWindow();
      watch(page);
      expect(page.url()).toMatch(PAGE);
      await holdDialogs(main(), w);
      await expect(win().getByRole('heading', { level: 1, name: 'Projects' })).toBeVisible();
      for (const tool of ['keel', 'git']) {
        await win().getByRole('group', { name: tool }).getByRole('button', { name: 'Choose…' }).click();
        await expect(win().getByText('Saved: Keel uses the chosen file.')).toBeVisible();
      }
      await win().getByRole('button', { name: 'Add a project…' }).click();
      await expect(win().getByText('Project added.')).toBeVisible();
      await expect(win().getByRole('contentinfo')).toContainText(/Keel \S+ · build \S+ @ [0-9a-f]{8}/);
      await win().getByRole('button', { name: /^Waits on you/ }).click();
      await expect(item(win(), 'Task into its work unit')).toBeVisible({ timeout: 75_000 });
    });

    await step('2. Merge task…, the dialog refused: nothing runs, the task stays', async () => {
      await answerNext(main(), 'Cancel');
      await item(win(), 'Task into its work unit').getByRole('button', { name: 'Merge task…' }).click();
      await expect.poll(async () => (await shown(main())).length).toBe(1);
      const box = (await shown(main()))[0] as Shown;
      expect(box).toMatchObject({ title: 'Merge the task', answered: 'Cancel' });
      expect(box.detail).toContain(w.folders.unit);
      expect(box.detail).toContain(TASK.branch);
      await expect(win().getByText(/cancelled: nothing ran/).first()).toBeVisible();
      await expect(item(win(), 'Task into its work unit')).toBeVisible();
      // No run started: the panel's bar says No run (E-RUNFIX.W5: the run shows in the bottom panel).
      await expect(win().getByRole('region', { name: 'Run panel' }).getByText('No run')).toBeVisible();
    });

    await step('3. Merge task…, confirmed: it runs in a run view, not as words in the window; its output file under the main checkout\'s .router/out/ holds both addresses; the task leaves', async () => {
      const before = w.tip(UNIT.branch);
      await answerNext(main(), 'Merge the task');
      await item(win(), 'Task into its work unit').getByRole('button', { name: 'Merge task…' }).click();
      await endedOk(`merge --no-ff --no-edit ${TASK.branch}`);
      await expect(item(win(), 'Task into its work unit')).toHaveCount(0);
      expect(w.tip(UNIT.branch)).not.toBe(before);
      // E-RUNFIX.W5: the words are drawn in the run's own view, never in the main page; the panel holds its tab.
      await expect(win().getByRole('region', { name: 'Run panel' })).toBeVisible();
      await expect(win().getByLabel('Its words')).toHaveCount(0);
      const out = path.join(w.project, '.router', 'out');
      const logs = (): string[] => (existsSync(out) ? readdirSync(out).filter((x) => x.endsWith('.log')).map((x) => readFileSync(path.join(out, x), 'utf8')) : []);
      await expect.poll(() => logs().some((t) => t.includes(LINK) && t.includes(OTHER_SCHEME)), { timeout: 30_000 }).toBe(true);
    });

    await step('5. Terminal in the main folder: a command typed there runs in the project\'s folder (a real shell)', async () => {
      const proof = path.join(w.root, 'terminal-pwd.txt');
      const opened = main().waitForEvent('window');
      await win().getByRole('button', { name: 'Terminal in the main folder' }).click();
      const term = await opened;
      await expect(term.locator('.xterm')).toBeVisible();
      // The shell's own prompt first (the world's startup file), so nothing typed reaches a menu or an unready shell.
      try {
        await expect(term.locator('.xterm-rows')).toContainText(PROMPT.trim(), { timeout: 30_000 });
      } catch (e) {
        // What the shell drew, kept in the results folder for the next reader.
        writeFileSync(test.info().outputPath('terminal-screen.txt'), await term.locator('.xterm-rows').innerText().catch((err: unknown) => `(unreadable: ${String(err)})`));
        throw e;
      }
      await term.locator('.xterm').click();
      await term.keyboard.type(`pwd > '${proof}'`);
      await lineAlone(term, PROMPT, `pwd > '${proof}'`);
      await term.keyboard.press('Enter');
      await screenOnFail(term, 'after Return', () => expect.poll(() => (existsSync(proof) ? readFileSync(proof, 'utf8').trim() : ''), { timeout: 30_000 }).toBe(w.project));
      await term.close();
    });

    await step('6. The unit reviewed: Result to sign. Read the work unit: screen 3 with keel\'s gate; Code changes opens one page under the app folder', async () => {
      w.review(w.folders.unit);
      // A branch the list does not show nudges a read now rather than at the minute's re-read.
      w.gitIn(w.project, 'branch', 'e2e-nudge-1');
      await expect(item(win(), 'Result to sign')).toBeVisible({ timeout: 75_000 });
      await item(win(), 'Result to sign').getByRole('button', { name: 'Read the work unit' }).click();
      await expect(win().getByRole('heading', { level: 1, name: 'Work unit' })).toBeVisible();
      await expect(win().getByRole('list', { name: "The gate's checks" })).toContainText('manual-review');
      await expect(win().getByRole('list', { name: 'The changed docs' })).toContainText(UNIT.report);
      const before = sinkLines(w.openSink).length;
      await win().getByRole('button', { name: 'Code changes' }).click();
      await expect(win().getByText('The code changes opened in your browser.')).toBeVisible();
      await expect.poll(() => sinkLines(w.openSink).length).toBe(before + 1);
      const file = fileURLToPath(sinkLines(w.openSink).at(-1)?.url as string);
      expect(file.startsWith(w.appDir + path.sep)).toBe(true);
      expect(readFileSync(file, 'utf8')).toContain(TASK.file);
    });

    await step('7. A rule file staged; Commit… with the message he typed: committed with his Reviewed-By trailer; the tip moved, so the item waits for a new review', async () => {
      w.stageRuleFile(w.folders.unit);
      await win().getByRole('textbox', { name: 'Your commit message' }).fill(RULE_MESSAGE);
      await answerNext(main(), 'Commit the rule files');
      await win().getByRole('button', { name: 'Commit…' }).click();
      await expect.poll(async () => (await shown(main())).at(-1)?.title).toBe('Commit the rule files');
      expect((await shown(main())).at(-1)?.detail).toContain(`Rule-bearing: ${RULE_FILE}`);
      await expect.poll(() => w.gitIn(w.project, 'log', '-1', '--format=%B', UNIT.branch), { timeout: 60_000 }).toContain(`Reviewed-By: username ${SIGNER}`);
      expect(w.gitIn(w.project, 'log', '-1', '--format=%s', UNIT.branch).trim()).toBe(RULE_MESSAGE);
      await win().getByRole('button', { name: 'Back to the list' }).click();
      await expect(item(win(), 'Result to sign')).toHaveCount(0);
      // E-APPRUN.W3: a run's terminal must end before a press in its folder starts another.
      await endedOk('mr commit -m');
    });

    await step('8. Reviewed again; Sign off… from its row: the dialog names the epic\'s folder and keel\'s full line; the sign-off lands; Result to merge', async () => {
      w.review(w.folders.unit);
      w.gitIn(w.project, 'branch', 'e2e-nudge-2');
      await expect(item(win(), 'Result to sign')).toBeVisible({ timeout: 75_000 });
      const tip = w.tip(UNIT.branch);
      await answerNext(main(), 'Sign off the work unit');
      await item(win(), 'Result to sign').getByRole('button', { name: 'Sign off…' }).click();
      await expect.poll(async () => (await shown(main())).at(-1)?.title).toBe('Sign off the work unit');
      const box = (await shown(main())).at(-1) as Shown;
      expect(box.detail).toContain(w.folders.epic);
      expect(box.detail).toContain(`mr confirm wu ${tip} --as ${SIGNER} --target ${EPIC_BRANCH} --report ${UNIT.report}`);
      await expect(item(win(), 'Result to merge')).toBeVisible({ timeout: 90_000 });
      expect(w.hasNote('mr', UNIT.branch)).toBe(true);
      await endedOk('mr confirm wu');
    });

    await step('9. Merge…: the unit merged into its epic; it leaves', async () => {
      await answerNext(main(), 'Merge the work unit');
      await item(win(), 'Result to merge').getByRole('button', { name: 'Merge…' }).click();
      await expect(item(win(), 'Result to merge')).toHaveCount(0, { timeout: 90_000 });
      expect(w.gitIn(w.project, 'merge-base', '--is-ancestor', UNIT.branch, EPIC_BRANCH)).toBe('');
      await endedOk(`merge --no-ff --no-edit ${UNIT.branch}`);
    });

    await step('10. The epic closed and reviewed: Sign off the epic…, Merge into main…, Push…: main at the upstream; each item leaves', async () => {
      w.archiveEpicResult();
      await expect(item(win(), 'Epic result to sign')).toBeVisible({ timeout: 75_000 });
      await answerNext(main(), 'Sign off the epic');
      await item(win(), 'Epic result to sign').getByRole('button', { name: 'Sign off the epic…' }).click();
      await expect(item(win(), 'Epic result to merge')).toBeVisible({ timeout: 90_000 });
      await endedOk('mr confirm epic');
      await answerNext(main(), 'Merge into main');
      await item(win(), 'Epic result to merge').getByRole('button', { name: 'Merge into main…' }).click();
      await expect(item(win(), 'Main not pushed')).toBeVisible({ timeout: 120_000 });
      await endedOk(`merge --no-ff --no-edit ${EPIC_BRANCH}`);
      await answerNext(main(), 'Push main');
      await item(win(), 'Main not pushed').getByRole('button', { name: 'Push…' }).click();
      await expect(item(win(), 'Main not pushed')).toHaveCount(0, { timeout: 120_000 });
      await endedOk('push --no-follow-tags');
      expect(w.upstreamMain()).toBe(w.tip('main'));
      await expect(win().getByRole('heading', { level: 2, name: 'Yours (0)' })).toBeVisible();
    });

    await step('11. A second launch on the same app folder: it quits saying so on stderr, and the running window says so too', async () => {
      const electronPath = createRequire(import.meta.url)('electron') as string;
      const second = spawn(electronPath, appArgs(), { cwd: APP_ROOT, env: appEnv(w), stdio: ['ignore', 'pipe', 'pipe'] });
      let stderr = '';
      second.stderr.setEncoding('utf8').on('data', (d: string) => (stderr += d));
      second.stdout.resume();
      const exited = await new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => resolve(false), 30_000);
        second.on('exit', () => {
          clearTimeout(timer);
          resolve(true);
        });
      });
      if (!exited) second.kill('SIGKILL');
      expect(exited, 'the second launch quits within 30 s').toBe(true);
      expect(stderr).toContain(SECOND_LAUNCH);
      await expect(win().getByText(new RegExp(`^${SECOND_LAUNCH_SHOWN} \\d\\d:\\d\\d`))).toBeVisible();
    });

    await step('Throughout: no content-policy refusal or page error; every dialog answered was one the test queued', async () => {
      expect(refusals).toEqual([]);
      expect((await shown(main())).map((s) => s.answered)).toEqual(['Cancel', 'Merge the task', 'Commit the rule files', 'Sign off the work unit', 'Merge the work unit', 'Sign off the epic', 'Merge into main', 'Push main']);
    });
  } finally {
    if (app !== null) await (app as ElectronApplication).close().catch(() => undefined);
    w.close();
  }
});
