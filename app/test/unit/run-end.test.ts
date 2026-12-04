// E-APPRUN.W3's run lines and output bounds (run/end.ts), pure: the start line, the end line for each of the
// six states, the seconds, the tail (ten lines, 200 characters, escapes gone, the owner's mark behind "| "),
// the output file's name and its 5 MB bound, and the record beside it (a lost run read at the next start).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  OUTPUT_CAP,
  cleanOutput,
  cutLine,
  endLine,
  endRecord,
  fileText,
  isLost,
  lostEnd,
  outputName,
  outputPath,
  parseRecord,
  recordPath,
  runBodyWhy,
  runCode,
  secondsBetween,
  startLine,
  startRecord,
  stateOfExit,
  tailLines,
  utcStamp,
} from '../../src/main/run/end.ts';

const OUT = '/co/.router/out/item-act-20261204T090000Z.log';

test('the start line has scripts/router-app.sh\'s shape; a bad item or action is refused', () => {
  assert.equal(startLine('item', 'act', OUT), `App: run item act started: output ${OUT}`);
  assert.equal(startLine('e-apprun-w1', 'check', OUT), `App: run e-apprun-w1 check started: output ${OUT}`);
  const bads: Array<[string, string]> = [['', 'act'], ['Item', 'act'], ['item', ''], ['item', 'a'.repeat(26)], ['item', 'A'], ['item', '-x']];
  for (const [item, action] of bads) {
    assert.throws(() => startLine(item, action, OUT), `${item} ${action}`);
  }
});

test('the end line: each state, the code or none, the seconds and the output', () => {
  for (const state of ['done', 'failed', 'timed-out', 'stopped', 'not-started', 'lost'] as const) {
    const line = endLine({ item: 'item', action: 'act', state, code: state === 'done' || state === 'failed' ? 3 : null, seconds: 7, outputPath: OUT });
    assert.equal(line, `App: run item act ended: ${state} exit ${state === 'done' || state === 'failed' ? '3' : 'none'} after 7s; output ${OUT}`);
  }
  assert.equal(endLine({ item: 'item', action: 'act', state: 'done', code: 0, seconds: 0, outputPath: OUT }), `App: run item act ended: done exit 0 after 0s; output ${OUT}`);
  assert.throws(() => endLine({ item: 'item', action: 'act', state: 'done', code: 256, seconds: 1, outputPath: OUT }));
  assert.throws(() => endLine({ item: 'item', action: 'act', state: 'done', code: 0, seconds: -1, outputPath: OUT }));
  assert.throws(() => endLine({ item: 'item', action: 'act', state: 'passed' as never, code: 0, seconds: 1, outputPath: OUT }));
});

test('the state an exit leaves: 0 done, else failed; stopped and timed-out win over the code', () => {
  assert.equal(stateOfExit(0, false, false), 'done');
  assert.equal(stateOfExit(1, false, false), 'failed');
  assert.equal(stateOfExit(null, false, false), 'failed');
  assert.equal(stateOfExit(130, true, false), 'stopped');
  assert.equal(stateOfExit(130, false, true), 'timed-out');
  assert.equal(stateOfExit(0, true, true), 'stopped');
});

test('the seconds are whole and never negative', () => {
  assert.equal(secondsBetween(new Date('2026-12-04T09:00:00Z'), new Date('2026-12-04T09:00:07.900Z')), 7);
  assert.equal(secondsBetween(Date.parse('2026-12-04T09:00:00Z'), Date.parse('2026-12-04T08:59:00Z')), 0);
});

test('the tail: ten lines at most, 200 characters each, escapes gone, control characters blanked, the owner\'s mark behind "| "', () => {
  const out = Array.from({ length: 15 }, (_, i) => `line ${i}`).join('\n');
  assert.deepEqual(tailLines(out), Array.from({ length: 10 }, (_, i) => `| line ${i + 5}`));
  assert.deepEqual(tailLines('Owner (app): plan go: Yes'), ['| Owner (app): plan go: Yes']);
  // A tail line is at most 200 characters with its "| " (router-app.sh run_body: length <= 200 on the whole line).
  const long = 'x'.repeat(250);
  assert.equal(tailLines(long)[0], `| ${'x'.repeat(198)}`);
  assert.equal(tailLines('y'.repeat(200))[0]?.length, 200);
  assert.deepEqual(tailLines('\u001b[31mred\u001b[0m\r\nnext'), ['| red', '| next']);
  assert.deepEqual(tailLines('a\u0007b​c'), ['| a b c']);
  assert.deepEqual(tailLines('  \n\nx\n  '), ['| x']);
  // A character is never cut in two: 198 emoji are 198 code points.
  const emoji = '😀'.repeat(198);
  assert.equal(cutLine(emoji), emoji);
  assert.equal([...cutLine('😀'.repeat(250))].length, 198);
  assert.equal([...(tailLines('😀'.repeat(250))[0] as string)].length, 200);
  assert.equal(cleanOutput('\u001b]0;title\u0007ok'), 'ok');
});

