// The fake bridge's fixtures: named scenarios the browser mode picks with ?state=, and the tests draw
// from. Each state has the contract's shapes (test-window/unit/fixtures.test.ts) and paths shaped like
// a real Mac's. Never part of the shipped page: only browser.tsx and the window's tests import fake/.

import type { AppState, GitFacts, HistoryItem, HistoryRow, Item, RouterInfo, Run, Terminal, Tool, ToolState, Unit, View } from '../../shared/contract.ts';
import { actionRunCode, itemRunCode, runCode } from '../../shared/run.ts';
import { WINDOW_BUILD } from '../build.ts';
import { countsOf, itemId, itemsOf } from '../../shared/items.ts';
import { buildLive, emptyLive, type Leveller } from '../../shared/live.ts';

export const SCENARIO_NAMES = Object.freeze(['one-project', 'no-project', 'tool-missing', 'path-fallback', 'refusing', 'failing', 'slow', 'long-values', 'build-mismatch'] as const);
export type ScenarioName = (typeof SCENARIO_NAMES)[number];

export interface Scenario {
  /** What state.get answers first. */
  state: AppState;
  /** 'answer' runs each request; 'refuse' refuses every request (state.get too); 'fail' reads state and fails every other request. */
  answers: 'answer' | 'refuse' | 'fail';
  /** How long each answer waits, in ms. */
  delayMs: number;
  /** What waiting.get answers. */
  view: View;
}

/** Where each tool sits on the fixture PATH; Settings > Choose picks the CHOSEN one. */
export const ON_PATH: Record<Tool, string> = { keel: '/opt/homebrew/bin/keel', git: '/opt/homebrew/bin/git', claude: '/Users/you/.local/bin/claude' };
export const CHOSEN: Record<Tool, string> = { keel: '/Users/you/.cargo/bin/keel', git: '/usr/bin/git', claude: '/opt/homebrew/bin/claude' };

/** The project Add adds in a browser, where there is no folder dialog. */
export const NEXT_PROJECT = Object.freeze({ id: 'p7e3a91c4', path: '/Users/you/code/keel', name: 'keel' });

const LOGIN_PATH = ['/opt/homebrew/bin', '/opt/homebrew/sbin', '/Users/you/.local/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'];
const FALLBACK_PATH = ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'];

const onPath = (tool: Tool): ToolState => ({ path: ON_PATH[tool], source: 'path', problem: null });

function base(): AppState {
  return {
    version: '0.1.0',
    build: WINDOW_BUILD,
    secondLaunch: null,
    packaged: true,
    path: { entries: [...LOGIN_PATH], source: 'login-shell', reason: null },
    tools: { keel: onPath('keel'), git: onPath('git'), claude: onPath('claude') },
    projects: [{ id: 'p0a1b2c3d', path: '/Users/you/code/keel', name: 'keel' }],
  };
}

const with_ = (change: (s: AppState) => void): AppState => {
  const s = base();
  change(s);
  return s;
};

// ---- The waiting view (waiting.get): named views the tests draw from; each scenario carries one. ----

export const VIEW_NAMES = Object.freeze(['live', 'every-kind', 'nothing-waits', 'no-run', 'not-heard', 'after-restart', 'focus', 'items', 'items-catching-up', 'empty-store', 'focus-item', 'graph', 'graph-long', 'graph-empty', 'notices-many', 'notices-empty', 'popup-epic', 'popup-sign', 'popup-failed', 'popup-waived', 'popup-commit', 'popup-line', 'popup-running', 'popup-gone', 'popup-broken', 'popup-question', 'popup-long', 'terminals', 'terminals-empty', 'terminals-long'] as const);
export type ViewName = (typeof VIEW_NAMES)[number];

/** E-APPBUILD.W7: the bottom pane's fixture - its shells and Attach sessions (terminal.get) and its runs (run.get). */
export interface TerminalFixture {
  terminals: Terminal[];
  runs: Run[];
}

const SAND_RUN: Run = {
  id: '501',
  project: 'p0a1b2c3d',
  item: 'E-SANDTRIM.W2',
  branch: 'wu/E-SANDTRIM/w2-trim',
  kind: 'sign',
  line: 'keel mr confirm wu 0f1e2d3c4b5a --as vuluu',
  folder: '/Users/you/code/keel',
  startedAt: '2026-12-07T09:09:00+07:00',
  endedAt: null,
  state: 'running',
  code: null,
  output: 'keel verify-dod…\n',
  cut: false,
  note: '',
  needsInput: false,
  view: true,
};
const SHELL_TAB: Terminal = { tab: 601, kind: 'shell', label: 'Shell keel', ended: false, opened: '2026-12-07T09:10:00+07:00' };
const ATTACH_TAB: Terminal = { tab: 602, kind: 'attach', label: 'Attach Keel-SAND-trim', ended: false, opened: '2026-12-07T09:11:00+07:00' };
const LONG_WORKER = 'Keel-SAND-trim-and-the-design-system-and-window-parts-rework-with-a-very-long-name';

/** The three terminal views of the browser mode (?view=): three kinds in order, none, and a long name that wraps. */
export const TERMINAL_VIEWS: Readonly<Record<'terminals' | 'terminals-empty' | 'terminals-long', TerminalFixture>> = Object.freeze({
  terminals: { terminals: [SHELL_TAB, ATTACH_TAB], runs: [SAND_RUN] },
  'terminals-empty': { terminals: [], runs: [] },
  'terminals-long': { terminals: [SHELL_TAB, { ...ATTACH_TAB, tab: 603, label: `Attach ${LONG_WORKER}` }], runs: [{ ...SAND_RUN, item: LONG_WORKER }] },
});

const RUN = 'keel-1c.20261122-083000.4242';
const EPIC_TIP = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
const WU_TIP = '0f1e2d3c4b5a69788796a5b4c3d2e1f001234567';
const MAIN_TIP = '9a8b7c6d5e4f30211203f4e5d6c7b8a998765432';

const NO_COUNTS = Object.freeze({ yours: 0, notYours: 0, sent: 0 });

/** `v` with its list drawn by the main part's own rules (src/shared/items.ts), `sent` the ids marked sent. */
export function withItems(v: View, sent: readonly string[] = []): View {
  v.items = itemsOf({ git: v.git, router: v.router, sent: new Set(sent) });
  v.counts = countsOf(v.items);
  return v;
}

