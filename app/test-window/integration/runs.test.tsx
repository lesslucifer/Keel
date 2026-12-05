// E-RUNFIX.W5 in the window: the run panel is the window's bottom band, with one tab per open run, Fold or
// Show, Stop… for the selected run, and a drag handle; the page sends the main part only run.dock {run, x, y,
// width, height}, the rectangle of whole numbers the main part clamps. The item keeps one line of its run's
// state, no words and no Stop… (they are in the bar); the run's own view is a native WebContentsView the test
// cannot query. The command buttons above stay usable while the panel is open.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, expect, test } from 'vitest';
import type { Item, Run, View } from '../../src/shared/contract.ts';
import { runCode } from '../../src/shared/run.ts';
import { App } from '../../src/window/App.tsx';
import { BridgeProvider } from '../../src/window/bridge.ts';
import { VIEWS, fakeUnit } from '../../src/window/fake/fixtures.ts';
import { makeStub, ok } from '../support/stub-bridge.ts';

afterEach(() => {
  cleanup();
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 768 });
});

function draw(runs: Run[] = []) {
  const view: View = structuredClone(VIEWS['every-kind']);
  const result = view.items.find((i) => i.kind === 'result') as Item;
  const current = { runs };
  const stub = makeStub({
    'waiting.get': () => ok(structuredClone(view)),
    'run.get': () => ok({ runs: structuredClone(current.runs) }),
    'run.dock': () => ok({ done: true }),
    'unit.get': () => ok({ found: true, unit: fakeUnit(result) }),
    'run.merge': () => ok({ done: true }),
    'run.push': () => ok({ done: true }),
    'run.stop': () => ok({ done: true }),
  });
  render(
    <BridgeProvider bridge={stub.bridge}>
      <App />
    </BridgeProvider>,
  );
  return { stub, view, current };
}

const run = (over: Partial<Run>): Run => ({
  project: 'p0a1b2c3d',
  item: 'run-it',
  branch: null,
  kind: 'merge',
  line: "/usr/bin/git merge --no-ff --no-edit 'wu/E-X/w1'",
  folder: '/Users/owner/code/keel-epic',
  startedAt: new Date(Date.now() - 5000).toISOString(),
  endedAt: null,
  state: 'running',
  code: null,
  output: '',
  cut: false,
  note: '',
  needsInput: false,
  view: true,
  ...over,
});

const dockArgs = (stub: ReturnType<typeof makeStub>, n = 1) => stub.asks.filter((a) => a.name === 'run.dock').slice(-n);
const dockCount = (stub: ReturnType<typeof makeStub>) => stub.asks.filter((a) => a.name === 'run.dock').length;
/** The stage's exact height, reserved by the page's empty canvas (the native run view fills it). */
const canvasHeight = (): string | null => document.querySelector('canvas')?.getAttribute('height') ?? null;

test('one open run draws the panel with one tab, and the page asks for the 40% rectangle at the window\'s bottom', async () => {
  const { stub } = draw([run({ id: '500', item: 'run-it', state: 'running' })]);
  const panel = await screen.findByRole('region', { name: 'Run panel' });
  const tab = await within(panel).findByRole('button', { name: 'run-it · running' });
  await waitFor(() => expect(tab).toHaveAttribute('aria-pressed', 'true'));
  await waitFor(() => expect(dockArgs(stub, 1)).toEqual([{ name: 'run.dock', args: { run: '500', x: '0', y: '497', width: '1024', height: '271' } }]));
});

