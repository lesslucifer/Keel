// A router started outside the app (E-APPLIVE.W2): a claude session whose folder is the main checkout or
// below, found by ps and lsof - claude started with options only, as the owner's router is (a plain `claude`:
// .claude/settings.json sets the router agent), so no subcommand (the app's attach action types `claude attach
// <session>` there; the launcher runs `claude stop` and `claude rm`), and not another agent (a worker's or a
// reviewer's): the epic review, B3, and round 2, C2. The app's own host's claude is left out. It is shown with its
// pid and start time and stopped only after the owner's confirm: TERM, then KILL after a fixed wait. No Reconnect:
// the app can reach only a router its host holds.

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { lstart, pidAlive, psStartAsync, type StartOf } from './run-file.ts';

export interface Outside {
  pid: number;
  started: string;
  command: string;
}

/** ps -axo pid=,lstart=,args= with LC_ALL=C (lstart is five words). */
export type PsList = () => string | Promise<string>;
/**
 * A pid's cwd from lsof -a -p <pid> -d cwd -Fn: the folder, or null when lsof ran and lists none (the process is
 * gone, or not the user's). It throws, or rejects, when lsof gave no answer (epic review round 2, C4).
 */
export type CwdOf = (pid: number) => string | null | Promise<string | null>;

const run = promisify(execFile);
const C_ENV = { LC_ALL: 'C', PATH: '/usr/bin:/bin' };

/** ps and lsof run asynchronously: a status read never blocks the app's main thread (review round 1, app.ts:65). */
export const psList: PsList = async () => (await run('/bin/ps', ['-axo', 'pid=,lstart=,args='], { encoding: 'utf8', env: C_ENV, timeout: 10_000, maxBuffer: 16 * 1024 * 1024 })).stdout;

/** One run of lsof for a pid: its output, or execFile's error. */
export type LsofRun = (pid: number) => Promise<{ stdout: string }>;

/**
 * lsof's answer, apart from no answer (epic review round 2, C4): lsof that ran to its exit answers, even with a
 * non-zero one (it exits 1 listing nothing for a pid gone or not the user's); lsof killed by its timeout, refused
 * a spawn (EAGAIN, EMFILE) or past its output cap did not answer, and that rejects, so it is never kept as "no folder".
 */
export function lsofCwdWith(runLsof: LsofRun): CwdOf {
  return async (pid) => {
    try {
      return parseLsofCwd((await runLsof(pid)).stdout);
    } catch (e) {
      const x = e as { code?: unknown; killed?: unknown; signal?: unknown; stdout?: unknown };
      if (typeof x.code === 'number' && x.killed !== true && (x.signal === undefined || x.signal === null)) return parseLsofCwd(typeof x.stdout === 'string' ? x.stdout : '');
      throw new Error(`lsof did not answer for pid ${pid}: ${(e as Error).message}`);
    }
  };
}

/**
 * lsof's arguments for a pid's cwd; -b: no kernel call that can block, so a hung mount does not hang it (round 3);
 * -w: no warnings (with -b lsof warns of each call it skips), so its output is the answer alone (A27).
 */
export const lsofArgs = (pid: number): string[] => ['-w', '-b', '-a', '-p', String(pid), '-d', 'cwd', '-Fn'];

export const lsofCwd: CwdOf = lsofCwdWith((pid) => run('/usr/sbin/lsof', lsofArgs(pid), { encoding: 'utf8', env: C_ENV, timeout: 10_000 }));

/** The cwd from lsof's -Fn output (its first n line). */
export function parseLsofCwd(out: string): string | null {
  for (const line of out.split('\n')) if (line.startsWith('n') && line.length > 1) return line.slice(1);
  return null;
}

/** Whether a command line is claude: its program named claude, or node running a script named claude. */
export function isClaude(args: string): boolean {
  const words = args.trim().split(/\s+/);
  const base = (w: string | undefined): string => (w === undefined ? '' : path.basename(w));
  return base(words[0]) === 'claude' || (base(words[0]) === 'node' && base(words[1]) === 'claude');
}