function liveView(): View {
  return withItems({
    project: { id: 'p0a1b2c3d', name: 'keel' },
    git: {
      branches: [
        { name: 'main', tip: MAIN_TIP, upstream: 'origin/main', remote: 'origin', ahead: 1, behind: 0, gone: false },
        { name: 'epic/E-APPLIST', tip: EPIC_TIP, upstream: null, ahead: 0, behind: 0, gone: false },
        { name: 'wu/E-APPLIST/w5-reader-watcher', tip: WU_TIP, upstream: null, ahead: 0, behind: 0, gone: false },
      ],
      notes: { mr: [], cr: [WU_TIP], dod: [] },
      merged: { main: [], 'epic/E-APPLIST': [] },
      worktrees: [
        { path: '/Users/you/code/keel', branch: 'main', tip: MAIN_TIP },
        { path: '/Users/you/code/keel-w5', branch: 'wu/E-APPLIST/w5-reader-watcher', tip: WU_TIP },
      ],
      open: { epics: ['epic/E-APPLIST'], units: ['wu/E-APPLIST/w5-reader-watcher'], tasks: [] },
      reviews: { [WU_TIP]: { verdict: 'PASS', blockers: 0, importants: 0 } },
      times: { [MAIN_TIP]: '2026-11-22T08:30:00+08:00', [EPIC_TIP]: '2026-11-22T08:10:00+08:00', [WU_TIP]: '2026-11-22T08:41:00+08:00' },
      problem: null,
    },
    router: {
      run: RUN,
      n: 42,
      values: {
        router: { name: 'keel-1c', state: 'busy', workers: 1 },
        'wu/E-APPLIST.W5/stage': { stage: 'in review', tip: '0f1e2d3' },
        'worker/e-applist-w5': { state: 'busy', branch: 'wu/E-APPLIST/w5-reader-watcher', tip: '0f1e2d3', dirty: 0, active: '2026-11-22T08:41:00Z' },
        'worker/e-appbuild-w3': { state: 'busy', branch: 'wu/E-APPBUILD/w3-board', tip: '3c4b5a6', dirty: 1, active: '2026-11-22T08:44:00Z' },
        'worker/e-keelfix-w1': { state: 'busy', session: 'c8d2f3e5-6a71-4b2c-8d4e-3f2a11234567', branch: 'wu/E-KEELFIX/w1-gate', tip: '4b5a697', dirty: 0, active: '2026-11-22T08:42:00Z' },
        'question/merge-order': { headline: 'Merge W5 before W6?', lines: ['W6 builds on W5.'], wu: 'E-APPLIST.W5' },
      },
      heard: true,
      lastAt: '2026-11-22T08:45:00+08:00',
      problem: null,
    },
    alerts: [
      { n: 40, at: '2026-11-22T08:40:00+08:00', headline: 'Plan to read: E-APPLIST.W5', lines: ['The plan is committed.'], wu: 'E-APPLIST.W5', link: 'keel://wu/E-APPLIST.W5', shown: true },
      { n: 41, at: '2026-11-22T08:44:00+08:00', headline: 'Question: merge order', lines: ['Merge W5 before W6?'], wu: null, link: null, shown: false },
    ],
    focus: null,
    scheme: 'Keel',
    readAt: '2026-11-22T08:45:01+08:00',
    changedAt: '2026-11-22T08:44:01+08:00',
    items: [],
    counts: { ...NO_COUNTS },
    live: buildLive(boardStore(), null, fixtureFloor),
  });
}

// Every kind at once: one more epic, four more work units, a task, a worker waiting, a sent plan.
const EPIC2_TIP = 'b2c3d4e5f60718293a4b5c6d7e8f901234567891';
const W6_TIP = '1e2d3c4b5a69788796a5b4c3d2e1f00123456789';
const W8_TIP = '2d3c4b5a69788796a5b4c3d2e1f0012345678901';
const W9_TIP = '3c4b5a69788796a5b4c3d2e1f001234567890123';
const W10_TIP = '4b5a69788796a5b4c3d2e1f00123456789012345';
const TASK_TIP = '5a69788796a5b4c3d2e1f0012345678901234567';

function everyKindView(): View {
  const v = liveView();
  const git = v.git as GitFacts;
  git.branches.find((b) => b.name === 'main')!.ahead = 2;
  git.branches.push(
    { name: 'epic/E-KEELFIX', tip: EPIC2_TIP, upstream: null, ahead: 0, behind: 0, gone: false },
    { name: 'wu/E-APPLIST/w6-list-screens', tip: W6_TIP, upstream: null, ahead: 0, behind: 0, gone: false },
    { name: 'wu/E-APPLIST/w8-window-foundation', tip: W8_TIP, upstream: null, ahead: 0, behind: 0, gone: false },
    { name: 'wu/E-APPLIST/w9-close', tip: W9_TIP, upstream: null, ahead: 0, behind: 0, gone: false },
    { name: 'wu/E-APPLIST/w10-pnpm', tip: W10_TIP, upstream: null, ahead: 0, behind: 0, gone: false },
    { name: 'wu/E-APPLIST/w10-pnpm_lockfile', tip: TASK_TIP, upstream: null, ahead: 0, behind: 0, gone: false },
  );
  git.notes = { mr: [WU_TIP], cr: [EPIC2_TIP, WU_TIP, W6_TIP], dod: [] };
  git.merged = { main: [], 'epic/E-APPLIST': [], 'epic/E-KEELFIX': [], 'wu/E-APPLIST/w10-pnpm': [] };
  // As the reader's openSets lists them from these branches and merged reads.
  git.open = {
    epics: ['epic/E-APPLIST', 'epic/E-KEELFIX'],
    units: ['wu/E-APPLIST/w5-reader-watcher', 'wu/E-APPLIST/w6-list-screens', 'wu/E-APPLIST/w8-window-foundation', 'wu/E-APPLIST/w9-close', 'wu/E-APPLIST/w10-pnpm'],
    tasks: ['wu/E-APPLIST/w10-pnpm_lockfile'],
  };
  git.reviews = {
    [EPIC2_TIP]: { verdict: 'PASS', blockers: 0, importants: 0 },
    [WU_TIP]: { verdict: 'PASS', blockers: 0, importants: 0 },
    [W6_TIP]: { verdict: 'FAIL', blockers: 2, importants: 1 },
  };
  Object.assign(git.times, {
    [EPIC2_TIP]: '2026-11-22T07:50:00+08:00',
    [W6_TIP]: '2026-11-22T08:35:00+08:00',
    [W8_TIP]: '2026-11-22T08:20:00+08:00',
    [W9_TIP]: '2026-11-22T08:05:00+08:00',
    [W10_TIP]: '2026-11-22T08:15:00+08:00',
    [TASK_TIP]: '2026-11-22T08:25:00+08:00',
  });
  Object.assign(v.router.values, {
    'wu/E-APPLIST.W6/stage': { stage: 'in review', tip: '1e2d3c4' },
    'wu/E-APPLIST.W8/stage': { stage: 'plan to read', tip: '2d3c4b5' },
    'wu/E-APPLIST.W9/stage': { stage: 'plan to read', tip: '3c4b5a6' },
    'wu/E-APPLIST.W10/stage': { stage: 'building' },
    'worker/e-applist-w10': { state: 'busy', branch: 'wu/E-APPLIST/w10-pnpm', tip: '4b5a697', dirty: 2, active: '2026-11-22T08:43:00Z' },
    'worker/e-applist-w6-fix': { state: 'waiting', waiting: 'a permission prompt', session: 'b7c1e2d4-5f60-4a1b-9c3d-2e1f00123456', branch: 'wu/E-APPLIST/w6-list-screens', active: '2026-11-22T08:42:00Z' },
  });
  // The W9 plan is marked sent.
  return withItems(v, [itemId('plan', 'E-APPLIST.W9', '3c4b5a6')]);
}

// ---- E-APPLIVE.W3: the router's items, as the design page draws them ----

const W1_FOLDER = '/Users/you/code/keel-w5';
const MAIN_FOLDER = '/Users/you/code/keel';
const RESULT_TIP = WU_TIP;

