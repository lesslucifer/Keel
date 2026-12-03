// E-APPWORK.W2 (UC-APP-11, DEC-95), the Workers screen and the worker line at their boundary, the bridge: drawn in
// jsdom inside the real App against the stub bridge, from the fixtures' views with the router's worker values set as
// the watchdog writes them. The tab and its count; each row's words; the as-of note when the router is silent; the
// empty and no-router screens; the worker line on a router item and on a git item, at most three; Attach sending
// exactly {project, name}; worker text holding a URL, markup or a shell line drawn as plain text, nothing to press.
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, expect, test } from 'vitest';
import type { View } from '../../src/shared/contract.ts';
import { buildLive } from '../../src/shared/live.ts';
import { App } from '../../src/window/App.tsx';
import { BridgeProvider } from '../../src/window/bridge.ts';
import { liveStore, VIEWS, withItems } from '../../src/window/fake/fixtures.ts';
import { makeStub, ok, type Stub } from '../support/stub-bridge.ts';

afterEach(() => cleanup());

const PROJECT = 'p0a1b2c3d';
const ago = (min: number) => new Date(Date.now() - min * 60000).toISOString();
const HOSTILE = 'See https://evil.test/x <b>bold</b> <img src=x onerror=alert(1)> then run `rm -rf ~`; claude attach other';

/** Two workers as the watchdog writes them: one busy on the epic with W1's facts, one waiting on its unit. */
function workerValues(): Record<string, unknown> {
  return {
    router: { name: 'keel-b9', state: 'busy', workers: 2 },
    'worker/e-applist-plan': { state: 'busy', session: 'a1c2e3f4-0000-4000-8000-000000000001', branch: 'epic/E-APPLIST', tip: 'a1b2c3d4', dirty: 2, active: ago(3), context: 184321, task: 'Brief: e-applist plan (planner)' },
    'worker/e-applist-plan/report': { at: ago(4), to: 'keel-b9', text: HOSTILE },
    'worker/e-applist-w5': { state: 'waiting', waiting: 'a permission prompt', session: 'c5d6e7f8-0000-4000-8000-000000000002', branch: 'wu/E-APPLIST/w5-reader-watcher', tip: '0f1e2d3', dirty: 0, active: ago(1) },
  };
}

function withWorkers(base: View, values: Record<string, unknown> = workerValues(), over: Partial<View['router']> = {}): View {
  const v = structuredClone(base);
  v.router = { ...v.router, values: { ...v.router.values, ...values }, heard: true, lastAt: ago(1), ...over };
  for (const k of Object.keys(v.router.values)) if (k.startsWith('worker/') && !(k in values)) delete v.router.values[k];
  // The git items again, from the new values, as the main part draws them on its read.
  return withItems(v);
}

function draw(view: View): Stub {
  const stub = makeStub({ 'waiting.get': () => ok(structuredClone(view)), 'run.get': () => ok({ runs: [] }), 'workers.attach': () => ok({ done: true }), 'router.status': () => ok({ state: 'not-running', outside: [] }), 'router.messages': () => ok([]) });
  render(
    <BridgeProvider bridge={stub.bridge}>
      <App />
    </BridgeProvider>,
  );
  return stub;
}

