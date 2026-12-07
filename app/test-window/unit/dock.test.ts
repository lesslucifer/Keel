// E-APPBUILD.W7: the bottom pane's geometry in the page (window/dock.ts) is only the bar's height and the pane's
// least and most sizes; the room's rectangle is measured from the page by TerminalTabs (window/terminals.ts) and
// clamped by the main part, so the page computes no rectangle any more (dockRect retired in W7).
import { expect, test } from 'vitest';
import { DOCK_BAR, DOCK_MAX, DOCK_MIN_PANEL } from '../../src/window/dock.ts';
import { STAGE_MIN_HEIGHT } from '../../src/shared/dock.ts';

test('the bar and the least room have one binding: the least pane is the bar plus the shared stage minimum', () => {
  expect(DOCK_MIN_PANEL).toBe(DOCK_BAR + STAGE_MIN_HEIGHT);
  expect(DOCK_BAR).toBe(36);
  expect(DOCK_MIN_PANEL).toBe(156);
  expect(DOCK_MAX).toBe(0.8);
  expect(STAGE_MIN_HEIGHT).toBe(120);
});
