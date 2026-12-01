// E-APPLIVE.W3, the Items screen at its boundary, the bridge: drawn in jsdom inside the real App against the
// stub bridge with the fixtures' items (drawn by the main part's own rules, shared/live.ts buildLive). Each
// place in words and tones; a child under its parent, waiting items first; the buttons by level and their
// words; a command's line and folder as text; the catch-up banner and the waiting buttons; the problem line;
// an answer's choices and its box; Items in the nav in place of Waits on you; each press its exact request.
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, expect, test } from 'vitest';
import type { View } from '../../src/shared/contract.ts';
import { App } from '../../src/window/App.tsx';
import { BridgeProvider } from '../../src/window/bridge.ts';
import { VIEWS } from '../../src/window/fake/fixtures.ts';
import { deferred, makeStub, ok, type Stub } from '../support/stub-bridge.ts';
import type { Answer } from '../../src/shared/contract.ts';

afterEach(() => cleanup());

function draw(view: View): Stub {
  const stub = makeStub({ 'waiting.get': () => ok(structuredClone(view)), 'run.get': () => ok({ runs: [] }), 'live.act': () => ok({ done: false, why: 'The router is not running: start it to answer.' }), 'live.link': () => ok({ done: true }) });
  render(
    <BridgeProvider bridge={stub.bridge}>
      <App />
    </BridgeProvider>,
  );
  return stub;
}

const ready = () => screen.findByRole('heading', { level: 1, name: 'Items' });
const item = (title: string) => screen.getByRole('group', { name: title });

test('Items takes Waits on you\'s place in the nav and the title while the store holds an item, with how many wait on you', async () => {
  draw(VIEWS.items);
  await ready();
  expect(screen.getByRole('button', { name: 'Items (2)' })).toHaveAttribute('aria-current', 'page');
  expect(screen.queryByRole('button', { name: /^Waits on you/ })).toBeNull();
  cleanup();
  draw(VIEWS.live);
  await screen.findByRole('heading', { level: 1, name: 'Waits on you' });
  expect(screen.queryByRole('button', { name: /^Items/ })).toBeNull();
});

test('each place of an item in words: title, status, Waits on you, badges, tags, text, links', async () => {
  draw(VIEWS.items);
  await ready();
  const epic = item('E-APPLIVE: the app runs the router');
  for (const words of ['building', '4 parts', 'rule files', 'epic app', 'W1 merged; W2 and W3 in progress.']) expect(within(epic).getByText(words)).toBeInTheDocument();
  expect(within(epic).getByText('building')).toHaveClass('bg-set', 'text-on-set');
  expect(within(epic).getByText('4 parts')).toHaveClass('border', 'border-edge', 'text-ink-secondary');
  expect(within(epic).getByText('rule files')).toHaveClass('bg-missing', 'text-on-missing');
  expect(within(epic).getByRole('button', { name: 'Epic plan' })).toHaveClass('underline');
  const plan = item("W3 plan: the app draws the router's items");
  expect(within(plan).getByText('plan to read')).toHaveClass('bg-warn', 'text-on-warn');
  expect(within(plan).getByText('Waits on you')).toHaveClass('bg-set');
  expect(within(item('W1 result: sign off, then merge')).getByText('review passed')).toHaveClass('bg-found', 'text-on-found');
});

test('a child sits under its parent in its card, and the card with anything waiting on you comes first', async () => {
  draw(VIEWS.items);
  await ready();
  const cards = screen.getAllByRole('region');
  expect(cards[0]).toHaveAccessibleName('E-APPLIVE: the app runs the router');
  const groups = within(cards[0] as HTMLElement).getAllByRole('group').map((g) => g.getAttribute('aria-labelledby'));
  expect(groups).toEqual(['live-e-applive', 'live-e-applive-w3', 'live-e-applive-w1-result']);
  expect(item("W3 plan: the app draws the router's items").parentElement).toHaveClass('border-l', 'pl-md');
});

test('buttons by level: predefined and needs review say … for their dialog; normal runs on one press; a raised action says why; a command\'s line and folder are text on the row', async () => {
  draw(VIEWS.items);
  await ready();
  const result = item('W1 result: sign off, then merge');
  expect(within(result).getAllByRole('button').map((b) => b.textContent)).toEqual(['Result', 'Sign off…', 'Run the tests', 'Remove the scratch…']);
  expect(within(result).getByText('Run the tests: cargo test -q router_items, in /Users/you/code/keel-w5')).toBeInTheDocument();
  expect(within(result).getByText('Remove the scratch: git clean -fdx target/applive, in /Users/you/code/keel')).toBeInTheDocument();
  expect(within(result).getByText('Review first. The router says: It deletes files; read it first.')).toBeInTheDocument();
  const raised = item('W2: the fix is ready');
  expect(within(raised).getByRole('button', { name: 'Push the branch…' })).toBeInTheDocument();
  expect(within(raised).getByText('Review first. The app asks you to review this: it pushes. The router says: Share the fix.')).toBeInTheDocument();
});

