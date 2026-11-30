// The owner's probe of the router's host (E-APPLIVE.W2 plan, details.probe). Run with node (24 strips
// the types), never by keel check's test glob. It imports the real host and client and speaks to the host
// on its unix socket <app-dir>/router/<project key>/r.sock, exactly as the app will. Each subcommand
// appends one line to <app-dir>/probe-evidence.txt: time, step, command, PASS or FAIL, and the facts it read.
//
//   start --claude <path> [--name <n>]   start the host and claude in the checkout
//   status                               the host's state, session, the store's item ids, out.jsonl's lines
//   say <text>                           a free text through the answer path's checks (the probe's own op)
//   stop                                 stop the host; PASS when gone within 15 s, socket and run file removed
//   find                                 routers started outside the app, by pid and start time
//   stop-outside <pid>                   asks y/n on the terminal, then TERM and KILL
// Every subcommand takes --checkout <dir> (default ~/keel-applive-probe/clone), --app-dir <dir> (default
// ~/keel-applive-probe/app) and --step <P#> (the step it records). The tests add --tcp and set
// KEEL_PROBE_PS=refused (a worker's sandbox refuses ps); the owner uses neither.

import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { routerFiles, routerFolder } from '../src/main/router/args.ts';
import { readExit, request, routerStatus, startRouter, stopRouter } from '../src/main/router/client.ts';
import { findOutside, stopOutside } from '../src/main/router/outside.ts';
import { liveRun, pidAlive, psStart, readRunFile, type StartOf } from '../src/main/router/run-file.ts';

const HOST = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'main', 'router', 'host-main.ts');
const testPs = process.env.KEEL_PROBE_PS === 'refused';
const startOf: StartOf = testPs ? (pid) => (pidAlive(pid) ? (psStart(pid) ?? '') : null) : psStart;

interface Opts {
  cmd: string;
  rest: string[];
  checkout: string;
  appDir: string;
  claude?: string;
  name?: string;
  step: string;
  tcp: boolean;
}

