// Splitter (ui/Splitter.tsx), through the parts index: a separator with its value, least, most, orientation and
// label; a pointer drag calls onResize inside its bounds and follows past the edge (capture); the arrow keys
// across the edge move it by 16 px, with Shift by 64; Home and End go to the least and most; at a bound it
// stops; the keys follow which way the pane grows; a drag after the pane's own size changes starts from it.
import { fireEvent, render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import { Splitter } from '../../src/window/ui/index.ts';

type Props = Parameters<typeof Splitter>[0];

const BASE: Props = { orientation: 'vertical', size: 300, min: 240, max: 480, onResize: () => undefined, label: 'Resize the left pane', grows: 'end' };
const draw = (change: Partial<Props> = {}) => render(<Splitter {...BASE} {...change} />);
const edge = () => screen.getByRole('separator');

/** Presses a pointer at `from`, moves to each `to`, releases: the way a drag arrives. */
function drag(axis: 'clientX' | 'clientY', from: number, ...to: number[]) {
  fireEvent.pointerDown(edge(), { [axis]: from, pointerId: 1, button: 0 });
  for (const at of to) fireEvent.pointerMove(edge(), { [axis]: at, pointerId: 1 });
  fireEvent.pointerUp(edge(), { [axis]: to.at(-1) ?? from, pointerId: 1 });
}

test('it is a focusable separator with its value, least, most, orientation and a label', () => {
  draw();
  expect(edge()).toHaveAttribute('aria-valuenow', '300');
  expect(edge()).toHaveAttribute('aria-valuemin', '240');
  expect(edge()).toHaveAttribute('aria-valuemax', '480');
  expect(edge()).toHaveAttribute('aria-orientation', 'vertical');
  expect(edge()).toHaveAccessibleName('Resize the left pane');
  expect(edge()).toHaveAttribute('tabindex', '0');
});

test('a horizontal edge says so', () => {
  draw({ orientation: 'horizontal', label: 'Resize the bottom pane', grows: 'start' });
  expect(edge()).toHaveAttribute('aria-orientation', 'horizontal');
});

test('Tab reaches it', async () => {
  const user = userEvent.setup();
  draw();
  await user.tab();
  expect(edge()).toHaveFocus();
});

test('a drag toward the end grows a pane that grows toward the end, by the pointer\'s distance', () => {
  const onResize = vi.fn();
  draw({ onResize });
  drag('clientX', 300, 320, 350);
  expect(onResize.mock.calls.map((c) => c[0])).toEqual([320, 350]);
});

test('a drag toward the start grows a pane that grows toward the start (the right pane, the bottom pane) and shrinks the other way', () => {
  const onResize = vi.fn();
  draw({ grows: 'start', size: 320, min: 260, max: 520, onResize });
  drag('clientX', 800, 760, 830);
  expect(onResize.mock.calls.map((c) => c[0])).toEqual([360, 290]);
});

test('a horizontal edge follows the pointer\'s height: up grows the bottom pane', () => {
  const onResize = vi.fn();
  draw({ orientation: 'horizontal', grows: 'start', size: 300, min: 156, max: 600, onResize });
  drag('clientY', 500, 450);
  expect(onResize).toHaveBeenCalledWith(350);
});

test('a drag stops at the least and the most and does not call onResize past them', () => {
  const onResize = vi.fn();
  draw({ onResize });
  drag('clientX', 300, 0);
  expect(onResize.mock.calls.map((c) => c[0])).toEqual([240]);
  onResize.mockClear();
  drag('clientX', 300, 5000);
  expect(onResize.mock.calls.map((c) => c[0])).toEqual([480]);
});

test('a move with no press does nothing, and none follows the release', () => {
  const onResize = vi.fn();
  draw({ onResize });
  fireEvent.pointerMove(edge(), { clientX: 400, pointerId: 1 });
  drag('clientX', 300, 310);
  onResize.mockClear();
  fireEvent.pointerMove(edge(), { clientX: 400, pointerId: 1 });
  expect(onResize).not.toHaveBeenCalled();
});

test('a cancelled drag ends it as a release does', () => {
  const onResize = vi.fn();
  draw({ onResize });
  fireEvent.pointerDown(edge(), { clientX: 300, pointerId: 1 });
  fireEvent.pointerCancel(edge(), { pointerId: 1 });
  fireEvent.pointerMove(edge(), { clientX: 400, pointerId: 1 });
  expect(onResize).not.toHaveBeenCalled();
});

test('while it is dragged the edge is drawn firmer, and at rest it is the hairline', () => {
  draw();
  expect(edge().className).toContain('border-edge');
  fireEvent.pointerDown(edge(), { clientX: 300, pointerId: 1 });
  expect(edge().className).toContain('border-ink');
  expect(edge().className).not.toContain('border-edge');
  fireEvent.pointerUp(edge(), { pointerId: 1 });
  expect(edge().className).toContain('border-edge');
});

test('the arrow keys move the edge by 16 px, with Shift by 64, the pane growing toward the end', async () => {
  const user = userEvent.setup();
  const onResize = vi.fn();
  draw({ onResize });
  await user.tab();
  await user.keyboard('{ArrowRight}');
  await user.keyboard('{ArrowLeft}');
  await user.keyboard('{Shift>}{ArrowRight}{/Shift}');
  await user.keyboard('{Shift>}{ArrowLeft}{/Shift}');
  expect(onResize.mock.calls.map((c) => c[0])).toEqual([316, 284, 364, 240]);
});

test('a pane that grows toward the start grows by the arrow that moves the edge toward the start', async () => {
  const user = userEvent.setup();
  const onResize = vi.fn();
  draw({ grows: 'start', size: 320, min: 260, max: 520, onResize });
  await user.tab();
  await user.keyboard('{ArrowLeft}{ArrowRight}');
  expect(onResize.mock.calls.map((c) => c[0])).toEqual([336, 304]);
});

test('a horizontal edge answers Up and Down, not Left and Right', async () => {
  const user = userEvent.setup();
  const onResize = vi.fn();
  draw({ orientation: 'horizontal', grows: 'start', size: 300, min: 156, max: 600, onResize });
  await user.tab();
  await user.keyboard('{ArrowLeft}{ArrowRight}');
  expect(onResize).not.toHaveBeenCalled();
  await user.keyboard('{ArrowUp}{ArrowDown}');
  expect(onResize.mock.calls.map((c) => c[0])).toEqual([316, 284]);
});

test('Home goes to the least size and End to the most', async () => {
  const user = userEvent.setup();
  const onResize = vi.fn();
  draw({ onResize });
  await user.tab();
  await user.keyboard('{Home}{End}');
  expect(onResize.mock.calls.map((c) => c[0])).toEqual([240, 480]);
});

test('at the least or the most the keys do not call onResize', async () => {
  const user = userEvent.setup();
  const onResize = vi.fn();
  const { rerender } = draw({ size: 240, onResize });
  await user.tab();
  await user.keyboard('{ArrowLeft}{Home}');
  expect(onResize).not.toHaveBeenCalled();
  rerender(<Splitter {...BASE} size={480} onResize={onResize} />);
  await user.keyboard('{ArrowRight}{End}');
  expect(onResize).not.toHaveBeenCalled();
  await user.keyboard('{Shift>}{ArrowLeft}{/Shift}');
  expect(onResize).toHaveBeenCalledWith(416);
});

test('a key it does not read is left to the page: Tab moves on and a letter does nothing', async () => {
  const user = userEvent.setup();
  const onResize = vi.fn();
  draw({ onResize });
  await user.tab();
  await user.keyboard('a');
  expect(onResize).not.toHaveBeenCalled();
  expect(edge()).toHaveFocus();
});

test('only the primary button arms a drag: a right or middle press does not resize on move', () => {
  const onResize = vi.fn();
  draw({ onResize });
  for (const button of [1, 2]) {
    fireEvent.pointerDown(edge(), { clientX: 300, pointerId: 1, button });
    expect(edge().className).toContain('border-edge');
    fireEvent.pointerMove(edge(), { clientX: 400, pointerId: 1 });
    fireEvent.pointerUp(edge(), { pointerId: 1 });
  }
  expect(onResize).not.toHaveBeenCalled();
});

test('a drag ends when the pointer capture is lost, as a release does', () => {
  const onResize = vi.fn();
  draw({ onResize });
  fireEvent.pointerDown(edge(), { clientX: 300, pointerId: 1, button: 0 });
  fireEvent.lostPointerCapture(edge(), { pointerId: 1 });
  expect(edge().className).toContain('border-edge');
  fireEvent.pointerMove(edge(), { clientX: 400, pointerId: 1 });
  expect(onResize).not.toHaveBeenCalled();
});

test('a key with Ctrl, Meta or Alt is left to the page (Alt+Arrow, Cmd+Arrow); Shift alone still moves it', async () => {
  const user = userEvent.setup();
  const onResize = vi.fn();
  draw({ onResize });
  await user.tab();
  for (const mod of ['Control', 'Meta', 'Alt']) {
    for (const key of ['ArrowRight', 'ArrowLeft', 'Home', 'End']) {
      const down = fireEvent.keyDown(edge(), { key, [`${mod.toLowerCase().replace('control', 'ctrl')}Key`]: true });
      expect(down).toBe(true);
    }
  }
  expect(onResize).not.toHaveBeenCalled();
  expect(fireEvent.keyDown(edge(), { key: 'ArrowRight', shiftKey: true })).toBe(false);
  expect(onResize).toHaveBeenCalledWith(364);
});
