// The fixed commands: the only git the main part runs. Each is a named shape with typed slots; the
// line always starts with the locked flags (no fsmonitor, no optional locks, no lazy fetch: in a
// partial clone a read never fetches a missing object into the project's .git). A git older than
// 2.45 has no --no-lazy-fetch and refuses the line (exit 129): such a git runs the line without it
// (LOCKED_BEFORE_2_45), and only on a project with no promisor setting, so it has nothing to fetch
// (ProjectRunner decides, for checkProject, the reader and Open alike); a git older than 2.15 (no --no-optional-locks) is refused. A diff, show or
// log -p shape gets --no-ext-diff --no-textconv. git runs with no shell, stdin closed, and an
// environment built from nothing but the login PATH, LC_ALL=C (its messages in English, whatever the
// Mac's language: the app reads one of them) and five account variables, so no inherited GIT_* reaches it.
// capture() is the one way the main part spawns anything (login-path.ts uses it too). Besides git, one keel
// line: keel doc-roles over data files on disk, so Open reads a doc's roles exactly as keel does (W12 review
// round 1, owner ruling 2026-11-23); it runs with the same environment and timeout as git.

import { spawn, type ChildProcess } from 'node:child_process';
import { Socket } from 'node:net';
import path from 'node:path';
import { NOTE_KINDS } from '../shared/contract.ts';
import { isEpicBranch, keelBranch } from '../shared/names.ts';

export const LOCKED: readonly string[] = Object.freeze(['-c', 'core.fsmonitor=false', '--no-optional-locks', '--no-lazy-fetch']);

/** The locked flags a git older than 2.45 takes: no --no-lazy-fetch, which it does not know. */
export const LOCKED_BEFORE_2_45: readonly string[] = Object.freeze(['-c', 'core.fsmonitor=false', '--no-optional-locks']);

/** The first git with --no-lazy-fetch (2.45.0); an older one may read only a project that is not a partial clone. */
export const MIN_GIT = '2.45';

/** The oldest git the app runs: --no-optional-locks came in 2.15; every other option and output it reads is older. */
export const OLDEST_GIT = '2.15';

/** The settings that make a repository a partial clone (git config names, lower-cased as --get-regexp matches them). */
export const PROMISOR_KEYS = '^(extensions\\.partialclone|remote\\..*\\.(promisor|partialclonefilter))$';

export const NO_EXTERNAL: readonly string[] = Object.freeze(['--no-ext-diff', '--no-textconv']);

/** The variables a child takes from the app's environment, besides PATH (which is the login PATH). */
export const ENV_KEYS: readonly string[] = Object.freeze(['HOME', 'USER', 'LOGNAME', 'LANG', 'TMPDIR']);

/** A git read's timeout. */
export const READ_TIMEOUT_MS = 10_000;

/** The most output kept from each stream; the rest is dropped. */
export const OUTPUT_CAP = 1024 * 1024;

/** The most a stream is read, and dropped, after the answer at full speed; then it is paused (its writer waits, unharmed). */
export const LATE_OUTPUT_CAP = 1024 * 1024;

/** Past LATE_OUTPUT_CAP, a paused stream is read one chunk per this many ms, so a left job's pipe is read to its end at a bounded cost (A11). */
export const LATE_DRAIN_MS = 1_000;

type SlotName = 'project' | 'kind' | 'ref' | 'object' | 'base';
/** A word of a command: fixed text, or a slot's value (after a fixed prefix, as one argument). */
type Token = string | { readonly slot: SlotName; readonly prefix?: string; readonly suffix?: string };
const PROJECT: Token = Object.freeze({ slot: 'project' as const });

/** The note kinds a notes read takes: the contract's, one list. */
const KINDS: readonly string[] = NOTE_KINDS;


/** A full object id, sha-1 or sha-256: the one form a note read takes for its object. */
const OBJECT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/** Whether `v` is a ref the merged read may name. */
export function refOk(v: unknown): v is string {
  return typeof v === 'string' && v.startsWith('refs/heads/') && keelBranch(v.slice('refs/heads/'.length));
}