/** The store the Items views draw (item/v2): an epic with a plan waiting on an answer and a result to sign under it, a pushed-by-the-floor command, and a broken item with a child. */
export function liveStore(): Record<string, unknown> {
  const at = '2026-11-30T14:00:00+07:00';
  const e = (n: number, item: Record<string, unknown>) => ({ n, at, item: { schema: 'item/v2', type: 'notice', description: [], badges: [], links: [], actions: [], 'needs-user': false, ...item } });
  return {
    'e-applive': e(1, {
      code: 'e-applive',
      type: 'epic',
      name: 'E-APPLIVE: the app runs the router',
      status: 'building',
      badges: [{ text: '4 parts', tone: 'neutral' }, { text: 'rule files', tone: 'bad' }, { text: 'epic', tone: 'neutral' }, { text: 'app', tone: 'neutral' }],
      description: ['W1 merged; W2 and W3 in progress.'],
      links: [{ label: 'Epic plan', kind: 'doc', path: 'docs/work/2026-11-30-e-applive-plan.html', tip: EPIC_TIP }, { label: 'Changes', kind: 'diff', branch: 'epic/E-APPLIST' }],
      actions: [{ id: 'push', label: 'Push main', level: 'predefined', kind: 'push' }],
    }),
    'e-applive-w3': e(2, {
      code: 'e-applive-w3',
      type: 'wu',
      parent: 'e-applive',
      name: "W3 plan: the app draws the router's items",
      status: 'to-read',
      badges: [{ text: 'W3', tone: 'info' }, { text: 'plan', tone: 'neutral' }],
      description: ['Six open points, each on a stated default.'],
      links: [{ label: 'Plan', kind: 'doc', path: 'docs/work/2026-11-30-e-applive-w3-plan.html', tip: EPIC_TIP }, { label: 'Issue', kind: 'web', url: 'https://github.com/lesslucifer/Keel/issues' }],
      actions: [{ id: 'answer', label: 'Approve or change', level: 'predefined', kind: 'answer', prompt: 'Approve the W3 plan?', choices: ['Approve', 'Change'], typed: true }],
      'needs-user': true,
      deps: ['e-applive-w1-result'],
    }),
    'e-applive-w1-result': e(3, {
      code: 'e-applive-w1-result',
      type: 'wu',
      parent: 'e-applive',
      name: 'W1 result: sign off, then merge',
      status: 'to-sign',
      badges: [{ text: 'W1', tone: 'info' }, { text: 'result', tone: 'neutral' }],
      description: ['Every check met; nothing left.'],
      links: [{ label: 'Result', kind: 'doc', path: 'docs/work/2026-11-30-e-applive-w1-result.html', tip: RESULT_TIP }],
      actions: [
        { id: 'sign', label: 'Sign off', level: 'predefined', kind: 'sign-off', branch: 'wu/E-APPLIST/w5-reader-watcher', tip: RESULT_TIP },
        { id: 'test', label: 'Run the tests', level: 'needs-review', line: 'cargo test -q router_items', folder: W1_FOLDER, why: 'Check the unit once more before it merges.' },
        { id: 'clean', label: 'Remove the scratch', level: 'needs-review', line: 'git clean -fdx target/applive', folder: MAIN_FOLDER, why: 'It deletes files; read it first.' },
      ],
      'needs-user': true,
    }),
    'e-applive-w2': e(4, {
      code: 'e-applive-w2',
      name: 'W2: the fix is ready',
      status: 'done',
      actions: [{ id: 'push', label: 'Push the branch', level: 'needs-review', line: 'git push origin wu/E-APPLIVE/w2-router', folder: W1_FOLDER, why: 'Share the fix.' }],
    }),
    'w2-probe': e(5, { code: 'w2-probe', name: 'W2 probe', status: 'planning', badges: [{ text: 'x'.repeat(25), tone: 'info' }] }),
    'w2-probe-run': e(6, { code: 'w2-probe-run', parent: 'w2-probe', name: 'W2 probe: run it with the router waiting', status: 'waiting' }),
  };
}

/**
 * The store the board draws (E-APPBUILD.W3): three epics (one with five parts and two workers, one that waits on the owner,
 * one with no part), a work unit and a step whose epic left the store (roots with a problem line), a row that could not be
 * read, and a notice (never a root card). `long` gives every text of the first epic a length that must wrap.
 */
const LONG_EPIC = 'E-APPBUILD: the window is rebuilt from parts, every screen designed before its code and read end to end by the owner';
const LONG_NOTICE = 'A notice with a headline long enough to wrap over several lines inside the pane, never cut and never ending in dots';
const LONG_NOTICE_LINE = `${LONG_NOTICE}. ${LONG_NOTICE}.`;
const LONG_NOTICE_LINK = 'A link label at the cap, forty ch.';

