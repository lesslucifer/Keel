// E-APPLIVE.W3, the router's item store at its real boundary: a temp main checkout whose .router/app/ the
// real scripts/router-app.sh writes (test/support/router.ts), read by the reader the app runs (reader/log.ts)
// and drawn by the screen's rules (shared/live.ts buildLive, the floor). No Electron.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { RouterLog } from '../../src/main/reader/log.ts';
import { buildLive, clean, LIVE_CAPS, LIVE_FIELDS, LIVE_KINDS, LIVE_TONES, OWNER_MARK, readItem } from '../../src/shared/live.ts';
import { effectiveLevel } from '../../src/main/live/floor.ts';
import { act, CATCHING_UP, type ActParts } from '../../src/main/live/act.ts';
import { emptyView } from '../../src/main/reader/view.ts';
import type { Change, LiveView, View } from '../../src/shared/contract.ts';
import { appDir, contractExamples, routerApp, routerItem, routerProject } from '../support/router.ts';
import { realGit, REPO, sh } from '../support/fs.ts';

/** A started store in a temp main checkout with one worktree beside it: [main, worktree]. */
function store(t: { after: (fn: () => void) => void }): { dir: string; wt: string } {
  const dir = routerProject(t, 'items-store');
  const git = realGit();
  for (const [k, v] of [['user.name', 'w3'], ['user.email', 'w3@example.invalid'], ['commit.gpgsign', 'false']]) sh(git, dir, ['config', k as string, v as string]);
  sh(git, dir, ['commit', '-q', '--allow-empty', '-m', 'base']);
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

const bare = (id: string, over: Record<string, unknown> = {}): Record<string, unknown> => ({ schema: 'item/v1', id, title: `Item ${id}`, status: { word: 'x', tone: 'neutral' }, badges: [], tags: [], text: [], links: [], actions: [], 'needs-you': false, ...over });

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
    'needs-you': true,
  });
}

function more(main: string, wt: string): Record<string, unknown> {
  return bare('more-kinds', {
    actions: [
      { id: 'term', label: 'Terminal', level: 'predefined', kind: 'terminal', folder: wt },
      { id: 'attach', label: 'Attach', level: 'predefined', kind: 'attach', worker: 'e-a-w1' },
      { id: 'test', label: 'Run the tests', level: 'normal', line: 'cargo test -q', folder: wt, why: 'Check it.' },
      { id: 'clean', label: 'Clean', level: 'needs-review', line: 'git clean -fdx target', folder: main, why: 'It deletes files.' },
    ],
  });
}

test('every contract-page example and an item of each level and predefined kind, put by the real script, reads back into the view equal to its draft', async (t) => {
  const { dir, wt } = store(t);
  const drafts = [...contractExamples(dir, wt), everyKind(dir, wt), more(dir, wt)];
  for (const d of drafts) routerItem(dir, d);
  const log = new RouterLog({ root: dir });
  const v = await drawn(log, [dir, wt]);
  assert.deepEqual(v.problems, []);
  for (const d of drafts) {
    const row = v.rows.find((r) => r.id === d.id);
    assert.ok(row !== undefined, String(d.id));
    assert.deepEqual(row.item, d, String(d.id));
  }
  // The examples' tree: the epic, its plan (waiting on you) and its result under it.
  const ids = v.rows.map((r) => [r.id, r.depth]);
  assert.deepEqual(ids.filter(([id]) => String(id).startsWith('e-applive')), [['e-applive', 0], ['e-applive-w1', 1], ['e-applive-w1-result', 1]]);
  // The example's needs-review action stays needs review; its normal one stays normal.
  const result = v.rows.find((r) => r.id === 'e-applive-w1-result');
  assert.deepEqual(result?.acts.map((a) => [a.id, a.level]), [['sign', 'predefined'], ['merge', 'predefined'], ['test', 'normal'], ['clean', 'needs-review']]);
});

test('item-del and a re-put redraw', async (t) => {
  const { dir, wt } = store(t);
  const log = new RouterLog({ root: dir });
  routerItem(dir, bare('one', { title: 'First words' }));
  routerItem(dir, bare('two'));
  assert.deepEqual((await drawn(log, [dir, wt])).rows.map((r) => r.id).sort(), ['one', 'two']);
  routerApp(dir, 'item', 'del', 'two');
  assert.deepEqual((await drawn(log, [dir, wt])).rows.map((r) => r.id), ['one']);
  routerItem(dir, bare('one', { title: 'Second words' }));
  const v = await drawn(log, [dir, wt]);
  assert.equal(v.rows[0]?.item?.title, 'Second words');
});

/** ActParts over a view built from `log`, recording what would run. */
function recording(view: () => View, wts: string[]) {
  const seen = { terminal: [] as Array<[string, string | null]>, opened: [] as string[], reviews: 0 };
  const parts: ActParts = {
    view,
    main: async () => wts[0] as string,
    worktrees: async () => wts,
    run: async () => ({ done: false, why: 'no git item in this world' }),
    terminal: async (folder, line) => (seen.terminal.push([folder, line]), { done: true }),
    review: async () => (seen.reviews++, true),
    answer: async () => ({ done: false, why: 'no router' }),
    open: async (target) => (seen.opened.push(target.kind), { done: true }),
  };
  return { parts, seen };
}

