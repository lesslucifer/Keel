// E-APPLIVE.W3, the router's item store at its real boundary, item/v2 and store.db since E-APPHIST.W1: a temp main
// checkout whose .router/app/store.db the real scripts/router-app.sh writes (test/support/router.ts), read by the
// reader the app runs (reader/log.ts) and drawn by the screen's rules (shared/live.ts buildLive, the floor). No Electron.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { ALERTS_SQL, RouterLog } from '../../src/main/reader/log.ts';
import { DatabaseSync } from 'node:sqlite';
import { SCHEMA } from '../support/store-db.ts';
import { LiveAlerts } from '../../src/main/alerter/alerts.ts';
import { buildLive, clean, itemWhy, LIVE_CAPS, LIVE_FIELDS, LIVE_KINDS, LIVE_STATUSES, LIVE_TONES, LIVE_TYPES, OWNER_MARK, readItem } from '../../src/shared/live.ts';
import { effectiveLevel } from '../../src/main/live/floor.ts';
import { act, CATCHING_UP, lineHash, type ActParts, type TerminalRunAsk } from '../../src/main/live/act.ts';
import { emptyView } from '../../src/main/reader/view.ts';
import type { Change, LiveView, View } from '../../src/shared/contract.ts';
import { appDir, bareItem as bare, contractExamples, itemHistory, onPath, routerApp, routerItem, routerProject, storeFile, withStore } from '../support/router.ts';
import { mk, realGit, REPO, sh } from '../support/fs.ts';

/** A started store in a temp main checkout with one worktree beside it: [main, worktree]. */
function store(t: { after: (fn: () => void) => void }): { dir: string; wt: string } {
  const dir = routerProject(t, 'items-store');
  const git = realGit();
  for (const [k, v] of [['user.name', 'w3'], ['user.email', 'w3@example.invalid'], ['commit.gpgsign', 'false']]) sh(git, dir, ['config', k as string, v as string]);
  // Main commits the run list (E-APPRUN.W2): a run action names an id it holds.
  mkdirSync(path.join(dir, '.keel'), { recursive: true });
  writeFileSync(
    path.join(dir, '.keel', 'runs.json'),
    JSON.stringify([{ id: 'app-e2e', label: 'Run the app e2e', argv: ['pnpm', 'e2e'], dir: 'app', worktrees: 'any', why: 'The owner end-to-end command.' }]),
  );
  sh(git, dir, ['add', '.keel/runs.json']);
  sh(git, dir, ['commit', '-q', '-m', 'base']);
  const wt = path.join(path.dirname(dir), 'proj-w1');
  sh(git, dir, ['worktree', 'add', '-q', '-b', 'wu/E-A/w1-x', wt]);
  routerApp(dir, 'start', 'keel-w3');
  routerApp(dir, 'sync', 'end');
  return { dir, wt };
}

/** The store as the reader reads it, drawn with the floor at `folders`. */
async function drawn(log: RouterLog, folders: string[]): Promise<LiveView> {
  await log.refresh();
  const s = log.live();
  return buildLive(s.items, s.sync, (a) => effectiveLevel(a, folders));
}

/** An item with an action of each level and each predefined kind, its folders the store's. */
function everyKind(main: string, wt: string): Record<string, unknown> {
  const tip = 'f'.repeat(40);
  return bare('every-kind', {
    actions: [
      { id: 'sign', label: 'Sign off', level: 'predefined', kind: 'sign-off', branch: 'wu/E-A/w1-x', tip },
      { id: 'merge', label: 'Merge', level: 'predefined', kind: 'merge', branch: 'wu/E-A/w1-x_t', tip },
      { id: 'commit', label: 'Commit', level: 'predefined', kind: 'rule-commit', branch: 'epic/E-A' },
      { id: 'push', label: 'Push', level: 'predefined', kind: 'push' },
      { id: 'open', label: 'Open', level: 'predefined', kind: 'open', link: { kind: 'diff', branch: 'epic/E-A' } },
      { id: 'answer', label: 'Answer', level: 'predefined', kind: 'answer', prompt: 'Which?', choices: [], typed: true },
    ],
    links: [{ label: 'Web', kind: 'web', url: 'https://example.com/x' }],
    alert: { headline: 'Every kind', lines: ['one', 'two'] },
    'needs-user': true,
  });
}

