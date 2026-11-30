// A temp main checkout whose .router/app/ the real scripts/router-app.sh writes (copied in, as the
// router runs it from its checkout). Needs sh, git and jq, as the Rust suite's router tests do.
import { copyFileSync, chmodSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tempDir, realGit, sh, mk } from './fs.ts';
import type { RouterParts } from '../../src/main/handlers.ts';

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
 * set to claude (so ps lists it as claude). Its record file is FAKE_CLAUDE_RECORD in the environment the
 * host passes on.
 */
export function fakeClaude(bin: string): string {
  const fake = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fake-claude.ts');
  const file = path.join(bin, 'claude');
  writeFileSync(file, `#!/bin/bash\nexec -a claude ${JSON.stringify(process.execPath)} ${JSON.stringify(fake)} "$@"\n`);
  chmodSync(file, 0o755);
  return file;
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
  answer: async () => ({ done: false, why: 'no router in this test' }),
};
