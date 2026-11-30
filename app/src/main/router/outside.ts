// A router started outside the app (E-APPLIVE.W2): a claude process whose folder is the main checkout or
// below, found by ps and lsof. The app's own host's claude is left out. It is shown with its pid and start
// time and stopped only after the owner's confirm: TERM, then KILL after a fixed wait. No Reconnect: the
// app can reach only a router its host holds.

import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { psStart, type StartOf } from './run-file.ts';

export interface Outside {
  pid: number;
  started: string;
  command: string;
}

/** ps -axo pid=,lstart=,args= with LC_ALL=C (lstart is five words). */
export type PsList = () => string;
/** A pid's cwd from lsof -a -p <pid> -d cwd -Fn, or null. */
export type CwdOf = (pid: number) => string | null;

export const psList: PsList = () => execFileSync('/bin/ps', ['-axo', 'pid=,lstart=,args='], { encoding: 'utf8', env: { LC_ALL: 'C', PATH: '/usr/bin:/bin' }, timeout: 10_000, maxBuffer: 16 * 1024 * 1024 });

export const lsofCwd: CwdOf = (pid) => {
  try {
    const out = execFileSync('/usr/sbin/lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-Fn'], { encoding: 'utf8', env: { LC_ALL: 'C', PATH: '/usr/bin:/bin' }, timeout: 10_000 });
    return parseLsofCwd(out);
  } catch {
    return null;
  }
};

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

const LINE = /^\s*(\d+)\s+(\w{3} \w{3} [ \d]\d \d\d:\d\d:\d\d \d{4})\s+(.*)$/;

/** ps's lines as {pid, started, command}. */
export function parsePs(out: string): Outside[] {
  const rows: Outside[] = [];
  for (const line of out.split('\n')) {
    const m = LINE.exec(line);
    if (m !== null) rows.push({ pid: Number(m[1]), started: (m[2] as string).replace(/\s+/g, ' '), command: m[3] as string });
  }
  return rows;
}

const within = (dir: string, root: string): boolean => dir === root || dir.startsWith(root.endsWith('/') ? root : `${root}/`);

/** The claude processes running in `checkout` (or below), leaving out `exclude` (the app's own router). */
export function findOutside(checkout: string, exclude: readonly number[], ps: PsList = psList, cwdOf: CwdOf = lsofCwd): Outside[] {
  const rows = parsePs(ps()).filter((r) => isClaude(r.command) && !exclude.includes(r.pid) && r.pid !== process.pid);
  return rows.filter((r) => {
    const cwd = cwdOf(r.pid);
    return cwd !== null && within(cwd, checkout);
  });
}

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * Stop an outside router after the owner's confirm: refused when the pid now has another start time;
 * TERM, then KILL after `killWaitMs`; true once it is gone.
 */
export async function stopOutside(pid: number, started: string, confirm: () => Promise<boolean>, killWaitMs = 5000, startOf: StartOf = psStart): Promise<{ ok: boolean; why?: string }> {
  if (startOf(pid) !== started) return { ok: false, why: 'that process is no longer running' };
  if (!(await confirm())) return { ok: false, why: 'not confirmed' };
  if (startOf(pid) !== started) return { ok: true };
  try {
    process.kill(pid, 'SIGTERM');
  } catch (e) {
    return { ok: false, why: (e as Error).message };
  }
  const gone = async (ms: number): Promise<boolean> => {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      if (startOf(pid) !== started) return true;
      await wait(50);
    }
    return startOf(pid) !== started;
  };
  if (await gone(killWaitMs)) return { ok: true };
  try {
    process.kill(pid, 'SIGKILL');
  } catch {
    // gone meanwhile
  }
  return (await gone(2000)) ? { ok: true } : { ok: false, why: 'it did not stop' };
}