test('two open runs draw two tabs; clicking the older asks the main part for its run', async () => {
  const user = userEvent.setup();
  const { stub } = draw([
    run({ id: '500', item: 'run-it', state: 'running' }),
    run({ id: '499', item: 'build-it', state: 'done', endedAt: new Date().toISOString(), code: 0 }),
  ]);
  const panel = await screen.findByRole('region', { name: 'Run panel' });
  const newest = await within(panel).findByRole('button', { name: 'run-it · running' });
  await waitFor(() => expect(newest).toHaveAttribute('aria-pressed', 'true'));
  // Oldest left: run.get is newest first, the bar draws the tabs the other way.
  expect(within(panel).getAllByRole('button', { name: / · / }).map((b) => b.textContent)).toEqual(['build-it · done', 'run-it · running']);
  const older = within(panel).getByRole('button', { name: 'build-it · done' });
  await user.click(older);
  await waitFor(() => expect(older).toHaveAttribute('aria-pressed', 'true'));
  // An ended run's view closed itself when it ended: its tab stays, with no stage (height 0 hides every view).
  await waitFor(() => expect(dockArgs(stub, 1)).toEqual([{ name: 'run.dock', args: { run: '499', x: '0', y: '0', width: '0', height: '0' } }]));
  expect(canvasHeight()).toBeNull();
});

test('Fold is the bar alone (no stage); Show brings the 271 px stage back; an ended run keeps its tab with no stage', async () => {
  const user = userEvent.setup();
  const { stub } = draw([
    run({ id: '500', item: 'run-it', state: 'running' }),
    run({ id: '499', item: 'build-it', state: 'done', endedAt: new Date().toISOString(), code: 0 }),
  ]);
  const panel = await screen.findByRole('region', { name: 'Run panel' });
  await within(panel).findByRole('button', { name: 'build-it · done' });
  await user.click(within(panel).getByRole('button', { name: 'build-it · done' }));
  // E-RUNFIX.W5's owner feedback: an ended run leaves no terminal; its tab keeps the end state.
  await waitFor(() => expect(dockArgs(stub, 1)).toEqual([{ name: 'run.dock', args: { run: '499', x: '0', y: '0', width: '0', height: '0' } }]));
  expect(canvasHeight()).toBeNull();
  await user.click(within(panel).getByRole('button', { name: 'run-it · running' }));
  await waitFor(() => expect(dockArgs(stub, 1)).toEqual([{ name: 'run.dock', args: { run: '500', x: '0', y: '497', width: '1024', height: '271' } }]));
  expect(canvasHeight()).toBe('271');
  await user.click(within(panel).getByRole('button', { name: 'Fold' }));
  await waitFor(() => expect(dockArgs(stub, 1)).toEqual([{ name: 'run.dock', args: { run: '500', x: '0', y: '0', width: '0', height: '0' } }]));
  expect(within(panel).getByRole('button', { name: 'Show' })).toHaveAttribute('aria-expanded', 'false');
  expect(screen.getByText('Show to see the run.')).toBeInTheDocument();
  expect(canvasHeight()).toBeNull();
  await user.click(within(panel).getByRole('button', { name: 'Show' }));
  await waitFor(() => expect(dockArgs(stub, 1)).toEqual([{ name: 'run.dock', args: { run: '500', x: '0', y: '497', width: '1024', height: '271' } }]));
  expect(screen.queryByText('Show to see the run.')).not.toBeInTheDocument();
  expect(canvasHeight()).toBe('271');
});

test('a pointer drag 50 px up asks for a 321 px stage at y 447', async () => {
  const { stub } = draw([run({ id: '500', item: 'run-it', state: 'running' })]);
  const panel = await screen.findByRole('region', { name: 'Run panel' });
  await within(panel).findByRole('button', { name: 'run-it · running' });
  const handle = screen.getByRole('separator', { name: 'Resize the run panel' });
  fireEvent.pointerDown(handle, { clientY: 700, pointerId: 1 });
  fireEvent.pointerMove(handle, { clientY: 650, pointerId: 1 });
  fireEvent.pointerUp(handle, { clientY: 650, pointerId: 1 });
  await waitFor(() => expect(dockArgs(stub, 1)).toEqual([{ name: 'run.dock', args: { run: '500', x: '0', y: '447', width: '1024', height: '321' } }]));
  expect(canvasHeight()).toBe('321');
});