export function boardStore(long = false): Record<string, unknown> {
  const at = '2026-12-06T09:00:00+07:00';
  const e = (n: number, item: Record<string, unknown>) => ({ n, at, item: { schema: 'item/v2', type: 'notice', description: [], badges: [], links: [], actions: [], 'needs-user': false, ...item } });
  const visit = (n: number, when: string, item: Record<string, unknown>) => ({ n, at: when, item: { schema: 'item/v2', type: 'notice', description: [], badges: [], links: [], actions: [], 'needs-user': false, ...item } });
  const diff = (branch: string) => [{ label: 'Changes', kind: 'diff', branch }];
  return {
    'e-appbuild': e(1, {
      code: 'e-appbuild',
      type: 'epic',
      name: long ? LONG_EPIC : 'E-APPBUILD: the app is rebuilt from parts',
      status: 'building',
      badges: long ? [{ text: 'a badge with a long text', tone: 'neutral' }, { text: 'rule files', tone: 'bad' }, { text: 'app', tone: 'info' }] : [{ text: 'app', tone: 'neutral' }, { text: '5 parts', tone: 'info' }],
    }),
    'e-appbuild-w1': e(2, { code: 'e-appbuild-w1', type: 'wu', parent: 'e-appbuild', name: 'W1: the module table', status: 'merged' }),
    'e-appbuild-w2': e(3, { code: 'e-appbuild-w2', type: 'wu', parent: 'e-appbuild', name: 'W2: the basic parts', status: 'merged' }),
    'e-appbuild-w3': e(4, { code: 'e-appbuild-w3', type: 'wu', parent: 'e-appbuild', name: 'W3: the board and its left pane', status: 'building', links: diff('wu/E-APPBUILD/w3-board'), deps: ['e-appbuild-w2'] }),
    'e-appbuild-w4': e(5, { code: 'e-appbuild-w4', type: 'wu', parent: 'e-appbuild', name: 'W4: the graph', status: 'to-sign', 'needs-user': true, deps: ['e-appbuild-w3'] }),
    'e-appbuild-w5': e(6, { code: 'e-appbuild-w5', type: 'wu', parent: 'e-appbuild', name: 'W5: the notices', status: 'planning', deps: ['e-appbuild-w3'] }),
    'e-keelfix': e(7, { code: 'e-keelfix', type: 'epic', name: 'E-KEELFIX: the gate fixes', status: 'to-read', 'needs-user': true, badges: [{ text: 'rule files', tone: 'bad' }] }),
    'e-keelfix-w1': e(8, { code: 'e-keelfix-w1', type: 'wu', parent: 'e-keelfix', name: 'W1: the gate reads notes', status: 'in-review', links: diff('wu/E-KEELFIX/w1-gate') }),
    'e-keelfix-w2': e(9, { code: 'e-keelfix-w2', type: 'wu', parent: 'e-keelfix', name: 'W2: the preflight', status: 'planning', deps: ['e-keelfix-w1'] }),
    'e-empty': e(10, { code: 'e-empty', type: 'epic', name: 'E-EMPTY: nothing planned yet', status: 'planning' }),
    'e-gone-w2': e(11, { code: 'e-gone-w2', type: 'wu', parent: 'e-gone', name: 'A work unit whose epic left the store', status: 'to-read', 'needs-user': true }),
    'e-gone-lint': e(12, { code: 'e-gone-lint', type: 'step', parent: 'e-gone', name: 'A step whose epic left the store', status: 'building' }),
    'e-broken': e(13, { code: 'e-broken', type: 'epic', name: 'An item the app cannot read', status: 'planning', badges: [{ text: 'x'.repeat(25), tone: 'info' }] }),
    'n-merged': e(14, { code: 'n-merged', type: 'notice', name: 'Review passed for W2', status: 'done' }),
    'n-question': visit(15, '2026-12-06T09:20:00+07:00', {
      code: 'n-question',
      type: 'notice',
      name: 'Merge E-SANDTRIM first?',
      status: 'waiting',
      description: ['Both change the same files.', 'W5 and E-SANDTRIM touch the same paths.'],
      badges: [{ text: 'app', tone: 'info' }],
      'needs-user': true,
      actions: [{ id: 'answer', label: 'Answer', level: 'predefined', kind: 'answer', prompt: 'Merge E-SANDTRIM first this time?', choices: ['Yes', 'No'], typed: true }],
    }),
    'n-link': visit(16, '2026-12-06T09:10:00+07:00', {
      code: 'n-link',
      type: 'notice',
      name: 'The W5 plan is ready to read',
      status: 'to-read',
      badges: [{ text: 'rule files', tone: 'bad' }],
      links: [{ label: 'Plan', kind: 'doc', path: 'docs/work/2026-12-06-e-appbuild-w5-plan.html', tip: EPIC_TIP }],
    }),
    'n-waits': visit(17, '2026-12-06T09:05:00+07:00', {
      code: 'n-waits',
      type: 'notice',
      name: 'W5 waits on your look',
      status: 'to-sign',
      description: ['Look at the notices pane in browser mode.'],
      'needs-user': true,
    }),
    'n-broken': visit(18, '2026-12-06T09:00:00+07:00', {
      code: 'n-broken',
      type: 'notice',
      name: 'A notice the app cannot read',
      status: 'to-read',
      badges: [{ text: 'x'.repeat(25), tone: 'info' }],
    }),
    'n-long': visit(19, long ? '2026-12-06T09:30:00+07:00' : '2026-12-06T08:50:00+07:00', {
      code: 'n-long',
      type: 'notice',
      name: long ? LONG_NOTICE : 'A short notice',
      status: 'building',
      description: long ? [LONG_NOTICE_LINE] : ['One line.'],
      badges: [{ text: long ? 'a badge with a long text' : 'app', tone: 'info' }],
      links: [{ label: long ? LONG_NOTICE_LINK : 'Plan', kind: 'diff', branch: 'wu/E-APPBUILD/w5-notices' }],
      actions: [{ id: 'test', label: long ? 'Remove the scratch' : 'Run the tests', level: 'needs-review', line: `pwd > ${MAIN_FOLDER}/notice-proof.txt`, folder: MAIN_FOLDER, why: 'It writes a proof file.' }],
    }),
  };
}

/** The router's caps (live.ts LIVE_CAPS): a name is at most 120 characters, a link or action label 40, a description line 400. */
const LONG_TILE = 'A part named so long that its name has to wrap over several lines inside the tile and push the tiles below it down';
const LONG_LABEL = 'A link as long as a label may be, 40 ch.';

/**
 * The store the graph views draw (E-APPBUILD.W4): the board's store plus one epic, e-graph, with a part for each
 * tile state (a multi-line description and three links, a normal and a needs-review action and a push the floor raises, a
 * part that waits, a part that cannot be read, a dependency outside the graph, a dependency loop); or, long, an epic whose
 * every text is long enough to wrap.
 */
export function graphStore(kind: 'rich' | 'long'): Record<string, unknown> {
  const at = '2026-12-06T09:00:00+07:00';
  const e = (n: number, item: Record<string, unknown>) => ({ n, at, item: { schema: 'item/v2', type: 'notice', description: [], badges: [], links: [], actions: [], 'needs-user': false, ...item } });
  const board = boardStore();
  if (kind === 'long') {
    const line = `${LONG_TILE}. ${LONG_TILE}. ${LONG_TILE}.`;
    return {
      ...board,
      'e-graph-long': e(30, { code: 'e-graph-long', type: 'epic', name: LONG_TILE, status: 'building', description: [line, line] }),
      'e-graph-long-w1': e(31, { code: 'e-graph-long-w1', type: 'wu', parent: 'e-graph-long', name: LONG_TILE, status: 'merged', description: [line] }),
      'e-graph-long-w2': e(32, {
        code: 'e-graph-long-w2',
        type: 'wu',
        parent: 'e-graph-long',
        name: 'W2: the second part',
        status: 'building',
        description: [line],
        deps: ['e-graph-long-w1'],
        badges: [{ text: 'a badge with a long text', tone: 'neutral' }],
        links: [{ label: LONG_LABEL, kind: 'diff', branch: 'wu/E-APPBUILD/w3-board' }],
        actions: [{ id: 'sign', label: 'An action as long as a label may be.', level: 'needs-review', line: 'git clean -fdx target/graph', folder: MAIN_FOLDER, why: 'It deletes files; read it first.' }],
      }),
      'e-graph-long-w3': e(33, { code: 'e-graph-long-w3', type: 'wu', parent: 'e-graph-long', name: 'W3: the third part', status: 'planning', deps: ['e-graph-long-w1', 'e-graph-long-w2'] }),
    };
  }
  return {
    ...board,
    'e-graph': e(20, {
      code: 'e-graph',
      type: 'epic',
      name: 'E-GRAPH: every state of a tile',
      status: 'building',
      badges: [{ text: 'app', tone: 'neutral' }, { text: '6 parts', tone: 'info' }],
      description: ['Each part below shows one thing a tile can hold.', 'Drag a tile, or Tab to one and press an arrow key.'],
      links: [{ label: 'Epic plan', kind: 'doc', path: 'docs/work/2026-12-06-e-appbuild-epic-plan.html', tip: EPIC_TIP }],
      actions: [{ id: 'push-main', label: 'Push main', level: 'predefined', kind: 'push' }],
    }),
    'e-graph-w1': e(21, { code: 'e-graph-w1', type: 'wu', parent: 'e-graph', name: 'W1: the base', status: 'merged', description: ['One line, no link, no action.'] }),
    'e-graph-w2': e(22, {
      code: 'e-graph-w2',
      type: 'wu',
      parent: 'e-graph',
      name: 'W2: links, actions and a worker',
      status: 'building',
      badges: [{ text: 'W2', tone: 'info' }, { text: 'rule files', tone: 'bad' }],
      description: ['First line of the description.', 'Second line of the description.', 'Third line of the description.'],
      deps: ['e-graph-w1'],
      links: [
        { label: 'Plan', kind: 'doc', path: 'docs/work/2026-12-06-e-appbuild-w4-plan.html', tip: WU_TIP },
        { label: 'Changes', kind: 'diff', branch: 'wu/E-APPBUILD/w3-board' },
        { label: 'Issue', kind: 'web', url: 'https://github.com/lesslucifer/Keel/issues' },
      ],
      actions: [
        { id: 'sign', label: 'Sign off', level: 'predefined', kind: 'sign-off', branch: 'wu/E-APPBUILD/w3-board', tip: WU_TIP },
        { id: 'test', label: 'Run the window tests', level: 'needs-review', line: 'pnpm -C app test:window', folder: W1_FOLDER, why: 'Check the window once more.' },
        { id: 'clean', label: 'Remove the scratch', level: 'needs-review', line: 'git clean -fdx target/graph', folder: MAIN_FOLDER, why: 'It deletes files; read it first.' },
        { id: 'push', label: 'Push the branch', level: 'needs-review', line: 'git push origin wu/E-APPBUILD/w3-board', folder: W1_FOLDER, why: 'Share the fix.' },
      ],
    }),
    'e-graph-w3': e(23, {
      code: 'e-graph-w3',
      type: 'wu',
      parent: 'e-graph',
      name: 'W3: waits on you, and a dependency outside this graph',
      status: 'to-sign',
      'needs-user': true,
      deps: ['e-graph-w2', 'e-keelfix-w1'],
    }),
    'e-graph-loop-a': e(24, { code: 'e-graph-loop-a', type: 'wu', parent: 'e-graph', name: 'W4: depends on W5', status: 'planning', deps: ['e-graph-loop-b'] }),
    'e-graph-loop-b': e(25, { code: 'e-graph-loop-b', type: 'wu', parent: 'e-graph', name: 'W5: depends on W4', status: 'planning', deps: ['e-graph-loop-a'] }),
    'e-graph-bad': e(26, { code: 'e-graph-bad', type: 'wu', parent: 'e-graph', name: 'A part the app cannot read', status: 'planning', badges: [{ text: 'x'.repeat(25), tone: 'info' }] }),
  };
}

