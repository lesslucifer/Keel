// E-RUNFIX.W5 in the window: the run panel is the window's bottom band, with one tab per OPEN (running) run,
// Fold or Show, Stop… for the shown run, and a drag handle; the page sends the main part only run.dock {run, x,
// y, width, height}, the rectangle of whole numbers the main part clamps. The item keeps one line of its run's
// state, no words and no Stop… (they are in the bar); the run's own view is a native WebContentsView the test
// cannot query. The command buttons above stay usable while the panel is open.
//
// The owner's live check made the state one: a run's view is open only while it runs, so a finished run leaves
// no tab; the shown run is always a live one (the owner's last chosen while it runs, else the newest running),
// so a tab never gives a blank stage; the run's end never folds the panel; and the bar is there while a run is
// open, without one, and after the last run ends.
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
    'terminal.open': () => ok({ done: true }),
  });
  render(
    <BridgeProvider bridge={stub.bridge}>
      <App />
    </BridgeProvider>,
  );
  return { stub, view, current };
}

/** An open run (its view is up): running, view true. */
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

/** A run that ended: its shell closed and its view went with it (the main part's end path). */
const ended = (over: Partial<Run>): Run =>
  run({ state: 'done', code: 0, endedAt: new Date().toISOString(), view: false, ...over });

const dockArgs = (stub: ReturnType<typeof makeStub>, n = 1) => stub.asks.filter((a) => a.name === 'run.dock').slice(-n);
const dockCount = (stub: ReturnType<typeof makeStub>) => stub.asks.filter((a) => a.name === 'run.dock').length;
/** The stage's exact height, reserved by the page's plain placeholder block (the native run view fills it). */
const stageHeight = (): string | null => {
  const el = document.querySelector<SVGElement>('[data-stage="run"]');
  return el === null ? null : el.getAttribute('height');
};
const hideArgs = (id: string) => ({ run: id, x: '0', y: '0', width: '0', height: '0' });
const stageArgs = (id: string, y = '497', height = '271') => ({ run: id, x: '0', y, width: '1024', height });

test('one open run draws the panel with one tab, and the page asks for the 40% rectangle at the window\'s bottom', async () => {
  const { stub } = draw([run({ id: '500', item: 'run-it', state: 'running' })]);
  const panel = await screen.findByRole('region', { name: 'Run panel' });
  const tab = await within(panel).findByRole('button', { name: 'run-it · running' });
  await waitFor(() => expect(tab).toHaveAttribute('aria-pressed', 'true'));
  await waitFor(() => expect(dockArgs(stub, 1)).toEqual([{ name: 'run.dock', args: stageArgs('500') }]));
});

test('the stage placeholder is an empty SVG, not a canvas: no backing bitmap is reallocated per drag frame', async () => {
  draw([run({ id: '500', item: 'run-it', state: 'running' })]);
  const panel = await screen.findByRole('region', { name: 'Run panel' });
  await within(panel).findByRole('button', { name: 'run-it · running' });
  await waitFor(() => expect(stageHeight()).toBe('271'));
  // A canvas with width/height attributes reallocated a multi-MB bitmap on every drag frame while nothing drew.
  expect(document.querySelector('canvas')).toBeNull();
  const stage = document.querySelector('[data-stage="run"]');
  expect(stage?.tagName.toLowerCase()).toBe('svg');
  expect(stage?.getAttribute('aria-hidden')).toBe('true');
});

test('two open runs draw two tabs; clicking the older asks the main part for its run\'s stage', async () => {
  const user = userEvent.setup();
  const { stub } = draw([
    run({ id: '500', item: 'run-it', state: 'running' }),
    run({ id: '499', item: 'build-it', state: 'running' }),
  ]);
  const panel = await screen.findByRole('region', { name: 'Run panel' });
  const newest = await within(panel).findByRole('button', { name: 'run-it · running' });
  await waitFor(() => expect(newest).toHaveAttribute('aria-pressed', 'true'));
  // Oldest left: run.get is newest first, the bar draws the tabs the other way.
  expect(within(panel).getAllByRole('button', { name: / · / }).map((b) => b.textContent)).toEqual(['build-it · running', 'run-it · running']);
  const older = within(panel).getByRole('button', { name: 'build-it · running' });
  await user.click(older);
  await waitFor(() => expect(older).toHaveAttribute('aria-pressed', 'true'));
  // A live run's tab always asks for its stage: never a blank stage.
  await waitFor(() => expect(dockArgs(stub, 1)).toEqual([{ name: 'run.dock', args: stageArgs('499') }]));
  expect(stageHeight()).toBe('271');
});

