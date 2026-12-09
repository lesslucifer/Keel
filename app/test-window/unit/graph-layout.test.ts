// The graph's pure logic (src/window/graph.ts): the tiles of the picked root, the lines between them, the columns
// they sit in, the steps an arrow key moves one and the curve of a line. No render: the inputs are the contract's
// own shapes, built by the store's own reader (buildLive).
import { describe, expect, test } from 'vitest';
import type { LiveAct, LiveRow, View } from '../../src/shared/contract.ts';
import { buildLive } from '../../src/shared/live.ts';
import { workerRows } from '../../src/shared/workers.ts';
import { noProjectView } from '../../src/window/fake/fixtures.ts';
import { GAP, GAP_ROW, STEP, BIG_STEP, TILE_WIDTH, edgesOf, layout, nudge, path, tilesOf, type TileData } from '../../src/window/graph.ts';

const AT = '2026-12-06T09:00:00+07:00';
const put = (n: number, item: Record<string, unknown>) => ({ n, at: AT, item: { schema: 'item/v2', type: 'notice', description: [], badges: [], links: [], actions: [], 'needs-user': false, ...item } });
const diff = (branch: string) => [{ label: 'Changes', kind: 'diff', branch }];

function store(): Record<string, unknown> {
  return {
    'e-x': put(1, { code: 'e-x', type: 'epic', name: 'E-X: the epic', status: 'building', description: ['First line.', 'Second line.'], links: [{ label: 'Plan', kind: 'web', url: 'https://example.com/plan' }] }),
    'e-x-w1': put(2, { code: 'e-x-w1', type: 'wu', parent: 'e-x', name: 'W1: the base', status: 'merged' }),
    'e-x-w2': put(3, { code: 'e-x-w2', type: 'wu', parent: 'e-x', name: 'W2: the middle', status: 'building', deps: ['e-x-w1'], links: diff('wu/E-X/w2-b'), badges: [{ text: 'app', tone: 'info' }] }),
    'e-x-w3': put(4, {
      code: 'e-x-w3',
      type: 'wu',
      parent: 'e-x',
      name: 'W3: the end',
      status: 'to-sign',
      'needs-user': true,
      deps: ['e-x-w2', 'e-other-w1'],
      actions: [
        { id: 'sign', label: 'Sign off', level: 'predefined', kind: 'sign-off', branch: 'wu/E-X/w3-c', tip: 'a'.repeat(40) },
        { id: 'run', label: 'Run the tests', level: 'needs-review', line: 'cargo test -q', folder: '/repo', why: 'Check it.' },
      ],
    }),
    'e-x-w3-s1': put(5, { code: 'e-x-w3-s1', type: 'step', parent: 'e-x', name: 'A step', status: 'planning' }),
    'e-other': put(6, { code: 'e-other', type: 'epic', name: 'E-OTHER', status: 'planning' }),
    'e-other-w1': put(7, { code: 'e-other-w1', type: 'wu', parent: 'e-other', name: 'W1 of the other epic', status: 'planning' }),
    'e-empty': put(8, { code: 'e-empty', type: 'epic', name: 'E-EMPTY', status: 'planning' }),
    'e-bad': put(9, { code: 'e-bad', type: 'epic', name: 'E-BAD', status: 'planning' }),
    'e-bad-w1': put(10, { code: 'e-bad-w1', type: 'wu', parent: 'e-bad', name: 'W1', status: 'planning', badges: [{ text: 'x'.repeat(25), tone: 'info' }] }),
  };
}

const NOW = new Date('2026-12-06T09:05:00+07:00');
const WORKERS = { 'worker/w-three': { state: 'busy', branch: 'wu/E-X/w3-c', active: '2026-12-06T09:04:00+07:00' }, 'worker/w-two': { state: 'idle', branch: 'wu/E-X/w2-b', active: '2026-12-06T09:03:00+07:00' } };

function viewOf(items: Record<string, unknown> = store()): View {
  const v = noProjectView();
  v.live = buildLive(items, null);
  v.router = { run: 'r1', n: 3, values: WORKERS, heard: true, lastAt: AT, problem: null };
  return v;
}