test('each press sends exactly its item and action, or its link\'s place; the answer\'s choices and its box', async () => {
  const stub = draw(VIEWS.items);
  await ready();
  const user = userEvent.setup();
  await user.click(within(item('W1 result: sign off, then merge')).getByRole('button', { name: 'Run the tests' }));
  await waitFor(() => expect(stub.asks.at(-1)).toEqual({ name: 'live.act', args: { item: 'e-applive-w1-result', action: 'test' } }));
  const plan = item("W3 plan: the app draws the router's items");
  expect(within(plan).getByText('Approve the W3 plan?')).toBeInTheDocument();
  await user.click(within(plan).getByRole('button', { name: 'Approve' }));
  await waitFor(() => expect(stub.asks.at(-1)).toEqual({ name: 'live.act', args: { item: 'e-applive-w3', action: 'answer', choice: 'Approve' } }));
  // No router runs: the refusal shows on the item as Not sent, with what to do (E-APPTALK.W1, A23).
  expect(await within(plan).findByText('Not sent: the router is not running. Start it on Projects, then answer again.')).toBeInTheDocument();
  expect(within(plan).getByRole('button', { name: 'Send' })).toBeDisabled();
  await user.type(within(plan).getByLabelText('Or type your answer'), 'Change point two');
  await user.click(within(plan).getByRole('button', { name: 'Send' }));
  await waitFor(() => expect(stub.asks.at(-1)).toEqual({ name: 'live.act', args: { item: 'e-applive-w3', action: 'answer', text: 'Change point two' } }));
  await user.click(within(plan).getByRole('button', { name: 'Issue' }));
  await waitFor(() => expect(stub.asks.at(-1)).toEqual({ name: 'live.link', args: { item: 'e-applive-w3', index: '1' } }));
});

test('while the router catches up: the banner, and the normal and needs-review buttons wait; sign-offs and links stay on', async () => {
  draw(VIEWS['items-catching-up']);
  await ready();
  expect(screen.getByRole('status', { name: '' })).toBeDefined();
  expect(screen.getByText(/^The router is catching up since .+: commands wait; sign-offs and links work\.$/)).toBeInTheDocument();
  const result = item('W1 result: sign off, then merge');
  expect(within(result).getByRole('button', { name: 'Run the tests' })).toBeDisabled();
  expect(within(result).getByRole('button', { name: 'Remove the scratch…' })).toBeDisabled();
  expect(within(result).getByRole('button', { name: 'Sign off…' })).toBeEnabled();
  expect(within(result).getByRole('button', { name: 'Result' })).toBeEnabled();
  expect(within(result).getByText('Commands wait while the router catches up.')).toBeInTheDocument();
  // Each item is marked as being checked until the router is done.
  expect(screen.getAllByText('checking').length).toBe(screen.getAllByRole('group').length);
});

test('a broken item is one problem line, its child still drawn under it', async () => {
  draw(VIEWS.items);
  await ready();
  const line = screen.getByText('An item could not be read: w2-probe: badges must be 0-6 of {text: 1-24 visible characters, tone}');
  expect(line).toHaveClass('text-problem');
  const card = line.closest('section') as HTMLElement;
  expect(within(card).getByRole('group', { name: 'W2 probe: run it with the router waiting' })).toBeInTheDocument();
});

