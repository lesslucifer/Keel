// The window's one action path (acts.ts): an item's actions as a tile, a card or the popup draws them - the order,
// the care after the floor, the ellipsis, whether a press opens the popup, the per-item run lock and the run in its
// button - and the request each press sends, naming only an item, an action and what the owner typed.
import { describe, expect, test } from 'vitest';
import type { LiveAction, LiveRow, Run, View } from '../../src/shared/contract.ts';
import { itemId, resultItemId } from '../../src/shared/items.ts';
import { itemRunCode, runCode, SIGN_RUN_KINDS } from '../../src/shared/run.ts';
import { entriesOf, lineHash, requestOf, runLine, runningWords, unitOfSignOff, wordsOf } from '../../src/window/acts.ts';
import { VIEWS } from '../../src/window/fake/fixtures.ts';

const TIP = 'a'.repeat(40);
const AT = '2026-12-07T09:34:00+07:00';
const ITEM = 'e-x-w1';

const SIGN: LiveAction = { id: 'sign', label: 'Sign off', level: 'predefined', kind: 'sign-off', branch: 'wu/E-X/w1', tip: TIP };
const MERGE: LiveAction = { id: 'merge', label: 'Merge', level: 'predefined', kind: 'merge', branch: 'wu/E-X/w1', tip: TIP };
const RULE: LiveAction = { id: 'commit', label: 'Commit the rule files', level: 'predefined', kind: 'rule-commit', branch: 'wu/E-X/w1' };
const PUSH: LiveAction = { id: 'push', label: 'Push main', level: 'predefined', kind: 'push' };
const OPEN: LiveAction = { id: 'open', label: 'Open the plan', level: 'predefined', kind: 'open', link: { kind: 'web', url: 'https://example.com' } };
const ANSWER: LiveAction = { id: 'answer', label: 'Answer', level: 'predefined', kind: 'answer', prompt: 'Merge it?', choices: ['Yes', 'No'], typed: true };
const LINE: LiveAction = { id: 'test', label: 'Run the tests', level: 'needs-review', line: 'pnpm test', folder: '/Users/you/code/keel', why: 'It writes output.' };
const NORMAL: LiveAction = { id: 'check', label: 'Check', level: 'normal', line: 'pnpm -C app test', folder: '/Users/you/code/keel', why: 'A quick check.' };

function rowOf(actions: readonly LiveAction[], acts?: LiveRow['acts']): LiveRow {
  return {
    id: ITEM,
    depth: 0,
    top: ITEM,
    n: 1,
    at: AT,
    item: { schema: 'item/v2', code: ITEM, type: 'wu', name: 'W1: the thing', description: [], status: 'to-sign', badges: [], links: [], actions: [...actions], 'needs-user': true },
    problem: null,
    acts: acts ?? actions.map((a) => ({ id: a.id, level: a.level, raised: null })),
    waits: true,
  };
}

function runOf(kind: 'running' | 'done' | 'failed', action = 'sign', startedAt = '2026-12-07T09:30:00+07:00'): Run {
  return {
    project: 'p0a1b2c3d',
    item: itemRunCode(ITEM),
    action: runCode(action, 25),
    branch: 'wu/E-X/w1',
    kind: 'sign',
    line: 'keel mr confirm wu aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa --as you',
    folder: '/Users/you/code/keel',
    startedAt,
    endedAt: kind === 'running' ? null : '2026-12-07T09:30:30+07:00',
    state: kind,
    code: kind === 'done' ? 0 : kind === 'failed' ? 2 : null,
    output: '',
    cut: false,
    note: '',
    needsInput: false,
  };
}

const viewWith = (change: (v: View) => void): View => {
  const v = structuredClone(VIEWS.live);
  change(v);
  return v;
};

test('one entry per action, in the router\'s order', () => {
  const row = rowOf([SIGN, LINE, OPEN, MERGE]);
  expect(entriesOf(row, [], null, 'tile').map((e) => e.id)).toEqual(['sign', 'test', 'open', 'merge']);
});

test('care comes from the act\'s level after the floor, never the router\'s own level when the floor raised it', () => {
  const row = rowOf([NORMAL, LINE, SIGN], [
    { id: 'check', level: 'needs-review', raised: 'it writes git notes' },
    { id: 'test', level: 'needs-review', raised: null },
    { id: 'sign', level: 'predefined', raised: null },
  ]);
  expect(entriesOf(row, [], null, 'tile').map((e) => e.care)).toEqual(['asks first', 'asks first', 'none']);
});

