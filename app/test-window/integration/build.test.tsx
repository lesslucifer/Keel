// E-RUNFIX.W6: a window built ahead of the main part (its build differs from state.get's) says so on one
// line and turns every control off, so a request the old main part cannot take (bad-args) is never sent;
// the same build leaves the line away and the controls on.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import type { Run, View } from '../../src/shared/contract.ts';
import { App } from '../../src/window/App.tsx';
import { BridgeProvider } from '../../src/window/bridge.ts';
import { VIEWS } from '../../src/window/fake/fixtures.ts';
import { makeStub, ok } from '../support/stub-bridge.ts';

afterEach(cleanup);

// The requests a blocked window may still send: reads only, never a write.
const READS = new Set([
  'state.get',
  'waiting.get',
  'run.get',
  'router.status',
  'router.messages',
  'router.inbox',
  'unit.get',
  'history.list',
  'history.item',
]);

/** The real App over the stub, its waiting view drawn from the every-kind fixture (the Waits screen, its Terminal button). */
function draw(windowBuild: string) {
  const view: View = structuredClone(VIEWS['every-kind']);
  const stub = makeStub({ 'waiting.get': () => ok(structuredClone(view)) });
  render(
    <BridgeProvider bridge={stub.bridge}>
      <App windowBuild={windowBuild} />
    </BridgeProvider>,
  );
  return stub;
}

test('a window build that differs from the main part shows one line and turns every control off, sending no write', async () => {
  const stub = draw('window @ 11111111');
  const line = await screen.findByRole('alert');
  expect(line).toHaveTextContent("This window is newer than Keel's main part: restart Keel");
  expect(await screen.findByRole('button', { name: 'Terminal in the main folder' })).toBeDisabled();
  expect(stub.names().filter((name) => !READS.has(name))).toEqual([]);
});

/** A running run with its view open: the run panel would send run.dock for it if the window were not blocked. */
const openRun: Run = {
  project: 'p0a1b2c3d',
  item: 'run-it',
  branch: null,
  kind: 'merge',
  line: '/usr/bin/git merge --no-ff --no-edit wu/E-X/w1',
  folder: '/Users/owner/code/keel',
  startedAt: new Date(Date.now() - 5000).toISOString(),
  endedAt: null,
  state: 'running',
  code: null,
  output: '',
  cut: false,
  note: '',
  needsInput: false,
  view: true,
};

test('a blocked window with an open run sends no run.dock and leaves the run panel inert', async () => {
  const view: View = structuredClone(VIEWS['every-kind']);
  // run.get is present and answers a live run, so the no-write assertion is about the dock, not a missing read.
  const stub = makeStub({ 'waiting.get': () => ok(structuredClone(view)), 'run.get': () => ok({ runs: [structuredClone(openRun)] }) });
  render(
    <BridgeProvider bridge={stub.bridge}>
      <App windowBuild={'window @ 11111111'} />
    </BridgeProvider>,
  );
  expect(await screen.findByRole('alert')).toHaveTextContent("This window is newer than Keel's main part: restart Keel");
  const tab = await screen.findByRole('button', { name: /run-it/ });
  expect(tab).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Fold' })).toBeDisabled();
  // Let the mount effects settle, then nothing but reads was asked: in particular no run.dock.
  await waitFor(() => expect(stub.names()).toContain('run.get'));
  expect(stub.names()).not.toContain('run.dock');
  expect(stub.names().filter((name) => !READS.has(name))).toEqual([]);
});

test('the same build on both sides shows no line and leaves the controls on', async () => {
  draw('main @ 0123abcd');
  expect(await screen.findByRole('button', { name: 'Terminal in the main folder' })).toBeEnabled();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

/** The Items screen over the stub (its live store present), so the Tell the router box mounts. */
function drawItems(windowBuild: string) {
  const view: View = structuredClone(VIEWS.items);
  const stub = makeStub({ 'waiting.get': () => ok(structuredClone(view)) });
  render(
    <BridgeProvider bridge={stub.bridge}>
      <App windowBuild={windowBuild} />
    </BridgeProvider>,
  );
  return stub;
}

test('a mismatch also turns the Tell the router box and Send off, so no live.message write is sent', async () => {
  const stub = drawItems('window @ 11111111');
  expect(await screen.findByRole('heading', { level: 1, name: 'Items' })).toBeInTheDocument();
  const box = await screen.findByLabelText('Tell the router');
  expect(box).toBeDisabled();
  // Even a text put in by other means never enables Send on a mismatch.
  fireEvent.change(box, { target: { value: 'hello' } });
  const form = screen.getByRole('form', { name: 'Your messages to the router' });
  expect(within(form).getByRole('button', { name: 'Send' })).toBeDisabled();
  expect(stub.names()).not.toContain('live.message');
});

test('with the same build the Tell the router box is on, and no line shows', async () => {
  drawItems('main @ 0123abcd');
  expect(await screen.findByLabelText('Tell the router')).toBeEnabled();
  expect(screen.queryByText("This window is newer than Keel's main part: restart Keel")).not.toBeInTheDocument();
});
