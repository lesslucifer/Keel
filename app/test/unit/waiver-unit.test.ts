// E-APPBUILD.W9: a sign-off whose review is not a PASS opens its unit's waiver steps; the main part names that unit by
// the list's own result item, so the window's unit read finds it (the owner's run: a failed review found no unit).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { waiverUnit } from '../../src/main/live/act.ts';
import { itemsOf, resultItemId } from '../../src/shared/items.ts';
import type { GitFacts, LiveAction, Review, View } from '../../src/shared/contract.ts';

const TIP = 'b'.repeat(40);
const BRANCH = 'wu/E-A/w1-sign';
const SIGN: LiveAction = { id: 'sign', label: 'Sign off', level: 'predefined', kind: 'sign-off', branch: BRANCH, tip: TIP };

function viewWith(review: Review): View {
  const git: GitFacts = {
    branches: [
      { name: 'epic/E-A', tip: 'c'.repeat(40), upstream: null, ahead: 0, behind: 0, gone: false },
      { name: BRANCH, tip: TIP, upstream: null, ahead: 0, behind: 0, gone: false },
    ],
    notes: { mr: [], cr: [TIP], dod: [] },
    merged: { main: [], 'epic/E-A': [], [BRANCH]: [] },
    worktrees: [],
    open: { epics: ['epic/E-A'], units: [BRANCH], tasks: [] },
    reviews: { [TIP]: review },
    times: {},
    problem: null,
  };
  const router = { run: null, n: 0, values: {}, heard: false, lastAt: null, problem: null };
  return { git, items: itemsOf({ git, router, sent: new Set() }) } as unknown as View;
}

test('a failed review\'s sign-off names its unit: the list\'s result item at that tip, its branch in the id', () => {
  const view = viewWith({ verdict: 'FAIL', blockers: 2, importants: 1 });
  const unit = waiverUnit(view, SIGN);
  assert.equal(unit, resultItemId(BRANCH, TIP, false));
  assert.ok(view.items.some((i) => i.id === unit), 'the unit is an item of the list');
});

test('a waived review\'s sign-off names its unit; a passed one opens no unit; another tip none', () => {
  assert.equal(waiverUnit(viewWith({ verdict: 'WAIVED', blockers: 1, importants: 0 }), SIGN), resultItemId(BRANCH, TIP, false));
  assert.equal(waiverUnit(viewWith({ verdict: 'PASS', blockers: 0, importants: 0 }), SIGN), null);
  assert.equal(waiverUnit(viewWith({ verdict: 'FAIL', blockers: 1, importants: 0 }), { ...SIGN, tip: 'd'.repeat(40) }), null);
});
