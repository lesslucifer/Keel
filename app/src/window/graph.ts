// The graph's pure logic (E-APPBUILD.W4, docs/work/2026-12-06-board-graph-design.json): the tiles of the picked root
// item, the lines between them, the column each tile sits in, the steps an arrow key moves one, and the curve of a
// line. Logic lives where its inputs live: the rows and the worker rows are the screen's, the tile heights are measured
// by the Graph part, so the parts take these results and compute nothing.

import type { GitWorktree, LiveItem, LiveLevel, LiveRow, LiveTone, View } from '../shared/contract.ts';
import { tiedTo, type WorkerRow } from '../shared/workers.ts';
import { kindWord, waitsOn } from './board.ts';

/** A tile's fixed width, in px: its height is its content's. */
export const TILE_WIDTH = 288;
/** The space around the graph and between two columns, and between two tiles of a column. */
export const GAP = 48;
export const GAP_ROW = 16;
/** What a tile is taken to be tall before it is measured. */
export const GUESS_HEIGHT = 160;
/** One arrow press moves a tile this far, and one with Shift this far (Splitter's steps). */
export const STEP = 16;
export const BIG_STEP = 64;

export type Care = 'none' | 'types the line' | 'asks first';

const CARE: Record<LiveLevel, Care> = { predefined: 'none', normal: 'types the line', 'needs-review': 'asks first' };

export interface Dependency {
  /** The dependency's name; its code when the store does not hold it. */
  name: string;
  /** It is not a tile of this graph: no line is drawn for it. */
  outside: boolean;
}

/** One tile, computed: everything the Tile part draws and what the layout and the lines read. */
export interface TileData {
  /** The row's id, which is the item's code: the key of its place. */
  id: string;
  /** The tile this one hangs from, by depth in the store's order; null for the root. */
  parent: string | null;
  /** The ids of the dependencies that are tiles of this graph. */
  deps: string[];
  root: boolean;
  /** Epic, Work unit, Step; Item for a row that could not be read. */
  kind: string;
  code: string;
  /** The item's status, or null for a row that could not be read. */
  status: string | null;
  /** The item's name; its id when the row could not be read; its code when the name is empty. */
  name: string;
  badges: Array<{ text: string; tone: LiveTone }>;
  waits: boolean;
  description: string[];
  dependsOn: Dependency[];
  workers: Array<{ name: string; word: string }>;
  /** The label of each link, in the item's order; a press sends its index. */
  links: string[];
  actions: Array<{ label: string; care: Care }>;
  problem: string | null;
}

const careOf = (row: LiveRow, id: string, level: LiveLevel): Care => CARE[row.acts.find((a) => a.id === id)?.level ?? level];

/**
 * One tile for the root item and one for each row under it, in the store's order. A row hangs from the nearest row
 * before it that is one level up; a dependency is a tile of the graph when its code is a row under the root.
 * Empty when `rootId` names no row of its own.
 */
export function tilesOf(view: View, rootId: string, workers: readonly WorkerRow[]): TileData[] {
  const all = view.live.rows;
  const group = all.filter((row) => row.top === rootId);
  if (!group.some((row) => row.id === rootId && row.depth === 0)) return [];
  const worktrees: readonly GitWorktree[] = view.git?.worktrees ?? [];
  const inGraph = new Set(group.map((row) => row.id));
  const names = new Map(all.map((row) => [row.id, row.item === null ? row.id : row.item.name === '' ? row.item.code : row.item.name]));
  const lastAt: string[] = [];
  return group.map((row): TileData => {
    const item: LiveItem | null = row.item;
    lastAt[row.depth] = row.id;
    const parent = row.depth === 0 ? null : (lastAt[row.depth - 1] ?? rootId);
    const deps = item?.deps ?? [];
    return {
      id: row.id,
      parent,
      deps: deps.filter((dep) => inGraph.has(dep) && dep !== row.id),
      root: row.depth === 0,
      kind: kindWord(item),
      code: item?.code ?? row.id,
      status: item?.status ?? null,
      name: names.get(row.id) ?? row.id,
      badges: item === null ? [] : item.badges.map((b) => ({ text: b.text, tone: b.tone })),
      waits: waitsOn(item),
      description: item === null ? [] : [...item.description],
      dependsOn: deps.map((dep) => ({ name: names.get(dep) ?? dep, outside: !inGraph.has(dep) })),
      workers: item === null ? [] : tiedTo(item, workers, worktrees).map((w) => ({ name: w.name, word: w.word })),
      links: item === null ? [] : item.links.map((l) => l.label),
      actions: item === null ? [] : item.actions.map((a) => ({ label: a.label, care: careOf(row, a.id, a.level) })),
      problem: row.problem,
    };
  });
}

