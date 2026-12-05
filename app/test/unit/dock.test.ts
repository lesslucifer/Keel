// E-RUNFIX.W5's run dock (terminal/dock.ts): the rectangle the window's page asks for is clamped to the
// window's content area with a 120 px minimum stage; the dock shows one run's view, hides the rest, hides
// every view for a folded panel (height 0), and one resize listener per window re-clamps the last rectangle.
// It replaces fit.test.ts: ViewFitter fitted every view to the whole window; the Dock shows one inside a box.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clampDock, Dock, DOCK_MIN_HEIGHT, type DockView, type DockWindow } from '../../src/main/terminal/dock.ts';
import { DOCK_BAR, DOCK_MIN_PANEL } from '../../src/window/dock.ts';
import { STAGE_MIN_HEIGHT } from '../../src/shared/dock.ts';

function windowOf(width = 1200, height = 800) {
  const listeners: Array<() => void> = [];
  let w = width;
  let h = height;
  const win: DockWindow = {
    on: (event, fn) => {
      if (event === 'resize') listeners.push(fn);
    },
    getContentBounds: () => ({ x: 0, y: 0, width: w, height: h }),
  };
  return { win, listeners, resize: (nw: number, nh: number) => { w = nw; h = nh; } };
}

function viewOf(record: { shown: Array<[number, boolean]>; bounds: Array<[number, unknown]> }, id: number, destroyed = false): DockView {
  return {
    webContents: { isDestroyed: () => destroyed },
    setVisible: (v) => void record.shown.push([id, v]),
    setBounds: (b) => void record.bounds.push([id, b]),
  };
}

// Epic review round 1 (finding 6): the least stage is one shared number, not two independent 120s. keel check
// runs this file (app/test/unit), unlike the window's own vitest dock test, so the tie is guarded here.
test('the least stage is one shared constant: the main clamp and the window panel derive from it', () => {
  assert.equal(STAGE_MIN_HEIGHT, 120);
  assert.equal(DOCK_MIN_HEIGHT, STAGE_MIN_HEIGHT, 'the main clamp has its own stage minimum');
  assert.equal(DOCK_MIN_PANEL, DOCK_BAR + STAGE_MIN_HEIGHT, 'the window panel has its own stage minimum');
});

test('clampDock keeps a rectangle inside the content, a 120 px stage, and a window shorter than that keeps its own height', () => {
  assert.equal(DOCK_MIN_HEIGHT, 120);
  const content = { x: 0, y: 0, width: 1200, height: 800 };
  assert.deepEqual(clampDock(content, { x: 1300, y: 900, width: 500, height: 400 }), { x: 700, y: 400, width: 500, height: 400 });
  assert.deepEqual(clampDock(content, { x: 0, y: 700, width: 1200, height: 40 }), { x: 0, y: 680, width: 1200, height: 120 });
  assert.deepEqual(clampDock({ x: 0, y: 0, width: 900, height: 100 }, { x: 0, y: 0, width: 900, height: 300 }), { x: 0, y: 0, width: 900, height: 100 });
});

test('a new view is added hidden; show draws only its run at the clamped bounds and hides another', () => {
  const record = { shown: [] as Array<[number, boolean]>, bounds: [] as Array<[number, unknown]> };
  const dock = new Dock();
  const { win } = windowOf();
  dock.add(1, viewOf(record, 1));
  dock.add(2, viewOf(record, 2));
  assert.deepEqual(record.shown, [[1, false], [2, false]]);
  assert.deepEqual(record.bounds, []);
  assert.equal(dock.show(win, 1, { x: 0, y: 400, width: 1200, height: 400 }), true);
  assert.deepEqual(record.bounds, [[1, { x: 0, y: 400, width: 1200, height: 400 }]]);
  assert.deepEqual(record.shown.slice(-2), [[1, true], [2, false]]);
  assert.deepEqual(record.shown.slice(-4), [[1, false], [2, false], [1, true], [2, false]]);
  assert.equal(dock.show(win, 2, { x: 0, y: 300, width: 1200, height: 500 }), true);
  assert.deepEqual(record.shown.slice(-2), [[1, false], [2, true]]);
  assert.equal(dock.show(win, 9, { x: 0, y: 300, width: 1200, height: 500 }), false, 'a run with no view is not shown');
});

test('show with height 0 hides every view: the folded panel keeps no rectangle', () => {
  const record = { shown: [] as Array<[number, boolean]>, bounds: [] as Array<[number, unknown]> };
  const dock = new Dock();
  const { win, listeners } = windowOf();
  dock.add(1, viewOf(record, 1));
  dock.add(2, viewOf(record, 2));
  dock.bind(win);
  dock.show(win, 1, { x: 0, y: 400, width: 1200, height: 400 });
  assert.equal(dock.show(win, 1, { x: 0, y: 0, width: 0, height: 0 }), true);
  assert.deepEqual(record.shown.slice(-2), [[1, false], [2, false]]);
  const before = record.bounds.length;
  for (const listener of listeners) listener();
  assert.equal(record.bounds.length, before, 'a folded panel keeps no rectangle for a resize');
});

test('show with height 0 hides every view even for a run whose view has gone: a finished run\'s id still folds the rest', () => {
  const record = { shown: [] as Array<[number, boolean]>, bounds: [] as Array<[number, unknown]> };
  const dock = new Dock();
  const { win } = windowOf();
  dock.add(1, viewOf(record, 1));
  dock.add(2, viewOf(record, 2));
  dock.show(win, 2, { x: 0, y: 400, width: 1200, height: 400 });
  dock.remove(1);
  const before = record.shown.length;
  assert.equal(dock.show(win, 1, { x: 0, y: 0, width: 0, height: 0 }), true, 'a folded panel names the run the page last showed, which may be gone');
  assert.deepEqual(record.shown.slice(before), [[2, false]], 'the other run\'s view stayed up over the folded panel');
});

test('a resize re-clamps the last rectangle to the smaller window', () => {
  const record = { shown: [] as Array<[number, boolean]>, bounds: [] as Array<[number, unknown]> };
  const dock = new Dock();
  const { win, listeners, resize } = windowOf(1200, 800);
  dock.add(1, viewOf(record, 1));
  dock.bind(win);
  assert.equal(dock.show(win, 1, { x: 0, y: 400, width: 1200, height: 400 }), true);
  resize(900, 500);
  for (const listener of listeners) listener();
  assert.deepEqual(record.bounds.at(-1), [1, { x: 0, y: 100, width: 900, height: 400 }]);
});

test('a destroyed view is skipped, and eleven views add one resize listener per window, not eleven', () => {
  const record = { shown: [] as Array<[number, boolean]>, bounds: [] as Array<[number, unknown]> };
  const dock = new Dock();
  const { win, listeners } = windowOf();
  dock.add(1, viewOf(record, 1, true));
  dock.add(2, viewOf(record, 2));
  for (let i = 3; i < 12; i++) dock.add(i, viewOf(record, i));
  dock.bind(win);
  for (let i = 3; i < 12; i++) dock.bind(win);
  assert.equal(listeners.length, 1);
  assert.equal(dock.show(win, 1, { x: 0, y: 400, width: 1200, height: 400 }), false, 'a destroyed view is not shown');
  assert.equal(dock.show(win, 2, { x: 0, y: 400, width: 1200, height: 400 }), true);
  assert.deepEqual(record.bounds, [[2, { x: 0, y: 400, width: 1200, height: 400 }]]);
  const other = windowOf();
  dock.bind(other.win);
  dock.bind(other.win);
  assert.equal(other.listeners.length, 1);
});
