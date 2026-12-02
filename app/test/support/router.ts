// A temp main checkout whose .router/app/ the real scripts/router-app.sh writes (copied in, as the
// router runs it from its checkout). Needs sh, git and jq, as the Rust suite's router tests do.
import { copyFileSync, chmodSync, readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tempDir, realGit, sh, mk } from './fs.ts';
import type { RouterParts } from '../../src/main/handlers.ts';
import { START_TEXT } from '../../src/main/router/args.ts';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const SCRIPT = path.join(REPO, 'scripts', 'router-app.sh');

/** `name` on this machine's PATH. */
export function onPath(name: string): string {
  for (const dir of (process.env.PATH ?? '').split(':')) {
    if (dir.startsWith('/') && existsSync(path.join(dir, name))) return path.join(dir, name);
  }
  throw new Error(`no ${name} on PATH: the router's update log needs it`);
}

/** A temp git checkout holding a copy of router-app.sh, under a fresh temp folder; returns its path. */
export function routerProject(t: { after: (fn: () => void) => void }, tag = 'router'): string {
  const dir = mk(path.join(tempDir(t, tag), 'proj'));
  sh(realGit(), dir, ['init', '-q']);
  mk(path.join(dir, 'scripts'));
  copyFileSync(SCRIPT, path.join(dir, 'scripts', 'router-app.sh'));
  chmodSync(path.join(dir, 'scripts', 'router-app.sh'), 0o755);
  return dir;
}

/** Run the project's router-app.sh with `args`, as the router or the watchdog does; its stdout. */
export function routerApp(dir: string, ...args: string[]): string {
  return execFileSync(path.join(dir, 'scripts', 'router-app.sh'), args, {
    encoding: 'utf8',
    env: { PATH: [path.dirname(realGit()), path.dirname(onPath('jq')), '/usr/bin', '/bin'].join(':'), HOME: dir, LANG: 'C' },
  });
}

export const appDir = (dir: string): string => path.join(dir, '.router', 'app');

/** The writer's state.json as it stands. */
export function routerState(dir: string): { run: string; n: number; at: string; values: Record<string, unknown>; alerts: unknown[] } {
  return JSON.parse(readFileSync(path.join(appDir(dir), 'state.json'), 'utf8'));
}

/**
 * A fake claude in `bin`: a wrapper named claude that runs fake-claude.ts under node with its argv[0]
 * set to claude (so ps lists it as claude). Node's own option comes first, so ps lists `claude --no-warnings
 * <script> ...`: options first, as a router's line reads (outside.ts isRouterCommand, epic review round 2, C2);
 * node keeps it out of the script's argv. Its record file is FAKE_CLAUDE_RECORD in the environment the host
 * passes on.
 */
export function fakeClaude(bin: string): string {
  const fake = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fake-claude.ts');
  const file = path.join(bin, 'claude');
  writeFileSync(file, `#!/bin/bash\nexec -a claude ${JSON.stringify(process.execPath)} --no-warnings ${JSON.stringify(fake)} "$@"\n`);
  chmodSync(file, 0o755);
  return file;
}

/** The app's start signal as claude's input receives it: the host's first line (E-APPLIVE.W4 review I1). */
export const START_LINE = JSON.stringify({ type: 'user', message: { role: 'user', content: START_TEXT } });

/** The input lines the fake received after the start signal, raw. */
export function afterStart(file: string): string[] {
  const lines = fakeRecord(file).flatMap((r) => (typeof r.line === 'string' ? [r.line] : []));
  return lines[0] === START_LINE ? lines.slice(1) : lines;
}

/** The fake's record: one JSON value per line. */
export function fakeRecord(file: string): Array<Record<string, unknown>> {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8').split('\n').filter((l) => l !== '').map((l) => JSON.parse(l) as Record<string, unknown>);
}

/** E-APPLIVE.W2: router parts for a handlers test that runs no router. */
export const noRouter: RouterParts = {
  status: async () => ({ state: 'not-running', outside: [] }),
  start: async () => ({ done: false, why: 'no router in this test' }),
  stop: async () => ({ done: false, why: 'no router in this test' }),
  stopOutside: async () => ({ done: false, why: 'no router in this test' }),
  messages: async () => [],
  message: async () => ({ ok: false, why: 'no router in this test' }),
  copyMessage: async () => ({ done: false, why: 'no router in this test' }),
  inboxMark: async (_c, file) => ({ file, state: 'gone', at: null, why: null }),
};
/** E-APPLIVE.W3: write `item` as the router's draft (.router/app/items/<id>.json) and run item put; the script's stdout. */
export function routerItem(dir: string, item: Record<string, unknown>): string {
  const items = path.join(appDir(dir), 'items');
  mkdirSync(items, { recursive: true });
  writeFileSync(path.join(items, `${item.id as string}.json`), JSON.stringify(item));
  return routerApp(dir, 'item', 'put', item.id as string);
}

/**
 * The example items on docs/app-contract.html, in page order, as the Rust suite reads them; the page's
 * folders (/Users/you/keel and /Users/you/keel-E-APPLIVE-w1) replaced by `main` and `worktree` when given.
 */
export function contractExamples(main?: string, worktree?: string): Array<Record<string, unknown>> {
  const page = readFileSync(path.join(REPO, 'docs', 'app-contract.html'), 'utf8');
  const out: Array<Record<string, unknown>> = [];
  for (const m of page.matchAll(/<pre data-example="([a-z0-9-]+)">([\s\S]*?)<\/pre>/g)) {
    let text = (m[2] as string).replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&amp;', '&');
    if (worktree !== undefined) text = text.replaceAll('/Users/you/keel-E-APPLIVE-w1', worktree);
    if (main !== undefined) text = text.replaceAll('/Users/you/keel', main);
    out.push(JSON.parse(text) as Record<string, unknown>);
  }
  return out;
}
