// E-APPBUILD.W1: the window is an empty frame that only reads the main part's state through the bridge.
// App on a stub bridge: no navigation, no button, one main with words; its four states (loading, one
// project, no project, a read error) and a redraw on state.changed.
import { render, screen, waitFor } from '@testing-library/react';
import { act } from 'react';
import { expect, test } from 'vitest';
import { App } from '../../src/window/App.tsx';
import { BridgeProvider } from '../../src/window/bridge.ts';
import { deferred, makeStub, ok, sampleState } from '../support/stub-bridge.ts';
import type { Answer, AppState } from '../../src/shared/contract.ts';

function frame(stub: ReturnType<typeof makeStub>) {
  return render(
    <BridgeProvider bridge={stub.bridge}>
      <App />
    </BridgeProvider>,
  );
}

test('the frame has one main with words, no navigation and no button', async () => {
  frame(makeStub());
  expect(await screen.findByText('keel')).toBeInTheDocument();
  expect(screen.getAllByRole('main')).toHaveLength(1);
  expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
  expect(screen.queryByRole('navigation', { name: 'Screens' })).not.toBeInTheDocument();
  expect(screen.queryAllByRole('button')).toEqual([]);
  expect(screen.getByRole('main').textContent ?? '').toMatch(/This window is being rebuilt \(E-APPBUILD\)/);
});

test('loading: the line says Loading… until the first answer', async () => {
  const gate = deferred<Answer<AppState>>();
  const stub = makeStub({ 'state.get': () => gate.promise });
  frame(stub);
  expect(screen.getByText('Loading…')).toBeInTheDocument();
  await act(async () => gate.resolve(ok(sampleState())));
  expect(await screen.findByText('keel')).toBeInTheDocument();
  expect(screen.queryByText('Loading…')).not.toBeInTheDocument();
});

test('one project: the line is the first project\'s name', async () => {
  frame(makeStub({ 'state.get': () => ok(sampleState({ projects: [{ id: 'p1', path: '/Users/owner/code/other', name: 'other' }] })) }));
  expect(await screen.findByText('other')).toBeInTheDocument();
});

test('no project: the line says No project', async () => {
  frame(makeStub({ 'state.get': () => ok(sampleState({ projects: [] })) }));
  expect(await screen.findByText('No project')).toBeInTheDocument();
});

test('read error: a refused first read says so in words, still no button', async () => {
  frame(makeStub({ 'state.get': () => ({ ok: false, refused: 'bad-args' }) }));
  expect(await screen.findByText(/Keel could not read its state\. Keel refused the request \(bad-args\)\./)).toBeInTheDocument();
  expect(screen.queryAllByRole('button')).toEqual([]);
});

test('a failed first read says why in words', async () => {
  frame(makeStub({ 'state.get': () => ({ ok: false, failed: 'git is not installed' }) }));
  expect(await screen.findByText(/Keel could not read its state\. The request failed: git is not installed\./)).toBeInTheDocument();
});

test('state.changed asks again and the line redraws', async () => {
  let projects = [{ id: 'p1', path: '/a/keel', name: 'keel' }];
  const stub = makeStub({ 'state.get': () => ok(sampleState({ projects })) });
  frame(stub);
  expect(await screen.findByText('keel')).toBeInTheDocument();
  projects = [];
  act(() => {
    stub.push('state.changed');
  });
  await waitFor(() => expect(screen.getByText('No project')).toBeInTheDocument());
  expect(stub.names().filter((n) => n === 'state.get')).toHaveLength(2);
});
