// E-APPLIVE.W3, the Items screen at its boundary, the bridge: drawn in jsdom inside the real App against the
// stub bridge with the fixtures' items (drawn by the main part's own rules, shared/live.ts buildLive). Each
// place in words and tones; a child under its parent, waiting items first; the buttons by level and their
// words; a command's line and folder as text; the catch-up banner and the waiting buttons; the problem line;
// an answer's choices and its box; Items in the nav in place of Waits on you; each press its exact request.
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, expect, test } from 'vitest';
import type { OwnerMessage, Run, View } from '../../src/shared/contract.ts';
import { buildLive } from '../../src/shared/live.ts';
import { App } from '../../src/window/App.tsx';
import { BridgeProvider } from '../../src/window/bridge.ts';
import { liveStore, VIEWS } from '../../src/window/fake/fixtures.ts';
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

test('each place of an item in words: name, status, Waits on you, badges (the former tags among them), description, links', async () => {
  draw(VIEWS.items);
  await ready();
  const epic = item('E-APPLIVE: the app runs the router');
  for (const words of ['building', '4 parts', 'rule files', 'epic', 'app', 'W1 merged; W2 and W3 in progress.']) expect(within(epic).getByText(words)).toBeInTheDocument();
  expect(within(epic).getByText('building')).toHaveClass('bg-set', 'text-on-set');
  expect(within(epic).getByText('4 parts')).toHaveClass('border', 'border-edge', 'text-ink-secondary');
  expect(within(epic).getByText('rule files')).toHaveClass('bg-missing', 'text-on-missing');
  expect(within(epic).getByText('epic')).toHaveClass('border', 'border-edge', 'text-ink-secondary');
  expect(within(epic).getByRole('button', { name: 'Epic plan' })).toHaveClass('underline');
  const plan = item("W3 plan: the app draws the router's items");
  expect(within(plan).getByText('to-read')).toHaveClass('bg-set', 'text-on-set');
  expect(within(plan).getByText('Waits on you')).toHaveClass('bg-set');
  expect(within(plan).getByText('Six open points, each on a stated default.')).toBeInTheDocument();
  expect(within(item('W1 result: sign off, then merge')).getByText('to-sign')).toHaveClass('bg-warn', 'text-on-warn');
  expect(within(item('W2: the fix is ready')).getByText('done')).toHaveClass('bg-found', 'text-on-found');
});

test('the status pill takes its colour from the status list, one colour per status, whatever the item says', async () => {
  const colours: Record<string, string> = { planning: 'text-ink-secondary', 'to-read': 'bg-set', approved: 'bg-found', building: 'bg-set', 'in-review': 'bg-set', 'to-sign': 'bg-warn', merged: 'bg-found', waiting: 'bg-warn', blocked: 'bg-warn', failed: 'bg-missing', done: 'bg-found', closed: 'text-ink-secondary' };
  const v = structuredClone(VIEWS.items);
  v.live = buildLive(Object.fromEntries(Object.keys(colours).map((status, i) => [`s${i}`, entry(i + 1, { code: `s${i}`, name: `Status ${status}`, status })])), null);
  draw(v);
  await ready();
  for (const [status, cls] of Object.entries(colours)) expect(within(item(`Status ${status}`)).getByText(status)).toHaveClass(cls);
});

test('an item with a status off the list, an item/v1 body, or a wu under no epic is one problem line, not a half-drawn item', async () => {
  const v = structuredClone(VIEWS.items);
  v.live = buildLive(
    {
      good: entry(1, { code: 'good', name: 'A good one', status: 'done' }),
      odd: entry(2, { code: 'odd', name: 'An odd one', status: 'ready' }),
      old: { n: 3, at: AT, item: { schema: 'item/v1', id: 'old', title: 'Old', status: { word: 'x', tone: 'neutral' }, badges: [], tags: [], text: [], links: [], actions: [], 'needs-you': false } },
      lost: entry(4, { code: 'lost', name: 'A wu under a notice', type: 'wu', parent: 'good', status: 'building' }),
    },
    null,
  );
  draw(v);
  await ready();
  expect(screen.getByText(/^An item could not be read: odd: status must be one of planning\|to-read\|approved/)).toHaveClass('text-problem');
  expect(screen.getByText(/^An item could not be read: old: schema must be "item\/v2"/)).toBeInTheDocument();
  expect(screen.getByText('An item could not be read: lost: its parent good is not an epic')).toBeInTheDocument();
  expect(screen.queryByText('An odd one')).toBeNull();
  expect(item('A good one')).toBeInTheDocument();
});

