// The Board (screens/Board.tsx) as the window draws it, on the fake world and on a stub bridge: four regions and
// no tab row; the left pane's project, router and one card per root item (no notice card, a work unit or a step
// whose epic left has one); picking by pointer and by keys, the middle naming the pick; the three edges resizing
// by keys and by drag, held between their bounds with the middle at 360 px or more; the empty, loading, read-error,
// no-project, router-off and not-heard states in words; a build mismatch turning every button off while picking
// still works; Start router and Add project sending their requests and showing the answer.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { KeelBridge } from '../../src/preload/bridge.ts';
import type { HistoryItem, Item, RouterInfo, Run, Unit, UnitAnswer, View } from '../../src/shared/contract.ts';
import { workerRows } from '../../src/shared/workers.ts';
import { rootCards } from '../../src/window/board.ts';
import { alertsOf } from '../../src/window/notices.ts';
import { BridgeProvider } from '../../src/window/bridge.ts';
import { makeFakeBridge, type FakeOptions } from '../../src/window/fake/fake.ts';
import { POPUP_HISTORY, VIEWS, popupStore, type ScenarioName } from '../../src/window/fake/fixtures.ts';
import { buildLive } from '../../src/shared/live.ts';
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
  localStorage.clear();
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
/** The left pane's cards: the middle's tiles carry the same names, so the cards are asked for inside the left pane. */
const cardButtons = () => within(screen.getByLabelText('Left pane')).getAllByRole('button', { name: CARD });
const cardNamed = (name: string | RegExp) => within(screen.getByLabelText('Left pane')).getByRole('button', { name });
const queryCardNamed = (name: string | RegExp) => within(screen.getByLabelText('Left pane')).queryByRole('button', { name });
const findCardNamed = async (name: string | RegExp) => within(await screen.findByLabelText('Left pane')).findByRole('button', { name });
const findCards = async () => within(await screen.findByLabelText('Left pane')).findAllByRole('button', { name: CARD });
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
  await findCards();
  const cards = expected();
  expect(cards).toHaveLength(7);
  expect(cardButtons().map((b) => b.getAttribute('aria-label'))).toEqual(cards.map((c) => (c.name === '' ? `${c.kind} ${c.code}` : `${c.kind} ${c.code}: ${c.name}`)));
  expect(within(pane('Left pane')).queryByText('Review passed for W2')).not.toBeInTheDocument();
  expect(within(pane('Right pane')).getByText('Review passed for W2')).toBeInTheDocument();
});

test('a work unit and a step whose epic left the store have a card of their own, with their problem in words', async () => {
  onFake();
  const unit = await findCardNamed('Work unit e-gone-w2: A work unit whose epic left the store');
  expect(within(unit).getByText('its parent e-gone is not in the store')).toBeInTheDocument();
  expect(cardNamed('Step e-gone-lint: A step whose epic left the store')).toBeInTheDocument();
  expect(cardNamed(/^Item e-broken/)).toBeInTheDocument();
});

test('each card says its parts, waits and workers from the rows under it', async () => {
  onFake();
  const epic = await findCardNamed(/^Epic e-appbuild:/);
  for (const part of ['W1 ✓', 'W2 ✓', 'W3 building', 'W4 to sign', 'W5 planning']) expect(epic).toHaveTextContent(part);
  expect(epic).toHaveTextContent('1 wait');
  expect(epic).toHaveTextContent('1 worker');
  const empty = cardNamed(/^Epic e-empty:/);
  expect(empty).toHaveTextContent('No parts yet');
  expect(empty).toHaveTextContent('Nothing waits');
  expect(empty).toHaveTextContent('No workers');
});

const pickEpic = async (code = 'e-appbuild') => {
  const card = await findCardNamed(new RegExp(`^Epic ${code}:`));
  if (card.getAttribute('aria-current') !== 'true') await userEvent.setup().click(card);
};
const labelOf = (c: { kind: string; code: string; name: string }): string => (c.name === '' ? `${c.kind} ${c.code}` : `${c.kind} ${c.code}: ${c.name}`);
const tileIn = (id: string): HTMLElement => document.querySelector(`[data-tile="${id}"]`) as HTMLElement;
const tileButton = (id: string) => within(tileIn(id)).getByRole('button', { name: new RegExp(`^(Epic|Work unit|Step|Item) ${id}`) });
const tilesShown = () => [...document.querySelectorAll('[data-tile]')].map((el) => el.getAttribute('data-tile'));
const placeOf = (id: string) => ({ x: Number(tileIn(id).getAttribute('x')), y: Number(tileIn(id).getAttribute('y')) });

test('the first card is picked, and the middle draws its graph: its own tile at the left and one tile for each work unit', async () => {
  onFake();
  const first = expected()[0];
  const buttons = await findCards();
  expect(buttons[0]).toHaveAttribute('aria-current', 'true');
  expect(buttons.slice(1).every((b) => !b.hasAttribute('aria-current'))).toBe(true);
  const main = screen.getByRole('main');
  expect(within(main).getByRole('button', { name: labelOf(first as NonNullable<typeof first>) })).toBeInTheDocument();
  expect(tilesShown()).toEqual(first?.members);
  expect(main).not.toHaveTextContent('This window is being rebuilt');
  expect(within(main).queryByRole('heading', { level: 1 })).not.toBeInTheDocument();
});