export interface Edge {
  from: string;
  to: string;
  /** A solid line from a parent to its child, or a dashed one from a dependency to the item that depends on it. */
  kind: 'child' | 'depends';
}

/** The lines: a solid one from each tile's parent, a dashed one from each dependency that is a tile; none for one outside. */
export function edgesOf(tiles: readonly TileData[]): Edge[] {
  const edges: Edge[] = [];
  for (const tile of tiles) if (tile.parent !== null) edges.push({ from: tile.parent, to: tile.id, kind: 'child' });
  for (const tile of tiles) for (const dep of tile.deps) edges.push({ from: dep, to: tile.id, kind: 'depends' });
  return edges;
}

export interface Place {
  x: number;
  y: number;
}

export interface Layout {
  /** Each tile's place: the one the owner gave it, else the laid-out one. */
  places: Record<string, Place>;
  /** The box around every tile plus one gap: the graph's size. */
  width: number;
  height: number;
}

/** The column of each tile: 0 for the root, else one after its parent and after each dependency; a loop is cut where the walk meets itself. */
function columnsOf(tiles: readonly TileData[]): Map<string, number> {
  const byId = new Map(tiles.map((t) => [t.id, t]));
  const done = new Map<string, number>();
  const walking = new Set<string>();
  const columnOf = (id: string): number => {
    const known = done.get(id);
    if (known !== undefined) return known;
    const tile = byId.get(id);
    if (tile === undefined || walking.has(id)) return -1;
    walking.add(id);
    let column = 0;
    if (tile.parent !== null) column = 1 + Math.max(0, columnOf(tile.parent));
    for (const dep of tile.deps) column = Math.max(column, 1 + columnOf(dep));
    walking.delete(id);
    done.set(id, column);
    return column;
  };
  for (const tile of tiles) columnOf(tile.id);
  return done;
}

/**
 * Where each tile sits. The laid-out place of a tile is its column's x and the sum of the heights and gaps of the
 * tiles above it in the column (the store's order); the owner's moves replace places and move no other tile. A tile
 * not measured yet is taken to be GUESS_HEIGHT tall. The size is the box around every tile at its place plus a gap.
 */
export function layout(tiles: readonly TileData[], heights: Readonly<Record<string, number>>, moved: Readonly<Record<string, Place>>): Layout {
  const columns = columnsOf(tiles);
  const next = new Map<number, number>();
  const places: Record<string, Place> = {};
  let width = 0;
  let height = 0;
  for (const tile of tiles) {
    const column = columns.get(tile.id) ?? 0;
    const y = next.get(column) ?? GAP;
    const tall = heights[tile.id] ?? GUESS_HEIGHT;
    next.set(column, y + tall + GAP_ROW);
    const place = moved[tile.id] ?? { x: GAP + column * (TILE_WIDTH + GAP), y };
    places[tile.id] = { x: place.x, y: place.y };
    width = Math.max(width, place.x + TILE_WIDTH);
    height = Math.max(height, place.y + tall);
  }
  return { places, width: tiles.length === 0 ? 2 * GAP : width + GAP, height: tiles.length === 0 ? 2 * GAP : height + GAP };
}

const ARROWS: Record<string, readonly [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

/** A place moved by an arrow key: 16 px, 64 with Shift, never under 0; null for any other key. */
export function nudge(place: Place, key: string, shift: boolean): Place | null {
  const arrow = ARROWS[key];
  if (arrow === undefined) return null;
  const step = shift ? BIG_STEP : STEP;
  return { x: Math.max(0, place.x + arrow[0] * step), y: Math.max(0, place.y + arrow[1] * step) };
}

/** The curve of a line, from the middle of the source's right edge to the middle of the target's left edge. */
export function path(from: { x: number; y: number; height: number }, to: { x: number; y: number; height: number }): string {
  const x1 = from.x + TILE_WIDTH;
  const y1 = from.y + from.height / 2;
  const x2 = to.x;
  const y2 = to.y + to.height / 2;
  const reach = Math.max(GAP, Math.abs(x2 - x1) / 2);
  return `M ${x1} ${y1} C ${x1 + reach} ${y1} ${x2 - reach} ${y2} ${x2} ${y2}`;
}
