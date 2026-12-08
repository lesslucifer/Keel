// E-APPWORK's e2e world (the epic plan's e2e-plan): the items world (e2e/items-world.ts: the sign world - a temp keel
// project with an epic, a work unit and a task in folders of their own, the real keel and git - with the real
// scripts/router-app.sh in its main checkout) plus the real scripts/router-worker.sh, whose watchdog facts hook is run
// once, as the router's watchdog runs it every 5 minutes, against a fake claude listing the router and two workers:
//  - e-a-w1, busy in the work unit's folder: its transcript's last assistant record carries a usage (its context) and a
//    SendMessage to the router (its last report), its run dir (name and session files, as spawn writes
//    them; E-APPWORK.W1's run_of matches both) a brief whose first heading is its task;
//  - e-a-task, waiting on a permission prompt in the task's folder, with a session claude attach takes.
// The facts write worker/<name> (and, from E-APPWORK.W1, worker/<name>/report) through router-app.sh set, as on the
// owner's machine. A router item put with a diff link on the work unit's branch ties to e-a-w1. Nothing here starts a
// session: the fake claude only lists.

import { chmodSync, copyFileSync, mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeItemsWorld, type ItemsWorld } from './items-world.ts';
import { UNIT, TASK } from './sign-world.ts';
import { onPath } from './world.ts';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export const ROUTER = 'keel-w2';
export const BUSY = Object.freeze({ name: 'e-a-w1', session: '1a2b3c4d-0000-4000-8000-00000000000a', task: 'Brief: E-A.W1 builder', context: 184_000, report: 'W1 built: tests green, result written.' });
export const WAITING = Object.freeze({ name: 'e-a-task', session: '5e6f7a8b-0000-4000-8000-00000000000b', waiting: 'permission prompt' });
export const TIED_TITLE = 'W1 builds: the items screen';

export interface WorkWorld extends ItemsWorld {
  /** The fake claude's folder: put first on the facts run's PATH and named by ROUTER_CLAUDE. */
  claude: string;
  /** Run the watchdog's facts hook once (scripts/router-worker.sh watchdog facts <router>); its stdout, the block the router reads. */
  facts(): string;
  /** The store started, the two workers listed with their transcripts and run dirs, one facts run, the tied item put. */
  seedWork(): void;
}

/** One transcript line, as Claude Code writes it. */
const record = (o: Record<string, unknown>) => JSON.stringify({ isSidechain: false, timestamp: new Date().toISOString(), ...o });

