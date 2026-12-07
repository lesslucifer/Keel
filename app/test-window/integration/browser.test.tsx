// The browser mode's entry against the fake: ?state= picks the scenario, the page says it runs on
// fixtures, and the board under it shows the scenario's project.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, expect, test, vi } from 'vitest';
import { BrowserApp } from '../../src/window/browser.tsx';
import { SCENARIO_NAMES } from '../../src/window/fake/fixtures.ts';


/** The left pane's cards: the middle's tiles carry the same names, so the cards are asked for inside the left pane. */
const leftCards = (name: RegExp) => within(screen.getByLabelText('Left pane')).getAllByRole('button', { name });
const findLeftCards = async (name: RegExp) => within(await screen.findByLabelText('Left pane')).findAllByRole('button', { name });

test('?state=no-project draws the board under the banner: the left pane says No project and offers Add project', async () => {
  render(<BrowserApp search="?state=no-project" />);
  expect(screen.getByText('Browser mode: fixtures, not your Mac')).toBeInTheDocument();
  expect(await screen.findByRole('heading', { name: 'No project' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Add project' })).toBeInTheDocument();
});

test('no ?state= draws the default, one project: the board names the fixture project and holds its root cards', async () => {
  render(<BrowserApp search="" />);
  expect(await screen.findByRole('heading', { name: 'keel' })).toBeInTheDocument();
  expect((await findLeftCards(/^(Epic|Work unit|Step|Item) /)).length).toBe(7);
});

test('the page says it runs on fixtures, names the scenario and links each one', async () => {
  render(<BrowserApp search="?state=tool-missing" />);
  expect(screen.getByText('Browser mode: fixtures, not your Mac')).toBeInTheDocument();
  const nav = screen.getByRole('navigation', { name: 'Fixture states' });
  for (const name of SCENARIO_NAMES) {
    const link = within(nav).getByRole('link', { name });
    expect(link).toHaveAttribute('href', `?state=${name}`);
  }
  expect(within(nav).getByRole('link', { name: 'tool-missing' })).toHaveAttribute('aria-current', 'page');
});

test('a popup view opens its item in the popup over the Board', async () => {
  render(<BrowserApp search="?state=one-project&view=popup-sign" />);
  expect(await screen.findByRole('dialog', { name: /Work unit · W1: to sign, the review passed/ })).toBeInTheDocument();
});

test('the gone popup view opens an item the store no longer holds: Gone at its time, no actions', async () => {
  render(<BrowserApp search="?state=one-project&view=popup-gone" />);
  const dialog = await screen.findByRole('dialog', { name: /Work unit · A work unit that left the store/ });
  expect(within(dialog).getByText(/^Gone at /)).toBeInTheDocument();
  expect(within(dialog).getByText('No actions: the item is gone.')).toBeInTheDocument();
});

test('?page=parts draws the parts page in place of the banner and the app', () => {
  render(<BrowserApp search="?page=parts" />);
  expect(screen.getByRole('heading', { level: 1, name: 'Parts' })).toBeInTheDocument();
  expect(screen.queryByText('Browser mode: fixtures, not your Mac')).not.toBeInTheDocument();
  expect(screen.queryByRole('navigation', { name: 'Screens' })).not.toBeInTheDocument();
});

test('any other ?page draws the board, and the banner\'s Parts link keeps the forced world', async () => {
  render(<BrowserApp search="?page=nope&scheme=dark" />);
  expect(await screen.findByRole('heading', { name: 'keel' })).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Parts' })).toHaveAttribute('href', '?page=parts&scheme=dark');
});

test('?scheme=dark and ?scheme=light force one world on the page\'s root; no ?scheme= follows the Mac', () => {
  const { unmount } = render(<BrowserApp search="?state=tool-missing&scheme=dark" />);
  expect(document.documentElement.dataset.scheme).toBe('dark');
  unmount();
  render(<BrowserApp search="?scheme=light" />).unmount();
  expect(document.documentElement.dataset.scheme).toBe('light');
  render(<BrowserApp search="?scheme=sepia" />);
  expect(document.documentElement.dataset.scheme).toBeUndefined();
});

test('the appearance links keep the scenario, and the scenario links keep the forced world', () => {
  render(<BrowserApp search="?state=tool-missing&scheme=dark" />);
  const looks = screen.getByRole('navigation', { name: 'Appearance' });
  expect(within(looks).getByRole('link', { name: 'Follow the Mac' })).toHaveAttribute('href', '?state=tool-missing');
  expect(within(looks).getByRole('link', { name: 'Light' })).toHaveAttribute('href', '?state=tool-missing&scheme=light');
  expect(within(looks).getByRole('link', { name: 'Dark' })).toHaveAttribute('aria-current', 'page');
  const states = screen.getByRole('navigation', { name: 'Fixture states' });
  expect(within(states).getByRole('link', { name: 'no-project' })).toHaveAttribute('href', '?state=no-project&scheme=dark');
});

test('the view links pick a waiting view and keep the scenario and the forced world; every other link keeps the view', () => {
  render(<BrowserApp search="?state=tool-missing&view=every-kind&scheme=dark" />);
  const views = screen.getByRole('navigation', { name: 'Fixture views' });
  expect(within(views).getByRole('link', { name: 'every-kind' })).toHaveAttribute('aria-current', 'page');
  expect(within(views).getByRole('link', { name: 'its own view' })).toHaveAttribute('href', '?state=tool-missing&scheme=dark');
  expect(within(views).getByRole('link', { name: 'not-heard' })).toHaveAttribute('href', '?state=tool-missing&view=not-heard&scheme=dark');
  const states = screen.getByRole('navigation', { name: 'Fixture states' });
  expect(within(states).getByRole('link', { name: 'no-project' })).toHaveAttribute('href', '?state=no-project&view=every-kind&scheme=dark');
  const looks = screen.getByRole('navigation', { name: 'Appearance' });
  expect(within(looks).getByRole('link', { name: 'Light' })).toHaveAttribute('href', '?state=tool-missing&view=every-kind&scheme=light');
});

test('the banner links to the two notices views, and ?view= draws each pane', async () => {
  render(<BrowserApp search="?view=notices-many" />);
  const views = screen.getByRole('navigation', { name: 'Fixture views' });
  expect(within(views).getByRole('link', { name: 'notices-many' })).toHaveAttribute('aria-current', 'page');
  expect(within(views).getByRole('link', { name: 'notices-empty' })).toHaveAttribute('href', '?state=one-project&view=notices-empty');
  expect(await screen.findByRole('button', { name: 'Show more' })).toBeInTheDocument();
});

test('?view=notices-empty says No alerts yet in the right pane', async () => {
  render(<BrowserApp search="?view=notices-empty" />);
  expect(await screen.findByText('No alerts yet.')).toBeInTheDocument();
});

test('the router links pick a router state and keep the scenario, the view and the forced world; every other link keeps the router', () => {
  render(<BrowserApp search="?state=one-project&view=not-heard&router=running&scheme=dark" />);
  const routers = screen.getByRole('navigation', { name: 'Fixture routers' });
  expect(within(routers).getAllByRole('link').map((a) => a.textContent)).toEqual(['router not-running', 'router running', 'router stopped', 'router could-not-start', 'router lost', 'router outside']);
  expect(within(routers).getByRole('link', { name: 'router running' })).toHaveAttribute('aria-current', 'page');
  expect(within(routers).getByRole('link', { name: 'router lost' })).toHaveAttribute('href', '?state=one-project&view=not-heard&router=lost&scheme=dark');
  expect(within(routers).getByRole('link', { name: 'router not-running' })).toHaveAttribute('href', '?state=one-project&view=not-heard&scheme=dark');
  const states = screen.getByRole('navigation', { name: 'Fixture states' });
  expect(within(states).getByRole('link', { name: 'no-project' })).toHaveAttribute('href', '?state=no-project&view=not-heard&router=running&scheme=dark');
  const views = screen.getByRole('navigation', { name: 'Fixture views' });
  expect(within(views).getByRole('link', { name: 'its own view' })).toHaveAttribute('href', '?state=one-project&router=running&scheme=dark');
  const looks = screen.getByRole('navigation', { name: 'Appearance' });
  expect(within(looks).getByRole('link', { name: 'Light' })).toHaveAttribute('href', '?state=one-project&view=not-heard&router=running&scheme=light');
});

test('with no router named the default link, not running, is the current one, and an unknown router is the default', () => {
  render(<BrowserApp search="?router=<b>x</b>" />);
  const routers = screen.getByRole('navigation', { name: 'Fixture routers' });
  expect(within(routers).getByRole('link', { name: 'router not-running' })).toHaveAttribute('aria-current', 'page');
});

// ---- The owner's remark 4 of the W3 look: every switch is plain, and says where to look ----

const CARD_NAME = /^(Epic|Work unit|Step|Item) /;
const status = () => screen.getByRole('status');

afterEach(() => {
  window.history.replaceState(null, '', '/');
  vi.useRealTimers();
});

test('the active choice of each group is a solid pill, the others plain, and one line says what is showing', async () => {
  render(<BrowserApp search="?state=slow&router=lost&view=not-heard&scheme=dark" />);
  for (const [group, name] of [['Fixture states', 'slow'], ['Fixture routers', 'router lost'], ['Fixture views', 'not-heard'], ['Appearance', 'Dark']] as const) {
    const nav = screen.getByRole('navigation', { name: group });
    for (const link of within(nav).getAllByRole('link')) expect(link.className.includes('bg-primary'), `${group}: ${link.textContent}`).toBe(link.textContent === name);
  }
  expect(screen.getByText(/^Showing:/)).toHaveTextContent('Showing: slow · router lost · view not-heard · dark');
});

test('the groups are labelled, and the status line first says where to look for the scenario', () => {
  render(<BrowserApp search="?state=no-project" />);
  for (const label of ['Scenario (opens the window again)', 'Router chip', 'View', 'Day and night']) expect(screen.getByText(label)).toBeInTheDocument();
  expect(status()).toHaveTextContent('Look at the top of the left pane: No project and Add project at the top');
  expect(status()).not.toHaveTextContent('You changed');
});

test('a click on a router link changes the chip in place: the page is not reloaded, the address and the status line follow, and the pane sizes stay', async () => {
  const user = userEvent.setup();
  render(<BrowserApp search="" />);
  await findLeftCards(CARD_NAME);
  const left = screen.getByRole('separator', { name: 'Resize the left pane' });
  left.focus();
  await user.keyboard('{Shift>}{ArrowRight}{/Shift}');
  const size = left.getAttribute('aria-valuenow');
  await user.click(screen.getByRole('link', { name: 'router running' }));
  expect(await screen.findByText('Running', { selector: 'span' })).toBeInTheDocument();
  expect(window.location.search).toBe('?state=one-project&router=running');
  expect(status()).toHaveTextContent('You changed router to running.');
  expect(status()).toHaveTextContent('Look at the router chip in the left pane');
  expect(status()).toHaveTextContent('The chip says Running since');
  expect(screen.getByRole('link', { name: 'router running' })).toHaveAttribute('aria-current', 'page');
  expect(screen.getByRole('separator', { name: 'Resize the left pane' })).toHaveAttribute('aria-valuenow', size ?? '');
});

test('a view and an appearance link change in place too, and the pick stays', async () => {
  const user = userEvent.setup();
  render(<BrowserApp search="" />);
  const cards = await findLeftCards(CARD_NAME);
  await user.click(cards[2] as HTMLElement);
  await user.click(screen.getByRole('link', { name: 'after-restart' }));
  expect(window.location.search).toBe('?state=one-project&view=after-restart');
  expect(status()).toHaveTextContent('You changed view to after-restart.');
  await waitFor(() => expect(leftCards(CARD_NAME)[2]).toHaveAttribute('aria-current', 'true'));
  await user.click(screen.getByRole('link', { name: 'Dark' }));
  expect(document.documentElement.dataset.scheme).toBe('dark');
  expect(status()).toHaveTextContent('You changed the look to dark.');
  expect(status()).toHaveTextContent('Nothing to look at: The whole page in its night colours.');
});

test('a new scenario opens the window again: no-project shows No project and Add project', async () => {
  const user = userEvent.setup();
  render(<BrowserApp search="" />);
  await findLeftCards(CARD_NAME);
  await user.click(screen.getByRole('link', { name: 'no-project' }));
  expect(await screen.findByRole('heading', { name: 'No project' })).toBeInTheDocument();
  expect(window.location.search).toBe('?state=no-project');
  expect(within(screen.getByLabelText('Left pane')).queryAllByRole('button', { name: CARD_NAME })).toEqual([]);
});

test('a choice the Board does not draw says so, with nothing to look at', async () => {
  const user = userEvent.setup();
  render(<BrowserApp search="" />);
  await user.click(screen.getByRole('link', { name: 'tool-missing' }));
  expect(status()).toHaveTextContent('Nothing to look at: The Board draws nothing different');
  expect(document.querySelector('[data-look-frame]')).toBeNull();
});

test('a click with a modifier key is left to the browser: it opens the link, and the page does not switch', async () => {
  render(<BrowserApp search="" />);
  await findLeftCards(CARD_NAME);
  fireEvent.click(screen.getByRole('link', { name: 'router running' }), { ctrlKey: true });
  expect(window.location.search).toBe('');
  expect(screen.getByRole('link', { name: 'router not-running' })).toHaveAttribute('aria-current', 'page');
});

test('the region a change lands in is framed after the Board redraws, for three seconds, and the status line says it is framed', async () => {
  vi.useFakeTimers();
  render(<BrowserApp search="?state=one-project" />);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(50);
  });
  fireEvent.click(screen.getByRole('link', { name: 'router lost' }));
  expect(document.querySelector('[data-look-frame]')).toBeNull();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(400);
  });
  const frame = document.querySelector('[data-look-frame]');
  expect(frame).not.toBeNull();
  expect(frame?.querySelector('rect')).not.toBeNull();
  expect(status()).toHaveTextContent('Look at the router chip in the left pane (framed):');
  await act(async () => {
    await vi.advanceTimersByTimeAsync(3100);
  });
  expect(document.querySelector('[data-look-frame]')).toBeNull();
  expect(status()).not.toHaveTextContent('(framed)');
});

