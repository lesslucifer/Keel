// E-APPLIVE.W3, the pure parts of the Items screen (item/v2 since E-APPHIST.W1): the item reader
// (shared/live.ts readItem), the tree and its order (buildLive), the floor (main/live/floor.ts effectiveLevel),
// the answer check (answerWhy), the alert key (alertKey) and the link targets (linkTarget).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LIVE_CAPS, LIVE_STATUS_TONES, LIVE_STATUSES, alertKey, answerWhy, buildLive, itemWhy, linkTarget, readItem } from '../../src/shared/live.ts';
import { effectiveLevel, floorReasons } from '../../src/main/live/floor.ts';
import type { LiveAction } from '../../src/shared/contract.ts';
import { contractExamples } from '../support/router.ts';

const MAIN = '/Users/you/keel';
const W1 = '/Users/you/keel-E-APPLIVE-w1';
const FOLDERS = [MAIN, W1];

const bare = (code: string, over: Record<string, unknown> = {}): Record<string, unknown> => ({
  schema: 'item/v2',
  code,
  type: 'notice',
  name: `Item ${code}`,
  description: [],
  status: 'planning',
  badges: [],
  links: [],
  actions: [],
  'needs-user': false,
  ...over,
});

const entry = (item: unknown, n = 1) => ({ n, at: '2026-11-30T10:00:00+07:00', item });

test('readItem takes each of the contract-page examples field for field (an alert, a history event, is not part of the item)', () => {
  const examples = contractExamples();
  assert.ok(examples.length >= 3);
  for (const ex of examples) {
    const r = readItem(ex, ex.code as string);
    assert.ok(r.ok, `${String(ex.code)}: ${r.ok ? '' : r.why}`);
    const { alert: _alert, ...item } = ex;
    assert.deepEqual(r.item, item);
  }
});

test('readItem takes each type with its rules: an epic on top; a wu with deps and a step under an epic; a notice anywhere', () => {
  for (const ok of [
    bare('e', { type: 'epic' }),
    bare('w', { type: 'wu', parent: 'e', deps: ['x', 'y'] }),
    bare('w', { type: 'wu', parent: 'e', deps: [] }),
    bare('w', { type: 'wu', parent: 'e' }),
    bare('w', { type: 'step', parent: 'e' }),
    bare('w', { type: 'notice' }),
    bare('w', { type: 'notice', parent: 'e' }),
    bare('w', { type: 'step', parent: 'e', deps: [] }),
    bare('w', { type: 'notice', deps: [] }),
    bare('w', { alert: { headline: 'h', lines: ['l'] } }),
  ]) {
    const r = readItem(ok, ok.code as string);
    assert.ok(r.ok, `${JSON.stringify(ok)}: ${r.ok ? '' : r.why}`);
  }
  assert.equal(readItem(bare('w', { alert: { headline: 'h', lines: ['l'] } }), 'w').ok && 'alert' in (readItem(bare('w', { alert: { headline: 'h', lines: ['l'] } }), 'w') as { item: object }).item, false, 'a draft\'s alert is never on the item');
});

test('the status list: twelve statuses, each with its colour, the contract\'s; one off the list, or an object, is refused', () => {
  assert.deepEqual({ ...LIVE_STATUS_TONES }, { planning: 'neutral', 'to-read': 'info', approved: 'good', building: 'info', 'in-review': 'info', 'to-sign': 'warn', merged: 'good', waiting: 'warn', blocked: 'warn', failed: 'bad', done: 'good', closed: 'neutral' });
  assert.equal(LIVE_STATUSES.length, 12);
  for (const status of LIVE_STATUSES) assert.ok(readItem(bare('a', { status }), 'a').ok, status);
  for (const status of ['', 'Building', 'to read', 'ready', { word: 'x', tone: 'info' }, null, 7]) assert.equal(readItem(bare('a', { status }), 'a').ok, false, JSON.stringify(status));
});

test('an item/v1 draft fails, naming item/v2', () => {
  const v1 = { schema: 'item/v1', id: 'a', title: 'T', status: { word: 'x', tone: 'neutral' }, badges: [], tags: [], text: [], links: [], actions: [], 'needs-you': false };
  const r = readItem(v1, 'a');
  assert.equal(r.ok, false);
  assert.match(itemWhy(v1, 'a') ?? '', /^schema must be "item\/v2" \(an item\/v1 draft is refused: write item\/v2\)$/, 'the schema is judged first');
  assert.match(itemWhy({ ...bare('a'), schema: 'item/v1' }, 'a') ?? '', /schema must be "item\/v2"/);
});

