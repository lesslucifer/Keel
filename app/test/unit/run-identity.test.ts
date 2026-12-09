// E-RUNFIX epic review round 1: the one identity a run carries from an item everywhere (finding 3) and the
// retention bound on the runs kept for the window (finding 4). Epic review round 2: the retention follows the
// end time it mirrors, and every layer takes one shared run-code cap (findings 1 and 2). Both live in
// run/run.ts and shared/run.ts; these are main-part unit tests, run by keel check, so a layer that keys by
// anything but the shared code, or re-derives its 41, fails here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RUNS_KEPT, runKeyOf, trimEnded } from '../../src/main/run/run.ts';
import { ACTION_CODE_CAP, actionRunCode, itemRunCode, runCode } from '../../src/shared/run.ts';
import { readdirSync } from 'node:fs';
import { NAME_SOURCE, RUN_CODE_CAP } from '../../src/shared/names.ts';
import { outputName } from '../../src/main/run/end.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
/** A moment, counted in seconds from 2026-01-01T00:00:00Z (negative: before it). */
const at = (s: number): string => new Date(Date.UTC(2026, 0, 1, 0, 0, s)).toISOString();

test('the run code is lossy, so two raw ids can share one identity: every layer must key by the code, never the id', () => {
  // 'Foo' and 'foo' are two item ids with one run code; runCode is the shared identity.
  assert.equal(runCode('Foo', RUN_CODE_CAP), 'foo');
  assert.equal(runCode('foo', RUN_CODE_CAP), 'foo');
  assert.equal(runKeyOf('p', 'Foo'), runKeyOf('p', 'foo'), 'two raw ids that share a code key two different runs');
  assert.equal(runKeyOf('p', 'Foo'), `p\u0000${itemRunCode('Foo')}`, 'the key is not the shared code');
  // A project is still part of the identity: the same item in two projects is two runs.
  assert.notEqual(runKeyOf('p', 'Foo'), runKeyOf('q', 'Foo'));
});

test('epic review round 2, finding 2: one shared cap, and every listed site takes the shared helper, not its own 41', () => {
  // The cap is a name's max (shared/names.ts NAME_SOURCE): 41 characters, one leading and up to 40 more.
  assert.equal(RUN_CODE_CAP, 41);
  const name = new RegExp(`^${NAME_SOURCE}$`);
  assert.equal(name.test('a'.repeat(41)), true);
  assert.equal(name.test('a'.repeat(42)), false);
  // The helper cuts an item id to the shared cap, and the sites that name a run from an item use it.
  const long = 'x'.repeat(60);
  assert.equal(itemRunCode(long), runCode(long, RUN_CODE_CAP));
  assert.equal(itemRunCode(long).length, RUN_CODE_CAP);
  assert.equal(runKeyOf('p', long), `p\u0000${itemRunCode(long)}`, 'runKeyOf does not use the shared helper');
  assert.equal(
    outputName(long, 'check', new Date(Date.UTC(2026, 0, 1, 0, 0, 0))),
    `${itemRunCode(long)}-check-20260101T000000Z.log`,
    'the output file name does not use the shared helper',
  );
  // No listed site re-derives the 41: a hard-coded item cap must not appear, and each names the shared helper.
  const sites = [
    'src/main/run/run.ts',
    'src/main/live/act.ts',
    'src/main/run/end.ts',
  ];
  for (const site of sites) {
    const src = readFileSync(path.join(APP, site), 'utf8');
    assert.equal(/runCode\(\s*[^,)]+,\s*41\s*\)/.test(src), false, `${site} re-derives the run code's 41`);
    assert.match(src, /\bitemRunCode\b/, `${site} does not use the shared itemRunCode helper`);
  }
});

test('E-APPBUILD.W9 review lead: an action\'s run code has one cap, and no file of the app re-derives it', () => {
  assert.equal(ACTION_CODE_CAP, 25);
  assert.equal(actionRunCode('Sign off the work unit, then merge it'), runCode('Sign off the work unit, then merge it', 25));
  assert.equal(actionRunCode('waive-confirm'), 'waive-confirm');
  const files = (dir: string): string[] =>
    readdirSync(path.join(APP, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(dir, e.name)] : []));
  const bad = files('src').filter((f) => f !== path.join('src', 'shared', 'run.ts') && /runCode\(\s*[^,)]+,\s*(25|ACTION_CODE_CAP)\s*\)/.test(readFileSync(path.join(APP, f), 'utf8')));
  assert.deepEqual(bad, [], 'these files re-derive the action code\'s cap instead of calling actionRunCode');
});