test('a window resize after a drag re-clamps the stage: 357 px at 768 becomes 240 px at 300, the dock and the canvas in step', async () => {
  const { stub } = draw([run({ id: '500', item: 'run-it', state: 'running' })]);
  const panel = await screen.findByRole('region', { name: 'Run panel' });
  await within(panel).findByRole('button', { name: 'run-it · running' });
  const handle = screen.getByRole('separator', { name: 'Resize the run panel' });
  fireEvent.pointerDown(handle, { clientY: 700, pointerId: 1 });
  fireEvent.pointerMove(handle, { clientY: 650, pointerId: 1 });
  fireEvent.pointerUp(handle, { clientY: 650, pointerId: 1 });
  await waitFor(() => expect(canvasHeight()).toBe('321'));
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 300 });
  act(() => {
    fireEvent(window, new Event('resize'));
  });
  await waitFor(() => expect(canvasHeight()).toBe('204'));
  await waitFor(() => expect(dockArgs(stub, 1)).toEqual([{ name: 'run.dock', args: { run: '500', x: '0', y: '96', width: '1024', height: '204' } }]));
});

test('many pointer moves in one frame send one run.dock, and the release sends one more', async () => {
  const { stub } = draw([run({ id: '500', item: 'run-it', state: 'running' })]);
  const panel = await screen.findByRole('region', { name: 'Run panel' });
  await within(panel).findByRole('button', { name: 'run-it · running' });
  await waitFor(() => expect(dockCount(stub)).toBe(1));
  const handle = screen.getByRole('separator', { name: 'Resize the run panel' });
  act(() => {
    fireEvent.pointerDown(handle, { clientY: 700, pointerId: 1 });
    fireEvent.pointerMove(handle, { clientY: 660, pointerId: 1 });
    fireEvent.pointerMove(handle, { clientY: 620, pointerId: 1 });
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 40));
  });
  expect(dockCount(stub)).toBe(2);
  expect(dockArgs(stub, 1)).toEqual([{ name: 'run.dock', args: { run: '500', x: '0', y: '417', width: '1024', height: '351' } }]);
  act(() => {
    fireEvent.pointerUp(handle, { clientY: 620, pointerId: 1 });
  });
  await waitFor(() => expect(dockCount(stub)).toBe(3));
  expect(dockArgs(stub, 1)).toEqual([{ name: 'run.dock', args: { run: '500', x: '0', y: '417', width: '1024', height: '351' } }]);
});

test('a cancelled drag stops moving the panel; a later pointer move changes nothing', async () => {
  const { stub } = draw([run({ id: '500', item: 'run-it', state: 'running' })]);
  const panel = await screen.findByRole('region', { name: 'Run panel' });
  await within(panel).findByRole('button', { name: 'run-it · running' });
  await waitFor(() => expect(dockCount(stub)).toBe(1));
  const handle = screen.getByRole('separator', { name: 'Resize the run panel' });
  act(() => {
    fireEvent.pointerDown(handle, { clientY: 700, pointerId: 1 });
    fireEvent.pointerMove(handle, { clientY: 650, pointerId: 1 });
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 40));
  });
  expect(dockCount(stub)).toBe(2);
  act(() => {
    fireEvent.pointerCancel(handle, { clientY: 650, pointerId: 1 });
  });
  await waitFor(() => expect(dockCount(stub)).toBe(3));
  const afterCancel = dockCount(stub);
  act(() => {
    fireEvent.pointerMove(handle, { clientY: 300, pointerId: 1 });
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 40));
  });
  expect(dockCount(stub)).toBe(afterCancel);
});

test('one run.changed asks run.get once, however many screens read the runs (the panel and Waits share one subscription)', async () => {
  const { stub } = draw([run({ id: '500', item: 'run-it', state: 'running' })]);
  await screen.findByRole('region', { name: 'Run panel' });
  await waitFor(() => expect(stub.asks.filter((a) => a.name === 'run.get').length).toBeGreaterThan(0));
  const before = stub.asks.filter((a) => a.name === 'run.get').length;
  await act(async () => {
    stub.push('run.changed');
  });
  await waitFor(() => expect(stub.asks.filter((a) => a.name === 'run.get').length).toBe(before + 1));
});