/** The W7 commands, W5's reads and W6's, each a git line with its slots. */
export const COMMANDS: Readonly<Record<string, readonly Token[]>> = Object.freeze(
  Object.assign(Object.create(null) as Record<string, readonly Token[]>, {
    toplevel: Object.freeze(['-C', PROJECT, 'rev-parse', '--show-toplevel']),
    // No --path-format (git 2.31): checkProject resolves a relative answer against the project, as git means it.
    'common-dir': Object.freeze(['-C', PROJECT, 'rev-parse', '--git-common-dir']),
    // ls-tree, not cat-file -e: the mode shows a regular file, not a folder, a link or a submodule.
    'has-config': Object.freeze(['-C', PROJECT, 'ls-tree', '--full-tree', 'HEAD', '--', '.keel/config.toml']),
    // Run only by a git older than 2.45, to learn whether the project is a partial clone; reads no object.
    'promisor-config': Object.freeze(['-C', PROJECT, 'config', '--get-regexp', PROMISOR_KEYS]),
    // W5: every local branch with its tip and where it stands against its upstream (no fetch), and the notes refs that exist.
    refs: Object.freeze(['-C', PROJECT, 'for-each-ref', '--format=%(refname)%00%(objectname)%00%(upstream:short)%00%(upstream:track,nobracket)', 'refs/heads/', 'refs/notes/']),
    // W5: whether one tip carries a note of one kind (exit 0 and the note's id; exit 1: none); run only for a
    // notes ref the refs read listed, and only for an open branch's tip, so the cost never grows with history.
    'note-of': Object.freeze(['-C', PROJECT, 'notes', Object.freeze({ slot: 'kind' as const, prefix: '--ref=refs/notes/' }), 'list', Object.freeze({ slot: 'object' as const })]),
    // W5: the local branches whose tips a branch holds; the ref joined to its option, so it is never read as one.
    merged: Object.freeze(['-C', PROJECT, 'for-each-ref', Object.freeze({ slot: 'ref' as const, prefix: '--merged=' }), '--format=%(refname)', 'refs/heads/']),
    worktrees: Object.freeze(['-C', PROJECT, 'worktree', 'list', '--porcelain']),
    // W5: the name main gives a tip: main or main~k when it sits on main's own (first-parent) line, a
    // name with ^ when main reached it through a merge. Run only for an epic main holds that still has a
    // work unit outside main, once per tip (the answer never changes: main is merge-only).
    'main-name': Object.freeze(['-C', PROJECT, 'name-rev', '--name-only', '--no-undefined', '--refs=refs/heads/main', Object.freeze({ slot: 'object' as const })]),
    // W6: one blob's bytes by its full id: a review note (its id from note-of), a committed doc (its id from the tree).
    blob: Object.freeze(['-C', PROJECT, 'cat-file', 'blob', Object.freeze({ slot: 'object' as const })]),
    // W6: one commit's committer time, ISO 8601: since when an item waits.
    'commit-time': Object.freeze(['-C', PROJECT, 'log', '-1', '--no-walk', '--format=%cI', Object.freeze({ slot: 'object' as const })]),
    // W6: main's upstream remote, as git has it (a remote with a slash whole; '.' for a local upstream); exit 1 when unset.
    'main-remote': Object.freeze(['-C', PROJECT, 'config', '--get', 'branch.main.remote']),
    // W6, Open: a commit's docs/ tree, each entry with its mode, type, id and size (open/docs.ts).
    'ls-docs': Object.freeze(['-C', PROJECT, 'ls-tree', '-r', '-z', '-l', '--full-tree', Object.freeze({ slot: 'object' as const }), '--', 'docs/']),
    // E-APPSIGN.W2, screen 3: where a work unit leaves its epic (the base of its range), by two full ids.
    'merge-base': Object.freeze(['-C', PROJECT, 'merge-base', Object.freeze({ slot: 'base' as const }), Object.freeze({ slot: 'object' as const })]),
    // W2: the unit's commits, base..tip, newest first: full id, committer time, subject, NUL-separated.
    'unit-log': Object.freeze(['-C', PROJECT, 'log', '-z', '--format=%H%x00%cI%x00%s', Object.freeze({ slot: 'object' as const }), Object.freeze({ slot: 'base' as const, prefix: '^' }), '--']),
    // W2: the unit's changed paths with their status, renames found (-M), NUL-separated.
    'unit-files': Object.freeze(['-C', PROJECT, 'diff', '--no-color', '-M', '--name-status', '-z', Object.freeze({ slot: 'base' as const }), Object.freeze({ slot: 'object' as const }), '--']),
    // W2, Code changes: the whole patch, base tip, renames found; lock() adds --no-ext-diff --no-textconv.
    'unit-diff': Object.freeze(['-C', PROJECT, 'diff', '--no-color', '-M', Object.freeze({ slot: 'base' as const }), Object.freeze({ slot: 'object' as const }), '--']),
    // E-APPSIGN.W3, a run's checks: a folder's tracked changes, staged or not (nothing uncommitted: an empty answer).
    status: Object.freeze(['-C', PROJECT, 'status', '--porcelain=v1', '-z', '--untracked-files=no', '--ignore-submodules=none']),
    // W3: git's own check of a branch's name (exit 0: a name git takes).
    'check-ref': Object.freeze(['-C', PROJECT, 'check-ref-format', Object.freeze({ slot: 'ref' as const })]),
    // W3 review round 1: a folder's staged content, each path with its blob ids (full, not abbreviated): what Commit… binds.
    'staged-raw': Object.freeze(['-C', PROJECT, 'diff', '--cached', '--raw', '-z', '--no-abbrev', '--no-renames']),
    // W3: whether a folder is mid-merge (exit 0 and MERGE_HEAD's id), after a merge is stopped.
    'merge-head': Object.freeze(['-C', PROJECT, 'rev-parse', '-q', '--verify', 'MERGE_HEAD']),
    // E-APPRUN.W3: the folder's HEAD, a full id (a keel or run action refuses a moved tip).
    head: Object.freeze(['-C', PROJECT, 'rev-parse', 'HEAD']),
    // E-APPBUNDLE.W5: where git's hooks are taken from (exit 1: unset); Keel's own are <git dir>/keel-hooks.
    'hooks-path': Object.freeze(['-C', PROJECT, 'config', '--get', 'core.hooksPath']),
    // E-APPRUN.W3: main's committed run list, as data (a run action names one of its ids).
    'show-runs': Object.freeze(['-C', PROJECT, 'show', 'main:.keel/runs.json']),
  }),
);