const tiles = (root: string, v: View = viewOf()): TileData[] => tilesOf(v, root, workerRows(WORKERS, NOW));
const tile = (root: string, id: string, v?: View): TileData => tiles(root, v).find((t) => t.id === id) as TileData;

describe('tilesOf', () => {
  test('the root first, then one tile per row under it, in the store order; no tile of another root', () => {
    const v = viewOf();
    const under = v.live.rows.filter((r) => r.top === 'e-x').map((r) => r.id);
    expect(tiles('e-x', v).map((t) => t.id)).toEqual(under);
    expect(under[0]).toBe('e-x');
    expect(under.sort()).toEqual(['e-x', 'e-x-w1', 'e-x-w2', 'e-x-w3', 'e-x-w3-s1']);
    expect(tiles('e-other').map((t) => t.id)).toEqual(['e-other', 'e-other-w1']);
    expect(tiles('e-x').filter((t) => t.root).map((t) => t.id)).toEqual(['e-x']);
  });

  test('a root with nothing under it is one tile; an id that is no root is none', () => {
    expect(tiles('e-empty').map((t) => t.id)).toEqual(['e-empty']);
    expect(tilesOf(viewOf(), 'nope', [])).toEqual([]);
  });

  test('the kind word is Epic, Work unit or Step, and Item for a row that could not be read', () => {
    expect(tile('e-x', 'e-x').kind).toBe('Epic');
    expect(tile('e-x', 'e-x-w1').kind).toBe('Work unit');
    expect(tile('e-x', 'e-x-w3-s1').kind).toBe('Step');
    const bad = tile('e-bad', 'e-bad-w1');
    expect(bad).toMatchObject({ kind: 'Item', status: null, name: 'e-bad-w1', code: 'e-bad-w1' });
    expect(bad.problem).toMatch(/\S/);
    expect(bad.badges).toEqual([]);
    expect(bad.description).toEqual([]);
  });

  test('a tile carries the item\'s status, name, badges, every description line and the label of every link, in the item\'s order', () => {
    expect(tile('e-x', 'e-x')).toMatchObject({ code: 'e-x', status: 'building', name: 'E-X: the epic', description: ['First line.', 'Second line.'], links: ['Plan'], badges: [] });
    expect(tile('e-x', 'e-x-w2').badges).toEqual([{ text: 'app', tone: 'info' }]);
    expect(tile('e-x', 'e-x-w2').links).toEqual(['Changes']);
    expect(tile('e-x', 'e-x-w1').links).toEqual([]);
  });

  test('a tile waits when its item needs the owner or is to sign', () => {
    expect(tile('e-x', 'e-x-w3').waits).toBe(true);
    expect(tile('e-x', 'e-x-w1').waits).toBe(false);
    const v = viewOf({ ...store(), 'e-x-w4': put(11, { code: 'e-x-w4', type: 'wu', parent: 'e-x', name: 'W4', status: 'to-read', 'needs-user': true }), 'e-x-w5': put(12, { code: 'e-x-w5', type: 'wu', parent: 'e-x', name: 'W5', status: 'to-sign' }) });
    expect(tile('e-x', 'e-x-w4', v).waits).toBe(true);
    expect(tile('e-x', 'e-x-w5', v).waits).toBe(true);
    expect(tile('e-bad', 'e-bad-w1').waits).toBe(false);
  });

  test('Depends on names each dependency by its name; one not in the graph is named and marked outside', () => {
    expect(tile('e-x', 'e-x-w1').dependsOn).toEqual([]);
    expect(tile('e-x', 'e-x-w2').dependsOn).toEqual([{ name: 'W1: the base', outside: false }]);
    expect(tile('e-x', 'e-x-w3').dependsOn).toEqual([
      { name: 'W2: the middle', outside: false },
      { name: 'W1 of the other epic', outside: true },
    ]);
  });

  test('an outside dependency the store does not hold is named by its code', () => {
    const v = viewOf({ ...store(), 'e-x-w1': put(2, { code: 'e-x-w1', type: 'wu', parent: 'e-x', name: 'W1', status: 'merged', deps: ['gone-item'] }) });
    expect(tile('e-x', 'e-x-w1', v).dependsOn).toEqual([{ name: 'gone-item', outside: true }]);
  });

  test('workers: each tied worker with its name and state word, none for an item with no worker', () => {
    expect(tile('e-x', 'e-x-w3').workers).toEqual([{ name: 'w-three', word: 'Busy' }]);
    expect(tile('e-x', 'e-x-w2').workers).toEqual([{ name: 'w-two', word: 'Idle' }]);
    expect(tile('e-x', 'e-x-w1').workers).toEqual([]);
  });

  test('actions: each label with its care in words, from the level after the floor', () => {
    expect(tile('e-x', 'e-x-w3').actions).toEqual([
      { id: 'sign', words: 'Sign off…', care: 'none', opens: true, run: null, running: false, off: false },
      { id: 'run', words: 'Run the tests…', care: 'asks first', opens: true, run: null, running: false, off: false },
    ]);
    expect(tile('e-x', 'e-x-w1').actions).toEqual([]);
  });

  test('an act the floor raised draws the raised care, not the router\'s level', () => {
    const v = viewOf({
      ...store(),
      'e-x-w1': put(2, { code: 'e-x-w1', type: 'wu', parent: 'e-x', name: 'W1', status: 'merged', actions: [{ id: 'push', label: 'Push', level: 'needs-review', line: 'git push', folder: '/repo', why: 'Share.' }] }),
    });
    const row = v.live.rows.find((r) => r.id === 'e-x-w1') as LiveRow;
    row.acts = [{ id: 'push', level: 'needs-review', raised: 'it pushes' } satisfies LiveAct];
    expect(tile('e-x', 'e-x-w1', v).actions).toEqual([{ id: 'push', words: 'Push…', care: 'asks first', opens: true, run: null, running: false, off: false }]);
    row.acts = [];
    expect(tile('e-x', 'e-x-w1', v).actions).toEqual([{ id: 'push', words: 'Push…', care: 'asks first', opens: true, run: null, running: false, off: false }]);
  });

  test('a normal action types the line', () => {
    const v = viewOf();
    const row = v.live.rows.find((r) => r.id === 'e-x-w3') as LiveRow;
    row.acts = [{ id: 'run', level: 'normal', raised: null }];
    expect(tile('e-x', 'e-x-w3', v).actions[1]).toEqual({ id: 'run', words: 'Run the tests…', care: 'types the line', opens: true, run: null, running: false, off: false });
  });
});