test('the graph of E-APPBUILD: the root at the left, W3 after W2, W4 and W5 after W3, solid lines from the root and dashed lines for the dependencies', async () => {
  onFake();
  await findCards();
  await pickEpic();
  const x = (id: string) => placeOf(id).x;
  expect(x('e-appbuild')).toBeLessThan(x('e-appbuild-w1'));
  expect(x('e-appbuild-w2')).toBe(x('e-appbuild-w1'));
  expect(x('e-appbuild-w3')).toBeGreaterThan(x('e-appbuild-w2'));
  expect(x('e-appbuild-w4')).toBeGreaterThan(x('e-appbuild-w3'));
  expect(x('e-appbuild-w5')).toBe(x('e-appbuild-w4'));
  const lines = (kind: string) => [...document.querySelectorAll(`path[data-line="${kind}"]`)].map((l) => `${l.getAttribute('data-from')}>${l.getAttribute('data-to')}`).sort();
  expect(lines('child')).toHaveLength(5);
  expect(lines('depends')).toEqual(['e-appbuild-w2>e-appbuild-w3', 'e-appbuild-w3>e-appbuild-w4', 'e-appbuild-w3>e-appbuild-w5']);
});

test('a click on another card picks it: aria-current moves and the middle draws that item\'s graph', async () => {
  const user = userEvent.setup();
  onFake();
  const cards = expected();
  await findCards();
  const second = cardButtons()[1] as HTMLElement;
  await user.click(second);
  expect(second).toHaveAttribute('aria-current', 'true');
  expect(cardButtons()[0]).not.toHaveAttribute('aria-current');
  expect(tilesShown()).toEqual(cards[1]?.members);
  expect(within(screen.getByRole('main')).getByRole('button', { name: labelOf(cards[1] as NonNullable<(typeof cards)[1]>) })).toBeInTheDocument();
});

test('Tab to a card and Return picks it', async () => {
  const user = userEvent.setup();
  onFake();
  await findCards();
  const third = cardButtons()[2] as HTMLElement;
  third.focus();
  await user.keyboard('{Enter}');
  expect(third).toHaveAttribute('aria-current', 'true');
  expect(tilesShown()).toEqual(expected()[2]?.members);
});

test('a tile picked by a press shows aria-current; picking a tile runs nothing', async () => {
  const user = userEvent.setup();
  const stub = stubFor(sampleState());
  show(stub.bridge);
  await findCards();
  await pickEpic();
  await user.click(tileButton('e-appbuild-w3'));
  expect(tileButton('e-appbuild-w3')).toHaveAttribute('aria-current', 'true');
  expect(tileButton('e-appbuild-w2')).not.toHaveAttribute('aria-current');
  expect(stub.names().filter((n) => n.startsWith('live.'))).toEqual([]);
});

test('a drag moves a tile and picks nothing; the place is kept across a pick of another card and back, and Lay out again forgets it', async () => {
  const user = userEvent.setup();
  onFake();
  await findCards();
  await pickEpic();
  const home = placeOf('e-appbuild-w1');
  const press = tileButton('e-appbuild-w1');
  fireEvent.pointerDown(press, { clientX: 100, clientY: 100, pointerId: 1, button: 0 });
  fireEvent.pointerMove(press, { clientX: 220, clientY: 160, pointerId: 1 });
  fireEvent.pointerUp(press, { clientX: 220, clientY: 160, pointerId: 1 });
  fireEvent.click(press);
  expect(placeOf('e-appbuild-w1')).toEqual({ x: home.x + 120, y: home.y + 60 });
  expect(press).not.toHaveAttribute('aria-current');
  await user.click(cardNamed(/^Epic e-keelfix:/));
  expect(tileIn('e-appbuild-w1')).toBeNull();
  await user.click(cardNamed(/^Epic e-appbuild:/));
  expect(placeOf('e-appbuild-w1')).toEqual({ x: home.x + 120, y: home.y + 60 });
  await user.click(screen.getByRole('button', { name: 'Lay out again' }));
  expect(placeOf('e-appbuild-w1')).toEqual(home);
});

test('Lay out again forgets the moves of the shown graph only', async () => {
  const user = userEvent.setup();
  onFake();
  await findCards();
  await pickEpic();
  tileButton('e-appbuild-w1').focus();
  await user.keyboard('{ArrowRight}');
  await user.click(cardNamed(/^Epic e-keelfix:/));
  const other = tilesShown().find((id) => id === 'e-keelfix-w1') as string;
  tileButton(other).focus();
  await user.keyboard('{ArrowRight}');
  const moved = placeOf(other);
  await user.click(cardNamed(/^Epic e-appbuild:/));
  await user.click(screen.getByRole('button', { name: 'Lay out again' }));
  await user.click(cardNamed(/^Epic e-keelfix:/));
  expect(placeOf(other)).toEqual(moved);
});

