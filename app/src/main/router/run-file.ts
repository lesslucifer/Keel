// The run file (E-APPLIVE.W2): how a reopened app, or a second process, finds the router's host.
// run.json names the host (pid and its start time as ps prints it), claude under it, the session once
// claude names it, and where the host listens. It is stale when the host's pid is dead or now belongs
// to a process of another start time (a reused pid): a stale file reads as not running. The start lock
// (O_EXCL, its holder's pid inside) keeps two starts apart; it is stale when its pid is dead.

import { execFileSync } from 'node:child_process';
import { closeSync, openSync, readFileSync, renameSync, rmSync, writeSync, writeFileSync } from 'node:fs';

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

/** A process's start time as ps prints it (LC_ALL=C), or null when no such process lives. */
export type StartOf = (pid: number) => string | null;

export const psStart: StartOf = (pid) => {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  try {
    const out = execFileSync('/bin/ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', env: { LC_ALL: 'C', PATH: '/usr/bin:/bin' }, timeout: 5000 });
    const s = out.trim();
    return s === '' ? null : s;
  } catch {
    return null;
  }
};

/** Whether `pid` is alive with start time `started`. */
export function alive(startOf: StartOf, pid: number, started: string): boolean {
  return startOf(pid) === started;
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
export function liveRun(file: string, startOf: StartOf): RunFile | null {
  const run = readRunFile(file);
  return run !== null && alive(startOf, run.pid, run.started) ? run : null;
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

/**
 * Take the start lock: create `file` exclusively holding this pid. A lock whose pid is dead is removed
 * and taken; a live one refuses (false).
 */
export function takeLock(file: string, isAlive: (pid: number) => boolean = pidAlive): boolean {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = openSync(file, 'wx', 0o600);
      writeSync(fd, String(process.pid));
      closeSync(fd);
      return true;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    }
    let holder = NaN;
    try {
      holder = Number(readFileSync(file, 'utf8').trim());
    } catch {
      // gone between the two calls: try again
    }
    if (Number.isInteger(holder) && isAlive(holder)) return false;
    rmSync(file, { force: true });
  }
  return false;
}

/** Release the lock when it still holds this pid. */
export function dropLock(file: string): void {
  try {
    if (readFileSync(file, 'utf8').trim() === String(process.pid)) rmSync(file, { force: true });
  } catch {
    // already gone
  }
}