test('the output file\'s name: <item>-<action>-<UTC stamp>.log, its item and action inside the reader\'s grammar', () => {
  assert.equal(utcStamp(new Date('2026-12-04T09:08:07Z')), '20261204T090807Z');
  assert.equal(outputName('e-apprun-w1', 'check', new Date('2026-12-04T09:08:07Z')), 'e-apprun-w1-check-20261204T090807Z.log');
  assert.equal(outputPath('/co/', 'item', 'act', new Date('2026-12-04T09:08:07Z')), '/co/.router/out/item-act-20261204T090807Z.log');
  assert.equal(runCode('result/E-X@abc', 41), 'result-e-x-abc');
  assert.equal(runCode('', 25), 'run');
  assert.equal(runCode('A'.repeat(60), 25).length, 25);
  assert.equal(outputName('result/E-X@abc', 'Sign off', new Date('2026-12-04T00:00:00Z')), 'result-e-x-abc-sign-off-20261204T000000Z.log');
});

test('the output is kept to its last 5 MB, cut on a character\'s edge, the cut said on the first line', () => {
  assert.deepEqual(fileText('short'), 'short');
  const big = 'x'.repeat(OUTPUT_CAP + 1234);
  const kept = fileText(big);
  const [first, ...rest] = kept.split('\n');
  assert.equal(first, '[... 1234 earlier bytes left out]');
  assert.equal(rest.join('\n').length, OUTPUT_CAP);
  // Multi-byte at the edge: the kept part still decodes as the same characters.
  const chars = 'é'.repeat(OUTPUT_CAP / 2 + 10);
  const b = fileText(chars);
  assert.ok(b.startsWith('[... '));
  assert.ok(Buffer.byteLength(b.split('\n').slice(1).join('\n'), 'utf8') <= OUTPUT_CAP);
  assert.ok(!b.includes('�'));
});

test('the output is cleaned by clean()\'s own rule: a tail line never holds a character the inbox reader refuses', () => {
  // The form, format and control characters the first review round let through: U+FFFD, U+00AD, U+FE0F, U+2028,
  // BEL, a tab, and a lone surrogate are all blanked.
  const raw = `ok�­️ \u0007\t\ud800end`;
  assert.equal(cleanOutput(raw), `ok${' '.repeat(7)}end`);
  assert.equal(cleanOutput('‮reversed'), ' reversed');
  const text = endLine({ item: 'item', action: 'act', state: 'done', code: 0, seconds: 1, outputPath: OUT, tail: tailLines(raw) });
  assert.equal(runBodyWhy(text), null, JSON.stringify(text));
  assert.deepEqual(tailLines(raw), [`| ok${' '.repeat(7)}end`]);
});

test('a run body the app writes is one router-app.sh takes: a 200-character output line fits, a 201-character tail line is refused', () => {
  // Epic review round 1 (end.ts:82): a 200-character line became a 202-character tail line, which the script refuses.
  const body = endLine({ item: 'item', action: 'act', state: 'done', code: 0, seconds: 1, outputPath: OUT, tail: tailLines('z'.repeat(200)) });
  assert.equal(runBodyWhy(body), null);
  assert.ok(body.split('\n').slice(1).every((l) => [...l].length <= 200));
  const over = `${endLine({ item: 'item', action: 'act', state: 'done', code: 0, seconds: 1, outputPath: OUT })}\n| ${'z'.repeat(199)}`;
  assert.equal(runBodyWhy(over), 'a tail line is not "| " and at most 200 characters');
  const at = `${endLine({ item: 'item', action: 'act', state: 'done', code: 0, seconds: 1, outputPath: OUT })}\n| ${'z'.repeat(198)}`;
  assert.equal(runBodyWhy(at), null);
});

test('the record at a start and its end; a record with no end and a dead pid is a lost run, read once', () => {
  const started = new Date('2026-12-04T09:00:00Z');
  const r = startRecord({ item: 'item', action: 'act', kind: 'keel', folder: '/co/wt', started, pid: 4242 });
  assert.deepEqual(r, { item: 'item', action: 'act', kind: 'keel', folder: '/co/wt', started: '2026-12-04T09:00:00.000Z', pid: 4242 });
  assert.deepEqual(parseRecord(JSON.stringify(r)), r);
  const ended = endRecord(r, { state: 'done', code: 0, seconds: 12, ended: new Date('2026-12-04T09:00:12Z'), sent: true });
  assert.equal(ended.state, 'done');
  assert.equal(ended.sent, true);
  assert.deepEqual(parseRecord(JSON.stringify(ended)), ended);
  assert.equal(recordPath(OUT), OUT.replace(/\.log$/, '.json'));
  // A lost run: another pid, gone; not one with no end yet and the pid still alive; never twice.
  assert.equal(isLost(r, 5000, () => false), true);
  assert.equal(isLost(r, 5000, () => true), false);
  assert.equal(isLost(r, 4242, () => false), false, 'this process is the one that wrote it');
  assert.equal(isLost(ended, 5000, () => false), false, 'it has an end');
  assert.equal(isLost({ ...r, lostSent: true }, 5000, () => false), false, 'already told');
  const lost = lostEnd(r, OUT, new Date('2026-12-04T10:00:00Z'), ['| last words']);
  assert.equal(lost.text, `App: run item act ended: lost exit none after 3600s; output ${OUT}\n| last words`);
  assert.equal(lost.record.state, 'lost');
  assert.equal(lost.record.lostSent, true);
  assert.equal(lost.record.sent, true);
  // Anything else is no record.
  for (const bad of ['', 'not json', '[]', JSON.stringify({ ...r, item: 3 }), JSON.stringify({ ...r, state: 'passed' }), JSON.stringify({ ...r, pid: 1.5 }), JSON.stringify({ ...r, extra: 1 }), JSON.stringify({ ...r, code: 999 })]) {
    assert.equal(parseRecord(bad), null, bad);
  }
});