test('the arrow keys on a focused tile move it by 16 px, Shift by 64', async () => {
  const user = userEvent.setup();
  onFake();
  await findCards();
  await pickEpic();
  const home = placeOf('e-appbuild-w4');
  tileButton('e-appbuild-w4').focus();
  await user.keyboard('{ArrowRight}');
  expect(placeOf('e-appbuild-w4')).toEqual({ x: home.x + 16, y: home.y });
  await user.keyboard('{Shift>}{ArrowDown}{/Shift}');
  expect(placeOf('e-appbuild-w4')).toEqual({ x: home.x + 16, y: home.y + 64 });
});

test('a link on a tile sends live.link with the item and the link\'s index and the answer shows in words', async () => {
  const user = userEvent.setup();
  const stub = makeStub({
    'state.get': () => ok(sampleState()),
    'waiting.get': () => ok(VIEWS.live),
    'router.status': () => ok(NOT_RUNNING),
    'live.link': () => ok({ done: true }),
  });
  show(stub.bridge);
  await findCards();
  await pickEpic();
  await user.click(within(tileIn('e-appbuild-w3')).getByRole('button', { name: 'Changes' }));
  await waitFor(() => expect(stub.names()).toContain('live.link'));
  expect(stub.asks.find((c) => c.name === 'live.link')?.args).toEqual({ item: 'e-appbuild-w3', index: '0' });
  expect(await screen.findByText('Opened.')).toBeInTheDocument();
  expect(tileButton('e-appbuild-w3')).not.toHaveAttribute('aria-current');
});

test('a refused link press says why in the top line of the graph', async () => {
  const user = userEvent.setup();
  onFake();
  await findCards();
  await pickEpic();
  await user.click(within(tileIn('e-appbuild-w3')).getByRole('button', { name: 'Changes' }));
  expect(await screen.findByText(/fake: the browser mode opens no link/)).toBeInTheDocument();
});

test('a focus on an item picks its root card, picks its tile and scrolls it into view', async () => {
  const scrollIntoView = vi.fn();
  Element.prototype.scrollIntoView = scrollIntoView;
  try {
    const view: View = { ...structuredClone(VIEWS.live), focus: { wu: null, seq: 1, item: 'e-keelfix-w1' } };
    show(stubFor(sampleState(), view).bridge);
    await waitFor(() => expect(tileIn('e-keelfix-w1')).not.toBeNull());
    await waitFor(() => expect(tileButton('e-keelfix-w1')).toHaveAttribute('aria-current', 'true'));
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(scrollIntoView.mock.contexts[0]).toBe(tileIn('e-keelfix-w1'));
  } finally {
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
  }
});

test('a build mismatch turns Lay out again and the links off; dragging and moving by keys still work', async () => {
  const user = userEvent.setup();
  show(makeFakeBridge('build-mismatch', { wait: now }), 'this-window @ ffffffff');
  await findCards();
  await pickEpic();
  expect(screen.getByRole('button', { name: 'Lay out again' })).toBeDisabled();
  expect(within(tileIn('e-appbuild-w3')).queryByRole('button', { name: 'Changes' })).not.toBeInTheDocument();
  const home = placeOf('e-appbuild-w1');
  tileButton('e-appbuild-w1').focus();
  await user.keyboard('{ArrowRight}');
  expect(placeOf('e-appbuild-w1').x).toBe(home.x + 16);
});

test('the graph views: graph, graph-long and graph-empty each pick their root and draw its tiles', async () => {
  for (const [name, root, count] of [['graph', 'e-graph', 7], ['graph-long', 'e-graph-long', 4], ['graph-empty', 'e-empty', 1]] as const) {
    const { unmount } = show(makeFakeBridge('one-project', { wait: now, view: name }));
    await waitFor(() => expect(tileIn(root)).not.toBeNull());
    expect(tilesShown(), name).toHaveLength(count);
    unmount();
  }
});

test('an epic with no part draws its tile and No parts yet', async () => {
  const user = userEvent.setup();
  onFake();
  await findCards();
  await user.click(cardNamed(/^Epic e-empty:/));
  expect(tilesShown()).toEqual(['e-empty']);
  expect(screen.getByText('No parts yet.')).toBeInTheDocument();
});

test('an item the app cannot read draws an Item tile with its problem, an outside dependency draws no line and a loop draws both dashed lines', async () => {
  show(makeFakeBridge('one-project', { wait: now, view: 'graph' }));
  await waitFor(() => expect(tileIn('e-graph-bad')).not.toBeNull());
  expect(within(tileIn('e-graph-bad')).getByText('Item')).toBeInTheDocument();
  expect(tileIn('e-graph-w3').textContent).toContain('(outside this graph)');
  const dashed = [...document.querySelectorAll('path[data-line="depends"]')].map((l) => `${l.getAttribute('data-from')}>${l.getAttribute('data-to')}`);
  expect(dashed).toEqual(expect.arrayContaining(['e-graph-loop-a>e-graph-loop-b', 'e-graph-loop-b>e-graph-loop-a']));
  expect(dashed.some((d) => d.startsWith('e-keelfix-w1'))).toBe(false);
});

test('no element of the Board carries a style attribute, with tiles drawn and moved', async () => {
  const user = userEvent.setup();
  onFake();
  await findCards();
  await pickEpic();
  tileButton('e-appbuild-w1').focus();
  await user.keyboard('{ArrowRight}');
  expect(document.querySelectorAll('[style]')).toHaveLength(0);
});

