// E-RUNFIX.W5 in the window: the run panel is the window's bottom band, with one tab per open run, Fold or
// Show, Stop… for the selected run, and a drag handle; the page sends the main part only run.dock {run, x, y,
// width, height}, the rectangle of whole numbers the main part clamps. The item keeps one line of its run's
// state, no words and no Stop… (they are in the bar); the run's own view is a native WebContentsView the test
// cannot query. The command buttons above stay usable while the panel is open.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, expect, test } from 'vitest';
import type { Item, Run, View } from '../../src/shared/contract.ts';
import { App } from '../../src/window/App.tsx';
import { BridgeProvider } from '../../src/window/bridge.ts';
import { VIEWS, fakeUnit } from '../../src/window/fake/fixtures.ts';
import { makeStub, ok } from '../support/stub-bridge.ts';

afterEach(cleanup);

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
  const older = within(panel).getByRole('button', { name: 'build-it · done' });
  await user.click(older);
  await waitFor(() => expect(older).toHaveAttribute('aria-pressed', 'true'));
  await waitFor(() => expect(dockArgs(stub, 1)).toEqual([{ name: 'run.dock', args: { run: '499', x: '0', y: '497', width: '1024', height: '271' } }]));
});

test('Fold sends height 0 for the selected run, reads Show, and the stage says Show to see the run.; Show asks the rectangle again', async () => {
  const user = userEvent.setup();
  const { stub } = draw([
    run({ id: '500', item: 'run-it', state: 'running' }),
    run({ id: '499', item: 'build-it', state: 'done', endedAt: new Date().toISOString(), code: 0 }),
  ]);
  const panel = await screen.findByRole('region', { name: 'Run panel' });
  await within(panel).findByRole('button', { name: 'build-it · done' });
  await user.click(within(panel).getByRole('button', { name: 'build-it · done' }));
  await waitFor(() => expect(dockArgs(stub, 1)).toEqual([{ name: 'run.dock', args: { run: '499', x: '0', y: '497', width: '1024', height: '271' } }]));
  await user.click(within(panel).getByRole('button', { name: 'Fold' }));
  await waitFor(() => expect(dockArgs(stub, 1)).toEqual([{ name: 'run.dock', args: { run: '499', x: '0', y: '0', width: '0', height: '0' } }]));
  expect(within(panel).getByRole('button', { name: 'Show' })).toHaveAttribute('aria-expanded', 'false');
  expect(screen.getByText('Show to see the run.')).toBeInTheDocument();
  await user.click(within(panel).getByRole('button', { name: 'Show' }));
  await waitFor(() => expect(dockArgs(stub, 1)).toEqual([{ name: 'run.dock', args: { run: '499', x: '0', y: '497', width: '1024', height: '271' } }]));
  expect(screen.queryByText('Show to see the run.')).not.toBeInTheDocument();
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
  await waitFor(() => expect(dockArgs(stub, 1)).toEqual([{ name: 'run.dock', args: { run: '499', x: '0', y: '497', width: '1024', height: '271' } }]));
});

test('with no open run the bar says No run and hides Fold', async () => {
  draw([]);
  const panel = await screen.findByRole('region', { name: 'Run panel' });
  expect(within(panel).getByText('No run')).toBeInTheDocument();
  expect(within(panel).queryByRole('button', { name: /Fold|Show/ })).not.toBeInTheDocument();
});
