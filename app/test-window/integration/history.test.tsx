// E-APPHIST.W2, the History screen at its boundary, the bridge: drawn in jsdom inside the real App against the stub
// bridge with the fake's History fixtures. The tab and the list; each filter one exact request; an item's page (its
// timeline, related items, links) with no button that runs an action; a related item and a link each one exact
// request; an item the app no longer reads shown with why; Show more; and the History link on an item on Items.
import { cleanup, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, expect, test } from 'vitest';
import type { HistoryItem } from '../../src/shared/contract.ts';
import { App } from '../../src/window/App.tsx';
import { BridgeProvider } from '../../src/window/bridge.ts';
import { HISTORY_ITEMS, HISTORY_ROWS, VIEWS } from '../../src/window/fake/fixtures.ts';
import { makeStub, ok, type Stub } from '../support/stub-bridge.ts';

afterEach(() => cleanup());

const W1 = HISTORY_ITEMS['e-x-w1'] as HistoryItem;

function draw(over: Partial<{ item: HistoryItem; more: boolean }> = {}, view = VIEWS.live): Stub {
  const stub = makeStub({
    'waiting.get': () => ok(structuredClone(view)),
    'run.get': () => ok({ runs: [] }),
    'history.list': () => ok({ rows: structuredClone([...HISTORY_ROWS]), more: over.more ?? false, problem: null }),
    'history.item': (args) => ok(args.item === 'e-x-w1' ? structuredClone(over.item ?? W1) : { ...structuredClone(W1), code: args.item as string, name: `Item ${args.item}`, timeline: [], related: [] }),
    'history.link': () => ok({ done: true }),
  });
  render(
    <BridgeProvider bridge={stub.bridge}>
      <App />
    </BridgeProvider>,
  );
  return stub;
}

const asked = (stub: Stub, name: string) => stub.asks.filter((a) => a.name === name).map((a) => a.args);

async function openHistory() {
  const tabs = await screen.findByRole('navigation', { name: 'Screens' });
  await userEvent.click(within(tabs).getByRole('button', { name: 'History' }));
  await screen.findByRole('heading', { level: 1, name: 'History' });
}

test('the History tab shows the list, newest first as the main part gave it: each row its time, kind, item and words, a left item marked', async () => {
  const stub = draw();
  await openHistory();
  const list = await screen.findByRole('list', { name: 'History' });
  const rows = within(list).getAllByRole('listitem');
  expect(rows).toHaveLength(HISTORY_ROWS.length);
  expect(rows[2]).toHaveTextContent('Item');
  expect(rows[2]).toHaveTextContent('W1 · The store');
  expect(rows[2]).toHaveTextContent('left Items');
  expect(rows[3]).toHaveTextContent('Your answer');
  expect(rows[3]).toHaveTextContent('You answered e-x-w1 plan: Approve (sent)');
  expect(rows[6]).toHaveTextContent('Router');
  expect(asked(stub, 'history.list')).toEqual([{ project: 'p0a1b2c3d', range: '7d', kind: 'all', limit: '100' }]);
  expect(screen.getByRole('button', { name: '7 days' })).toHaveAttribute('aria-pressed', 'true');
});

test('each filter is one exact request: a range, a kind, a text found with Find or Return, Clear; Show more asks for more rows', async () => {
  const stub = draw({ more: true });
  await openHistory();
  await screen.findByRole('list', { name: 'History' });
  await userEvent.click(screen.getByRole('button', { name: 'Today' }));
  await userEvent.click(screen.getByRole('button', { name: 'Your answers' }));
  await userEvent.type(screen.getByLabelText(/Find a text/), 'W1');
  await userEvent.click(screen.getByRole('button', { name: 'Find' }));
  await userEvent.click(await screen.findByRole('button', { name: 'Show more' }));
  await userEvent.click(screen.getByRole('button', { name: 'Clear' }));
  expect(asked(stub, 'history.list').slice(1)).toEqual([
    { project: 'p0a1b2c3d', range: 'today', kind: 'all', limit: '100' },
    { project: 'p0a1b2c3d', range: 'today', kind: 'answers', limit: '100' },
    { project: 'p0a1b2c3d', range: 'today', kind: 'answers', text: 'W1', limit: '100' },
    { project: 'p0a1b2c3d', range: 'today', kind: 'answers', text: 'W1', limit: '500' },
    { project: 'p0a1b2c3d', range: 'today', kind: 'answers', limit: '100' },
  ]);
});

