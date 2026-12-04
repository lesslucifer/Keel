// E-APPRUN.W3's run press (live/act.ts): an entry of main's committed list built in its dir, and its worktrees
// kind enforced — an `app` entry in a worktree that carries the app opens the run terminal; one without it
// opens nothing (review round 1, finding 9). A hand-built view, a temp folder, an injected command seam.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { act, type ActParts, type TerminalRunAsk } from '../../src/main/live/act.ts';
import { emptyView } from '../../src/main/reader/view.ts';
import type { LiveItem, LiveRow, View } from '../../src/shared/contract.ts';
import type { RunEntry } from '../../src/main/run/values.ts';
import { tempDir } from '../support/fs.ts';

const TIP = 'a'.repeat(40);
const ENTRY: RunEntry = { id: 'app-e2e', label: "Run the app's e2e", argv: ['pnpm', 'e2e'], dir: 'app', worktrees: 'app', why: 'The e2e.', limit: 30 };

function world(t: { after: (fn: () => void) => void }, carries: boolean) {
  const dir = tempDir(t, 'run-kind');
  const main = path.join(dir, 'main');
  const wt = path.join(dir, 'wt');
  mkdirSync(main, { recursive: true });
  mkdirSync(wt, { recursive: true });
  if (carries) mkdirSync(path.join(wt, 'app'));
  const item: LiveItem = {
    schema: 'item/v2',
    code: 'run-it',
    type: 'step',
    name: 'Run it',
    description: [],
    status: 'building',
    badges: [],
    links: [],
    actions: [{ id: 'go', label: 'Run', level: 'predefined', kind: 'run', run: 'app-e2e', branch: 'main', tip: TIP }],
    'needs-user': false,
  };
  const row: LiveRow = { id: 'run-it', depth: 0, top: 'run-it', n: 1, at: '2026-12-04T00:00:00Z', item, problem: null, acts: [], waits: false };
  const view: View = { ...emptyView(), project: { id: 'p1', name: 'p' }, live: { present: true, catchingUp: null, rows: [row], problems: [], waiting: 0 } };
  const started: TerminalRunAsk[] = [];
  const parts: ActParts = {
    view: () => view,
    main: async () => main,
    worktrees: async () => [main, wt],
    run: async () => ({ done: false, why: 'not here' }),
    terminal: async () => ({ done: true }),
    answer: async () => ({ done: false, why: 'no router' }),
    open: async () => ({ done: true }),
    command: (req) => {
      started.push(req);
      return { done: true };
    },
    folderOf: async () => wt,
    headOf: async () => TIP,
    runsOf: async () => [ENTRY],
  };
  return { parts, started, wt };
}

test('a run press builds the entry\'s argv in its dir of the branch\'s worktree and opens the run terminal', async (t) => {
  const w = world(t, true);
  assert.deepEqual(await act(w.parts, { item: 'run-it', action: 'go' }), { done: true });
  const req = w.started[0] as TerminalRunAsk;
  assert.deepEqual([req.kind, req.folder, req.program, req.args, req.limitMin], ['run', path.join(w.wt, 'app'), 'pnpm', ['e2e'], 30]);
});

test('an app entry in a worktree that does not carry the app opens nothing and says why', async (t) => {
  const w = world(t, false);
  const r = await act(w.parts, { item: 'run-it', action: 'go' });
  assert.equal(r.done, false);
  assert.match(r.done === false ? r.why : '', /carries the app/);
  assert.equal(w.started.length, 0);
});