test('readItem refuses each broken field with its reason, in router-app.sh\'s words', () => {
  const cases: Array<[Record<string, unknown>, RegExp]> = [
    [{ ...bare('a'), extra: 1 }, /^unknown key: extra$/],
    [(() => { const b = bare('a'); delete b.name; return b; })(), /^missing: name$/],
    [bare('a', { schema: 'item/v1' }), /^schema must be "item\/v2" \(an item\/v1 draft is refused: write item\/v2\)$/],
    [bare('a', { code: 'b' }), /code must be a, the file name/],
    [bare('a', { type: 'part' }), /type must be epic\|wu\|step\|notice/],
    [bare('a', { type: 'epic', parent: 'b' }), /^an epic has no parent$/],
    [bare('a', { parent: 'a' }), /parent must be another item code/],
    [bare('a', { parent: 'A B' }), /parent must be another item code/],
    [bare('a', { type: 'wu' }), /^a wu needs its epic item as parent$/],
    [bare('a', { type: 'step' }), /^a step needs its epic item as parent$/],
    [bare('a', { type: 'step', parent: 'e', deps: ['b'] }), /^deps are for a wu only$/],
    [bare('a', { type: 'wu', parent: 'e', deps: ['a'] }), /deps must be 0-8 distinct item codes, never the item itself/],
    [bare('a', { type: 'wu', parent: 'e', deps: ['b', 'b'] }), /deps must be 0-8 distinct item codes/],
    [bare('a', { type: 'wu', parent: 'e', deps: ['B'] }), /deps must be 0-8 distinct item codes/],
    [bare('a', { name: '' }), /name must be 1-120/],
    [bare('a', { status: 'ready' }), /status must be one of planning\|to-read/],
    [bare('a', { status: { word: 'x', tone: 'info' } }), /status must be one of/],
    [bare('a', { badges: [{ text: 'x', tone: 'loud' }] }), /badges must be/],
    [bare('a', { badges: [{ text: 'x', tone: 'info' }, { text: 'x', tone: 'good' }] }), /badges must be 0-8 of .*texts distinct/],
    [bare('a', { description: [''] }), /description must be 0-20 lines of 1-400/],
    [bare('a', { description: 'one line' }), /description must be/],
    [bare('a', { links: [{ label: 'x', kind: 'doc', path: 'docs/../x.html', tip: 'a'.repeat(40) }] }), /links must be/],
    [bare('a', { links: [{ label: 'x', kind: 'web', url: 'javascript:alert(1)' }] }), /links must be/],
    [bare('a', { links: [{ label: 'x', kind: 'diff', branch: 'main' }] }), /links must be/],
    [bare('a', { actions: [{ id: 'x', label: 'X', level: 'urgent', line: 'ls', folder: MAIN, why: 'w' }] }), /level must be predefined\|normal\|needs-review/],
    [bare('a', { actions: [{ id: 'x', label: 'X', line: 'ls', folder: MAIN, why: 'w' }] }), /no level/],
    [bare('a', { actions: [{ id: 'x', label: 'X', level: 'predefined', kind: 'deploy' }] }), /a predefined kind must be one of sign-off\|merge/],
    [bare('a', { actions: [{ id: 'x', label: 'X', level: 'predefined', kind: 'sign-off', branch: 'wu/E-A/w1', tip: 'abc' }] }), /sign-off takes branch/],
    [bare('a', { actions: [{ id: 'x', label: 'X', level: 'predefined', kind: 'answer', prompt: 'p', choices: [], typed: false }] }), /answer takes prompt/],
    [bare('a', { actions: [{ id: 'x', label: 'X', level: 'needs-review', line: 'ls', folder: 'relative', why: 'w' }] }), /folder must be/],
    [bare('a', { actions: [{ id: 'x', label: 'X', level: 'needs-review', line: 'ls', folder: MAIN }] }), /a needs-review action is \{id, label, level, line, folder, why, limit\?\}/],
    [bare('a', { actions: [{ id: 'x', label: 'X', level: 'normal', line: 'ls', folder: MAIN, why: 'w' }] }), /a free line is always needs-review, never normal/],
    [bare('a', { actions: [{ id: 'x', label: 'X', level: 'needs-review', line: 'sh run.sh', folder: MAIN, why: 'w' }] }), /the command is inline, never sh, bash, source or a file under \.router\//],
    [bare('a', { actions: [{ id: 'x', label: 'X', level: 'needs-review', line: 'ls', folder: MAIN, why: 'w', limit: 0 }] }), /limit must be whole minutes 1-240/],
    [bare('a', { actions: [{ id: 'x', label: 'X', level: 'needs-review', line: 'ls', folder: MAIN, why: 'w' }, { id: 'x', label: 'Y', level: 'needs-review', line: 'ls', folder: MAIN, why: 'w' }] }), /action ids must be distinct/],
    [bare('a', { 'needs-user': 'yes' }), /needs-user must be true or false/],
    [bare('a', { alert: { headline: 'h', lines: [] } }), /alert must be/],
  ];
  for (const [item, why] of cases) {
    const r = readItem(item, 'a');
    assert.equal(r.ok, false, JSON.stringify(item));
    if (!r.ok) assert.match(r.why, why);
  }
});

test('readItem refuses a hidden character in any string: W1\'s list, the review M1 fillers included', () => {
  const hidden = ['\u0007', '\u007f', '\u0085', '​', '‎', '‮', ' ', '⁠', '⁦', '﻿', '�', '͏', 'ᅟ', 'ᅠ', 'ㅤ', 'ﾠ', '️', '\u{e0001}', '\u{e0100}', '­', '؜'];
  for (const h of hidden) {
    for (const item of [bare('a', { name: `x${h}y` }), bare('a', { description: [`x${h}`] }), bare('a', { badges: [{ text: `w${h}`, tone: 'info' }] }), bare('a', { actions: [{ id: 'x', label: 'X', level: 'needs-review', line: `ls${h}`, folder: MAIN, why: 'w' }] })]) {
      assert.equal(readItem(item, 'a').ok, false, `U+${(h.codePointAt(0) as number).toString(16)}`);
    }
  }
  // An emoji is one character, as jq counts it: a 120-emoji name is taken.
  assert.equal(readItem(bare('a', { name: '😀'.repeat(120) }), 'a').ok, true);
  assert.equal(readItem(bare('a', { name: '😀'.repeat(121) }), 'a').ok, false);
});

test('readItem takes each list at its cap and refuses one over', () => {
  const action = (i: number) => ({ id: `a${i}`, label: 'X', level: 'needs-review', line: 'ls', folder: MAIN, why: 'w' });
  const cases: Array<[string, (n: number) => unknown, number]> = [
    ['badges', (n) => Array.from({ length: n }, (_, i) => ({ text: `b${i}`, tone: 'info' })), 8],
    ['description', (n) => Array.from({ length: n }, (_, i) => `line ${i}`), 20],
    ['links', (n) => Array.from({ length: n }, (_, i) => ({ label: `l${i}`, kind: 'web', url: `https://example.com/${i}` })), 8],
    ['actions', (n) => Array.from({ length: n }, (_, i) => action(i)), 6],
  ];
  for (const [field, make, cap] of cases) {
    assert.equal(readItem(bare('a', { [field]: make(cap) }), 'a').ok, true, `${field} at ${cap}`);
    assert.equal(readItem(bare('a', { [field]: make(cap + 1) }), 'a').ok, false, `${field} at ${cap + 1}`);
  }
  for (const [field, cap] of [['name', 120]] as const) {
    assert.equal(readItem(bare('a', { [field]: 'x'.repeat(cap) }), 'a').ok, true);
    assert.equal(readItem(bare('a', { [field]: 'x'.repeat(cap + 1) }), 'a').ok, false);
  }
  assert.equal(readItem(bare('a', { description: ['x'.repeat(400)] }), 'a').ok, true);
  assert.equal(readItem(bare('a', { description: ['x'.repeat(401)] }), 'a').ok, false);
  assert.equal(readItem(bare('a', { type: 'wu', parent: 'e', deps: Array.from({ length: 8 }, (_, i) => `d${i}`) }), 'a').ok, true);
  assert.equal(readItem(bare('a', { type: 'wu', parent: 'e', deps: Array.from({ length: 9 }, (_, i) => `d${i}`) }), 'a').ok, false);
  const one = (over: Record<string, unknown>) => readItem(bare('a', { actions: [{ id: 'x', label: 'X', level: 'needs-review', line: 'ls', folder: MAIN, why: 'w', ...over }] }), 'a').ok;
  assert.equal(one({ line: 'x'.repeat(1000) }), true);
  assert.equal(one({ line: 'x'.repeat(1001) }), false);
  assert.equal(one({ why: 'x'.repeat(400) }), true);
  assert.equal(one({ why: 'x'.repeat(401) }), false);
  assert.equal(one({ limit: 1 }), true);
  assert.equal(one({ limit: 240 }), true);
  assert.equal(one({ limit: 241 }), false);
  assert.equal(one({ limit: 1.5 }), false);
});

test('buildLive: children under their parent, needs-user first, then the status colour bad, warn, info, good, neutral, then n newest first', () => {
  const items = {
    calm: entry(bare('calm', { status: 'done' }), 5),
    bad: entry(bare('bad', { status: 'failed' }), 1),
    warn: entry(bare('warn', { status: 'blocked' }), 2),
    older: entry(bare('older', { status: 'planning' }), 3),
    newer: entry(bare('newer', { status: 'closed' }), 4),
    epic: entry(bare('epic', { type: 'epic', status: 'building' }), 6),
    plan: entry(bare('plan', { type: 'step', parent: 'epic', 'needs-user': true }), 7),
    deep: entry(bare('deep', { parent: 'plan' }), 8),
  };
  const v = buildLive(items, null);
  assert.deepEqual(v.rows.map((r) => [r.id, r.depth, r.top]), [
    ['epic', 0, 'epic'],
    ['plan', 1, 'epic'],
    ['deep', 2, 'epic'],
    ['bad', 0, 'bad'],
    ['warn', 0, 'warn'],
    ['calm', 0, 'calm'],
    ['newer', 0, 'newer'],
    ['older', 0, 'older'],
  ]);
  assert.equal(v.present, true);
  assert.equal(v.waiting, 1);
  assert.equal(v.rows[0]?.waits, true, 'a card with anything waiting on the owner comes first');
});

test('buildLive: a broken item is one problem line with its children under it; a missing parent is a problem line at the top', () => {
  const items = {
    good: entry(bare('good')),
    broken: entry({ ...bare('broken'), name: '' }),
    child: entry(bare('child', { parent: 'broken' })),
    orphan: entry(bare('orphan', { parent: 'gone' })),
    junk: 7,
  };
  const v = buildLive(items, null);
  const by = Object.fromEntries(v.rows.map((r) => [r.id, r]));
  assert.equal(by.broken?.item, null);
  assert.match(by.broken?.problem ?? '', /name must be 1-120/);
  assert.equal(by.child?.depth, 1);
  assert.equal(by.child?.top, 'broken');
  assert.ok(by.child?.item !== null);
  assert.match(by.orphan?.problem ?? '', /its parent gone is not in the store/);
  assert.equal(by.orphan?.depth, 0);
  assert.match(by.junk?.problem ?? '', /does not hold it/);
  assert.equal(by.good?.problem, null);
  assert.deepEqual(v.problems.map((p) => p.id).sort(), ['broken', 'junk', 'orphan']);
});

test('buildLive keeps LIVE_CAPS: the newest 100 items and one problem line for the rest; a fourth level is a problem line at the top; a 20000-deep chain does not throw (round 1, live.ts:266)', () => {
  // Over the items cap: the newest LIVE_CAPS.items drawn, the rest one problem line.
  const flat: Record<string, unknown> = {};
  for (let i = 1; i <= 250; i++) flat[`i${i}`] = entry(bare(`i${i}`), i);
  const f = buildLive(flat, null);
  assert.equal(f.rows.filter((r) => r.problem === null).length, LIVE_CAPS.items);
  assert.ok(f.rows.some((r) => r.id === 'i250') && !f.rows.some((r) => r.id === 'i1'));
  assert.equal(f.problems.length, 1);
  assert.match(f.problems[0]?.why ?? '', /250 items.*150 older ones are not drawn/);
  // A fourth level: a problem line at the top.
  const four = {
    a: entry(bare('a'), 1),
    b: entry(bare('b', { parent: 'a' }), 2),
    c: entry(bare('c', { parent: 'b' }), 3),
    d: entry(bare('d', { parent: 'c' }), 4),
  };
  const v4 = buildLive(four, null);
  const by = Object.fromEntries(v4.rows.map((r) => [r.id, r]));
  assert.equal(by.c?.depth, 2);
  assert.equal(by.d?.depth, 0);
  assert.match(by.d?.problem ?? '', /deeper than 3 levels/);
  // A hand-broken store: a chain 20000 deep is drawn within the caps, not a thrown RangeError.
  const deep: Record<string, unknown> = { c0: entry(bare('c0'), 1) };
  for (let i = 1; i < 20000; i++) deep[`c${i}`] = entry(bare(`c${i}`, { parent: `c${i - 1}` }), i + 1);
  const vd = buildLive(deep, null);
  assert.ok(vd.rows.length <= LIVE_CAPS.items + 1);
  assert.ok(vd.rows.every((r) => r.depth < LIVE_CAPS.depth));
});

test('buildLive: no item is not present, with or without the sync mark (every router start sets it); one item is', () => {
  assert.equal(buildLive({}, null).present, false);
  const v = buildLive({}, '2026-11-30T14:02:00+07:00');
  assert.equal(v.present, false);
  assert.equal(buildLive({ a: entry(bare('a')) }, null).present, true);
  assert.equal(v.catchingUp, '2026-11-30T14:02:00+07:00');
});

test('buildLive: a wu or a step under anything but an epic is a problem line; under a broken parent or an epic it is not; a notice sits under anything', () => {
  const v = buildLive(
    {
      e: entry(bare('e', { type: 'epic' }), 1),
      w: entry(bare('w', { type: 'wu', parent: 'e' }), 2),
      s: entry(bare('s', { type: 'step', parent: 'e' }), 3),
      n: entry(bare('n'), 4),
      under: entry(bare('under', { parent: 'w' }), 9),
      bad: entry(bare('bad', { type: 'wu', parent: 'n' }), 5),
      worse: entry(bare('worse', { type: 'step', parent: 'w' }), 6),
      broken: entry({ ...bare('broken'), name: '' }, 7),
      kid: entry(bare('kid', { type: 'wu', parent: 'broken' }), 8),
    },
    null,
  );
  const by = Object.fromEntries(v.rows.map((r) => [r.id, r]));
  assert.equal(by.w?.problem, null);
  assert.equal(by.s?.problem, null);
  assert.equal(by.n?.problem, null);
  assert.equal(by.under?.problem, null, 'a notice under a wu');
  assert.match(by.bad?.problem ?? '', /its parent n is not an epic/);
  assert.match(by.worse?.problem ?? '', /its parent w is not an epic/);
  assert.equal(by.kid?.problem, null, 'a broken parent is its own line');
  assert.deepEqual(v.problems.map((p) => p.id).sort(), ['bad', 'broken', 'worse']);
});

const normal = (line: string, folder = W1): LiveAction => ({ id: 'x', label: 'X', level: 'normal', line, folder, why: 'w' });

test('the floor raises a normal action to needs review for each word on its list, anywhere in the line, with its reason', () => {
  const cases: Array<[string, RegExp]> = [
    ['keel mr confirm wu abc --as vuluu', /keel mr/],
    ['cargo test && git push origin main', /it pushes/],
    ['git -C . tag v1', /it tags/],
    ['git config user.name x', /git's settings/],
    ['git notes add -m x', /git notes/],
    ['ls; rm -rf target', /removes files/],
    ['ls | /bin/rm x', /removes files/],
    ['sudo make install', /another user/],
    ['echo $(whoami)', /inside the line/],
    ['echo `whoami`', /backtick/],
    ['eval "$X"', /eval/],
    ['sh -c "ls"', /sh -c/],
    ['bash -lc ls', /bash -c/],
    ['cat /etc/passwd', /outside the project: \/etc\/passwd/],
    ['cp x --to=/tmp/y', /outside the project: \/tmp\/y/],
  ];
  for (const [line, why] of cases) {
    const e = effectiveLevel(normal(line), FOLDERS);
    assert.equal(e.level, 'needs-review', line);
    assert.match(e.raised ?? '', why, line);
  }
});

test('the floor sees through backslashes: \\rm and r\\m are rm, \\sudo and gi\\t pu\\sh are on the list (round 1, floor.ts:22)', () => {
  const cases: Array<[string, RegExp]> = [
    ['\\rm -rf docs', /removes files/],
    ['r\\m -rf docs', /removes files/],
    ['ls; \\sudo make', /another user/],
    ['gi\\t pu\\sh origin main', /it pushes/],
  ];
  for (const [line, why] of cases) {
    const e = effectiveLevel(normal(line), FOLDERS);
    assert.equal(e.level, 'needs-review', line);
    assert.match(e.raised ?? '', why, line);
  }
});

test('the floor raises a path it cannot place inside the project: ~, $HOME, a variable\'s path, a redirect to ~, and .. (round 1, floor.ts:53)', () => {
  for (const line of ['cat ~/.ssh/id_rsa', 'cp x ~', 'ls ~root/x', 'cat $HOME/.zshrc', 'cat ${HOME}/x', 'cd $HOME', 'cat $TMPDIR/x', 'echo x >~/.ssh/authorized_keys', 'echo x 2>>~/log', 'cat ../../etc/passwd', 'ls ..', 'cp x --to=~/y', 'cat docs/../../x']) {
    const e = effectiveLevel(normal(line), FOLDERS);
    assert.equal(e.level, 'needs-review', line);
    assert.match(e.raised ?? '', /a path outside the project/, line);
  }
  for (const line of ['ls docs/work', 'echo $X', 'git log --oneline -3', 'cat ./README.md', 'ls x..y']) {
    assert.deepEqual(effectiveLevel(normal(line), FOLDERS), { level: 'normal', raised: null }, line);
  }
});

test('the floor leaves a plain normal action alone, and a path inside the project\'s folders', () => {
  for (const line of ['cargo test -q router_items', 'pnpm --dir app test', `ls ${W1}/target`, `cat ${MAIN}/README.md`, 'git status', 'git log --oneline -3', 'rmdir-not-a-word x', 'echo prompt']) {
    assert.deepEqual(effectiveLevel(normal(line), FOLDERS), { level: 'normal', raised: null }, line);
  }
  assert.deepEqual(floorReasons('ls /Users/you/keel-E-APPLIVE-w1x', FOLDERS), ['it names a path outside the project: /Users/you/keel-E-APPLIVE-w1x'], 'a sibling folder is not inside');
});

test('the floor never lowers: needs review stays needs review whatever the line, and a predefined action is never re-levelled', () => {
  const review = (line: string): LiveAction => ({ id: 'x', label: 'X', level: 'needs-review', line, folder: W1, why: 'w' });
  assert.deepEqual(effectiveLevel(review('ls'), FOLDERS), { level: 'needs-review', raised: null });
  assert.equal(effectiveLevel(review('git push'), FOLDERS).level, 'needs-review');
  const pre: LiveAction = { id: 'p', label: 'Push', level: 'predefined', kind: 'push' };
  assert.deepEqual(effectiveLevel(pre, FOLDERS), { level: 'predefined', raised: null });
});

const answer: LiveAction = { id: 'answer', label: 'Approve or change', level: 'predefined', kind: 'answer', prompt: 'Approve?', choices: ['Approve', 'Change'], typed: true };

test('answerWhy: a choice must be one of the action\'s choices; a text only when typed is true, by the typed-text and W1\'s character rules', () => {
  assert.equal(answerWhy(answer, { choice: 'Approve' }), null);
  assert.equal(answerWhy(answer, { text: 'Change point two' }), null);
  assert.match(answerWhy(answer, { choice: 'Ship it' }) ?? '', /not one of its choices/);
  assert.match(answerWhy(answer, {}) ?? '', /one choice or one typed text/);
  assert.match(answerWhy(answer, { choice: 'Approve', text: 'x' }) ?? '', /one choice or one typed text/);
  assert.match(answerWhy({ ...answer, typed: false } as LiveAction, { text: 'x' }) ?? '', /takes one of its choices/);
  // The epic review (I5): an answer's text is never an argv - the stated rule, 1-1,000 visible characters by W1's
  // character rule; a leading - and 1,000 characters are taken, a line break, a format character or 1,001 are not.
  assert.equal(answerWhy(answer, { text: '- no, run W2 first' }), null);
  assert.equal(answerWhy(answer, { text: '--force' }), null);
  assert.equal(answerWhy(answer, { text: 'é'.repeat(1000) }), null);
  assert.match(answerWhy(answer, { text: 'é'.repeat(1001) }) ?? '', /1-1000 visible characters/);
  assert.match(answerWhy(answer, { text: 'two\nlines' }) ?? '', /1-1000 visible characters/);
  assert.match(answerWhy(answer, { text: 'x\u200b' }) ?? '', /1-1000 visible characters/);
  assert.match(answerWhy(answer, { text: '   ' }) ?? '', /1-1000 visible characters/);
  // B4: a choice is matched against the item's own list, whatever it starts with.
  const odd: LiveAction = { ...answer, choices: ['-1', '--force', 'a\u17b4b'] } as LiveAction;
  for (const choice of ['-1', '--force', 'a\u17b4b']) assert.equal(answerWhy(odd, { choice }), null, choice);
  assert.match(answerWhy(normal('ls'), { choice: 'Approve' }) ?? '', /no answer/);
  assert.match(answerWhy(undefined, { choice: 'Approve' }) ?? '', /no answer/);
});

test('alertKey: the project, the store (its first run), the item code and the number of the change that wrote the alert; one alert is one key (review round 1, I2)', () => {
  const a = { store: 'r.20261202-100000.1', seq: 12, code: 'p' };
  assert.equal(alertKey(a, 'proj'), 'proj/r.20261202-100000.1/p:12');
  assert.equal(alertKey(a, 'proj'), alertKey({ ...a }, 'proj'));
  assert.notEqual(alertKey(a, 'proj'), alertKey({ ...a, seq: 13 }, 'proj'), 'a new alert is a new key');
  assert.notEqual(alertKey(a, 'proj'), alertKey({ ...a, code: 'q' }, 'proj'));
  assert.notEqual(alertKey(a, 'proj'), alertKey(a, 'other'), 'another project');
  assert.notEqual(alertKey(a, 'proj'), alertKey({ ...a, store: 'r.20261203-090000.2' }, 'proj'), 'a store made again');
});

test('linkTarget: a doc to Open at its tip; a diff to its base by the launcher\'s grammar; a web link to the address dialog', () => {
  const tip = 'a'.repeat(40);
  assert.deepEqual(linkTarget({ label: 'Plan', kind: 'doc', path: 'docs/work/x.html', tip }), { open: 'doc', path: 'docs/work/x.html', tip });
  assert.deepEqual(linkTarget({ label: 'C', kind: 'diff', branch: 'wu/E-APPLIVE/w1-items' }), { open: 'diff', branch: 'wu/E-APPLIVE/w1-items', base: 'epic/E-APPLIVE' });
  assert.deepEqual(linkTarget({ label: 'C', kind: 'diff', branch: 'epic/E-APPLIVE' }), { open: 'diff', branch: 'epic/E-APPLIVE', base: 'main' });
  assert.deepEqual(linkTarget({ label: 'C', kind: 'diff', branch: 'wu/E-APPLIVE/w1-items_probe' }), { open: 'diff', branch: 'wu/E-APPLIVE/w1-items_probe', base: 'wu/E-APPLIVE/w1-items' });
  assert.deepEqual(linkTarget({ label: 'I', kind: 'web', url: 'https://example.com/a' }), { open: 'web', url: 'https://example.com/a' });
});

// E-APPTALK.W2: the item id kept for the owner's messages (A28) and a choice that holds his mark (A29).
test('readItem refuses the item code message, kept for the owner\'s messages, as item put does', () => {
  const r = readItem(bare('message'), 'message');
  assert.deepEqual(r, { ok: false, why: "the item code message is kept for the owner's messages" });
  // A reply to a message is an ordinary item code.
  assert.ok(readItem(bare('reply-m12'), 'reply-m12').ok);
  assert.ok(readItem(bare('messages'), 'messages').ok, 'only the exact code is kept');
});

test('readItem refuses an answer whose choice holds "Owner (app):", in item put\'s words; a prompt or label may name it', () => {
  const answer = (choices: string[]) => bare('ask', { actions: [{ id: 'answer', label: 'Answer', level: 'predefined', kind: 'answer', prompt: 'Which?', choices, typed: false }] });
  for (const c of ['Owner (app): go', 'go Owner (app):', 'xOwner (app):y']) {
    assert.deepEqual(readItem(answer(['Yes', c]), 'ask'), { ok: false, why: 'action 0: a choice must not hold the owner\'s prefix Owner (app):' }, c);
  }
  for (const c of ['Owner (app) go', 'owner (app): go', 'Owner: go']) assert.ok(readItem(answer([c]), 'ask').ok, c);
  const named = bare('ask', { actions: [{ id: 'answer', label: 'Owner (app): label', level: 'predefined', kind: 'answer', prompt: 'Owner (app): prompt', choices: ['Yes'], typed: true }] });
  assert.ok(readItem(named, 'ask').ok, 'the rule is the choices\' only');
});

test('W2, pairEnds: an answer <command>-end pairs with its normal or needs-review command wherever either sits; an -end with no such command is no end', async () => {
  const { pairEnds } = await import('../../src/shared/live.ts');
  const ans = (id: string): LiveAction => ({ id, label: 'How did it go?', level: 'predefined', kind: 'answer', prompt: 'How did it go?', choices: ['Done', 'Failed'], typed: true });
  const cmd = (id: string, level: 'normal' | 'needs-review' = 'normal'): LiveAction => ({ id, label: id, level, line: 'cargo test', folder: MAIN, why: 'Check it.' });
  const r = pairEnds([ans('test-end'), cmd('test'), cmd('clean', 'needs-review'), ans('clean-end'), ans('push-end'), { id: 'push', label: 'Push', level: 'predefined', kind: 'push' }, ans('gone-end')]);
  assert.deepEqual([...r.ends.entries()].map(([k, v]) => [k, v.id]), [['test', 'test-end'], ['clean', 'clean-end']]);
  assert.deepEqual([...r.paired].sort(), ['clean-end', 'test-end']);
  // A command whose -end is not an answer: nothing pairs.
  const other = pairEnds([cmd('test'), { id: 'test-end', label: 'x', level: 'predefined', kind: 'push' }, cmd('x-end')]);
  assert.equal(other.ends.size, 0);
  assert.equal(pairEnds([]).paired.size, 0);
});

test('W2, pairReplies: a top-level reply-<id> of a kept message, with its children, goes to that message; any other row stays in order', async () => {
  const { pairReplies } = await import('../../src/shared/live.ts');
  const v = buildLive({
    'reply-m2': entry(bare('reply-m2'), 5),
    'reply-m2-more': entry(bare('reply-m2-more', { parent: 'reply-m2' }), 6),
    'reply-m9': entry(bare('reply-m9'), 4),
    plan: entry(bare('plan', { parent: 'reply-m3x' }), 3),
    other: entry(bare('other'), 2),
    nested: entry(bare('reply-m1', { parent: 'other' }), 1),
  }, null);
  const before = '2026-11-30T09:00:00+07:00';
  const { rest, replies } = pairReplies(v.rows, [{ id: 'm1', at: before }, { id: 'm2', at: before }]);
  assert.deepEqual(replies.get('m2')?.map((r) => r.id), ['reply-m2', 'reply-m2-more']);
  assert.equal(replies.get('m1'), undefined, 'a reply under another item stays where it is');
  assert.deepEqual(rest.map((r) => r.id), v.rows.map((r) => r.id).filter((id) => id !== 'reply-m2' && id !== 'reply-m2-more'));
  assert.ok(rest.some((r) => r.id === 'reply-m9'), 'a reply whose message is not kept stays in the list');
  assert.deepEqual(pairReplies(v.rows, []).rest, v.rows);
  // Review round 1, I1: a reply put before its message (the same id, from before the kept messages were lost) is
  // not its reply: it stays in the list.
  const later = pairReplies(v.rows, [{ id: 'm2', at: '2026-11-30T10:00:01+07:00' }]);
  assert.equal(later.replies.size, 0);
  assert.deepEqual(later.rest, v.rows);
  // The same second answers: the store stamps whole seconds, the app's message keeps its milliseconds.
  assert.equal(pairReplies(v.rows, [{ id: 'm2', at: '2026-11-30T03:00:00.900Z' }]).replies.size, 1);
});

test('W2, messageText: Sent, Answered, Not sent with what to do, the outside line\'s words, no answer heard', async () => {
  const { messageText, MESSAGE_NOT_SENT_NO_ROUTER } = await import('../../src/shared/router.ts');
  const { NO_ROUTER_MESSAGE } = await import('../../src/shared/live.ts');
  const m = (more: Record<string, unknown> = {}) => ({ id: 'm1', at: '2026-12-01T07:00:00Z', text: 'hi', sent: null, why: null, line: null, answered: null, ...more });
  assert.match(messageText(m({ sent: '2026-12-01T07:00:01Z' }), NO_ROUTER_MESSAGE), /^Sent at \d\d:\d\d( [AP]M)?\.$/);
  assert.match(messageText(m({ sent: '2026-12-01T07:00:01Z', answered: '2026-12-01T07:05:00Z' }), NO_ROUTER_MESSAGE), /^Sent at \d\d:\d\d( [AP]M)?\. Answered at \d\d:\d\d( [AP]M)?\.$/);
  assert.equal(messageText(m({ why: NO_ROUTER_MESSAGE }), NO_ROUTER_MESSAGE), MESSAGE_NOT_SENT_NO_ROUTER);
  assert.equal(messageText(m({ why: 'your router runs outside the app (pid 4242).', line: 'Owner (app): message m1: hi' }), NO_ROUTER_MESSAGE), 'Not sent: your router runs outside the app (pid 4242). Type this line in its terminal:');
  assert.equal(messageText(m({ why: 'the router is stopping' }), NO_ROUTER_MESSAGE), 'Not sent: the router is stopping.');
  assert.equal(messageText(m(), NO_ROUTER_MESSAGE), 'Not sent: Keel did not hear back from the router. Send it again.');
});

test('W3, messageText: through the inbox of a router outside the app - sent there, Read once its watch took it, Not read when it refused it', async () => {
  const { messageText, clockOf } = await import('../../src/shared/router.ts');
  const { NO_ROUTER_MESSAGE } = await import('../../src/shared/live.ts');
  const sent = '2026-12-01T07:00:01Z';
  const read = '2026-12-01T07:00:30Z';
  const m = (more: Record<string, unknown> = {}) => ({ id: 'm1', at: '2026-12-01T07:00:00Z', text: 'hi', sent, why: null, line: null, answered: null, inbox: '1764572401000-m-0123abcd.line', read: null, refused: null, ...more });
  assert.equal(messageText(m(), NO_ROUTER_MESSAGE), `Sent at ${clockOf(sent)} to your router's inbox.`);
  assert.equal(messageText(m({ read }), NO_ROUTER_MESSAGE), `Sent at ${clockOf(sent)}. Read at ${clockOf(read)}.`);
  assert.equal(messageText(m({ read, answered: '2026-12-01T07:05:00Z' }), NO_ROUTER_MESSAGE), `Sent at ${clockOf(sent)}. Read at ${clockOf(read)}. Answered at ${clockOf('2026-12-01T07:05:00Z')}.`);
  assert.equal(messageText(m({ refused: 'it was written more than 30 minutes ago: send it again' }), NO_ROUTER_MESSAGE), `Sent at ${clockOf(sent)}. Not read: your router's inbox refused it (it was written more than 30 minutes ago: send it again). Send it again.`);
  // A message W2 kept (no inbox fields) reads as before.
  assert.equal(messageText({ id: 'm1', at: sent, text: 'hi', sent, why: null, line: null, answered: null }, NO_ROUTER_MESSAGE), `Sent at ${clockOf(sent)}.`);
});

test('epic review round 1, B1: a message never sent by the app but answered (the owner typed its line) reads Answered, and asks for no Copy', async () => {
  const { messageText, messageUnsent, clockOf } = await import('../../src/shared/router.ts');
  const { NO_ROUTER_MESSAGE } = await import('../../src/shared/live.ts');
  const answered = '2026-12-01T07:05:00Z';
  const m = (more: Record<string, unknown> = {}) => ({ id: 'm1', at: '2026-12-01T07:00:00Z', text: 'hi', sent: null, why: 'your router runs outside the app (pid 4242).', line: 'Owner (app): message m1: hi', answered: null, ...more });
  assert.equal(messageText(m({ answered }), NO_ROUTER_MESSAGE), `Answered at ${clockOf(answered)}.`);
  assert.equal(messageText(m({ why: NO_ROUTER_MESSAGE, line: null, answered }), NO_ROUTER_MESSAGE), `Answered at ${clockOf(answered)}.`);
  assert.equal(messageUnsent(m({ answered })), false);
  assert.equal(messageUnsent(m()), true);
  assert.equal(messageUnsent(m({ sent: '2026-12-01T07:00:01Z' })), false);
});

test('W2 review round 1: replyAnswers, a reply at or after its message to the second; highestReply, the floor for the next id', async () => {
  const { highestReply, replyAnswers, replyItemId } = await import('../../src/shared/live.ts');
  assert.equal(replyAnswers('2026-12-01T07:00:00.500Z', '2026-12-01T14:00:00+07:00'), true, 'the same second');
  assert.equal(replyAnswers('2026-12-01T07:00:00Z', '2026-12-01T14:05:00+07:00'), true);
  assert.equal(replyAnswers('2026-12-01T07:00:01Z', '2026-12-01T14:00:00+07:00'), false, 'a reply older than the message');
  assert.equal(replyAnswers('not a time', '2026-12-01T14:00:00+07:00'), false);
  assert.equal(replyAnswers('2026-12-01T07:00:00Z', ''), false);
  assert.equal(highestReply([]), 0);
  assert.equal(highestReply(['reply-m3', 'ready', 'reply-m12', 'reply-x9', 'reply-m', 'xreply-m99', 'reply-m7-more']), 12);
  assert.equal(replyItemId('m12'), 'reply-m12');
});

test('W2 review round 1: each rule has one copy - the owner\'s prefix is the mark and a space; the message id grammar is the bridge slot\'s', async () => {
  const { MESSAGE_ID_SOURCE, OWNER_MARK } = await import('../../src/shared/live.ts');
  const { MESSAGE_SLOT_SOURCE } = await import('../../src/shared/contract.ts');
  const { OWNER_PREFIX, answerContent, messageContent } = await import('../../src/main/router/answer.ts');
  assert.equal(OWNER_PREFIX, `${OWNER_MARK} `);
  assert.ok(answerContent('a', 'b', 'c').startsWith(OWNER_MARK) && messageContent('m1', 'x').startsWith(OWNER_MARK));
  assert.equal(MESSAGE_ID_SOURCE, MESSAGE_SLOT_SOURCE);
});

test("W3, W2's review point (a): replyEntryAt marks a message answered only by a stored entry whose item passes the item reader", async () => {
  const { replyEntryAt } = await import('../../src/shared/live.ts');
  const item = bare('reply-m1', { name: 'Reply', status: 'done', description: ['Added to the backlog.'] });
  const at = '2026-12-02T10:00:00+07:00';
  assert.equal(replyEntryAt({ 'reply-m1': { n: 3, at, item } }, 'm1'), at);
  assert.equal(replyEntryAt({}, 'm1'), null, 'no reply');
  assert.equal(replyEntryAt({ 'reply-m1': { n: 3, at, item } }, 'm2'), null, 'another message');
  // An entry written outside item put: a bare time, an item put would refuse, a wrong id, a missing n.
  assert.equal(replyEntryAt({ 'reply-m1': { at } }, 'm1'), null);
  assert.equal(replyEntryAt({ 'reply-m1': { n: 3, at, item: { ...item, status: 'loud' } } }, 'm1'), null);
  assert.equal(replyEntryAt({ 'reply-m1': { n: 3, at, item: { ...item, code: 'reply-m2' } } }, 'm1'), null);
  assert.equal(replyEntryAt({ 'reply-m1': { at, item } }, 'm1'), null);
  assert.equal(replyEntryAt({ 'reply-m1': { n: 3, at, item: { ...item, name: 'x\u0007' } } }, 'm1'), null);
});
