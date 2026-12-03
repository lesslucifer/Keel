// E-APPWORK.W2, the router's workers as the app shows them (shared/workers.ts): the state word by the watchdog's own
// rule, the work unit from the branch, W1's fields when present, and the item-to-worker tie in its order. The rule
// pages that say so are tied by workers-docs.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { GitWorktree, Item, LiveItem, RouterView } from '../../src/shared/contract.ts';
import { contextText, gitTied, LINE_CAP, quietText, reportOf, routerBeat, shortSession, tiedTo, unitOf, workerRows, workersView, type WorkerRow } from '../../src/shared/workers.ts';

const NOW = new Date('2026-12-02T10:00:00Z');
const ago = (min: number) => new Date(NOW.getTime() - min * 60000).toISOString();
const rows = (values: Record<string, unknown>) => workerRows(values, NOW);
const one = (v: unknown, extra: Record<string, unknown> = {}) => rows({ 'worker/w': v, ...extra })[0] as WorkerRow;

test('the state word follows the watchdog\'s rule, on the state alone: waiting, busy until 15 quiet minutes, idle, and any other state stuck', () => {
  const cases: Array<[Record<string, unknown>, string, string, string]> = [
    // The waiting text describes a waiting state and is shown as written; it never makes another state wait (epic review round 1: the watchdog's line reads these busy and done).
    [{ state: 'busy', waiting: 'a permission prompt', active: ago(2) }, 'busy', 'Busy', 'info'],
    [{ state: 'busy', waiting: 'a permission prompt', active: ago(20) }, 'stuck', 'Stuck? quiet 20m', 'bad'],
    [{ state: 'idle', waiting: 'a permission prompt' }, 'idle', 'Idle', 'neutral'],
    [{ state: 'weird', waiting: 'a permission prompt' }, 'stuck', 'Stuck: weird', 'bad'],
    [{ state: 'waiting', waiting: 'a permission prompt' }, 'waits', 'Waits on you', 'warn'],
    [{ state: 'waiting' }, 'waits', 'Waits on you', 'warn'],
    [{ state: 'busy', active: ago(3) }, 'busy', 'Busy', 'info'],
    [{ state: 'busy', active: ago(14) }, 'busy', 'Busy', 'info'],
    [{ state: 'busy', active: ago(15) }, 'stuck', 'Stuck? quiet 15m', 'bad'],
    [{ state: 'busy', active: ago(42) }, 'stuck', 'Stuck? quiet 42m', 'bad'],
    [{ state: 'busy' }, 'busy', 'Busy', 'info'],
    [{ state: 'idle', active: ago(90) }, 'idle', 'Idle', 'neutral'],
    [{ state: 'weird' }, 'stuck', 'Stuck: weird', 'bad'],
    [{}, 'stuck', 'Stuck: unknown', 'bad'],
    [{ state: 'bad\u0007state' }, 'stuck', 'Stuck: unknown', 'bad'],
  ];
  for (const [v, state, word, tone] of cases) {
    const r = one(v);
    assert.deepEqual([r.state, r.word, r.tone], [state, word, tone], JSON.stringify(v));
  }
  assert.equal(one({ state: 'busy', waiting: 'a permission prompt' }).waiting, 'a permission prompt', 'the waiting text is still shown');
  assert.equal(one({ state: 'busy' }).quiet, null, 'no active: quiet unknown');
  assert.equal(one({ state: 'busy', active: ago(7) }).quiet, 7);
  assert.equal(one({ state: 'idle', active: new Date(NOW.getTime() + 60000).toISOString() }).quiet, 0, 'a clock ahead is never negative');
});

