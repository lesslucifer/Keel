// Graph (ui/Graph.tsx), through the parts index: one tile per item and the lines between them (solid to children,
// dashed from dependencies); a pointer drag of 4 px or more moves a tile and picks nothing, a shorter press picks;
// the arrow keys move the focused tile by 16 px and 64 with Shift; a root with no parts says so; Lay out again;
// the measured height of a tile pushes the tiles below it down its column; a build mismatch turns Lay out again and
// the links off while moving still works; no style attribute anywhere (the content policy refuses one).
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import type { View } from '../../src/shared/contract.ts';
import { buildLive } from '../../src/shared/live.ts';
import { workerRows } from '../../src/shared/workers.ts';
import { noProjectView } from '../../src/window/fake/fixtures.ts';
import { GAP, TILE_WIDTH, layout, tilesOf, type Place, type TileData } from '../../src/window/graph.ts';
import { Graph } from '../../src/window/ui/index.ts';

const AT = '2026-12-06T09:00:00+07:00';
const put = (n: number, item: Record<string, unknown>) => ({ n, at: AT, item: { schema: 'item/v2', type: 'notice', description: [], badges: [], links: [], actions: [], 'needs-user': false, ...item } });

function store(): Record<string, unknown> {
  return {
    'e-x': put(1, { code: 'e-x', type: 'epic', name: 'E-X: the epic', status: 'building', links: [{ label: 'Epic plan', kind: 'web', url: 'https://example.com/plan' }] }),
    'e-x-w1': put(2, { code: 'e-x-w1', type: 'wu', parent: 'e-x', name: 'W1: the base', status: 'merged' }),
    'e-x-w2': put(3, { code: 'e-x-w2', type: 'wu', parent: 'e-x', name: 'W2: the middle', status: 'building', deps: ['e-x-w1'] }),
    'e-x-w3': put(4, { code: 'e-x-w3', type: 'wu', parent: 'e-x', name: 'W3: the end', status: 'planning' }),
    'e-empty': put(5, { code: 'e-empty', type: 'epic', name: 'E-EMPTY: nothing yet', status: 'planning' }),
  };
}

function tilesFor(root: string): TileData[] {
  const v: View = noProjectView();
  v.live = buildLive(store(), null);
  return tilesOf(v, root, workerRows({}, new Date()));
}

const EPIC = tilesFor('e-x');
const ids = (): string[] => EPIC.map((t) => t.id);

type Props = Parameters<typeof Graph>[0];
const draw = (change: Partial<Props> = {}) => {
  const props = { onMove: vi.fn(), onLayOut: vi.fn(), onPick: vi.fn(), onOpenLink: vi.fn(), onPressAction: vi.fn(), now: new Date('2026-12-07T09:30:00Z'), ...change };
  const view = render(<Graph tiles={EPIC} moved={{}} picked={null} note="" focus={null} off={false} {...props} onPressAction={vi.fn()} now={new Date('2026-12-07T09:30:00Z')} />);
  return { ...view, ...props };
};

const slot = (id: string): SVGForeignObjectElement => document.querySelector(`[data-tile="${id}"]`) as SVGForeignObjectElement;
const at = (id: string): Place => ({ x: Number(slot(id).getAttribute('x')), y: Number(slot(id).getAttribute('y')) });
const press = (id: string) => within(slot(id) as unknown as HTMLElement).getByRole('button', { name: new RegExp(`^(Epic|Work unit|Step|Item) ${id}`) });
const lines = (kind: string) => [...document.querySelectorAll(`path[data-line="${kind}"]`)];

afterEach(() => {
  vi.restoreAllMocks();
  delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
});

test('one tile per item, in the store order, each a native press named by its kind, code and name', () => {
  draw();
  expect([...document.querySelectorAll('[data-tile]')].map((el) => el.getAttribute('data-tile'))).toEqual(ids());
  expect(screen.getAllByRole('button', { name: /^(Epic|Work unit|Step|Item) e-/ })).toHaveLength(4);
  expect(press('e-x-w2')).toHaveAccessibleName('Work unit e-x-w2: W2: the middle');
});