test('the join: the app\'s router state shows above the list, running since its time or not running with where to start it; nothing before it answers', async () => {
  const at = '2026-11-30T09:05:00.000Z';
  const time = new Date(at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  const withRouter = (info: unknown): Stub => {
    const stub = makeStub({ 'waiting.get': () => ok(structuredClone(VIEWS.items)), 'run.get': () => ok({ runs: [] }), 'router.status': () => ok(info) });
    render(
      <BridgeProvider bridge={stub.bridge}>
        <App />
      </BridgeProvider>,
    );
    return stub;
  };
  const running = withRouter({ state: 'running', since: at, session: 's-1', outside: [] });
  await ready();
  expect(await screen.findByText(`The router is running since ${time}.`)).toBeInTheDocument();
  expect(running.asks.some((a) => a.name === 'router.status' && (a.args as { project: string }).project === VIEWS.items.project?.id)).toBe(true);
  cleanup();
  withRouter({ state: 'stopped', at, code: 0, signal: null, outside: [] });
  await ready();
  expect(await screen.findByText('The router is not running: start it on Projects.')).toBeInTheDocument();
  cleanup();
  withRouter({ state: 'lost', since: at, why: 'its host does not answer', outside: [] });
  await ready();
  expect(await screen.findByText('The app cannot reach the router: Reconnect on Projects.')).toBeInTheDocument();
  cleanup();
  // E-APPTALK.W1, A22: a router started outside the app is named with its pid, never "not running".
  const started = 'Tue Dec  1 09:15:00 2026';
  const clock = new Date(started).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  withRouter({ state: 'not-running', outside: [{ pid: 4242, started }] });
  await ready();
  expect(await screen.findByText(`Your router runs outside the app (pid 4242, since ${clock}). The app cannot reach it yet: an answer shows the line to type in its terminal.`)).toBeInTheDocument();
  expect(screen.queryByText(/not running/)).toBeNull();
  cleanup();
  // A24: a claude that stopped as it started says what it said.
  withRouter({ state: 'stopped', at, code: 1, signal: null, outside: [], problem: 'Error: not trusted' });
  await ready();
  expect(await screen.findByText('The router stopped as it started. claude said: Error: not trusted. See the Router card on Projects.')).toBeInTheDocument();
  cleanup();
  draw(VIEWS.items);
  await ready();
  expect(screen.queryByText(/^The router is (running|not running)/)).toBeNull();
});

// ---- E-APPTALK.W1, A23: each answer's state under its item ----

test('A23: an answer shows Sending while it goes, then Sent at a time; the page foot says nothing twice', async () => {
  const gate = deferred<Answer>();
  const stub = makeStub({ 'waiting.get': () => ok(structuredClone(VIEWS.items)), 'run.get': () => ok({ runs: [] }), 'live.act': () => gate.promise });
  render(
    <BridgeProvider bridge={stub.bridge}>
      <App />
    </BridgeProvider>,
  );
  await ready();
  const plan = item("W3 plan: the app draws the router's items");
  await userEvent.click(within(plan).getByRole('button', { name: 'Approve' }));
  expect(await within(plan).findByText('Sending: Approve…')).toBeInTheDocument();
  gate.resolve(ok({ done: true }));
  expect(await within(plan).findByText(/^Sent at \d\d:\d\d( [AP]M)?: Approve\.$/)).toBeInTheDocument();
  expect(screen.queryByText('Done.')).toBeNull();
});

test('A23: an answer refused for a router outside the app shows why, the line to type and Copy, which asks the main part for that item and answer', async () => {
  const line = 'Owner (app): e-applive-w3 answer: Approve';
  const stub = makeStub({
    'waiting.get': () => ok(structuredClone(VIEWS.items)),
    'run.get': () => ok({ runs: [] }),
    'live.act': () => ok({ done: false, why: 'your router runs outside the app (pid 4242)', line }),
    'live.copy': () => ok({ done: true }),
  });
  render(
    <BridgeProvider bridge={stub.bridge}>
      <App />
    </BridgeProvider>,
  );
  await ready();
  const plan = item("W3 plan: the app draws the router's items");
  await userEvent.click(within(plan).getByRole('button', { name: 'Approve' }));
  expect(await within(plan).findByText('Not sent: your router runs outside the app (pid 4242). Type this line in its terminal:')).toBeInTheDocument();
  expect(within(plan).getByText(line)).toBeInTheDocument();
  await userEvent.click(within(plan).getByRole('button', { name: 'Copy' }));
  await waitFor(() => expect(stub.asks.at(-1)).toEqual({ name: 'live.copy', args: { item: 'e-applive-w3', action: 'answer', choice: 'Approve' } }));
  expect(await within(plan).findByText("Copied: paste it in your router's terminal and press Return there.")).toBeInTheDocument();
});

test('A23: any other refusal says Not sent with its why, and a failed request says so too', async () => {
  const answers: Answer[] = [ok({ done: false, why: 'that is not one of its choices' }), { ok: false, failed: 'the bridge closed' }];
  const stub = makeStub({ 'waiting.get': () => ok(structuredClone(VIEWS.items)), 'run.get': () => ok({ runs: [] }), 'live.act': () => answers.shift() as Answer });
  render(
    <BridgeProvider bridge={stub.bridge}>
      <App />
    </BridgeProvider>,
  );
  await ready();
  const plan = item("W3 plan: the app draws the router's items");
  await userEvent.click(within(plan).getByRole('button', { name: 'Approve' }));
  expect(await within(plan).findByText('Not sent: that is not one of its choices.')).toBeInTheDocument();
  await userEvent.click(within(plan).getByRole('button', { name: 'Change' }));
  expect(await within(plan).findByText('Not sent: The request failed: the bridge closed.')).toBeInTheDocument();
  expect(stub.asks.filter((a) => a.name === 'live.act')).toHaveLength(2);
});
