// A temp main checkout whose .router/app/ the real scripts/router-app.sh writes (copied in, as the
// router runs it from its checkout). Needs sh, git, jq and sqlite3, as the Rust suite's router tests do; the store
// it writes is .router/app/store.db (E-APPHIST.W1), read back here with node:sqlite.
import { copyFileSync, chmodSync, readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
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
  // cwd: the script finds its project through git from the working directory (E-APPBUNDLE.W4); an inherited one would be
  // the real checkout, whose .router/ store the test would then write
  return execFileSync(path.join(dir, 'scripts', 'router-app.sh'), args, {
    cwd: dir,
    encoding: 'utf8',
    env: { PATH: [path.dirname(realGit()), path.dirname(onPath('jq')), path.dirname(onPath('sqlite3')), '/usr/bin', '/bin'].join(':'), HOME: dir, LANG: 'C' },
  });
}

export const appDir = (dir: string): string => path.join(dir, '.router', 'app');

/** The store the writer keeps: <main checkout>/.router/app/store.db. */
export const storeFile = (dir: string): string => path.join(appDir(dir), 'store.db');

/** Run `f` on store.db opened `readOnly` (the default) or not, and close it: the tests read the writer's rows back, and break one by hand. */
export function withStore<T>(dir: string, f: (db: DatabaseSync) => T, opts: { write?: boolean } = {}): T {
  const db = new DatabaseSync(storeFile(dir), { readOnly: opts.write !== true, timeout: 5000 });
  try {
    return f(db);
  } finally {
    db.close();
  }
}

/** The store's router_state row as it stands, with the time of the change it holds (what state.json held before E-APPHIST.W1). */
export function routerState(dir: string): { run: string; n: number; at: string; seq: number; values: Record<string, unknown>; alerts: unknown[]; sync_since: string | null } {
  return withStore(dir, (db) => {
    const r = db.prepare('SELECT seq, run, n, "values", alerts, sync_since FROM router_state WHERE one = 1').get() as { seq: number; run: string; n: number; values: string; alerts: string; sync_since: string | null };
    const at = (db.prepare('SELECT at FROM changes WHERE seq = ?').get(r.seq) as { at: string }).at;
    return { run: r.run, n: r.n, at, seq: r.seq, values: JSON.parse(r.values) as Record<string, unknown>, alerts: JSON.parse(r.alerts) as unknown[], sync_since: r.sync_since };
  });
}

/** The items row of `code` (on Items or taken off it), or undefined when the store holds none: for a test waiting on what a fake router put. */
export function storeItem(dir: string, code: string): { code: string; status: string; created_at: string; updated_at: string; removed_at: string | null } | undefined {
  try {
    return withStore(dir, (db) => db.prepare('SELECT code, status, created_at, updated_at, removed_at FROM items WHERE code = ?').get(code) as never);
  } catch {
    return undefined;
  }
}

/** Every change row, oldest first. */
export function routerChanges(dir: string): Array<{ seq: number; run: string; n: number; at: string; op: string; code: string | null; key: string | null; line: string }> {
  return withStore(dir, (db) => db.prepare('SELECT seq, run, n, at, op, code, key, line FROM changes ORDER BY seq').all() as never);
}

/** The history rows of the item `code` (kind note or alert), oldest first. */
export function itemHistory(dir: string, code: string): Array<{ seq: number; at: string; kind: string; by: string; text: string }> {
  return withStore(dir, (db) => db.prepare('SELECT h.seq, h.at, h.kind, h.by, h.text FROM item_history h JOIN items i ON i.id = h.item_id WHERE i.code = ? ORDER BY h.id').all(code) as never);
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

/** One user message as claude's input receives it from the host: a JSON line, never the bare text. */
export function userLine(content: string): string {
  return JSON.stringify({ type: 'user', message: { role: 'user', content } });
}

/** The app's start signal as claude's input receives it: the host's first line (E-APPLIVE.W4 review I1). */
export const START_LINE = userLine(START_TEXT);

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
/** E-APPLIVE.W3: write `item` (an item/v2 draft) as the router's draft (.router/app/items/<code>.json) and run item put; the script's stdout. */
export function routerItem(dir: string, item: Record<string, unknown>): string {
  const items = path.join(appDir(dir), 'items');
  mkdirSync(items, { recursive: true });
  writeFileSync(path.join(items, `${item.code as string}.json`), JSON.stringify(item));
  return routerApp(dir, 'item', 'put', item.code as string);
}

/** An item/v2 draft with every field at its smallest: a notice (no epic) named after its code, planning, nothing else; `over` replaces fields. */
export function bareItem(code: string, over: Record<string, unknown> = {}): Record<string, unknown> {
  return { schema: 'item/v2', code, type: 'notice', name: `Item ${code}`, description: [], status: 'planning', badges: [], links: [], actions: [], 'needs-user': false, ...over };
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
