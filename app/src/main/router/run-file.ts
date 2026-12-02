// The run file (E-APPLIVE.W2): how a reopened app, or a second process, finds the router's host.
// run.json names the host (pid and its start time as ps prints it), claude under it, the session once
// claude names it, and where the host listens. It is stale when the host's pid is dead or now belongs
// to a process of another start time (a reused pid): a stale file reads as not running. The start lock
// (O_EXCL, its holder's pid inside) keeps two starts apart; it is stale when its pid is dead.

import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';

const runAsync = promisify(execFile);
import { linkSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';

/** Where the host listens: a unix socket (the app, the probe) or loopback TCP (keel check's tests). */
export type Endpoint = { socket: string } | { port: number };

export interface RunFile {
  /** The host's pid and its start time (ps -o lstart). */
  pid: number;
  started: string;
  /** claude's pid and start time, under the host. */
  claudePid: number;
  claudeStarted: string;
  /** The session id from claude's first stream-json line; null until claude names it. */
  session: string | null;
  checkout: string;
  claudePath: string;
  endpoint: Endpoint;
  /** When the host wrote its first run file (ISO). */
  at: string;
}

/**
 * A process's start time as ps prints it (LC_ALL=C), or null when no such process lives. The app's main process
 * reads it asynchronously (psStartAsync: the epic review, I3); the host and the tests may answer at once.
 */
export type StartOf = (pid: number) => string | null | Promise<string | null>;
/** A reader that answers at once: the host's own (it writes its run file), and the tests'. */
export type SyncStartOf = (pid: number) => string | null;

/**
 * ps's lstart as one string: its blanks taken to one (ps pads a day of 1-9, "Mon Nov  2"). The one form
 * every start time takes, from psStart and from the outside finder's listing (W2 review round 1, outside.ts:52).
 */
export function lstart(text: string): string {
  return text.trim().replace(/\s+/g, ' ');
}

/** ps -o lstart= -p <pid>'s output, or '' when it lists none. */
export type PsLstart = (pid: number) => string;

const psLstart: PsLstart = (pid) => execFileSync('/bin/ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', env: { LC_ALL: 'C', PATH: '/usr/bin:/bin' }, timeout: 5000 });

/** A start-time reader over `run` (ps by default): lstart's form, or null when no such process lives. */
export function psStartWith(run: PsLstart): SyncStartOf {
  return (pid) => {
    if (!Number.isInteger(pid) || pid <= 0) return null;
    try {
      const s = lstart(run(pid));
      return s === '' ? null : s;
    } catch {
      return null;
    }
  };
}

/** The host's reader: ps run synchronously, in the detached host only (never the app's main process). */
export const psStart: SyncStartOf = psStartWith(psLstart);

/** ps -o lstart= -p <pid>, run without blocking. */
export type PsLstartAsync = (pid: number) => Promise<string>;
const psLstartAsync: PsLstartAsync = async (pid) => (await runAsync('/bin/ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', env: { LC_ALL: 'C', PATH: '/usr/bin:/bin' }, timeout: 5000 })).stdout;

/** A start-time reader over `run` that never blocks: lstart's form, or null when no such process lives (or ps fails). */
export function psStartAsyncWith(run: PsLstartAsync): StartOf {
  return async (pid) => {
    if (!Number.isInteger(pid) || pid <= 0) return null;
    try {
      const s = lstart(await run(pid));
      return s === '' ? null : s;
    } catch {
      return null;
    }
  };
}

/** The app's reader (the epic review, I3): status, answers and stops never block its main process on ps. */
export const psStartAsync: StartOf = psStartAsyncWith(psLstartAsync);

/** Whether `pid` is alive with start time `started`: signal 0 first, so a dead pid costs no ps (review round 1, app.ts:65). */
export async function alive(startOf: StartOf, pid: number, started: string): Promise<boolean> {
  return pidAlive(pid) && (await startOf(pid)) === started;
}

function isRunFile(v: unknown): v is RunFile {
  if (typeof v !== 'object' || v === null) return false;
  const r = v as Record<string, unknown>;
  const ep = r.endpoint as Record<string, unknown> | undefined;
  const epOk = typeof ep === 'object' && ep !== null && (typeof ep.socket === 'string' || (Number.isInteger(ep.port) && (ep.port as number) > 0));
  return Number.isInteger(r.pid) && typeof r.started === 'string' && Number.isInteger(r.claudePid) && typeof r.claudeStarted === 'string'
    && (r.session === null || typeof r.session === 'string') && typeof r.checkout === 'string' && typeof r.claudePath === 'string'
    && typeof r.at === 'string' && epOk;
}