function more(main: string, wt: string): Record<string, unknown> {
  return bare('more-kinds', {
    actions: [
      { id: 'term', label: 'Terminal', level: 'predefined', kind: 'terminal', folder: wt },
      { id: 'attach', label: 'Attach', level: 'predefined', kind: 'attach', worker: 'e-a-w1' },
      { id: 'test', label: 'Run the tests', level: 'needs-review', line: 'cargo test -q', folder: wt, why: 'Check it.' },
      { id: 'clean', label: 'Clean', level: 'needs-review', line: 'git clean -fdx target', folder: main, why: 'It deletes files.' },
    ],
  });
}

/** A draft as the store gives it back: an alert is a history event, never on the item, and a wu's deps are always there. */
const stored = (d: Record<string, unknown>): Record<string, unknown> => {
  const { alert: _alert, ...item } = d;
  return item.type === 'wu' && !('deps' in item) ? { ...item, deps: [] } : item;
};

test('every contract-page example and an item of each level and predefined kind, put by the real script, reads back into the view equal to its draft', async (t) => {
  const { dir, wt } = store(t);
  const drafts = [...contractExamples(dir, wt), everyKind(dir, wt), more(dir, wt)];
  for (const d of drafts) routerItem(dir, d);
  const log = new RouterLog({ root: dir });
  const v = await drawn(log, [dir, wt]);
  assert.deepEqual(v.problems, []);
  for (const d of drafts) {
    const row = v.rows.find((r) => r.id === d.code);
    assert.ok(row !== undefined, String(d.code));
    assert.deepEqual(row.item, stored(d), String(d.code));
  }
  // The examples' tree: the epic, and its two parts under it (the result to sign, a warn, before the plan to read, an info).
  const ids = v.rows.map((r) => [r.id, r.depth]);
  assert.deepEqual(ids.filter(([id]) => String(id).startsWith('e-applive')), [['e-applive', 0], ['e-applive-w2', 1], ['e-applive-w1', 1]]);
  // Both of the example's free lines are needs review (E-APPRUN.W2 rule 8: a free line is never normal).
  const result = v.rows.find((r) => r.id === 'e-applive-w2');
  assert.deepEqual(result?.acts.map((a) => [a.id, a.level]), [['sign', 'predefined'], ['merge', 'predefined'], ['test', 'needs-review'], ['clean', 'needs-review']]);
  // The part's alert is in its history, one row, and not on the item.
  const history = itemHistory(dir, 'e-applive-w1');
  assert.deepEqual(history.map((h) => [h.kind, h.by]), [['alert', 'router']]);
  assert.deepEqual(JSON.parse(history[0]?.text as string), { headline: 'A plan to read', lines: ['E-APPLIVE.W1: the item format and its checked writer'] });
  assert.deepEqual(log.itemAlertRows().map((a) => [a.code, a.headline]), [['e-applive-w1', 'A plan to read'], ['every-kind', 'Every kind']]);
});

test('item-del and a re-put redraw', async (t) => {
  const { dir, wt } = store(t);
  const log = new RouterLog({ root: dir });
  routerItem(dir, bare('one', { name: 'First words' }));
  routerItem(dir, bare('two'));
  assert.deepEqual((await drawn(log, [dir, wt])).rows.map((r) => r.id).sort(), ['one', 'two']);
  routerApp(dir, 'item', 'del', 'two');
  assert.deepEqual((await drawn(log, [dir, wt])).rows.map((r) => r.id), ['one']);
  routerItem(dir, bare('one', { name: 'Second words' }));
  const v = await drawn(log, [dir, wt]);
  assert.equal(v.rows[0]?.item?.name, 'Second words');
});

test('an item\'s changing status and badges redraw; the pill\'s colour is the status\'s, from the contract', async (t) => {
  const { dir, wt } = store(t);
  const log = new RouterLog({ root: dir });
  routerItem(dir, bare('e', { type: 'epic' }));
  routerItem(dir, bare('w1', { type: 'wu', parent: 'e', status: 'to-read', badges: [{ text: 'W1', tone: 'info' }] }));
  assert.equal((await drawn(log, [dir, wt])).rows.find((r) => r.id === 'w1')?.item?.status, 'to-read');
  routerItem(dir, bare('w1', { type: 'wu', parent: 'e', status: 'building', badges: [{ text: 'a', tone: 'neutral' }, { text: 'W1', tone: 'good' }] }));
  const row = (await drawn(log, [dir, wt])).rows.find((r) => r.id === 'w1');
  assert.equal(row?.item?.status, 'building');
  assert.deepEqual(row?.item?.badges, [{ text: 'a', tone: 'neutral' }, { text: 'W1', tone: 'good' }]);
});

