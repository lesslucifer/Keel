// E-APPBUILD.W7: the bottom pane's pure logic. One tab per open terminal - a run whose view is open, a shell, an
// Attach - in the order they opened, each with its words and its mark; which tab is shown after a read (a new tab
// is shown, a gone shown tab gives way to its left neighbour); when the pane folds (a new tab unfolds it, the last
// tab gone folds it unless pinned); and the room's rectangle in whole px, or none while folded, covered or empty.
// The window never computes a terminal's label from a folder: the main part owns it (DEC-87).

import type { Run, RunKind, Terminal } from '../shared/contract.ts';

export type TabKind = 'run' | 'shell' | 'attach';
export type TabMark = 'Running' | 'Ended';

/** One tab of the bottom pane, as the part draws it. */
export interface Tab {
  tab: number;
  kind: TabKind;
  /** Sign off E-SANDTRIM.W2, Shell keel, Attach Keel-SAND-trim. */
  label: string;
  mark: TabMark | null;
  /** When it opened (ISO 8601): runs by startedAt, shells and Attach by the main part's opened. */
  opened: string;
}

/** A run's button word: what it does, never its line. */
export const RUN_WORDS: Readonly<Record<RunKind, string>> = Object.freeze({
  sign: 'Sign off',
  waive: 'Sign off',
  'waive-confirm': 'Sign off',
  accept: 'Sign off',
  merge: 'Merge',
  push: 'Push',
  commit: 'Commit',
  keel: 'Run',
  run: 'Run',
  line: 'Run',
});

/** A run's tab label: its button word and its item code. */
export function runLabel(run: Run): string {
  return `${RUN_WORDS[run.kind]} ${run.item}`;
}

/**
 * The bottom pane's tabs: one per run whose view is open, and one per shell or Attach, oldest first, ties by tab.
 * A run without a usable id has no tab: the page needs its number to show it.
 */
export function tabsOf(runs: readonly Run[], terminals: readonly Terminal[]): Tab[] {
  const tabs: Tab[] = [];
  for (const run of runs) {
    if (run.view !== true) continue;
    const tab = Number(run.id);
    if (!Number.isInteger(tab)) continue;
    tabs.push({ tab, kind: 'run', label: runLabel(run), mark: run.state === 'running' ? 'Running' : null, opened: run.startedAt });
  }
  for (const term of terminals) {
    tabs.push({ tab: term.tab, kind: term.kind, label: term.label, mark: term.ended ? 'Ended' : null, opened: term.opened });
  }
  return tabs.sort((a, b) => Date.parse(a.opened) - Date.parse(b.opened) || a.tab - b.tab);
}

/**
 * The tab shown after a read. A tab that appeared is shown (the newest of them); else the shown one stays while it
 * is there; else a gone shown tab gives way to its left neighbour, and with none to its right, else the first; and
 * with no tab, none is shown. `before` is the tab numbers the last read had, in order.
 */
export function shownAfter(tabs: readonly Tab[], shown: number | null, before: readonly number[]): number | null {
  if (tabs.length === 0) return null;
  const fresh = tabs.filter((t) => !before.includes(t.tab));
  if (fresh.length > 0) return (fresh[fresh.length - 1] as Tab).tab;
  if (shown !== null && tabs.some((t) => t.tab === shown)) return shown;
  if (shown !== null) {
    const at = before.indexOf(shown);
    for (let i = at - 1; i >= 0; i--) {
      const hit = tabs.find((t) => t.tab === before[i]);
      if (hit !== undefined) return hit.tab;
    }
    for (let i = at + 1; i < before.length; i++) {
      const hit = tabs.find((t) => t.tab === before[i]);
      if (hit !== undefined) return hit.tab;
    }
  }
  return (tabs[0] as Tab).tab;
}

/**
 * Whether the pane is folded after a read: a new tab unfolds it, the last tab gone folds it unless pinned, and
 * otherwise the owner's choice stands.
 */
export function foldAfter(before: number, after: number, pinned: boolean, folded: boolean): boolean {
  if (after > before) return false;
  if (after === 0 && before > 0) return !pinned;
  return folded;
}

/** A rectangle in whole window px. */
export interface StageBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The room's rectangle in whole px, or null when there is no tab, the pane is folded or the pane is covered. */
export function stageRect(box: StageBox | null, folded: boolean, covered: boolean): StageBox | null {
  if (box === null || folded || covered) return null;
  const x = Math.round(box.x);
  const y = Math.round(box.y);
  const width = Math.round(box.width);
  const height = Math.round(box.height);
  return width > 0 && height > 0 ? { x, y, width, height } : null;
}

/** The shown tab, or undefined. */
export function shownTabOf(tabs: readonly Tab[], shown: number | null): Tab | undefined {
  return shown === null ? undefined : tabs.find((t) => t.tab === shown);
}

/** Whether a key event is Cmd-J alone: the keyboard's way from the board into the shown terminal (DEC-101). */
export function focusSwap(input: { type?: string; key?: string; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean; shiftKey?: boolean }): boolean {
  return input.type === 'keydown' && input.key !== undefined && input.key.toLowerCase() === 'j' && input.metaKey === true && input.ctrlKey !== true && input.altKey !== true && input.shiftKey !== true;
}