test('Fold is the bar alone (no stage); Show brings the shown live run\'s stage back; each tab selects a live stage', async () => {
  const user = userEvent.setup();
  const { stub } = draw([
    run({ id: '500', item: 'run-it', state: 'running' }),
    run({ id: '499', item: 'build-it', state: 'running' }),
  ]);
  const panel = await screen.findByRole('region', { name: 'Run panel' });
  await within(panel).findByRole('button', { name: 'build-it · running' });
  await waitFor(() => expect(stageHeight()).toBe('271'));
  await user.click(within(panel).getByRole('button', { name: 'Fold' }));
  await waitFor(() => expect(dockArgs(stub, 1)).toEqual([{ name: 'run.dock', args: hideArgs('500') }]));
  expect(within(panel).getByRole('button', { name: 'Show' })).toHaveAttribute('aria-expanded', 'false');
  expect(screen.getByText('Show to see the run.')).toBeInTheDocument();
  expect(stageHeight()).toBeNull();
  // Unfolded, each remaining tab shows its own live stage, never a blank one.
  await user.click(within(panel).getByRole('button', { name: 'Show' }));
  await waitFor(() => expect(dockArgs(stub, 1)).toEqual([{ name: 'run.dock', args: stageArgs('500') }]));
  expect(stageHeight()).toBe('271');
  await user.click(within(panel).getByRole('button', { name: 'build-it · running' }));
  await waitFor(() => expect(dockArgs(stub, 1)).toEqual([{ name: 'run.dock', args: stageArgs('499') }]));
  expect(stageHeight()).toBe('271');
});

test('a pointer drag 50 px up asks for a 321 px stage at y 447', async () => {
  const { stub } = draw([run({ id: '500', item: 'run-it', state: 'running' })]);
  const panel = await screen.findByRole('region', { name: 'Run panel' });
  await within(panel).findByRole('button', { name: 'run-it · running' });
  const handle = screen.getByRole('separator', { name: 'Resize the run panel' });
  fireEvent.pointerDown(handle, { clientY: 700, pointerId: 1 });
  fireEvent.pointerMove(handle, { clientY: 650, pointerId: 1 });
  fireEvent.pointerUp(handle, { clientY: 650, pointerId: 1 });
  await waitFor(() => expect(dockArgs(stub, 1)).toEqual([{ name: 'run.dock', args: stageArgs('500', '447', '321') }]));
  expect(stageHeight()).toBe('321');
});

test('a window resize after a drag re-clamps the stage: 357 px at 768 becomes 240 px at 300, the dock and the canvas in step', async () => {
  const { stub } = draw([run({ id: '500', item: 'run-it', state: 'running' })]);
  const panel = await screen.findByRole('region', { name: 'Run panel' });
  await within(panel).findByRole('button', { name: 'run-it · running' });
  const handle = screen.getByRole('separator', { name: 'Resize the run panel' });
  fireEvent.pointerDown(handle, { clientY: 700, pointerId: 1 });
  fireEvent.pointerMove(handle, { clientY: 650, pointerId: 1 });
  fireEvent.pointerUp(handle, { clientY: 650, pointerId: 1 });
  await waitFor(() => expect(stageHeight()).toBe('321'));
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 300 });
  act(() => {
    fireEvent(window, new Event('resize'));
  });
  await waitFor(() => expect(stageHeight()).toBe('204'));
  await waitFor(() => expect(dockArgs(stub, 1)).toEqual([{ name: 'run.dock', args: stageArgs('500', '96', '204') }]));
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
  expect(dockArgs(stub, 1)).toEqual([{ name: 'run.dock', args: stageArgs('500', '417', '351') }]);
  act(() => {
    fireEvent.pointerUp(handle, { clientY: 620, pointerId: 1 });
  });
  await waitFor(() => expect(dockCount(stub)).toBe(3));
  expect(dockArgs(stub, 1)).toEqual([{ name: 'run.dock', args: stageArgs('500', '417', '351') }]);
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

