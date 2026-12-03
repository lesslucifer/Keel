// The app's record's row readers (src/main/history/record.ts) on fabricated rows: a good row of each table reads
// back whole; each column put off its shape, one at a time, leaves the row out (null), never thrown; and a run's
// end becomes a press's end.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answerOfRow, messageOfRow, pressOfRow, runEnd, PRESS_STATES } from '../../src/main/history/record.ts';
import { seeded, pick } from '../support/seeded.ts';

const MESSAGE = { n: 3, id: 'm3', at: '2026-12-03T09:00:00.000Z', text: 'look at the slow test', sent: '2026-12-03T09:00:01.000Z', why: null, line: null, answered: null, inbox: null, read: null, refused: null };
const ANSWER = { seq: 1, at: '2026-12-03T09:01:00.000Z', store: 'keel-1c.20261203-090000.42', item: 'e-x-w1', item_id: 2, item_seq: 7, action: 'plan', choice: 'Approve', text: null, route: 'host', inbox: null, line: null, sent: '2026-12-03T09:01:01.000Z', read: null, refused: null, why: null };
const PRESS = { seq: 4, at: '2026-12-03T09:02:00.000Z', source: 'item', store: 'keel-1c.20261203-090000.42', item: 'e-x-w1', item_id: 2, item_seq: 8, action: 'sign', kind: 'sign-off', level: 'predefined', branch: 'wu/E-X/w1-a', tip: 'abcdef0', folder: '/tmp/x', line: 'keel mr confirm wu abcdef0', state: 'done', exit: 0, ended: '2026-12-03T09:03:00.000Z', why: null };

/** Values no column of these tables takes: a number for a text, a text for an id, an object, an over-long text, an empty one. */
const BAD: readonly unknown[] = [{}, [], true, 1.5, 'x'.repeat(5001), '', -1];

function offShape(rng: () => number, row: Record<string, unknown>, keep: readonly string[]): Array<[string, unknown]> {
  const out: Array<[string, unknown]> = [];
  for (const key of Object.keys(row).filter((k) => !keep.includes(k))) {
    for (let i = 0; i < 4; i++) {
      const v = pick(rng, BAD);
      // A null is a good value for a nullable column; an empty or long text may be one for a free text column: only values its rule refuses count.
      out.push([key, v]);
    }
  }
  return out;
}

test('a good row of each table reads back whole', () => {
  const { n: _n, ...message } = MESSAGE;
  assert.deepEqual(messageOfRow(MESSAGE), message);
  assert.deepEqual(answerOfRow(ANSWER), ANSWER);
  assert.deepEqual(pressOfRow(PRESS), PRESS);
  assert.deepEqual(pressOfRow({ ...PRESS, source: 'screen', store: '', item: 'result/E-X.W1@abcdef0', item_id: null, item_seq: null, level: null, state: 'started', exit: null, ended: null }), { ...PRESS, source: 'screen', store: '', item: 'result/E-X.W1@abcdef0', item_id: null, item_seq: null, level: null, state: 'started', exit: null, ended: null });
  for (const state of PRESS_STATES) assert.equal(pressOfRow({ ...PRESS, state })?.state, state);
});

test('generated rows: any column off its shape leaves the row out, never throws', () => {
  const rng = seeded(0xa99d);
  // The free texts take any string up to their cap, so an empty one is good there: those keys are judged by their own cases below.
  const cases: Array<[string, (r: unknown) => unknown, Record<string, unknown>, readonly string[]]> = [
    ['message', messageOfRow, MESSAGE, ['n', 'why', 'line', 'refused']],
    ['answer', answerOfRow, ANSWER, ['store', 'choice', 'text', 'inbox', 'line', 'refused', 'why']],
    ['press', pressOfRow, PRESS, ['store', 'level', 'branch', 'tip', 'folder', 'line', 'why']],
  ];
  for (const [name, read, row, free] of cases) {
    for (const [key, v] of offShape(rng, row, free)) {
      assert.equal(read({ ...row, [key]: v }), null, `${name}.${key} = ${JSON.stringify(v)?.slice(0, 40)}`);
    }
    for (const bad of [null, undefined, 'row', 7, [row]]) assert.equal(read(bad), null, `${name}: ${String(bad)}`);
  }
});

test('the ids, routes, states and sources each read only in their own words', () => {
  for (const id of ['m', 'm0x', 'M1', 'm1234567890', 'x1']) assert.equal(messageOfRow({ ...MESSAGE, id }), null, id);
  for (const text of ['two\nlines', 'bell\u0007', 'x'.repeat(1001)]) assert.equal(messageOfRow({ ...MESSAGE, text }), null, JSON.stringify(text));
  for (const route of ['Host', 'router', '']) assert.equal(answerOfRow({ ...ANSWER, route }), null, route);
  assert.equal(answerOfRow({ ...ANSWER, route: null })?.route, null, 'an answer not yet sent has no route');
  for (const state of ['running', 'ended', 'DONE', '']) assert.equal(pressOfRow({ ...PRESS, state }), null, state);
  for (const source of ['git', 'window', '']) assert.equal(pressOfRow({ ...PRESS, source }), null, source);
  assert.equal(pressOfRow({ ...PRESS, store: 'x'.repeat(101) }), null, 'a store name past 100');
  assert.equal(pressOfRow({ ...PRESS, tip: 'a'.repeat(65) }), null, 'a tip past 64');
});

test("a run's end is a press's end: its state, exit code, time, and note as why", () => {
  assert.deepEqual(runEnd({ state: 'done', code: 0, endedAt: 'T', note: '' }), { state: 'done', exit: 0, ended: 'T', why: null });
  assert.deepEqual(runEnd({ state: 'failed', code: 2, endedAt: 'T', note: 'It needs input.' }), { state: 'failed', exit: 2, ended: 'T', why: 'It needs input.' });
  assert.deepEqual(runEnd({ state: 'not-started', code: null, endedAt: 'T', note: 'It could not start.' }).state, 'not-started');
  assert.equal(runEnd({ state: 'running', code: null, endedAt: null, note: '' }).state, 'started');
  assert.equal(runEnd({ state: 'stopped', code: null, endedAt: 'T', note: 'x'.repeat(3000) }).why?.length, 2000, 'a note cut to the column cap');
});
