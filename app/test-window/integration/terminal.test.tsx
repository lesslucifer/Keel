// E-APPBUILD.W7: the Board's bottom pane on a stub bridge - one run with an open view and terminal.get's shell
// and Attach draw three tabs; a press focuses that view and docks its rectangle in whole numbers; Fold docks height
// 0; New terminal names the project only; terminal.changed re-reads and shows the new tab; the last tab gone folds
// the pane unless pinned; and every request the Board sent is one of the contract's, with no line, folder or key.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { KeelBridge } from '../../src/preload/bridge.ts';
import type { Run, Terminal, Terminals, View } from '../../src/shared/contract.ts';
import { REQUESTS } from '../../src/shared/contract.ts';
import { BridgeProvider } from '../../src/window/bridge.ts';
import { useAppState } from '../../src/window/hooks.ts';
import { Board } from '../../src/window/screens/Board.tsx';
import { makeStub, ok, sampleState } from '../support/stub-bridge.ts';
import { VIEWS } from '../../src/window/fake/fixtures.ts';

const now = () => Promise.resolve();

const RUN: Run = { id: '501', project: 'p0a1b2c3d', item: 'E-SANDTRIM.W2', kind: 'sign', branch: null, line: '', folder: '/Users/owner/code/keel', startedAt: '2026-12-07T09:09:00+07:00', endedAt: null, state: 'running', code: null, output: '', cut: false, note: '', needsInput: false, view: true };
const SHELL: Terminal = { tab: 601, kind: 'shell', label: 'Shell keel', ended: false, opened: '2026-12-07T09:10:00+07:00' };
const ATTACH: Terminal = { tab: 602, kind: 'attach', label: 'Attach Keel-SAND-trim', ended: false, opened: '2026-12-07T09:11:00+07:00' };

const RECT = { x: 0, y: 497, width: 1024, height: 271, top: 497, left: 0, right: 1024, bottom: 768, toJSON: () => ({}) } as DOMRect;

function Screen() {
  return <Board app={useAppState()} />;
}

function mount(bridge: KeelBridge) {
  return render(
    <BridgeProvider bridge={bridge}>
      <Screen />
    </BridgeProvider>,
  );
}

const answerTerminals = (terminals: Terminal[], runs: Run[] = [RUN]) => {
  const stub = makeStub({
    'state.get': () => ok(sampleState()),
    'waiting.get': () => ok(VIEWS.live as View),
    'router.status': () => ok({ state: 'not-running', outside: [] }),
    'run.get': () => ok({ runs }),
    'terminal.get': () => ok({ terminals } as Terminals),
    'terminal.dock': () => ok({ done: true }),
    'terminal.focus': () => ok({ done: true }),
    'terminal.close': () => ok({ done: true }),
    'terminal.project': () => ok({ done: true }),
  });
  return stub;
};

beforeEach(() => {
  window.innerWidth = 1600;
  window.innerHeight = 900;
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(RECT);
});
afterEach(() => {
  vi.restoreAllMocks();
});

const pane = () => screen.getByLabelText('Bottom pane');
const asks = (stub: ReturnType<typeof makeStub>, name: string) => stub.asks.filter((a) => a.name === name);

test('one run with an open view and terminal.get\'s shell and Attach draw three tabs, oldest first', async () => {
  const stub = answerTerminals([SHELL, ATTACH]);
  mount(stub.bridge);
  const bottom = await waitFor(() => within(pane()).getByRole('group', { name: 'Terminal tabs' }));
  await waitFor(() => expect(within(bottom).getByRole('button', { name: 'Sign off E-SANDTRIM.W2' })).toBeInTheDocument());
  expect(within(bottom).getByRole('button', { name: 'Shell keel' })).toBeInTheDocument();
  expect(within(bottom).getByRole('button', { name: 'Attach Keel-SAND-trim' })).toBeInTheDocument();
  expect(within(bottom).getByText('Running')).toBeInTheDocument();
});

