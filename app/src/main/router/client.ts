// The app's side of the router's host (E-APPLIVE.W2): start a host, find it again through the run
// file, and speak to it. Start refuses while a host lives (or another start holds the lock); a stale
// run file is cleared. The host is spawned detached in its own process group with its stdio to files,
// so it outlives the process that started it.

import { spawn } from 'node:child_process';
import { chmodSync, closeSync, mkdirSync, openSync, readFileSync, rmSync } from 'node:fs';
import net from 'node:net';
import { NO_ROUTER } from '../../shared/live.ts';
import { routerArgs, routerEnv, routerFiles, socketPath, type KeelParts } from './args.ts';
import type { HostConfig, StatusReply } from './host.ts';
import { dropLock, liveRun, pidAlive, psStartAsync, readRunFile, takeLock, type Endpoint, type RunFile, type StartOf } from './run-file.ts';

export interface StartOptions {
  folder: string;
  checkout: string;
  claudePath: string;
  /** The app's login-shell environment; the marker is added (routerEnv). */
  env: Readonly<Record<string, string | undefined>>;
  /** How to run the host: [program, ...args] before the config (the app: execPath and router-host.cjs). */
  hostCommand: readonly string[];
  /** The host command's own environment additions (the app adds none since B1; a test may, to prove claude never gets them). */
  hostEnv?: Record<string, string>;
  listen?: 'unix' | 'tcp';
  name?: string;
  /** E-APPBUNDLE.W5: the Keel folder the router loads its plugin, settings and persona from, and whose keel leads its PATH. */
  keel?: KeelParts;
  stopWaitMs?: number;
  killWaitMs?: number;
  outCap?: number;
  /** How long claude's first error output is kept (early.ts); tests shorten it. */
  earlyMs?: number;
  /** How long to wait for the host's run file. */
  readyMs?: number;
  startOf?: StartOf;
}

export type StartResult = { ok: true; run: RunFile } | { ok: false; why: string };

export interface ExitFile {
  code: number | null;
  signal: string | null;
  at: string;
  /** Ended by itself in its first 30 s (A24); absent in an older host's file. */
  early?: boolean;
  /** What claude wrote to its error output then (A24); absent in an older host's file. */
  said?: string[];
}

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** An exit file's text as the app reads it: early and said only when well formed (an older host's file has neither). */
export function parseExit(text: string): ExitFile | null {
  let v: Record<string, unknown>;
  try {
    v = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (typeof v !== 'object' || v === null || typeof v.at !== 'string') return null;
  const exit: ExitFile = { code: typeof v.code === 'number' ? v.code : null, signal: typeof v.signal === 'string' ? v.signal : null, at: v.at };
  if (v.early === true) exit.early = true;
  if (Array.isArray(v.said) && v.said.every((l) => typeof l === 'string')) exit.said = (v.said as string[]).slice(0, 5);
  return exit;
}

/** The exit file the host left, or null. */
export function readExit(folder: string): ExitFile | null {
  try {
    return parseExit(readFileSync(routerFiles(folder).exit, 'utf8'));
  } catch {
    return null;
  }
}

/** Start's refusal for a claude that exited before its host was ready, with what it said (A24). */
export function exitedWhy(exit: ExitFile): string {
  const first = exit.said?.find((l) => l !== '');
  return `the router exited at once (exit ${exit.code ?? exit.signal})${first === undefined ? '' : `: claude said: ${first}`}`;
}

/** Start a host for the project; refused while one lives or another start runs. */
export async function startRouter(o: StartOptions): Promise<StartResult> {
  const startOf = o.startOf ?? psStartAsync;
  const files = routerFiles(o.folder);
  const listen = o.listen ?? 'unix';
  if (listen === 'unix') socketPath(o.folder);
  mkdirSync(o.folder, { recursive: true, mode: 0o700 });
  chmodSync(o.folder, 0o700);
  if (!takeLock(files.lock)) return { ok: false, why: 'another start is running' };
  try {
    if ((await liveRun(files.run, startOf)) !== null) return { ok: false, why: 'a router is already running for this project' };
    rmSync(files.run, { force: true });
    rmSync(files.exit, { force: true });
    const cfg: HostConfig = {
      folder: o.folder, checkout: o.checkout, claudePath: o.claudePath, args: routerArgs(o.name, o.keel), listen,
      ...(o.stopWaitMs !== undefined ? { stopWaitMs: o.stopWaitMs } : {}),
      ...(o.killWaitMs !== undefined ? { killWaitMs: o.killWaitMs } : {}),
      ...(o.outCap !== undefined ? { outCap: o.outCap } : {}),
      ...(o.earlyMs !== undefined ? { earlyMs: o.earlyMs } : {}),
    };
    const [program, ...pre] = o.hostCommand;
    if (program === undefined) return { ok: false, why: 'no host command' };
    const log = openSync(files.err, 'a', 0o600);
    try {
      const child = spawn(program, [...pre, JSON.stringify(cfg)], {
        cwd: o.folder,
        env: { ...routerEnv(o.env, o.keel), ...(o.hostEnv ?? {}) },
        detached: true,
        stdio: ['ignore', log, log],
      });
      child.on('error', () => {});
      child.unref();
    } finally {
      closeSync(log);
    }
    const deadline = Date.now() + (o.readyMs ?? 10_000);
    while (Date.now() < deadline) {
      const run = readRunFile(files.run);
      if (run !== null) return { ok: true, run };
      const exit = readExit(o.folder);
      if (exit !== null) return { ok: false, why: exitedWhy(exit) };
      await wait(50);
    }
    return { ok: false, why: 'the router\'s host did not start in time' };
  } finally {
    dropLock(files.lock);
  }
}

/** One request to the host and its one reply line (or an error: refused to connect, closed, timed out). */
export function request(endpoint: Endpoint, req: unknown, timeoutMs = 5000): Promise<StatusReply | { op: 'refused'; why: string }> {
  return new Promise((resolve, reject) => {
    const sock = 'socket' in endpoint ? net.connect(endpoint.socket) : net.connect(endpoint.port, '127.0.0.1');
    let buf = '';
    const timer = setTimeout(() => {
      sock.destroy();
      reject(new Error('the router did not answer in time'));
    }, timeoutMs);
    sock.setEncoding('utf8');
    sock.on('connect', () => sock.write(`${JSON.stringify(req)}\n`));
    sock.on('data', (d: string) => {
      buf += d;
      const nl = buf.indexOf('\n');
      if (nl < 0) return;
      clearTimeout(timer);
      sock.end();
      try {
        resolve(JSON.parse(buf.slice(0, nl)));
      } catch (e) {
        reject(e as Error);
      }
    });
    sock.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    sock.on('close', () => {
      clearTimeout(timer);
      reject(new Error('the router closed the connection'));
    });
  });
}

/** The router's state as the app sees it. */
export type RouterStatus =
  | { state: 'not-running' }
  | { state: 'running'; run: RunFile; reply: StatusReply }
  | { state: 'lost'; run: RunFile; why: string }
  | { state: 'stopped'; exit: ExitFile };

/** Read the run file, and when its host lives ask it for its status. */
export async function routerStatus(folder: string, startOf: StartOf = psStartAsync): Promise<RouterStatus> {
  const files = routerFiles(folder);
  const run = await liveRun(files.run, startOf);
  if (run === null) {
    const exit = readExit(folder);
    return exit !== null ? { state: 'stopped', exit } : { state: 'not-running' };
  }
  try {
    const reply = await request(run.endpoint, { op: 'status' });
    if (reply.op !== 'status') return { state: 'lost', run, why: reply.why };
    return { state: 'running', run, reply };
  } catch (e) {
    return { state: 'lost', run, why: (e as Error).message };
  }
}

/**
 * Ask the live host to stop, and wait for it to be gone up to `waitMs`. A host that lives but does not
 * answer (lost) is ended by TERM; claude ends when its input closes (review round 1, app.ts:104: the host's
 * life is this module's). The wait polls the pid by signal 0, no ps, and reads its start time once at the
 * end (review round 1, client.ts:173).
 */
export async function stopRouter(folder: string, waitMs = 16_000, startOf: StartOf = psStartAsync): Promise<{ ok: boolean; why?: string }> {
  const files = routerFiles(folder);
  const run = await liveRun(files.run, startOf);
  if (run === null) return { ok: false, why: 'the router is not running' };
  try {
    await request(run.endpoint, { op: 'stop' }, 2000);
  } catch {
    try {
      process.kill(run.pid, 'SIGTERM');
    } catch (e) {
      return { ok: false, why: (e as Error).message };
    }
  }
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    if (!pidAlive(run.pid)) return { ok: true };
    await wait(50);
  }
  return (await startOf(run.pid)) !== run.started ? { ok: true } : { ok: false, why: 'the router did not stop in time' };
}

