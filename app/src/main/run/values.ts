// A run's values and its line (E-APPSIGN.W3; docs/local-app.html 'The hand-off', R1 - R5). Pure: each value
// the main part re-read from git is checked here, and the line is built here from checked values only, as an
// argv for a program run with no shell. The window never names a value: it names an item and a kind, and
// what the owner types (a commit message, a waiver's reason, the code keel showed him) passes typedWhy() or
// codeOk() first. The line shown in the confirm is the same argv, each word quoted for a POSIX shell.

import path from 'node:path';
import { shQuote } from '../../shared/items.ts';
import { epicOfUnit, isEpicBranch, isTaskBranch, isUnitBranch, keelBranch, unitOfTask } from '../../shared/names.ts';

/** A full commit id: 40 lowercase hex (sha-1), or 64 for a sha-256 repository. */
export const FULL_TIP = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

export { typedWhy, TYPED_CAP } from '../../shared/typed.ts';
import { typedWhy } from '../../shared/typed.ts';
import { hasHidden } from '../../shared/hidden.ts';

/** keel's waiver code: the first 12 hex digits of a sha-256 (mr.rs waiver_code). */
export const CODE = /^[0-9a-f]{12}$/;

const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

export const codeOk = (s: unknown): s is string => typeof s === 'string' && CODE.test(s);

/** One signer as keel's roster read gives it (keel mr roster, roster/v1): the identity, the tier keel signs it by, and whether that is a key. */
export interface RosterEntry {
  identity: string;
  tier: string;
  key: boolean;
}

/** keel's identity class (mr.rs valid_identity), for the signer the line names. */
const IDENTITY = /^[A-Za-z0-9@._+-]+$/;

/**
 * keel's roster/v1 answer, read as data: who may sign and with which tier, judged by keel itself where the signing
 * command will run (E-APPSIGN epic review round 2: the app no longer copies keel's rules). Anything else is null.
 */
export function readRoster(stdout: string): { source: string; entries: RosterEntry[] } | null {
  let j: unknown;
  try {
    j = JSON.parse(stdout);
  } catch {
    return null;
  }
  const o = j as { schema?: unknown; source?: unknown; signers?: unknown };
  if (o === null || typeof o !== 'object' || o.schema !== 'roster/v1' || typeof o.source !== 'string' || !Array.isArray(o.signers)) return null;
  const entries: RosterEntry[] = [];
  for (const x of o.signers as unknown[]) {
    const e = x as { identity?: unknown; tier?: unknown; key?: unknown };
    if (e === null || typeof e !== 'object' || typeof e.identity !== 'string' || typeof e.tier !== 'string' || typeof e.key !== 'boolean') return null;
    entries.push({ identity: e.identity, tier: e.tier, key: e.key });
  }
  return { source: o.source, entries };
}

/** The identities that may be offered, each once, sorted; never one keel's class refuses or one starting with - (it would read as an option after --as). */
export function identities(entries: readonly RosterEntry[]): string[] {
  return [...new Set(entries.map((e) => e.identity).filter((i) => IDENTITY.test(i) && !i.startsWith('-')))].sort();
}

/** Whether keel signs `id` with a key: its own answer says so. */
export const signsWithKey = (entries: readonly RosterEntry[], id: string): boolean => entries.some((e) => e.identity === id && e.key);

/** The two programs a run may be. */
export type Program = 'keel' | 'git' | string;

/** A built line: the program, its arguments, and the folder it runs in. Never run through a shell. */
export interface Line {
  program: Program;
  args: string[];
  folder: string;
}

/** A sign-off's waiver step: none; waive with the typed reason (a preview, or with the code he typed); or accept the tool's waiver with the code. */
export type Waiver = { mode: 'none' } | { mode: 'waive'; reason: string; code: string | null } | { mode: 'accept'; code: string };

function folderOk(folder: string): void {
  if (!path.isAbsolute(folder) || CONTROL.test(folder)) throw new Error('the folder must be an absolute path with no control character');
}

function reportOk(report: string): void {
  if (report === '' || path.isAbsolute(report) || report.startsWith('-') || CONTROL.test(report) || hasHidden(report) || report.split('/').some((p) => p === '..' || p === '') || !report.endsWith('.html')) {
    throw new Error('the report must be a relative .html path inside the project');
  }
}

function idOk(id: string): void {
  if (!IDENTITY.test(id) || id.startsWith('-')) throw new Error('the signer must be an identity the roster lists');
}

