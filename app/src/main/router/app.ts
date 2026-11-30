// The app's router (E-APPLIVE.W2): what the five router requests do for the listed project. Status reads
// the run file and, when the host lives, asks it (the app reconnects by itself this way at launch); it
// also lists routers started outside the app. Start is refused while any router runs, ours or one
// outside the app. Stop and Stop the outside router ask the owner first. An answer goes only to a host
// that runs; nothing is queued.

import { realpath } from 'node:fs/promises';
import { routerFolder } from './args.ts';
import { answerRouter, request, routerStatus, startRouter, stopRouter } from './client.ts';
import { findOutside, stopOutside, lsofCwd, psList, type CwdOf, type PsList } from './outside.ts';
import { liveRun, psStart, readRunFile, type StartOf } from './run-file.ts';
import { routerFiles } from './args.ts';
import type { Change } from '../../shared/contract.ts';
import type { RouterInfo } from '../../shared/contract.ts';

export interface RouterAppParts {
  appDir: string;
  /** The usable claude, or why not. */
  claude(): Promise<string | { why: string }>;
  /** The router's environment before the marker (the owner's login-shell environment). */
  env(): Record<string, string | undefined>;
  /** How to run the host: the app runs its own binary as node on the built router-host.cjs. */
  hostCommand: readonly string[];
  hostEnv?: Record<string, string>;
  /** A yes/no dialog: true on yes. */
  confirm(message: string, detail: string): Promise<boolean>;
  /** Tests only: loopback TCP, a start-time reader, ps and lsof, and short waits. */
  listen?: 'unix' | 'tcp';
  startOf?: StartOf;
  ps?: PsList;
  cwdOf?: CwdOf;
  stopWaitMs?: number;
  killWaitMs?: number;
}

const DONE: Change = Object.freeze({ done: true });
const notDone = (why: string): Change => ({ done: false, why });

export class RouterApp {
  readonly #p: RouterAppParts;
  constructor(parts: RouterAppParts) {
    this.#p = parts;
  }

  #startOf(): StartOf {
    return this.#p.startOf ?? psStart;
  }

  async #where(checkout: string): Promise<{ real: string; folder: string }> {
    const real = await realpath(checkout);
    return { real, folder: routerFolder(this.#p.appDir, real) };
  }

  #outside(real: string, folder: string) {
    const own = readRunFile(routerFiles(folder).run);
    try {
      return findOutside(real, own === null ? [] : [own.claudePid], this.#p.ps ?? psList, this.#p.cwdOf ?? lsofCwd).map((o) => ({ pid: o.pid, started: o.started }));
    } catch {
      return [];
    }
  }

  async status(checkout: string): Promise<RouterInfo> {
    const { real, folder } = await this.#where(checkout);
    const outside = this.#outside(real, folder);
    const s = await routerStatus(folder, this.#startOf());
    switch (s.state) {
      case 'running':
        return { state: 'running', since: s.reply.since, session: s.reply.session, outside };
      case 'lost':
        return { state: 'lost', since: s.run.at, why: s.why, outside };
      case 'stopped':
        return { state: 'stopped', at: s.exit.at, code: s.exit.code, signal: s.exit.signal, outside };
      default:
        return { state: 'not-running', outside };
    }
  }

  async start(checkout: string): Promise<Change> {
    const { real, folder } = await this.#where(checkout);
    if (this.#outside(real, folder).length > 0) return notDone('a router started outside the app is running: stop it first');
    const claude = await this.#p.claude();
    if (typeof claude !== 'string') return notDone(claude.why);
    const r = await startRouter({
      folder, checkout: real, claudePath: claude, env: this.#p.env(), hostCommand: this.#p.hostCommand,
      ...(this.#p.hostEnv !== undefined ? { hostEnv: this.#p.hostEnv } : {}),
      listen: this.#p.listen ?? 'unix', startOf: this.#startOf(),
      ...(this.#p.stopWaitMs !== undefined ? { stopWaitMs: this.#p.stopWaitMs } : {}),
      ...(this.#p.killWaitMs !== undefined ? { killWaitMs: this.#p.killWaitMs } : {}),
    });
    return r.ok ? DONE : notDone(r.why);
  }

  async stop(checkout: string): Promise<Change> {
    const { folder } = await this.#where(checkout);
    const run = liveRun(routerFiles(folder).run, this.#startOf());
    if (run === null) return notDone('the router is not running');
    if (!(await this.#p.confirm('Stop the router?', 'Its input is closed; it is ended after 10 s if it has not stopped, and killed 5 s later. Items it put stay.'))) return notDone('cancelled');
    try {
      await request(run.endpoint, { op: 'status' }, 2000);
    } catch {
      // Lost: the host cannot be reached, so it is ended by signal; claude ends when its input closes.
      try {
        process.kill(run.pid, 'SIGTERM');
      } catch (e) {
        return notDone((e as Error).message);
      }
      return DONE;
    }
    const r = await stopRouter(folder, 16_000, this.#startOf());
    return r.ok ? DONE : notDone(r.why ?? 'the router did not stop');
  }

  async stopOutside(checkout: string): Promise<Change> {
    const { real, folder } = await this.#where(checkout);
    const found = this.#outside(real, folder);
    if (found.length === 0) return notDone('no router started outside the app is running');
    const names = found.map((o) => `pid ${o.pid}, started ${o.started}`).join('; ');
    let asked = false;
    const confirm = async (): Promise<boolean> => {
      if (asked) return true;
      asked = true;
      return this.#p.confirm(`Stop the router started outside the app?`, `${names}. It is ended by TERM, and killed 5 s later if it is still running. Its terminal session ends.`);
    };
    for (const o of found) {
      const r = await stopOutside(o.pid, o.started, confirm, this.#p.killWaitMs ?? 5000, this.#p.ps === undefined ? psStart : startedFrom(this.#p.ps));
      if (!r.ok) return notDone(r.why ?? 'it did not stop');
    }
    return DONE;
  }

  async answer(checkout: string, a: { item: string; action: string; kind: string; value: string }): Promise<Change> {
    const { folder } = await this.#where(checkout);
    const ans = a.kind === 'choice' ? { item: a.item, action: a.action, choice: a.value } : { item: a.item, action: a.action, text: a.value };
    const r = await answerRouter(folder, ans, this.#startOf());
    return r.ok ? DONE : notDone(r.why);
  }
}

/** A start-time reader from an injected ps listing (tests): the pid's start time while ps lists it. */
function startedFrom(ps: PsList): StartOf {
  return (pid) => {
    const line = ps().split('\n').find((l) => l.trim().startsWith(`${pid} `));
    const m = line === undefined ? null : /^\s*\d+\s+(\w{3} \w{3} [ \d]\d \d\d:\d\d:\d\d \d{4})/.exec(line);
    return m === null ? null : (m[1] as string).replace(/\s+/g, ' ');
  };
}
