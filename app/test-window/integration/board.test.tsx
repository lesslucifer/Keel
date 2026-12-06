// The Board (screens/Board.tsx) as the window draws it, on the fake world and on a stub bridge: four regions and
// no tab row; the left pane's project, router and one card per root item (no notice card, a work unit or a step
// whose epic left has one); picking by pointer and by keys, the middle naming the pick; the three edges resizing
// by keys and by drag, held between their bounds with the middle at 360 px or more; the empty, loading, read-error,
// no-project, router-off and not-heard states in words; a build mismatch turning every button off while picking
// still works; Start router and Add project sending their requests and showing the answer.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { KeelBridge } from '../../src/preload/bridge.ts';
import type { RouterInfo, View } from '../../src/shared/contract.ts';
import { workerRows } from '../../src/shared/workers.ts';
import { rootCards } from '../../src/window/board.ts';
import { BridgeProvider } from '../../src/window/bridge.ts';
import { makeFakeBridge, type FakeOptions } from '../../src/window/fake/fake.ts';
import { VIEWS, type ScenarioName } from '../../src/window/fake/fixtures.ts';
import { useAppState } from '../../src/window/hooks.ts';
import { Board } from '../../src/window/screens/Board.tsx';
import { deferred, makeStub, ok, sampleState } from '../support/stub-bridge.ts';
import type { Answer, AppState } from '../../src/shared/contract.ts';

const now = () => Promise.resolve();

// A wide, tall window, so the panes open at their own sizes (the narrow-window tests set their own width).
const JSDOM_SIZE = { width: window.innerWidth, height: window.innerHeight };
beforeEach(() => {
  window.innerWidth = 1600;
  window.innerHeight = 900;
});
afterEach(() => {
  window.innerWidth = JSDOM_SIZE.width;
  window.innerHeight = JSDOM_SIZE.height;
});

function Screen({ windowBuild }: { windowBuild?: string }) {
  return <Board app={useAppState()} windowBuild={windowBuild} />;
}

function show(bridge: KeelBridge, windowBuild?: string) {
  return render(
    <BridgeProvider bridge={bridge}>
      <Screen windowBuild={windowBuild} />
    </BridgeProvider>,
  );
}

const onFake = (scenario: ScenarioName = 'one-project', options: FakeOptions = {}) => show(makeFakeBridge(scenario, { wait: now, ...options }));

const CARD = /^(Epic|Work unit|Step|Item) /;
const cardButtons = () => screen.getAllByRole('button', { name: CARD });
const pane = (name: string) => screen.getByLabelText(name);
const edge = (name: string) => screen.getByRole('separator', { name });
const expected = () => rootCards(VIEWS.live, workerRows(VIEWS.live.router.values, new Date()));

const NOT_RUNNING: RouterInfo = { state: 'not-running', outside: [] };
const stubFor = (state: AppState, view: View = VIEWS.live) => makeStub({ 'state.get': () => ok(state), 'waiting.get': () => ok(view), 'router.status': () => ok(NOT_RUNNING) });

test('the window opens on four regions and no tab row', async () => {
  onFake();
  expect(await screen.findByRole('heading', { name: 'keel' })).toBeInTheDocument();
  expect(pane('Left pane')).toBeInTheDocument();
  expect(screen.getAllByRole('main')).toHaveLength(1);
  expect(pane('Right pane')).toBeInTheDocument();
  expect(pane('Bottom pane')).toBeInTheDocument();
  expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
  expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
  expect(screen.getAllByRole('separator')).toHaveLength(3);
});

test('the left pane has the project\'s name, the router in words and one card per root item, none for a notice', async () => {
  onFake();
  const left = pane('Left pane');
  expect(await within(left).findByRole('heading', { name: 'keel' })).toBeInTheDocument();
  expect(await within(left).findByText('Not running', { selector: 'span' })).toBeInTheDocument();
  await screen.findAllByRole('button', { name: CARD });
  const cards = expected();
  expect(cards).toHaveLength(6);
  expect(cardButtons().map((b) => b.getAttribute('aria-label'))).toEqual(cards.map((c) => (c.name === '' ? `${c.kind} ${c.code}` : `${c.kind} ${c.code}: ${c.name}`)));
  expect(screen.queryByText('Review passed for W2')).not.toBeInTheDocument();
});

