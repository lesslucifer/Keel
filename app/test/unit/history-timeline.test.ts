// An item's timeline and related items (src/main/history/timeline.ts) built from fabricated rows: the store's
// changelog read as came, back, changed (a line per field, old → new, cut) and left; notes and alerts; worker ties;
// the record's answers and presses in words; all in time order across offsets, ties by the store's seq then the
// record's; and the related items both ways, removed ones marked, a dep the store lacks named as such.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answerEntry, buildTimeline, changelogEntries, cut, noteEntry, pressEnd, pressEntry, relatedOf, valueText, VALUE_CAP, type RelatedRow } from '../../src/main/history/timeline.ts';
import type { AnswerRow, PressRow } from '../../src/main/history/record.ts';
import { seeded } from '../support/seeded.ts';

const ANSWER: AnswerRow = { seq: 1, at: '2026-12-03T02:40:00.000Z', store: 's', item: 'e-x-w1', item_id: 2, item_seq: 3, action: 'plan', choice: 'Approve', text: null, route: 'host', inbox: null, line: null, sent: '2026-12-03T02:40:01.000Z', read: null, refused: null, why: null };
const PRESS: PressRow = { seq: 1, at: '2026-12-03T03:00:00.000Z', source: 'item', store: 's', item: 'e-x-w1', item_id: 2, item_seq: 4, action: 'merge', kind: 'merge', level: 'predefined', branch: 'wu/E-X/w1', tip: 'abcdef0', folder: '/w', line: 'git merge --no-ff wu/E-X/w1', state: 'done', exit: 0, ended: '2026-12-03T03:01:00.000Z', why: null };

test('a changelog row: created is came, restored back, removed left, every other field one line old → new', () => {
  const row = (changes: unknown) => ({ seq: 1, at: 'T', changes: JSON.stringify(changes) });
  assert.deepEqual(changelogEntries(row({ created: [null, { code: 'x', type: 'wu', name: 'W1', status: 'to-read', badges: [] }] })), [{ kind: 'came', by: null, text: 'Put on Items', lines: ['type: wu', 'name: W1', 'status: to-read'] }]);
  assert.deepEqual(changelogEntries(row({ removed: [null, 'T'] })), [{ kind: 'left', by: null, text: 'Taken off Items', lines: [] }]);
  assert.deepEqual(changelogEntries(row({ restored: [null, 'T'], status: ['merged', 'building'], deps: [[], ['e-x-w1']] })), [
    { kind: 'back', by: null, text: 'Put on Items again', lines: [] },
    { kind: 'changed', by: null, text: 'Changed: status, deps', lines: ['status: merged → building', 'deps: [] → ["e-x-w1"]'] },
  ]);
  assert.deepEqual(changelogEntries({ seq: 1, at: 'T', changes: 'not json' }), [{ kind: 'changed', by: null, text: 'A change the app cannot read', lines: [] }]);
  assert.deepEqual(changelogEntries(row([1, 2])), [{ kind: 'changed', by: null, text: 'A change the app cannot read', lines: [] }]);
});

test('generated values: a value line never passes its cap, and a value is shown whole when it fits', () => {
  const rng = seeded(0x71e);
  for (let i = 0; i < 300; i++) {
    const n = Math.floor(rng() * 400);
    const s = Array.from({ length: n }, () => (rng() < 0.1 ? '😀' : 'a')).join('');
    const t = valueText(s);
    assert.ok(Array.from(t).length <= VALUE_CAP);
    if (Array.from(s).length <= VALUE_CAP) assert.equal(t, s);
    else assert.ok(t.endsWith('…'));
  }
  assert.equal(valueText(null), 'none');
  assert.equal(valueText({ a: 1 }), '{"a":1}');
  assert.equal(valueText('two\nlines'), 'two lines');
  assert.equal(cut('abcdef', 4), 'abc…');
});

test('a note by who wrote it; an alert with its headline and lines; an alert that does not read says so', () => {
  assert.deepEqual(noteEntry({ seq: 1, at: 'T', kind: 'note', by: 'worker:w1', text: 'committed the reader' }), { kind: 'note', by: 'worker:w1', text: 'committed the reader', lines: [] });
  assert.deepEqual(noteEntry({ seq: 1, at: 'T', kind: 'alert', by: 'router', text: JSON.stringify({ headline: 'Plan ready', lines: ['Read it'] }) }), { kind: 'alert', by: 'router', text: 'Plan ready', lines: ['Read it'] });
  assert.equal(noteEntry({ seq: 1, at: 'T', kind: 'alert', by: 'router', text: '{' }).text, 'An alert the app cannot read');
});