test('a solid line to each child and a dashed line from the dependency, each from the right of one tile to the left of the other', () => {
  draw();
  expect(lines('child').map((l) => `${l.getAttribute('data-from')}>${l.getAttribute('data-to')}`).sort()).toEqual(['e-x>e-x-w1', 'e-x>e-x-w2', 'e-x>e-x-w3']);
  expect(lines('depends').map((l) => `${l.getAttribute('data-from')}>${l.getAttribute('data-to')}`)).toEqual(['e-x-w1>e-x-w2']);
  const solid = lines('child')[0] as Element;
  const dashed = lines('depends')[0] as Element;
  expect(solid.getAttribute('stroke-dasharray')).toBeNull();
  expect(dashed.getAttribute('stroke-dasharray')).toMatch(/\d/);
  expect(dashed.getAttribute('d')).toMatch(/^M \d+(\.\d+)? \d+(\.\d+)? C /);
});

test('the legend says what a dashed line is, in words', () => {
  draw();
  expect(screen.getByText('Dashed line: depends on')).toBeInTheDocument();
});

test('tiles stand at their laid-out places, by column: the root at the left, W2 after W1 which it depends on', () => {
  draw();
  const x = (id: string) => at(id).x;
  expect(x('e-x')).toBe(GAP);
  expect(x('e-x-w1')).toBe(GAP + TILE_WIDTH + GAP);
  expect(x('e-x-w3')).toBe(GAP + TILE_WIDTH + GAP);
  expect(x('e-x-w2')).toBe(GAP + 2 * (TILE_WIDTH + GAP));
  expect(slot('e-x').getAttribute('width')).toBe(String(TILE_WIDTH));
});

test('the svg is the box around every tile plus a gap, and a moved tile is drawn at its place and grows it', () => {
  const { container, rerender } = draw();
  const svg = container.querySelector('svg[data-graph]') as SVGSVGElement;
  const plain = layout(EPIC, {}, {});
  expect(svg.getAttribute('width')).toBe(String(plain.width));
  rerender(<Graph tiles={EPIC} moved={{ 'e-x-w3': { x: 2000, y: 700 } }} picked={null} note="" focus={null} off={false} onMove={vi.fn()} onLayOut={vi.fn()} onPick={vi.fn()} onOpenLink={vi.fn()} onPressAction={vi.fn()} now={new Date('2026-12-07T09:30:00Z')} />);
  expect(at('e-x-w3')).toEqual({ x: 2000, y: 700 });
  expect(Number(svg.getAttribute('width'))).toBeGreaterThanOrEqual(2000 + TILE_WIDTH + GAP);
});

test('a drag of 4 px or more moves the tile and its lines with the pointer, reports the place on release and picks nothing', () => {
  const { onMove, onPick } = draw();
  const from = at('e-x-w3');
  const lineBefore = (lines('child').find((l) => l.getAttribute('data-to') === 'e-x-w3') as Element).getAttribute('d');
  fireEvent.pointerDown(press('e-x-w3'), { clientX: 100, clientY: 100, pointerId: 1, button: 0 });
  fireEvent.pointerMove(press('e-x-w3'), { clientX: 130, clientY: 90, pointerId: 1 });
  expect(at('e-x-w3')).toEqual({ x: from.x + 30, y: from.y - 10 });
  expect((lines('child').find((l) => l.getAttribute('data-to') === 'e-x-w3') as Element).getAttribute('d')).not.toBe(lineBefore);
  expect(onMove).not.toHaveBeenCalled();
  fireEvent.pointerUp(press('e-x-w3'), { clientX: 130, clientY: 90, pointerId: 1 });
  expect(onMove).toHaveBeenCalledTimes(1);
  expect(onMove).toHaveBeenCalledWith('e-x-w3', { x: from.x + 30, y: from.y - 10 });
  fireEvent.click(press('e-x-w3'));
  expect(onPick).not.toHaveBeenCalled();
});

test('a drag never takes a tile under 0', () => {
  const { onMove } = draw();
  fireEvent.pointerDown(press('e-x'), { clientX: 500, clientY: 500, pointerId: 1, button: 0 });
  fireEvent.pointerMove(press('e-x'), { clientX: 0, clientY: 0, pointerId: 1 });
  fireEvent.pointerUp(press('e-x'), { clientX: 0, clientY: 0, pointerId: 1 });
  expect(onMove).toHaveBeenCalledWith('e-x', { x: 0, y: 0 });
});

