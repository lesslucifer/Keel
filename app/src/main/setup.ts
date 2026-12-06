// Add project sets the clone up (E-APPBUNDLE.W5, DEC-103). The folder the owner chose is read first - does HEAD commit
// the policy, does the tree hold one, does it pin a Keel newer than this one, whose hooks does git run - and
// projects.ts setupStep decides one step. The app writes inside the project only by running keel itself, after the
// owner confirms the folder and the whole line in a native dialog: keel init (never -f) or keel hooks install (never
// --force). keel's own refusal is shown as it was printed. No shell; the one thing that adds the project is the checks
// that already stood (HEAD commits the policy), so a folder set up here is added by pressing Add again after the commit.

import { lstat, realpath } from 'node:fs/promises';
import path from 'node:path';
import { run, runRoster, runSetup, type Captured, type RunOptions } from './commands.ts';
import { inspectProject, pinRefusal, setupStep, type SetupFacts } from './projects.ts';
import type { Confirm } from './run/run.ts';

export const NOT_GATED = 'not gated: hooks not installed';

export interface SetupParts {
  git: string;
  /** The usable keel, or null: with none, nothing is offered and a folder that lacks hooks is added with its warning. */
  keel: string | null;
  opts: Omit<RunOptions, 'before245'>;
  /** The main part's native confirm: true only on the owner's click of the action. */
  confirm(c: Confirm): Promise<boolean>;
  /** A native message with keel's words in it, one OK button. */
  inform(title: string, text: string): Promise<void>;
}

export type SetupResult = { ok: true; path: string } | { ok: false; why: string };

async function real(p: string): Promise<string | null> {
  try {
    return await realpath(p);
  } catch {
    return null;
  }
}

/** A path's components as keel compares them (Rust's Path equality): the empty and `.` ones left out, `..` kept, never resolved on disk. */
function components(p: string): string[] {
  return p.split('/').filter((c) => c !== '' && c !== '.');
}

/**
 * Whether the folder's git runs Keel's hooks, by keel's own rule (src/main.rs keel_hooks_dir, is_keel_path): the value of
 * core.hooksPath equals, component by component and without touching the disk, `<real common git dir>/keel-hooks`.
 * A relative value is never Keel's (keel compares it as written). `unset` is the key absent (git config exits 1): nothing
 * is installed and nothing of another tool's is in the way; `other` is a value that is not Keel's; `unknown` is git
 * failing or not answering, where nothing is offered.
 */
export async function hooksState(dir: string, git: string, opts: Omit<RunOptions, 'before245'>): Promise<'keel' | 'unset' | 'other' | 'unknown'> {
  const r = await run(git, 'hooks-path', { project: dir }, opts);
  if (r.timedOut || r.startError !== null) return 'unknown';
  if (r.code === 1) return 'unset';
  if (r.code !== 0) return 'unknown';
  const value = r.stdout.trim();
  const common = await run(git, 'common-dir', { project: dir }, opts);
  if (common.timedOut || common.startError !== null || common.code !== 0) return 'unknown';
  const gitDir = await real(path.resolve(dir, common.stdout.trim()));
  if (gitDir === null) return 'unknown';
  const keel = components(path.join(gitDir, 'keel-hooks'));
  const mine = components(value);
  return path.isAbsolute(value) && mine.length === keel.length && mine.every((c, i) => c === keel[i]) ? 'keel' : 'other';
}

async function treeHoldsPolicy(dir: string): Promise<boolean> {
  try {
    return (await lstat(path.join(dir, '.keel', 'config.toml'))).isFile();
  } catch {
    return false;
  }
}

/** keel's words from a run, or why it did not run. */
function said(r: Captured): string {
  if (r.startError !== null) return `keel did not start: ${r.startError}`;
  if (r.timedOut) return 'keel did not answer in time';
  const text = `${r.stdout}${r.stderr}`.trim();
  return text === '' ? `keel exited ${r.code ?? 'by a signal'} and printed nothing` : text;
}

const firstLine = (text: string): string => text.split('\n').find((l) => l.trim() !== '')?.trim() ?? text;

/** The facts of a checked folder; the pin is read only from a committed policy, and only with a keel to ask. */
async function facts(dir: string, committed: boolean, parts: SetupParts): Promise<SetupFacts> {
  const inTree = await treeHoldsPolicy(dir);
  if (!committed || parts.keel === null) return { committed, inTree, pinLine: null, hooks: 'unknown' };
  // keel mr roster commit loads the committed policy first, so a pin newer than this keel is refused there, a read that writes nothing.
  const roster = await runRoster(parts.keel, dir, 'commit', parts.opts);
  return { committed, inTree, pinLine: pinRefusal(roster), hooks: await hooksState(dir, parts.git, parts.opts) };
}

/**
 * The one step for the folder the owner chose: the project's real path when it can be added now, else why not (the
 * step that was taken, or refused, says it). Nothing is added by a step that wrote into the project.
 */
export async function setupProject(folder: string, parts: SetupParts): Promise<SetupResult> {
  const c = await inspectProject(folder, parts.git, parts.opts);
  if (!c.ok) return c;
  const f = await facts(c.path, c.committed, parts);
  const step = setupStep(f);
  switch (step.step) {
    case 'add':
      return { ok: true, path: c.path };
    case 'commit':
      return { ok: false, why: 'commit .keel/config.toml first: the folder has one that its HEAD does not hold' };
    case 'update':
      await parts.inform('Update Keel', step.line);
      return { ok: false, why: 'this project needs a newer Keel than this one: update Keel (the message shows the versions and the command)' };
    case 'init': {
      if (parts.keel === null) return { ok: false, why: 'keel was not found: choose it in the settings first' };
      const yes = await parts.confirm({
        title: 'Set up Keel here',
        folder: c.path,
        line: 'keel init',
        detail: 'Writes .keel/config.toml, the docs folders, a .gitignore line and a CLAUDE.md line in this folder, and installs Keel\'s git hooks. Nothing is committed.',
      });
      if (!yes) return { ok: false, why: 'cancelled' };
      const r = await runSetup(parts.keel, 'init', c.path, parts.opts);
      const text = said(r);
      await parts.inform(r.code === 0 ? 'Keel is set up here' : 'keel init stopped', text);
      return r.code === 0
        ? { ok: false, why: 'Keel was set up in the folder: commit what it wrote (the message shows the next steps), then press Add a project again' }
        : { ok: false, why: `keel init stopped: ${firstLine(text)}` };
    }
    case 'hooks': {
      if (parts.keel === null) return { ok: true, path: c.path };
      const yes = await parts.confirm({
        title: 'Install Keel hooks',
        folder: c.path,
        line: 'keel hooks install',
        detail: 'Installs the git hooks that gate merges and sign-offs, inside this folder\'s .git. It never replaces another tool\'s hooks.',
      });
      if (!yes) return { ok: false, why: 'cancelled' };
      const r = await runSetup(parts.keel, 'hooks', c.path, parts.opts);
      // Refused (another tool holds the hooks): keel's words as printed, and the project is added, shown as not gated.
      if (r.code !== 0) await parts.inform('Keel hooks were not installed', said(r));
      return { ok: true, path: c.path };
    }
  }
}