/** ActParts over a view built from `log`, recording what would run. */
function recording(view: () => View, wts: string[]) {
  const seen = { terminal: [] as Array<[string, string | null]>, opened: [] as string[], termRuns: [] as TerminalRunAsk[] };
  const parts: ActParts = {
    view,
    main: async () => wts[0] as string,
    worktrees: async () => wts,
    run: async () => ({ done: false, why: 'no git item in this world' }),
    terminal: async (folder, line) => (seen.terminal.push([folder, line]), { done: true }),
    command: (req) => (seen.termRuns.push(req), { done: true }),
    answer: async () => ({ done: false, why: 'no router' }),
    open: async (target) => (seen.opened.push(target.kind), { done: true }),
  };
  return { parts, seen };
}

test('start sets the sync mark: the banner is on, needs-review actions wait, predefined ones and links still act; sync end clears it', async (t) => {
  const { dir, wt } = store(t);
  routerItem(dir, more(dir, wt));
  routerItem(dir, bare('linked', { actions: [{ id: 'open', label: 'Open', level: 'predefined', kind: 'open', link: { kind: 'web', url: 'https://example.com/' } }] }));
  const log = new RouterLog({ root: dir });
  let live = await drawn(log, [dir, wt]);
  assert.equal(live.catchingUp, null);
  routerApp(dir, 'start', 'keel-w3');
  live = await drawn(log, [dir, wt]);
  assert.match(live.catchingUp ?? '', /^\d{4}-\d\d-\d\dT/);
  assert.equal(live.present, true);
  assert.deepEqual(live.rows.map((r) => r.id).sort(), ['linked', 'more-kinds'], 'start keeps the items');
  const { parts, seen } = recording(() => ({ ...emptyView(), live }), [dir, wt]);
  assert.deepEqual(await act(parts, { item: 'more-kinds', action: 'test' }), { done: false, why: CATCHING_UP });
  assert.deepEqual(await act(parts, { item: 'more-kinds', action: 'clean' }), { done: false, why: CATCHING_UP });
  assert.deepEqual(await act(parts, { item: 'more-kinds', action: 'term' }), { done: true });
  assert.deepEqual(await act(parts, { item: 'linked', action: 'open' }), { done: true });
  assert.deepEqual(seen.opened, ['web']);
  routerApp(dir, 'sync', 'end');
  live = await drawn(log, [dir, wt]);
  assert.equal(live.catchingUp, null);
  const done: Change = await act(parts, { item: 'more-kinds', action: 'test', hash: lineHash('cargo test -q', wt) });
  assert.deepEqual(done, { done: true });
  assert.deepEqual([seen.termRuns.at(-1)?.line, seen.termRuns.at(-1)?.folder], ['cargo test -q', wt]);
});

test('an items row broken by hand (an UPDATE, as no script would) is one problem line; the others still draw', async (t) => {
  const { dir, wt } = store(t);
  routerItem(dir, bare('good'));
  routerItem(dir, bare('bad', { badges: [{ text: 'x', tone: 'info' }] }));
  routerItem(dir, bare('kid', { parent: 'bad' }));
  withStore(dir, (db) => db.exec("UPDATE item_badges SET text = '" + 'x'.repeat(25) + "' WHERE item_id = (SELECT id FROM items WHERE code = 'bad')"), { write: true });
  const v = await drawn(new RouterLog({ root: dir }), [dir, wt]);
  assert.deepEqual(v.problems, [{ id: 'bad', why: 'badges must be 0-8 of {text: 1-24 visible characters, tone: neutral|info|good|warn|bad}, texts distinct' }]);
  const by = Object.fromEntries(v.rows.map((r) => [r.id, r]));
  assert.equal(by.bad?.item, null);
  assert.equal(by.kid?.depth, 1, 'its child still draws, under its line');
  assert.ok(by.good?.item !== null && by.kid?.item !== null);
  // Another hand-break: a status off the list, a link column that is not JSON.
  withStore(dir, (db) => db.exec("UPDATE items SET status = 'ready' WHERE code = 'good'; UPDATE items SET links = 'oops' WHERE code = 'kid'"), { write: true });
  const w = await drawn(new RouterLog({ root: dir }), [dir, wt]);
  assert.deepEqual(w.problems.map((p) => p.id).sort(), ['bad', 'good', 'kid']);
});