test('a press that moves under 4 px is a press of the tile: it picks and reports no move', () => {
  const { onMove, onPick } = draw();
  fireEvent.pointerDown(press('e-x-w1'), { clientX: 100, clientY: 100, pointerId: 1, button: 0 });
  fireEvent.pointerMove(press('e-x-w1'), { clientX: 102, clientY: 101, pointerId: 1 });
  fireEvent.pointerUp(press('e-x-w1'), { clientX: 102, clientY: 101, pointerId: 1 });
  fireEvent.click(press('e-x-w1'));
  expect(onMove).not.toHaveBeenCalled();
  expect(onPick).toHaveBeenCalledWith('e-x-w1');
  expect(onPick).toHaveBeenCalledTimes(1);
});

// A pointer captured on the tile's element sends the click that ends a plain press to that element, not to the card's
// button, so the pick never fires (Chromium). The drag is carried by the window's listeners; no capture is taken.
test('a press takes no pointer capture, so the click of a plain press reaches the card', () => {
  const { onPick } = draw();
  const capture = vi.fn();
  slot('e-x-w1').setPointerCapture = capture;
  fireEvent.pointerDown(press('e-x-w1'), { clientX: 100, clientY: 100, pointerId: 1, button: 0 });
  fireEvent.pointerUp(press('e-x-w1'), { clientX: 100, clientY: 100, pointerId: 1 });
  fireEvent.click(press('e-x-w1'));
  expect(capture).not.toHaveBeenCalled();
  expect(onPick).toHaveBeenCalledWith('e-x-w1');
});

test('only the primary button drags', () => {
  const { onMove } = draw();
  fireEvent.pointerDown(press('e-x-w1'), { clientX: 100, clientY: 100, pointerId: 1, button: 2 });
  fireEvent.pointerMove(press('e-x-w1'), { clientX: 200, clientY: 100, pointerId: 1 });
  fireEvent.pointerUp(press('e-x-w1'), { clientX: 200, clientY: 100, pointerId: 1 });
  expect(onMove).not.toHaveBeenCalled();
});

// The owner's third remark: a quick drag and release snapped the tile back. The browser can take the pointer capture
// away in the middle of a gesture (lostpointercapture, with the element still in the page); a drag that ended there
// was thrown away, and the release that followed found nothing to drop.
test('a lost pointer capture in the middle of a drag does not end it: the tile keeps following the pointer and the release drops it', () => {
  const { onMove } = draw();
  const from = at('e-x-w1');
  fireEvent.pointerDown(press('e-x-w1'), { clientX: 100, clientY: 100, pointerId: 1, button: 0 });
  fireEvent.pointerMove(press('e-x-w1'), { clientX: 140, clientY: 100, pointerId: 1 });
  fireEvent.lostPointerCapture(slot('e-x-w1'), { pointerId: 1 });
  fireEvent.pointerMove(press('e-x-w1'), { clientX: 180, clientY: 120, pointerId: 1 });
  expect(at('e-x-w1')).toEqual({ x: from.x + 80, y: from.y + 20 });
  fireEvent.pointerUp(press('e-x-w1'), { clientX: 180, clientY: 120, pointerId: 1 });
  expect(onMove).toHaveBeenCalledTimes(1);
  expect(onMove).toHaveBeenCalledWith('e-x-w1', { x: from.x + 80, y: from.y + 20 });
});

test('a capture lost before the first move does not end the press either: the drag that follows is dropped', () => {
  const { onMove } = draw();
  const from = at('e-x-w1');
  fireEvent.pointerDown(press('e-x-w1'), { clientX: 100, clientY: 100, pointerId: 1, button: 0 });
  fireEvent.lostPointerCapture(slot('e-x-w1'), { pointerId: 1 });
  fireEvent.pointerMove(press('e-x-w1'), { clientX: 160, clientY: 100, pointerId: 1 });
  fireEvent.pointerUp(press('e-x-w1'), { clientX: 160, clientY: 100, pointerId: 1 });
  expect(onMove).toHaveBeenCalledWith('e-x-w1', { x: from.x + 60, y: from.y });
});

test('the release and the moves are read wherever the pointer is: a release over another element, or outside the tile, drops the tile', () => {
  const { onMove } = draw();
  const from = at('e-x-w1');
  fireEvent.pointerDown(press('e-x-w1'), { clientX: 100, clientY: 100, pointerId: 1, button: 0 });
  fireEvent.pointerMove(document.body, { clientX: 300, clientY: 150, pointerId: 1 });
  fireEvent.pointerUp(document.body, { clientX: 300, clientY: 150, pointerId: 1 });
  expect(onMove).toHaveBeenCalledWith('e-x-w1', { x: from.x + 200, y: from.y + 50 });
});