test('needs-user draws the Waits on you pill, and a status or badge text is shown as text, never markup', async () => {
  const v = structuredClone(VIEWS.items);
  const markup = '<img src=x onerror=a>';
  v.live = buildLive({ a: entry(1, { code: 'a', name: markup, status: 'planning', 'needs-user': true, badges: [{ text: markup, tone: 'warn' }], description: [markup] }) }, null);
  draw(v);
  await ready();
  const row = screen.getByRole('group');
  expect(within(row).getByText('Waits on you')).toBeInTheDocument();
  expect(within(row).getAllByText(markup).length).toBe(3);
  expect(row.querySelector('img')).toBeNull();
});

test('a child sits under its parent in its card (the status colour orders siblings: to-sign, a warn, before to-read, an info), and the card with anything waiting on you comes first', async () => {
  draw(VIEWS.items);
  await ready();
  const cards = screen.getAllByRole('region');
  expect(cards[0]).toHaveAccessibleName('E-APPLIVE: the app runs the router');
  const groups = within(cards[0] as HTMLElement).getAllByRole('group').map((g) => g.getAttribute('aria-labelledby'));
  expect(groups).toEqual(['live-e-applive', 'live-e-applive-w1-result', 'live-e-applive-w3']);
  expect(item("W3 plan: the app draws the router's items").parentElement).toHaveClass('border-l', 'pl-md');
});

test('buttons by level: predefined and needs review say … for their dialog; normal runs on one press; a raised action says why; a command\'s line and folder are text on the row', async () => {
  draw(VIEWS.items);
  await ready();
  const result = item('W1 result: sign off, then merge');
  expect(within(result).getAllByRole('button').map((b) => b.textContent)).toEqual(['History', 'Result', 'Sign off…', 'Run', 'Run']);
  expect(within(result).getByText('Run the tests: cargo test -q router_items, in /Users/you/code/keel-w5')).toBeInTheDocument();
  expect(within(result).getByText('Remove the scratch: git clean -fdx target/applive, in /Users/you/code/keel')).toBeInTheDocument();
  expect(within(result).getByText('Review first. The router says: It deletes files; read it first.')).toBeInTheDocument();
  expect(within(result).getByText('Run opens a terminal inside Keel; its output is kept in the main checkout\'s .router/out/, and the router is told when it started and how it ended.')).toBeInTheDocument();
  const raised = item('W2: the fix is ready');
  expect(within(raised).getByText('Push the branch: git push origin wu/E-APPLIVE/w2-router, in /Users/you/code/keel-w5')).toBeInTheDocument();
  expect(within(raised).getByText('Review first. The app asks you to review this: it pushes. The router says: Share the fix.')).toBeInTheDocument();
  expect(within(raised).getAllByRole('button').map((b) => b.textContent)).toEqual(['History', 'Run']);
});

test('each press sends exactly its item and action, or its link\'s place; the answer\'s choices and its box', async () => {
  const stub = draw(VIEWS.items);
  await ready();
  const user = userEvent.setup();
  await user.click(within(item('W1 result: sign off, then merge')).getAllByRole('button', { name: 'Run' })[0] as HTMLElement);
  await waitFor(() => {
    const a = stub.asks.at(-1) as { name: string; args: Record<string, string> };
    expect(a.name).toBe('live.act');
    expect(a.args.item).toBe('e-applive-w1-result');
    expect(a.args.action).toBe('test');
    expect(a.args.hash).toMatch(/^[0-9a-f]{64}$/);
  });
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
  expect(within(result).getAllByRole('button', { name: 'Run' })[0]).toBeDisabled();
  expect(within(result).getByRole('button', { name: 'Sign off…' })).toBeEnabled();
  expect(within(result).getByRole('button', { name: 'Result' })).toBeEnabled();
  expect(within(result).getByText('Commands wait while the router catches up.')).toBeInTheDocument();
  // Each item is marked as being checked until the router is done.
  expect(screen.getAllByText('checking').length).toBe(screen.getAllByRole('group').length);
});