/** R1, R3: keel mr confirm wu|epic <tip> --as <id> [--target <epic>] --report <report> [the waiver step]. */
export function signLine(v: { level: 'wu' | 'epic'; tip: string; id: string; target: string | null; report: string; waiver: Waiver; folder: string }): Line {
  if (!FULL_TIP.test(v.tip)) throw new Error('the tip must be a full commit id');
  idOk(v.id);
  reportOk(v.report);
  folderOk(v.folder);
  if (v.level === 'wu' && (v.target === null || !isEpicBranch(v.target))) throw new Error('a work unit signs against its epic branch');
  if (v.level === 'epic' && v.target !== null) throw new Error("an epic signs against main, keel's default");
  const args = ['mr', 'confirm', v.level, v.tip, '--as', v.id, ...(v.target === null ? [] : ['--target', v.target]), '--report', v.report];
  const w = v.waiver;
  if (w.mode === 'waive') {
    const why = typedWhy(w.reason, 'reason');
    if (why !== null) throw new Error(why);
    args.push('--waive-review', w.reason);
    if (w.code !== null) {
      if (!codeOk(w.code)) throw new Error("the code must be the 12 hex digits keel showed");
      args.push('--confirm-waiver', w.code);
    }
  } else if (w.mode === 'accept') {
    if (!codeOk(w.code)) throw new Error("the code must be the 12 hex digits keel showed");
    args.push('--accept-waiver', w.code);
  }
  return { program: 'keel', args, folder: v.folder };
}

/** R2, R4 and Merge task…: git merge --no-ff --no-edit <branch>, in the target's folder. */
export function mergeLine(branch: string, folder: string): Line {
  if (!keelBranch(branch) || !(isUnitBranch(branch) || isEpicBranch(branch) || isTaskBranch(branch))) throw new Error('only a work unit, an epic or a task branch is merged');
  folderOk(folder);
  return { program: 'git', args: ['merge', '--no-ff', '--no-edit', branch], folder };
}

/** Push…: git push --no-follow-tags <remote> main, in main's folder (push.followTags never sends a tag along: a tag can start a release); the remote as git names it, never '.', empty or an option. */
export function pushLine(remote: string, folder: string): Line {
  if (remote === '' || remote === '.' || remote.startsWith('-') || CONTROL.test(remote) || /\s/.test(remote) || remote.length > 200) throw new Error("main's remote must be a remote's name");
  folderOk(folder);
  return { program: 'git', args: ['push', '--no-follow-tags', remote, 'main'], folder };
}

/** R5: keel mr commit -m <message> --as <id>, in the branch's folder, the message as he typed it. */
export function commitLine(message: string, id: string, folder: string): Line {
  const why = typedWhy(message, 'message');
  if (why !== null) throw new Error(why);
  idOk(id);
  folderOk(folder);
  return { program: 'keel', args: ['mr', 'commit', '-m', message, '--as', id], folder };
}

/** The line as the confirm shows it: the program's path, then each argument, every word quoted for a POSIX shell. */
export function shown(line: Line, programPath: string): string {
  return [programPath, ...line.args].map(shQuote).join(' ');
}

