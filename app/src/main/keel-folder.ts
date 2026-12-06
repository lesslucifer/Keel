// The Keel folder the app carries (E-APPBUNDLE.W5): everything Keel ships, written into Keel.app's Resources by
// `keel bundle write` at packaging time. Packaged, the app is its one owner: at start it runs the folder's own
// keel once with `link`, which points ~/.keel/bin/keel and ~/.keel/app at it (git hooks and hand-run sessions read
// those). Unpackaged, nothing is linked: ~/.keel stays the installed app's; a developer names a folder with KEEL_HOME.

import path from 'node:path';
import { capture } from './commands.ts';

export interface FolderFacts {
  packaged: boolean;
  /** process.resourcesPath: Keel.app/Contents/Resources when packaged. */
  resourcesPath: string;
  env: Readonly<Record<string, string | undefined>>;
  home: string;
}

/** The Keel folder: Resources/keel when packaged; else KEEL_HOME when set (development, a test); else ~/.keel/app. */
export function keelFolder(f: FolderFacts): string {
  if (f.packaged) return path.join(f.resourcesPath, 'keel');
  const home = f.env.KEEL_HOME;
  return home !== undefined && home !== '' && path.isAbsolute(home) ? home : path.join(f.home, '.keel', 'app');
}

/** The keels the app tries before the login PATH, in order: the folder's own, then the one `keel link` keeps in ~/.keel. */
export function keelCandidates(folder: string, home: string): string[] {
  return [path.join(folder, 'bin', 'keel'), path.join(home, '.keel', 'bin', 'keel')];
}

/** The environment `keel link` runs in: the app's own, less KEEL_HOME (the folder is the binary's own) and Electron's and npm's variables. */
export function linkEnv(base: Readonly<Record<string, string | undefined>>): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(base)) {
    if (v === undefined || k === 'KEEL_HOME' || k.startsWith('ELECTRON_') || k === 'NODE_OPTIONS' || k.startsWith('npm_')) continue;
    env[k] = v;
  }
  return env;
}

export const LINK_TIMEOUT_MS = 30_000;

export type LinkResult = { ran: false } | { ran: true; ok: true } | { ran: true; ok: false; why: string };

/**
 * At start, packaged only: run <Resources>/keel/bin/keel link, no shell, stdin closed. A refusal comes back as the
 * line keel printed, for one message of the app's own; the app goes on either way.
 */
export async function linkKeel(f: FolderFacts): Promise<LinkResult> {
  if (!f.packaged) return { ran: false };
  const keel = path.join(f.resourcesPath, 'keel', 'bin', 'keel');
  const r = await capture(keel, ['link'], linkEnv(f.env), LINK_TIMEOUT_MS);
  if (r.startError !== null) return { ran: true, ok: false, why: `${keel} did not start: ${r.startError}` };
  if (r.timedOut) return { ran: true, ok: false, why: `${keel} link did not answer in ${LINK_TIMEOUT_MS / 1000} s` };
  if (r.code === 0) return { ran: true, ok: true };
  const said = `${r.stderr}${r.stdout}`.split('\n').map((l) => l.trim()).find((l) => l !== '');
  return { ran: true, ok: false, why: said ?? `keel link exited ${r.code ?? 'by a signal'} and printed nothing` };
}