describe('edgesOf', () => {
  test('a solid line from each parent to its child, and a dashed line from each dependency in the graph', () => {
    const all = tiles('e-x');
    const edges = edgesOf(all);
    const kids = all.filter((t) => !t.root).map((t) => ['e-x', t.id]);
    expect(kids).toHaveLength(4);
    expect(edges.filter((e) => e.kind === 'child').map((e) => [e.from, e.to])).toEqual(kids);
    expect(edges.filter((e) => e.kind === 'depends').map((e) => `${e.from}>${e.to}`).sort()).toEqual(['e-x-w1>e-x-w2', 'e-x-w2>e-x-w3']);
  });

  test('a dependency outside the graph draws no line, and a root alone has none', () => {
    expect(edgesOf(tiles('e-x')).some((e) => e.from === 'e-other-w1')).toBe(false);
    expect(edgesOf(tiles('e-empty'))).toEqual([]);
  });

  test('a tile under a part is joined to that part, by depth', () => {
    const nested = tiles('e-x');
    const w2 = nested.findIndex((t) => t.id === 'e-x-w2');
    const rows = nested.map((t, at) => (at === w2 + 1 ? { ...t, parent: 'e-x-w2' } : t));
    expect(edgesOf(rows).some((e) => e.kind === 'child' && e.from === 'e-x-w2' && e.to === rows[w2 + 1]?.id)).toBe(true);
  });
});