/** The run file as written, or null when absent or unreadable. */
export function readRunFile(file: string): RunFile | null {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return null;
  }
  try {
    const v: unknown = JSON.parse(text);
    return isRunFile(v) ? v : null;
  } catch {
    return null;
  }
}

/** The run file when its host lives (same pid, same start time); null when absent or stale. */
export async function liveRun(file: string, startOf: StartOf): Promise<RunFile | null> {
  const run = readRunFile(file);
  return run !== null && (await alive(startOf, run.pid, run.started)) ? run : null;
}

/** Write the run file whole (a temp file renamed over it), mode 0600. */
export function writeRunFile(file: string, run: RunFile): void {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(run)}\n`, { mode: 0o600 });
  renameSync(tmp, file);
}

/** Whether any process has `pid` (signal 0). */
export function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** How long a lock that names no pid is taken as a start in flight before it is stale. */
export const EMPTY_LOCK_MS = 10_000;

/** Test seams for takeLock: the taker's pid, and hooks at the two steps a second taker can slip between (A16). */
export interface LockSeams {
  pid?: number;
  /** After the holder was read dead, before it is moved aside. */
  beforeMove?: () => void;
  /** After a lock was moved aside, before it is checked. */
  afterMove?: () => void;
}

/** One read of the lock: its holder's pid (null: none named), its inode and age; null when it is gone. */
function readLock(file: string): { holder: number | null; ino: number; mtime: number } | null {
  try {
    const st = statSync(file);
    const text = readFileSync(file, 'utf8').trim();
    return { holder: /^[1-9][0-9]*$/.test(text) ? Number(text) : null, ino: st.ino, mtime: st.mtimeMs };
  } catch {
    return null;
  }
}

/**
 * Take the start lock: `file` appears whole, holding this pid (written to a temp file, then linked to its
 * name, which fails when the name exists: W2 review round 1, run-file.ts:105). A live holder refuses (false).
 * A lock that names no pid (one an older app left between its create and its write) is a start in flight,
 * refused, until it is EMPTY_LOCK_MS old. A dead holder's lock is moved aside by a rename and checked to be the
 * one read dead (its inode); only then is this taker's lock linked, so of two takers over one dead holder
 * exactly one holds it (A16). A move that took another's live lock (linked after the dead one went) links it
 * back and refuses. Residual: a third start in the instant between such a move and its link back can lose
 * that lock; one Keel at a time (instance.ts) leaves only the probe helper beside the app.
 */
export function takeLock(file: string, isAlive: (pid: number) => boolean = pidAlive, now: () => number = Date.now, seams: LockSeams = {}): boolean {
  const me = seams.pid ?? process.pid;
  const tmp = `${file}.${me}.tmp`;
  const aside = `${file}.${me}.aside`;
  writeFileSync(tmp, String(me), { mode: 0o600 });
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        linkSync(tmp, file);
        return true;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      }
      const read = readLock(file);
      if (read === null) continue; // gone between the link and the read: try again
      if (read.holder !== null ? isAlive(read.holder) : now() - read.mtime < EMPTY_LOCK_MS) return false;
      seams.beforeMove?.();
      try {
        renameSync(file, aside);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT') continue; // another taker moved it first
        throw e;
      }
      seams.afterMove?.();
      const moved = readLock(aside);
      if (moved !== null && moved.ino !== read.ino) {
        // Not the dead lock: another taker's, linked after the dead one went. Put it back and refuse.
        try {
          linkSync(aside, file);
        } catch {
          // a third start took the name meanwhile: the residual above
        }
        rmSync(aside, { force: true });
        return false;
      }
      rmSync(aside, { force: true });
    }
    return false;
  } finally {
    rmSync(tmp, { force: true });
  }
}

/** Release the lock when it still holds this pid. */
export function dropLock(file: string): void {
  try {
    if (readFileSync(file, 'utf8').trim() === String(process.pid)) rmSync(file, { force: true });
  } catch {
    // already gone
  }
}