test('the command buttons above stay usable while the panel is open; Stop… asks run.stop with the selected run', async () => {
  const user = userEvent.setup();
  const { stub, view } = draw([run({ id: '500', item: 'run-it', state: 'done', endedAt: new Date().toISOString(), code: 0 })]);
  const panel = await screen.findByRole('region', { name: 'Run panel' });
  await within(panel).findByRole('button', { name: 'run-it · done' });
  const task = view.items.find((i) => i.kind === 'task') as Item;
  await user.click((await screen.findAllByRole('button', { name: 'Merge task…' }))[0] as HTMLElement);
  expect(stub.asks).toContainEqual({ name: 'run.merge', args: { item: task.id } });
  cleanup();

  const second = draw([run({ id: '500', item: 'run-it', state: 'running' })]);
  const running = await screen.findByRole('region', { name: 'Run panel' });
  await within(running).findByRole('button', { name: 'run-it · running' });
  await user.click(within(running).getByRole('button', { name: 'Stop…' }));
  expect(second.stub.asks).toContainEqual({ name: 'run.stop', args: { project: 'p0a1b2c3d', run: '500' } });
});

test('the old inline run panel is gone: no The run region, no Its words, no Cancel button', async () => {
  draw([run({ id: '500', item: 'run-it', state: 'running', output: 'Merging <b>x</b>\n' })]);
  await screen.findByRole('region', { name: 'Run panel' });
  expect(screen.queryByRole('region', { name: 'The run' })).not.toBeInTheDocument();
  expect(screen.queryByLabelText('Its words')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
});

test('a run.changed that closes the selected run drops its tab and selects the newest remaining', async () => {
  const { stub, current } = draw([
    run({ id: '500', item: 'run-it', state: 'running' }),
    run({ id: '499', item: 'build-it', state: 'done', endedAt: new Date().toISOString(), code: 0 }),
  ]);
  const panel = await screen.findByRole('region', { name: 'Run panel' });
  const selected = await within(panel).findByRole('button', { name: 'run-it · running' });
  await waitFor(() => expect(selected).toHaveAttribute('aria-pressed', 'true'));
  current.runs = [run({ id: '499', item: 'build-it', state: 'done', endedAt: new Date().toISOString(), code: 0 })];
  await act(async () => {
    stub.push('run.changed');
  });
  await waitFor(() => expect(within(panel).queryByRole('button', { name: /^run-it / })).not.toBeInTheDocument());
  await waitFor(() => expect(within(panel).getByRole('button', { name: 'build-it · done' })).toHaveAttribute('aria-pressed', 'true'));
  await waitFor(() => expect(dockArgs(stub, 1)).toEqual([{ name: 'run.dock', args: { run: '499', x: '0', y: '0', width: '0', height: '0' } }]));
});

test('with no open run the bar says No run and hides Fold', async () => {
  draw([]);
  const panel = await screen.findByRole('region', { name: 'Run panel' });
  expect(within(panel).getByText('No run')).toBeInTheDocument();
  expect(within(panel).queryByRole('button', { name: /Fold|Show/ })).not.toBeInTheDocument();
});

test('a run from an item turns every button on it off, its command button reading Running… until the run ends', async () => {
  const view: View = structuredClone(VIEWS['every-kind']);
  const task = view.items.find((i) => i.kind === 'task') as Item;
  const mine = run({ id: '700', item: runCode(task.id, 41), branch: task.branch, kind: 'merge', state: 'running' });
  const { current, stub } = draw([mine]);
  const row = await screen.findByRole('group', { name: 'Task into its work unit' });
  // The command's own button shows its loading state; the row's other buttons are off while it runs.
  const busy = await within(row).findByRole('button', { name: 'Running…' });
  expect(busy).toBeDisabled();
  expect(busy).toHaveAttribute('aria-busy', 'true');
  expect(within(row).queryByRole('button', { name: 'Merge task…' })).not.toBeInTheDocument();
  expect(within(row).getByRole('button', { name: 'Terminal' })).toBeDisabled();
  const another = view.items.find((i) => i.kind === 'result') as Item;
  expect(within(screen.getByRole('group', { name: another.title })).getByRole('button', { name: /^(Sign off…|Merge…)$/ })).not.toBeDisabled();
  // The run ends: the button returns to normal and the row's buttons take clicks again.
  current.runs = [{ ...mine, state: 'done', code: 0, endedAt: new Date().toISOString() }];
  await act(async () => {
    stub.push('run.changed');
  });
  await waitFor(() => expect(within(row).getByRole('button', { name: 'Merge task…' })).not.toBeDisabled());
  expect(within(row).queryByRole('button', { name: 'Running…' })).not.toBeInTheDocument();
  expect(within(row).getByRole('button', { name: 'Terminal' })).not.toBeDisabled();
});

test('parallel runs from different items draw one tab each, its title naming the item and the command, never the folder alone', async () => {
  const a = run({ id: '500', item: 'run-it', line: 'git merge --no-ff wu/E-X/w1', folder: '/Users/owner/code/one', state: 'running' });
  const b = run({ id: '501', item: 'build-it', line: 'keel check', folder: '/Users/owner/code/two', state: 'running' });
  draw([a, b]);
  const panel = await screen.findByRole('region', { name: 'Run panel' });
  const first = await within(panel).findByRole('button', { name: 'run-it · running' });
  const second = await within(panel).findByRole('button', { name: 'build-it · running' });
  expect(first).toHaveAttribute('title', 'run-it · git merge --no-ff wu/E-X/w1 in /Users/owner/code/one');
  expect(second).toHaveAttribute('title', 'build-it · keel check in /Users/owner/code/two');
});

test('an ended run closes its view with no click: the page asks height 0 and draws no canvas, and its tab stays', async () => {
  const { current, stub } = draw([run({ id: '500', item: 'run-it', state: 'running' })]);
  const panel = await screen.findByRole('region', { name: 'Run panel' });
  await within(panel).findByRole('button', { name: 'run-it · running' });
  await waitFor(() => expect(canvasHeight()).toBe('271'));
  // The end arrives on run.changed (the main part destroyed the view itself); the ended run comes back with no
  // open view, as the close rule reports it. No tab is clicked.
  current.runs = [run({ id: '500', item: 'run-it', state: 'done', code: 0, endedAt: new Date().toISOString(), view: false })];
  await act(async () => {
    stub.push('run.changed');
  });
  await waitFor(() => expect(dockArgs(stub, 1)).toEqual([{ name: 'run.dock', args: { run: '500', x: '0', y: '0', width: '0', height: '0' } }]));
  expect(canvasHeight()).toBeNull();
  expect(within(panel).getByRole('button', { name: 'run-it · done' })).toBeInTheDocument();
});

test('the bar shows with only ended runs and one tab each; clicking an ended tab asks height 0 and draws no canvas', async () => {
  const user = userEvent.setup();
  const { stub } = draw([
    run({ id: '500', item: 'run-it', state: 'done', code: 0, endedAt: new Date().toISOString(), view: false }),
    run({ id: '499', item: 'build-it', state: 'failed', code: 1, endedAt: new Date().toISOString(), view: false }),
  ]);
  const panel = await screen.findByRole('region', { name: 'Run panel' });
  expect(within(panel).queryByText('No run')).not.toBeInTheDocument();
  const done = within(panel).getByRole('button', { name: 'run-it · done' });
  const failed = within(panel).getByRole('button', { name: 'build-it · failed' });
  expect(done).toBeInTheDocument();
  expect(failed).toBeInTheDocument();
  expect(canvasHeight()).toBeNull();
  await waitFor(() => expect(dockArgs(stub, 1)).toEqual([{ name: 'run.dock', args: { run: '500', x: '0', y: '0', width: '0', height: '0' } }]));
  await user.click(failed);
  await waitFor(() => expect(dockArgs(stub, 1)).toEqual([{ name: 'run.dock', args: { run: '499', x: '0', y: '0', width: '0', height: '0' } }]));
  expect(canvasHeight()).toBeNull();
});
