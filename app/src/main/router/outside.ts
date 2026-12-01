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

export const lsofCwd: CwdOf = lsofCwdWith((pid) => run('/usr/sbin/lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-Fn'], { encoding: 'utf8', env: C_ENV, timeout: 10_000 }));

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
 * The routers running in `checkout` (or below), leaving out `exclude` (the app's own router), and the processes
 * whose folder could not be read. With `seen`, a process's folder is read by lsof once for its pid and start time
 * and kept there (the epic review, I4: one lsof per new claude, not per claude per poll); a read with no answer is
 * never kept, so the next scan reads it again (round 2, C4). Entries for processes gone are dropped. ps's failure
 * rejects.
 */
export async function scanOutside(checkout: string, exclude: readonly number[], ps: PsList = psList, cwdOf: CwdOf = lsofCwd, seen?: Map<string, string | null>): Promise<Scan> {
  const rows = parsePs(await ps()).filter((r) => isRouterCommand(r.command) && !exclude.includes(r.pid) && r.pid !== process.pid);
  const key = (r: Outside): string => `${r.pid} ${r.started}`;
  const reads = await Promise.all(rows.map(async (r): Promise<{ cwd: string | null } | { why: string }> => {
    const k = key(r);
    if (seen?.has(k) === true) return { cwd: seen.get(k) ?? null };
    try {
      const cwd = await cwdOf(r.pid);
      seen?.set(k, cwd);
      return { cwd };
    } catch (e) {
      return { why: (e as Error).message };
    }
  }));
  if (seen !== undefined) {
    const now = new Set(rows.map(key));
    for (const k of [...seen.keys()]) if (!now.has(k)) seen.delete(k);
  }
  const scan: Scan = { found: [], unread: [] };
  rows.forEach((r, i) => {
    const read = reads[i];
    if (read === undefined) return;
    if ('why' in read) scan.unread.push({ pid: r.pid, why: read.why });
    else if (read.cwd !== null && within(read.cwd, checkout)) scan.found.push(r);
  });
  return scan;
}

/** The routers scanOutside finds; a process whose folder could not be read is left out. */
export async function findOutside(checkout: string, exclude: readonly number[], ps: PsList = psList, cwdOf: CwdOf = lsofCwd, seen?: Map<string, string | null>): Promise<Outside[]> {
  return (await scanOutside(checkout, exclude, ps, cwdOf, seen)).found;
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