test('a press focuses that view and docks its tab\'s rectangle in whole numbers', async () => {
  const stub = answerTerminals([SHELL, ATTACH]);
  mount(stub.bridge);
  const bottom = await waitFor(() => within(pane()).getByRole('group', { name: 'Terminal tabs' }));
  await waitFor(() => expect(within(bottom).getByRole('button', { name: 'Shell keel' })).toBeInTheDocument());
  fireEvent.click(within(bottom).getByRole('button', { name: 'Shell keel' }));
  await waitFor(() => expect(asks(stub, 'terminal.focus')).toEqual([{ name: 'terminal.focus', args: { tab: '601' } }]));
  await waitFor(() => {
    const docks = asks(stub, 'terminal.dock');
    expect(docks.at(-1)?.args).toEqual({ tab: '601', x: '0', y: '497', width: '1024', height: '271' });
  });
});

test('Fold docks height 0; Show docks the room again', async () => {
  const stub = answerTerminals([SHELL]);
  mount(stub.bridge);
  const bottom = await waitFor(() => within(pane()).getByRole('group', { name: 'Terminal tabs' }));
  await waitFor(() => expect(asks(stub, 'terminal.dock').at(-1)?.args.height, '').not.toBe('0'));
  fireEvent.click(within(bottom).getByRole('button', { name: 'Fold' }));
  await waitFor(() => expect(asks(stub, 'terminal.dock').at(-1)?.args).toEqual({ tab: '601', x: '0', y: '0', width: '0', height: '0' }));
  fireEvent.click(within(bottom).getByRole('button', { name: 'Show' }));
  await waitFor(() => expect(asks(stub, 'terminal.dock').at(-1)?.args.height).toBe('271'));
});

test('Cmd-J on a folded pane unfolds it and focuses the shown terminal, never typing into a hidden shell (fix round 1, Board.tsx:121)', async () => {
  const stub = answerTerminals([SHELL]);
  mount(stub.bridge);
  const bottom = await waitFor(() => within(pane()).getByRole('group', { name: 'Terminal tabs' }));
  await waitFor(() => expect(within(bottom).getByRole('button', { name: 'Shell keel' })).toBeInTheDocument());
  fireEvent.click(await waitFor(() => within(bottom).getByRole('button', { name: 'Fold' })));
  await waitFor(() => expect(asks(stub, 'terminal.dock').at(-1)?.args).toEqual({ tab: '601', x: '0', y: '0', width: '0', height: '0' }));
  const focused = asks(stub, 'terminal.focus').length;
  fireEvent.keyDown(window, { key: 'j', metaKey: true });
  await waitFor(() => expect(asks(stub, 'terminal.focus').length).toBe(focused + 1));
  expect(asks(stub, 'terminal.focus').at(-1)?.args).toEqual({ tab: '601' });
  await waitFor(() => expect(asks(stub, 'terminal.dock').at(-1)?.args.height).toBe('271'));
  expect(within(bottom).getByRole('button', { name: 'Fold' })).toBeInTheDocument();
});

test('New terminal names the project only; a new tab from terminal.changed is read and shown', async () => {
  let terminals: Terminal[] = [];
  const stub = makeStub({
    'state.get': () => ok(sampleState()),
    'waiting.get': () => ok(VIEWS.live as View),
    'router.status': () => ok({ state: 'not-running', outside: [] }),
    'run.get': () => ok({ runs: [] }),
    'terminal.get': () => ok({ terminals } as Terminals),
    'terminal.dock': () => ok({ done: true }),
    'terminal.focus': () => ok({ done: true }),
    'terminal.project': () => ok({ done: true }),
  });
  mount(stub.bridge);
  const bottom = await waitFor(() => within(pane()).getByRole('group', { name: 'Terminal tabs' }));
  expect(within(bottom).getByText('No terminal open.')).toBeInTheDocument();
  fireEvent.click(within(bottom).getByRole('button', { name: 'New terminal' }));
  await waitFor(() => expect(asks(stub, 'terminal.project')).toEqual([{ name: 'terminal.project', args: { project: 'p0a1b2c3d' } }]));
  terminals = [SHELL];
  await act(async () => {
    stub.push('terminal.changed');
    await now();
  });
  await waitFor(() => expect(within(bottom).getByRole('button', { name: 'Shell keel' })).toBeInTheDocument());
  await waitFor(() => expect(asks(stub, 'terminal.dock').at(-1)?.args.tab).toBe('601'));
});