/**
 * Whether a command line is a router started outside the app (B3; round 2, C2): claude (isClaude) started with
 * options only - its first argument, if any, an option - and naming no agent but the router (`--agent router`, or
 * none: the project's "agent": "router" setting applies). A first argument that is not an option is a subcommand
 * (`claude attach <session>`, `claude stop <id>`, `claude daemon run`, or one a later release adds) or a prompt:
 * no list of subcommands to fall behind the CLI. `claude --agent worker` is another agent.
 */
export function isRouterCommand(args: string): boolean {
  if (!isClaude(args)) return false;
  const words = args.trim().split(/\s+/);
  const rest = path.basename(words[0] ?? '') === 'claude' ? words.slice(1) : words.slice(2);
  if (rest[0] !== undefined && !rest[0].startsWith('-')) return false;
  for (let i = 0; i < rest.length; i++) {
    const w = rest[i] as string;
    const agent = w === '--agent' ? rest[i + 1] : w.startsWith('--agent=') ? w.slice('--agent='.length) : undefined;
    if (agent !== undefined && agent !== 'router') return false;
  }
  return true;
}

const LINE = /^\s*(\d+)\s+(\w{3} \w{3} [ \d]\d \d\d:\d\d:\d\d \d{4})\s+(.*)$/;

/** ps's lines as {pid, started, command}. */
export function parsePs(out: string): Outside[] {
  const rows: Outside[] = [];
  for (const line of out.split('\n')) {
    const m = LINE.exec(line);
    if (m !== null) rows.push({ pid: Number(m[1]), started: lstart(m[2] as string), command: m[3] as string });
  }
  return rows;
}

const within = (dir: string, root: string): boolean => dir === root || dir.startsWith(root.endsWith('/') ? root : `${root}/`);

/** A scan's answer: the routers found, and the claude processes whose folder lsof did not answer for. */
export interface Scan {
  found: Outside[];
  unread: Array<{ pid: number; why: string }>;
}

/**
 * What a checkout's scans keep, each by a process's pid and start time: its folder as lsof answered (the epic
 * review, I4: one lsof per new claude, not per claude per poll), a read lsof gave no answer for until its backoff
 * ends, and the reads still running (round 3: one lsof at a time per process, however many scans wait on it).
 */
export interface ScanMemo {
  seen: Map<string, string | null>;
  failed: Map<string, { why: string; until: number }>;
  running: Map<string, Promise<void>>;
}

export const scanMemo = (): ScanMemo => ({ seen: new Map(), failed: new Map(), running: new Map() });

/** How long a scan waits for one folder (READ_WAIT_MS), and how long a read with no answer is kept (FAILED_BACKOFF_MS). */
export interface ScanTimes {
  waitMs?: number;
  backoffMs?: number;
  now?: () => number;
}
export const READ_WAIT_MS = 2000;
export const FAILED_BACKOFF_MS = 30_000;

/** p, or after `ms` nothing: the wait ends either way, p runs on. */
async function waitAtMost(p: Promise<void>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([p, new Promise<void>((r) => (timer = setTimeout(r, ms)))]);
  clearTimeout(timer);
}

/**
 * The routers running in `checkout` (or below), leaving out `exclude` (the app's own router), and the processes
 * whose folder could not be read. A folder lsof answered is kept in `memo`; a read with no answer is kept only as
 * unread, never as "no folder" (round 2, C4), and is not tried again until its backoff ends; a scan waits at most
 * `waitMs` for a folder, the read running on (round 3: a slow lsof never holds a status read). Entries for
 * processes gone are dropped. ps's failure rejects.
 */
