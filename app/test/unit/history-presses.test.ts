// A press recorded (src/main/history/presses.ts) on a fake starter: what a run or a terminal press keeps as it
// starts, and the one end each gets - a run's own end, a refusal with why, a throw (kept, then thrown on), typed or
// opened for a terminal - never two.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recordRun, recordTerminal, type PressStart, type PressStarter } from '../../src/main/history/presses.ts';
import type { PressEnd } from '../../src/main/history/record.ts';
import type { Item, Run } from '../../src/shared/contract.ts';

function starter() {
  const started: PressStart[] = [];
  const ends: PressEnd[][] = [];
  const rec: PressStarter = {
    start: async (_checkout, p) => {
      started.push(p);
      const mine: PressEnd[] = [];
      ends.push(mine);
      return { end: (e) => void mine.push(e) };
    },
  };
  return { rec, started, ends };
}

const ITEM = { id: 'result/E-X.W1@abcdef0', branch: 'wu/E-X/w1-a', tip: 'abcdef0' } as Item;
const RUN = { project: 'p0', item: ITEM.id, branch: ITEM.branch, kind: 'sign', line: 'keel mr confirm wu abcdef0', folder: '/w', startedAt: 'S', endedAt: 'E', state: 'done', code: 0, output: '', cut: false, note: '', needsInput: false } as Run;
const FROM = { code: 'e-x-w1', action: 'sign', kind: 'sign-off', level: 'predefined' };

test("a screen's run keeps the git item and its run kind; a router item's keeps the item's code, action, kind and level", async () => {
  const s = starter();
  await recordRun(s.rec, '/main', 'sign', ITEM, undefined, async () => ({ done: false, why: 'cancelled: nothing ran' }));
  await recordRun(s.rec, '/main', 'sign', ITEM, FROM, async () => ({ done: false, why: 'x' }));
  assert.deepEqual(s.started, [
    { source: 'screen', item: ITEM.id, action: 'sign', kind: 'sign', level: null, branch: ITEM.branch, tip: ITEM.tip, folder: null, line: null },
    { source: 'item', item: 'e-x-w1', action: 'sign', kind: 'sign-off', level: 'predefined', branch: ITEM.branch, tip: ITEM.tip, folder: null, line: null },
  ]);
  assert.deepEqual(s.ends, [[{ state: 'refused', why: 'cancelled: nothing ran' }], [{ state: 'refused', why: 'x' }]]);
});

test("a run that starts ends by its own end, once: its state, exit, time, note, folder and line", async () => {
  const s = starter();
  let fire: (run: Run) => void = () => undefined;
  assert.deepEqual(await recordRun(s.rec, '/main', 'sign', ITEM, FROM, async (onEnd) => ((fire = onEnd), { done: true })), { done: true });
  assert.deepEqual(s.ends, [[]], 'no end until the run ends');
  fire({ ...RUN, state: 'failed', code: 3, note: 'It needs input.' });
  assert.deepEqual(s.ends, [[{ state: 'failed', exit: 3, ended: 'E', why: 'It needs input.', folder: '/w', line: RUN.line }]]);
});

test('a run whose start throws is kept refused with why, and the throw goes on', async () => {
  const s = starter();
  await assert.rejects(recordRun(s.rec, '/main', 'merge', ITEM, undefined, async () => Promise.reject(new Error('git died'))), /git died/);
  assert.deepEqual(s.ends, [[{ state: 'refused', why: 'git died' }]]);
});

test('a terminal press keeps its folder and line: typed with a line, opened without, refused with why', async () => {
  const s = starter();
  await recordTerminal(s.rec, '/main', '/w', 'cargo test', { ...FROM, kind: 'normal', level: 'normal' }, async () => ({ done: true }));
  await recordTerminal(s.rec, '/main', '/w', null, { ...FROM, kind: 'terminal' }, async () => ({ done: true }));
  await recordTerminal(s.rec, '/main', '/w', 'ls', FROM, async () => ({ done: false, why: 'no window' }));
  assert.deepEqual(s.started.map((p) => [p.source, p.kind, p.folder, p.line]), [['item', 'normal', '/w', 'cargo test'], ['item', 'terminal', '/w', null], ['item', 'sign-off', '/w', 'ls']]);
  assert.deepEqual(s.ends, [[{ state: 'typed' }], [{ state: 'opened' }], [{ state: 'refused', why: 'no window' }]]);
});

test("a router item's attach action and the Workers screen's Attach are kept as what they came from: source item with its code and level, source screen with the worker's name and no level", async () => {
  const s = starter();
  await recordTerminal(s.rec, '/main', '/w', 'claude attach S-1', { code: 'w2', action: 'attach', kind: 'attach', level: 'predefined' }, async () => ({ done: true }));
  await recordTerminal(s.rec, '/main', '/w', 'claude attach S-1', { item: 'e-a-w2', action: 'attach', kind: 'attach' }, async () => ({ done: true }));
  assert.deepEqual(s.started, [
    { source: 'item', item: 'w2', action: 'attach', kind: 'attach', level: 'predefined', branch: null, tip: null, folder: '/w', line: 'claude attach S-1' },
    { source: 'screen', item: 'e-a-w2', action: 'attach', kind: 'attach', level: null, branch: null, tip: null, folder: '/w', line: 'claude attach S-1' },
  ]);
  assert.deepEqual(s.ends, [[{ state: 'typed' }], [{ state: 'typed' }]]);
});