test('the last tab gone folds the pane unless Pin is held', async () => {
  let terminals: Terminal[] = [];
  const stub = makeStub({
    'state.get': () => ok(sampleState()),
    'waiting.get': () => ok(VIEWS.live as View),
    'router.status': () => ok({ state: 'not-running', outside: [] }),
    'run.get': () => ok({ runs: [] }),
    'terminal.get': () => ok({ terminals } as Terminals),
    'terminal.dock': () => ok({ done: true }),
    'terminal.focus': () => ok({ done: true }),
  });
  mount(stub.bridge);
  const bottom = await waitFor(() => within(pane()).getByRole('group', { name: 'Terminal tabs' }));
  terminals = [SHELL];
  await act(async () => {
    stub.push('terminal.changed');
    await now();
  });
  await waitFor(() => expect(within(bottom).getByRole('button', { name: 'Shell keel' })).toBeInTheDocument());
  expect(within(bottom).getByRole('button', { name: 'Fold' })).toBeInTheDocument();
  // Not pinned: the last tab gone folds the pane.
  terminals = [];
  await act(async () => {
    stub.push('terminal.changed');
    await now();
  });
  await waitFor(() => expect(within(bottom).getByRole('button', { name: 'Show' })).toBeInTheDocument());
  // Pinned: a new tab, then all gone, keeps the pane open.
  fireEvent.click(within(bottom).getByRole('button', { name: 'Pin' }));
  terminals = [SHELL];
  await act(async () => {
    stub.push('terminal.changed');
    await now();
  });
  await waitFor(() => expect(within(bottom).getByRole('button', { name: 'Shell keel' })).toBeInTheDocument());
  terminals = [];
  await act(async () => {
    stub.push('terminal.changed');
    await now();
  });
  await waitFor(() => expect(within(bottom).queryByRole('button', { name: 'Show' })).not.toBeInTheDocument());
  expect(within(bottom).getByRole('button', { name: 'Fold' })).toBeInTheDocument();
});

test('every request the Board sends is one of the contract\'s, with its slots only: no line, folder, path, command, keys or text', async () => {
  const stub = answerTerminals([SHELL, ATTACH]);
  mount(stub.bridge);
  const bottom = await waitFor(() => within(pane()).getByRole('group', { name: 'Terminal tabs' }));
  await waitFor(() => expect(within(bottom).getByRole('button', { name: 'Shell keel' })).toBeInTheDocument());
  fireEvent.click(within(bottom).getByRole('button', { name: 'Shell keel' }));
  fireEvent.click(within(bottom).getByRole('button', { name: 'Fold' }));
  fireEvent.click(within(bottom).getByRole('button', { name: 'Pin' }));
  await waitFor(() => expect(asks(stub, 'terminal.focus').length).toBeGreaterThan(0));
  for (const ask of stub.asks) {
    const table = REQUESTS[ask.name as keyof typeof REQUESTS];
    expect(table, ask.name).toBeDefined();
    for (const key of Object.keys(ask.args)) expect(Object.keys(table ?? {}), `${ask.name}.${key}`).toContain(key);
    for (const forbidden of ['line', 'folder', 'path', 'command', 'keys', 'text']) expect(Object.keys(ask.args), `${ask.name}.${forbidden}`).not.toContain(forbidden);
  }
  expect(stub.names()).toContain('terminal.get');
  expect(stub.names()).not.toContain('run.dock');
});