test('start sets the sync mark: the banner is on, normal and needs-review actions wait, predefined ones and links still act; sync end clears it', async (t) => {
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
  assert.equal(seen.reviews, 0, 'no dialog while it waits');
  assert.deepEqual(await act(parts, { item: 'more-kinds', action: 'term' }), { done: true });
  assert.deepEqual(await act(parts, { item: 'linked', action: 'open' }), { done: true });
  assert.deepEqual(seen.opened, ['web']);
  routerApp(dir, 'sync', 'end');
  live = await drawn(log, [dir, wt]);
  assert.equal(live.catchingUp, null);
  const done: Change = await act(parts, { item: 'more-kinds', action: 'test' });
  assert.deepEqual(done, { done: true });
  assert.deepEqual(seen.terminal.at(-1), [wt, 'cargo test -q']);
});

test('a state.json item broken by hand (as no script would) is one problem line; the others still draw', async (t) => {
  const { dir, wt } = store(t);
  routerItem(dir, bare('good'));
  routerItem(dir, bare('bad'));
  routerItem(dir, bare('kid', { parent: 'bad' }));
  const file = path.join(appDir(dir), 'state.json');
  const state = JSON.parse(readFileSync(file, 'utf8'));
  state.items.bad.item.badges = [{ text: 'x'.repeat(25), tone: 'info' }];
  writeFileSync(file, JSON.stringify(state));
  const v = await drawn(new RouterLog({ root: dir }), [dir, wt]);
  assert.deepEqual(v.problems, [{ id: 'bad', why: 'badges must be 0-6 of {text: 1-24 visible characters, tone}' }]);
  const by = Object.fromEntries(v.rows.map((r) => [r.id, r]));
  assert.equal(by.bad?.item, null);
  assert.equal(by.kid?.depth, 1, 'its child still draws, under its line');
  assert.ok(by.good?.item !== null && by.kid?.item !== null);
});

test('the drift test: the reader\'s fields, kinds, tones, caps and character rule are router-app.sh\'s', () => {
  const script = readFileSync(path.join(REPO, 'scripts', 'router-app.sh'), 'utf8');
  const list = (start: string): string[] => {
    const at = script.indexOf(start);
    assert.ok(at >= 0, `router-app.sh has no ${start}`);
    const from = at + start.length;
    const end = from + script.slice(from).search(/[\])]/);
    return script.slice(from, end).split(',').map((w) => w.trim().replace(/^"|"$/g, '')).sort();
  };
  assert.deepEqual(list('def fields: ['), [...LIVE_FIELDS].sort());
  assert.deepEqual(list('def kinds: ['), [...LIVE_KINDS].sort());
  assert.deepEqual(list('def tone: type == "string" and IN('), [...LIVE_TONES].sort());
  const c = LIVE_CAPS;
  for (const piece of [
    `utf8bytelength > ${c.draft}`,
    `length) >= ${c.items}`,
    `) > ${c.depth} then "ERR an item tree`,
    `.title | str(1; ${c.title})`,
    `.word | str(1; ${c.word})`,
    `.badges | list(${c.badges};`,
    `(.text | str(1; ${c.badge}))`,
    `.tags | list(${c.tags}; whole("[a-z0-9][a-z0-9-]{0,23}"))`,
    `.text | list(${c.textLines}; str(1; ${c.textLine}))`,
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
  const def = script.slice(from, script.indexOf('def str($lo; $hi)', from));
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

test('E-APPTALK.W2: the real script and the reader refuse the item id message and a choice holding "Owner (app):", in the same words', (t) => {
  const { dir } = store(t);
  const refused = (item: Record<string, unknown>): string => {
    try {
      routerItem(dir, item);
    } catch (e) {
      const err = e as { status?: number; stderr?: Buffer | string };
      assert.equal(err.status, 2, 'refused, nothing written');
      return String(err.stderr).trim().replace(/^router-app: /, '');
    }
    assert.fail(`item put took ${String(item.id)}`);
  };
  const before = readFileSync(path.join(appDir(dir), 'state.json'), 'utf8');
  const message = bare('message');
  const why = refused(message);
  assert.equal(why, "the item id message is kept for the owner's messages");
  assert.deepEqual(readItem(message, 'message'), { ok: false, why });
  const prefixed = bare('ask', { actions: [{ id: 'answer', label: 'Answer', level: 'predefined', kind: 'answer', prompt: 'Which?', choices: ['Yes', 'Owner (app): go'], typed: false }] });
  const why2 = refused(prefixed);
  assert.equal(why2, 'action 0: a choice must not hold the owner\'s prefix Owner (app):');
  assert.deepEqual(readItem(prefixed, 'ask'), { ok: false, why: why2 });
  assert.equal(readFileSync(path.join(appDir(dir), 'state.json'), 'utf8'), before, 'nothing written');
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