test('a row carries the work unit or epic from its branch, its short tip, dirty count and session check; W1\'s fields when present, left out when not', () => {
  const r = one({ state: 'busy', session: '0f1e2d3c-4b5a', branch: 'wu/E-APPWORK/w2-workers-screen', tip: '0ebdf046aecc1ad1', dirty: 3, active: ago(1) });
  assert.deepEqual([r.unit, r.branch, r.tip, r.dirty, r.attachable, r.task, r.context, r.report], ['E-APPWORK.W2', 'wu/E-APPWORK/w2-workers-screen', '0ebdf04', 3, true, null, null, null]);
  assert.equal(unitOf('wu/E-APPWORK/w2-x_probe'), 'E-APPWORK.W2', 'a task: its work unit');
  assert.equal(unitOf('epic/E-APPWORK'), 'E-APPWORK');
  assert.equal(unitOf('main'), null);
  assert.equal(unitOf('detached'), null);
  assert.equal(unitOf(null), null);
  const w1 = one(
    { state: 'idle', session: 'abc', branch: 'epic/E-X', context: 184000, task: 'Brief: e-x-plan (planner)' },
    { 'worker/w/report': { at: ago(5), to: 'keel-b9', text: 'Plan written:\nverify-doc green.' } },
  );
  assert.deepEqual([w1.unit, w1.task, w1.context, w1.report], ['E-X', 'Brief: e-x-plan (planner)', 184000, { at: ago(5), to: 'keel-b9', text: 'Plan written: verify-doc green.' }]);
  // A session claude attach would not take is no Attach; a bad tip or dirty is unknown, never a guess.
  assert.equal(one({ state: 'idle', session: 'a b' }).attachable, false);
  assert.equal(one({ state: 'idle', session: `a${'b'.repeat(64)}` }).attachable, false);
  assert.equal(one({ state: 'idle', session: 7 }).attachable, false);
  assert.equal(one({ state: 'idle', session: 'abc-123' }).attachable, false, 'E-APPRUN.W1: no 8 hex to type');
  assert.deepEqual([one({ tip: 'XYZ', dirty: '?' }).tip, one({ tip: 'XYZ', dirty: '?' }).dirty, one({ dirty: -1 }).dirty, one({ context: 1.5 }).context], [null, null, null, null]);
});

test('a long task or report is cut, never refused; a text with a control character is left out; a report needs a time and text', () => {
  assert.equal(Array.from(one({ task: 'x'.repeat(200) }).task as string).length, 120);
  // Code points, not units: 120 emoji (240 units) stay whole; 121 are cut to 119 and the ellipsis, no half pair left.
  assert.equal(one({ task: '😀'.repeat(120) }).task, '😀'.repeat(120));
  assert.equal(one({ task: '😀'.repeat(121) }).task, `${'😀'.repeat(119)}…`);
  assert.equal(one({ task: 'x'.repeat(120) }).task, 'x'.repeat(120));
  assert.equal(one({ task: `${'x'.repeat(119)}😀😀` }).task, `${'x'.repeat(119)}…`);
  assert.equal(one({ task: 'a\u001bb' }).task, null);
  assert.equal(Array.from(reportOf({ at: ago(1), text: 'y'.repeat(600) })?.text as string).length, 300);
  assert.equal(reportOf({ at: 'yesterday', text: 'x' }), null);
  assert.equal(reportOf({ at: ago(1), text: '   ' }), null);
  assert.equal(reportOf({ at: ago(1), text: 'a\u0000b' }), null);
  assert.equal(reportOf('text'), null);
  assert.deepEqual(reportOf({ at: ago(1), text: 'ok', to: 7 }), { at: ago(1), to: null, text: 'ok' });
});

test('only worker/<name> objects are rows, by name; a report whose worker is gone, a value of the wrong shape or a key off the grammar is none', () => {
  const r = rows({
    'worker/zed': { state: 'idle' },
    'worker/alpha': { state: 'busy' },
    'worker/gone/report': { at: ago(1), text: 'x' },
    'worker/list': ['busy'],
    'worker/str': 'busy',
    'worker/null': null,
    'worker/Bad': { state: 'idle' },
    'question/q1': { headline: 'x' },
    router: { name: 'keel-b9', state: 'busy', workers: 2 },
  });
  assert.deepEqual(r.map((x) => x.name), ['alpha', 'zed']);
});

test('the Workers view: rows and the router\'s heartbeat whether heard or not, with the last line\'s time; no run, no rows', () => {
  const router = (over: Partial<RouterView>): RouterView => ({ run: 'r1', n: 4, values: { 'worker/a': { state: 'busy', active: ago(1) }, router: { name: 'keel-b9', state: 'busy', workers: 1 } }, heard: true, lastAt: ago(1), problem: null, ...over });
  const heard = workersView(router({}), NOW);
  assert.deepEqual([heard.run, heard.rows.length, heard.heard, heard.beat], [true, 1, true, { name: 'keel-b9', state: 'busy', workers: 1 }]);
  const old = workersView(router({ heard: false, lastAt: ago(20) }), NOW);
  assert.deepEqual([old.rows.length, old.heard, old.lastAt], [1, false, ago(20)]);
  const none = workersView(router({ run: null }), NOW);
  assert.deepEqual([none.run, none.rows, none.beat], [false, [], null]);
  assert.equal(routerBeat({ router: 'x' }), null);
  assert.deepEqual(routerBeat({ router: { name: 'r', workers: 'two' } }), { name: 'r', state: null, workers: null });
});

