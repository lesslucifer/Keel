// The board's pure logic (E-APPBUILD.W3): what the left pane's cards say, which card is picked after a read,
// how the router chip reads, and the bounds of the three panes. Logic lives where its inputs live: the rows,
// the worker rows and the window's size are the screen's, so the parts take these results and compute nothing.

import type { GitWorktree, LiveItem, LiveRow, LiveTone, RouterInfo, View } from '../shared/contract.ts';
import { clockOf, routerCard, type RouterButton, type RouterTone } from '../shared/router.ts';
import { tiedTo, type WorkerRow } from '../shared/workers.ts';
import { DOCK_MAX, DOCK_MIN_PANEL } from './dock.ts';

export interface PartEntry {
  /** The part's short code: W2 for e-appbuild-w2 under e-appbuild. */
  code: string;
  /** Its word: a status in lower case, ✓ for merged, unreadable for a row that could not be read. */
  word: string;
}

export interface BadgeEntry {
  text: string;
  tone: LiveTone;
}

/** One root item's card, computed. `members` are the codes of the item and every row under it (a focus picks by them). */
export interface RootCardData {
  id: string;
  /** Epic, Work unit or Step; Item for a row that could not be read, whose type nobody knows. */
  kind: string;
  code: string;
  /** The item's status, or null for a row that could not be read. */
  status: string | null;
  name: string;
  badges: BadgeEntry[];
  parts: PartEntry[];
  waits: number;
  workers: number;
  problem: string | null;
  members: string[];
}

const KIND_WORD: Record<'epic' | 'wu' | 'step', string> = { epic: 'Epic', wu: 'Work unit', step: 'Step' };

/** The kind word of an item: Epic, Work unit or Step; Item for a row that could not be read, whose type nobody knows. */
export function kindWord(item: LiveItem | null): string {
  return item === null || item.type === 'notice' ? 'Item' : KIND_WORD[item.type];
}

/** A part's code short: the parent's prefix dropped, and a letter and digits (w2) in capitals. */
export function shortCode(code: string, parent: string): string {
  const rest = code.startsWith(`${parent}-`) ? code.slice(parent.length + 1) : code;
  return /^[a-z]\d+$/i.test(rest) ? rest.toUpperCase() : rest;
}

export const waitsOn = (item: LiveItem | null): boolean => item !== null && (item['needs-user'] || item.status === 'to-sign');

function partOf(row: LiveRow, parent: string): PartEntry {
  if (row.item === null) return { code: shortCode(row.id, parent), word: 'unreadable' };
  return { code: shortCode(row.item.code, parent), word: row.item.status === 'merged' ? '✓' : row.item.status.replaceAll('-', ' ') };
}

/**
 * One card per root row that is not a notice, in the store's order: an epic, a work unit or a step with no
 * parent. Its parts are the rows under it; its waits count the item and its parts that need the owner or are
 * to sign; its workers count each worker tied to any of them once.
 */
export function rootCards(view: View, workers: readonly WorkerRow[]): RootCardData[] {
  const worktrees: readonly GitWorktree[] = view.git?.worktrees ?? [];
  const rows = view.live.rows;
  const groups = new Map<string, LiveRow[]>();
  for (const row of rows) {
    const group = groups.get(row.top);
    if (group === undefined) groups.set(row.top, [row]);
    else group.push(row);
  }
  return rows
    .filter((row) => row.depth === 0 && row.item?.type !== 'notice')
    .map((root): RootCardData => {
      const group = groups.get(root.id) ?? [];
      const under = group.filter((row) => row.depth > 0);
      const tied = new Set<string>();
      for (const row of group) if (row.item !== null) for (const w of tiedTo(row.item, workers, worktrees)) tied.add(w.name);
      const item = root.item;
      return {
        id: root.id,
        kind: kindWord(item),
        code: item?.code ?? root.id,
        status: item?.status ?? null,
        name: item?.name ?? '',
        badges: item === null ? [] : item.badges.map((b) => ({ text: b.text, tone: b.tone })),
        parts: under.map((row) => partOf(row, root.id)),
        waits: group.filter((row) => waitsOn(row.item)).length,
        workers: tied.size,
        problem: root.problem,
        members: group.map((row) => row.id),
      };
    });
}

/**
 * The card picked after a read: a focus on an item picks the card it sits in; else the picked card stays while
 * it is there; else the first card (also when none was picked); null with no card.
 */
