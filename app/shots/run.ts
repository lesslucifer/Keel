// `pnpm shots` (E-DESIGNSYS.W4): build browser mode for the current tree, serve the build on loopback,
// open every screen in every fake state, day and night, in Electron's own Chromium through Playwright,
// and save one picture per cell plus the parts page. Four checks run per cell (an unknown class, a bare
// control, a console error, an empty box or main); a red is waived in shots/waivers.json with a reason or
// fails the run. `--selftest` proves the four checks on a page planted with four faults.
//
// The run leaves app/.vite/shots/<stamp>/ with day/, night/, index.html and report.json, and prints every
// picture's path. Exit 0: no unwaived red and no stale waiver; 1: one of those; 2: the run could not run.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from '@playwright/test';
import type { ConsoleMessage, ElectronApplication, Locator, Page } from '@playwright/test';
import { build as viteBuild } from 'vite';
import { judge, readWaivers, summaryLine, type Check, type Red, type Waiver } from './judge.ts';
import { probe, type ProbeResult } from './probe.ts';
import { PAGE, SELFTEST_PAGE, WORLDS, cells, fileOf, parseArgs, partsFileOf, partsUrlOf, screenOfSubject, selftestUrlOf, urlOf, type Cell, type Flags } from './plan.ts';

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_ROOT = path.join(APP_ROOT, '.vite', 'shots');
const MAIN_BUILD = path.join(APP_ROOT, '.vite', 'shots-build');
const SELFTEST_BUILD = path.join(APP_ROOT, '.vite', 'shots-selftest-build');
const WINDOW_MAIN = path.join(APP_ROOT, 'shots', 'window.cjs');
const WAIVERS = path.join(APP_ROOT, 'shots', 'waivers.json');
const SELFTEST_ROOT = path.join(APP_ROOT, 'test-window', 'shots-fixtures');

/** The selftest's four planted faults, as `<check> <subject>`. */
const SELFTEST_EXPECTED = Object.freeze([
  'unstyled parts span.not-a-token',
  "bare parts button 'bare'",
  'console parts shots fixture: noisy',
  'empty parts Empty:default',
]);

interface CellReport {
  readonly world: string;
  readonly screen: string;
  readonly state: string;
  readonly file: string | null;
  readonly skipped: string | null;
}

interface RedReport {
  readonly check: Check;
  readonly subject: string;
  readonly world: string;
  readonly screen: string;
  readonly state: string;
  readonly detail: string | null;
  readonly waived: string | null;
}

