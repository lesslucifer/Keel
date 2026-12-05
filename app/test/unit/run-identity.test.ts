// E-RUNFIX epic review round 1: the one identity a run carries from an item everywhere (finding 3) and the
// retention bound on the runs kept for the window (finding 4). Both live in run/run.ts; these are main-part
// unit tests, run by keel check, so a layer that keys by anything but the shared code fails here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RUNS_KEPT, runKeyOf, trimEnded } from '../../src/main/run/run.ts';
import { runCode } from '../../src/shared/run.ts';

test('the run code is lossy, so two raw ids can share one identity: every layer must key by the code, never the id', () => {
  // 'Foo' and 'foo' are two item ids with one run code; runCode is the shared identity.
  assert.equal(runCode('Foo', 41), 'foo');
  assert.equal(runCode('foo', 41), 'foo');
  assert.equal(runKeyOf('p', 'Foo'), runKeyOf('p', 'foo'), 'two raw ids that share a code key two different runs');
  assert.equal(runKeyOf('p', 'Foo'), `p\u0000${runCode('Foo', 41)}`, 'the key is not the shared code');
  // A project is still part of the identity: the same item in two projects is two runs.
  assert.notEqual(runKeyOf('p', 'Foo'), runKeyOf('q', 'Foo'));
});

interface Row {
  run: { project: string; state: 'running' | 'done'; startedAt: string };
}

test('ended records are bounded per project; running records and other projects are kept', () => {
  assert.equal(RUNS_KEPT, 10);
  const at = (s: number): string => new Date(Date.UTC(2026, 0, 1, 0, 0, s)).toISOString();
  const rows: Array<readonly [string, Row]> = [];
  for (let i = 0; i < 12; i++) rows.push([`k${i}`, { run: { project: 'p', state: 'done', startedAt: at(i) } }]);
  rows.push(['running', { run: { project: 'p', state: 'running', startedAt: '2020-01-01T00:00:00Z' } }]);
  rows.push(['other', { run: { project: 'q', state: 'done', startedAt: '2020-01-01T00:00:00Z' } }]);
  const drop = trimEnded(rows).sort();
  assert.deepEqual(drop, ['k0', 'k1'], 'the two oldest ended records of the project are not the ones dropped');
  assert.ok(!drop.includes('running'), 'a running record was dropped');
  assert.ok(!drop.includes('other'), 'another project\'s record was dropped');

  // Running records do not count toward the bound, and a project at the bound drops nothing.
  const rows2: Array<readonly [string, Row]> = [];
  for (let i = 0; i < 10; i++) rows2.push([`d${i}`, { run: { project: 'p', state: 'done', startedAt: at(i) } }]);
  for (let i = 0; i < 3; i++) rows2.push([`r${i}`, { run: { project: 'p', state: 'running', startedAt: at(i) } }]);
  assert.deepEqual(trimEnded(rows2), []);
});
