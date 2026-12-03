// History's numbers are the contract's, not the screen's (epic review round 1, I2 and I3): the limits Show more
// steps through come from shared/contract.ts's HISTORY_LIMITS (hooks.ts's filter takes its type), and the numbers
// the cut sentences state are the caps main's reader cuts by (RELATED_CAP, TIMELINE_CAP), which read.ts and
// timeline.ts take from the same place. A hand-kept copy on either side fails here. The stepping is the window's
// behaviour, not the contract's plain data (epic review round 2): nextLimit lives in window/limits.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { HISTORY_LIMITS, RELATED_CAP, TIMELINE_CAP } from '../../src/shared/contract.ts';
import { nextLimit } from '../../src/window/limits.ts';
import { REPO } from '../support/fs.ts';

const src = (p: string) => readFileSync(path.join(REPO, 'app', 'src', p), 'utf8');

test('Show more steps through HISTORY_LIMITS, one at a time, and stops at the last', () => {
  const stepped: string[] = HISTORY_LIMITS.map((l) => nextLimit(l));
  assert.deepEqual(stepped, [...HISTORY_LIMITS.slice(1), HISTORY_LIMITS[HISTORY_LIMITS.length - 1]]);
});

test('the contract holds plain data; the stepping is the window\'s (epic review round 2)', () => {
  const contract = src('shared/contract.ts');
  assert.ok(!/nextLimit/.test(contract), 'shared/contract.ts holds no stepping behaviour');
  assert.match(src('window/limits.ts'), /export function nextLimit/, 'window/limits.ts is where nextLimit lives');
  assert.ok(src('window/screens/History.tsx').includes("from '../limits.ts'"), "History.tsx takes nextLimit from the window's helper");
});

test("History's screen and its filter take the limits from the contract: no list of their own", () => {
  const screen = src('window/screens/History.tsx');
  assert.match(screen, /HISTORY_LIMITS/, 'the screen names HISTORY_LIMITS');
  assert.match(screen, /nextLimit\(/, 'Show more steps with nextLimit');
  assert.ok(!/\[\s*'100'\s*,\s*'500'\s*,\s*'2000'\s*\]/.test(screen), 'the screen keeps no limit list of its own');
  assert.ok(!/'2000'/.test(screen), 'the screen hard-codes no limit');
  const hooks = src('window/hooks.ts');
  assert.match(hooks, /limit: HistoryLimit/, "the filter's limit is HISTORY_LIMITS's type");
});

test("the cut sentences state main's caps, from the one place both sides take them", () => {
  const screen = src('window/screens/History.tsx');
  assert.match(screen, /RELATED_CAP/, 'the related cut sentence names RELATED_CAP');
  assert.match(screen, /TIMELINE_CAP/, 'the timeline cut sentence names TIMELINE_CAP');
  assert.ok(!/cut at 200\b/.test(screen), 'no copy of the related cap');
  assert.ok(!/cut at 1,000\b/.test(screen), 'no copy of the timeline cap');
  assert.ok(!/export const RELATED_CAP =/.test(src('main/history/read.ts')), 'read.ts takes the related cap from the contract');
  assert.ok(!/export const TIMELINE_CAP =/.test(src('main/history/timeline.ts')), 'timeline.ts takes the timeline cap from the contract');
  assert.equal(RELATED_CAP, 200);
  assert.equal(TIMELINE_CAP, 1000);
});
