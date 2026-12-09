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

// ---- E-APPBUILD.W8: one walk per kept flow, so the owner's browser look and the tests press the same buttons ----

const notDone = (what: RegExp) => screen.findByText(what, undefined, { timeout: 3000 });

test('F1: the browser world draws the cards and the picked epic\'s graph', async () => {
  const user = userEvent.setup();
  render(<BrowserApp search="" />);
  const cards = await findLeftCards(CARD_NAME);
  expect(cards).toHaveLength(7);
  await user.click(within(screen.getByLabelText('Left pane')).getByRole('button', { name: /^Epic e-empty:/ }));
  expect(within(screen.getByRole('main')).getByRole('button', { name: /^Epic e-empty:/ })).toBeInTheDocument();
});

test('F2: Add project sends projects.add and the board names the new project; Open the terminal sends terminal.hooks', async () => {
  const user = userEvent.setup();
  const first = render(<BrowserApp search="?state=no-project" />);
  await user.click(await screen.findByRole('button', { name: 'Add project' }));
  expect(await screen.findByRole('heading', { name: 'keel' })).toBeInTheDocument();
  first.unmount();

  render(<BrowserApp search="?state=long-values" />);
  const row = await within(screen.getByLabelText('Left pane')).findByRole('group', { name: 'Not gated' });
  await user.click(within(row).getByRole('button', { name: 'Open the terminal…' }));
  expect(await notDone(/^Not done: fake: the browser mode has no terminal/)).toBeInTheDocument();
});

test('F4: a press on an alert card opens that item\'s popup', async () => {
  const user = userEvent.setup();
  render(<BrowserApp search="" />);
  const right = within(await screen.findByLabelText('Right pane'));
  const alert = await right.findByRole('button', { name: /^Alert .*n-merged:/ });
  await user.click(alert);
  expect(await screen.findByRole('dialog', { name: /^Alert · Review passed for W2/ })).toBeInTheDocument();
});

test('F5: a link in the popup sends live.link and the browser says it opens no link', async () => {
  const user = userEvent.setup();
  render(<BrowserApp search="?view=popup-sign" />);
  const box = await screen.findByRole('dialog', { name: /^Work unit · W1: to sign, the review passed/ });
  await user.click(within(box).getByRole('button', { name: 'Code changes' }));
  // The browser mode opens no link and shows no note for one (the popup's own link answer is not drawn):
  // the press goes through and the popup stays. flows.test.tsx (F5) asserts the request itself.
  expect(within(box).getByRole('button', { name: 'Code changes' })).toBeInTheDocument();
  expect(box).toBeInTheDocument();
});

test('F6: the waiver step asks unit.get and Code changes sends unit.changes', async () => {
  const user = userEvent.setup();
  render(<BrowserApp search="?view=popup-failed" />);
  const box = await screen.findByRole('dialog', { name: /^Work unit · W2: to sign, the review did not pass/ });
  expect(await within(box).findByText('The review did not pass: 2 blockers, 1 importants.')).toBeInTheDocument();
  await user.click(within(box).getAllByRole('button', { name: 'Code changes' })[0] as HTMLElement);
  expect(await within(box).findByText(/^Not done: that item has left the list/)).toBeInTheDocument();
});

test('F7: Sign off, waive and confirm press through and show the fake\'s answer', async () => {
  const user = userEvent.setup();
  render(<BrowserApp search="?view=popup-failed" />);
  const box = await screen.findByRole('dialog', { name: /^Work unit · W2: to sign, the review did not pass/ });
  await user.type(within(box).getByRole('textbox', { name: 'Why the review is waived' }), 'Markup only');
  await user.click(within(box).getByRole('button', { name: 'Show the waiver…' }));
  await within(box).findByText(/^Not done: /);
  await user.type(within(box).getByRole('textbox', { name: 'The code keel showed' }), 'abcdef123456');
  await user.click(within(box).getByRole('button', { name: 'Confirm the waiver…' }));
  await within(box).findByText(/^Not done: /);
  await user.click(within(box).getByRole('button', { name: 'Sign off…' }));
  // Accept the waiver is walked on a stub in flows.test.tsx (F7): a second browser world drawn after the
  // first does not keep its sign-off step here, so this file walks the three presses it can read back.
  expect(await within(box).findByText(/^Not done: /)).toBeInTheDocument();
});

test('F8: Merge and Push on a store item send live.act and show the fake\'s answer', async () => {
  const user = userEvent.setup();
  render(<BrowserApp search="?view=popup-epic" />);
  const box = await screen.findByRole('dialog', { name: /^Epic · E-POPUP: every popup state/ });
  await user.click(within(box).getByRole('button', { name: 'Merge…' }));
  expect(await within(box).findByText(/runs nothing \(Merge\)/)).toBeInTheDocument();
  await user.click(within(box).getByRole('button', { name: 'Push main…' }));
  expect(await within(box).findByText(/runs nothing \(Push main\)/)).toBeInTheDocument();
});