/** Send the owner's answer; refused when no router runs (nothing is queued). */
export async function answerRouter(folder: string, ans: { item: string; action: string; choice?: string; text?: string }, startOf: StartOf = psStartAsync): Promise<{ ok: true } | { ok: false; why: string }> {
  const run = await liveRun(routerFiles(folder).run, startOf);
  if (run === null) return { ok: false, why: NO_ROUTER };
  try {
    const reply = await request(run.endpoint, { op: 'answer', ...ans });
    return reply.op === 'status' ? { ok: true } : { ok: false, why: reply.why };
  } catch (e) {
    return { ok: false, why: (e as Error).message };
  }
}

/**
 * Send one of the app's run lines (a start, or an end and its tail; E-APPRUN.W3) as one user line; false when no
 * router runs or the host refused it (the caller then keeps it in its queue, run/poster.ts).
 */
export async function runRouter(folder: string, text: string, startOf: StartOf = psStartAsync): Promise<{ ok: true } | { ok: false; why: string }> {
  const run = await liveRun(routerFiles(folder).run, startOf);
  if (run === null) return { ok: false, why: NO_ROUTER };
  try {
    const reply = await request(run.endpoint, { op: 'run', text });
    return reply.op === 'status' ? { ok: true } : { ok: false, why: reply.why };
  } catch (e) {
    return { ok: false, why: (e as Error).message };
  }
}

/** Send the owner's message (E-APPTALK.W2, A28); refused when no router runs (NO_ROUTER: nothing is queued). */
export async function messageRouter(folder: string, msg: { id: string; text: string }, startOf: StartOf = psStartAsync): Promise<{ ok: true } | { ok: false; why: string }> {
  const run = await liveRun(routerFiles(folder).run, startOf);
  if (run === null) return { ok: false, why: NO_ROUTER };
  try {
    const reply = await request(run.endpoint, { op: 'message', id: msg.id, text: msg.text });
    return reply.op === 'status' ? { ok: true } : { ok: false, why: reply.why };
  } catch (e) {
    return { ok: false, why: (e as Error).message };
  }
}