export async function scanOutside(checkout: string, exclude: readonly number[], ps: PsList = psList, cwdOf: CwdOf = lsofCwd, memo: ScanMemo = scanMemo(), times: ScanTimes = {}, fresh = false): Promise<Scan> {
  const now = times.now ?? Date.now;
  const rows = parsePs(await ps()).filter((r) => isRouterCommand(r.command) && !exclude.includes(r.pid) && r.pid !== process.pid);
  const key = (r: Outside): string => `${r.pid} ${r.started}`;
  const read = (k: string, pid: number): Promise<void> => {
    let p = memo.running.get(k);
    if (p === undefined) {
      p = (async () => {
        // Recorded in memo.running before cwdOf runs: a cwdOf that throws synchronously is a failed read with its
        // backoff, never a running entry left behind (A27).
        await Promise.resolve();
        try {
          memo.seen.set(k, await cwdOf(pid));
          memo.failed.delete(k);
        } catch (e) {
          memo.failed.set(k, { why: (e as Error).message, until: now() + (times.backoffMs ?? FAILED_BACKOFF_MS) });
        } finally {
          memo.running.delete(k);
        }
      })();
      memo.running.set(k, p);
    }
    return p;
  };
  const inBackoff = (k: string): boolean => (memo.failed.get(k)?.until ?? 0) > now();
  // A fresh scan (Start, Stop the outside router) reads every folder again, into the shared memo: what the poll
  // knows stays meanwhile (A27, no seen.clear); a read still running, or in its backoff, is not started again.
  const answered = new Set<string>();
  await Promise.all(rows.map(async (r) => {
    const k = key(r);
    if ((!fresh && memo.seen.has(k)) || inBackoff(k)) return;
    await waitAtMost(read(k, r.pid), times.waitMs ?? READ_WAIT_MS);
    if (!memo.running.has(k) && !inBackoff(k)) answered.add(k);
  }));
  const live = new Set(rows.map(key));
  for (const m of [memo.seen, memo.failed]) for (const k of [...m.keys()]) if (!live.has(k)) m.delete(k);
  const scan: Scan = { found: [], unread: [] };
  for (const r of rows) {
    const k = key(r);
    const cwd = memo.seen.get(k);
    // A fresh scan shows only what it read now: an older answer for a process whose read did not end is unread.
    if (memo.seen.has(k) && (!fresh || answered.has(k))) {
      if (cwd !== null && cwd !== undefined && within(cwd, checkout)) scan.found.push(r);
    } else scan.unread.push({ pid: r.pid, why: memo.failed.get(k)?.why ?? `lsof has not answered for pid ${r.pid} yet` });
  }
  return scan;
}

/** The routers scanOutside finds; a process whose folder could not be read is left out. */
export async function findOutside(checkout: string, exclude: readonly number[], ps: PsList = psList, cwdOf: CwdOf = lsofCwd, memo?: ScanMemo, times?: ScanTimes): Promise<Outside[]> {
  return (await scanOutside(checkout, exclude, ps, cwdOf, memo, times)).found;
}

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * Stop an outside router after the owner's confirm: refused when the pid now has another start time;
 * TERM, then KILL after `killWaitMs`; true once it is gone.
 */
export async function stopOutside(pid: number, started: string, confirm: () => Promise<boolean>, killWaitMs = 5000, startOf: StartOf = psStartAsync): Promise<{ ok: boolean; why?: string }> {
  if ((await startOf(pid)) !== started) return { ok: false, why: 'that process is no longer running' };
  if (!(await confirm())) return { ok: false, why: 'not confirmed' };
  if ((await startOf(pid)) !== started) return { ok: true };
  try {
    process.kill(pid, 'SIGTERM');
  } catch (e) {
    return { ok: false, why: (e as Error).message };
  }
  // Polled by signal 0, no ps; the start time is read once at the end (review round 1, client.ts:173).
  const gone = async (ms: number): Promise<boolean> => {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      if (!pidAlive(pid)) return true;
      await wait(50);
    }
    return (await startOf(pid)) !== started;
  };
  if (await gone(killWaitMs)) return { ok: true };
  try {
    process.kill(pid, 'SIGKILL');
  } catch {
    // gone meanwhile
  }
  return (await gone(2000)) ? { ok: true } : { ok: false, why: 'it did not stop' };
}