test('words end in … for a sign-off, merge, rule commit, push or a needs-review line, and on a tile or card for every action that opens the popup', () => {
  const row = rowOf([SIGN, MERGE, RULE, PUSH, LINE, OPEN, ANSWER]);
  const tile = new Map(entriesOf(row, [], null, 'tile').map((e) => [e.id, e.words]));
  expect(tile.get('sign')).toBe('Sign off…');
  expect(tile.get('merge')).toBe('Merge…');
  expect(tile.get('commit')).toBe('Commit the rule files…');
  expect(tile.get('push')).toBe('Push main…');
  expect(tile.get('test')).toBe('Run the tests…');
  expect(tile.get('open')).toBe('Open the plan');
  expect(tile.get('answer')).toBe('Answer…');
  const popup = new Map(entriesOf(row, [], null, 'popup').map((e) => [e.id, e.words]));
  expect(popup.get('open')).toBe('Open the plan');
  expect(popup.get('sign')).toBe('Sign off…');
  expect(wordsOf(MERGE, 'predefined', false)).toBe('Merge…');
  expect(wordsOf({ ...MERGE, label: 'Merge…' }, 'predefined', false)).toBe('Merge…');
});

test('a tile or card press opens the popup for a rule commit, an answer, a sign-off whose review is not a PASS and every normal or needs-review line; nothing in the popup opens it', () => {
  const v = viewWith((view) => {
    view.git = { ...(view.git as View['git'] & object), reviews: { [TIP]: { verdict: 'FAIL', blockers: 2, importants: 0 } } };
  });
  const unit = unitOfSignOff(v, SIGN);
  expect(unit).toBe(resultItemId('wu/E-X/w1', TIP, false));
  const row = rowOf([SIGN, MERGE, RULE, PUSH, OPEN, ANSWER, LINE, NORMAL], [
    { id: 'sign', level: 'predefined', raised: null, unit: unit ?? undefined },
  ]);
  const unitOf = (act: LiveAction): string | null => (act.id === 'sign' ? unit : null);
  const opens = new Map(entriesOf(row, [], null, 'tile', unitOf).map((e) => [e.id, e.opens]));
  expect(opens.get('commit')).toBe(true);
  expect(opens.get('answer')).toBe(true);
  expect(opens.get('sign')).toBe(true);
  expect(opens.get('test')).toBe(true);
  expect(opens.get('check')).toBe(true);
  expect(opens.get('merge')).toBe(false);
  expect(opens.get('push')).toBe(false);
  expect(opens.get('open')).toBe(false);
  expect(entriesOf(row, [], null, 'popup', unitOf).every((e) => !e.opens)).toBe(true);
});

test('a sign-off whose review passed, or that names no unit, opens nothing; a failed or waived review derives the git unit', () => {
  const passed = viewWith((view) => {
    view.git = { ...(view.git as View['git'] & object), reviews: { [TIP]: { verdict: 'PASS', blockers: 0, importants: 0 } } };
  });
  expect(unitOfSignOff(passed, SIGN)).toBeNull();
  const noNote = viewWith((view) => {
    view.git = { ...(view.git as View['git'] & object), reviews: {} };
  });
  expect(unitOfSignOff(noNote, SIGN)).toBe(resultItemId('wu/E-X/w1', TIP, false));
  expect(unitOfSignOff(noNote, MERGE)).toBeNull();
});

test('E-APPBUILD.W9: a sign-off\'s unit is the list\'s own result item for its branch and tip, its branch in the id (the owner\'s run: the waiver step found no unit)', () => {
  const failed = viewWith((view) => {
    view.git = { ...(view.git as View['git'] & object), reviews: { [TIP]: { verdict: 'FAIL', blockers: 2, importants: 1 } } };
  });
  const unit = unitOfSignOff(failed, SIGN);
  expect(unit).toMatch(/^result\/E-X\.W1-[0-9a-f]{8}@a{12}$/);
  expect(unit).not.toBe(itemId('result', 'E-X.W1', TIP));
  expect(unitOfSignOff(failed, { ...SIGN, branch: 'wu/E-X/w1-other' })).not.toBe(unit);
  expect(unitOfSignOff(failed, { ...SIGN, branch: 'epic/E-X' })).toBe(itemId('epic-result', 'E-X', TIP));
});

test('while an action runs its button shows the run and every other button of the item is off', () => {
  const row = rowOf([SIGN, MERGE]);
  const running = runOf('running');
  const entries = entriesOf(row, [running], null, 'tile');
  expect(entries[0]).toMatchObject({ id: 'sign', running: true, off: false });
  expect(entries[0]?.run?.state).toBe('running');
  expect(entries[1]).toMatchObject({ id: 'merge', running: false, off: true, run: null });
});

