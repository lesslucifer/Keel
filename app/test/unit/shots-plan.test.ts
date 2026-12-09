// The shots matrix (shots/plan.ts): every scenario and viewing state appears once, the one screen (the frame) and
// the two worlds are the ones the run opens, and a cell's file name and URL are fixed here so the run
// and this test agree.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SCENARIO_NAMES, VIEW_NAMES } from '../../src/window/fake/fixtures.ts';
import type { Waiver } from '../../shots/judge.ts';
import { PAGE, SELFTEST_PAGE, STATES, SCREENS, WORLDS, afterLoad, applicable, cells, fileOf, parseArgs, partsFileOf, partsUrlOf, screenOfSubject, selftestUrlOf, urlOf, worlds } from '../../shots/plan.ts';

test('the states are every scenario once and every waiting view on one-project once', () => {
  assert.deepEqual(STATES.map((s) => s.name), [...SCENARIO_NAMES, ...VIEW_NAMES.map((v) => `view-${v}`)]);
  const count = SCENARIO_NAMES.length + VIEW_NAMES.length;
  assert.equal(STATES.length, count);
  assert.equal(new Set(STATES.map((s) => s.name)).size, count);
  assert.deepEqual(STATES.slice(0, SCENARIO_NAMES.length).map((s) => s.query), SCENARIO_NAMES.map((n) => `state=${n}`));
  for (const v of VIEW_NAMES) assert.equal(STATES.find((s) => s.name === `view-${v}`)?.query, `state=one-project&view=${v}`);
});

test('the one screen, the frame, and the two worlds, each world with its scheme', () => {
  assert.deepEqual(SCREENS.map((s) => s.name), ['frame']);
  assert.deepEqual(WORLDS.map((w) => [w.name, w.scheme]), [['day', 'light'], ['night', 'dark']]);
});

test('the full matrix is every state x 1 screen x 2 worlds, and the flags narrow it by world, state and screen', () => {
  const all = parseArgs([]);
  assert.equal(cells(all).length, (SCENARIO_NAMES.length + VIEW_NAMES.length) * 1 * 2);
  const one = cells(parseArgs(['--world', 'night', '--state', 'one-project', '--state', 'no-project', '--screen', 'frame']));
  assert.deepEqual(one.map((c) => `${c.world.name}/${c.screen.name}/${c.state.name}`), ['night/frame/one-project', 'night/frame/no-project']);
});

test('the worlds are the ones --world keeps, so a day-only run never loads the night parts page', () => {
  assert.deepEqual(worlds(parseArgs([])).map((w) => w.name), ['day', 'night']);
  assert.deepEqual(worlds(parseArgs(['--world', 'day'])).map((w) => w.name), ['day']);
  assert.deepEqual(worlds(parseArgs(['--world', 'night'])).map((w) => w.name), ['night']);
});

test('an initial wait that timed out is a loading cell, never an ok one to reach into: the plan\'s 5 s rule', () => {
  assert.equal(afterLoad({ timedOut: true }), 'loading');
  assert.equal(afterLoad({ timedOut: false }), 'reach');
});

test('a waiver whose subject\'s screen the flags did not run (or that names no screen) is not judged stale; an unfiltered run keeps every waiver', () => {
  const waivers: Waiver[] = [
    { check: 'empty', subject: 'frame main', reason: 'r' },
    { check: 'empty', subject: 'history main', reason: 'r' },
    { check: 'empty', subject: 'parts Empty:default', reason: 'r' },
    { check: 'empty', subject: 'nonsense', reason: 'r' },
  ];
  assert.equal(applicable(waivers, parseArgs([])).length, 4);
  assert.deepEqual(applicable(waivers, parseArgs(['--screen', 'frame'])).map((w) => w.subject), ['frame main', 'parts Empty:default']);
  assert.deepEqual(applicable(waivers, parseArgs(['--state', 'one-project'])).map((w) => w.subject), ['frame main', 'parts Empty:default']);
});

test('a cell\'s picture is <world>/<screen>--<state>.png, and the parts picture is <world>/parts.png', () => {
  const [first] = cells(parseArgs(['--world', 'day', '--state', 'one-project', '--screen', 'frame']));
  assert.equal(fileOf(first!), 'day/frame--one-project.png');
  assert.equal(partsFileOf(WORLDS[1]!), 'night/parts.png');
});

test('a cell\'s URL carries the state\'s query and the world\'s scheme; the parts URL the page and scheme', () => {
  const [cell] = cells(parseArgs(['--world', 'night', '--state', 'view-items', '--screen', 'frame']));
  assert.equal(urlOf(cell!, 41234), `http://127.0.0.1:41234/${PAGE}?state=one-project&view=items&scheme=dark&banner=off`);
  assert.equal(partsUrlOf(WORLDS[0]!, 41234), `http://127.0.0.1:41234/${PAGE}?page=parts&scheme=light`);
});

test('the selftest URL opens the planted bad page, never browser.html: the fixture build has no browser.html (the 404 the owner hit)', () => {
  assert.equal(SELFTEST_PAGE, 'bad.html');
  for (const world of WORLDS) {
    assert.equal(selftestUrlOf(world, 41234), `http://127.0.0.1:41234/${SELFTEST_PAGE}?page=parts&scheme=${world.scheme}`);
    assert.notEqual(selftestUrlOf(world, 41234), partsUrlOf(world, 41234));
  }
});

test('a bad flag, a bad screen, state or world throws naming the valid ones; the good flags are read', () => {
  assert.throws(() => parseArgs(['--nope']), /unknown flag .*--screen/);
  assert.throws(() => parseArgs(['--screen', 'chats']), /screens: frame/);
  assert.throws(() => parseArgs(['--state', 'all']), /states: one-project/);
  assert.throws(() => parseArgs(['--world', 'dawn']), /worlds: day, night/);
  assert.throws(() => parseArgs(['--world']), /takes a value/);
  assert.deepEqual(parseArgs(['--no-build', '--selftest', '--screen', 'frame']), { screens: ['frame'], states: [], world: null, noBuild: true, selftest: true });
});

test('a red\'s subject names its screen, or parts; anything else names none', () => {
  assert.equal(screenOfSubject('frame main'), 'frame');
  assert.equal(screenOfSubject('parts Empty:default'), 'parts');
  assert.equal(screenOfSubject('nonsense'), null);
  assert.equal(screenOfSubject(''), null);
});