/** A local stamp, YYYYMMDD-HHMMSS. */
function stampOf(d: Date): string {
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`;
}

/** Vite's build of one page, from `root`, into `outDir`. */
async function buildPage(root: string, input: string, outDir: string): Promise<void> {
  await viteBuild({
    configFile: path.join(APP_ROOT, 'vite.renderer.config.ts'),
    root,
    base: './',
    logLevel: 'error',
    build: { outDir, emptyOutDir: true, rollupOptions: { input: path.join(root, input) } },
  });
}

const TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};

/** `dir` on 127.0.0.1, port 0; GET and HEAD only, files under `dir` only. */
function serve(dir: string): Promise<{ port: number; close: () => Promise<void> }> {
  return new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405).end();
        return;
      }
      let rel: string;
      try {
        rel = decodeURIComponent(new URL(req.url ?? '/', 'http://127.0.0.1').pathname);
      } catch {
        res.writeHead(400).end();
        return;
      }
      if (rel === '/') rel = `/${PAGE}`;
      // Chromium asks for a favicon for an http page; an empty answer keeps that 404 out of the console reds.
      if (rel === '/favicon.ico') {
        res.writeHead(204).end();
        return;
      }
      const file = path.resolve(dir, `.${rel}`);
      if (!file.startsWith(dir + path.sep)) {
        res.writeHead(403).end();
        return;
      }
      readFile(file)
        .then((body) => {
          res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
          res.end(req.method === 'HEAD' ? undefined : body);
        })
        .catch(() => {
          res.writeHead(404).end();
        });
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (address === null || typeof address === 'string') {
        reject(new Error('the shots server has no port'));
        return;
      }
      resolve({ port: address.port, close: () => new Promise((done) => server.close(() => done())) });
    });
  });
}

/** Electron's window on the run's server (window.cjs); --no-sandbox inside Keel's box, as e2e/launch.ts. */
async function launch(): Promise<{ app: ElectronApplication; page: Page }> {
  const app = await electron.launch({
    args: [...(process.env.KEEL_BOXED === '1' ? ['--no-sandbox'] : []), WINDOW_MAIN],
    cwd: APP_ROOT,
  });
  const page = await app.firstWindow();
  return { app, page };
}

/** No element says 'Loading…'; then fonts, then two frames. */
async function settle(page: Page): Promise<{ timedOut: boolean }> {
  try {
    await page.waitForFunction(
      () => !Array.from(document.querySelectorAll('*')).some((el) => el.children.length === 0 && (el.textContent ?? '').trim() === 'Loading…'),
      undefined,
      { timeout: 5000 },
    );
  } catch {
    return { timedOut: true };
  }
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  return { timedOut: false };
}

type Reach = { kind: 'ok' } | { kind: 'skip'; why: string } | { kind: 'loading' };

/** Press one control; absent within 2 s is a skip, then the same wait as a load. */
async function press(page: Page, locator: Locator, target: string): Promise<Reach> {
  try {
    await locator.first().waitFor({ state: 'visible', timeout: 2000 });
  } catch {
    return { kind: 'skip', why: `no ${target} in this state` };
  }
  await locator.first().click();
  const settled = await settle(page);
  return settled.timedOut ? { kind: 'loading' } : { kind: 'ok' };
}

/** Walk to a screen from wherever the page opens, by role and accessible name. */
async function reach(page: Page, screen: string): Promise<Reach> {
  const nav = page.getByRole('navigation', { name: 'Screens' });
  const waits = nav.getByRole('button', { name: /^(Waits on you|Items)/ });
  switch (screen) {
    case 'waits':
      return press(page, waits, 'Waits on you or Items button');
    case 'history':
      return press(page, nav.getByRole('button', { name: 'History', exact: true }), "'History' tab");
    case 'history-item': {
      const listed = await press(page, nav.getByRole('button', { name: 'History', exact: true }), "'History' tab");
      if (listed.kind !== 'ok') return listed;
      return press(page, page.getByRole('list', { name: 'History' }).getByRole('button'), 'history row');
    }
    case 'workers':
      return press(page, nav.getByRole('button', { name: /^Workers/ }), "'Workers' tab");
    case 'projects':
      return press(page, nav.getByRole('button', { name: 'Projects', exact: true }), "'Projects' tab");
    case 'unit': {
      const listed = await press(page, waits, 'Waits on you or Items button');
      if (listed.kind !== 'ok') return listed;
      return press(page, page.getByRole('button', { name: 'Read the work unit' }), "'Read the work unit' button");
    }
    default:
      return { kind: 'skip', why: `no ${screen} screen` };
  }
}

/** The probe's three checks as reds. */
function probeReds(result: ProbeResult): Red[] {
  return [
    ...result.unstyled.map((subject) => ({ check: 'unstyled' as const, subject })),
    ...result.bare.map((subject) => ({ check: 'bare' as const, subject })),
    ...result.empty.map((subject) => ({ check: 'empty' as const, subject })),
  ];
}

const ESCAPES: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ESCAPES[c] ?? c);

/** The contact sheet: a table per world, a row per state, a column per screen; skipped cells say why. */
function indexPage(stamp: string, cells_: readonly CellReport[], reds: readonly RedReport[], stale: readonly Waiver[]): string {
  const screens = [...new Set(cells_.map((c) => c.screen))];
  const failing = reds.filter((r) => r.waived === null);
  const waived = reds.filter((r) => r.waived !== null);
  const lines = [
    ...failing.map((r) => `<li>red ${esc(r.check)} ${esc(r.subject)}</li>`),
    ...waived.map((r) => `<li>waived ${esc(r.check)} ${esc(r.subject)}: ${esc(r.waived ?? '')}</li>`),
    ...stale.map((w) => `<li>stale ${esc(w.check)} ${esc(w.subject)}</li>`),
  ];
  const tables = WORLDS.map((world) => {
    const rows = [...new Set(cells_.filter((c) => c.world === world.name).map((c) => c.state))].map((state) => {
      const tds = screens.map((screen) => {
        const cell = cells_.find((c) => c.world === world.name && c.state === state && c.screen === screen);
        if (cell === undefined) return '<td>—</td>';
        if (cell.file === null) return `<td class="skip">${esc(cell.skipped ?? 'skipped')}</td>`;
        return `<td><a href="${esc(cell.file)}"><img src="${esc(cell.file)}" alt="${esc(`${world.name} ${state} ${screen}`)}" loading="lazy" /></a></td>`;
      });
      return `<tr><th>${esc(state)}</th>${tds.join('')}</tr>`;
    });
    return `<h2>${esc(world.name)}</h2><table><thead><tr><th>state</th>${screens.map((s) => `<th>${esc(s)}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>`;
  });
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8" /><title>Shots ${esc(stamp)}</title>
<style>body{font:13px/1.4 system-ui,sans-serif;margin:24px}h1{font-size:20px}h2{margin-top:32px;font-size:16px}table{border-collapse:collapse;table-layout:fixed;width:100%}th,td{border:1px solid #ddd;padding:4px;vertical-align:top;font-weight:400;text-align:left}th{background:#f6f6f6;font-weight:600}img{display:block;width:100%;height:auto}.skip{color:#a33}li{font-size:12px}</style>
</head><body>
<h1>Shots ${esc(stamp)}</h1>
<p>${cells_.length} cells, ${failing.length} reds, ${waived.length} waived, ${stale.length} stale.</p>
<h2>Reds</h2><ul>${lines.length === 0 ? '<li>none</li>' : lines.join('')}</ul>
${tables.join('\n')}
</body></html>
`;
}

/** A waiver whose screen the flags did not run is not judged stale. */
function applicable(waivers: readonly Waiver[], flags: Flags): Waiver[] {
  if (flags.screens.length === 0 && flags.states.length === 0 && flags.world === null) return [...waivers];
  const screens = new Set(flags.screens.length > 0 ? flags.screens : cells({ ...flags, world: flags.world, states: [], screens: [] }).map((c) => c.screen.name));
  return waivers.filter((w) => {
    const screen = screenOfSubject(w.subject);
    return screen === 'parts' || (screen !== null && screens.has(screen));
  });
}

async function fullRun(flags: Flags): Promise<number> {
  const stamp = stampOf(new Date());
  const outDir = path.join(OUT_ROOT, stamp);
  if (!flags.noBuild) await buildPage(path.join(APP_ROOT, 'src', 'window'), PAGE, MAIN_BUILD);
  const waivers = applicable(readWaivers(await readFile(WAIVERS, 'utf8')), flags);
  const server = await serve(MAIN_BUILD);
  let electronApp: ElectronApplication | null = null;
  try {
    const launched = await launch();
    electronApp = launched.app;
    const page = launched.page;
    const reds: RedReport[] = [];
    const cellReports: CellReport[] = [];
    let pictures = 0;
    let skipped = 0;

    const shoot = async (file: string): Promise<void> => {
      const target = path.join(outDir, file);
      await mkdir(path.dirname(target), { recursive: true });
      await page.screenshot({ path: target, fullPage: true });
      console.log(path.relative(APP_ROOT, target).split(path.sep).join('/'));
      pictures++;
    };

    /** Listen for console errors and page errors; `body` runs between attaching and removing them. */
    const listening = async (body: (errors: string[]) => Promise<void>): Promise<void> => {
      const errors: string[] = [];
      const onConsole = (msg: ConsoleMessage): void => {
        if (msg.type() === 'error') errors.push(msg.text());
      };
      const onPageError = (error: Error): void => {
        errors.push(error.message);
      };
      page.on('console', onConsole);
      page.on('pageerror', onPageError);
      try {
        await body(errors);
      } finally {
        page.off('console', onConsole);
        page.off('pageerror', onPageError);
      }
    };

    const visit = async (cell: Cell): Promise<void> => {
      const { world, screen, state } = cell;
      await listening(async (errors) => {
        await page.goto(urlOf(cell, server.port), { waitUntil: 'load', timeout: 15000 });
        const loaded = await settle(page);
        const reached = loaded.timedOut ? ({ kind: 'ok' } as const) : await reach(page, screen.name);
        if (reached.kind === 'loading') {
          reds.push({ check: 'empty', subject: `${screen.name} main`, world: world.name, screen: screen.name, state: state.name, detail: 'still loading after 5 s', waived: null });
          await shoot(fileOf(cell));
          cellReports.push({ world: world.name, screen: screen.name, state: state.name, file: fileOf(cell), skipped: null });
          return;
        }
        if (reached.kind === 'skip') {
          console.log(`skip ${world.name}/${screen.name}/${state.name}: ${reached.why}`);
          skipped++;
          cellReports.push({ world: world.name, screen: screen.name, state: state.name, file: null, skipped: reached.why });
          return;
        }
        const result = await page.evaluate(probe, { label: screen.name, parts: false });
        for (const red of probeReds(result)) reds.push({ ...red, world: world.name, screen: screen.name, state: state.name, detail: null, waived: null });
        for (const message of errors) reds.push({ check: 'console', subject: `${screen.name} ${message.slice(0, 80)}`, world: world.name, screen: screen.name, state: state.name, detail: null, waived: null });
        await shoot(fileOf(cell));
        cellReports.push({ world: world.name, screen: screen.name, state: state.name, file: fileOf(cell), skipped: null });
      });
    };

    const visitParts = async (world: (typeof WORLDS)[number]): Promise<void> => {
      await listening(async (errors) => {
        await page.goto(partsUrlOf(world, server.port), { waitUntil: 'load', timeout: 15000 });
        const loaded = await settle(page);
        const result = loaded.timedOut ? { unstyled: [], bare: [], empty: ['parts main'] } : await page.evaluate(probe, { label: 'parts', parts: true });
        for (const red of probeReds(result)) reds.push({ ...red, world: world.name, screen: 'parts', state: 'parts', detail: loaded.timedOut ? 'still loading after 5 s' : null, waived: null });
        for (const message of errors) reds.push({ check: 'console', subject: `parts ${message.slice(0, 80)}`, world: world.name, screen: 'parts', state: 'parts', detail: null, waived: null });
        await shoot(partsFileOf(world));
      });
    };

    for (const world of WORLDS) {
      for (const cell of cells(flags).filter((c) => c.world.name === world.name)) await visit(cell);
      await visitParts(world);
    }

    const judged = judge(reds, waivers);
    const all: RedReport[] = reds.map((r) => {
      const found = judged.waived.find((w) => w.check === r.check && w.subject === r.subject);
      return { ...r, waived: found === undefined ? null : found.reason };
    });
    for (const failing of judged.failing) console.log(`red ${failing.check} ${failing.subject} (${all.filter((r) => r.check === failing.check && r.subject === failing.subject && r.waived === null).length} cells)`);
    for (const w of judged.waived) console.log(`waived ${w.check} ${w.subject} (${w.cells} cells): ${w.reason}`);
    for (const s of judged.stale) console.log(`stale ${s.check} ${s.subject}`);

    const index = path.join(outDir, 'index.html');
    await writeFile(index, indexPage(stamp, cellReports, all, judged.stale), 'utf8');
    const exit = judged.failing.length === 0 && judged.stale.length === 0 ? 0 : 1;
    const report = { stamp, flags, cells: cellReports, reds: all, stale: judged.stale, exit };
    await writeFile(path.join(outDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    console.log(summaryLine({ pictures, skipped, reds: judged.failing.length, waived: judged.waived.length, stale: judged.stale.length, indexPath: path.relative(APP_ROOT, index).split(path.sep).join('/') }));
    return exit;
  } finally {
    if (electronApp !== null) await electronApp.close().catch(() => undefined);
    await server.close();
  }
}

async function selftest(flags: Flags): Promise<number> {
  const stamp = `${stampOf(new Date())}-selftest`;
  const outDir = path.join(OUT_ROOT, stamp);
  if (!flags.noBuild) await buildPage(SELFTEST_ROOT, SELFTEST_PAGE, SELFTEST_BUILD);
  const server = await serve(SELFTEST_BUILD);
  let launched: { app: ElectronApplication; page: Page } | null = null;
  try {
    launched = await launch();
    const page = launched.page;
    const perWorld: Array<{ world: string; reds: string[] }> = [];
    for (const world of WORLDS) {
      const found: string[] = [];
      const errors: string[] = [];
      const onConsole = (msg: ConsoleMessage): void => {
        if (msg.type() === 'error') errors.push(msg.text());
      };
      const onPageError = (error: Error): void => {
        errors.push(error.message);
      };
      page.on('console', onConsole);
      page.on('pageerror', onPageError);
      await page.goto(selftestUrlOf(world, server.port), { waitUntil: 'load', timeout: 15000 });
      const settled = await settle(page);
      const result = settled.timedOut ? { unstyled: [], bare: [], empty: ['parts main'] } : await page.evaluate(probe, { label: 'parts', parts: true });
      const target = path.join(outDir, partsFileOf(world));
      await mkdir(path.dirname(target), { recursive: true });
      await page.screenshot({ path: target, fullPage: true });
      page.off('console', onConsole);
      page.off('pageerror', onPageError);
      for (const red of probeReds(result)) found.push(`${red.check} ${red.subject}`);
      for (const message of errors) found.push(`console parts ${message.slice(0, 80)}`);
      perWorld.push({ world: world.name, reds: [...new Set(found)].sort() });
    }
    await launched.app.close();
    const expected = [...SELFTEST_EXPECTED].sort();
    let ok = true;
    console.log(`selftest: ${expected.length} reds expected in each world`);
    for (const { world, reds } of perWorld) {
      const missing = expected.filter((r) => !reds.includes(r));
      const extra = reds.filter((r) => !expected.includes(r));
      if (missing.length > 0 || extra.length > 0) ok = false;
      console.log(`  ${world}: ${reds.length} reds${missing.length === 0 && extra.length === 0 ? ' - exactly the four' : ''}`);
      if (missing.length > 0) console.log(`  ${world} missing: ${missing.join(' | ')}`);
      if (extra.length > 0) console.log(`  ${world} unexpected: ${extra.join(' | ')}`);
    }
    return ok ? 0 : 1;
  } finally {
    if (launched !== null) await launched.app.close().catch(() => undefined);
    await server.close();
  }
}

async function main(): Promise<number> {
  let flags: Flags;
  try {
    flags = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error((e as Error).message);
    return 2;
  }
  try {
    return flags.selftest ? await selftest(flags) : await fullRun(flags);
  } catch (e) {
    console.error(`shots: the run could not run: ${(e as Error).message}`);
    return 2;
  }
}

process.exitCode = await main();