test('a cancel in the middle of a drag drops the tile where it was shown, never back where it started', () => {
  const { onMove } = draw();
  const from = at('e-x-w1');
  fireEvent.pointerDown(press('e-x-w1'), { clientX: 100, clientY: 100, pointerId: 1, button: 0 });
  fireEvent.pointerMove(press('e-x-w1'), { clientX: 200, clientY: 100, pointerId: 1 });
  fireEvent.pointerCancel(press('e-x-w1'), { pointerId: 1 });
  expect(onMove).toHaveBeenCalledWith('e-x-w1', { x: from.x + 100, y: from.y });
  fireEvent.pointerMove(press('e-x-w1'), { clientX: 300, clientY: 100, pointerId: 1 });
  expect(onMove).toHaveBeenCalledTimes(1);
});

test('a press that was cancelled before it moved 4 px drops nothing', () => {
  const { onMove } = draw();
  fireEvent.pointerDown(press('e-x-w1'), { clientX: 100, clientY: 100, pointerId: 1, button: 0 });
  fireEvent.pointerCancel(press('e-x-w1'), { pointerId: 1 });
  expect(onMove).not.toHaveBeenCalled();
});

test('another pointer\'s events do not move the dragged tile', () => {
  const { onMove } = draw();
  const from = at('e-x-w1');
  fireEvent.pointerDown(press('e-x-w1'), { clientX: 100, clientY: 100, pointerId: 1, button: 0 });
  fireEvent.pointerMove(document.body, { clientX: 400, clientY: 400, pointerId: 2 });
  fireEvent.pointerUp(document.body, { clientX: 400, clientY: 400, pointerId: 2 });
  expect(at('e-x-w1')).toEqual(from);
  expect(onMove).not.toHaveBeenCalled();
});

test('a drag that is over leaves no listener behind: later moves of the pointer move nothing', () => {
  const { onMove } = draw();
  fireEvent.pointerDown(press('e-x-w1'), { clientX: 100, clientY: 100, pointerId: 1, button: 0 });
  fireEvent.pointerMove(press('e-x-w1'), { clientX: 200, clientY: 100, pointerId: 1 });
  fireEvent.pointerUp(press('e-x-w1'), { clientX: 200, clientY: 100, pointerId: 1 });
  const dropped = at('e-x-w1');
  fireEvent.pointerMove(document.body, { clientX: 500, clientY: 500, pointerId: 1 });
  expect(at('e-x-w1')).toEqual(dropped);
  expect(onMove).toHaveBeenCalledTimes(1);
});

test('unmounting in the middle of a drag leaves no listener behind', () => {
  const { onMove, unmount } = draw();
  fireEvent.pointerDown(press('e-x-w1'), { clientX: 100, clientY: 100, pointerId: 1, button: 0 });
  unmount();
  fireEvent.pointerMove(document.body, { clientX: 300, clientY: 100, pointerId: 1 });
  fireEvent.pointerUp(document.body, { clientX: 300, clientY: 100, pointerId: 1 });
  expect(onMove).not.toHaveBeenCalled();
});

test('a drag does not select text', () => {
  draw();
  fireEvent.pointerDown(press('e-x-w1'), { clientX: 100, clientY: 100, pointerId: 1, button: 0 });
  fireEvent.pointerMove(press('e-x-w1'), { clientX: 200, clientY: 100, pointerId: 1 });
  expect(fireEvent(document.body, new Event('selectstart', { bubbles: true, cancelable: true }))).toBe(false);
  fireEvent.pointerUp(press('e-x-w1'), { clientX: 200, clientY: 100, pointerId: 1 });
  expect(fireEvent(document.body, new Event('selectstart', { bubbles: true, cancelable: true }))).toBe(true);
});

test('a click after a drag does not pick, and the next click does', () => {
  const { onPick } = draw();
  fireEvent.pointerDown(press('e-x-w1'), { clientX: 100, clientY: 100, pointerId: 1, button: 0 });
  fireEvent.pointerMove(press('e-x-w1'), { clientX: 160, clientY: 100, pointerId: 1 });
  fireEvent.pointerUp(press('e-x-w1'), { clientX: 160, clientY: 100, pointerId: 1 });
  fireEvent.click(press('e-x-w1'));
  expect(onPick).not.toHaveBeenCalled();
  fireEvent.pointerDown(press('e-x-w1'), { clientX: 100, clientY: 100, pointerId: 1, button: 0 });
  fireEvent.pointerUp(press('e-x-w1'), { clientX: 100, clientY: 100, pointerId: 1 });
  fireEvent.click(press('e-x-w1'));
  expect(onPick).toHaveBeenCalledTimes(1);
});