test("an item's page: as the store holds it, its related items and its timeline; its actions are text, and no button on it runs one", async () => {
  const stub = draw();
  await openHistory();
  const list = await screen.findByRole('list', { name: 'History' });
  await userEvent.click(within(list).getAllByRole('button', { name: 'W1 · The store' })[0] as HTMLElement);
  expect(await screen.findByRole('heading', { level: 2, name: 'W1 · The store' })).toBeInTheDocument();
  expect(asked(stub, 'history.item')).toEqual([{ project: 'p0a1b2c3d', item: 'e-x-w1' }]);
  const timeline = screen.getByRole('list', { name: 'Timeline' });
  const entries = within(timeline).getAllByRole('listitem');
  expect(entries.map((e) => e.querySelector('span:nth-child(2)')?.textContent)).toEqual(W1.timeline.map((e) => e.text));
  expect(entries[2]).toHaveTextContent('status: to-read → building');
  expect(entries[4]).toHaveTextContent('Watchdog');
  const related = screen.getByRole('list', { name: 'Related' });
  expect(related).toHaveTextContent('Under');
  expect(related).toHaveTextContent('Needed by');
  expect(screen.getByText('Its actions, pressed only on Items: Approve or change')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Approve/ })).toBeNull();
  // The only buttons: back, its link, and its related items.
  const words = within(screen.getByRole('main')).getAllByRole('button').map((b) => b.textContent);
  expect(words).toEqual(['Back to the list', 'Plan', 'E-X · Keep the history', 'W2 · History']);
  await userEvent.click(screen.getByRole('button', { name: 'Plan' }));
  expect(asked(stub, 'history.link')).toEqual([{ project: 'p0a1b2c3d', item: 'e-x-w1', index: '0' }]);
  await userEvent.click(screen.getByRole('button', { name: 'W2 · History' }));
  expect(await screen.findByRole('heading', { level: 2, name: 'Item e-x-w2' })).toBeInTheDocument();
  expect(asked(stub, 'history.item').at(-1)).toEqual({ project: 'p0a1b2c3d', item: 'e-x-w2' });
  await userEvent.click(screen.getByRole('button', { name: 'Back to the list' }));
  expect(await screen.findByRole('list', { name: 'History' })).toBeInTheDocument();
  expect(stub.names()).not.toContain('live.act');
});

test('an item the app no longer reads is shown as the store holds it, with why, and no link', async () => {
  draw({ item: { ...W1, status: 'archived', links: [], actions: [], unreadable: 'status must be one of planning|to-read' } });
  await openHistory();
  await userEvent.click(within(await screen.findByRole('list', { name: 'History' })).getAllByRole('button', { name: 'W1 · The store' })[0] as HTMLElement);
  expect(await screen.findByRole('alert')).toHaveTextContent('The app no longer reads this item (status must be one of planning|to-read)');
  expect(screen.getByText('archived')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Plan' })).toBeNull();
});

test("review round 1, I2, I5: an item's page says when its related items are cut and why the record's side could not be read", async () => {
  draw({ item: { ...W1, relatedCut: true, problem: 'app.db is a link: the record is not written' } });
  await openHistory();
  await userEvent.click(within(await screen.findByRole('list', { name: 'History' })).getAllByRole('button', { name: 'W1 · The store' })[0] as HTMLElement);
  expect(await screen.findByRole('alert')).toHaveTextContent('Your answers and presses on it could not be read: app.db is a link: the record is not written');
  expect(screen.getByText('Its related items are cut at 200 of a kind.')).toBeInTheDocument();
});

test("an item on Items links to its History page", async () => {
  const stub = draw({}, VIEWS.items);
  await screen.findByRole('heading', { level: 1, name: 'Items' });
  const link = screen.getAllByRole('button', { name: /^History of / })[0] as HTMLElement;
  await userEvent.click(link);
  await screen.findByRole('heading', { level: 1, name: 'History' });
  const code = (asked(stub, 'history.item')[0] as { item: string }).item;
  expect(typeof code).toBe('string');
  expect(VIEWS.items.live.rows.some((r) => r.id === code)).toBe(true);
  expect(stub.names()).not.toContain('history.list');
});