test('context and quiet time in words', () => {
  assert.deepEqual([contextText(900), contextText(184_321), contextText(1_200_000), contextText(2_000_000)], ['900 tokens', '184k tokens', '1.2M tokens', '2M tokens']);
  // The review's important (round 1, workers.ts:180): a size that rounds to 1000k reads as 1M, never "1000k tokens".
  const edges: Array<[number, string]> = [
    [0, '0 tokens'],
    [999, '999 tokens'],
    [1000, '1k tokens'],
    [1499, '1k tokens'],
    [1500, '2k tokens'],
    [999_499, '999k tokens'],
    [999_500, '1M tokens'],
    [999_950, '1M tokens'],
    [999_999, '1M tokens'],
    [1_000_000, '1M tokens'],
    [1_049_999, '1M tokens'],
    [1_050_000, '1.1M tokens'],
  ];
  for (const [n, words] of edges) assert.equal(contextText(n), words, String(n));
  for (let n = 0; n <= 2_000_000; n += 499) assert.doesNotMatch(contextText(n), /^1000k/, String(n));
  assert.deepEqual([quietText(null), quietText(0), quietText(7), quietText(125)], ['', 'active now', 'quiet 7m', 'quiet 2h 5m']);
});

const item = (over: Partial<LiveItem>): LiveItem => ({ schema: 'item/v1', id: 'i', title: 'I', status: { word: 'x', tone: 'neutral' }, badges: [], tags: [], text: [], links: [], actions: [], 'needs-you': false, ...over });
const fleet = rows({
  'worker/plan': { state: 'busy', branch: 'wu/E-X/w1-plan' },
  'worker/task': { state: 'busy', branch: 'wu/E-X/w1-plan_probe' },
  'worker/two': { state: 'idle', branch: 'wu/E-X/w2-other' },
  'worker/epic': { state: 'idle', branch: 'epic/E-X' },
  'worker/free': { state: 'idle', branch: 'wu/E-Y/w1-free' },
});
const names = (rs: readonly WorkerRow[]) => rs.map((r) => r.name);
const trees: GitWorktree[] = [
  { path: '/r/main', branch: 'main', tip: 'a' },
  { path: '/r/w2', branch: 'wu/E-X/w2-other', tip: 'b' },
];

test('a router item is tied by what it names, in order: work, an attach action, action and diff branches, folders by git worktree list, a work unit badge', () => {
  assert.deepEqual(names(tiedTo(item({}), fleet, trees)), [], 'names nothing: no tie');
  assert.deepEqual(names(tiedTo(item({ actions: [{ id: 'a', label: 'Attach', level: 'predefined', kind: 'attach', worker: 'free' }] }), fleet, trees)), ['free']);
  assert.deepEqual(names(tiedTo(item({ actions: [{ id: 's', label: 'Sign', level: 'predefined', kind: 'sign-off', branch: 'wu/E-X/w2-other', tip: 'b' }] }), fleet, trees)), ['two']);
  assert.deepEqual(names(tiedTo(item({ actions: [{ id: 'c', label: 'Commit', level: 'predefined', kind: 'rule-commit', branch: 'epic/E-X' }] }), fleet, trees)), ['epic']);
  assert.deepEqual(names(tiedTo(item({ links: [{ label: 'Changes', kind: 'diff', branch: 'wu/E-X/w1-plan' }] }), fleet, trees)), ['plan']);
  assert.deepEqual(names(tiedTo(item({ actions: [{ id: 't', label: 'Terminal', level: 'predefined', kind: 'terminal', folder: '/r/w2' }] }), fleet, trees)), ['two']);
  assert.deepEqual(names(tiedTo(item({ actions: [{ id: 'n', label: 'Run', level: 'normal', line: 'ls', folder: '/r/w2', why: 'x' }] }), fleet, trees)), ['two']);
  assert.deepEqual(names(tiedTo(item({ actions: [{ id: 't', label: 'Terminal', level: 'predefined', kind: 'terminal', folder: '/r/nowhere' }] }), fleet, trees)), [], 'a folder git does not list: no tie');
  // A work unit id in a badge: its branch and its tasks.
  assert.deepEqual(names(tiedTo(item({ badges: [{ text: 'E-X.W1', tone: 'info' }] }), fleet, trees)), ['plan', 'task']);
  assert.deepEqual(names(tiedTo(item({ badges: [{ text: 'part E-X.W12', tone: 'info' }, { text: 'E-X.W1x', tone: 'info' }] }), fleet, trees)), [], 'W12 and W1x are not W1');
  // In order, each once.
  const all = item({
    badges: [{ text: 'E-X.W1', tone: 'info' }],
    links: [{ label: 'Changes', kind: 'diff', branch: 'wu/E-X/w1-plan' }],
    actions: [
      { id: 't', label: 'Terminal', level: 'predefined', kind: 'terminal', folder: '/r/w2' },
      { id: 'm', label: 'Merge', level: 'predefined', kind: 'merge', branch: 'epic/E-X', tip: 'c' },
      { id: 'a', label: 'Attach', level: 'predefined', kind: 'attach', worker: 'free' },
    ],
  });
  assert.deepEqual(names(tiedTo(all, fleet, trees)), ['free', 'epic', 'plan', 'two', 'task']);
  assert.ok(LINE_CAP === 3, 'the window draws three, then says how many more');
});