/** A tile with only what the layout reads. */
const bare = (id: string, parent: string | null, deps: string[] = []): TileData => ({
  id,
  parent,
  deps,
  root: parent === null,
  kind: 'Work unit',
  code: id,
  status: 'planning',
  name: id,
  badges: [],
  waits: false,
  description: [],
  dependsOn: [],
  workers: [],
  links: [],
  actions: [],
  problem: null,
});
const H = 100;
const heights = (ids: string[], h = H): Record<string, number> => Object.fromEntries(ids.map((id) => [id, h]));
const colOf = (x: number): number => Math.round((x - GAP) / (TILE_WIDTH + GAP));

describe('layout', () => {
  test('the root is in column 0 and each item one column after its parent and after every item it depends on', () => {
    const all = tiles('e-x');
    const out = layout(all, heights(all.map((t) => t.id)), {});
    const x = (id: string) => out.places[id]?.x as number;
    expect(colOf(x('e-x'))).toBe(0);
    expect(colOf(x('e-x-w1'))).toBe(1);
    expect(colOf(x('e-x-w2'))).toBe(2);
    expect(colOf(x('e-x-w3'))).toBe(3);
    expect(colOf(x('e-x-w3-s1'))).toBe(1);
  });

  test('down a column the store order, each y the sum of the measured heights and the gaps above', () => {
    const all = [bare('r', null), bare('a', 'r'), bare('b', 'r'), bare('c', 'r')];
    const out = layout(all, { r: 50, a: 100, b: 250, c: 80 }, {});
    expect(out.places.a?.y).toBe(GAP);
    expect(out.places.b?.y).toBe(GAP + 100 + GAP_ROW);
    expect(out.places.c?.y).toBe(GAP + 100 + GAP_ROW + 250 + GAP_ROW);
    expect(out.places.r).toEqual({ x: GAP, y: GAP });
  });

  test('a taller tile pushes the tiles below it in its column down; other columns do not move', () => {
    const all = [bare('r', null), bare('a', 'r'), bare('b', 'r'), bare('c', 'r', ['a'])];
    const short = layout(all, heights(['r', 'a', 'b', 'c']), {});
    const tall = layout(all, { ...heights(['r', 'a', 'b', 'c']), a: 400 }, {});
    expect(tall.places.b?.y).toBe((short.places.b?.y as number) + 300);
    expect(tall.places.c).toEqual(short.places.c);
    expect(tall.places.r).toEqual(short.places.r);
  });

  test('a tile not measured yet is given a default height, so the first draw has places', () => {
    const out = layout([bare('r', null), bare('a', 'r'), bare('b', 'r')], {}, {});
    expect((out.places.b?.y as number) > (out.places.a?.y as number)).toBe(true);
  });

  test('a dependency loop is cut at the item the store lists first, and the layout ends', () => {
    const all = [bare('r', null), bare('a', 'r', ['b']), bare('b', 'r', ['a'])];
    const out = layout(all, heights(['r', 'a', 'b']), {});
    expect(colOf(out.places.b?.x as number)).toBe(1);
    expect(colOf(out.places.a?.x as number)).toBe(2);
    expect(edgesOf(all).filter((e) => e.kind === 'depends')).toHaveLength(2);
  });

  test('a dependency on itself and a long loop end too', () => {
    const all = [bare('r', null), bare('a', 'r', ['a']), bare('b', 'r', ['c']), bare('c', 'r', ['d']), bare('d', 'r', ['b'])];
    const out = layout(all, heights(['r', 'a', 'b', 'c', 'd']), {});
    for (const id of ['r', 'a', 'b', 'c', 'd']) expect(out.places[id]).toBeDefined();
    expect(colOf(out.places.a?.x as number)).toBe(1);
  });

  test('a tile whose parent chain runs deeper sits one column after it', () => {
    const all = [bare('r', null), bare('a', 'r'), bare('s', 'a'), bare('t', 's')];
    const out = layout(all, heights(['r', 'a', 's', 't']), {});
    expect([out.places.a, out.places.s, out.places.t].map((p) => colOf(p?.x as number))).toEqual([1, 2, 3]);
  });

  test('a moved tile is drawn at its moved place and every other at its laid-out place; moving one moves no other', () => {
    const all = [bare('r', null), bare('a', 'r'), bare('b', 'r')];
    const plain = layout(all, heights(['r', 'a', 'b']), {});
    const moved = layout(all, heights(['r', 'a', 'b']), { a: { x: 500, y: 40 } });
    expect(moved.places.a).toEqual({ x: 500, y: 40 });
    expect(moved.places.b).toEqual(plain.places.b);
    expect(moved.places.r).toEqual(plain.places.r);
  });

  test('a place for an item that is not a tile is ignored', () => {
    const all = [bare('r', null), bare('a', 'r')];
    const out = layout(all, heights(['r', 'a']), { ghost: { x: 9, y: 9 } });
    expect(Object.keys(out.places).sort()).toEqual(['a', 'r']);
  });

  test('the box around every tile, plus one gap, is the graph\'s size, and a tile moved far grows it', () => {
    const all = [bare('r', null), bare('a', 'r')];
    const plain = layout(all, heights(['r', 'a']), {});
    expect(plain.width).toBe(GAP + TILE_WIDTH + GAP + TILE_WIDTH + GAP);
    expect(plain.height).toBe(GAP + H + GAP);
    const far = layout(all, heights(['r', 'a']), { a: { x: 2000, y: 900 } });
    expect(far.width).toBe(2000 + TILE_WIDTH + GAP);
    expect(far.height).toBe(900 + H + GAP);
  });

  test('no tile: an empty graph with the gap alone', () => {
    expect(layout([], {}, {})).toEqual({ places: {}, width: 2 * GAP, height: 2 * GAP });
  });
});

