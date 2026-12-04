// E-RUNFIX.W6: the rule that compares the window's build id with the main part's. An id 'unknown' on
// either side (git could not name the build) never blocks, so Vitest, which defines no id, behaves as today.
import { expect, test } from 'vitest';
import { sameBuild } from '../../src/window/build.ts';

test('the same build on both sides matches', () => {
  expect(sameBuild('main @ 0123abcd', 'main @ 0123abcd')).toBe(true);
});

test('two different builds do not match', () => {
  expect(sameBuild('window @ 11111111', 'main @ 0123abcd')).toBe(false);
});

test('an unknown on either side, or on both, never blocks', () => {
  expect(sameBuild('unknown', 'main @ 0123abcd')).toBe(true);
  expect(sameBuild('main @ 0123abcd', 'unknown')).toBe(true);
  expect(sameBuild('unknown', 'unknown')).toBe(true);
});