test('the arrow keys on a focused tile move it by 16 px, with Shift by 64, and report each', () => {
  const { onMove } = draw();
  const from = at('e-x-w1');
  press('e-x-w1').focus();
  fireEvent.keyDown(press('e-x-w1'), { key: 'ArrowRight' });
  expect(onMove).toHaveBeenLastCalledWith('e-x-w1', { x: from.x + 16, y: from.y });
  fireEvent.keyDown(press('e-x-w1'), { key: 'ArrowDown', shiftKey: true });
  expect(onMove).toHaveBeenLastCalledWith('e-x-w1', { x: from.x, y: from.y + 64 });
  fireEvent.keyDown(press('e-x-w1'), { key: 'ArrowLeft' });
  expect(onMove).toHaveBeenLastCalledWith('e-x-w1', { x: from.x - 16, y: from.y });
  fireEvent.keyDown(press('e-x-w1'), { key: 'ArrowUp', shiftKey: true });
  expect(onMove).toHaveBeenLastCalledWith('e-x-w1', { x: from.x, y: Math.max(0, from.y - 64) });
  expect(onMove).toHaveBeenCalledTimes(4);
});

test('a key moves from where the tile is now, and never under 0', () => {
  const { onMove } = draw({ moved: { 'e-x-w1': { x: 10, y: 0 } } });
  fireEvent.keyDown(press('e-x-w1'), { key: 'ArrowLeft' });
  expect(onMove).toHaveBeenLastCalledWith('e-x-w1', { x: 0, y: 0 });
});

test('at 0 an arrow toward 0 moves nothing, and the key is still taken (the page does not scroll)', () => {
  const { onMove } = draw({ moved: { 'e-x-w2': { x: 0, y: 0 } } });
  expect(fireEvent.keyDown(press('e-x-w2'), { key: 'ArrowUp' })).toBe(false);
  expect(onMove).not.toHaveBeenCalled();
});

test('a key with Ctrl, Meta or Alt, a key that is no arrow and an arrow on a link are left alone', () => {
  const { onMove, onOpenLink } = draw();
  for (const mod of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }]) {
    const event = fireEvent.keyDown(press('e-x-w1'), { key: 'ArrowRight', ...mod });
    expect(event).toBe(true);
  }
  expect(fireEvent.keyDown(press('e-x-w1'), { key: 'a' })).toBe(true);
  const link = within(slot('e-x') as unknown as HTMLElement).getByRole('button', { name: 'Epic plan' });
  expect(fireEvent.keyDown(link, { key: 'ArrowRight' })).toBe(true);
  expect(onMove).not.toHaveBeenCalled();
  expect(onOpenLink).not.toHaveBeenCalled();
});

test('a press on a link in a tile opens it by the item and the index and drags nothing', () => {
  const { onMove, onOpenLink, onPick } = draw();
  const link = within(slot('e-x') as unknown as HTMLElement).getByRole('button', { name: 'Epic plan' });
  fireEvent.pointerDown(link, { clientX: 10, clientY: 10, pointerId: 1, button: 0 });
  fireEvent.pointerMove(link, { clientX: 90, clientY: 10, pointerId: 1 });
  fireEvent.pointerUp(link, { clientX: 90, clientY: 10, pointerId: 1 });
  fireEvent.click(link);
  expect(onMove).not.toHaveBeenCalled();
  expect(onOpenLink).toHaveBeenCalledWith('e-x', 0);
  expect(onPick).not.toHaveBeenCalled();
});

test('the picked tile is the one with aria-current', () => {
  draw({ picked: 'e-x-w2' });
  expect(press('e-x-w2')).toHaveAttribute('aria-current', 'true');
  expect(press('e-x-w1')).not.toHaveAttribute('aria-current');
});