/** Words in a run's output that say it needs what a run cannot give: a passphrase, a password, a PIN, a prompt. */
export const NEEDS_INPUT = /passphrase|password|\bPIN\b|terminal prompts disabled|could not read Username|Permission denied \(publickey|Host key verification failed|incorrect passphrase|agent refused/i;

/** Whether a failed run's output says it needed input. */
export const neededInput = (output: string): boolean => NEEDS_INPUT.test(output);

// ---- E-APPRUN.W3: a keel or run action's line, and a list entry's ----

/** The three checks a keel action names (scripts/router-app.sh's predefined). */
export const KEEL_VERBS = Object.freeze(['check', 'preflight', 'verify-dod'] as const);
export type KeelVerb = (typeof KEEL_VERBS)[number];

/** A list entry's argv word: a plain word, never a quote, a backslash, "$" or a control character (router-app.sh's run_word). */
const RUN_WORD = /^[A-Za-z0-9._/:@%,+=~^-]+$/;

/** An entry of main's committed .keel/runs.json (E-APPRUN.W2's run entry). */
export interface RunEntry {
  id: string;
  label: string;
  argv: string[];
  dir: string;
  worktrees: 'any' | 'app';
  why: string;
  limit?: number;
}

const RUN_ID = /^[a-z0-9][a-z0-9-]{0,31}$/;
const RUN_DIR = /^[A-Za-z0-9._/-]+$/;

/** Why `v` is not a list entry, in router-app.sh's words, or null. */
export function runEntryWhy(v: unknown): string | null {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return 'a list entry is one object';
  const e = v as Record<string, unknown>;
  const keys = Object.keys(e);
  if (!keys.every((k) => ['id', 'label', 'argv', 'dir', 'worktrees', 'why', 'limit'].includes(k))) return 'an entry holds id, label, argv, dir, worktrees, why and limit only';
  if (!keys.includes('id') || !keys.includes('label') || !keys.includes('argv') || !keys.includes('dir') || !keys.includes('worktrees') || !keys.includes('why')) return 'an entry needs id, label, argv, dir, worktrees and why';
  if (!(typeof e.id === 'string' && RUN_ID.test(e.id))) return 'the id is [a-z0-9][a-z0-9-]{0,31}';
  if (!(typeof e.label === 'string' && e.label.length >= 1 && e.label.length <= 40 && !CONTROL.test(e.label))) return 'the label is 1-40 visible characters';
  if (!(Array.isArray(e.argv) && e.argv.length >= 1 && e.argv.length <= 16 && e.argv.every((w) => typeof w === 'string' && RUN_WORD.test(w)))) return 'the argv is 1-16 plain words';
  if (!(typeof e.dir === 'string' && RUN_DIR.test(e.dir) && e.dir.length <= 200 && e.dir.split('/').every((p) => p !== '' && p !== '.' && p !== '..'))) return 'the dir is a relative folder inside the worktree';
  if (e.worktrees !== 'any' && e.worktrees !== 'app') return 'worktrees is any or app';
  if (!(typeof e.why === 'string' && e.why.length >= 1 && e.why.length <= 200 && !CONTROL.test(e.why))) return 'the why is 1-200 visible characters';
  if (e.limit !== undefined && !(typeof e.limit === 'number' && Number.isInteger(e.limit) && e.limit >= 1 && e.limit <= 240)) return 'the limit is whole minutes 1-240';
  return null;
}

/** The list main's committed .keel/runs.json holds, read as data; null when it is not a list of well-formed entries. */
export function readRunsList(stdout: string): RunEntry[] | null {
  let v: unknown;
  try {
    v = JSON.parse(stdout);
  } catch {
    return null;
  }
  if (!Array.isArray(v)) return null;
  for (const e of v) if (runEntryWhy(e) !== null) return null;
  return v as RunEntry[];
}

/** The entry `id` in the list, or null. */
export const findRun = (list: readonly RunEntry[], id: string): RunEntry | null => list.find((e) => e.id === id) ?? null;

/**
 * A run action's line: the entry's argv, its program the first word, in the branch's worktree joined with the
 * entry's dir. `folder` is the branch's folder git worktree list names. An `app` entry runs only in a worktree
 * that carries the app: `carriesApp` says whether `folder`/`dir` is there (checked at the press, where a
 * failed stat is the truth) — the wrong kind of worktree opens nothing.
 */
export function entryLine(entry: RunEntry, folder: string, carriesApp = true): Line {
  const why = runEntryWhy(entry);
  if (why !== null) throw new Error(why);
  folderOk(folder);
  if (entry.worktrees === 'app' && !carriesApp) throw new Error(`${entry.id} runs only in a worktree that carries the app, and ${folder} has no ${entry.dir}: nothing ran`);
  const [program, ...args] = entry.argv;
  if (program === undefined) throw new Error('the entry names no program');
  return { program, args, folder: path.join(folder, entry.dir) };
}

/**
 * The argv that runs `program` with its input closed (E-APPRUN.W3, rule 3): node-pty hands the child its tty
 * as stdin, so a fixed `sh` wrapper re-execs the program itself with stdin from /dev/null. The program and its
 * arguments stay one argv — the wrapper expands nothing (E-APPRUN.W3 review round 1, finding 5).
 */
export function closedProgramArgv(program: string, args: readonly string[]): { program: string; args: string[] } {
  return { program: '/bin/sh', args: ['-c', 'exec "$0" "$@" < /dev/null', program, ...args] };
}

/** The owner's login shell with a free line, its input closed: `exec 0</dev/null`, then the line (values.ts is pure; the shell runs as it always did). */
export function closedLineArgs(line: string): string[] {
  return ['-l', '-c', `exec 0</dev/null\n${line}`];
}

/** Where a keel check measures: an epic against main, a work unit (or a task of one) against its epic. */
function levelOf(branch: string): { level: 'wu' | 'epic'; target: string | null } | null {
  if (isEpicBranch(branch)) return { level: 'epic', target: null };
  if (isUnitBranch(branch)) return { level: 'wu', target: epicOfUnit(branch) };
  if (isTaskBranch(branch)) return { level: 'wu', target: epicOfUnit(unitOfTask(branch)) };
  return null;
}


/**
 * A keel action's line (E-APPRUN.W3; the contract's kinds table): `keel check` in the branch's worktree;
 * `keel preflight wu <tip> --target <epic>` or `keel preflight epic <tip>`; the same for verify-dod. Main has
 * no preflight or verify-dod: they measure a work unit or an epic against a target.
 */
export function keelLine(verb: KeelVerb, branch: string, tip: string, folder: string): Line {
  if (!KEEL_VERBS.includes(verb)) throw new Error('a keel check is check, preflight or verify-dod');
  if (!FULL_TIP.test(tip)) throw new Error('the tip must be a full commit id');
  folderOk(folder);
  if (verb === 'check') return { program: 'keel', args: ['check'], folder };
  const lv = levelOf(branch);
  if (lv === null) throw new Error(`${verb} measures a work unit or an epic branch, not ${branch}`);
  return { program: 'keel', args: [verb, lv.level, tip, ...(lv.target === null ? [] : ['--target', lv.target])], folder };
}

/** The minutes a line runs with: the action's, the entry's, or 30 (W2's open question 2). */
export function limitMinutes(limit: number | undefined, fallback = 30): number {
  if (limit === undefined) return fallback;
  if (!Number.isInteger(limit) || limit < 1 || limit > 240) throw new Error('the limit is whole minutes 1-240');
  return limit;
}
