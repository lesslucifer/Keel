// The router's host (E-APPLIVE.W2): a detached process the app spawns, which outlives the app. It starts
// claude with the fixed arguments (args.ts) in the main checkout, holds its input and output pipes, and
// listens for the app on one socket in the router's folder (0700; the socket 0600). The protocol is
// newline-delimited JSON, one client at a time (a new one replaces the old):
//   from the app:  {op: status} | {op: answer, item, action, choice? | text?} | {op: message, id, text}
//                  | {op: run, text} (E-APPRUN.W3: the app's run start and end lines, and their tail) | {op: stop}
//                  (E-APPTALK.W2: the owner's probe sends its say as a message too; there is no say op)
//   from the host: {op: status, state, pid, session, since, lastOutputAt, problem} | {op: refused, why}
// problem: what claude wrote to its error output in its first 30 s, while it has written no output line (A24).
// claude's input gets three kinds of user line and nothing else: the app's start signal (START_TEXT), written
// once right after claude starts; each answer, checked against the store (answer.ts), as exactly one line;
// and each message, checked (answer.ts buildMessage), as "Owner (app): message <id>: <text>". Stop closes that input, sends
// TERM after a fixed wait and KILL after another. claude's output goes to out.jsonl (rotated once at its cap; the app shows none of it).
// When claude exits the host writes exit.json ({code, signal, at, early, said}: early when it ended by itself in
// its first 30 s, said what it wrote to its error output then), removes the run file and the socket, and exits.
// The listener is the one injected part: keel check's tests listen on loopback TCP, as a worker's
// sandbox refuses binding a unix socket.