export function pickAfterRead(picked: string | null, cards: readonly Pick<RootCardData, 'id' | 'members'>[], focus: string | null): string | null {
  if (cards.length === 0) return null;
  if (focus !== null) {
    const hit = cards.find((card) => card.members.includes(focus));
    if (hit !== undefined) return hit.id;
  }
  if (picked !== null && cards.some((card) => card.id === picked)) return picked;
  return (cards[0] as Pick<RootCardData, 'id'>).id;
}

/** The log's state as the chip reads it: null while no run is read. */
export interface Heard {
  heard: boolean;
  lastAt: string | null;
}

export type ChipTone = RouterTone | 'warn';

export interface ChipView {
  badge: string;
  tone: ChipTone;
  line: string;
  buttons: RouterButton[];
}

/**
 * The router chip's words: the app's routerCard, and Not heard laid over a router that runs without a problem
 * while its log has been silent (the host thinks it runs; Stop router… stays, as the cure).
 */
export function routerChipOf(info: RouterInfo | null, heard: Heard | null, starting: boolean): ChipView {
  const card = routerCard(info, starting);
  if (starting || info === null || info.state !== 'running' || card.tone !== 'found' || heard === null || heard.heard) return card;
  const since = heard.lastAt === null ? 'Not heard' : `Not heard since ${clockOf(heard.lastAt)}`;
  return { badge: 'Not heard', tone: 'warn', line: `${since}: live states may be old.`, buttons: card.buttons };
}

// ---- The panes' sizes ----

/** The middle never gets narrower than this: tailwind.config.js's min-w-middle is the same number. */
export const MIDDLE_MIN = 360;
/** The side panes open wide; their least sizes are low enough that the main part's 820 px window (460 px beside the middle) holds both. */
export const LEFT_LIMITS = Object.freeze({ min: 200, max: 480, open: 360 });
export const RIGHT_LIMITS = Object.freeze({ min: 220, max: 520, open: 400 });
/** The bottom pane opens at this share of the window's height, never under the dock's least panel. */
export const BOTTOM_OPEN = 0.25;

/** What the owner dragged each pane to; null is a pane never dragged, which opens at its own size. */
export interface PaneSizes {
  left: number | null;
  right: number | null;
  bottom: number | null;
}

export interface Bound {
  /** The size the pane has now, held between min and max. */
  size: number;
  min: number;
  max: number;
}

export interface Bounds {
  left: Bound;
  right: Bound;
  bottom: Bound;
}

const clamp = (value: number, min: number, max: number): number => Math.min(Math.max(value, min), max);

/**
 * Each pane's size, least and most for a window. The side panes open at 360 and 400 and stay between 200 and 480
 * and 220 and 520; the middle keeps MIDDLE_MIN, so when both do not fit the side panes shrink toward their least
 * sizes first (each by its share of what it can give), and below that the middle scrolls sideways. The bottom
 * pane stands from the dock's bar and least stage to 80% of the window; it opens at a quarter of the window's height.
 */
export function paneBounds(window: { width: number; height: number }, sizes: PaneSizes): Bounds {
  let left = clamp(sizes.left ?? LEFT_LIMITS.open, LEFT_LIMITS.min, LEFT_LIMITS.max);
  let right = clamp(sizes.right ?? RIGHT_LIMITS.open, RIGHT_LIMITS.min, RIGHT_LIMITS.max);
  const room = window.width - MIDDLE_MIN;
  const excess = left + right - room;
  if (excess > 0) {
    const slackLeft = left - LEFT_LIMITS.min;
    const slack = slackLeft + (right - RIGHT_LIMITS.min);
    const take = Math.min(excess, slack);
    const fromLeft = slack === 0 ? 0 : Math.round((take * slackLeft) / slack);
    left -= fromLeft;
    right -= take - fromLeft;
  }
  const bottomMax = Math.max(DOCK_MIN_PANEL, Math.floor(DOCK_MAX * window.height));
  return {
    left: { size: left, min: LEFT_LIMITS.min, max: Math.max(LEFT_LIMITS.min, Math.min(LEFT_LIMITS.max, room - right)) },
    right: { size: right, min: RIGHT_LIMITS.min, max: Math.max(RIGHT_LIMITS.min, Math.min(RIGHT_LIMITS.max, room - left)) },
    bottom: { size: clamp(sizes.bottom ?? Math.round(BOTTOM_OPEN * window.height), DOCK_MIN_PANEL, bottomMax), min: DOCK_MIN_PANEL, max: bottomMax },
  };
}
