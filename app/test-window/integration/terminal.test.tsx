// E-APPSIGN.W4 in the window, against the stub bridge: Terminal on an item names the item (never a folder);
// Terminal in the main folder names the project; a run that needed input offers its line in Keel's terminal
// by the project alone; an http(s) address in a run's words is a link whose click sends link.open with the
// address, any other scheme stays text.
import { cleanup, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, expect, test } from 'vitest';
import type { Item, Run, View } from '../../src/shared/contract.ts';
import { App } from '../../src/window/App.tsx';
import { BridgeProvider } from '../../src/window/bridge.ts';
import { VIEWS } from '../../src/window/fake/fixtures.ts';
import { makeStub, ok } from '../support/stub-bridge.ts';

afterEach(cleanup);

function draw(runs: Run[] = []) {
  const view: View = structuredClone(VIEWS['every-kind']);
  const stub = makeStub({
    'waiting.get': () => ok(structuredClone(view)),
    'run.get': () => ok({ runs }),
    'terminal.open': () => ok({ done: true }),
    'terminal.project': () => ok({ done: true }),
    'terminal.handoff': () => ok({ done: true }),
    'link.open': () => ok({ done: true }),
  });
  render(
    <BridgeProvider bridge={stub.bridge}>
      <App />
    </BridgeProvider>,
  );
  return { stub, view };
}

const run = (over: Partial<Run>): Run => ({ project: 'p0a1b2c3d', item: '', branch: null, kind: 'sign', line: 'keel mr confirm wu x', folder: '/Users/owner/code/keel-epic', startedAt: new Date(Date.now() - 5000).toISOString(), endedAt: new Date().toISOString(), state: 'failed', code: 1, output: '', cut: false, note: '', needsInput: false, ...over });

test('Terminal names the item; Terminal in the main folder names the project; neither sends a folder or a line', async () => {
  const user = userEvent.setup();
  const { stub, view } = draw();
  const withBranch = view.items.filter((i) => i.branch !== null);
  const buttons = await screen.findAllByRole('button', { name: 'Terminal' });
  expect(buttons.length).toBe(withBranch.length);
  await user.click(buttons[0] as HTMLElement);
  expect(stub.asks.at(-1)).toEqual({ name: 'terminal.open', args: { item: (withBranch[0] as Item).id } });
  expect(await screen.findByText("Opened Keel's terminal in the item's folder.")).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Terminal in the main folder' }));
  expect(stub.asks.at(-1)).toEqual({ name: 'terminal.project', args: { project: view.project?.id } });
});

test('a run that needed input offers its line in Keel\'s terminal by the project alone; its http(s) addresses are links, other schemes text', async () => {
  const user = userEvent.setup();
  const { stub } = draw([run({ needsInput: true, output: 'see https://example.com/help. and javascript:alert(1)\n' })]);
  const panel = await screen.findByRole('region', { name: 'The run' });
  await user.click(within(panel).getByRole('button', { name: "Run it in Keel's terminal…" }));
  expect(stub.asks.at(-1)).toEqual({ name: 'terminal.handoff', args: { project: 'p0a1b2c3d' } });
  expect(await screen.findByText("Opened Keel's terminal with the line typed: check it, then press Return there to run it.")).toBeInTheDocument();
  await user.click(within(panel).getByRole('button', { name: 'https://example.com/help' }));
  expect(stub.asks.at(-1)).toEqual({ name: 'link.open', args: { link: 'https://example.com/help' } });
  expect(within(panel).queryByRole('button', { name: /javascript/ })).toBeNull();
});
