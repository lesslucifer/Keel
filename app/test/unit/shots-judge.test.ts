// The shots judgement (shots/judge.ts): Tailwind's escaped selectors read as class names, the waiver
// file refuses an empty reason, and judge() holds the rule book's four rules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classesOf, judge, keyOf, readWaivers, summaryLine, type Red, type Waiver } from '../../shots/judge.ts';

const red = (check: Red['check'], subject: string): Red => ({ check, subject });

test('classesOf unescapes Tailwind\'s classes and stops at a pseudo-class, a compound or a combinator', () => {
  assert.deepEqual(classesOf('.text-ui-sm'), ['text-ui-sm']);
  assert.deepEqual(classesOf('.hover\\:bg-ink\\/hover:hover'), ['hover:bg-ink/hover']);
  assert.deepEqual(classesOf('.group:hover .peer\\:x > .y'), ['group', 'peer:x', 'y']);
  assert.deepEqual(classesOf('.a.b'), ['a', 'b']);
  assert.deepEqual(classesOf('.focus-visible\\:outline:focus-visible'), ['focus-visible:outline']);
  assert.deepEqual(classesOf('html, body, #root'), []);
  assert.deepEqual(classesOf(':where(.m-0)'), ['m-0']);
  assert.deepEqual(classesOf(''), []);
});

test('readWaivers reads the list and refuses a malformed entry, an unknown check and an empty reason', () => {
  assert.deepEqual(readWaivers('[]'), []);
  const one = [{ check: 'unstyled', subject: 'parts span.not-a-token', reason: 'the planted class' }] as const;
  assert.deepEqual(readWaivers(JSON.stringify(one)), one);
  assert.throws(() => readWaivers('{'), /not JSON/);
  assert.throws(() => readWaivers('{}'), /must be a list/);
  assert.throws(() => readWaivers('[{"check":"stale","subject":"x","reason":"why"}]'), /check must be one of/);
  assert.throws(() => readWaivers('[{"check":"bare","subject":"","reason":"why"}]'), /subject is required/);
  assert.throws(() => readWaivers('[{"check":"bare","subject":"x","reason":"  "}]'), /reason is required/);
  assert.throws(() => readWaivers('[{"check":"bare","subject":"x","reason":"one"},{"check":"bare","subject":"x","reason":"two"}]'), /waiver 1: duplicate bare x/);
});

test('judge: a red no waiver names fails, a waived red is quiet with its reason and its cells, a needless waiver is stale', () => {
  const reds = [red('unstyled', 'parts span.not-a-token'), red('bare', 'parts button \'bare\''), red('unstyled', 'parts span.not-a-token')];
  const waivers: Waiver[] = [
    { check: 'unstyled', subject: 'parts span.not-a-token', reason: 'the planted class' },
    { check: 'console', subject: 'parts gone', reason: 'no longer logged' },
  ];
  const judged = judge(reds, waivers);
  assert.deepEqual(judged.failing, [red('bare', 'parts button \'bare\'')]);
  assert.deepEqual(judged.waived, [{ check: 'unstyled', subject: 'parts span.not-a-token', reason: 'the planted class', cells: 2 }]);
  assert.deepEqual(judged.stale, [{ check: 'console', subject: 'parts gone', reason: 'no longer logged' }]);
});

test('judge: with nothing red, every waiver is stale; with no waivers, every red fails', () => {
  assert.deepEqual(judge([], [{ check: 'bare', subject: 'waits a', reason: 'r' }]).stale, [{ check: 'bare', subject: 'waits a', reason: 'r' }]);
  assert.equal(judge([red('empty', 'units main')], []).failing.length, 1);
});

test('keyOf separates the check from the subject exactly as the waiver names them', () => {
  assert.equal(keyOf({ check: 'empty', subject: 'parts Empty:default' }), 'empty\u0000parts Empty:default');
  assert.equal(keyOf({ check: 'empty', subject: 'parts Empty:default' }), keyOf({ check: 'empty', subject: 'parts Empty:default' }));
  assert.notEqual(keyOf({ check: 'empty', subject: 'x' }), keyOf({ check: 'bare', subject: 'x' }));
});

test('summaryLine is the run\'s last line', () => {
  assert.equal(summaryLine({ pictures: 206, skipped: 3, reds: 2, waived: 1, stale: 0, indexPath: 'app/.vite/shots/20261204-120000/index.html' }), 'shots: 206 pictures, 3 skipped, 2 reds, 1 waived, 0 stale - app/.vite/shots/20261204-120000/index.html');
});