test('an alert history row past the last seq raises one desk notice, a seen one none (the reader\'s rows through LiveAlerts, the app\'s record)', async (t) => {
  const { dir } = store(t);
  const shown: string[] = [];
  const appDirectory = mk(path.join(path.dirname(dir), 'app-folder'));
  const alerts = () => new LiveAlerts({ appDir: appDirectory, sink: { show: (a: { title: string }) => void shown.push(a.title) } as never, onClick: () => undefined });
  const p = { id: 'p', name: 'P' };
  const log = new RouterLog({ root: dir });
  await log.refresh();
  assert.deepEqual(log.itemAlertRows(), []);
  routerItem(dir, bare('one', { alert: { headline: 'First', lines: ['a'] } }));
  await log.refresh();
  await alerts().take(log.itemAlertRows(), p);
  assert.deepEqual(shown, ['First']);
  // The same item put again with no alert, or read again: no notice.
  routerItem(dir, bare('one', { name: 'Changed' }));
  await log.refresh();
  await alerts().take(log.itemAlertRows(), p);
  await new RouterLog({ root: dir }).refresh();
  const restarted = new RouterLog({ root: dir });
  await restarted.refresh();
  await alerts().take(restarted.itemAlertRows(), p);
  assert.deepEqual(shown, ['First'], 'seen: none');
  routerItem(dir, bare('one', { name: 'Changed', alert: { headline: 'Second', lines: ['b'] } }));
  await log.refresh();
  await alerts().take(log.itemAlertRows(), p);
  assert.deepEqual(shown, ['First', 'Second']);
  assert.equal(itemHistory(dir, 'one').filter((h) => h.kind === 'alert').length, 2);
});

test('the drift test: the reader\'s fields, types, statuses, kinds, tones, caps and character rule are router-app.sh\'s', () => {
  const script = readFileSync(path.join(REPO, 'scripts', 'router-app.sh'), 'utf8');
  const list = (start: string): string[] => {
    const at = script.indexOf(start);
    assert.ok(at >= 0, `router-app.sh has no ${start}`);
    const from = at + start.length;
    const end = from + script.slice(from).search(/[\])]/);
    return script.slice(from, end).split(',').map((w) => w.trim().replace(/^"|"$/g, '')).sort();
  };
  assert.deepEqual(list('def fields: ['), [...LIVE_FIELDS].sort());
  assert.deepEqual(list('def types: ['), [...LIVE_TYPES].sort());
  assert.deepEqual(list('def statuses: ['), [...LIVE_STATUSES].sort());
  assert.deepEqual(list('def kinds: ['), [...LIVE_KINDS].sort());
  assert.deepEqual(list('def tone: type == "string" and IN('), [...LIVE_TONES].sort());
  const c = LIVE_CAPS;
  for (const piece of [
    `utf8bytelength > ${c.draft}`,
    `$count >= ${c.items}`,
    `> ${c.depth} then "ERR an item tree`,
    `.name | str(1; ${c.name})`,
    `.badges | list(${c.badges};`,
    `(.text | str(1; ${c.badge}))`,
    `.deps | list(${c.deps}; whole(item_id))`,
    `.description | list(${c.descLines}; str(1; ${c.descLine}))`,
    `.links | list(${c.links}; link)`,
    `.label | str(1; ${c.label})`,
    `length <= ${c.docPath} and endswith(".html")`,
    `and length <= ${c.url}`,
    `length <= ${c.actions})`,
    `.line | str(1; ${c.line})`,
    `.why | str(1; ${c.why})`,
    `.prompt | str(1; ${c.prompt})`,
    `.choices | list(${c.choices}; str(1; ${c.choice}))`,
    `.headline | str(1; ${c.headline})`,
    `.lines | list(${c.alertLines}; str(1; ${c.alertLine}))`,
    'def item_id: "[a-z0-9][a-z0-9-]{0,40}"',
    // E-APPTALK.W2 review round 1, I4: the script's choice rule names the reader's one mark.
    `contains("${OWNER_MARK}")`,
    'whole("[a-z0-9][a-z0-9-]{0,24}")',
  ]) {
    assert.ok(script.includes(piece), `router-app.sh no longer has ${piece}: the reader's cap drifted`);
  }
  // The character rule: every range and single code point def clean refuses, the reader refuses too.
  const from = script.indexOf('def clean:');
  const def = script.slice(from, script.indexOf("'", from));
  const ranges = [...def.matchAll(/\(\. < (\d+) or \. > (\d+)\)/g)].map((m) => [Number(m[1]), Number(m[2])] as const);
  const singles = [...def.matchAll(/\. != (\d+)/g)].map((m) => Number(m[1]));
  assert.ok(ranges.length >= 6 && singles.length >= 7, 'def clean read');
  for (const [lo, hi] of ranges) {
    if (lo === 127) continue; // the C1 range (127-159), with C0 below 32: no control is clean
    for (const p of [lo, hi]) assert.equal(clean(`a${String.fromCodePoint(p)}`), false, `U+${p.toString(16)}`);
  }
  for (const p of singles) assert.equal(clean(`a${String.fromCodePoint(p)}`), false, `U+${p.toString(16)}`);
  for (const p of [0, 31, 127, 159]) assert.equal(clean(`a${String.fromCodePoint(p)}`), false, `U+${p.toString(16)}`);
  assert.ok(def.includes('test("\\\\p{Cf}")'), 'def clean refuses every format character');
});