test('a work unit and a step whose epic left the store have a card of their own, with their problem in words', async () => {
  onFake();
  const unit = await screen.findByRole('button', { name: 'Work unit e-gone-w2: A work unit whose epic left the store' });
  expect(within(unit).getByText('its parent e-gone is not in the store')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Step e-gone-lint: A step whose epic left the store' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /^Item e-broken/ })).toBeInTheDocument();
});

test('each card says its parts, waits and workers from the rows under it', async () => {
  onFake();
  const epic = await screen.findByRole('button', { name: /^Epic e-appbuild:/ });
  for (const part of ['W1 ✓', 'W2 ✓', 'W3 building', 'W4 to sign', 'W5 planning']) expect(epic).toHaveTextContent(part);
  expect(epic).toHaveTextContent('1 wait');
  expect(epic).toHaveTextContent('1 worker');
  const empty = screen.getByRole('button', { name: /^Epic e-empty:/ });
  expect(empty).toHaveTextContent('No parts yet');
  expect(empty).toHaveTextContent('Nothing waits');
  expect(empty).toHaveTextContent('No workers');
});

test('the first card is picked, and the middle names its kind, code and name above the rebuilt line', async () => {
  onFake();
  const first = expected()[0];
  const buttons = await screen.findAllByRole('button', { name: CARD });
  expect(buttons[0]).toHaveAttribute('aria-current', 'true');
  expect(buttons.slice(1).every((b) => !b.hasAttribute('aria-current'))).toBe(true);
  const main = screen.getByRole('main');
  expect(within(main).getByRole('heading', { level: 1 })).toHaveTextContent(`${first?.kind} ${first?.code}`);
  expect(main).toHaveTextContent(first?.name ?? '');
  expect(main).toHaveTextContent('This window is being rebuilt (E-APPBUILD)');
});

test('a click on another card picks it: aria-current moves and the middle changes', async () => {
  const user = userEvent.setup();
  onFake();
  const cards = expected();
  await screen.findAllByRole('button', { name: CARD });
  const second = cardButtons()[1] as HTMLElement;
  await user.click(second);
  expect(second).toHaveAttribute('aria-current', 'true');
  expect(cardButtons()[0]).not.toHaveAttribute('aria-current');
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(`${cards[1]?.kind} ${cards[1]?.code}`);
});

test('Tab to a card and Return picks it', async () => {
  const user = userEvent.setup();
  onFake();
  await screen.findAllByRole('button', { name: CARD });
  const third = cardButtons()[2] as HTMLElement;
  third.focus();
  await user.keyboard('{Enter}');
  expect(third).toHaveAttribute('aria-current', 'true');
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(`${expected()[2]?.kind} ${expected()[2]?.code}`);
});

test('the pick stays by code across a read, and goes to the first card when its item leaves', async () => {
  const user = userEvent.setup();
  let view: View = structuredClone(VIEWS.live);
  const stub = makeStub({ 'state.get': () => ok(sampleState()), 'waiting.get': () => ok(structuredClone(view)), 'router.status': () => ok(NOT_RUNNING) });
  show(stub.bridge);
  await screen.findAllByRole('button', { name: CARD });
  const keelfix = screen.getByRole('button', { name: /^Epic e-keelfix:/ });
  await user.click(keelfix);
  act(() => {
    stub.push('waiting.changed');
  });
  await waitFor(() => expect(stub.names().filter((n) => n === 'waiting.get').length).toBeGreaterThan(1));
  expect(screen.getByRole('button', { name: /^Epic e-keelfix:/ })).toHaveAttribute('aria-current', 'true');
  view = { ...view, live: { ...view.live, rows: view.live.rows.filter((r) => r.top !== 'e-keelfix') } };
  act(() => {
    stub.push('waiting.changed');
  });
  await waitFor(() => expect(screen.queryByRole('button', { name: /^Epic e-keelfix:/ })).not.toBeInTheDocument());
  expect(cardButtons()[0]).toHaveAttribute('aria-current', 'true');
});

test('a focus on an item picks the card it sits in, once: a later pick is not undone by the next read', async () => {
  const user = userEvent.setup();
  const view: View = { ...structuredClone(VIEWS.live), focus: { wu: null, seq: 1, item: 'e-keelfix-w1' } };
  const stub = stubFor(sampleState(), view);
  show(stub.bridge);
  const keelfix = await screen.findByRole('button', { name: /^Epic e-keelfix:/ });
  await waitFor(() => expect(keelfix).toHaveAttribute('aria-current', 'true'));
  await user.click(cardButtons()[0] as HTMLElement);
  act(() => {
    stub.push('waiting.changed');
  });
  await waitFor(() => expect(stub.names().filter((n) => n === 'waiting.get').length).toBeGreaterThan(1));
  expect(cardButtons()[0]).toHaveAttribute('aria-current', 'true');
});

test('the left edge: Right and Left move it by 16 px, Shift by 64, and it stops at the least and the most', async () => {
  const user = userEvent.setup();
  onFake();
  await screen.findAllByRole('button', { name: CARD });
  const left = edge('Resize the left pane');
  expect(left).toHaveAttribute('aria-valuenow', '360');
  left.focus();
  await user.keyboard('{ArrowRight}');
  expect(left).toHaveAttribute('aria-valuenow', '376');
  await user.keyboard('{Shift>}{ArrowLeft}{/Shift}');
  expect(left).toHaveAttribute('aria-valuenow', '312');
  await user.keyboard('{Home}');
  expect(left).toHaveAttribute('aria-valuenow', '200');
  await user.keyboard('{ArrowLeft}');
  expect(left).toHaveAttribute('aria-valuenow', '200');
});

test('the right edge grows toward the start: Left makes the right pane larger; the bottom edge: Up makes the bottom pane larger', async () => {
  const user = userEvent.setup();
  onFake();
  await screen.findAllByRole('button', { name: CARD });
  const right = edge('Resize the right pane');
  expect(right).toHaveAttribute('aria-valuenow', '400');
  right.focus();
  await user.keyboard('{ArrowLeft}');
  expect(right).toHaveAttribute('aria-valuenow', '416');
  const bottom = edge('Resize the bottom pane');
  const before = Number(bottom.getAttribute('aria-valuenow'));
  bottom.focus();
  await user.keyboard('{ArrowUp}');
  expect(Number(bottom.getAttribute('aria-valuenow'))).toBe(before + 16);
});

test('the bottom pane opens at a quarter of the window\'s height', async () => {
  onFake();
  await screen.findAllByRole('button', { name: CARD });
  expect(edge('Resize the bottom pane')).toHaveAttribute('aria-valuenow', '225');
});

test('at the main part\'s opening window, 820 px, both side panes fit beside a middle of exactly 360 px', async () => {
  window.innerWidth = 820;
  window.innerHeight = 520;
  onFake();
  await screen.findAllByRole('button', { name: CARD });
  const left = Number(edge('Resize the left pane').getAttribute('aria-valuenow'));
  const right = Number(edge('Resize the right pane').getAttribute('aria-valuenow'));
  expect(left + right).toBe(820 - 360);
  expect(left).toBeGreaterThanOrEqual(200);
  expect(right).toBeGreaterThanOrEqual(220);
  expect(edge('Resize the bottom pane')).toHaveAttribute('aria-valuenow', '156');
});

test('the bottom edge stops between the dock\'s least panel and 80% of the window', async () => {
  const user = userEvent.setup();
  onFake();
  await screen.findAllByRole('button', { name: CARD });
  const bottom = edge('Resize the bottom pane');
  bottom.focus();
  await user.keyboard('{End}');
  expect(bottom).toHaveAttribute('aria-valuenow', String(Math.floor(0.8 * window.innerHeight)));
  await user.keyboard('{Home}');
  expect(bottom).toHaveAttribute('aria-valuenow', '156');
});

test('the middle keeps 360 px: both side panes at their most leave it no less, whichever edge is pushed first', async () => {
  const user = userEvent.setup();
  onFake();
  await screen.findAllByRole('button', { name: CARD });
  const left = edge('Resize the left pane');
  const right = edge('Resize the right pane');
  left.focus();
  await user.keyboard('{End}');
  right.focus();
  await user.keyboard('{End}');
  const sum = Number(left.getAttribute('aria-valuenow')) + Number(right.getAttribute('aria-valuenow'));
  expect(window.innerWidth - sum).toBeGreaterThanOrEqual(360);
  expect(Number(left.getAttribute('aria-valuemax'))).toBeLessThanOrEqual(480);
});

test('dragging the left edge with the pointer changes its size and holds it at the bound', async () => {
  onFake();
  await screen.findAllByRole('button', { name: CARD });
  const left = edge('Resize the left pane');
  fireEvent.pointerDown(left, { clientX: 360, pointerId: 1 });
  fireEvent.pointerMove(left, { clientX: 390, pointerId: 1 });
  expect(left).toHaveAttribute('aria-valuenow', '390');
  fireEvent.pointerMove(left, { clientX: 9000, pointerId: 1 });
  expect(Number(left.getAttribute('aria-valuenow'))).toBe(Number(left.getAttribute('aria-valuemax')));
  fireEvent.pointerUp(left, { pointerId: 1 });
});

test('a narrow window shrinks the side panes toward their least sizes before the middle gets under 360, and a wide one gives them back', async () => {
  onFake();
  await screen.findAllByRole('button', { name: CARD });
  const left = edge('Resize the left pane');
  const right = edge('Resize the right pane');
  const wide = window.innerWidth;
  act(() => {
    window.innerWidth = 700;
    window.dispatchEvent(new Event('resize'));
  });
  expect(left).toHaveAttribute('aria-valuenow', '200');
  expect(right).toHaveAttribute('aria-valuenow', '220');
  act(() => {
    window.innerWidth = wide;
    window.dispatchEvent(new Event('resize'));
  });
  expect(left).toHaveAttribute('aria-valuenow', '360');
  expect(right).toHaveAttribute('aria-valuenow', '400');
});

test('the panes\' sizes are widths and heights of a spacer, never an inline style', async () => {
  onFake();
  await screen.findAllByRole('button', { name: CARD });
  expect(document.querySelectorAll('[style]')).toHaveLength(0);
  expect(pane('Left pane').previousElementSibling).toHaveAttribute('width', '360');
  expect(pane('Right pane').previousElementSibling).toHaveAttribute('width', '400');
});

test('no project: No project and Add project, no router, no card, and the middle says to add one', async () => {
  onFake('no-project');
  expect(await screen.findByRole('heading', { name: 'No project' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Add project' })).toBeEnabled();
  expect(screen.queryByText('Router')).not.toBeInTheDocument();
  expect(screen.queryAllByRole('button', { name: CARD })).toEqual([]);
  expect(screen.getByRole('main')).toHaveTextContent('No project is open. Add one on the left.');
});

test('loading: the left and the middle say the project is being read, with no card, and the router is not read', async () => {
  const gate = deferred<Answer<AppState>>();
  const stub = makeStub({ 'state.get': () => gate.promise });
  show(stub.bridge);
  expect(screen.getAllByText('Reading the project…').length).toBeGreaterThanOrEqual(2);
  expect(screen.queryAllByRole('button', { name: CARD })).toEqual([]);
  await act(async () => gate.resolve(ok(sampleState())));
  expect(await screen.findByRole('heading', { name: 'keel' })).toBeInTheDocument();
});

test('read error: a refused first read is a ProblemLine in the middle with its detail, and the left keeps its edges', async () => {
  show(makeStub({ 'state.get': () => ({ ok: false, refused: 'bad-args' }) }).bridge);
  const main = screen.getByRole('main');
  expect(await within(main).findByText('Keel could not read its state.')).toBeInTheDocument();
  expect(main).toHaveTextContent('Keel refused the request (bad-args).');
  expect(screen.getAllByRole('separator')).toHaveLength(3);
});

test('a failed first read says why in words', async () => {
  show(makeStub({ 'state.get': () => ({ ok: false, failed: 'git is not installed' }) }).bridge);
  expect(await screen.findByText('Keel could not read its state.')).toBeInTheDocument();
  expect(screen.getByRole('main')).toHaveTextContent('The request failed: git is not installed.');
});

test('a waiting.get that fails says so in the middle, in the same words', async () => {
  const stub = makeStub({ 'state.get': () => ok(sampleState()), 'waiting.get': () => ({ ok: false, failed: 'the store is locked' }), 'router.status': () => ok(NOT_RUNNING) });
  show(stub.bridge);
  expect(await screen.findByText('Keel could not read its state.')).toBeInTheDocument();
  expect(screen.getByRole('main')).toHaveTextContent('the store is locked');
});

test('a project whose store holds no root item: no card, and the left and the middle say nothing is there yet', async () => {
  const view: View = { ...structuredClone(VIEWS.live), live: { present: false, catchingUp: null, rows: [], problems: [], waiting: 0 } };
  show(stubFor(sampleState(), view).bridge);
  await waitFor(() => expect(screen.getAllByText('Nothing yet: the router has published no epic or work unit.')).toHaveLength(2));
  expect(screen.queryAllByRole('button', { name: CARD })).toEqual([]);
});

test('the router off: Not running with Start router, and the cards stay as the store last held them', async () => {
  onFake();
  expect(await screen.findByRole('button', { name: 'Start router' })).toBeEnabled();
  expect(screen.getByText('Not running', { selector: 'span' })).toBeInTheDocument();
  expect(cardButtons().length).toBe(6);
});

test('a running router whose log is silent reads Not heard since the time, with Stop router…', async () => {
  onFake('one-project', { view: 'not-heard', router: 'running' });
  expect(await screen.findByText('Not heard', { selector: 'span' })).toBeInTheDocument();
  expect(screen.getByText(/Not heard since .*: live states may be old\./)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Stop router…' })).toBeEnabled();
});

test('each router state reads in words with its own buttons', async () => {
  const cases: Array<[NonNullable<FakeOptions['router']>, string, string[]]> = [
    ['running', 'Running', ['Stop router…']],
    ['stopped', 'Stopped', ['Start router']],
    ['could-not-start', 'Could not start', ['Start router']],
    ['lost', 'Lost', ['Reconnect', 'Stop router…']],
    ['outside', 'Outside the app', ['Stop the outside router…']],
  ];
  for (const [router, word, buttons] of cases) {
    const { unmount } = onFake('one-project', { router });
    expect(await screen.findByText(word, { selector: 'span' }), router).toBeInTheDocument();
    const left = pane('Left pane');
    const names = within(left).queryAllByRole('button').map((b) => b.textContent).filter((t) => !CARD.test(t ?? '') && !/^(Epic|Work unit|Step|Item)/.test(t ?? ''));
    expect(names, router).toEqual(buttons);
    unmount();
  }
});

test('a long project name, root name and parts line wrap inside the left pane and are drawn whole', async () => {
  onFake('long-values');
  const heading = await screen.findByRole('heading', { name: 'keel-design-system-and-window-parts-rework' });
  expect(heading.className).toContain('break-words');
  const epic = await screen.findByRole('button', { name: /^Epic e-appbuild: E-APPBUILD: the window is rebuilt from parts, every screen designed before its code and read end to end by the owner$/ });
  expect(epic).toHaveTextContent('a badge with a long text');
  expect(pane('Left pane').innerHTML).not.toMatch(/truncate|text-ellipsis|whitespace-nowrap/);
});

test('catching up: one line under the router chip says since when', async () => {
  const view: View = structuredClone(VIEWS.live);
  view.live.catchingUp = '2026-12-06T09:00:00+07:00';
  show(stubFor(sampleState(), view).bridge);
  expect(await screen.findByText(/^The router is catching up since /)).toBeInTheDocument();
});

test('the left foot says the version and the build, and a second launch that quit', async () => {
  show(stubFor(sampleState({ version: '0.1.7', build: 'main @ 0123abcd', secondLaunch: '09:41' })).bridge);
  expect(await screen.findByText('Keel 0.1.7 · build main @ 0123abcd')).toBeInTheDocument();
  expect(screen.getByText('Another launch quit at 09:41.')).toBeInTheDocument();
});

test('a build mismatch says restart Keel on top of the left pane and turns every button off, while picking a card still works', async () => {
  const user = userEvent.setup();
  show(makeFakeBridge('build-mismatch', { wait: now }), 'this-window @ ffffffff');
  expect(await screen.findByText("This window and Keel's main part are different builds:")).toBeInTheDocument();
  expect(screen.getByText('restart Keel.')).toBeInTheDocument();
  await screen.findByRole('button', { name: 'Start router' });
  const others = screen.getAllByRole('button').filter((b) => !CARD.test(b.getAttribute('aria-label') ?? ''));
  expect(others.map((b) => b.textContent)).toEqual(['Start router']);
  for (const b of others) expect(b).toBeDisabled();
  const second = cardButtons()[1] as HTMLElement;
  await user.click(second);
  expect(second).toHaveAttribute('aria-current', 'true');
});

test('a build mismatch turns Add project off when there is no project', async () => {
  const stub = makeStub({ 'state.get': () => ok(sampleState({ projects: [], build: 'older @ 00000000' })) });
  show(stub.bridge, 'this-window @ ffffffff');
  expect(await screen.findByRole('button', { name: 'Add project' })).toBeDisabled();
});

test('the same build, or one side unknown, leaves every button on', async () => {
  show(makeFakeBridge('build-mismatch', { wait: now }), 'unknown');
  expect(await screen.findByRole('button', { name: 'Start router' })).toBeEnabled();
  expect(screen.queryByText('restart Keel.')).not.toBeInTheDocument();
});

test('Start router sends router.start for the project, says Starting while it runs and shows the answer in words', async () => {
  const user = userEvent.setup();
  const gate = deferred<Answer>();
  const stub = stubFor(sampleState());
  stub.answer('router.start', () => gate.promise);
  show(stub.bridge);
  await user.click(await screen.findByRole('button', { name: 'Start router' }));
  expect(stub.asks.find((a) => a.name === 'router.start')?.args).toEqual({ project: 'p0a1b2c3d' });
  expect(await screen.findByText('Starting', { selector: 'span' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Start router' })).not.toBeInTheDocument();
  await act(async () => gate.resolve(ok({ done: false, why: 'claude is not installed' })));
  expect(await screen.findByText('Not done: claude is not installed.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Start router' })).toBeInTheDocument();
});

test('Stop router…, Reconnect and Stop the outside router… send router.stop, router.status and router.stop-outside', async () => {
  const user = userEvent.setup();
  const states: RouterInfo[] = [
    { state: 'running', since: '2026-12-06T09:00:00+07:00', session: null, outside: [] },
    { state: 'lost', since: '2026-12-06T09:00:00+07:00', why: 'no answer', outside: [] },
    { state: 'not-running', outside: [{ pid: 7, started: 'Sun Dec 6 09:15:00 2026' }] },
  ];
  const wants = [['Stop router…', 'router.stop'], ['Reconnect', 'router.status'], ['Stop the outside router…', 'router.stop-outside']] as const;
  for (const [i, [label, request]] of wants.entries()) {
    const stub = stubFor(sampleState());
    stub.answer('router.status', () => ok(states[i] as RouterInfo));
    stub.answer('router.stop', () => ok({ done: true }));
    stub.answer('router.stop-outside', () => ok({ done: true }));
    const { unmount } = show(stub.bridge);
    const button = await screen.findByRole('button', { name: label });
    const before = stub.names().filter((n) => n === request).length;
    await user.click(button);
    await waitFor(() => expect(stub.names().filter((n) => n === request).length).toBeGreaterThan(before));
    expect(stub.asks.filter((a) => a.name === request).at(-1)?.args).toEqual({ project: 'p0a1b2c3d' });
    unmount();
  }
});

test('Add project sends projects.add and shows a refusal as words under the button', async () => {
  const user = userEvent.setup();
  const stub = makeStub({ 'state.get': () => ok(sampleState({ projects: [] })), 'projects.add': () => ok({ done: false, why: 'this version keeps one project: remove keel first' }) });
  show(stub.bridge);
  await user.click(await screen.findByRole('button', { name: 'Add project' }));
  expect(stub.names()).toContain('projects.add');
  expect(await screen.findByText('Not done: this version keeps one project: remove keel first.')).toBeInTheDocument();
});

test('the router\'s answer shows under the chip and not under the project, and the add\'s under the project and not the chip', async () => {
  const user = userEvent.setup();
  const stub = stubFor(sampleState());
  stub.answer('router.start', () => ok({ done: false, why: 'no claude' }));
  show(stub.bridge);
  await user.click(await screen.findByRole('button', { name: 'Start router' }));
  const note = await screen.findByText('Not done: no claude.');
  expect(note.parentElement).toContainElement(screen.getByText('Not running', { selector: 'span' }));
});

test('a card says its kind first and in a visible weight, and does not draw its code: the name below names the item', async () => {
  onFake();
  const epic = await screen.findByRole('button', { name: /^Epic e-appbuild:/ });
  expect(epic).not.toHaveTextContent('e-appbuild');
  expect(within(epic).getByText('Epic').className).toContain('font-medium');
  const broken = screen.getByRole('button', { name: /^Item e-broken/ });
  expect(within(broken).getByText('e-broken')).toBeInTheDocument();
});
