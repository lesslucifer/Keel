// E-APPRUN.W3's run-view fitting (terminal/fit.ts): one resize listener per window, however many runs open;
// every live view set to the content bounds, a destroyed one left alone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ViewFitter, type FitView, type FitWindow } from '../../src/main/terminal/fit.ts';

function windowOf(width = 900, height = 700) {
  const listeners: Array<() => void> = [];
  const win: FitWindow = {
    on: (event, fn) => {
      if (event === 'resize') listeners.push(fn);
    },
    getContentBounds: () => ({ x: 0, y: 0, width, height }),
  };
  return { win, listeners };
}

test('eleven run views add one resize listener, not eleven: the window never warns past ten', () => {
  const views = new Map<number, FitView>();
  const { win, listeners } = windowOf();
  const fitter = new ViewFitter(views);
  for (let i = 0; i < 11; i++) {
    views.set(i, { webContents: { isDestroyed: () => false }, setBounds: () => undefined });
    fitter.bind(win);
  }
  assert.equal(listeners.length, 1);
  // A second window gets its own listener once.
  const other = windowOf();
  fitter.bind(other.win);
  fitter.bind(other.win);
  assert.equal(other.listeners.length, 1);
});

test('a resize fits every live view to the content bounds and leaves a destroyed one alone', () => {
  const bounds: Array<{ id: number; b: unknown }> = [];
  const views = new Map<number, FitView>([
    [1, { webContents: { isDestroyed: () => false }, setBounds: (b) => void bounds.push({ id: 1, b }) }],
    [2, { webContents: { isDestroyed: () => true }, setBounds: (b) => void bounds.push({ id: 2, b }) }],
  ]);
  const { win, listeners } = windowOf(1200, 800);
  new ViewFitter(views).bind(win);
  (listeners[0] as () => void)();
  assert.deepEqual(bounds, [{ id: 1, b: { x: 0, y: 0, width: 1200, height: 800 } }]);
});
