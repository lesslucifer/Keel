// E-APPSIGN.W3 in the window, against the stub bridge: each command button sends exactly its request and the
// item's id (never a line, a path or a commit); one action at a time, each outcome a sentence; a run's words
// show under its item as text, live, with the time it has run; Stop… sends run.stop; the boxes he types into
// start empty and send what he typed; while a run goes every command button is off.
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, expect, test } from 'vitest';
import type { Item, Run, View } from '../../src/shared/contract.ts';
import { App } from '../../src/window/App.tsx';
import { BridgeProvider } from '../../src/window/bridge.ts';
import { VIEWS, fakeUnit } from '../../src/window/fake/fixtures.ts';
import { deferred, makeStub, ok } from '../support/stub-bridge.ts';

afterEach(cleanup);

function draw(runs: Run[] = [], toSign = false) {
  const view: View = structuredClone(VIEWS['every-kind']);
  const result = view.items.find((i) => i.kind === 'result') as Item;
  if (toSign) result.title = 'Result to sign';
  const current = { runs };
  const stub = makeStub({
    'waiting.get': () => ok(structuredClone(view)),
    'run.get': () => ok(structuredClone(current)),
    'unit.get': () => ok({ found: true, unit: fakeUnit(result) }),
    'run.merge': () => ok({ done: true }),
    'run.push': () => ok({ done: true }),
    'run.sign': () => ok({ done: false, why: 'cancelled: nothing ran' }),
    'run.stop': () => ok({ done: true }),
    'run.waive': () => ok({ done: true }),
    'run.waive-confirm': () => ok({ done: true }),
    'run.accept': () => ok({ done: true }),
    'run.commit': () => ok({ done: true }),
  });
  render(
    <BridgeProvider bridge={stub.bridge}>
      <App />
    </BridgeProvider>,
  );
  return { stub, view, result, current };
}

const run = (over: Partial<Run>): Run => ({ project: 'p0a1b2c3d', item: '', branch: null, kind: 'merge', line: "/usr/bin/git merge --no-ff --no-edit 'wu/E-X/w1'", folder: '/Users/owner/code/keel-epic', startedAt: new Date(Date.now() - 5000).toISOString(), endedAt: null, state: 'running', code: null, output: '', cut: false, note: '', needsInput: false, ...over });

