// A temp main checkout whose .router/app/ the real scripts/router-app.sh writes (copied in, as the
// router runs it from its checkout). Needs sh, git and jq, as the Rust suite's router tests do.
import { copyFileSync, chmodSync, readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tempDir, realGit, sh, mk } from './fs.ts';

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