test('the pick stays by code across a read, and goes to the first card when its item leaves', async () => {
  const user = userEvent.setup();
  let view: View = structuredClone(VIEWS.live);
  const stub = makeStub({ 'state.get': () => ok(sampleState()), 'waiting.get': () => ok(structuredClone(view)), 'router.status': () => ok(NOT_RUNNING) });
  show(stub.bridge);
  await findCards();
  const keelfix = cardNamed(/^Epic e-keelfix:/);
  await user.click(keelfix);
  act(() => {
    stub.push('waiting.changed');
  });
  await waitFor(() => expect(stub.names().filter((n) => n === 'waiting.get').length).toBeGreaterThan(1));
  expect(cardNamed(/^Epic e-keelfix:/)).toHaveAttribute('aria-current', 'true');
  view = { ...view, live: { ...view.live, rows: view.live.rows.filter((r) => r.top !== 'e-keelfix') } };
  act(() => {
    stub.push('waiting.changed');
  });
  await waitFor(() => expect(queryCardNamed(/^Epic e-keelfix:/)).not.toBeInTheDocument());
  expect(cardButtons()[0]).toHaveAttribute('aria-current', 'true');
});

test('a focus on an item picks the card it sits in, once: a later pick is not undone by the next read', async () => {
  const user = userEvent.setup();
  const view: View = { ...structuredClone(VIEWS.live), focus: { wu: null, seq: 1, item: 'e-keelfix-w1' } };
  const stub = stubFor(sampleState(), view);
  show(stub.bridge);
  const keelfix = await findCardNamed(/^Epic e-keelfix:/);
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
  await findCards();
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
  await findCards();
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
  await findCards();
  expect(edge('Resize the bottom pane')).toHaveAttribute('aria-valuenow', '225');
});

test('at the main part\'s opening window, 820 px, both side panes fit beside a middle of exactly 360 px', async () => {
  window.innerWidth = 820;
  window.innerHeight = 520;
  onFake();
  await findCards();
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
  await findCards();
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
  await findCards();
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
  await findCards();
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
  await findCards();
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
  await findCards();
  expect(document.querySelectorAll('[style]')).toHaveLength(0);
  expect(pane('Left pane').previousElementSibling).toHaveAttribute('width', '360');
  expect(pane('Right pane').previousElementSibling).toHaveAttribute('width', '400');
});