test('the command buttons above stay usable while the panel is open; Stop… asks run.stop with the shown run', async () => {
  const user = userEvent.setup();
  const { stub, view } = draw([run({ id: '500', item: 'run-it', state: 'running' })]);
  const panel = await screen.findByRole('region', { name: 'Run panel' });
  await within(panel).findByRole('button', { name: 'run-it · running' });
  const task = view.items.find((i) => i.kind === 'task') as Item;
  await user.click((await screen.findAllByRole('button', { name: 'Merge task…' }))[0] as HTMLElement);
  expect(stub.asks).toContainEqual({ name: 'run.merge', args: { item: task.id } });
  await user.click(within(panel).getByRole('button', { name: 'Stop…' }));
  expect(stub.asks).toContainEqual({ name: 'run.stop', args: { project: 'p0a1b2c3d', run: '500' } });
});

test('the old inline run panel is gone: no The run region, no Its words, no Cancel button', async () => {
  draw([run({ id: '500', item: 'run-it', state: 'running', output: 'Merging <b>x</b>\n' })]);
  await screen.findByRole('region', { name: 'Run panel' });
  expect(screen.queryByRole('region', { name: 'The run' })).not.toBeInTheDocument();
  expect(screen.queryByLabelText('Its words')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
});

test('a run.changed that ends the shown run drops its tab and shows the newest running one, never a blank stage', async () => {
  const { stub, current } = draw([
    run({ id: '500', item: 'run-it', state: 'running' }),
    run({ id: '499', item: 'build-it', state: 'running' }),
  ]);
  const panel = await screen.findByRole('region', { name: 'Run panel' });
  const selected = await within(panel).findByRole('button', { name: 'run-it · running' });
  await waitFor(() => expect(selected).toHaveAttribute('aria-pressed', 'true'));
  current.runs = [ended({ id: '500', item: 'run-it' }), run({ id: '499', item: 'build-it', state: 'running' })];
  await act(async () => {
    stub.push('run.changed');
  });
  await waitFor(() => expect(within(panel).queryByRole('button', { name: /^run-it / })).not.toBeInTheDocument());
  await waitFor(() => expect(within(panel).getByRole('button', { name: 'build-it · running' })).toHaveAttribute('aria-pressed', 'true'));
  // The other running run is shown: the end never hides it and never folds the panel.
  expect(within(panel).getByRole('button', { name: 'Fold' })).toHaveAttribute('aria-expanded', 'true');
  await waitFor(() => expect(dockArgs(stub, 1)).toEqual([{ name: 'run.dock', args: stageArgs('499') }]));
  expect(stageHeight()).toBe('271');
});

test('the owner\'s walk: Fold while two runs go, the older ends while folded, Show shows only the running run\'s stage, and the bar is there', async () => {
  const user = userEvent.setup();
  const { stub, current } = draw([
    run({ id: '500', item: 'run-it', state: 'running' }),
    run({ id: '499', item: 'build-it', state: 'running' }),
  ]);
  const panel = await screen.findByRole('region', { name: 'Run panel' });
  await within(panel).findByRole('button', { name: 'build-it · running' });
  await user.click(within(panel).getByRole('button', { name: 'Fold' }));
  await waitFor(() => expect(dockArgs(stub, 1)).toEqual([{ name: 'run.dock', args: hideArgs('500') }]));
  expect(stageHeight()).toBeNull();
  // The older run ends while the panel is folded: no tab of a finished run, and the folded panel stays folded.
  current.runs = [run({ id: '500', item: 'run-it', state: 'running' }), ended({ id: '499', item: 'build-it' })];
  await act(async () => {
    stub.push('run.changed');
  });
  await waitFor(() => expect(within(panel).queryByRole('button', { name: /^build-it / })).not.toBeInTheDocument());
  expect(within(panel).getByRole('button', { name: 'Show' })).toHaveAttribute('aria-expanded', 'false');
  // Unfold: the running run's stage, never the finished one, and the bar with its one running tab.
  await user.click(within(panel).getByRole('button', { name: 'Show' }));
  await waitFor(() => expect(dockArgs(stub, 1)).toEqual([{ name: 'run.dock', args: stageArgs('500') }]));
  expect(stageHeight()).toBe('271');
  expect(screen.getByRole('region', { name: 'Run panel' })).toBeInTheDocument();
  expect(within(panel).getAllByRole('button', { name: / · / }).map((b) => b.textContent)).toEqual(['run-it · running']);
  await user.click(within(panel).getByRole('button', { name: 'run-it · running' }));
  expect(stageHeight()).toBe('271');
  await waitFor(() => expect(dockArgs(stub, 1)).toEqual([{ name: 'run.dock', args: stageArgs('500') }]));
});

test('one run Folded at once, ended while folded: no finished terminal, no stale tab, no dead bar, and the app stays usable', async () => {
  const user = userEvent.setup();
  const { stub, current } = draw([run({ id: '500', item: 'run-it', state: 'running' })]);
  const panel = await screen.findByRole('region', { name: 'Run panel' });
  await within(panel).findByRole('button', { name: 'run-it · running' });
  await user.click(within(panel).getByRole('button', { name: 'Fold' }));
  await waitFor(() => expect(dockArgs(stub, 1)).toEqual([{ name: 'run.dock', args: hideArgs('500') }]));
  current.runs = [ended({ id: '500', item: 'run-it' })];
  await act(async () => {
    stub.push('run.changed');
  });
  // The end asks the last shown view to hide; no finished tab survives and the bar is the empty one.
  await waitFor(() => expect(dockArgs(stub, 1)).toEqual([{ name: 'run.dock', args: hideArgs('500') }]));
  expect(stageHeight()).toBeNull();
  expect(within(panel).queryAllByRole('button', { name: / · / })).toHaveLength(0);
  expect(within(panel).getByText('No run')).toBeInTheDocument();
  expect(within(panel).queryByRole('button', { name: /^(Fold|Show)$/ })).not.toBeInTheDocument();
  // The app is usable: a button above still acts.
  await user.click((await screen.findAllByRole('button', { name: 'Terminal' }))[0] as HTMLElement);
  expect(stub.asks.some((a) => a.name === 'terminal.open')).toBe(true);
});

test('all runs end: the view is asked to hide, the tabs go, the bar returns to No run, and no stage is laid out', async () => {
  const { stub, current } = draw([
    run({ id: '501', item: 'test-it', state: 'running' }),
    run({ id: '500', item: 'run-it', state: 'running' }),
  ]);
  const panel = await screen.findByRole('region', { name: 'Run panel' });
  await within(panel).findByRole('button', { name: 'test-it · running' });
  current.runs = [ended({ id: '501', item: 'test-it' }), ended({ id: '500', item: 'run-it' })];
  await act(async () => {
    stub.push('run.changed');
  });
  await waitFor(() => expect(dockArgs(stub, 1)).toEqual([{ name: 'run.dock', args: hideArgs('501') }]));
  expect(stageHeight()).toBeNull();
  expect(within(panel).queryAllByRole('button', { name: / · / })).toHaveLength(0);
  expect(within(panel).getByText('No run')).toBeInTheDocument();
  expect(screen.getByRole('region', { name: 'Run panel' })).toBeInTheDocument();
});

test('a finished run never draws a tab even when run.get still marks its view open', async () => {
  draw([ended({ id: '500', item: 'run-it', view: true })]);
  const panel = await screen.findByRole('region', { name: 'Run panel' });
  expect(within(panel).getByText('No run')).toBeInTheDocument();
  expect(within(panel).queryByRole('button', { name: /^run-it / })).not.toBeInTheDocument();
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
  current.runs = [{ ...mine, state: 'done', code: 0, endedAt: new Date().toISOString(), view: false }];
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

test('an ended run closes its view with no click: the page asks height 0 and draws no stage, and its tab goes with its view', async () => {
  const { current, stub } = draw([run({ id: '500', item: 'run-it', state: 'running' })]);
  const panel = await screen.findByRole('region', { name: 'Run panel' });
  await within(panel).findByRole('button', { name: 'run-it · running' });
  await waitFor(() => expect(stageHeight()).toBe('271'));
  // The end arrives on run.changed (the main part destroyed the view itself); the ended run comes back with no
  // open view. No tab is clicked.
  current.runs = [ended({ id: '500', item: 'run-it' })];
  await act(async () => {
    stub.push('run.changed');
  });
  await waitFor(() => expect(dockArgs(stub, 1)).toEqual([{ name: 'run.dock', args: hideArgs('500') }]));
  expect(stageHeight()).toBeNull();
  expect(within(panel).queryByRole('button', { name: 'run-it · done' })).not.toBeInTheDocument();
  expect(within(panel).getByText('No run')).toBeInTheDocument();
});

test('with no open run the bar says No run and hides Fold', async () => {
  draw([]);
  const panel = await screen.findByRole('region', { name: 'Run panel' });
  expect(within(panel).getByText('No run')).toBeInTheDocument();
  expect(within(panel).queryByRole('button', { name: /Fold|Show/ })).not.toBeInTheDocument();
});