/** The fixtures' floor: a normal line that pushes is raised, as main/live/floor.ts raises it. */
const fixtureFloor: Leveller = (a) => {
  if (a.level === 'predefined') return { level: a.level, raised: null };
  if (/\bgit push\b/.test(a.line)) return { level: 'needs-review', raised: 'it pushes' };
  // The app's own tests are on the floor's safe list: the line is typed, never run, and the owner presses Return.
  if (/^pnpm -C app test\b/.test(a.line)) return { level: 'normal', raised: null };
  return { level: a.level, raised: null };
};

const viewWith = (change: (v: View) => void): View => {
  const v = liveView();
  change(v);
  return withItems(v);
};

/** The store of the Show more view: `count` notices of type notice, their times apart. */
function noticesStore(count: number): Record<string, unknown> {
  const items: Record<string, unknown> = {};
  for (let at = 0; at < count; at += 1) {
    items[`n-many-${at}`] = {
      n: at + 1,
      at: `2026-12-06T07:${String(at % 60).padStart(2, '0')}:00+07:00`,
      item: { schema: 'item/v2', type: 'notice', code: `n-many-${at}`, name: `A notice, number ${at + 1}`, description: [], status: 'done', badges: [], links: [], actions: [], 'needs-user': false },
    };
  }
  return items;
}


// ---- E-APPBUILD.W6: the popup's states, one view each (?view=popup-...), opened by a focus on their item ----

const POPUP_AT = '2026-12-07T09:00:00+07:00';
const POPUP_PASS_TIP = '1'.repeat(40);
const POPUP_FAIL_TIP = '2'.repeat(40);
const POPUP_WAIVED_TIP = '3'.repeat(40);
const POPUP_LONG_NAME = 'A work unit whose name is long enough to wrap over several lines inside the popup, never cut and never ending in dots';
const POPUP_LONG_LINE = `${POPUP_LONG_NAME}. ${POPUP_LONG_NAME}.`;

/** The store the popup views draw: one item for each state the design names (a rule commit, a command, a running sign-off, an unreadable row, a question, a long item). */
export function popupStore(): Record<string, unknown> {
  const e = (n: number, item: Record<string, unknown>) => ({ n, at: POPUP_AT, item: { schema: 'item/v2', type: 'notice', description: [], badges: [], links: [], actions: [], 'needs-user': false, ...item } });
  const sign = (tip: string, branch: string) => ({ id: 'sign', label: 'Sign off', level: 'predefined', kind: 'sign-off', branch, tip });
  const diff = (branch: string) => [{ label: 'Code changes', kind: 'diff', branch }];
  return {
    'e-popup': e(1, {
      code: 'e-popup',
      type: 'epic',
      name: 'E-POPUP: every popup state',
      status: 'building',
      badges: [{ text: 'app', tone: 'neutral' }],
      description: ['One item for each state of the detail popup.'],
      links: [{ label: 'Epic plan', kind: 'doc', path: 'docs/work/2026-12-07-e-appbuild-w6-plan.html', tip: EPIC_TIP }],
      actions: [
        { id: 'merge', label: 'Merge', level: 'predefined', kind: 'merge', branch: 'wu/E-POPUP/w1-sign', tip: POPUP_PASS_TIP },
        { id: 'push', label: 'Push main', level: 'predefined', kind: 'push' },
      ],
    }),
    'e-popup-w1': e(2, { code: 'e-popup-w1', type: 'wu', parent: 'e-popup', name: 'W1: to sign, the review passed', status: 'to-sign', 'needs-user': true, actions: [sign(POPUP_PASS_TIP, 'wu/E-POPUP/w1-sign'), { id: 'attach', label: 'Attach', level: 'predefined', kind: 'attach', worker: 'e-popup-w1' }, { id: 'term', label: 'Terminal', level: 'predefined', kind: 'terminal', folder: MAIN_FOLDER }], links: diff('wu/E-POPUP/w1-sign') }),
    'e-popup-w2': e(3, { code: 'e-popup-w2', type: 'wu', parent: 'e-popup', name: 'W2: to sign, the review did not pass', status: 'to-sign', 'needs-user': true, actions: [sign(POPUP_FAIL_TIP, 'wu/E-POPUP/w2-waiver')], links: diff('wu/E-POPUP/w2-waiver') }),
    'e-popup-w3': e(4, { code: 'e-popup-w3', type: 'wu', parent: 'e-popup', name: 'W3: to sign, the review waived it', status: 'to-sign', 'needs-user': true, actions: [sign(POPUP_WAIVED_TIP, 'wu/E-POPUP/w3-accept')], links: diff('wu/E-POPUP/w3-accept') }),
    'e-popup-w4': e(5, { code: 'e-popup-w4', type: 'wu', parent: 'e-popup', name: 'W4: a rule commit to type', status: 'building', actions: [{ id: 'commit', label: 'Commit the rule files', level: 'predefined', kind: 'rule-commit', branch: 'wu/E-POPUP/w4-rule' }] }),
    'e-popup-w5': e(6, { code: 'e-popup-w5', type: 'wu', parent: 'e-popup', name: 'W5: a command to read first', status: 'building', actions: [{ id: 'test', label: 'Run the window tests', level: 'needs-review', line: 'pnpm -C app test:window', folder: MAIN_FOLDER, why: 'It reads the app once more.', limit: 30 }] }),
    'e-popup-w6': e(7, { code: 'e-popup-w6', type: 'wu', parent: 'e-popup', name: 'W6: a sign-off running', status: 'to-sign', 'needs-user': true, actions: [sign(POPUP_PASS_TIP, 'wu/E-POPUP/w6-run')] }),
    'e-popup-bad': e(8, { code: 'e-popup-bad', type: 'wu', parent: 'e-popup', name: 'A row the app cannot read', status: 'planning', badges: [{ text: 'x'.repeat(25), tone: 'info' }] }),
    'e-popup-q': e(9, {
      code: 'e-popup-q',
      type: 'notice',
      name: 'Merge E-SANDTRIM first?',
      status: 'waiting',
      description: ['Both change the same files.', 'W6 and E-SANDTRIM touch the same paths.'],
      'needs-user': true,
      actions: [{ id: 'answer', label: 'Answer', level: 'predefined', kind: 'answer', prompt: 'Merge E-SANDTRIM first this time?', choices: ['Yes', 'No'], typed: true }],
    }),
    'e-popup-long': e(10, {
      code: 'e-popup-long',
      type: 'wu',
      parent: 'e-popup',
      name: POPUP_LONG_NAME,
      status: 'to-sign',
      'needs-user': true,
      description: [POPUP_LONG_LINE, POPUP_LONG_LINE],
      badges: [{ text: 'a badge with a long text', tone: 'info' }],
      links: [{ label: 'A link label at the cap, forty ch.', kind: 'diff', branch: 'wu/E-POPUP/long-item' }],
      actions: [sign(POPUP_PASS_TIP, 'wu/E-POPUP/long-item'), { id: 'test', label: 'A command label at the forty char cap', level: 'needs-review', line: 'pnpm -C app test:window', folder: MAIN_FOLDER, why: 'It reads the app once more.' }],
    }),
  };
}