test('each command button sends exactly its request with the item\'s id, and its outcome is a sentence', async () => {
  const user = userEvent.setup();
  const { stub, view } = draw();
  await screen.findAllByRole('button', { name: 'Merge…' });
  const task = view.items.find((i) => i.kind === 'task') as Item;
  const push = view.items.find((i) => i.kind === 'push') as Item;
  await user.click(screen.getByRole('button', { name: 'Merge task…' }));
  expect(stub.asks.at(-1)).toEqual({ name: 'run.merge', args: { item: task.id } });
  expect(await screen.findByText('Started: its words show under the item as they come.')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Push…' }));
  expect(stub.asks.at(-1)).toEqual({ name: 'run.push', args: { item: push.id } });
  stub.answer('run.merge', () => ok({ done: false, why: 'cancelled: nothing ran' }));
  await user.click(screen.getByRole('button', { name: 'Merge…' }));
  expect(await screen.findByText('Not done: cancelled: nothing ran.')).toBeInTheDocument();
  for (const a of stub.asks.filter((x) => x.name.startsWith('run.') && x.name !== 'run.get')) expect(Object.keys(a.args)).toEqual(['item']);
});

test('one action at a time: while a run request is out, every command button is off', async () => {
  const user = userEvent.setup();
  const { stub } = draw();
  const slow = deferred<{ ok: true; value: { done: true } }>();
  stub.answer('run.push', () => slow.promise);
  await user.click(await screen.findByRole('button', { name: 'Push…' }));
  for (const name of ['Merge…', 'Merge task…', 'Push…']) expect(screen.getByRole('button', { name })).toBeDisabled();
  await act(async () => slow.resolve({ ok: true, value: { done: true } }));
  expect(screen.getByRole('button', { name: 'Push…' })).toBeEnabled();
});

test('a run shows under its item: the folder, the full line, its words as text with every hidden character marked, the time it has run, Stop…; every command button is off', async () => {
  const user = userEvent.setup();
  const view: View = structuredClone(VIEWS['every-kind']);
  const task = view.items.find((i) => i.kind === 'task') as Item;
  const { stub } = draw([run({ item: task.id, branch: task.branch, output: 'Merging <b>x</b>\n‮evil\n' })]);
  const panel = await screen.findByRole('region', { name: 'The run' });
  expect(within(panel).getByText("/usr/bin/git merge --no-ff --no-edit 'wu/E-X/w1'")).toBeInTheDocument();
  expect(within(panel).getByText('In /Users/owner/code/keel-epic')).toBeInTheDocument();
  const words = within(panel).getByLabelText('Its words');
  expect(words.textContent).toBe('Merging <b>x</b>\n\\u{202e}evil\n');
  expect(document.querySelector('b')).toBeNull();
  expect(within(panel).getByRole('status').textContent).toMatch(/^Running for \d+ s\.$/);
  for (const name of ['Merge…', 'Merge task…', 'Push…']) expect(screen.getByRole('button', { name })).toBeDisabled();
  await user.click(within(panel).getByRole('button', { name: 'Stop…' }));
  expect(stub.asks.at(-1)).toEqual({ name: 'run.stop', args: { project: 'p0a1b2c3d' } });
});

test('a run.changed push asks run.get again and draws the end, with what it left', async () => {
  const view: View = structuredClone(VIEWS['every-kind']);
  const task = view.items.find((i) => i.kind === 'task') as Item;
  const { stub, current } = draw([run({ item: task.id, branch: task.branch })]);
  await screen.findByRole('region', { name: 'The run' });
  current.runs = [run({ item: task.id, branch: task.branch, state: 'stopped', endedAt: new Date().toISOString(), note: 'You stopped it. git is mid-merge in /Users/owner/code/keel-epic: finish the merge there, or undo it with git merge --abort.' })];
  await act(async () => {
    stub.push('run.changed');
  });
  expect(await screen.findByText(/git is mid-merge/)).toBeInTheDocument();
  expect(screen.getByText(/^Stopped after \d+ s\.$/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Stop…' })).not.toBeInTheDocument();
});

test('screen 3: the boxes start empty; the waiver steps and Commit… send exactly what he typed, and stay off until he types', async () => {
  const user = userEvent.setup();
  const { stub, result } = draw([], true);
  await user.click((await screen.findAllByRole('button', { name: 'Read the work unit' }))[0] as HTMLElement);
  const reason = await screen.findByLabelText('Why the review is waived');
  const code = screen.getByLabelText('The code keel showed');
  const message = screen.getByLabelText('Your commit message');
  for (const box of [reason, code, message]) expect((box as HTMLInputElement).value).toBe('');
  for (const name of ['Show the waiver…', 'Confirm the waiver…', 'Accept the waiver…', 'Commit…']) expect(screen.getByRole('button', { name })).toBeDisabled();
  await user.type(reason, 'owner ruling: docs only');
  await user.click(screen.getByRole('button', { name: 'Show the waiver…' }));
  expect(stub.asks.at(-1)).toEqual({ name: 'run.waive', args: { item: result.id, reason: 'owner ruling: docs only' } });
  await user.type(code, '0123456789ab');
  await user.click(screen.getByRole('button', { name: 'Confirm the waiver…' }));
  expect(stub.asks.at(-1)).toEqual({ name: 'run.waive-confirm', args: { item: result.id, reason: 'owner ruling: docs only', code: '0123456789ab' } });
  await user.click(screen.getByRole('button', { name: 'Accept the waiver…' }));
  expect(stub.asks.at(-1)).toEqual({ name: 'run.accept', args: { item: result.id, code: '0123456789ab' } });
  await user.type(message, 'chore: the roster');
  await user.click(screen.getByRole('button', { name: 'Commit…' }));
  expect(stub.asks.at(-1)).toEqual({ name: 'run.commit', args: { item: result.id, message: 'chore: the roster' } });
  await user.click(screen.getByRole('button', { name: 'Sign off…' }));
  expect(stub.asks.at(-1)).toEqual({ name: 'run.sign', args: { item: result.id } });
});