test('E-APPHIST\'s work field, when an item carries one, is tried first: a work unit\'s workers, or the worker on an epic\'s branch; a bad value is ignored', () => {
  const withWork = (work: unknown, over: Partial<LiveItem> = {}) => ({ ...item(over), work }) as LiveItem;
  assert.deepEqual(names(tiedTo(withWork('E-X.W2', { links: [{ label: 'Changes', kind: 'diff', branch: 'wu/E-X/w1-plan' }] }), fleet, trees)), ['two', 'plan']);
  assert.deepEqual(names(tiedTo(withWork('E-X'), fleet, trees)), ['epic']);
  assert.deepEqual(names(tiedTo(withWork('wu/E-X/w2-other'), fleet, trees)), []);
  assert.deepEqual(names(tiedTo(withWork(7), fleet, trees)), []);
});

test('a git item is tied by its branch, every worker on it; a worker waiting has its own Attach, and an item with no branch none', () => {
  const git = (over: Partial<Item>): Item => ({ id: 'result/x@0123456', kind: 'result', group: 'yours', wu: null, epic: null, title: 'Result to sign', branch: null, tip: null, since: null, why: 'x', open: 'none', markable: false, worker: null, line: null, text: [], ...over });
  assert.deepEqual(names(gitTied(git({ branch: 'wu/E-X/w2-other' }), fleet)), ['two']);
  assert.deepEqual(names(gitTied(git({ kind: 'task', branch: 'wu/E-X/w1-plan_probe' }), fleet)), ['task']);
  assert.deepEqual(names(gitTied(git({ branch: 'main' }), fleet)), []);
  assert.deepEqual(names(gitTied(git({}), fleet)), []);
  assert.deepEqual(names(gitTied(git({ kind: 'worker', worker: 'two', branch: 'wu/E-X/w2-other' }), fleet)), []);
});

// E-APPRUN.W1: claude attach takes the job's short id, the session's first 8 hex (the owner's try of 2026-12-02:
// claude attach d4b28810 attached; the full UUID answered "No job matching").
test('shortSession gives the first 8 hex of a stored session, lower case as stored, and null when the session does not start with 8 hex', () => {
  assert.equal(shortSession('d4b28810-1c2d-4e5f-8a9b-0c1d2e3f4a5b'), 'd4b28810');
  assert.equal(shortSession('0f1e2d3c-4b5a'), '0f1e2d3c');
  assert.equal(shortSession('d4b28810'), 'd4b28810', 'exactly 8 hex');
  for (const bad of ['', 'd4b2881', 'abc-123', 'D4B28810-1c2d', 'd4b2881g-1c2d', 'd4b-28810', 'S-1', 'x;rm -rf ~', ' d4b28810', 'd4b28810 x', `d4b28810${'a'.repeat(60)}`, 7, null, undefined, {}]) {
    assert.equal(shortSession(bad), null, JSON.stringify(bad));
  }
});

test('generated sessions: a row is attachable exactly when shortSession gives an id, and the id is always 8 hex at the session\'s head', () => {
  let seed = 0x5e55;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x80000000);
  const chars = '0123456789abcdefABCDEFgz- ;';
  for (let i = 0; i < 500; i++) {
    const len = Math.floor(rnd() * 20);
    // Half start with 8 lower-case hex, so both answers are drawn often.
    let s = rnd() < 0.5 ? Array.from({ length: 8 }, () => '0123456789abcdef'[Math.floor(rnd() * 16)]).join('') : '';
    for (let j = 0; j < len; j++) s += chars[Math.floor(rnd() * chars.length)];
    const short = shortSession(s);
    assert.equal(one({ state: 'idle', session: s }).attachable, short !== null, s);
    if (short !== null) assert.ok(/^[0-9a-f]{8}$/.test(short) && s.startsWith(short), s);
    else assert.ok(!/^[0-9a-f]{8}[A-Za-z0-9-]*$/.test(s), s);
  }
});
