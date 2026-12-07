// E-APPBUILD.W7: the bottom pane's pure logic (window/terminals.ts) - one tab per open terminal in opening order
// with its words and mark, the tab shown after a read (a new one, else the shown one, else its left neighbour),
// when the pane folds, the room's rectangle in whole px or none, and the one key that enters the shown terminal.
import { describe, expect, test } from 'vitest';
import type { Run, Terminal } from '../../src/shared/contract.ts';
import { foldAfter, focusSwap, runLabel, shownAfter, stageRect, tabsOf, type Tab } from '../../src/window/terminals.ts';

const run = (over: Partial<Run>): Run => ({ project: 'p0a1b2c3d', item: 'E-SANDTRIM.W2', kind: 'sign', branch: null, line: '', folder: '/x', startedAt: '2026-12-07T09:00:00+07:00', endedAt: null, state: 'running', code: null, output: '', cut: false, note: '', needsInput: false, view: true, ...over });
const shell = (over: Partial<Terminal>): Terminal => ({ tab: 601, kind: 'shell', label: 'Shell keel', ended: false, opened: '2026-12-07T09:01:00+07:00', ...over });

test('a run\'s tab is its button word and item code; each kind has its word', () => {
  expect(runLabel(run({ kind: 'sign' }))).toBe('Sign off E-SANDTRIM.W2');
  expect(runLabel(run({ kind: 'merge' }))).toBe('Merge E-SANDTRIM.W2');
  expect(runLabel(run({ kind: 'push' }))).toBe('Push E-SANDTRIM.W2');
  expect(runLabel(run({ kind: 'commit' }))).toBe('Commit E-SANDTRIM.W2');
  expect(runLabel(run({ kind: 'keel' }))).toBe('Run E-SANDTRIM.W2');
  expect(runLabel(run({ kind: 'line' }))).toBe('Run E-SANDTRIM.W2');
});

test('tabsOf: one tab per run whose view is open and per shell or Attach, oldest first, ties by number; marks in words', () => {
  const tabs = tabsOf(
    [run({ id: '501', item: 'E-SANDTRIM.W2', startedAt: '2026-12-07T09:12:00+07:00' }), run({ id: '999', view: false, startedAt: '2026-12-07T08:00:00+07:00' }), run({ item: 'no-id' })],
    [shell({ tab: 602, kind: 'attach', label: 'Attach e-appwork-w2', opened: '2026-12-07T09:11:00+07:00' }), shell({ tab: 601, label: 'Shell keel', ended: true, opened: '2026-12-07T09:10:00+07:00' })],
  );
  expect(tabs.map((t) => [t.tab, t.kind, t.label, t.mark])).toEqual([
    [601, 'shell', 'Shell keel', 'Ended'],
    [602, 'attach', 'Attach e-appwork-w2', null],
    [501, 'run', 'Sign off E-SANDTRIM.W2', 'Running'],
  ]);
});

test('a run that ended (no view) and a run with no usable id have no tab', () => {
  expect(tabsOf([run({ view: false }), run({ id: 'x' })], [])).toEqual([]);
});

const tab = (n: number, opened: string): Tab => ({ tab: n, kind: 'shell', label: `Shell ${String(n)}`, mark: null, opened });

test('shownAfter: a new tab is shown (the newest); else the shown one stays; a gone shown tab gives way to its left neighbour, else its right, else the first', () => {
  const one = tab(1, '2026-12-07T09:00:00Z');
  const two = tab(2, '2026-12-07T09:01:00Z');
  const three = tab(3, '2026-12-07T09:02:00Z');
  expect(shownAfter([], null, [])).toBeNull();
  expect(shownAfter([one], null, [])).toBe(1);
  expect(shownAfter([one, two], 1, [1])).toBe(2);
  expect(shownAfter([one, two], 2, [1, 2])).toBe(2);
  expect(shownAfter([one, three], 2, [1, 2, 3])).toBe(1);
  expect(shownAfter([one, three], 1, [1, 2, 3])).toBe(1);
  expect(shownAfter([three], 1, [1, 2])).toBe(3);
  expect(shownAfter([two, three], null, [])).toBe(3);
});

test('foldAfter: a new tab unfolds the pane; the last tab gone folds it unless pinned; otherwise the owner\'s choice stands', () => {
  expect(foldAfter(0, 1, false, true)).toBe(false);
  expect(foldAfter(1, 2, false, true)).toBe(false);
  expect(foldAfter(1, 0, false, false)).toBe(true);
  expect(foldAfter(1, 0, true, false)).toBe(false);
  expect(foldAfter(2, 2, false, true)).toBe(true);
  expect(foldAfter(2, 2, false, false)).toBe(false);
  expect(foldAfter(0, 0, true, true)).toBe(true);
});

test('stageRect: whole px; null while folded, covered, with no tab, or with no room', () => {
  expect(stageRect({ x: 10.4, y: 20.6, width: 800.5, height: 200.4 }, false, false)).toEqual({ x: 10, y: 21, width: 801, height: 200 });
  expect(stageRect({ x: 0, y: 0, width: 100, height: 100 }, true, false)).toBeNull();
  expect(stageRect({ x: 0, y: 0, width: 100, height: 100 }, false, true)).toBeNull();
  expect(stageRect(null, false, false)).toBeNull();
  expect(stageRect({ x: 0, y: 0, width: 0, height: 100 }, false, false)).toBeNull();
  expect(stageRect({ x: 0, y: 0, width: 100, height: 0.2 }, false, false)).toBeNull();
});

describe('focusSwap', () => {
  test('true only for a Cmd-J keydown', () => {
    expect(focusSwap({ type: 'keydown', key: 'j', metaKey: true })).toBe(true);
    expect(focusSwap({ type: 'keydown', key: 'J', metaKey: true })).toBe(true);
  });
  test('false for a keyup, another key, or any other chord', () => {
    expect(focusSwap({ type: 'keyup', key: 'j', metaKey: true })).toBe(false);
    expect(focusSwap({ type: 'keydown', key: 'k', metaKey: true })).toBe(false);
    expect(focusSwap({ type: 'keydown', key: 'j' })).toBe(false);
    expect(focusSwap({ type: 'keydown', key: 'j', metaKey: true, shiftKey: true })).toBe(false);
    expect(focusSwap({ type: 'keydown', key: 'j', metaKey: true, altKey: true })).toBe(false);
    expect(focusSwap({ type: 'keydown', key: 'j', metaKey: true, ctrlKey: true })).toBe(false);
    expect(focusSwap({ type: 'keydown', key: 'j', ctrlKey: true })).toBe(false);
  });
});
