// A run's values and its line (E-APPSIGN.W3; docs/local-app.html 'The hand-off', R1 - R5). Pure: each value
// the main part re-read from git is checked here, and the line is built here from checked values only, as an
// argv for a program run with no shell. The window never names a value: it names an item and a kind, and
// what the owner types (a commit message, a waiver's reason, the code keel showed him) passes typedWhy() or
// codeOk() first. The line shown in the confirm is the same argv, each word quoted for a POSIX shell.

import path from 'node:path';
import { shQuote } from '../../shared/items.ts';
import { isEpicBranch, isTaskBranch, isUnitBranch, keelBranch } from '../../shared/names.ts';

/** A full commit id: 40 lowercase hex (sha-1), or 64 for a sha-256 repository. */
export const FULL_TIP = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

export { typedWhy, TYPED_CAP } from '../../shared/typed.ts';
import { typedWhy } from '../../shared/typed.ts';

/** keel's waiver code: the first 12 hex digits of a sha-256 (mr.rs waiver_code). */
export const CODE = /^[0-9a-f]{12}$/;

const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

export const codeOk = (s: unknown): s is string => typeof s === 'string' && CODE.test(s);

/** One entry of a committed roster (.keel/mr-allowed), as keel reads it (mr.rs parse_roster): tier, identity, and whether it holds a key. */
export interface RosterEntry {
  tier: string;
  identity: string;
  key: boolean;
}

const IDENTITY = /^[A-Za-z0-9._@+-]{1,128}$/;

/** A roster's lines (`<tier>: <identity>` or `key: <identity> <keytype> <base64> [comment]`); a line the app cannot read is left out. */
export function parseRoster(text: string): RosterEntry[] {
  const out: RosterEntry[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    const colon = line.indexOf(':');
    if (colon < 0) continue;
    const tier = line.slice(0, colon).trim();
    const fields = line.slice(colon + 1).trim().split(/\s+/);
    const identity = fields[0] ?? '';
    if (!IDENTITY.test(identity) || identity.startsWith('-')) continue;
    if (tier === 'key') {
      const t = fields[1] ?? '';
      if (fields.length >= 3 && ['ssh-', 'ecdsa-', 'sk-'].some((p) => t.startsWith(p))) out.push({ tier, identity, key: true });
    } else if ((tier === 'email' || tier === 'username') && fields.length === 1) {
      out.push({ tier, identity, key: false });
    }
  }
  return out;
}

/** The identities a roster lists, each once, sorted. */
export function identities(entries: readonly RosterEntry[]): string[] {
  return [...new Set(entries.map((e) => e.identity))].sort();
}

/** Whether `id` signs with a key (keel's rule: a key line wins, so a key holder never signs unsigned). */
export const signsWithKey = (entries: readonly RosterEntry[], id: string): boolean => entries.some((e) => e.identity === id && e.key);

/** The two programs a run may be. */
export type Program = 'keel' | 'git';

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
  if (report === '' || path.isAbsolute(report) || report.startsWith('-') || CONTROL.test(report) || report.split('/').some((p) => p === '..' || p === '') || !report.endsWith('.html')) {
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