/** The popup views' git: the three tips' review notes (PASS, FAIL, WAIVED). */
function popupGit(base: GitFacts): GitFacts {
  return {
    ...base,
    notes: { ...base.notes, cr: [POPUP_PASS_TIP, POPUP_FAIL_TIP, POPUP_WAIVED_TIP] },
    reviews: {
      [POPUP_PASS_TIP]: { verdict: 'PASS', blockers: 0, importants: 0 },
      [POPUP_FAIL_TIP]: { verdict: 'FAIL', blockers: 2, importants: 1 },
      [POPUP_WAIVED_TIP]: { verdict: 'WAIVED', blockers: 0, importants: 1 },
    },
  };
}

const popupView = (item: string): View =>
  viewWith((v) => {
    v.live = buildLive(popupStore(), null, fixtureFloor);
    v.router.values = { ...v.router.values, 'worker/e-popup-w1': { state: 'busy', branch: 'wu/E-POPUP/w1-sign', tip: POPUP_PASS_TIP.slice(0, 7), dirty: 0, active: '2026-12-07T09:10:00+07:00' } };
    v.git = popupGit(v.git as GitFacts);
    v.focus = { wu: null, seq: 1, item };
  });

/** The run the popup-running view shows: a sign-off of e-popup-w6, 30 s in. */
export const POPUP_RUN: Run = {
  project: 'p0a1b2c3d',
  item: itemRunCode('e-popup-w6'),
  action: actionRunCode('sign'),
  branch: 'wu/E-POPUP/w1-sign',
  kind: 'sign',
  line: 'keel mr confirm wu 1111111111111111111111111111111111111111 --as you',
  folder: '/Users/you/code/keel-w6',
  startedAt: new Date(Date.now() - 30_000).toISOString(),
  endedAt: null,
  state: 'running',
  code: null,
  output: '',
  cut: false,
  note: '',
  needsInput: false,
};

/** The runs each view starts with (browser mode's fake); only the running sign-off has one. */
export const VIEW_RUNS: Partial<Record<ViewName, Run[]>> = Object.freeze({ 'popup-running': [POPUP_RUN] });

/** The history of the popup's items: a few entries each; the gone one left; the long one a long timeline. */
const popupTimeline = (pairs: Array<[string, string]>) => pairs.map(([text, who], at) => ({ at: `2026-12-07T08:${String(10 + at).padStart(2, '0')}:00+07:00`, kind: 'note' as const, by: who === '' ? null : who, text, lines: [] }));
const popupHistory = (code: string, name: string, over: Partial<HistoryItem> = {}): HistoryItem => ({
  found: true,
  why: null,
  code,
  type: 'wu',
  name,
  status: 'to-sign',
  description: [],
  badges: [],
  links: [],
  actions: [],
  unreadable: null,
  created: '2026-12-07T08:00:00+07:00',
  left: null,
  timeline: popupTimeline([['Put on the router', ''], ['A worker took it', 'router'], ['The review passed', 'router']]),
  related: [{ code: 'e-popup', name: 'E-POPUP: every popup state', status: 'building', left: false, how: 'parent' }],
  message: null,
  cut: false,
  relatedCut: false,
  problem: null,
  ...over,
});

export const POPUP_HISTORY: Readonly<Record<string, HistoryItem>> = Object.freeze({
  'e-popup': popupHistory('e-popup', 'E-POPUP: every popup state', { type: 'epic', status: 'building', related: [] }),
  'e-popup-w1': popupHistory('e-popup-w1', 'W1: to sign, the review passed'),
  'e-popup-w2': popupHistory('e-popup-w2', 'W2: to sign, the review did not pass', { timeline: popupTimeline([['Put on the router', ''], ['The review did not pass: 2 blockers', 'router']]) }),
  'e-popup-w3': popupHistory('e-popup-w3', 'W3: to sign, the review waived it'),
  'e-popup-w4': popupHistory('e-popup-w4', 'W4: a rule commit to type'),
  'e-popup-w5': popupHistory('e-popup-w5', 'W5: a command to read first'),
  'e-popup-w6': popupHistory('e-popup-w6', 'W6: a sign-off running'),
  'e-popup-q': popupHistory('e-popup-q', 'Merge E-SANDTRIM first?', { type: 'notice', status: 'waiting' }),
  'e-popup-long': popupHistory('e-popup-long', POPUP_LONG_NAME, {
    description: [POPUP_LONG_LINE],
    timeline: popupTimeline(Array.from({ length: 12 }, (_, at) => [`A long history line ${at + 1}: ${POPUP_LONG_LINE}`, at % 2 === 0 ? 'you' : 'router'])),
    related: [
      { code: 'e-popup', name: 'E-POPUP: every popup state', status: 'building', left: false, how: 'parent' },
      { code: 'e-popup-w1', name: 'W1: to sign, the review passed', status: 'to-sign', left: true, how: 'needed by' },
    ],
  }),
  'e-popup-gone': popupHistory('e-popup-gone', 'A work unit that left the store', {
    status: 'merged',
    left: '2026-12-07T10:40:00+07:00',
    timeline: popupTimeline([['Put on the router', ''], ['A worker took it', 'router'], ['Taken off the store', '']]),
  }),
});