test('a broken item is one problem line, its child still drawn under it', async () => {
  draw(VIEWS.items);
  await ready();
  const line = screen.getByText('An item could not be read: w2-probe: badges must be 0-8 of {text: 1-24 visible characters, tone: neutral|info|good|warn|bad}, texts distinct');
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
  expect(await screen.findByText(`Your router runs outside the app (pid 4242, since ${clock}). Its inbox watch is not armed: an answer or a message shows the line to type in its terminal.`)).toBeInTheDocument();
  expect(screen.queryByText(/not running/)).toBeNull();
  cleanup();
  // E-APPTALK.W3: while its inbox watch listens, the line says answers and messages reach it.
  withRouter({ state: 'not-running', outside: [{ pid: 4242, started }], inbox: true });
  await ready();
  expect(await screen.findByText(`Your router runs outside the app (pid 4242, since ${clock}). Its inbox watch is on: your answers and messages reach it there.`)).toBeInTheDocument();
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

test('W3: an answer written into the inbox of a router outside the app reads Sent there, then Read once router.inbox says its watch took it', async () => {
  const file = '1764666000000-a-0123abcd.line';
  const read = '2026-12-01T07:00:30Z';
  const stub = makeStub({
    'waiting.get': () => ok(structuredClone(VIEWS.items)),
    'run.get': () => ok({ runs: [] }),
    'live.act': () => ok({ done: true, inbox: file }),
    'router.inbox': () => ok({ file, state: 'read', at: read, why: null }),
  });
  render(
    <BridgeProvider bridge={stub.bridge}>
      <App />
    </BridgeProvider>,
  );
  await ready();
  const plan = item("W3 plan: the app draws the router's items");
  await userEvent.click(within(plan).getByRole('button', { name: 'Approve' }));
  const clock = new Date(read).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  expect(await within(plan).findByText(`Read by your router at ${clock}: Approve.`)).toBeInTheDocument();
  expect(stub.asks.filter((a) => a.name === 'router.inbox')[0]).toEqual({ name: 'router.inbox', args: { project: VIEWS.items.project?.id, file } });
});

test('W3: an answer the router\'s inbox check refused reads Not read with its why and what to do', async () => {
  const file = '1764666000000-a-0123abcd.line';
  const stub = makeStub({
    'waiting.get': () => ok(structuredClone(VIEWS.items)),
    'run.get': () => ok({ runs: [] }),
    'live.act': () => ok({ done: true, inbox: file }),
    'router.inbox': () => ok({ file, state: 'refused', at: '2026-12-01T07:00:30Z', why: 'no answer action answer on item e-applive-w3 in the store' }),
  });
  render(
    <BridgeProvider bridge={stub.bridge}>
      <App />
    </BridgeProvider>,
  );
  await ready();
  const plan = item("W3 plan: the app draws the router's items");
  await userEvent.click(within(plan).getByRole('button', { name: 'Approve' }));
  expect(await within(plan).findByText("Not read: your router's inbox refused it (no answer action answer on item e-applive-w3 in the store). Answer again.")).toBeInTheDocument();
});

test('W3 review round 1, I5: an answer whose inbox file left the inbox unread, or no watch took in 30 minutes, reads Not read and is asked about no more', async () => {
  for (const [state, why] of [['gone', "it left your router's inbox unread: send it again"], ['refused', 'no inbox watch read it within 30 minutes: send it again']] as const) {
    const file = '1764666000000-a-0123abcd.line';
    const stub = makeStub({
      'waiting.get': () => ok(structuredClone(VIEWS.items)),
      'run.get': () => ok({ runs: [] }),
      'live.act': () => ok({ done: true, inbox: file }),
      'router.inbox': () => ok({ file, state, at: null, why }),
    });
    render(
      <BridgeProvider bridge={stub.bridge}>
        <App />
      </BridgeProvider>,
    );
    await ready();
    const plan = item("W3 plan: the app draws the router's items");
    await userEvent.click(within(plan).getByRole('button', { name: 'Approve' }));
    expect(await within(plan).findByText(`Not read: your router's inbox refused it (${why}). Answer again.`)).toBeInTheDocument();
    expect(stub.asks.filter((a) => a.name === 'router.inbox')).toHaveLength(1);
    cleanup();
  }
});

test('W3: with no inbox watch, an answer shows why with the line to type and Copy', async () => {
  const line = 'Owner (app): e-applive-w3 answer: Approve';
  const stub = makeStub({
    'waiting.get': () => ok(structuredClone(VIEWS.items)),
    'run.get': () => ok({ runs: [] }),
    'live.act': () => ok({ done: false, why: 'your router runs outside the app (pid 4242) and its inbox watch is not armed', line }),
  });
  render(
    <BridgeProvider bridge={stub.bridge}>
      <App />
    </BridgeProvider>,
  );
  await ready();
  const plan = item("W3 plan: the app draws the router's items");
  await userEvent.click(within(plan).getByRole('button', { name: 'Approve' }));
  expect(await within(plan).findByText('Not sent: your router runs outside the app (pid 4242) and its inbox watch is not armed. Type this line in its terminal:')).toBeInTheDocument();
  expect(within(plan).getByText(line)).toBeInTheDocument();
  expect(within(plan).getByRole('button', { name: 'Copy' })).toBeInTheDocument();
  expect(stub.asks.some((a) => a.name === 'router.inbox')).toBe(false);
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

// ---- E-APPTALK.W2: the owner's messages (A28) and a command's end (A26) ----

const AT = '2026-12-01T14:00:00+07:00';
const entry = (n: number, item: Record<string, unknown>) => ({ n, at: AT, item: { schema: 'item/v2', type: 'notice', description: [], badges: [], links: [], actions: [], 'needs-user': false, ...item } });
/** The Items view with a reply to m2 and an item whose command carries its end answer. */
function talkView(): View {
  const v = structuredClone(VIEWS.items);
  v.live = buildLive(
    {
      ...liveStore(),
      'reply-m2': entry(7, { code: 'reply-m2', name: 'Reply to m2', status: 'done', description: ['Added to the backlog.'] }),
      'reply-m9': entry(8, { code: 'reply-m9', name: 'Reply to a message not kept', status: 'done' }),
      'run-tests': entry(9, {
        code: 'run-tests',
        name: 'Run the tests on W2',
        status: 'waiting',
        actions: [
          { id: 'ask', label: 'Anything else?', level: 'predefined', kind: 'answer', prompt: 'Anything else?', choices: ['No'], typed: false },
          { id: 'test', label: 'Run the tests', level: 'needs-review', line: 'cargo test -q', folder: '/Users/you/code/keel', why: 'Check W2.' },
        ],
        'needs-user': true,
      }),
    },
    null,
  );
  return v;
}
const msg = (n: number, more: Partial<OwnerMessage> = {}): OwnerMessage => ({ id: `m${n}`, at: '2026-12-01T07:00:00Z', text: `message ${n}`, sent: '2026-12-01T07:00:01Z', why: null, line: null, answered: null, ...more });

function talk(handlers: Parameters<typeof makeStub>[0] = {}): Stub {
  const stub = makeStub({ 'waiting.get': () => ok(talkView()), 'run.get': () => ok({ runs: [] }), 'router.messages': () => ok([]), ...handlers });
  render(
    <BridgeProvider bridge={stub.bridge}>
      <App />
    </BridgeProvider>,
  );
  return stub;
}
const box = () => screen.getByRole('form', { name: 'Your messages to the router' });

test('W2: the box sends live.message with the project and the text; Sending, then Sent at a time; the box empties', async () => {
  const gate = deferred<Answer>();
  const stub = talk({ 'live.message': () => gate.promise });
  await ready();
  const form = box();
  const send = within(form).getByRole('button', { name: 'Send' });
  expect(send).toBeDisabled();
  await userEvent.type(within(form).getByLabelText('Tell the router'), 'Also look at the slow test run');
  await userEvent.click(send);
  expect(await within(form).findByText('Sending: Also look at the slow test run…')).toBeInTheDocument();
  expect(stub.asks.filter((a) => a.name === 'live.message')).toEqual([{ name: 'live.message', args: { project: 'p0a1b2c3d', text: 'Also look at the slow test run' } }]);
  gate.resolve(ok({ ok: true, message: msg(1, { text: 'Also look at the slow test run' }) }));
  const kept = await within(form).findByRole('group', { name: 'Message m1' });
  expect(within(kept).getByText('Also look at the slow test run')).toBeInTheDocument();
  expect(within(kept).getByText(/^Sent at \d\d:\d\d( [AP]M)?\.$/)).toBeInTheDocument();
  expect(within(form).getByLabelText('Tell the router')).toHaveValue('');
});

test('W2: Return sends too; a blank text cannot be sent; a refusal that kept nothing says why and keeps the text', async () => {
  const stub = talk({ 'live.message': () => ok({ ok: false, why: 'that project is not the listed one' }) });
  await ready();
  const form = box();
  const input = within(form).getByLabelText('Tell the router');
  await userEvent.type(input, '   ');
  expect(within(form).getByRole('button', { name: 'Send' })).toBeDisabled();
  await userEvent.type(input, '{Enter}');
  expect(stub.asks.filter((a) => a.name === 'live.message')).toHaveLength(0);
  await userEvent.clear(input);
  await userEvent.type(input, 'hello{Enter}');
  expect(await within(form).findByText('Not sent: that project is not the listed one.')).toBeInTheDocument();
  expect(input).toHaveValue('hello');
  expect(stub.asks.filter((a) => a.name === 'live.message')).toEqual([{ name: 'live.message', args: { project: 'p0a1b2c3d', text: 'hello' } }]);
});

test('W2: a kept message\'s reply item is drawn under it, not in the list, and it reads Answered; a reply whose message is not kept stays in the list', async () => {
  talk({ 'router.messages': () => ok([msg(1), msg(2, { answered: '2026-12-01T07:05:00Z' })]) });
  await ready();
  const form = box();
  const m2 = await within(form).findByRole('group', { name: 'Message m2' });
  expect(within(m2).getByText(/^Sent at \d\d:\d\d( [AP]M)?\. Answered at \d\d:\d\d( [AP]M)?\.$/)).toBeInTheDocument();
  const reply = within(m2).getByRole('group', { name: 'Reply to m2' });
  expect(within(reply).getByText('Added to the backlog.')).toBeInTheDocument();
  expect(screen.getAllByRole('region').map((r) => r.getAttribute('aria-label'))).not.toContain('Reply to m2');
  expect(screen.getAllByRole('region').map((r) => r.getAttribute('aria-label'))).toContain('Reply to a message not kept');
  // Newest first.
  const groups = within(form).getAllByRole('group').filter((g) => /^Message /.test(g.getAttribute('aria-label') ?? '')).map((g) => g.getAttribute('aria-label'));
  expect(groups).toEqual(['Message m2', 'Message m1']);
});

test('W2: Not sent with what to do; for a router outside the app, the line and Copy, which names the project and the message only', async () => {
  const line = 'Owner (app): message m2: go on with W2';
  const stub = talk({
    'router.messages': () => ok([msg(1, { sent: null, why: 'the router is not running: start it on Projects, then send again' }), msg(2, { text: 'go on with W2', sent: null, why: 'your router runs outside the app (pid 4242)', line }), msg(3, { sent: null })]),
    'live.copy-message': () => ok({ done: true }),
  });
  await ready();
  const form = box();
  const m1 = await within(form).findByRole('group', { name: 'Message m1' });
  expect(within(m1).getByText('Not sent: the router is not running. Start it on Projects, then send it again.')).toBeInTheDocument();
  expect(within(form).getByRole('group', { name: 'Message m3' })).toHaveTextContent('Not sent: Keel did not hear back from the router. Send it again.');
  const m2 = within(form).getByRole('group', { name: 'Message m2' });
  expect(within(m2).getByText('Not sent: your router runs outside the app (pid 4242). Type this line in its terminal:')).toBeInTheDocument();
  expect(within(m2).getByText(line)).toBeInTheDocument();
  await userEvent.click(within(m2).getByRole('button', { name: 'Copy' }));
  await waitFor(() => expect(stub.asks.filter((a) => a.name === 'live.copy-message')).toEqual([{ name: 'live.copy-message', args: { project: 'p0a1b2c3d', message: 'm2' } }]));
});

test('epic review round 1, B1: a message the owner typed in the outside router\'s terminal reads Answered once its reply shows, with no line and no Copy', async () => {
  const line = 'Owner (app): message m2: go on with W2';
  talk({ 'router.messages': () => ok([msg(2, { text: 'go on with W2', sent: null, why: 'your router runs outside the app (pid 4242)', line, answered: '2026-12-01T07:05:00Z' })]) });
  await ready();
  const form = box();
  const m2 = await within(form).findByRole('group', { name: 'Message m2' });
  expect(within(m2).getByText(/^Answered at \d\d:\d\d( [AP]M)?\.$/)).toBeInTheDocument();
  expect(m2).not.toHaveTextContent('Not sent');
  expect(within(m2).queryByText(line)).toBeNull();
  expect(within(m2).queryByRole('button', { name: 'Copy' })).toBeNull();
  expect(within(m2).getByRole('group', { name: 'Reply to m2' })).toBeInTheDocument();
});

test('W3: a message sent to the inbox of a router outside the app reads Sent there, then Read, or Not read with why', async () => {
  const inbox = '1764666000000-m-0123abcd.line';
  talk({
    'router.messages': () => ok([
      msg(1, { inbox, read: null, refused: null }),
      msg(2, { inbox: '1764666000001-m-0123abcd.line', read: '2026-12-01T07:00:30Z', refused: null }),
      msg(3, { inbox: '1764666000002-m-0123abcd.line', read: null, refused: 'it was written more than 30 minutes ago: send it again' }),
    ]),
  });
  await ready();
  const form = box();
  const m1 = await within(form).findByRole('group', { name: 'Message m1' });
  expect(within(m1).getByText(/^Sent at \d\d:\d\d( [AP]M)? to your router's inbox\.$/)).toBeInTheDocument();
  expect(within(form).getByRole('group', { name: 'Message m2' })).toHaveTextContent(/Sent at \d\d:\d\d( [AP]M)?\. Read at \d\d:\d\d( [AP]M)?\./);
  expect(within(form).getByRole('group', { name: 'Message m3' })).toHaveTextContent("Not read: your router's inbox refused it (it was written more than 30 minutes ago: send it again). Send it again.");
});

test('W2: five messages show, the rest behind Show older', async () => {
  talk({ 'router.messages': () => ok(Array.from({ length: 8 }, (_, i) => msg(i + 1))) });
  await ready();
  const form = box();
  await within(form).findByRole('group', { name: 'Message m8' });
  const shown = () => within(form).getAllByRole('group').filter((g) => /^Message /.test(g.getAttribute('aria-label') ?? '')).map((g) => g.getAttribute('aria-label'));
  expect(shown()).toEqual(['Message m8', 'Message m7', 'Message m6', 'Message m5', 'Message m4']);
  await userEvent.click(within(form).getByRole('button', { name: 'Show older (3)' }));
  expect(shown()).toHaveLength(8);
  await userEvent.click(within(form).getByRole('button', { name: 'Show fewer' }));
  expect(shown()).toHaveLength(5);
});

test('W4: a free line draws one Run under it, never focused, and no Cancel; a press sends its sha256', async () => {
  const stub = talk({ 'live.act': () => ok({ done: true }) });
  await ready();
  const row = item('Run the tests on W2');
  expect(within(row).queryByText('How did it go?')).toBeNull();
  expect(within(row).queryByRole('button', { name: 'Cancel' })).toBeNull();
  expect(within(row).getAllByRole('button', { name: 'Run' })).toHaveLength(1);
  const run = within(row).getByRole('button', { name: 'Run' });
  // The plan's contract: nothing on the row holds the focus (Run, History, the links and every button), so
  // Enter on a fresh item runs nothing.
  expect(row.contains(document.activeElement)).toBe(false);
  await userEvent.click(run);
  await waitFor(() => {
    const a = stub.asks.filter((x) => x.name === 'live.act').at(-1) as { name: string; args: Record<string, string> };
    expect(a.args.item).toBe('run-tests');
    expect(a.args.action).toBe('test');
    expect(a.args.hash).toMatch(/^[0-9a-f]{64}$/);
  });
});


test('a run from a live item turns every button on it off, its own command reading Running… until the run ends', async () => {
  const running: Run = {
    project: 'p0a1b2c3d',
    item: 'run-tests',
    action: 'test',
    branch: null,
    kind: 'run',
    line: 'cargo test -q',
    folder: '/Users/you/code/keel',
    startedAt: new Date(Date.now() - 3000).toISOString(),
    endedAt: null,
    state: 'running',
    code: null,
    output: '',
    cut: false,
    note: '',
    needsInput: false,
    view: true,
  };
  const current = { runs: [running] };
  const stub = talk({ 'run.get': () => ok({ runs: structuredClone(current.runs) }) });
  await ready();
  const row = item('Run the tests on W2');
  const busy = await within(row).findByRole('button', { name: 'Running…' });
  expect(busy).toBeDisabled();
  expect(busy).toHaveAttribute('aria-busy', 'true');
  for (const b of within(row).getAllByRole('button')) expect(b).toBeDisabled();
  expect(within(row).getByText(/^cargo test -q · Running for /)).toBeInTheDocument();
  current.runs = [{ ...running, state: 'done', code: 0, endedAt: new Date().toISOString() }];
  await act(async () => {
    stub.push('run.changed');
  });
  await waitFor(() => expect(within(row).getByRole('button', { name: 'Run' })).not.toBeDisabled());
  expect(within(row).queryByRole('button', { name: 'Running…' })).not.toBeInTheDocument();
  expect(within(row).getByText(/^cargo test -q · Ended after .*: exit 0\.$/)).toBeInTheDocument();
});