function parse(argv: string[]): Opts {
  const home = os.homedir();
  const o: Opts = { cmd: argv[0] ?? '', rest: [], checkout: path.join(home, 'keel-applive-probe', 'clone'), appDir: path.join(home, 'keel-applive-probe', 'app'), step: '-', tcp: false };
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i] as string;
    const next = (): string => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} takes a value`);
      return v;
    };
    if (a === '--checkout') o.checkout = next();
    else if (a === '--app-dir') o.appDir = next();
    else if (a === '--claude') o.claude = next();
    else if (a === '--name') o.name = next();
    else if (a === '--step') o.step = next();
    else if (a === '--tcp') o.tcp = true;
    else o.rest.push(a);
  }
  return o;
}

/** ps's line for a pid (the owner's machine), or why it could not be read. */
function psArgs(pid: number): string {
  if (testPs) return 'ps refused (test)';
  try {
    return execFileSync('/bin/ps', ['-o', 'pid=,ppid=,lstart=,args=', '-p', String(pid)], { encoding: 'utf8', env: { LC_ALL: 'C', PATH: '/usr/bin:/bin' }, timeout: 5000 }).trim() || 'gone';
  } catch {
    return 'gone';
  }
}

function itemIds(checkout: string): string[] {
  try {
    const s = JSON.parse(readFileSync(path.join(checkout, '.router', 'app', 'state.json'), 'utf8')) as { items?: Record<string, unknown> };
    return Object.keys(s.items ?? {}).sort();
  } catch {
    return [];
  }
}

function outLines(folder: string): number {
  const f = routerFiles(folder);
  let n = 0;
  for (const file of [f.outOld, f.out]) if (existsSync(file)) n += readFileSync(file, 'utf8').split('\n').filter((l) => l !== '').length;
  return n;
}

const ask = (q: string): Promise<boolean> => new Promise((resolve) => {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  rl.question(q, (a) => {
    rl.close();
    resolve(a.trim().toLowerCase() === 'y');
  });
});

async function main(): Promise<number> {
  const o = parse(process.argv.slice(2));
  mkdirSync(o.appDir, { recursive: true, mode: 0o700 });
  const checkout = existsSync(o.checkout) ? realpathSync(o.checkout) : o.checkout;
  const folder = routerFolder(o.appDir, checkout);
  const evidence = path.join(o.appDir, 'probe-evidence.txt');
  const record = (pass: boolean, facts: Record<string, unknown>): number => {
    const line = [new Date().toISOString(), o.step, [o.cmd, ...o.rest].join(' '), pass ? 'PASS' : 'FAIL', JSON.stringify(facts)].join('\t');
    appendFileSync(evidence, `${line}\n`);
    console.log(line);
    return pass ? 0 : 1;
  };

  switch (o.cmd) {
    case 'start': {
      if (o.claude === undefined) return record(false, { why: 'start takes --claude <path>' });
      const r = await startRouter({
        folder, checkout, claudePath: o.claude, env: process.env, hostCommand: [process.execPath, HOST],
        listen: o.tcp ? 'tcp' : 'unix', probe: true, startOf, ...(o.name !== undefined ? { name: o.name } : {}),
      });
      if (!r.ok) return record(false, { why: r.why });
      return record(true, { hostPid: r.run.pid, claudePid: r.run.claudePid, claude: psArgs(r.run.claudePid), host: psArgs(r.run.pid), endpoint: r.run.endpoint });
    }
    case 'status': {
      const s = await routerStatus(folder, startOf);
      const facts: Record<string, unknown> = { state: s.state, items: itemIds(checkout), outLines: outLines(folder) };
      if (s.state === 'running') Object.assign(facts, { hostPid: s.run.pid, claudePid: s.run.claudePid, session: s.reply.session, since: s.reply.since, lastOutputAt: s.reply.lastOutputAt, claude: psArgs(s.run.claudePid) });
      if (s.state === 'lost') Object.assign(facts, { hostPid: s.run.pid, why: s.why });
      if (s.state === 'stopped') Object.assign(facts, { exit: s.exit });
      return record(s.state === 'running', facts);
    }
    case 'say': {
      const text = o.rest.join(' ');
      const run = liveRun(routerFiles(folder).run, startOf);
      if (run === null) return record(false, { why: 'the router is not running' });
      try {
        const reply = await request(run.endpoint, { op: 'say', text });
        return record(reply.op === 'status', reply.op === 'status' ? { session: reply.session, items: itemIds(checkout) } : { why: reply.why });
      } catch (e) {
        return record(false, { why: (e as Error).message });
      }
    }
    case 'stop': {
      const before = readRunFile(routerFiles(folder).run);
      const t0 = Date.now();
      const r = await stopRouter(folder, 16_000, startOf);
      const files = routerFiles(folder);
      const facts = { seconds: (Date.now() - t0) / 1000, exit: readExit(folder), socket: existsSync(files.socket), runFile: existsSync(files.run), claude: before === null ? null : psArgs(before.claudePid), outLines: outLines(folder) };
      return record(r.ok && Date.now() - t0 <= 15_000 && !facts.socket && !facts.runFile, r.ok ? facts : { ...facts, why: r.why });
    }
    case 'find': {
      const own = readRunFile(routerFiles(folder).run);
      const found = findOutside(checkout, own === null ? [] : [own.claudePid]);
      return record(true, { outside: found });
    }
    case 'stop-outside': {
      const pid = Number(o.rest[0]);
      const started = startOf(pid);
      if (!Number.isInteger(pid) || started === null) return record(false, { why: `no process ${o.rest[0] ?? ''}` });
      const r = await stopOutside(pid, started, () => ask(`Stop the router ${pid}, started ${started}? [y/n] `), 5000, startOf);
      return record(r.ok, { pid, started, ...(r.ok ? {} : { why: r.why }) });
    }
    default:
      console.error('usage: router-probe.ts start|status|say|stop|find|stop-outside [--checkout d] [--app-dir d] [--step P#] ...');
      return 2;
  }
}

process.exitCode = await main();