export function makeWorkWorld(tag = 'appwork'): WorkWorld {
  const w = makeItemsWorld(tag);
  try {
    const script = path.join(w.project, 'scripts', 'router-worker.sh');
    copyFileSync(path.join(REPO, 'scripts', 'router-worker.sh'), script);
    chmodSync(script, 0o755);
    writeFileSync(path.join(w.root, 'ignore'), '.router/\nscripts/router-app.sh\nscripts/router-worker.sh\nnormal-ran.txt\nreview-ran.txt\n');
    // E-APPBUILD.W9: router-worker.sh reads no worker while core.hooksPath is anything but Keel's <git dir>/keel-hooks
    // (hooks_ok, E-SANDBOXCLEAN.W1): its facts said only so, and no worker/<name> value was written. The world's
    // hooks move there, still empty of Keel's own (keel is not on the facts run's PATH, so they are not compared).
    const keelHooks = path.join(w.project, '.git', 'keel-hooks');
    mkdirSync(keelHooks, { recursive: true });
    w.gitIn(w.project, 'config', 'core.hooksPath', keelHooks);
    const state = path.join(w.root, 'claude-state');
    mkdirSync(state, { recursive: true });
    const claude = path.join(w.root, 'claude-bin', 'claude');
    mkdirSync(path.dirname(claude), { recursive: true });
    // Lists the sessions only; any other call does nothing and says so.
    writeFileSync(claude, `#!/bin/sh\ncase "$1" in\n  agents) cat '${state}/sessions.json'; exit 0;;\n  *) echo "fake claude: $*" >&2; exit 0;;\nesac\n`);
    chmodSync(claude, 0o755);
    const env = { PATH: [path.dirname(w.git), path.dirname(onPath('jq')), '/usr/bin', '/bin'].join(':'), HOME: w.root, LANG: 'C', ROUTER_CLAUDE: claude };
    const facts = (): string => execFileSync(script, ['watchdog', 'facts', ROUTER], { cwd: w.project, encoding: 'utf8', env });

    const transcript = (session: string, lines: string[], quietMin: number) => {
      const dir = path.join(w.root, '.claude', 'projects', '-appwork');
      mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `${session}.jsonl`);
      writeFileSync(file, `${lines.join('\n')}\n`);
      const at = new Date(Date.now() - quietMin * 60000);
      utimesSync(file, at, at);
    };
    const runDir = (name: string, session: string, folder: string, branch: string, brief: string) => {
      const dir = path.join(w.project, '.router', 'runs', `${name}-20261202100000-1-spawn`);
      mkdirSync(dir, { recursive: true });
      writeFileSync(path.join(dir, 'brief.md'), brief);
      writeFileSync(path.join(dir, 'name'), `${name}\n`);
      writeFileSync(path.join(dir, 'session'), `${session}\n`);
      writeFileSync(path.join(dir, 'worktree'), `${folder}\n`);
      writeFileSync(path.join(dir, 'branch'), `${branch}\n`);
    };

    const seedWork = () => {
      w.router('start', ROUTER);
      transcript(
        BUSY.session,
        [
          record({ type: 'user', message: { role: 'user', content: 'go' } }),
          record({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'SendMessage', input: { to: ROUTER, summary: BUSY.report, message: `${BUSY.report} The rest of the report.` } }], usage: { input_tokens: 4_000, cache_creation_input_tokens: 20_000, cache_read_input_tokens: 160_000, output_tokens: 300 } } }),
        ],
        2,
      );
      transcript(WAITING.session, [record({ type: 'user', message: { role: 'user', content: 'go' } })], 1);
      runDir(BUSY.name, BUSY.session, w.folders.unit, UNIT.branch, `# ${BUSY.task}\n\nBuild W1.\n`);
      runDir(WAITING.name, WAITING.session, w.folders.task, TASK.branch, '# Brief: E-A.W1 probe task\n\nProbe it.\n');
      writeFileSync(
        path.join(state, 'sessions.json'),
        JSON.stringify([
          { id: 'r100', sessionId: 'r100-0000-4000-8000-000000000000', name: ROUTER, cwd: w.project, kind: 'background', status: 'idle' },
          { id: BUSY.session.slice(0, 8), sessionId: BUSY.session, name: BUSY.name, cwd: w.folders.unit, kind: 'background', status: 'busy' },
          { id: WAITING.session.slice(0, 8), sessionId: WAITING.session, name: WAITING.name, cwd: w.folders.task, kind: 'background', status: 'waiting', waitingFor: WAITING.waiting },
        ]),
      );
      facts();
      // item/v2 (E-APPHIST.W1): the diff link on the busy worker's branch is what ties the item to e-a-w1 (workers.ts
      // tiedTo), the same tie as before; a notice needs no parent.
      w.put({
        schema: 'item/v2',
        code: 'e-a-w1-build',
        type: 'notice',
        name: TIED_TITLE,
        description: ['Its worker builds it.'],
        status: 'building',
        badges: [],
        links: [{ label: 'Changes', kind: 'diff', branch: UNIT.branch }],
        actions: [],
        'needs-user': false,
      });
      w.router('sync', 'end');
    };
    return Object.assign(w, { claude, facts, seedWork });
  } catch (e) {
    w.close();
    throw e;
  }
}