export type CommandName = 'hooks-path' | 'staged-raw' | 'status' | 'check-ref' | 'merge-head' | 'head' | 'show-runs' | 'toplevel' | 'common-dir' | 'has-config' | 'promisor-config' | 'refs' | 'note-of' | 'merged' | 'worktrees' | 'main-name' | 'blob' | 'commit-time' | 'ls-docs' | 'main-remote' | 'merge-base' | 'unit-log' | 'unit-files' | 'unit-diff';

const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

function projectOk(v: unknown): v is string {
  return typeof v === 'string' && path.isAbsolute(v) && !CONTROL.test(v);
}

/**
 * The locked flags (LOCKED_BEFORE_2_45 for a git older than 2.45), then `shape`, with --no-ext-diff
 * --no-textconv right after a diff, show or log -p subcommand.
 */
export function lock(shape: readonly string[], before245 = false): string[] {
  const locked = before245 ? LOCKED_BEFORE_2_45 : LOCKED;
  let i = 0;
  while (i < shape.length && shape[i] === '-C') i += 2;
  const sub = shape[i];
  const rest = shape.slice(i + 1);
  const patch = sub === 'diff' || sub === 'show' || (sub === 'log' && rest.some((a) => a === '-p' || a === '--patch' || a === '-u'));
  if (!patch) return [...locked, ...shape];
  return [...locked, ...shape.slice(0, i + 1), ...NO_EXTERNAL, ...rest];
}

/** The full git argv for a named command and its slots; throws on an unknown name or a bad slot. */
export function argv(name: string, slots: Record<string, string>, before245 = false): string[] {
  if (!Object.hasOwn(COMMANDS, name)) throw new Error(`unknown fixed command: ${JSON.stringify(name)}`);
  const shape = COMMANDS[name] as readonly Token[];
  const wanted = [...new Set(shape.flatMap((t) => (typeof t === 'string' ? [] : [t.slot])))].sort();
  const given = Object.keys(slots).sort();
  if (wanted.length !== given.length || wanted.some((k, i) => k !== given[i])) throw new Error(`${name} takes the slots ${wanted.join(', ')}`);
  if (!projectOk(slots.project)) throw new Error(`${name}: the project must be an absolute path with no control character`);
  if ('kind' in slots && !KINDS.includes(slots.kind as string)) throw new Error(`${name}: the note kind must be one of ${KINDS.join(', ')}`);
  if ('ref' in slots && !refOk(slots.ref)) throw new Error(`${name}: the ref must be main, an epic or a work unit branch, as refs/heads/...`);
  if ('object' in slots && !OBJECT.test(slots.object as string)) throw new Error(`${name}: the object must be a full object id`);
  if ('base' in slots && !OBJECT.test(slots.base as string)) throw new Error(`${name}: the base must be a full object id`);
  return lock(
    shape.map((t) => (typeof t === 'string' ? t : `${t.prefix ?? ''}${slots[t.slot] as string}${t.suffix ?? ''}`)),
    before245,
  );
}