test('a root with nothing under it draws its tile and No parts yet', () => {
  render(<Graph tiles={tilesFor('e-empty')} moved={{}} picked={null} note="" focus={null} off={false} onMove={vi.fn()} onLayOut={vi.fn()} onPick={vi.fn()} onOpenLink={vi.fn()} onPressAction={vi.fn()} now={new Date('2026-12-07T09:30:00Z')} />);
  expect(document.querySelectorAll('[data-tile]')).toHaveLength(1);
  expect(screen.getByText('No parts yet.')).toBeInTheDocument();
  expect(document.querySelectorAll('path[data-line]')).toHaveLength(0);
});

test('a root with parts does not say No parts yet', () => {
  draw();
  expect(screen.queryByText('No parts yet.')).not.toBeInTheDocument();
});

test('Lay out again calls onLayOut; off turns it off and moving still works', () => {
  const { onLayOut, onMove, rerender } = draw();
  fireEvent.click(screen.getByRole('button', { name: 'Lay out again' }));
  expect(onLayOut).toHaveBeenCalledTimes(1);
  rerender(<Graph tiles={EPIC} moved={{}} picked={null} note="" focus={null} off onMove={onMove} onLayOut={onLayOut} onPick={vi.fn()} onOpenLink={vi.fn()} onPressAction={vi.fn()} now={new Date('2026-12-07T09:30:00Z')} />);
  expect(screen.getByRole('button', { name: 'Lay out again' })).toBeDisabled();
  fireEvent.keyDown(press('e-x-w1'), { key: 'ArrowRight' });
  expect(onMove).toHaveBeenCalledTimes(1);
});

test('off turns the links in the tiles into words', () => {
  draw({ off: true });
  expect(screen.queryByRole('button', { name: 'Epic plan' })).not.toBeInTheDocument();
  expect(screen.getByText('Epic plan')).toBeInTheDocument();
});

test('the answer of the last link press is shown in the top line, in words', () => {
  draw({ note: 'Opened.' });
  expect(screen.getByText('Opened.')).toBeInTheDocument();
});

test('a tile\'s measured height gives the tiles below it in its column room: they move down by the difference', () => {
  const heights = new Map<string, number>([['e-x-w1', 400]]);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    const id = this.closest('[data-tile]')?.getAttribute('data-tile') ?? '';
    return this.hasAttribute('data-measure') ? (heights.get(id) ?? 120) : 0;
  });
  draw();
  const w1 = at('e-x-w1');
  const w3 = at('e-x-w3');
  expect(w3.y).toBe(w1.y + 400 + 16);
  expect(Number(slot('e-x-w1').getAttribute('height'))).toBe(400);
  expect(Number(slot('e-x-w3').getAttribute('height'))).toBe(120);
});

test('the height is measured again when the tile resizes', () => {
  const callbacks: Array<() => void> = [];
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        callbacks.push(callback);
      }
      observe() {}
      disconnect() {}
    },
  );
  let tall = 120;
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.hasAttribute('data-measure') ? tall : 0;
  });
  try {
    draw();
    const before = at('e-x-w3').y;
    tall = 220;
    act(() => {
      for (const call of callbacks) call();
    });
    expect(at('e-x-w3').y).toBeGreaterThan(before);
  } finally {
    vi.unstubAllGlobals();
  }
});

test('the focused item\'s tile is scrolled into view', () => {
  const scrollIntoView = vi.fn();
  Element.prototype.scrollIntoView = scrollIntoView;
  const { rerender } = draw();
  expect(scrollIntoView).not.toHaveBeenCalled();
  rerender(<Graph tiles={EPIC} moved={{}} picked={null} note="" focus="e-x-w2" off={false} onMove={vi.fn()} onLayOut={vi.fn()} onPick={vi.fn()} onOpenLink={vi.fn()} onPressAction={vi.fn()} now={new Date('2026-12-07T09:30:00Z')} />);
  expect(scrollIntoView).toHaveBeenCalledTimes(1);
  expect(scrollIntoView.mock.contexts[0]).toBe(slot('e-x-w2'));
});

test('no element of the graph carries a style attribute: places are numbers on svg attributes', () => {
  const { container } = draw({ moved: { 'e-x-w1': { x: 400, y: 30 } } });
  expect(container.querySelectorAll('[style]')).toHaveLength(0);
});

test('Tab goes from tile to tile in the store order', () => {
  draw();
  const stops = [...document.querySelectorAll('[data-tile] button[aria-label]')].map((b) => /^(?:Epic|Work unit|Step|Item) ([^:\s]+)/.exec(b.getAttribute('aria-label') ?? '')?.[1]);
  expect(stops).toEqual(ids());
});