export const VIEWS: Readonly<Record<ViewName, View>> = Object.freeze({
  live: liveView(),
  'every-kind': everyKindView(),
  'nothing-waits': viewWith((v) => {
    const git = v.git as GitFacts;
    git.branches.find((b) => b.name === 'main')!.ahead = 0;
    git.notes.cr = [];
    git.reviews = {};
    delete v.router.values['question/merge-order'];
    delete v.router.values['wu/E-APPLIST.W5/stage'];
  }),
  'no-run': viewWith((v) => {
    v.router = { run: null, n: 0, values: {}, heard: false, lastAt: null, problem: null };
    v.alerts = [];
  }),
  'not-heard': viewWith((v) => {
    v.router.heard = false;
    v.router.lastAt = '2026-11-22T08:20:00+08:00';
  }),
  'after-restart': viewWith((v) => {
    v.router = { run: 'keel-1c.20261122-090000.4343', n: 1, values: {}, heard: true, lastAt: '2026-11-22T09:00:00+08:00', problem: null };
    v.alerts = [];
  }),
  focus: viewWith((v) => (v.focus = { wu: 'E-APPLIST.W5', seq: 1 })),
  items: viewWith((v) => (v.live = buildLive(liveStore(), null, fixtureFloor))),
  'items-catching-up': viewWith((v) => (v.live = buildLive(liveStore(), '2026-11-30T14:02:00+07:00', fixtureFloor))),
  'empty-store': viewWith((v) => (v.live = emptyLive())),
  'focus-item': viewWith((v) => (v.focus = { wu: null, seq: 1, item: 'e-keelfix-w1' })),
  graph: viewWith((v) => {
    v.live = buildLive(graphStore('rich'), null, fixtureFloor);
    v.focus = { wu: null, seq: 1, item: 'e-graph' };
  }),
  'graph-long': viewWith((v) => {
    v.live = buildLive(graphStore('long'), null, fixtureFloor);
    v.focus = { wu: null, seq: 1, item: 'e-graph-long' };
  }),
  'graph-empty': viewWith((v) => (v.focus = { wu: null, seq: 1, item: 'e-empty' })),
  'notices-many': viewWith((v) => {
    v.live = buildLive(noticesStore(25), null, fixtureFloor);
  }),
  'notices-empty': viewWith((v) => {
    v.live = emptyLive();
    v.alerts = [];
  }),
  'popup-epic': popupView('e-popup'),
  'popup-sign': popupView('e-popup-w1'),
  'popup-failed': popupView('e-popup-w2'),
  'popup-waived': popupView('e-popup-w3'),
  'popup-commit': popupView('e-popup-w4'),
  'popup-line': popupView('e-popup-w5'),
  'popup-running': popupView('e-popup-w6'),
  'popup-gone': popupView('e-popup-gone'),
  'popup-broken': popupView('e-popup-bad'),
  'popup-question': popupView('e-popup-q'),
  'popup-long': popupView('e-popup-long'),
  // W7: the bottom pane's own fixture; the view is the live one (the tabs come from TERMINAL_VIEWS).
  terminals: viewWith((v) => v),
  'terminals-empty': viewWith((v) => v),
  'terminals-long': viewWith((v) => v),
});

/** The view a ?view= value names, or null for the scenario's own. */
export function viewOf(value: string | null): ViewName | null {
  return (VIEW_NAMES as readonly string[]).includes(value ?? '') ? (value as ViewName) : null;
}

/** The view with no project listed: nothing read. */
export function noProjectView(): View {
  return {
    project: null,
    git: null,
    router: { run: null, n: 0, values: {}, heard: false, lastAt: null, problem: null },
    alerts: [],
    focus: null,
    scheme: 'Keel',
    readAt: null,
    changedAt: null,
    items: [],
    counts: { ...NO_COUNTS },
    live: emptyLive(),
  };
}

// ---- long-values (E-DESIGNSYS.W4): names, paths and commands long enough to wrap, and one 60-plus
// character run with no space in it (a path), so a wrap and a cut both show in the pictures. ----

const LONG_PROJECT_PATH = '/Users/you/code/archive/2026-11-and-12/design-system/window/keel-design-system-and-window-parts-rework';
const LONG_TOOL_PATH = '/Users/you/.local/share/keel-design-system-and-window-parts-rework/tools/bin/claude';
const LONG_TITLE = 'Result to sign: the design system, the parts page, every screen’s design doc and the window’s rules, read end to end before the window changes';
const LONG_LINE = 'keel mr confirm wu 0f1e2d3c4b5a69788796a5b4c3d2e1f001234567 --as vuluu --note /Users/you/code/keel-design-system-and-window-parts-rework-notes-2026-12-04/a-very-long-note-file-name.md';

/** The live view (the Waits screen, not the Items one) with one item's name and one command long enough to wrap, so its pictures show both. */
function longValuesView(): View {
  const v = liveView();
  v.live = buildLive(boardStore(true), null, fixtureFloor);
  const named = v.items.find((i) => i.kind === 'result') ?? v.items[0];
  if (named !== undefined) named.title = LONG_TITLE;
  const lined = v.items.find((i) => i !== named && (i.kind === 'push' || i.kind === 'task')) ?? v.items.find((i) => i !== named && i.line === null);
  if (lined !== undefined) lined.line = LONG_LINE;
  return v;
}

export const SCENARIOS: Readonly<Record<ScenarioName, Scenario>> = Object.freeze({
  'one-project': { state: base(), answers: 'answer', delayMs: 0, view: liveView() },
  'no-project': { state: with_((s) => (s.projects = [])), answers: 'answer', delayMs: 0, view: noProjectView() },
  'tool-missing': {
    state: with_((s) => {
      s.tools.claude = { path: null, source: 'missing', problem: 'not found on the PATH' };
      s.tools.git = { path: '/usr/local/old/git', source: 'set', problem: 'git 2.14.1 is older than 2.15, the oldest Keel runs' };
    }),
    answers: 'answer',
    delayMs: 0,
    view: liveView(),
  },
  'path-fallback': {
    state: with_((s) => (s.path = { entries: [...FALLBACK_PATH], source: 'fallback', reason: 'the login shell did not answer within 5 s' })),
    answers: 'answer',
    delayMs: 0,
    view: liveView(),
  },
  refusing: { state: base(), answers: 'refuse', delayMs: 0, view: liveView() },
  failing: { state: base(), answers: 'fail', delayMs: 0, view: liveView() },
  slow: { state: base(), answers: 'answer', delayMs: 800, view: liveView() },
  'build-mismatch': { state: with_((s) => (s.build = 'older @ 00000000')), answers: 'answer', delayMs: 0, view: liveView() },
  'long-values': {
    state: with_((s) => {
      s.projects = [{ id: 'p1a2b3c4d', path: LONG_PROJECT_PATH, name: 'keel-design-system-and-window-parts-rework', warning: 'not gated: hooks not installed' }];
      s.tools.claude = { path: LONG_TOOL_PATH, source: 'path', problem: null };
    }),
    answers: 'answer',
    delayMs: 0,
    view: longValuesView(),
  },
});

// ---- The router's states (?router=): what router.status answers in browser mode ----

export const ROUTER_NAMES = Object.freeze(['not-running', 'running', 'stopped', 'could-not-start', 'lost', 'outside'] as const);
export type RouterName = (typeof ROUTER_NAMES)[number];