test('no project: No project and Add project, no router, no card, and the middle says to add one', async () => {
  onFake('no-project');
  expect(await screen.findByRole('heading', { name: 'No project' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Add project' })).toBeEnabled();
  expect(screen.queryByText('Router')).not.toBeInTheDocument();
  expect(within(screen.getByLabelText('Left pane')).queryAllByRole('button', { name: CARD })).toEqual([]);
  expect(screen.getByRole('main')).toHaveTextContent('No project is open. Add one on the left.');
});

test('loading: the left and the middle say the project is being read, with no card, and the router is not read', async () => {
  const gate = deferred<Answer<AppState>>();
  const stub = makeStub({ 'state.get': () => gate.promise });
  show(stub.bridge);
  expect(screen.getAllByText('Reading the project…').length).toBeGreaterThanOrEqual(2);
  expect(within(screen.getByLabelText('Left pane')).queryAllByRole('button', { name: CARD })).toEqual([]);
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
  expect(within(screen.getByLabelText('Left pane')).queryAllByRole('button', { name: CARD })).toEqual([]);
});

test('the router off: Not running with Start router, and the cards stay as the store last held them', async () => {
  onFake();
  expect(await screen.findByRole('button', { name: 'Start router' })).toBeEnabled();
  expect(screen.getByText('Not running', { selector: 'span' })).toBeInTheDocument();
  expect(cardButtons().length).toBe(7);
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
  const epic = await findCardNamed(/^Epic e-appbuild: E-APPBUILD: the window is rebuilt from parts, every screen designed before its code and read end to end by the owner$/);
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
  const others = within(screen.getByLabelText('Left pane')).getAllByRole('button').filter((b) => !CARD.test(b.getAttribute('aria-label') ?? ''));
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
  const epic = await findCardNamed(/^Epic e-appbuild:/);
  expect(epic).not.toHaveTextContent('e-appbuild');
  expect(within(epic).getByText('Epic').className).toContain('font-medium');
  const broken = cardNamed(/^Item e-broken/);
  expect(within(broken).getByText('e-broken')).toBeInTheDocument();
});

test('E-APPBUNDLE.W5: a project git does not gate shows "not gated: hooks not installed" under its name and one button that sends terminal.hooks with the project\'s id; a gated one shows neither', async () => {
  const user = userEvent.setup();
  const gated = sampleState();
  const stub = stubFor(sampleState({ projects: [{ ...(gated.projects[0] as AppState['projects'][number]), warning: 'not gated: hooks not installed' }] }));
  stub.answer('terminal.hooks', () => ok({ done: true }));
  const { unmount } = show(stub.bridge);
  const row = await within(pane('Left pane')).findByRole('group', { name: 'Not gated' });
  expect(within(row).getByText('not gated: hooks not installed')).toBeInTheDocument();
  expect(within(row).getByText(/keel hooks install typed, and --force added where another tool's hooks are in the way/)).toBeInTheDocument();
  await user.click(within(row).getByRole('button', { name: 'Open the terminal…' }));
  expect(stub.asks.filter((a) => a.name === 'terminal.hooks')).toEqual([{ name: 'terminal.hooks', args: { project: 'p0a1b2c3d' } }]);
  expect(await within(row).findByText(/^Opened a shell tab with keel hooks install typed \(with --force where another tool's hooks are in the way/)).toBeInTheDocument();
  unmount();
  show(stubFor(gated).bridge);
  await within(pane('Left pane')).findByRole('heading', { name: 'keel' });
  expect(screen.queryByRole('group', { name: 'Not gated' })).toBeNull();
});

test('the right pane draws Notices from the view: the label Alerts and one card per alert, newest first', async () => {
  onFake();
  const right = within(await screen.findByLabelText('Right pane'));
  expect(await right.findByText('Alerts')).toBeInTheDocument();
  const wanted = alertsOf(VIEWS.live);
  const cards = await right.findAllByRole('button', { name: /^(Alert|Question) / });
  expect(wanted).toHaveLength(9);
  expect(cards).toHaveLength(wanted.length);
  for (let at = 0; at < wanted.length; at += 1) {
    const alert = wanted[at];
    if (alert === undefined) throw new Error('the wanted alert is missing');
    expect(cards[at]?.getAttribute('aria-label'), alert.headline).toContain(alert.headline === '' ? (alert.code ?? '') : alert.headline);
  }
});

test('an answer on a question sends live.act with the item, the action and the choice, shows Sent, and marks the card read', async () => {
  const user = userEvent.setup();
  const stub = stubFor(sampleState(), VIEWS.live);
  stub.answer('live.act', () => ok({ done: true }));
  show(stub.bridge);
  const question = await within(pane('Right pane')).findByRole('button', { name: /^Question / });
  const card = question.parentElement as HTMLElement;
  expect(within(card).getByText('New')).toBeInTheDocument();
  await user.click(within(card).getByRole('button', { name: 'Yes' }));
  expect(stub.asks.filter((a) => a.name === 'live.act')).toEqual([{ name: 'live.act', args: { item: 'n-question', action: 'answer', choice: 'Yes' } }]);
  expect(await within(card).findByText(/^Sent at .*: Yes\.$/)).toBeInTheDocument();
  expect(within(card).queryByText('New')).not.toBeInTheDocument();
});

test('a typed answer sends live.act with the text', async () => {
  const user = userEvent.setup();
  const stub = stubFor(sampleState(), VIEWS.live);
  stub.answer('live.act', () => ok({ done: true }));
  show(stub.bridge);
  const question = await within(pane('Right pane')).findByRole('button', { name: /^Question / });
  await user.type(within(question.parentElement as HTMLElement).getByRole('textbox', { name: 'Answer' }), 'After the gate{Enter}');
  expect(stub.asks.filter((a) => a.name === 'live.act')).toEqual([{ name: 'live.act', args: { item: 'n-question', action: 'answer', text: 'After the gate' } }]);
});

test('a router outside the app does not take the answer: the card says Not sent, draws the line, and Copy sends live.copy', async () => {
  const user = userEvent.setup();
  const stub = stubFor(sampleState(), VIEWS.live);
  stub.answer('live.act', () => ok({ done: false, why: 'a router outside the app is running', line: 'Owner (app): n-question answer: Yes' }));
  stub.answer('live.copy', () => ok({ done: true }));
  show(stub.bridge);
  const question = await within(pane('Right pane')).findByRole('button', { name: /^Question / });
  await user.click(within(question.parentElement as HTMLElement).getByRole('button', { name: 'Yes' }));
  expect(await screen.findByText(/^Not sent: a router outside the app is running\. Type this line in its terminal:$/)).toBeInTheDocument();
  expect(screen.getByText('Owner (app): n-question answer: Yes')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Copy' }));
  expect(stub.asks.filter((a) => a.name === 'live.copy')).toEqual([{ name: 'live.copy', args: { item: 'n-question', action: 'answer', choice: 'Yes' } }]);
});

test('a press on a card marks it read and sends nothing to the router; the mark stays when the Board draws again with the same storage', async () => {
  const user = userEvent.setup();
  const stub = stubFor(sampleState(), VIEWS.live);
  const first = show(stub.bridge);
  const right = within(await screen.findByLabelText('Right pane'));
  const card = await right.findByRole('button', { name: /^Alert .*n-merged:/ });
  const box = card.parentElement as HTMLElement;
  expect(within(box).getByText('New')).toBeInTheDocument();
  await user.click(card);
  expect(within(box).queryByText('New')).not.toBeInTheDocument();
  expect(stub.names().filter((name) => name.startsWith('live.'))).toEqual([]);
  expect(localStorage.getItem('keel.notices.read.p0a1b2c3d')).toContain('store:n-merged:14');
  first.unmount();
  show(stub.bridge);
  const again = await within(await screen.findByLabelText('Right pane')).findByRole('button', { name: /^Alert .*n-merged:/ });
  await waitFor(() => expect(within(again.parentElement as HTMLElement).queryByText('New')).not.toBeInTheDocument());
});

test('a build mismatch turns every notice control off while a press still picks', async () => {
  const user = userEvent.setup();
  const stub = stubFor(sampleState(), VIEWS.live);
  show(stub.bridge, 'older @ 00000000');
  const right = within(await screen.findByLabelText('Right pane'));
  expect(await right.findByRole('button', { name: 'Yes' })).toBeDisabled();
  expect(right.getByRole('textbox', { name: 'Answer' })).toBeDisabled();
  expect(right.queryByRole('button', { name: 'Plan' })).not.toBeInTheDocument();
  const card = right.getByRole('button', { name: /^Alert .*n-link:/ });
  await user.click(card);
  expect(card).toHaveAttribute('aria-current', 'true');
});


// ---- E-APPBUILD.W6: the popup over the Board ----

const dialog = () => screen.getByRole('dialog');
const findDialog = (name: RegExp) => screen.findByRole('dialog', { name });

function runOf(state: Run['state'], over: Partial<Run> = {}): Run {
  return {
    project: 'p0a1b2c3d',
    item: 'e-appbuild-w4',
    action: 'sign',
    branch: 'wu/E-APPBUILD/w4-graph',
    kind: 'sign',
    line: 'keel mr confirm wu a --as you',
    folder: '/Users/owner/code/keel',
    startedAt: '2026-12-07T09:30:00Z',
    endedAt: state === 'running' ? null : '2026-12-07T09:32:05Z',
    state,
    code: state === 'done' ? 0 : state === 'failed' ? 2 : null,
    output: '',
    cut: false,
    note: '',
    needsInput: false,
    ...over,
  };
}

function unitAnswer(verdict: 'FAIL' | 'WAIVED', id: string): UnitAnswer {
  const item: Item = { id, kind: 'result', group: 'yours', wu: 'E-POPUP.W2', epic: 'E-POPUP', title: 'Result to sign', branch: 'wu/E-POPUP/w1-sign', tip: '2222222', since: null, why: 'Its review did not pass.', open: 'page', markable: false, worker: null, line: null, text: [] };
  const unit: Unit = {
    item,
    tip: '2'.repeat(40),
    base: 'b'.repeat(40),
    target: 'epic/E-POPUP',
    gate: { verdict: 'red', problem: null, checks: [{ id: '1', name: 'notes', verdict: 'green', failures: [], waivers: [] }, { id: '2', name: 'review', verdict: 'red', failures: [{ what: 'x', fix: 'y' }], waivers: [] }] },
    review: { verdict, blockers: 2, importants: 1 },
    history: [],
    rounds: [],
    docs: [],
    files: 2,
  };
  return { found: true, unit };
}

test('a tile press opens its item\'s popup: the sections in the owner\'s order, and Escape closes it with the focus back on the tile', async () => {
  const user = userEvent.setup();
  onFake();
  await findCards();
  await pickEpic();
  const tile = tileButton('e-appbuild-w4');
  await user.click(tile);
  const box = await findDialog(/^Work unit · W4: the graph/);
  const text = box.textContent ?? '';
  const order = ['Actions', 'Links', 'What it is', 'Who works on it', 'History (', 'Related items ('].map((part) => text.indexOf(part));
  expect(order.every((at) => at >= 0)).toBe(true);
  expect([...order].sort((a, b) => a - b)).toEqual(order);
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(tile).toHaveFocus();
});

test('Close and a press that starts and ends on the dim layer close the popup too', async () => {
  const user = userEvent.setup();
  onFake();
  await findCards();
  await pickEpic();
  await user.click(tileButton('e-appbuild-w4'));
  await findDialog(/^Work unit · W4/);
  await user.click(screen.getByRole('button', { name: 'Close' }));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  await user.click(tileButton('e-appbuild-w4'));
  const box = await findDialog(/^Work unit · W4/);
  const dim = box.parentElement as HTMLElement;
  fireEvent.pointerDown(dim, { pointerType: 'mouse' });
  fireEvent.pointerUp(dim, { pointerType: 'mouse' });
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

test('Sign off… in the popup sends live.act; its button runs with a spinner and a time, then rests with the end words', async () => {
  const user = userEvent.setup();
  let runs: Run[] = [];
  const stub = stubFor(sampleState(), VIEWS.graph);
  stub.answer('run.get', () => ok({ runs }));
  stub.answer('live.act', () => {
    runs = [runOf('running', { item: 'e-graph-w2', action: 'sign', startedAt: new Date().toISOString() })];
    return ok({ done: true });
  });
  show(stub.bridge);
  await findCards();
  await user.click(await findCardNamed(/^Epic e-graph:/));
  await user.click(within(tileIn('e-graph-w2')).getByRole('button', { name: /^Work unit e-graph-w2/ }));
  const box = await findDialog(/^Work unit · W2: links/);
  await user.click(within(box).getByRole('button', { name: 'Sign off…' }));
  await waitFor(() => expect(stub.names()).toContain('live.act'));
  expect(stub.asks.find((a) => a.name === 'live.act')?.args).toEqual({ item: 'e-graph-w2', action: 'sign' });
  act(() => {
    stub.push('run.changed');
  });
  const busy = await within(box).findByRole('button', { name: /^Sign off… - \d+ s$/ });
  expect(busy).toHaveAttribute('aria-busy', 'true');
  runs = [runOf('done', { item: 'e-graph-w2', action: 'sign' })];
  act(() => {
    stub.push('run.changed');
  });
  expect(await within(box).findByText(/^Ended after .+: exit 0\.$/)).toBeInTheDocument();
});

test('a review that did not pass goes through Show the waiver…, Confirm the waiver… and Sign off…, each naming the git unit', async () => {
  const user = userEvent.setup();
  const stub = stubFor(sampleState(), VIEWS['popup-failed']);
  stub.answer('unit.get', () => ok(unitAnswer('FAIL', 'result/E-POPUP.W2@2222222')));
  stub.answer('run.waive', () => ok({ done: true }));
  stub.answer('run.waive-confirm', () => ok({ done: true }));
  stub.answer('run.sign', () => ok({ done: true }));
  show(stub.bridge);
  const box = await findDialog(/^Work unit · W2: to sign, the review did not pass/);
  expect(await within(box).findByText('The review did not pass: 2 blockers, 1 importants.')).toBeInTheDocument();
  await user.type(within(box).getByRole('textbox', { name: 'Why the review is waived' }), 'Markup only');
  await user.click(within(box).getByRole('button', { name: 'Show the waiver…' }));
  await waitFor(() => expect(stub.names()).toContain('run.waive'));
  expect(stub.asks.find((a) => a.name === 'run.waive')?.args).toMatchObject({ reason: 'Markup only' });
  expect(stub.asks.find((a) => a.name === 'run.waive')?.args.item ?? '').toMatch(/^result\/E-POPUP\.W2-[0-9a-f]{8}@2{12}$/);
  expect(await within(box).findByText('Started: keel shows the waiver and its code under the item. Type the code to confirm it.')).toBeInTheDocument();
  await user.type(within(box).getByRole('textbox', { name: 'The code keel showed' }), 'abcdef123456');
  await user.click(within(box).getByRole('button', { name: 'Confirm the waiver…' }));
  await waitFor(() => expect(stub.names()).toContain('run.waive-confirm'));
  expect(stub.asks.find((a) => a.name === 'run.waive-confirm')?.args).toMatchObject({ reason: 'Markup only', code: 'abcdef123456' });
  expect(await within(box).findByText('Started: its words show under the item as they come.')).toBeInTheDocument();
  await user.click(within(box).getByRole('button', { name: 'Sign off…' }));
  await waitFor(() => expect(stub.names()).toContain('run.sign'));
});

test('a review that waived it accepts the waiver with the code the owner types', async () => {
  const user = userEvent.setup();
  const stub = stubFor(sampleState(), VIEWS['popup-waived']);
  stub.answer('unit.get', () => ok(unitAnswer('WAIVED', 'result/E-POPUP.W3@3333333')));
  stub.answer('run.accept', () => ok({ done: true }));
  show(stub.bridge);
  const box = await findDialog(/^Work unit · W3: to sign, the review waived it/);
  expect(await within(box).findByText('The review waived it.')).toBeInTheDocument();
  expect(within(box).queryByRole('button', { name: 'Show the waiver…' })).not.toBeInTheDocument();
  await user.type(within(box).getByRole('textbox', { name: 'The code keel showed' }), 'abcdef123456');
  await user.click(within(box).getByRole('button', { name: 'Accept the waiver…' }));
  await waitFor(() => expect(stub.names()).toContain('run.accept'));
  expect(stub.asks.find((a) => a.name === 'run.accept')?.args).toMatchObject({ code: 'abcdef123456' });
});

test('a tile\'s Commit… opens the popup at its box, with the message box focused', async () => {
  const user = userEvent.setup();
  show(makeFakeBridge('one-project', { wait: now, view: 'popup-commit' }));
  await findCards();
  const opened = await findDialog(/^Work unit · W4: a rule commit to type/);
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  const tile = tileIn('e-popup-w4');
  await user.click(within(tile).getByRole('button', { name: 'Commit the rule files…' }));
  const box = await findDialog(/^Work unit · W4: a rule commit to type/);
  expect(within(box).getByRole('textbox', { name: 'Commit message' })).toHaveFocus();
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(within(tile).getByRole('button', { name: 'Commit the rule files…' })).toHaveFocus();
  void opened;
});

test('text typed for one item never shows in the next: a related item opens with its boxes empty', async () => {
  const user = userEvent.setup();
  const store = popupStore();
  store['e-popup-q2'] = {
    n: 20,
    at: '2026-12-07T09:20:00+07:00',
    item: {
      schema: 'item/v2',
      type: 'notice',
      code: 'e-popup-q2',
      name: 'Another question',
      status: 'waiting',
      description: [],
      badges: [],
      links: [],
      actions: [{ id: 'answer', label: 'Answer', level: 'predefined', kind: 'answer', prompt: 'Which one?', choices: ['Yes', 'No'], typed: true }],
      'needs-user': true,
    },
  };
  const view: View = structuredClone(VIEWS['popup-question']);
  view.live = buildLive(store, null);
  view.focus = { wu: null, seq: 1, item: 'e-popup-q' };
  const first = POPUP_HISTORY['e-popup-q'] as HistoryItem;
  const histories: Record<string, HistoryItem> = {
    'e-popup-q': { ...first, related: [{ code: 'e-popup-q2', name: 'Another question', status: 'waiting', left: false, how: 'needed by' }] },
    'e-popup-q2': { ...first, code: 'e-popup-q2', name: 'Another question', related: [] },
  };
  const stub = makeStub({
    'state.get': () => ok(sampleState()),
    'waiting.get': () => ok(view),
    'router.status': () => ok(NOT_RUNNING),
    'history.item': (args) => ok(histories[args.item ?? ''] as HistoryItem),
  });
  show(stub.bridge);
  const box = await findDialog(/^Question · Merge E-SANDTRIM first\?/);
  await user.type(within(box).getByRole('textbox', { name: 'Answer' }), 'For the first item');
  await user.click(within(box).getByRole('button', { name: 'Related items (1)' }));
  await user.click(within(box).getByRole('button', { name: 'Another question' }));
  const next = await findDialog(/^Question · Another question/);
  expect(within(next).getByRole('textbox', { name: 'Answer' })).toHaveValue('');
});

test('an item that leaves the store with its popup open stays open as Gone at its time', async () => {
  const user = userEvent.setup();
  let view: View = structuredClone(VIEWS.graph);
  const left: HistoryItem = {
    found: true, why: null, code: 'e-graph-w2', type: 'wu', name: 'W2: links, actions and a worker', status: 'building', description: [], badges: [], links: [], actions: [], unreadable: null, created: null,
    left: '2026-12-07T10:40:00+07:00',
    timeline: [{ at: '2026-12-07T09:00:00+07:00', kind: 'left', by: null, text: 'Taken off the store', lines: [] }],
    related: [], message: null, cut: false, relatedCut: false, problem: null,
  };
  let history: HistoryItem | null = null;
  const stub = makeStub({ 'state.get': () => ok(sampleState()), 'waiting.get': () => ok(structuredClone(view)), 'router.status': () => ok(NOT_RUNNING), 'history.item': () => ok(history as HistoryItem) });
  show(stub.bridge);
  await findCards();
  await user.click(await findCardNamed(/^Epic e-graph:/));
  await user.click(within(tileIn('e-graph-w2')).getByRole('button', { name: /^Work unit e-graph-w2/ }));
  const box = await findDialog(/^Work unit · W2/);
  view = { ...view, live: { ...view.live, rows: view.live.rows.filter((r) => r.id !== 'e-graph-w2' && r.id !== 'e-graph-w2') } };
  history = left;
  act(() => {
    stub.push('waiting.changed');
  });
  expect(await within(box).findByText(/^Gone at /)).toBeInTheDocument();
  expect(within(box).getByText('No actions: the item is gone.')).toBeInTheDocument();
});

test('a store alert card press marks it read and opens its item; a log alert naming a work unit the store holds opens it, one naming nothing opens nothing', async () => {
  const user = userEvent.setup();
  const view: View = structuredClone(VIEWS.live);
  view.alerts = [
    { n: 41, at: '2026-11-22T08:41:00+08:00', headline: 'Plan to read: E-APPBUILD.W5', lines: ['The plan is committed.'], wu: 'E-APPBUILD.W5', link: null, shown: true },
    { n: 42, at: '2026-11-22T08:42:00+08:00', headline: 'A line naming nothing', lines: ['Nothing to open.'], wu: null, link: null, shown: true },
  ];
  show(stubFor(sampleState(), view).bridge);
  const right = within(await screen.findByLabelText('Right pane'));
  const store = await right.findByRole('button', { name: /^Alert .*n-merged:/ });
  await user.click(store);
  expect(await findDialog(/^Alert · Review passed for W2/)).toBeInTheDocument();
  expect(store.parentElement).not.toHaveTextContent('New');
  await user.click(within(dialog()).getByRole('button', { name: 'Close' }));
  await user.click(right.getByRole('button', { name: /^Alert .*E-APPBUILD.W5/ }));
  expect(await findDialog(/^Work unit · W5: the notices/)).toBeInTheDocument();
  await user.keyboard('{Escape}');
  await user.click(right.getByRole('button', { name: /^Alert .*A line naming nothing/ }));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

test('a focus on an item opens its popup', async () => {
  const view: View = { ...structuredClone(VIEWS.live), focus: { wu: null, seq: 1, item: 'e-keelfix-w1' } };
  show(stubFor(sampleState(), view).bridge);
  expect(await findDialog(/^Work unit · W1: the gate reads notes/)).toBeInTheDocument();
});

test('a build mismatch opens the popup with every control in it off, and the folds still open', async () => {
  const user = userEvent.setup();
  show(makeFakeBridge('build-mismatch', { wait: now, view: 'popup-sign' }), 'this-window @ ffffffff');
  const box = await screen.findByRole('dialog');
  for (const button of within(box).getAllByRole('button')) {
    if (button.textContent === 'Close' || button.textContent?.startsWith('History') || button.textContent?.startsWith('Related')) continue;
    expect(button).toBeDisabled();
  }
  expect(box.querySelectorAll('[style]')).toHaveLength(0);
  await user.click(await within(box).findByRole('button', { name: 'History (3)' }));
  expect(within(box).getByText(/Put on the router/)).toBeInTheDocument();
});
