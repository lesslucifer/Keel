// The run panel's geometry in the window's page (E-RUNFIX.W5): a bar DOCK_BAR high at the window's bottom,
// above it a stage the run's native view fills. The page sends the main part only the selected run's id and
// this rectangle of whole numbers; the main part clamps it. The panel opens at 40% of the window height; its
// top edge drags between a 36 px bar plus a stage of STAGE_MIN_HEIGHT and 80% of the window. Folded, it sends
// height 0.

import { STAGE_MIN_HEIGHT } from '../shared/dock.ts';

/** The bar's height: one tab per open run, Fold or Show, Stop… and the hand-off, and the drag handle. */
export const DOCK_BAR = 36;

/** The least panel height: the bar and the least stage, from the one shared number the main part clamps to. */
export const DOCK_MIN_PANEL = DOCK_BAR + STAGE_MIN_HEIGHT;

/** The most the panel may take: 80% of the window's height. */
export const DOCK_MAX = 0.8;

/** A panel height the owner drags or the window opens with. */
export interface DockBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The panel's first height: 40% of the window, in whole px. */
export function defaultDockHeight(windowHeight: number): number {
  return Math.round(0.4 * windowHeight);
}

/**
 * The rectangle the main part is asked for: the stage under the bar, full width, at the window's bottom.
 * The total (bar and stage) is clamped to [156, 80% of the window] and rounded to whole numbers; null when
 * the panel is folded (the page sends height 0 instead). A missing height takes the default.
 */
export function dockRect(windowWidth: number, windowHeight: number, panelHeight: number | null, folded: boolean): DockBox | null {
  if (folded) return null;
  const total = Math.round(Math.min(Math.max(panelHeight ?? defaultDockHeight(windowHeight), DOCK_MIN_PANEL), DOCK_MAX * windowHeight));
  return { x: 0, y: windowHeight - total + DOCK_BAR, width: Math.round(windowWidth), height: total - DOCK_BAR };
}