test('an ended run rests its button and follows it, until another action of the item runs', () => {
  const row = rowOf([SIGN, MERGE]);
  const ended = runOf('done');
  const resting = entriesOf(row, [ended], null, 'tile');
  expect(resting[0]).toMatchObject({ id: 'sign', running: false, off: false });
  expect(resting[0]?.run?.state).toBe('done');
  const next = runOf('running', 'merge');
  const pressed = entriesOf(row, [ended, next], null, 'tile');
  expect(pressed[0]?.run).toBeNull();
  expect(pressed[0]?.off).toBe(true);
  expect(pressed[1]).toMatchObject({ running: true, off: false });
});

test('E-APPBUILD.W9: a sign-off runs on its git item, and the button it was pressed on finds it by the press: running, then its end', () => {
  const row = rowOf([SIGN, MERGE]);
  const onGit = (kind: 'running' | 'done'): Run => ({ ...runOf(kind), item: itemRunCode('result/E-X.W1-0a1b2c3d@aaaaaaaaaaaa'), action: runCode('sign', 25), from: { item: itemRunCode(ITEM), action: runCode('sign', 25) } });
  const running = entriesOf(row, [onGit('running')], null, 'popup');
  expect(running[0]).toMatchObject({ id: 'sign', running: true, off: false });
  expect(running[1]).toMatchObject({ id: 'merge', off: true, run: null });
  expect(entriesOf(row, [onGit('done')], null, 'popup')[0]?.run?.state).toBe('done');
  const elsewhere: Run = { ...onGit('running'), from: { item: itemRunCode('e-other'), action: runCode('sign', 25) } };
  expect(entriesOf(row, [elsewhere], null, 'popup')[0]).toMatchObject({ running: false, off: false, run: null });
});

test('E-APPBUILD.W9: a waiver step runs on the sign-off\'s git unit, and the sign-off\'s button shows that run', () => {
  const unit = 'result/E-X.W1-0a1b2c3d@aaaaaaaaaaaa';
  const row = rowOf([SIGN, MERGE], [{ id: 'sign', level: 'predefined', raised: null, unit }]);
  const waive: Run = { ...runOf('done'), item: itemRunCode(unit), action: runCode('waive', 25), kind: 'waive' };
  const entries = entriesOf(row, [waive], null, 'popup');
  expect(entries[0]?.run?.kind).toBe('waive');
  expect(entries[1]?.run).toBeNull();
  expect(entriesOf(rowOf([SIGN, MERGE]), [waive], null, 'popup')[0]?.run).toBeNull();
  // A merge on the same result (a waived review, signed, now to merge) is never the sign-off's run (review lead a).
  const merge: Run = { ...runOf('running', 'merge'), item: itemRunCode(unit), action: runCode('merge', 25), kind: 'merge' };
  expect(entriesOf(row, [merge], null, 'popup')[0]).toMatchObject({ id: 'sign', run: null, running: false });
});

test('E-APPBUILD.W9 review round 1: every shared sign-off run kind shows on the sign-off\'s button on its unit', () => {
  const unit = 'result/E-X.W1-0a1b2c3d@aaaaaaaaaaaa';
  const row = rowOf([SIGN, MERGE], [{ id: 'sign', level: 'predefined', raised: null, unit }]);
  for (const kind of SIGN_RUN_KINDS) {
    const run: Run = { ...runOf('done'), item: itemRunCode(unit), action: runCode(kind, 25), kind };
    expect(entriesOf(row, [run], null, 'popup')[0]?.run?.kind, kind).toBe(kind);
  }
});

test('a command is off while the router catches up; a predefined action is not', () => {
  const row = rowOf([SIGN, LINE]);
  const entries = entriesOf(row, [], '2026-12-07T09:00:00+07:00', 'tile');
  expect(entries[0]?.off).toBe(false);
  expect(entries[1]?.off).toBe(true);
  expect(entriesOf(row, [], null, 'tile')[1]?.off).toBe(false);
});