/** A child's environment: PATH from `pathEntries`, and only ENV_KEYS (set and not empty) from `source`. */
export function childEnv(pathEntries: readonly string[], source: Record<string, string | undefined> = process.env): Record<string, string> {
  const env: Record<string, string> = { PATH: pathEntries.join(':'), LC_ALL: 'C' };
  for (const k of ENV_KEYS) {
    const v = source[k];
    if (typeof v === 'string' && v !== '') env[k] = v;
  }
  return env;
}

export interface Captured {
  /** The exit code; null when it was killed or never started. */
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  /** Why it never started (ENOENT, EACCES, ...), else null. */
  startError: string | null;
  /** A stream passed OUTPUT_CAP and was cut: the answer is not whole, and a reader must not take it as whole. */
  cut: boolean;
}

/** How long the pipes may stay open once the program itself has exited, for its last output to arrive. */
export const EXIT_GRACE_MS = 200;

/** The longest the answer waits, after the timeout's group kill, for every process in the group to be gone. */
export const GROUP_GONE_MS = 2_000;

/** Whether no process is left in the process group `pgid`. EPERM is not gone: macOS answers it while a killed member is still exiting. */
function groupGone(pgid: number): boolean {
  try {
    process.kill(-pgid, 0);
    return false;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code !== 'EPERM';
  }
}

/**
 * Run `file` with `args` and exactly `env`: never a shell, stdin closed, cwd / (or `cwd`: keel's gate read only, run in the project), each stream capped.
 * The answer comes from the program's own exit, never from the pipes alone: a background job or a
 * process that left the group may hold them open for ever. Once the program has exited by itself,
 * the pipes get EXIT_GRACE_MS for its last output, then it is answered with its code; nothing is
 * killed after that exit (what it left running is the owner's), and the pipes stay open: what a
 * left job writes later is read and dropped up to LATE_OUTPUT_CAP per stream, then the stream is
 * paused, so the job waits on a full pipe instead of dying of SIGPIPE; then one chunk is read per
 * LATE_DRAIN_MS, so the pipe is read to its end and a job that writes without stopping costs the app little. If the program has not exited at the timeout, its whole process group - a shell's
 * children too - is killed, and the answer waits (at most GROUP_GONE_MS) until the group is gone.
 * A program that cannot start (ENOENT, EACCES, EMFILE, ...) is answered with the reason. Never
 * throws or rejects for the program's own failure.
 */