test('E-APPBUILD.W6: an open popup covers the pane: its dock has no rectangle, and Escape or Close gives the room back', async () => {
  const view: View = { ...VIEWS.graph, focus: { wu: null, seq: 0 } };
  const stub = makeStub({
    'state.get': () => ok(sampleState()),
    'waiting.get': () => ok(view),
    'router.status': () => ok({ state: 'not-running', outside: [] }),
    'run.get': () => ok({ runs: [RUN] }),
    'terminal.get': () => ok({ terminals: [SHELL] } as Terminals),
    'terminal.dock': () => ok({ done: true }),
    'terminal.focus': () => ok({ done: true }),
  });
  mount(stub.bridge);
  const bottom = await waitFor(() => within(pane()).getByRole('group', { name: 'Terminal tabs' }));
  await waitFor(() => expect(within(bottom).getByRole('button', { name: 'Shell keel' })).toBeInTheDocument());
  await waitFor(() => expect(asks(stub, 'terminal.dock').at(-1)?.args.height).toBe('271'));
  const tile = await waitFor(() => {
    const found = document.querySelector('[data-tile="e-graph-w2"]');
    expect(found).not.toBeNull();
    return found as HTMLElement;
  });
  fireEvent.click(within(tile).getByRole('button', { name: /^Work unit e-graph-w2/ }));
  await waitFor(() => expect(asks(stub, 'terminal.dock').at(-1)?.args).toEqual({ tab: '601', x: '0', y: '0', width: '0', height: '0' }));
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  await waitFor(() => expect(asks(stub, 'terminal.dock').at(-1)?.args.height).toBe('271'));
  fireEvent.click(within(tile).getByRole('button', { name: /^Work unit e-graph-w2/ }));
  await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument());
  await waitFor(() => expect(asks(stub, 'terminal.dock').at(-1)?.args.height).toBe('0'));
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  await waitFor(() => expect(asks(stub, 'terminal.dock').at(-1)?.args.height).toBe('271'));
});

test('Cmd-J does nothing while a popup covers the pane: no focus into a hidden shell, and the dock keeps no rectangle', async () => {
  const view: View = { ...VIEWS.graph, focus: { wu: null, seq: 0 } };
  const stub = makeStub({
    'state.get': () => ok(sampleState()),
    'waiting.get': () => ok(view),
    'router.status': () => ok({ state: 'not-running', outside: [] }),
    'run.get': () => ok({ runs: [RUN] }),
    'terminal.get': () => ok({ terminals: [SHELL] } as Terminals),
    'terminal.dock': () => ok({ done: true }),
    'terminal.focus': () => ok({ done: true }),
  });
  mount(stub.bridge);
  const bottom = await waitFor(() => within(pane()).getByRole('group', { name: 'Terminal tabs' }));
  await waitFor(() => expect(within(bottom).getByRole('button', { name: 'Shell keel' })).toBeInTheDocument());
  const tile = await waitFor(() => {
    const found = document.querySelector('[data-tile="e-graph-w2"]');
    expect(found).not.toBeNull();
    return found as HTMLElement;
  });
  fireEvent.click(within(tile).getByRole('button', { name: /^Work unit e-graph-w2/ }));
  await waitFor(() => expect(asks(stub, 'terminal.dock').at(-1)?.args).toEqual({ tab: '601', x: '0', y: '0', width: '0', height: '0' }));
  const focused = asks(stub, 'terminal.focus').length;
  fireEvent.keyDown(window, { key: 'j', metaKey: true });
  await act(async () => {
    await now();
  });
  expect(asks(stub, 'terminal.focus').length).toBe(focused);
  expect(asks(stub, 'terminal.dock').at(-1)?.args).toEqual({ tab: '601', x: '0', y: '0', width: '0', height: '0' });
});