interface Row {
  run: { project: string; state: 'running' | 'done'; startedAt: string; endedAt: string | null };
  handoff?: { line: string } | null;
}

test('ended records are bounded per project; running records and other projects are kept', () => {
  assert.equal(RUNS_KEPT, 10);
  const rows: Array<readonly [string, Row]> = [];
  for (let i = 0; i < 12; i++) rows.push([`k${i}`, { run: { project: 'p', state: 'done', startedAt: at(i), endedAt: at(i) } }]);
  rows.push(['running', { run: { project: 'p', state: 'running', startedAt: at(0), endedAt: null } }]);
  rows.push(['other', { run: { project: 'q', state: 'done', startedAt: at(0), endedAt: at(0) } }]);
  const drop = trimEnded(rows).sort();
  assert.deepEqual(drop, ['k0', 'k1'], 'the two oldest ended records of the project are not the ones dropped');
  assert.ok(!drop.includes('running'), 'a running record was dropped');
  assert.ok(!drop.includes('other'), 'another project\'s record was dropped');

  // Running records do not count toward the bound, and a project at the bound drops nothing.
  const rows2: Array<readonly [string, Row]> = [];
  for (let i = 0; i < 10; i++) rows2.push([`d${i}`, { run: { project: 'p', state: 'done', startedAt: at(i), endedAt: at(i) } }]);
  for (let i = 0; i < 3; i++) rows2.push([`r${i}`, { run: { project: 'p', state: 'running', startedAt: at(i), endedAt: null } }]);
  assert.deepEqual(trimEnded(rows2), []);
});

test('epic review round 2, finding 1: a run that started long ago but only now ended is the newest, not pruned', () => {
  // Ten records that ended in order, and one that started before every one of them but ends last. Ordered by
  // its start it is the oldest (the review's repro: trimEnded returned its key, so it was deleted before its
  // end reached the window); ordered by its end, as the run terminals keep their ten, it is the newest.
  const rows: Array<readonly [string, Row]> = [];
  for (let i = 0; i < 10; i++) rows.push([`k${i}`, { run: { project: 'p', state: 'done', startedAt: at(i + 1), endedAt: at(i + 1) }, handoff: null }]);
  rows.push(['long', { run: { project: 'p', state: 'done', startedAt: at(0), endedAt: at(100) }, handoff: { line: 'app: sign --as vu' } }]);

  const drop = trimEnded(rows);
  assert.ok(!drop.includes('long'), 'the run that only now ended was chosen for pruning');
  assert.deepEqual(drop, ['k0'], 'the oldest by its END should go, never the newest end');

  // What the end callback does (run.ts pruneEnded): the same prune that reports this run's end. Its record and
  // its needsInput hand-off survive it, so run.get and the dock still draw the ending run.
  const records = new Map(rows);
  for (const key of trimEnded(records.entries(), 'long')) records.delete(key);
  assert.ok(records.has('long'), 'the ending run was dropped from its own end reply');
  assert.equal(records.get('long')?.handoff?.line, 'app: sign --as vu', 'the needsInput hand-off was dropped with the record');
});

test('epic review round 2, finding 1: the record whose own end is being drawn is never chosen, even past the bound', () => {
  // Eleven ended records where the one now ending is oldest by its end too: a tie or a clock that went back
  // could place it past the bound, and the prune that reports its end must still keep it.
  const rows: Array<readonly [string, Row]> = [];
  for (let i = 0; i < 10; i++) rows.push([`k${i}`, { run: { project: 'p', state: 'done', startedAt: at(i), endedAt: at(i) } }]);
  rows.push(['ending', { run: { project: 'p', state: 'done', startedAt: at(100), endedAt: at(-5) } }]);
  assert.ok(trimEnded(rows).includes('ending'), 'the fixture does not place ending past the bound by its end');
  assert.ok(!trimEnded(rows, 'ending').includes('ending'), 'the ending record was dropped from its own end reply');
});