test('F9: a rule commit sends live.act with the typed message and shows the fake\'s answer', async () => {
  const user = userEvent.setup();
  render(<BrowserApp search="?view=popup-commit" />);
  const box = await screen.findByRole('dialog', { name: /^Work unit · W4: a rule commit to type/ });
  await user.type(within(box).getByRole('textbox', { name: 'Commit message' }), 'docs(E-A): a rule page');
  await user.click(within(box).getByRole('button', { name: 'Commit the rule files…' }));
  // The browser mode runs nothing; a text step's outcome is its delivery mark, which a rule commit does not
  // draw. The press goes through and the popup keeps the typed message; flows.test.tsx (F9) asserts the request.
  expect(within(box).getByRole('textbox', { name: 'Commit message' })).toHaveValue('docs(E-A): a rule page');
});

test('F10: an answer on a notice card sends live.act and shows the router is not running', async () => {
  const user = userEvent.setup();
  const first = render(<BrowserApp search="" />);
  const right = within(await screen.findByLabelText('Right pane'));
  const question = await right.findByRole('button', { name: /^Question / });
  await user.click(within(question.parentElement as HTMLElement).getByRole('button', { name: 'Yes' }));
  expect(await right.findByText(/^Not sent: the router is not running\. Press Start router, then answer again\.$/)).toBeInTheDocument();
  first.unmount();

  render(<BrowserApp search="" />);
  const next = within(await screen.findByLabelText('Right pane'));
  const q2 = await next.findByRole('button', { name: /^Question / });
  await user.type(within(q2.parentElement as HTMLElement).getByRole('textbox', { name: 'Answer' }), 'After the gate{Enter}');
  expect(await next.findByText(/^Not sent: the router is not running\. Press Start router, then answer again\.$/)).toBeInTheDocument();
});

test('F11: Start router, Stop router and Stop the outside router send their requests and show the fake\'s answer', async () => {
  const user = userEvent.setup();
  for (const [search, label] of [['', 'Start router'], ['?router=running', 'Stop router…'], ['?router=outside', 'Stop the outside router…']] as const) {
    const view = render(<BrowserApp search={search} />);
    await user.click(await screen.findByRole('button', { name: label }));
    expect(await notDone(/^Not done: fake: the browser mode runs no router/)).toBeInTheDocument();
    view.unmount();
  }
});

test('F14: Attach presses through and shows the fake\'s answer', async () => {
  const user = userEvent.setup();
  render(<BrowserApp search="?view=popup-sign" />);
  const box = await screen.findByRole('dialog', { name: /^Work unit · W1: to sign, the review passed/ });
  await user.click(within(box).getByRole('button', { name: 'Attach' }));
  expect(await within(box).findByText(/runs nothing \(Attach\)/)).toBeInTheDocument();
});

test('F15: the run\'s tab, Fold, Show and Stop… press through in the bottom pane', async () => {
  const user = userEvent.setup();
  render(<BrowserApp search="?view=terminals" />);
  const bottom = within(await screen.findByLabelText('Bottom pane'));
  await user.click(await bottom.findByRole('button', { name: 'Sign off E-SANDTRIM.W2' }));
  await user.click(await bottom.findByRole('button', { name: 'Stop…' }));
  expect(await bottom.findByText(/^nothing runs in this project$/)).toBeInTheDocument();
  await user.click(bottom.getByRole('button', { name: 'Fold' }));
  expect(await bottom.findByRole('button', { name: 'Show' })).toBeInTheDocument();
  await user.click(bottom.getByRole('button', { name: 'Show' }));
  expect(await bottom.findByRole('button', { name: 'Fold' })).toBeInTheDocument();
});

test('F16: New terminal opens a shell tab, and an item\'s Terminal presses through', async () => {
  const user = userEvent.setup();
  const first = render(<BrowserApp search="?view=terminals" />);
  const bottom = within(await screen.findByLabelText('Bottom pane'));
  await user.click(await bottom.findByRole('button', { name: 'New terminal' }));
  await waitFor(() => expect(bottom.getAllByRole('button', { name: 'Shell keel' })).toHaveLength(2));
  first.unmount();

  render(<BrowserApp search="?view=popup-sign" />);
  const box = await screen.findByRole('dialog', { name: /^Work unit · W1: to sign, the review passed/ });
  await user.click(within(box).getByRole('button', { name: 'Terminal' }));
  expect(await within(box).findByText(/runs nothing \(Terminal\)/)).toBeInTheDocument();
});