test('every region a look names is on the board: left, project, router, cards and the middle', async () => {
  render(<BrowserApp search="" />);
  await findLeftCards(CARD_NAME);
  for (const region of ['left', 'project', 'router', 'cards', 'middle']) expect(document.querySelector(`[data-look="${region}"]`), region).not.toBeNull();
});

test('the empty-store view says Nothing yet, and the focus-item view picks the card of the focused item', async () => {
  const user = userEvent.setup();
  render(<BrowserApp search="" />);
  await findLeftCards(CARD_NAME);
  await user.click(screen.getByRole('link', { name: 'focus-item' }));
  await waitFor(() => expect(within(screen.getByLabelText('Left pane')).getByRole('button', { name: /^Epic e-keelfix:/ })).toHaveAttribute('aria-current', 'true'));
  await user.click(screen.getByRole('link', { name: 'empty-store' }));
  await waitFor(() => expect(screen.getAllByText('Nothing yet: the router has published no epic or work unit.')).toHaveLength(2));
});

test('the items view draws two cards, as its look says: an epic with parts and an item that cannot be read', async () => {
  render(<BrowserApp search="?view=items" />);
  const cards = await findLeftCards(CARD_NAME);
  expect(cards.map((c) => c.getAttribute('aria-label')?.split(':')[0])).toEqual(['Epic e-applive', 'Item w2-probe']);
});

test('banner=off draws the window alone: no banner, no link of it, the Board as before', async () => {
  render(<BrowserApp search="?state=one-project&banner=off" />);
  expect(await screen.findByRole('heading', { name: 'keel' })).toBeInTheDocument();
  expect(screen.queryByText('Browser mode: fixtures, not your Mac')).not.toBeInTheDocument();
  expect(screen.queryByRole('navigation', { name: 'Fixture states' })).not.toBeInTheDocument();
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
  expect(screen.getByRole('main')).toBeInTheDocument();
});