test("the changelog's norm is item/v2's own field list but schema, code and alert, never a copy of it (epic review round 1, I5)", () => {
  const script = readFileSync(path.join(REPO, 'scripts', 'router-app.sh'), 'utf8');
  const at = script.indexOf('def norm:');
  assert.ok(at >= 0, 'router-app.sh has def norm');
  const end = script.indexOf('($old | norm)', at);
  assert.ok(end > at, 'def norm ends before changed uses it');
  const norm = script.slice(at, end);
  assert.match(norm, /fields - \["schema", "code", "alert"\]/, 'norm takes def fields but schema, code and alert (an alert is a history event, never part of the item)');
  assert.ok(!/\[\s*"type"/.test(norm), 'norm names no field list of its own');
  // The writer's jq program carries def fields (it lives in $texts), so the derivation is in scope where it runs.
  assert.ok(script.includes('"$texts$sql_def$changelog_def$wire_def$fold"'), "the writer's jq program carries the texts' def fields");
});

/** The drift corpus: item/v2 drafts, good and bad, each judged by the real script and by shared/live.ts. A folder an action names is the one thing the script judges alone (git worktree list), so each uses the worktree. */
function corpus(wt: string): Array<[string, Record<string, unknown>]> {
  const act = (over: Record<string, unknown>) => [{ id: 'x', label: 'X', level: 'needs-review', line: 'ls', folder: wt, why: 'w', ...over }];
  const long = (n: number) => 'x'.repeat(n);
  const many = (n: number, f: (i: number) => unknown) => Array.from({ length: n }, (_, i) => f(i));
  const tip = 'a'.repeat(40);
  return [
    ['a notice', {}],
    ['an epic', { type: 'epic' }],
    ['a wu under the epic', { type: 'wu', parent: 'e' }],
    ['a wu with deps of a wu', { type: 'wu', parent: 'e', deps: ['dep1'] }],
    ['a step with empty deps', { type: 'step', parent: 'e', deps: [] }],
    ['a step', { type: 'step', parent: 'e' }],
    ['a notice under the epic', { parent: 'e' }],
    ['every status', { status: 'in-review' }],
    ['a description of 20 lines', { description: many(20, (i) => `line ${i}`) }],
    ['a name of 120 emoji', { name: '😀'.repeat(120) }],
    ['8 badges', { badges: many(8, (i) => ({ text: `b${i}`, tone: 'info' })) }],
    ['every action kind', { actions: [
      { id: 'a1', label: 'S', level: 'predefined', kind: 'sign-off', branch: 'wu/E-A/w1-x', tip },
      { id: 'a2', label: 'M', level: 'predefined', kind: 'merge', branch: 'wu/E-A/w1-x_t', tip },
      { id: 'a3', label: 'R', level: 'predefined', kind: 'rule-commit', branch: 'epic/E-A' },
      { id: 'a4', label: 'P', level: 'predefined', kind: 'push' },
      { id: 'a5', label: 'O', level: 'predefined', kind: 'open', link: { kind: 'diff', branch: 'epic/E-A' } },
      { id: 'a6', label: 'Q', level: 'predefined', kind: 'answer', prompt: 'p', choices: ['a'], typed: true },
    ] }],
    ['a terminal and an attach', { actions: [{ id: 't', label: 'T', level: 'predefined', kind: 'terminal', folder: wt }, { id: 'u', label: 'U', level: 'predefined', kind: 'attach', worker: 'w-1' }] }],
    ['links of each kind', { links: [{ label: 'D', kind: 'doc', path: 'docs/work/x.html', tip }, { label: 'C', kind: 'diff', branch: 'epic/E-A' }, { label: 'W', kind: 'web', url: 'https://example.com/a' }] }],
    ['an alert', { alert: { headline: 'h', lines: ['a', 'b'] } }],
    ['needs-user true', { 'needs-user': true }],
    ['an item/v1 schema', { schema: 'item/v1' }],
    ['an unknown key', { extra: 1 }],
    ['the old v1 keys', { id: 'a', title: 't', tags: [], text: [], 'needs-you': false }],
    ['a code that is not the file name', { code: 'zz' }],
    ['a type off the list', { type: 'part' }],
    ['an epic with a parent', { type: 'epic', parent: 'e' }],
    ['a wu with no parent', { type: 'wu' }],
    ['a step with no parent', { type: 'step' }],
    ['a parent that is not a code', { parent: 'A B' }],
    ['deps on a step', { type: 'step', parent: 'e', deps: ['dep1'] }],
    ['deps repeated', { type: 'wu', parent: 'e', deps: ['dep1', 'dep1'] }],
    ['deps not a code', { type: 'wu', parent: 'e', deps: ['A'] }],
    ['9 deps', { type: 'wu', parent: 'e', deps: many(9, (i) => `d${i}`) }],
    ['a status off the list', { status: 'ready' }],
    ['a status as an object', { status: { word: 'x', tone: 'info' } }],
    ['a status in capitals', { status: 'Building' }],
    ['an empty name', { name: '' }],
    ['a name of 121', { name: long(121) }],
    ['a name with a format character', { name: 'x\u200by' }],
    ['a description of 21 lines', { description: many(21, (i) => `line ${i}`) }],
    ['a description as a string', { description: 'one' }],
    ['a description line of 401', { description: [long(401)] }],
    ['an empty description line', { description: [''] }],
    ['9 badges', { badges: many(9, (i) => ({ text: `b${i}`, tone: 'info' })) }],
    ['badge texts repeated', { badges: [{ text: 'a', tone: 'info' }, { text: 'a', tone: 'good' }] }],
    ['a badge tone off the list', { badges: [{ text: 'a', tone: 'loud' }] }],
    ['a badge of 25', { badges: [{ text: long(25), tone: 'info' }] }],
    ['a link off the rules', { links: [{ label: 'x', kind: 'web', url: 'javascript:alert(1)' }] }],
    ['a diff link to main', { links: [{ label: 'x', kind: 'diff', branch: 'main' }] }],
    ['an action level off the list', { actions: act({ level: 'urgent' }) }],
    ['an action with no level', { actions: [{ id: 'x', label: 'X', line: 'ls', folder: wt, why: 'w' }] }],
    ['an unknown predefined kind', { actions: [{ id: 'x', label: 'X', level: 'predefined', kind: 'deploy' }] }],
    ['a sign-off with a short tip', { actions: [{ id: 'x', label: 'X', level: 'predefined', kind: 'sign-off', branch: 'wu/E-A/w1', tip: 'abc' }] }],
    ['an answer with no choice and not typed', { actions: [{ id: 'x', label: 'X', level: 'predefined', kind: 'answer', prompt: 'p', choices: [], typed: false }] }],
    ['an answer choice with the owner mark', { actions: [{ id: 'x', label: 'X', level: 'predefined', kind: 'answer', prompt: 'p', choices: ['Owner (app): go'], typed: false }] }],
    ['a needs-review action with no why', { actions: [{ id: 'x', label: 'X', level: 'needs-review', line: 'ls', folder: wt }] }],
    ['an action marked normal', { actions: act({ level: 'normal' }) }],
    ['a needs-review line that runs sh', { actions: act({ line: 'sh run.sh' }) }],
    ['a needs-review line that runs a .router file', { actions: act({ line: 'bash .router/data/x.sh' }) }],
    ['a needs-review line that reads a .router data file', { actions: act({ line: 'jq . .router/data/x.json' }) }],
    ['a limit of 0', { actions: act({ limit: 0 }) }],
    ['a limit over 240', { actions: act({ limit: 241 }) }],
    ['a run action', { actions: [{ id: 'r', label: 'R', level: 'predefined', kind: 'run', run: 'app-e2e', branch: 'main', tip }] }],
    ['a keel action', { actions: [{ id: 'k', label: 'K', level: 'predefined', kind: 'keel', verb: 'check', branch: 'main', tip, limit: 60 }] }],
    ['a needs-review action line of 1001', { actions: act({ line: long(1001) }) }],
    ['actions with one id twice', { actions: [...act({}), ...act({})] }],
    ['7 actions', { actions: many(7, (i) => ({ id: `a${i}`, label: 'X', level: 'predefined', kind: 'push' })) }],
    ['needs-user as a string', { 'needs-user': 'yes' }],
    ['an alert with no lines', { alert: { headline: 'h', lines: [] } }],
    ['an alert of three lines', { alert: { headline: 'h', lines: ['a', 'b', 'c'] } }],
  ];
}

/** Run `item put` for each draft in `dir`, `width` at a time: [exit status, the one line it said]. */
async function judged(dir: string, drafts: Array<Record<string, unknown>>, width = 8): Promise<Array<[number, string]>> {
  const items = path.join(appDir(dir), 'items');
  mkdirSync(items, { recursive: true });
  const env = { PATH: [path.dirname(realGit()), path.dirname(onPath('jq')), path.dirname(onPath('sqlite3')), '/usr/bin', '/bin'].join(':'), HOME: dir, LANG: 'C' };
  const run = (d: Record<string, unknown>) =>
    new Promise<[number, string]>((resolve) => {
      const code = d.__code as string;
      const { __code: _c, ...draft } = d;
      writeFileSync(path.join(items, `${code}.json`), JSON.stringify(draft));
      execFile(path.join(dir, 'scripts', 'router-app.sh'), ['item', 'put', code], { env, cwd: dir }, (err, stdout, stderr) => {
        const status = err === null ? 0 : ((err as { code?: number }).code ?? 1);
        resolve([status, status === 0 ? stdout.trim() : String(stderr).trim().replace(/^router-app: /, '')]);
      });
    });
  const out: Array<[number, string]> = [];
  for (let i = 0; i < drafts.length; i += width) out.push(...(await Promise.all(drafts.slice(i, i + width).map(run))));
  return out;
}

test('the drift corpus: every item/v2 draft, good and bad, is judged the same by the real script and shared/live.ts, in the same words', async (t) => {
  const { dir, wt } = store(t);
  routerItem(dir, bare('e', { type: 'epic' }));
  routerItem(dir, bare('dep1', { type: 'wu', parent: 'e' }));
  const cases = corpus(wt);
  const all = cases.map(([, over], i) => {
    const code = `c${i}`;
    const draft = { ...bare(code), ...over };
    // A draft whose own code is the point keeps it; the rest carry their file name.
    return { code, draft: 'code' in over ? draft : { ...draft, code } };
  });
  const results = await judged(dir, all.map((a) => ({ ...a.draft, __code: a.code })));
  for (const [i, [name]] of cases.entries()) {
    const { code, draft } = all[i] as { code: string; draft: Record<string, unknown> };
    const [status, said] = results[i] as [number, string];
    const why = itemWhy(draft, code);
    if (why === null) {
      assert.equal(status, 0, `${name}: the script refused what live.ts takes: ${said}`);
      assert.ok(readItem(draft, code).ok, name);
    } else {
      assert.equal(status, 2, `${name}: the script took what live.ts refuses (${why}): ${said}`);
      assert.equal(said, why, name);
      assert.deepEqual(readItem(draft, code), { ok: false, why }, name);
    }
  }
  // Both sides took some and refused some.
  assert.ok(results.filter(([s]) => s === 0).length >= 15 && results.filter(([s]) => s === 2).length >= 40);
});

test('E-APPTALK.W2: the real script and the reader refuse the item code message and a choice holding "Owner (app):", in the same words', (t) => {
  const { dir } = store(t);
  const refused = (item: Record<string, unknown>): string => {
    try {
      routerItem(dir, item);
    } catch (e) {
      const err = e as { status?: number; stderr?: Buffer | string };
      assert.equal(err.status, 2, 'refused, nothing written');
      return String(err.stderr).trim().replace(/^router-app: /, '');
    }
    assert.fail(`item put took ${String(item.code)}`);
  };
  const before = readFileSync(storeFile(dir));
  const message = bare('message');
  const why = refused(message);
  assert.equal(why, "the item code message is kept for the owner's messages");
  assert.deepEqual(readItem(message, 'message'), { ok: false, why });
  const prefixed = bare('ask', { actions: [{ id: 'answer', label: 'Answer', level: 'predefined', kind: 'answer', prompt: 'Which?', choices: ['Yes', 'Owner (app): go'], typed: false }] });
  const why2 = refused(prefixed);
  assert.equal(why2, 'action 0: a choice must not hold the owner\'s prefix Owner (app):');
  assert.deepEqual(readItem(prefixed, 'ask'), { ok: false, why: why2 });
  assert.deepEqual(readFileSync(storeFile(dir)), before, 'nothing written');
  // A reply to a message is an ordinary item id.
  routerItem(dir, bare('reply-m1'));
});

test('the screen choice: no item and no sync mark gives Waits on you; one item gives Items', async (t) => {
  const { dir, wt } = store(t);
  const log = new RouterLog({ root: dir });
  assert.equal((await drawn(log, [dir, wt])).present, false, 'Waits on you');
  routerItem(dir, bare('one'));
  assert.equal((await drawn(log, [dir, wt])).present, true, 'Items');
  routerApp(dir, 'item', 'del', 'one');
  assert.equal((await drawn(log, [dir, wt])).present, false, 'Waits on you again');
});

test("a router that starts and publishes no item keeps Waits on you: start's sync mark alone is not the Items screen (the owner's E-APPLIST e2e, step 2, on 6800970d)", async (t) => {
  const dir = routerProject(t, 'items-start-only');
  routerApp(dir, 'start', 'keel-w3');
  const log = new RouterLog({ root: dir });
  const live = await drawn(log, [dir]);
  assert.match(live.catchingUp ?? '', /^\d{4}-\d\d-\d\dT/, 'start sets the sync mark');
  assert.equal(live.present, false, 'no item: Waits on you stays');
  routerApp(dir, 'sync', 'end');
  assert.equal((await drawn(log, [dir])).present, false);
  routerItem(dir, bare('first'));
  routerApp(dir, 'sync', 'begin');
  const v = await drawn(log, [dir]);
  assert.equal(v.present, true, 'one item: Items, its banner on while the router catches up');
  assert.notEqual(v.catchingUp, null);
});

test('the parent rule (review round 1, I12): a wu or step under a wu, a step or a notice is refused by the real script and drawn as a problem by buildLive; under an epic both take it', async (t) => {
  const { dir } = store(t);
  routerItem(dir, bare('e', { type: 'epic' }));
  routerItem(dir, bare('w', { type: 'wu', parent: 'e' }));
  routerItem(dir, bare('s', { type: 'step', parent: 'e' }));
  routerItem(dir, bare('n'));
  const log = new RouterLog({ root: dir });
  await log.refresh();
  const items = log.live().items;
  const cases: Array<[string, string, boolean]> = [];
  for (const type of ['wu', 'step']) for (const parent of ['e', 'w', 's', 'n']) cases.push([type, parent, parent === 'e']);
  const drafts = cases.map(([type, parent], i) => bare(`k${i}`, { type, parent }));
  const results = await judged(dir, drafts.map((d) => ({ ...d, __code: d.code })));
  for (const [i, [type, parent, ok]] of cases.entries()) {
    const code = `k${i}`;
    const [status, said] = results[i] as [number, string];
    const row = buildLive({ ...items, [code]: { n: 999, at: '', item: drafts[i] } }, null).rows.find((r) => r.id === code);
    if (ok) {
      assert.equal(status, 0, `${type} under ${parent}: the script refused: ${said}`);
      assert.equal(row?.problem, null, `${type} under ${parent}: buildLive refused`);
    } else {
      assert.equal(status, 2, `${type} under ${parent}: the script took it: ${said}`);
      assert.match(said, new RegExp(`a ${type} goes under an epic item: ${parent} is a`));
      assert.equal(row?.problem, `its parent ${parent} is not an epic`, `${type} under ${parent}: buildLive took it`);
    }
  }
});

/** Each table's columns and each index's columns, as sqlite reports them: the schema compared, whatever its text. */
function shape(db: DatabaseSync): unknown {
  const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as Array<{ name: string }>).map((r) => r.name);
  return tables.map((name) => ({
    name,
    columns: db.prepare(`PRAGMA table_info("${name}")`).all(),
    indexes: (db.prepare(`PRAGMA index_list("${name}")`).all() as Array<{ name: string; unique: number; origin: string }>)
      .filter((x) => x.origin === 'c')
      .map((x) => ({ unique: x.unique, columns: (db.prepare(`PRAGMA index_info("${x.name}")`).all() as Array<{ name: string }>).map((c) => c.name) }))
      .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
  }));
}

test("the hand store's schema (test/support/store-db.ts) is the real script's: tables, columns and indexes (review round 1's nit, store-db.ts:11)", (t) => {
  const { dir } = store(t);
  const real = withStore(dir, shape);
  const hand = new DatabaseSync(':memory:');
  hand.exec(SCHEMA);
  try {
    assert.deepEqual(shape(hand), real);
  } finally {
    hand.close();
  }
});

test('the alert read uses an index: no scan of item_history and no temp b-tree for its order (review round 1, I5)', (t) => {
  const { dir } = store(t);
  routerItem(dir, bare('one', { alert: { headline: 'h', lines: ['a'] } }));
  const plan = withStore(dir, (db) => db.prepare(`EXPLAIN QUERY PLAN ${ALERTS_SQL}`).all(0, 10, 20) as Array<{ detail: string }>).map((r) => r.detail);
  assert.ok(plan.some((d) => /SEARCH h USING (COVERING )?INDEX item_history_kind_seq/.test(d)), plan.join('; '));
  assert.ok(!plan.some((d) => /SCAN h\b|TEMP B-TREE/.test(d)), plan.join('; '));
});