import { spawn, type ChildProcess } from 'node:child_process';
import { appendFileSync, chmodSync, existsSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { buildAnswer, buildMessage, userLine } from './answer.ts';
import { runBodyWhy } from '../run/end.ts';
import { readStore } from '../reader/log.ts';
import { routerEnv, routerFiles, START_TEXT } from './args.ts';
import { psStart, writeRunFile, type Endpoint, type RunFile } from './run-file.ts';
import { EarlyLines, problemOf } from './early.ts';

/**
 * claude's environment: the host's own, less what routerEnv drops (ELECTRON_*, NODE_OPTIONS, npm_*), so claude,
 * every command the router runs and any Electron program they start get exactly routerEnv's environment, as
 * docs/app-contract.html says, whatever started the host (the epic review, E-APPLIVE close).
 */
export function claudeEnv(hostEnv: Readonly<Record<string, string | undefined>>): Record<string, string> {
  return routerEnv(hostEnv);
}

/** The longest request line the host reads; a longer one is refused and the client dropped. */
export const LINE_CAP = 8192;

export interface HostConfig {
  folder: string;
  checkout: string;
  claudePath: string;
  args: string[];
  /** 'unix': r.sock in the folder; 'tcp': 127.0.0.1 on a free port (tests only). */
  listen: 'unix' | 'tcp';
  stopWaitMs?: number;
  killWaitMs?: number;
  outCap?: number;
  /** How long claude's first error output is kept (early.ts EARLY_MS); tests shorten it. */
  earlyMs?: number;
}

export const STOP_WAIT_MS = 10_000;
export const KILL_WAIT_MS = 5_000;
export const OUT_CAP = 8 * 1024 * 1024;

export type HostState = 'running' | 'stopping';

export interface StatusReply {
  op: 'status';
  state: HostState;
  pid: number;
  session: string | null;
  since: string;
  lastOutputAt: string | null;
  /** What claude wrote to its error output in its first 30 s, while it has written no output line; else null (A24). */
  problem: string | null;
}

/** Parse the host's one argument (its config as JSON). */
export function parseConfig(arg: string | undefined): HostConfig {
  if (arg === undefined) throw new Error('usage: router-host <config json>');
  const c = JSON.parse(arg) as HostConfig;
  if (typeof c.folder !== 'string' || typeof c.checkout !== 'string' || typeof c.claudePath !== 'string' || !Array.isArray(c.args) || !['unix', 'tcp'].includes(c.listen)) {
    throw new Error('router-host: a bad config');
  }
  return c;
}

/**
 * An append-only log no one reads, kept under `cap` by one rotation to `old`: of a chunk over the cap only
 * its end is kept. claude's stdout (out.jsonl) and its stderr both go through it.
 */
export function cappedLog(file: string, old: string, cap: number): (whole: Buffer) => void {
  const sizeNow = (): number => {
    try {
      return existsSync(file) ? statSync(file).size : 0;
    } catch {
      return 0;
    }
  };
  let size = sizeNow();
  return (whole) => {
    const chunk = whole.length > cap ? whole.subarray(whole.length - cap) : whole;
    // The epic review, I2: a log that cannot be written (its folder gone, a full disk) loses that chunk; it never
    // throws out of claude's output handler, which would end the host and the router with it.
    try {
      if (size + chunk.length > cap && size > 0) {
        renameSync(file, old);
        size = 0;
      }
      appendFileSync(file, chunk, { mode: 0o600 });
      size += chunk.length;
    } catch {
      size = sizeNow();
    }
  };
}

/** Run the host until claude exits; resolves with claude's exit code. */
export function runHost(cfg: HostConfig): Promise<number | null> {
  const files = routerFiles(cfg.folder);
  const stopWait = cfg.stopWaitMs ?? STOP_WAIT_MS;
  const killWait = cfg.killWaitMs ?? KILL_WAIT_MS;
  const outCap = cfg.outCap ?? OUT_CAP;
  const since = new Date().toISOString();
  let state: HostState = 'running';
  let session: string | null = null;
  let lastOutputAt: string | null = null;
  let run: RunFile | null = null;
  let client: net.Socket | null = null;
  const timers: NodeJS.Timeout[] = [];

  rmSync(files.exit, { force: true });
  const early = new EarlyLines(Date.now(), Date.now, cfg.earlyMs);
  const child: ChildProcess = spawn(cfg.claudePath, cfg.args, { cwd: cfg.checkout, env: claudeEnv(process.env), stdio: ['pipe', 'pipe', 'pipe'] });
  // A write to an input claude closed must not end the host; the exit handler reports the end.
  child.stdin?.on('error', () => {});
  // The app's start signal: claude runs no turn until a user line arrives (review, E-APPLIVE.W4 I1).
  child.stdin?.write(userLine(START_TEXT));

  const out = cappedLog(files.out, files.outOld, outCap);
  // claude's stderr is kept the same way: one rotation at the cap (review round 1, host.ts:120).
  const errLog = cappedLog(files.err, `${files.err}.1`, outCap);
  let pending = '';
  child.stdout?.on('data', (chunk: Buffer) => {
    out(chunk);
    lastOutputAt = new Date().toISOString();
    if (session !== null) return;
    pending += chunk.toString('utf8');
    let nl: number;
    while (session === null && (nl = pending.indexOf('\n')) >= 0) {
      const line = pending.slice(0, nl);
      pending = pending.slice(nl + 1);
      try {
        const v = JSON.parse(line) as { session_id?: unknown };
        if (typeof v.session_id === 'string' && /^[A-Za-z0-9-]{1,64}$/.test(v.session_id)) {
          session = v.session_id;
          pending = '';
          if (run !== null) {
            run = { ...run, session };
            writeRunFile(files.run, run);
          }
        }
      } catch {
        // not JSON: claude's output is only kept
      }
    }
    if (pending.length > LINE_CAP * 8) pending = '';
  });
  child.stderr?.on('data', (chunk: Buffer) => {
    errLog(chunk);
    early.feed(chunk);
  });

  const status = (): StatusReply => ({ op: 'status', state, pid: process.pid, session, since, lastOutputAt, problem: lastOutputAt === null ? problemOf(early.lines()) : null });
  // The epic review, B2: each request is its own connection, and an answer awaits the store before its line is
  // written. A client replaced by a newer one (the app's status poll beside an answer) is never cut off mid-request:
  // one with an answer in flight stops being read and is closed once that answer is sent; one that has sent nothing
  // yet is read for its one request and closed after its reply; one already served, with nothing in flight, is
  // closed at once. So an answer claude got is never reported failed, and never sent twice on a retry.
  const inFlight = new Map<net.Socket, number>();
  const retiring = new Set<net.Socket>();
  const served = new Set<net.Socket>();
  const begin = (sock: net.Socket): void => {
    inFlight.set(sock, (inFlight.get(sock) ?? 0) + 1);
  };
  const settle = (sock: net.Socket): void => {
    const left = (inFlight.get(sock) ?? 1) - 1;
    if (left > 0) {
      inFlight.set(sock, left);
      return;
    }
    inFlight.delete(sock);
    if (retiring.delete(sock)) sock.destroySoon();
  };
  // A client that sent a line over the cap: its refusal is written, then it is closed and no longer read (end()
  // alone left it half open and still read: the epic review's nit).
  const drop = (sock: net.Socket): void => {
    sock.removeAllListeners('data');
    sock.destroySoon();
  };
  const retire = (sock: net.Socket): void => {
    if ((inFlight.get(sock) ?? 0) > 0) {
      retiring.add(sock);
      sock.removeAllListeners('data');
      return;
    }
    if (served.has(sock)) {
      sock.destroy();
      return;
    }
    retiring.add(sock);
  };
  const send = (sock: net.Socket, v: unknown): void => {
    if (!sock.destroyed) sock.write(`${JSON.stringify(v)}\n`);
  };

  const stop = (): void => {
    if (state === 'stopping') return;
    state = 'stopping';
    child.stdin?.end();
    timers.push(setTimeout(() => {
      child.kill('SIGTERM');
      timers.push(setTimeout(() => child.kill('SIGKILL'), killWait));
    }, stopWait));
  };

  const handle = (sock: net.Socket, line: string): void => {
    let req: Record<string, unknown>;
    try {
      req = JSON.parse(line) as Record<string, unknown>;
    } catch {
      send(sock, { op: 'refused', why: 'not one JSON object' });
      return;
    }
    if (typeof req !== 'object' || req === null) {
      send(sock, { op: 'refused', why: 'not one JSON object' });
      return;
    }
    switch (req.op) {
      case 'status':
        send(sock, status());
        return;
      case 'stop':
        stop();
        send(sock, status());
        return;
      case 'answer': {
        if (state !== 'running') {
          send(sock, { op: 'refused', why: 'the router is stopping' });
          return;
        }
        // The store read as the reader reads it, off the event loop's sync path (review round 1, host.ts:139).
        begin(sock);
        void readStore(cfg.checkout)
          .then((fold) => {
            const built = buildAnswer(req, fold);
            if (!built.ok) {
              send(sock, { op: 'refused', why: built.why });
              return;
            }
            if (state !== 'running') {
              send(sock, { op: 'refused', why: 'the router is stopping' });
              return;
            }
            child.stdin?.write(built.line);
            send(sock, status());
          })
          .catch(() => send(sock, { op: 'refused', why: 'the store could not be read' }))
          .finally(() => settle(sock));
        return;
      }
      case 'run': {
        // E-APPRUN.W3: one of the app's run lines (a start or an end and its 0-10 "| " tail lines), checked
        // here again as scripts/router-app.sh checks an -r- file, written as one user line at once.
        if (state !== 'running') {
          send(sock, { op: 'refused', why: 'the router is stopping' });
          return;
        }
        if (typeof req.text !== 'string') {
          send(sock, { op: 'refused', why: 'a run line is one text' });
          return;
        }
        const why = runBodyWhy(req.text);
        if (why !== null) {
          send(sock, { op: 'refused', why });
          return;
        }
        child.stdin?.write(userLine(req.text));
        send(sock, status());
        return;
      }
      case 'message': {
        // E-APPTALK.W2 (A28): the owner's message, checked here again, as exactly one line. Written at once, so a
        // client that replaces this one (the status poll) finds it served, never cut off mid-request (B2).
        if (state !== 'running') {
          send(sock, { op: 'refused', why: 'the router is stopping' });
          return;
        }
        const built = buildMessage(req);
        if (!built.ok) {
          send(sock, { op: 'refused', why: built.why });
          return;
        }
        child.stdin?.write(built.line);
        send(sock, status());
        return;
      }
      default:
        send(sock, { op: 'refused', why: 'unknown op' });
    }
  };

  const server = net.createServer((sock) => {
    // One client at a time: a new one replaces the old (one app runs, instance.ts; a crashed one's
    // socket may close late). An old one with an answer in flight is closed once that answer is sent (B2).
    if (client !== null && !client.destroyed) retire(client);
    client = sock;
    let buf = '';
    sock.setEncoding('utf8');
    sock.on('data', (data: string) => {
      buf += data;
      let nl: number;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        if (Buffer.byteLength(line) > LINE_CAP) {
          send(sock, { op: 'refused', why: `a line over ${LINE_CAP} bytes` });
          drop(sock);
          buf = '';
          return;
        }
        served.add(sock);
        handle(sock, line);
        if (retiring.has(sock)) {
          // Replaced while it was read: this request is its last (B2).
          sock.removeAllListeners('data');
          if ((inFlight.get(sock) ?? 0) === 0) {
            retiring.delete(sock);
            sock.destroySoon();
          }
          return;
        }
      }
      if (Buffer.byteLength(buf) > LINE_CAP) {
        send(sock, { op: 'refused', why: `a line over ${LINE_CAP} bytes` });
        buf = '';
        drop(sock);
      }
    });
    sock.on('error', () => {});
    sock.on('close', () => {
      if (client === sock) client = null;
      inFlight.delete(sock);
      retiring.delete(sock);
      served.delete(sock);
    });
  });

  return new Promise((resolve) => {
    let done = false;
    const finish = (code: number | null, signal: string | null): void => {
      if (done) return;
      done = true;
      for (const t of timers) clearTimeout(t);
      // Early: claude ended by itself (no Stop asked) inside its first window; said: its first error lines (A24).
      const exit = { code, signal, at: new Date().toISOString(), early: state !== 'stopping' && early.early(), said: early.lines() };
      writeFileSync(files.exit, `${JSON.stringify(exit)}\n`, { mode: 0o600 });
      rmSync(files.run, { force: true });
      if (cfg.listen === 'unix') rmSync(files.socket, { force: true });
      if (client !== null) client.destroy();
      server.close(() => resolve(code));
    };
    child.on('exit', (code, signal) => finish(code, signal));
    child.on('error', (e) => {
      appendFileSync(files.err, `spawn failed: ${e.message}\n`);
      finish(null, null);
    });

    const ready = (endpoint: Endpoint): void => {
      if (done) return;
      const started = psStart(process.pid) ?? '';
      const claudePid = child.pid ?? 0;
      run = { pid: process.pid, started, claudePid, claudeStarted: psStart(claudePid) ?? '', session, checkout: cfg.checkout, claudePath: cfg.claudePath, endpoint, at: since };
      writeRunFile(files.run, run);
    };
    if (cfg.listen === 'unix') {
      rmSync(files.socket, { force: true });
      // The socket is made under a umask that leaves it 0600, then chmod'ed to be sure.
      const old = process.umask(0o177);
      server.listen(files.socket, () => {
        process.umask(old);
        chmodSync(files.socket, 0o600);
        ready({ socket: files.socket });
      });
    } else {
      server.listen(0, '127.0.0.1', () => ready({ port: (server.address() as net.AddressInfo).port }));
    }
    server.on('error', (e) => {
      appendFileSync(files.err, `listen failed: ${e.message}\n`);
      stop();
    });
  });
}