export function capture(file: string, args: readonly string[], env: Record<string, string>, timeoutMs: number, cwd = '/'): Promise<Captured> {
  return new Promise((resolve) => {
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    const size = { out: 0, err: 0 };
    let timedOut = false;
    let exited = false;
    let settled = false;
    let timer: NodeJS.Timeout | undefined;
    let grace: NodeJS.Timeout | undefined;
    let child: ChildProcess | undefined;
    const done = (code: number | null, startError: string | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(grace);
      // The pipes stay open, read and dropped up to LATE_OUTPUT_CAP, then paused; they no longer keep the app's loop alive.
      for (const stream of [child?.stdout, child?.stderr]) {
        if (stream instanceof Socket) stream.unref();
      }
      child?.unref();
      const answer = { code, startError, timedOut, cut: size.out > OUTPUT_CAP || size.err > OUTPUT_CAP, stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8') };
      // The output is copied into the answer, so its chunks are dropped here. While a left job keeps the
      // pipes open, the still-attached data listeners keep this closure, and so the answer, reachable:
      // at most twice OUTPUT_CAP per such capture, freed when the pipes close (a paused one: at quit).
      out.length = 0;
      err.length = 0;
      resolve(answer);
    };
    const late = { out: 0, err: 0 };
    /**
     * After the answer: count and drop; past the cap, pause (the writer waits on a full pipe), then read one
     * more chunk every LATE_DRAIN_MS, so the pipe is still read to its end and closes when the job ends (A11).
     */
    const lateData = (key: 'out' | 'err', stream: NodeJS.ReadableStream, b: Buffer) => {
      late[key] += b.length;
      if (late[key] <= LATE_OUTPUT_CAP) return;
      stream.pause();
      setTimeout(() => stream.resume(), LATE_DRAIN_MS).unref();
    };
    try {
      child = spawn(file, args, { shell: false, stdio: ['ignore', 'pipe', 'pipe'], env, cwd, detached: true });
    } catch (e) {
      done(null, (e as NodeJS.ErrnoException).code ?? String(e));
      return;
    }
    const started = child;
    // First, before anything that can throw: when spawn fails (EMFILE, ENFILE) the child has no pipes and only this event says why.
    started.on('error', (e: NodeJS.ErrnoException) => done(null, e.code ?? e.message));
    if (!started.stdout || !started.stderr) return;
    const { stdout, stderr } = started;
    stdout.on('data', (b: Buffer) => {
      if (settled) return lateData('out', stdout, b);
      if (size.out < OUTPUT_CAP) out.push(b.subarray(0, OUTPUT_CAP - size.out));
      size.out += b.length;
    });
    stderr.on('data', (b: Buffer) => {
      if (settled) return lateData('err', stderr, b);
      if (size.err < OUTPUT_CAP) err.push(b.subarray(0, OUTPUT_CAP - size.err));
      size.err += b.length;
    });
    timer = setTimeout(() => {
      // One more turn first: an exit that arrived while the loop was blocked is read before anything is killed.
      setImmediate(() => {
        if (exited || settled) return;
        timedOut = true;
        try {
          if (started.pid !== undefined) process.kill(-started.pid, 'SIGKILL');
        } catch {
          started.kill('SIGKILL');
        }
      });
    }, timeoutMs);
    started.on('exit', (code) => {
      exited = true;
      if (timedOut) {
        // Killed with its group: answer once no process is left in it (a killed member may still be exiting).
        const pgid = started.pid;
        const until = Date.now() + GROUP_GONE_MS;
        const check = () => {
          if (pgid === undefined || groupGone(pgid) || Date.now() >= until) done(null, null);
          else setTimeout(check, 10);
        };
        check();
        return;
      }
      // Exited by itself: no group kill from here on; the pipes get a short grace, then its own code answers.
      clearTimeout(timer);
      grace = setTimeout(() => setImmediate(() => done(code, null)), EXIT_GRACE_MS);
    });
    // After a timeout only the exit's wait above answers: the pipes close as the group dies, before every member is gone.
    started.on('close', (code) => {
      if (!timedOut) done(code, null);
    });
  });
}

export interface RunOptions {
  /** The PATH entries git runs with (the login PATH). */
  path: readonly string[];
  timeoutMs?: number;
  /** Where the account variables come from; the app's own environment by default. */
  source?: Record<string, string | undefined>;
  /** A git older than 2.45: run with LOCKED_BEFORE_2_45. Only ProjectRunner sets it, after its promisor read. */
  before245?: boolean;
}

/** The locked flags an older git may not know, newest first. */
const NEWER_FLAGS = ['--no-lazy-fetch', '--no-optional-locks'] as const;

/**
 * The locked flag git refused, if it did: exit 129 (usage) with the flag named in stderr. Only the
 * flag is matched, in any case and in any language around it: a git before 2.45 translates its
 * "unknown option" line (LC_ALL=C makes it English, but a git built without that locale, or one
 * that ignores it, may not), and git 2.15-2.16 capitalised it.
 */
export function refusedFlag(r: Captured): (typeof NEWER_FLAGS)[number] | null {
  if (r.code !== 129) return null;
  return NEWER_FLAGS.find((flag) => new RegExp(`${flag}(?![\\w-])`, 'i').test(r.stderr)) ?? null;
}

/** Why a git run gave no answer at all, in words: it could not start, or it timed out. */
function noAnswer(r: Captured, what: string): string {
  return r.startError !== null ? `git could not start (${r.startError})` : r.timedOut ? `git did not answer (${what})` : `git could not read ${what} (exit ${r.code ?? 'killed'})`;
}

/**
 * One project's reads with any git the app runs (epic review round 1, open.ts:131): a line a git older
 * than 2.45 refuses for --no-lazy-fetch is run again without it, but only after the project's config
 * shows no promisor setting; a git older than 2.15, or a partial clone with an old git, gives why instead.
 * Found once per git, then remembered. checkProject, the git reader and Open all read through it, so none
 * can run a line an old git refuses and each refuses with the same words (W12 review round 1, commands.ts:327).
 */
export class ProjectRunner {
  /** Per git path: whether it is older than 2.45 (true), or why it may not read this project. */
  private readonly old = new Map<string, true | string>();
  private readonly project: string;
  private readonly opts: Omit<RunOptions, 'before245'>;

  constructor(project: string, opts: Omit<RunOptions, 'before245'>) {
    this.project = project;
    this.opts = opts;
  }

  /** Run a named read on the project (its slot filled here); a string is why this git may not read it. */
  async run(git: string, name: CommandName, slots: Record<string, string>): Promise<Captured | string> {
    const known = this.old.get(git);
    if (typeof known === 'string') return known;
    const r = await run(git, name, { project: this.project, ...slots }, { ...this.opts, before245: known === true });
    const refused = refusedFlag(r);
    if (refused === null || known === true) return r;
    if (refused === '--no-optional-locks') {
      this.old.set(git, `this git is older than ${OLDEST_GIT}: choose a newer git in the settings`);
    } else {
      const promisor = await run(git, 'promisor-config', { project: this.project }, { ...this.opts, before245: true });
      if (promisor.code === 1) this.old.set(git, true);
      else if (promisor.code === 0) this.old.set(git, `a partial clone needs git ${MIN_GIT} or later: choose a newer git in the settings`);
      else return promisor.startError !== null || promisor.timedOut ? noAnswer(promisor, 'its git settings') : "git could not read the project's git settings";
    }
    return this.run(git, name, slots);
  }
}

/** The most data files one keel doc-roles line names; more are asked in several lines. */
export const DOC_ROLES_BATCH = 100;

/** Whether keel doc-roles may be asked about `file`: an absolute path to a .yaml file with no control character. */
export function docRolesFile(file: string): boolean {
  return projectOk(file) && file.endsWith('.yaml');
}

/** keel doc-roles' argv for `files`, each one docRolesFile takes; 1 to DOC_ROLES_BATCH of them. Callers ask only such files (roles.ts). */
export function docRolesArgv(files: readonly string[]): string[] {
  if (files.length === 0 || files.length > DOC_ROLES_BATCH) throw new Error(`doc-roles takes 1 to ${DOC_ROLES_BATCH} files`);
  for (const f of files) if (!docRolesFile(f)) throw new Error('doc-roles: each file must be an absolute .yaml path with no control character');
  return ['doc-roles', ...files];
}

/** Run keel doc-roles with `keel` (an absolute path) on `files`, as git runs: no shell, from /, the locked environment, the read timeout. */
export async function runDocRoles(keel: string, files: readonly string[], opts: Omit<RunOptions, 'before245'>): Promise<Captured> {
  if (typeof keel !== 'string' || !path.isAbsolute(keel)) throw new Error('keel must be an absolute path');
  return capture(keel, docRolesArgv(files), childEnv(opts.path, opts.source), opts.timeoutMs ?? READ_TIMEOUT_MS);
}

/** Run a named fixed command with `git` (an absolute path). Never throws for git's own failure. */
export async function run(git: string, name: CommandName, slots: Record<string, string>, opts: RunOptions): Promise<Captured> {
  if (typeof git !== 'string' || !path.isAbsolute(git)) throw new Error('git must be an absolute path');
  return capture(git, argv(name, slots, opts.before245 === true), childEnv(opts.path, opts.source), opts.timeoutMs ?? READ_TIMEOUT_MS);
}

/** K1's timeout: the gate reads notes and git only, never runs a test, but on a large range it reads more than one git line. */
export const CHECKS_TIMEOUT_MS = 30_000;

/** K1's argv (E-APPSIGN.W1): the gate on a work unit's full tip against its epic, printed as dod-checks/v1 JSON, no receipt written. */
export function checksArgv(tip: string, target: string): string[] {
  if (!OBJECT.test(tip)) throw new Error('verify-dod: the tip must be a full object id');
  if (!isEpicBranch(target)) throw new Error('verify-dod: the target must be an epic branch');
  return ['verify-dod', 'wu', tip, '--target', target, '--no-receipt', '--json'];
}

/** Run K1 with `keel` (absolute) in `project` (its main checkout, absolute): keel finds the repository from its folder. No shell, the locked environment. */
export async function runChecks(keel: string, project: string, tip: string, target: string, opts: Omit<RunOptions, 'before245'>): Promise<Captured> {
  if (typeof keel !== 'string' || !path.isAbsolute(keel)) throw new Error('keel must be an absolute path');
  if (!projectOk(project)) throw new Error('the project must be an absolute path with no control character');
  return capture(keel, checksArgv(tip, target), childEnv(opts.path, opts.source), opts.timeoutMs ?? CHECKS_TIMEOUT_MS, project);
}

/** K5's argv (E-APPSIGN.W1): the staged files and the rule-bearing ones among them, as rule-files/v1 JSON; a read. */
export const STAGED_ARGV: readonly string[] = Object.freeze(['mr', 'staged']);

/**
 * The roster read's argv (E-APPSIGN epic review round 2): who may sign, with which tier, as keel mr confirm judges a
 * sign-off of `tip` into `target`, or as keel mr commit judges the folder's commit; roster/v1 JSON, a read.
 */
export function rosterArgv(how: { confirm: { tip: string; target: string } } | 'commit'): string[] {
  if (how === 'commit') return ['mr', 'roster', 'commit'];
  const { tip, target } = how.confirm;
  if (!OBJECT.test(tip)) throw new Error('mr roster: the tip must be a full object id');
  if (!(target === 'main' || isEpicBranch(target))) throw new Error('mr roster: the target must be main or an epic branch');
  return ['mr', 'roster', 'confirm', tip, '--target', target];
}

/** Run the roster read with `keel` (absolute) in `folder` (absolute), where the signing command will run, so keel loads the config it will. */
export async function runRoster(keel: string, folder: string, how: Parameters<typeof rosterArgv>[0], opts: Omit<RunOptions, 'before245'>): Promise<Captured> {
  if (typeof keel !== 'string' || !path.isAbsolute(keel)) throw new Error('keel must be an absolute path');
  if (!projectOk(folder)) throw new Error('the folder must be an absolute path with no control character');
  return capture(keel, rosterArgv(how), childEnv(opts.path, opts.source), opts.timeoutMs ?? READ_TIMEOUT_MS, folder);
}

/** Run K5 with `keel` (absolute) in `folder` (absolute): keel reads that folder's index. No shell, the locked environment, the read timeout. */
export async function runStaged(keel: string, folder: string, opts: Omit<RunOptions, 'before245'>): Promise<Captured> {
  if (typeof keel !== 'string' || !path.isAbsolute(keel)) throw new Error('keel must be an absolute path');
  if (!projectOk(folder)) throw new Error('the folder must be an absolute path with no control character');
  return capture(keel, STAGED_ARGV, childEnv(opts.path, opts.source), opts.timeoutMs ?? READ_TIMEOUT_MS, folder);
}

/** E-APPBUNDLE.W5: how long keel init or keel hooks install may take (init runs the hook install and reads the checkout). */
export const SETUP_TIMEOUT_MS = 60_000;

/** The two lines the app runs in a project after the owner confirms them, the only writes it ever makes there (DEC-103). */
export const SETUP_LINES: Readonly<Record<'init' | 'hooks', readonly string[]>> = Object.freeze({
  init: Object.freeze(['init']),
  hooks: Object.freeze(['hooks', 'install']),
});

/** Run keel init or keel hooks install with `keel` (absolute) in `folder` (absolute, a project's main checkout): no shell, the locked environment, no --force and no -f. */
export async function runSetup(keel: string, which: 'init' | 'hooks', folder: string, opts: Omit<RunOptions, 'before245'>): Promise<Captured> {
  if (typeof keel !== 'string' || !path.isAbsolute(keel)) throw new Error('keel must be an absolute path');
  if (!projectOk(folder)) throw new Error('the folder must be an absolute path with no control character');
  return capture(keel, SETUP_LINES[which], childEnv(opts.path, opts.source), opts.timeoutMs ?? SETUP_TIMEOUT_MS, folder);
}