test('a press sends live.act with the item and the action, and an answer its choice or text', async () => {
  const row = rowOf([SIGN, ANSWER]);
  await expect(requestOf(ITEM, SIGN)).resolves.toEqual({ name: 'live.act', args: { item: ITEM, action: 'sign' } });
  await expect(requestOf(ITEM, ANSWER, { kind: 'choice', choice: 'Yes' })).resolves.toEqual({ name: 'live.act', args: { item: ITEM, action: 'answer', choice: 'Yes' } });
  await expect(requestOf(ITEM, ANSWER, { kind: 'text', text: 'After the gate' })).resolves.toEqual({ name: 'live.act', args: { item: ITEM, action: 'answer', text: 'After the gate' } });
  const request = await requestOf(ITEM, LINE);
  expect(request.name).toBe('live.act');
  const args = request.args as Record<string, string>;
  expect(args.hash).toMatch(/^[0-9a-f]{64}$/);
  const line = LINE as { line: string; folder: string };
  expect(args.hash).toBe(await lineHash(line.line, line.folder));
});

test('the waiver steps, Sign off, Code changes and Copy send their own requests with the git unit and what was typed', async () => {
  const row = rowOf([SIGN]);
  const unit = itemId('result', 'E-X.W1', TIP);
  await expect(requestOf(ITEM, SIGN, { kind: 'waive', reason: 'The review found markup only' }, unit)).resolves.toEqual({ name: 'run.waive', args: { item: unit, reason: 'The review found markup only' } });
  await expect(requestOf(ITEM, SIGN, { kind: 'waive-confirm', reason: 'why', code: 'abcdef123456' }, unit)).resolves.toEqual({ name: 'run.waive-confirm', args: { item: unit, reason: 'why', code: 'abcdef123456' } });
  await expect(requestOf(ITEM, SIGN, { kind: 'accept', code: 'abcdef123456' }, unit)).resolves.toEqual({ name: 'run.accept', args: { item: unit, code: 'abcdef123456' } });
  await expect(requestOf(ITEM, SIGN, { kind: 'sign' }, unit)).resolves.toEqual({ name: 'run.sign', args: { item: unit } });
  await expect(requestOf(ITEM, SIGN, { kind: 'changes' }, unit)).resolves.toEqual({ name: 'unit.changes', args: { item: unit } });
  await expect(requestOf(ITEM, ANSWER, { kind: 'copy', choice: 'Yes' })).resolves.toEqual({ name: 'live.copy', args: { item: ITEM, action: 'answer', choice: 'Yes' } });
  expect(row.item?.actions).toHaveLength(1);
});

test('no request names a line, a folder or a branch: only ids and what the owner typed', async () => {
  const requests = [
    await requestOf(ITEM, SIGN),
    await requestOf(ITEM, LINE),
    await requestOf(ITEM, SIGN, { kind: 'waive', reason: 'r' }, 'result/E-X.W1@aaaaaaaaaaaaa'),
    await requestOf(ITEM, SIGN, { kind: 'changes' }, 'result/E-X.W1@aaaaaaaaaaaaa'),
  ];
  for (const request of requests) expect(Object.keys(request.args)).not.toContain('line');
  for (const request of requests) expect(Object.keys(request.args)).not.toContain('folder');
  for (const request of requests) expect(Object.keys(request.args)).not.toContain('branch');
});

test('a waiver step without a git unit refuses to build a request', async () => {
  await expect(requestOf(ITEM, SIGN, { kind: 'sign' })).rejects.toThrow(/needs a git unit/);
});

test('a run line: running since the time, its end, a failure, its limit, a lost run, or its own note', () => {
  const now = new Date('2026-12-07T09:31:00+07:00');
  const running = runLine({ ...runOf('running'), startedAt: '2026-12-07T09:30:00+07:00' }, now);
  expect(running).toMatch(/^Running since .+\.$/);
  expect(runLine(runOf('done'), now)).toMatch(/^Ended after .+: exit 0\.$/);
  expect(runLine(runOf('failed'), now)).toMatch(/^Ended after .+: exit 2\./);
  expect(runLine({ ...runOf('done'), state: 'timed-out' }, now)).toMatch(/^Stopped after .+: it passed its time limit\.$/);
  expect(runLine({ ...runOf('done'), state: 'lost' }, now)).toBe('Lost: the app stopped during it; its output was kept.');
  expect(runLine({ ...runOf('done'), note: 'It needs input: open it in a terminal.' }, now)).toBe('It needs input: open it in a terminal.');
});

test('a running button reads its label, then the time it has run', () => {
  const run = { ...runOf('running'), startedAt: '2026-12-07T09:30:00+07:00' };
  expect(runningWords('Sign off…', run, new Date('2026-12-07T09:30:30+07:00'))).toBe('Sign off… - 30 s');
  expect(runningWords('Sign off…', run, new Date('2026-12-07T09:32:05+07:00'))).toBe('Sign off… - 2 min 5 s');
});
