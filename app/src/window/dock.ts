// The bottom pane's geometry in the window's page (E-RUNFIX.W5, E-APPBUILD.W7): the bar's height and the pane's
// least and most sizes. The room's rectangle is measured from the page by TerminalTabs and sent to the main part,
// which clamps it (main/terminal/dock.ts, the same shared STAGE_MIN_HEIGHT); the page no longer computes it.

import { STAGE_MIN_HEIGHT } from '../shared/dock.ts';

/** The bar's height: one tab per open terminal, New terminal, Stop…, Pin and Fold. */
export const DOCK_BAR = 36;

/** The least pane height: the bar and the least room, from the one shared number the main part clamps to. */
export const DOCK_MIN_PANEL = DOCK_BAR + STAGE_MIN_HEIGHT;

/** The most the pane may take: 80% of the window's height. */
export const DOCK_MAX = 0.8;
