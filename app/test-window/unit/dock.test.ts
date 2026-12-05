// E-RUNFIX.W5's run panel geometry (window/dock.ts): the panel opens at 40% of the window, its total height
// is clamped to [156, 80%] and rounded, the stage under the 36 px bar is the rectangle the main part is asked
// for, and a folded panel asks for nothing (height 0 is the page's fold). Every value is a whole number.
import { expect, test } from 'vitest';
import { DOCK_BAR, DOCK_MAX, DOCK_MIN_PANEL, defaultDockHeight, dockRect } from '../../src/window/dock.ts';
import { DOCK_MIN_HEIGHT } from '../../src/main/terminal/dock.ts';

test('the bar and the minimum stage have one binding: the least panel is the bar plus the dock\'s 120 px stage', () => {
  expect(DOCK_MIN_PANEL).toBe(DOCK_BAR + DOCK_MIN_HEIGHT);
  expect(DOCK_MIN_HEIGHT).toBe(120);
});

test('the panel opens at 40% of the window: a 36 px bar and a stage under it, at the bottom', () => {
  expect(defaultDockHeight(768)).toBe(307);
  expect(dockRect(1024, 768, null, false)).toEqual({ x: 0, y: 497, width: 1024, height: 271 });
  expect(dockRect(1024, 768, 357, false)).toEqual({ x: 0, y: 447, width: 1024, height: 321 });
});

test('the total is clamped to a 156 px minimum and 80% of the window, in whole numbers', () => {
  expect(DOCK_BAR).toBe(36);
  expect(DOCK_MIN_PANEL).toBe(156);
  expect(DOCK_MAX).toBe(0.8);
  expect(dockRect(1024, 768, 100, false)).toEqual({ x: 0, y: 648, width: 1024, height: 120 });
  expect(dockRect(1024, 768, 900, false)).toEqual({ x: 0, y: 190, width: 1024, height: 578 });
});

test('a folded panel asks for no rectangle; an absent height takes the default', () => {
  expect(dockRect(1024, 768, 400, true)).toBeNull();
  expect(dockRect(1024, 768, null, true)).toBeNull();
  expect(dockRect(1024, 768, null, false)).toEqual(dockRect(1024, 768, defaultDockHeight(768), false));
});

test('every value is a whole number, for odd window sizes too', () => {
  for (const [w, h, p] of [[1023, 767, null], [1919, 1050, 401], [800, 600, 0], [1201, 901, 10000]] as const) {
    const r = dockRect(w, h, p, false);
    expect(r).not.toBeNull();
    for (const v of Object.values(r as NonNullable<typeof r>)) expect(Number.isInteger(v)).toBe(true);
  }
});