describe('nudge', () => {
  test('an arrow moves a place by 16 px and Shift by 64, toward the arrow', () => {
    expect(STEP).toBe(16);
    expect(BIG_STEP).toBe(64);
    const at = { x: 100, y: 100 };
    expect(nudge(at, 'ArrowRight', false)).toEqual({ x: 116, y: 100 });
    expect(nudge(at, 'ArrowLeft', false)).toEqual({ x: 84, y: 100 });
    expect(nudge(at, 'ArrowDown', false)).toEqual({ x: 100, y: 116 });
    expect(nudge(at, 'ArrowUp', false)).toEqual({ x: 100, y: 84 });
    expect(nudge(at, 'ArrowRight', true)).toEqual({ x: 164, y: 100 });
    expect(nudge(at, 'ArrowUp', true)).toEqual({ x: 100, y: 36 });
  });

  test('a place never goes under 0', () => {
    expect(nudge({ x: 10, y: 10 }, 'ArrowLeft', false)).toEqual({ x: 0, y: 10 });
    expect(nudge({ x: 10, y: 10 }, 'ArrowUp', true)).toEqual({ x: 10, y: 0 });
    expect(nudge({ x: 0, y: 0 }, 'ArrowLeft', false)).toEqual({ x: 0, y: 0 });
  });

  test('another key moves nothing', () => {
    expect(nudge({ x: 1, y: 1 }, 'Enter', false)).toBeNull();
    expect(nudge({ x: 1, y: 1 }, 'a', true)).toBeNull();
  });
});

describe('path', () => {
  test('a curve from the middle of the source\'s right edge to the middle of the target\'s left edge', () => {
    const d = path({ x: 0, y: 0, height: 100 }, { x: 400, y: 200, height: 60 });
    expect(d.startsWith(`M ${TILE_WIDTH} 50 C `)).toBe(true);
    expect(d.endsWith(' 400 230')).toBe(true);
  });

  test('it is a plain path string with numbers only, whatever the order of the two tiles', () => {
    for (const d of [path({ x: 0, y: 0, height: 10 }, { x: 300, y: 0, height: 10 }), path({ x: 600, y: 90, height: 40 }, { x: 10, y: 5, height: 40 })]) {
      expect(d).toMatch(/^M [\d.]+ [\d.]+ C [\d. -]+$/);
      expect(d).not.toContain('NaN');
    }
  });
});