const ROUTER_SINCE = '2026-11-22T08:30:00+08:00';
const ROUTER_INFOS: Readonly<Record<RouterName, RouterInfo>> = Object.freeze({
  'not-running': { state: 'not-running', outside: [] },
  running: { state: 'running', since: ROUTER_SINCE, session: 'c8d2f3e5-6a71-4b2c-8d4e-3f2a11234567', outside: [] },
  stopped: { state: 'stopped', at: '2026-11-22T08:40:00+08:00', code: 0, signal: null, outside: [] },
  'could-not-start': { state: 'stopped', at: '2026-11-22T08:40:00+08:00', code: 1, signal: null, outside: [], problem: 'This folder is not trusted yet' },
  lost: { state: 'lost', since: ROUTER_SINCE, why: 'the router did not answer', outside: [] },
  outside: { state: 'not-running', outside: [{ pid: 4242, started: 'Sun Nov 22 08:15:00 2026' }] },
});

/** What router.status answers for `name`: a copy. */
export function routerInfoOf(name: RouterName): RouterInfo {
  return structuredClone(ROUTER_INFOS[name]);
}

/** The router a ?router= value names, or null for the default (not running). */
export function routerOf(value: string | null): RouterName | null {
  return (ROUTER_NAMES as readonly string[]).includes(value ?? '') ? (value as RouterName) : null;
}

/** The scenario a ?state= value names; anything else is the default, one-project. */
export function scenarioOf(value: string | null): ScenarioName {
  return (SCENARIO_NAMES as readonly string[]).includes(value ?? '') ? (value as ScenarioName) : 'one-project';
}

/** Screen 3's unit for a result item (E-APPSIGN.W2): a gate with a red, a waived and a green check, two commits, a doc, two review rounds. */
export function fakeUnit(item: Item): Unit {
  const tip = `${item.tip ?? '0000000'}${'0'.repeat(33)}`;
  return {
    item,
    tip,
    base: 'b'.repeat(40),
    target: `epic/${item.epic ?? 'E-X'}`,
    gate: {
      verdict: 'red',
      problem: null,
      checks: [
        { id: '1·notes', name: 'notes', verdict: 'green', failures: [], waivers: [] },
        { id: '3·review', name: 'review', verdict: 'waived', failures: [], waivers: ['3·review: waived by the owner - <b>not markup</b>'] },
        { id: '8·manual-review', name: 'manual-review', verdict: 'red', failures: [{ what: 'no sign-off on this tip', fix: 'keel mr confirm wu <tip> --as <you>' }], waivers: [] },
      ],
    },
    review: { verdict: 'PASS', blockers: 0, importants: 1 },
    history: [
      { hash: 'a1b2c3d', at: '2026-11-29T10:00:00Z', subject: 'feat(E-X.W1): the reader <script>alert(1)</script>' },
      { hash: 'a1b2c3e', at: '2026-11-29T09:00:00Z', subject: 'docs(E-X.W1): the plan' },
    ],
    rounds: [
      { n: 2, commits: [{ hash: 'c0ffee2', at: '2026-11-29T12:00:00Z', subject: 'fix(E-X.W1 review round 2): the last nit' }] },
      { n: 1, commits: [{ hash: 'c0ffee1', at: '2026-11-29T11:00:00Z', subject: 'fix(E-X.W1 review round 1): the blocker' }] },
    ],
    docs: [{ status: 'A', path: 'docs/work/2026-11-29-e-x-w1-result.html' }],
    files: 4,
  };
}

// ---- E-APPHIST.W2, History ----

/** The fake's History: a part merged and taken off Items, the epic over it, the part depending on it, an answer, a press, a message and a router start. */
export const HISTORY_ROWS: readonly HistoryRow[] = Object.freeze([
  { key: 'item:3', kind: 'item', at: '2026-12-03T10:20:00+07:00', code: 'e-x-w2', name: 'W2 · History', status: 'building', left: false, text: 'On Items since 2026-12-03T10:05:00+07:00' },
  { key: 'press:2', kind: 'press', at: '2026-12-03T03:12:00.000Z', code: 'e-x-w1', name: null, status: null, left: false, text: 'You pressed merge on e-x-w1: Done, exit 0' },
  { key: 'item:2', kind: 'item', at: '2026-12-03T10:10:00+07:00', code: 'e-x-w1', name: 'W1 · The store', status: 'merged', left: true, text: 'Taken off Items at 2026-12-03T10:10:00+07:00' },
  { key: 'answer:1', kind: 'answer', at: '2026-12-03T02:40:00.000Z', code: 'e-x-w1', name: null, status: null, left: false, text: 'You answered e-x-w1 plan: Approve (sent)' },
  { key: 'message:m1', kind: 'message', at: '2026-12-03T02:30:00.000Z', code: null, name: null, status: null, left: false, text: 'You wrote to the router (m1): look at the slow test (answered)' },
  { key: 'item:1', kind: 'item', at: '2026-12-03T09:00:00+07:00', code: 'e-x', name: 'E-X · Keep the history', status: 'building', left: false, text: 'On Items since 2026-12-03T09:00:00+07:00' },
  { key: 'run:keel-1c.20261203-085900.42', kind: 'run', at: '2026-12-03T08:59:00+07:00', code: null, name: null, status: null, left: false, text: 'The router keel-1c started (run keel-1c.20261203-085900.42)' },
] as HistoryRow[]);

/** The fake's item pages by code. */
export const HISTORY_ITEMS: Readonly<Record<string, HistoryItem>> = Object.freeze({
  'e-x-w1': {
    found: true,
    why: null,
    code: 'e-x-w1',
    type: 'wu',
    name: 'W1 · The store',
    status: 'merged',
    description: ['The store in SQLite.'],
    badges: [{ text: 'W1', tone: 'info' }],
    links: [{ label: 'Plan', kind: 'doc', path: 'docs/work/w1-plan.html', tip: 'a'.repeat(40) }],
    actions: ['Approve or change'],
    unreadable: null,
    created: '2026-12-03T09:05:00+07:00',
    left: '2026-12-03T10:10:00+07:00',
    timeline: [
      { at: '2026-12-03T09:05:00+07:00', kind: 'came', by: null, text: 'Put on Items', lines: ['type: wu', 'name: W1 · The store', 'status: to-read'] },
      { at: '2026-12-03T09:40:00.000+07:00', kind: 'answer', by: 'you', text: 'You answered plan: Approve', lines: ['Sent to your router at 2026-12-03T02:40:01.000Z'] },
      { at: '2026-12-03T09:41:00+07:00', kind: 'changed', by: null, text: 'Changed: status', lines: ['status: to-read → building'] },
      { at: '2026-12-03T09:42:00+07:00', kind: 'worker', by: null, text: 'Worker w1 took it', lines: [] },
      { at: '2026-12-03T09:50:00+07:00', kind: 'note', by: 'watchdog', text: 'w1 committed the reader', lines: [] },
      { at: '2026-12-03T10:10:00+07:00', kind: 'left', by: null, text: 'Taken off Items', lines: [] },
    ],
    related: [
      { code: 'e-x', name: 'E-X · Keep the history', status: 'building', left: false, how: 'parent' },
      { code: 'e-x-w2', name: 'W2 · History', status: 'building', left: false, how: 'needed by' },
    ],
    message: null,
    cut: false,
    relatedCut: false,
    problem: null,
  },
} as Record<string, HistoryItem>);