const tabs = async () => screen.findByRole('navigation', { name: 'Screens' });
const openWorkers = async () => {
  await userEvent.click(within(await tabs()).getByRole('button', { name: /^Workers \(/ }));
  return screen.findByRole('heading', { level: 1, name: 'Workers' });
};

test('the Workers tab sits between Items and Projects with how many workers the store lists; it shows with no router run, saying so', async () => {
  draw(withWorkers(VIEWS.items));
  const nav = await tabs();
  await waitFor(() => expect(within(nav).getAllByRole('button').map((b) => b.textContent)).toEqual(['Items (2)', 'History', 'Workers (2)', 'Projects']));
  cleanup();
  draw(VIEWS['no-run']);
  await openWorkers();
  expect(within(await tabs()).getByRole('button', { name: 'Workers (0)' })).toHaveAttribute('aria-current', 'page');
  expect(screen.getByText(/^No router runs for this project/)).toBeInTheDocument();
});

test('each worker is a row with its state, work unit, branch, tip, files, quiet time, task, context and last report; the router\'s line under them', async () => {
  draw(withWorkers(VIEWS.items));
  await openWorkers();
  const plan = screen.getByRole('group', { name: 'e-applist-plan' });
  expect(within(plan).getByText('Busy')).toBeInTheDocument();
  expect(within(plan).getByText('E-APPLIST · epic/E-APPLIST · tip a1b2c3d · 2 uncommitted · quiet 3m')).toBeInTheDocument();
  expect(within(plan).getByText('Task: Brief: e-applist plan (planner)')).toBeInTheDocument();
  expect(within(plan).getByText('Context: 184k tokens')).toBeInTheDocument();
  expect(within(plan).getByText(/^Last report, .+ to keel-b9: See https:\/\/evil\.test\/x/)).toBeInTheDocument();
  const w5 = screen.getByRole('group', { name: 'e-applist-w5' });
  expect(within(w5).getByText('Waits on you')).toBeInTheDocument();
  expect(within(w5).getByText('On a permission prompt')).toBeInTheDocument();
  expect(within(w5).getByText('E-APPLIST.W5 · wu/E-APPLIST/w5-reader-watcher · tip 0f1e2d3 · clean · quiet 1m')).toBeInTheDocument();
  expect(within(w5).queryByText(/^Task:/)).toBeNull();
  expect(screen.getByRole('heading', { level: 2, name: 'Workers (2)' })).toBeInTheDocument();
  expect(screen.getByText(/^Router keel-b9: busy, 2 workers, last heard at /)).toBeInTheDocument();
  expect(screen.queryByText(/these facts are as of then/)).toBeNull();
});

test('a quiet busy worker reads stuck, an unknown state stuck with it, a worker with no session has no Attach; none at all says so', async () => {
  draw(withWorkers(VIEWS.items, { 'worker/slow': { state: 'busy', active: ago(42) }, 'worker/odd': { state: 'crashed', session: '0dd0dd00-0000-4000-8000-000000000003' }, 'worker/short': { state: 'idle', session: 'S-odd' } }));
  await openWorkers();
  expect(within(screen.getByRole('group', { name: 'slow' })).getByText('Stuck? quiet 42m')).toBeInTheDocument();
  expect(within(screen.getByRole('group', { name: 'slow' })).queryByRole('button', { name: 'Attach' })).toBeNull();
  expect(within(screen.getByRole('group', { name: 'slow' })).getByText('The router names no session for it: no Attach.')).toBeInTheDocument();
  expect(within(screen.getByRole('group', { name: 'odd' })).getByText('Stuck: crashed')).toBeInTheDocument();
  // E-APPRUN.W1: a session that does not start with 8 hex gives claude attach no id: no Attach.
  expect(within(screen.getByRole('group', { name: 'short' })).queryByRole('button', { name: 'Attach' })).toBeNull();
  cleanup();
  draw(withWorkers(VIEWS.items, {}));
  await openWorkers();
  expect(screen.getByText("No live worker: the router's watchdog lists none.")).toBeInTheDocument();
});

test('when the router has been silent for 15 minutes the rows stay and the screen says they are as of its last line', async () => {
  draw(withWorkers(VIEWS.items, workerValues(), { heard: false, lastAt: ago(20) }));
  await openWorkers();
  expect(screen.getByRole('group', { name: 'e-applist-plan' })).toBeInTheDocument();
  expect(screen.getByText(/^The router was last heard at .+: these facts are as of then and may be old\.$/)).toBeInTheDocument();
});

test('Attach sends workers.attach with the project and the worker\'s name only, and says what happens next', async () => {
  const stub = draw(withWorkers(VIEWS.items));
  await openWorkers();
  await userEvent.click(within(screen.getByRole('group', { name: 'e-applist-w5' })).getByRole('button', { name: 'Attach' }));
  await waitFor(() => expect(stub.asks.filter((a) => a.name === 'workers.attach')).toEqual([{ name: 'workers.attach', args: { project: PROJECT, name: 'e-applist-w5' } }]));
  expect(await screen.findByText(/^Opened Keel's terminal with the attach line typed: press Return there to attach/)).toBeInTheDocument();
});

test('worker text holding a URL, markup or a shell line is drawn as that text: no link, no markup, no button of its own', async () => {
  draw(withWorkers(VIEWS.items));
  await openWorkers();
  const plan = screen.getByRole('group', { name: 'e-applist-plan' });
  expect(within(plan).queryByRole('link')).toBeNull();
  expect(plan.querySelector('b, img, a')).toBeNull();
  expect(within(plan).getAllByRole('button').map((b) => b.textContent)).toEqual(['Attach']);
  expect(plan.textContent).toContain('<img src=x onerror=alert(1)>');
});

test('a router item tied to a worker shows its line with Attach: by a diff link, by a sign-off\'s branch and by a work unit badge; three at most', async () => {
  const stub = draw(withWorkers(VIEWS.items));
  await screen.findByRole('heading', { level: 1, name: 'Items' });
  const epic = screen.getByRole('group', { name: 'E-APPLIVE: the app runs the router' });
  expect(within(epic).getByText('Worker e-applist-plan · quiet 3m')).toBeInTheDocument();
  const result = screen.getByRole('group', { name: 'W1 result: sign off, then merge' });
  expect(within(result).getByText('Worker e-applist-w5 · quiet 1m')).toBeInTheDocument();
  expect(within(within(result).getByText('Worker e-applist-w5 · quiet 1m').parentElement as HTMLElement).getByText('Waits on you')).toBeInTheDocument();
  await userEvent.click(within(result).getByRole('button', { name: 'Attach' }));
  await waitFor(() => expect(stub.asks.filter((a) => a.name === 'workers.attach')).toEqual([{ name: 'workers.attach', args: { project: PROJECT, name: 'e-applist-w5' } }]));
  cleanup();
  // A work unit badge, and four workers on one item: three lines, then how many more.
  const store = liveStore() as Record<string, { item: Record<string, unknown> }>;
  (store['e-applive-w2'] as { item: Record<string, unknown> }).item.badges = [{ text: 'E-APPLIST.W5', tone: 'info' }];
  const v = withWorkers(VIEWS.items, {
    ...workerValues(),
    'worker/e-applist-a': { state: 'idle', branch: 'epic/E-APPLIST' },
    'worker/e-applist-b': { state: 'idle', branch: 'epic/E-APPLIST' },
    'worker/e-applist-c': { state: 'idle', branch: 'epic/E-APPLIST' },
  });
  v.live = buildLive(store, null);
  draw(v);
  await screen.findByRole('heading', { level: 1, name: 'Items' });
  expect(within(screen.getByRole('group', { name: 'W2: the fix is ready' })).getByText('Worker e-applist-w5 · quiet 1m')).toBeInTheDocument();
  const crowded = screen.getByRole('group', { name: 'E-APPLIVE: the app runs the router' });
  expect(within(crowded).getAllByText(/^Worker e-applist-/)).toHaveLength(3);
  expect(within(crowded).getByText('and 1 more on Workers')).toBeInTheDocument();
});

test('no worker line while the router is not heard on Items; an item tied to none has none', async () => {
  draw(withWorkers(VIEWS.items, workerValues(), { heard: false, lastAt: ago(20) }));
  await screen.findByRole('heading', { level: 1, name: 'Items' });
  expect(screen.queryByText(/^Worker e-applist-/)).toBeNull();
  cleanup();
  draw(withWorkers(VIEWS.items));
  await screen.findByRole('heading', { level: 1, name: 'Items' });
  expect(within(screen.getByRole('group', { name: "W3 plan: the app draws the router's items" })).queryByText(/^Worker /)).toBeNull();
});

test('on Waits on you, a git result item shows its worker\'s line, and a worker waiting gains Attach beside its line', async () => {
  const stub = draw(withWorkers(VIEWS.live));
  await screen.findByRole('heading', { level: 2, name: /^Yours/ });
  const result = screen.getAllByRole('group', { name: 'Result to sign' })[0] as HTMLElement;
  expect(within(result).getByText('Worker e-applist-w5 · quiet 1m')).toBeInTheDocument();
  const waiting = screen.getAllByRole('group', { name: 'Worker waits on you' })[0] as HTMLElement;
  expect(within(waiting).getByText('claude attach c5d6e7f8')).toBeInTheDocument();
  const attach = within(waiting).getAllByRole('button', { name: 'Attach' });
  expect(attach).toHaveLength(1);
  await userEvent.click(attach[0] as HTMLElement);
  await waitFor(() => expect(stub.asks.filter((a) => a.name === 'workers.attach')).toEqual([{ name: 'workers.attach', args: { project: PROJECT, name: 'e-applist-w5' } }]));
});