test('an answer and a press in words, each end of a press its own sentence', () => {
  assert.deepEqual(answerEntry(ANSWER), { kind: 'answer', by: 'you', text: 'You answered plan: Approve', lines: ['Sent to your router at 2026-12-03T02:40:01.000Z'] });
  assert.deepEqual(answerEntry({ ...ANSWER, choice: null, text: 'Change point two', route: null, sent: null, why: 'The router is not running: start it to answer.' }).lines, ['Not sent: The router is not running: start it to answer.']);
  assert.match(answerEntry({ ...ANSWER, route: 'inbox', inbox: '1764666000000-a-0123abcd.line', read: 'R' }).lines[0] ?? '', /read at R/);
  assert.match(answerEntry({ ...ANSWER, route: 'inbox', inbox: '1764666000000-a-0123abcd.line', refused: 'too old' }).lines[0] ?? '', /not read: too old/);
  assert.deepEqual(pressEntry(PRESS), { kind: 'press', by: 'you', text: 'You pressed merge (merge)', lines: ['Done, exit 0', 'git merge --no-ff wu/E-X/w1', 'in /w'] });
  const ends: Array<[Partial<PressRow>, RegExp]> = [
    [{ state: 'started' }, /not recorded/],
    [{ state: 'refused', why: 'cancelled: nothing ran' }, /^Nothing ran: cancelled/],
    [{ state: 'typed' }, /for your Return/],
    [{ state: 'opened' }, /terminal opened/],
    [{ state: 'failed', exit: 2, why: 'conflict' }, /^Failed, exit 2: conflict/],
    [{ state: 'stopped' }, /^Stopped/],
    [{ state: 'not-started', why: 'no git' }, /could not start: no git/],
  ];
  for (const [p, re] of ends) assert.match(pressEnd({ ...PRESS, ...p }), re, String(p.state));
});

test('the timeline runs in time order across offsets; a tie goes to the store first, then by seq', () => {
  const t = buildTimeline({
    changelog: [
      { seq: 1, at: '2026-12-03T09:05:00+07:00', changes: JSON.stringify({ created: [null, { type: 'wu' }] }) },
      { seq: 5, at: '2026-12-03T10:10:00+07:00', changes: JSON.stringify({ removed: [null, 'T'] }) },
    ],
    history: [{ seq: 3, at: '2026-12-03T09:50:00+07:00', kind: 'note', by: 'watchdog', text: 'committed' }],
    workers: [{ worker: 'w1', from_seq: 2, from_at: '2026-12-03T09:42:00+07:00', to_seq: 4, to_at: '2026-12-03T10:00:00+07:00' }],
    answers: [{ ...ANSWER, at: '2026-12-03T02:40:00.000Z' }],
    // At the very time the item left (10:10 +07:00 is 03:10Z): after the store's row.
    presses: [{ ...PRESS, at: '2026-12-03T03:10:00.000Z' }],
  });
  assert.deepEqual(t.map((e) => e.kind), ['came', 'answer', 'worker', 'note', 'worker', 'left', 'press']);
  assert.deepEqual(t.map((e) => e.text).slice(2, 5), ['Worker w1 took it', 'committed', 'Worker w1 left it']);
});

test('related items: the parent path top first, children, its deps (one the store lacks named so) and the items that depend on it, removed ones marked', () => {
  const rows: RelatedRow[] = [
    { id: 1, code: 'e-x', name: 'E-X', status: 'building', parent_id: null, deps: '[]', removed_at: null },
    { id: 2, code: 'e-x-w1', name: 'W1', status: 'merged', parent_id: 1, deps: '[]', removed_at: 'T' },
    { id: 3, code: 'e-x-w2', name: 'W2', status: 'building', parent_id: 1, deps: '["e-x-w1"]', removed_at: null },
    { id: 4, code: 'e-x-w3', name: 'W3', status: 'planning', parent_id: 1, deps: '["e-x-w1","e-x-w2"]', removed_at: null },
  ];
  assert.deepEqual(relatedOf({ id: 2, code: 'e-x-w1', path: '[1]', deps: '[]' }, rows), [
    { code: 'e-x', name: 'E-X', status: 'building', left: false, how: 'parent' },
    { code: 'e-x-w2', name: 'W2', status: 'building', left: false, how: 'needed by' },
    { code: 'e-x-w3', name: 'W3', status: 'planning', left: false, how: 'needed by' },
  ]);
  assert.deepEqual(relatedOf({ id: 3, code: 'e-x-w2', path: '[1]', deps: '["e-x-w1","e-x-w9"]' }, rows).map((r) => [r.how, r.code, r.left]), [
    ['parent', 'e-x', false],
    ['depends on', 'e-x-w1', true],
    ['depends on', 'e-x-w9', false],
    ['needed by', 'e-x-w3', false],
  ]);
  assert.equal(relatedOf({ id: 3, code: 'e-x-w2', path: '[1]', deps: '["e-x-w9"]' }, rows).find((r) => r.code === 'e-x-w9')?.name, 'not in the store');
  assert.deepEqual(relatedOf({ id: 1, code: 'e-x', path: '[]', deps: '[]' }, rows).map((r) => [r.how, r.code]), [['child', 'e-x-w1'], ['child', 'e-x-w2'], ['child', 'e-x-w3']]);
  assert.deepEqual(relatedOf({ id: 1, code: 'e-x', path: 'not json', deps: '{' }, []), [], 'a path or deps that do not read relate nothing');
});
