// E-APPBUILD.W8: every flow the W1 list keeps, walked on the four-pane Board in jsdom on the fake world and a
// stub bridge: each test presses what its e2e spec presses (app/e2e/flow-*.e2e.spec.ts, appbuild.e2e.spec.ts)
// and asserts the request the press sends, its name and every argument, and the words drawn. F1's opening read,
// F2's Add and hooks, F4's focus, F5's link, F6's unit, F7's waiver steps, F8's merge and push, F9's rule
// commit, F10's answers and Copy, F11's router, F14's Attach, F15's run tab, F16's terminals and F18's build
// mismatch. F3, F12, F13 and F17 are dropped (docs/local-app.html's flow table); F18 stays proven here.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { AppState, RouterInfo, Run, UnitAnswer, View } from '../../src/shared/contract.ts';
import { buildLive } from '../../src/shared/live.ts';
import { BridgeProvider } from '../../src/window/bridge.ts';
import { makeFakeBridge } from '../../src/window/fake/fake.ts';
import { TERMINAL_VIEWS, VIEWS } from '../../src/window/fake/fixtures.ts';
import { useAppState } from '../../src/window/hooks.ts';
import { Board } from '../../src/window/screens/Board.tsx';
import { makeStub, ok, sampleState } from '../support/stub-bridge.ts';

const now = () => Promise.resolve();
const PROJECT = 'p0a1b2c3d';
const NOT_RUNNING: RouterInfo = { state: 'not-running', outside: [] };

beforeEach(() => {
  window.innerWidth = 1600;
  window.innerHeight = 900;
  localStorage.clear();
});

afterEach(() => {
  window.innerWidth = 1024;
  window.innerHeight = 768;
});

function Screen({ windowBuild }: { windowBuild?: string } = {}) {
  return <Board app={useAppState()} windowBuild={windowBuild} />;
}

function show(bridge: ReturnType<typeof makeStub>['bridge']) {
  return render(
    <BridgeProvider bridge={bridge}>
      <Screen />
    </BridgeProvider>,
  );
}

/** A stub whose initial view is `view`: the state, the view, and a router that does not run. */
function stubWith(view: View = VIEWS.live) {
  return makeStub({ 'state.get': () => ok(sampleState()), 'waiting.get': () => ok(view), 'router.status': () => ok(NOT_RUNNING) });
}

const findDialog = (name: RegExp) => screen.findByRole('dialog', { name });
const pane = (name: string) => screen.getByLabelText(name);
const tileIn = (id: string): HTMLElement => document.querySelector(`[data-tile="${id}"]`) as HTMLElement;

const AT = '2026-12-08T09:00:00+07:00';
const entry = (n: number, item: Record<string, unknown>) => ({
  n,
  at: AT,
  item: { schema: 'item/v2', description: [], badges: [], links: [], actions: [], 'needs-user': false, ...item },
});
/** A view drawn from a store of item/v2 rows, with the focus on `focus` when given. */
function viewOf(store: Record<string, unknown>, focus?: string): View {
  const v = structuredClone(VIEWS.live);
  v.live = buildLive(store, null);
  v.focus = focus === undefined ? null : { wu: null, seq: 1, item: focus };
  return v;
}

/** A UnitAnswer for the sign-off step, echoing the item id the test asks with. */
function unitAnswer(verdict: 'FAIL' | 'WAIVED', id: string): UnitAnswer {
  const item = { id, kind: 'result' as const, group: 'yours' as const, wu: 'E-POPUP.W2', epic: 'E-POPUP', title: 'Result to sign', branch: 'wu/E-A/w1-sign', tip: '2222222', since: null, why: 'Its review did not pass.', open: 'page' as const, markable: false, worker: null, line: null, text: [] };
  return {
    found: true,
    unit: {
      item,
      tip: '2'.repeat(40),
      base: 'b'.repeat(40),
      target: 'epic/E-POPUP',
      gate: { verdict: 'red', problem: null, checks: [{ id: '2', name: 'review', verdict: 'red', failures: [{ what: 'x', fix: 'y' }], waivers: [] }] },
      review: { verdict, blockers: 2, importants: 1 },
      history: [],
      rounds: [],
      docs: [],
      files: 2,
    },
  };
}

test('F1: the window reads state.get and waiting.get, and reads again on state.changed and waiting.changed', async () => {
  const stub = stubWith();
  show(stub.bridge);
  await screen.findByRole('heading', { name: 'keel' });
  expect(stub.asks.filter((a) => a.name === 'state.get').length).toBe(1);
  expect(stub.asks.filter((a) => a.name === 'waiting.get').length).toBe(1);
  act(() => {
    stub.push('state.changed');
  });
  await waitFor(() => expect(stub.asks.filter((a) => a.name === 'state.get').length).toBeGreaterThan(1));
  act(() => {
    stub.push('waiting.changed');
  });
  await waitFor(() => expect(stub.asks.filter((a) => a.name === 'waiting.get').length).toBeGreaterThan(1));
});

test('F2: Add a project sends projects.add, and Open the terminal sends terminal.hooks', async () => {
  const user = userEvent.setup();
  const none = stubWith({ ...structuredClone(VIEWS.live), project: null, git: null });
  none.answer('state.get', () => ok(sampleState({ projects: [] })));
  const first = show(none.bridge);
  await user.click(await screen.findByRole('button', { name: 'Add project' }));
  expect(none.asks.filter((a) => a.name === 'projects.add')).toEqual([{ name: 'projects.add', args: {} }]);
  first.unmount();

  const warning = { ...(sampleState().projects[0] as AppState['projects'][number]), warning: 'not gated: hooks not installed' };
  const gated = stubWith();
  gated.answer('state.get', () => ok(sampleState({ projects: [warning] })));
  gated.answer('terminal.hooks', () => ok({ done: true }));
  show(gated.bridge);
  const row = await within(pane('Left pane')).findByRole('group', { name: 'Not gated' });
  await user.click(within(row).getByRole('button', { name: 'Open the terminal…' }));
  expect(gated.asks.filter((a) => a.name === 'terminal.hooks')).toEqual([{ name: 'terminal.hooks', args: { project: PROJECT } }]);
});

test('F4: a focus on an item opens that item\'s popup', async () => {
  const view: View = { ...structuredClone(VIEWS.live), focus: { wu: null, seq: 1, item: 'e-keelfix-w1' } };
  show(stubWith(view).bridge);
  const box = await findDialog(/^Work unit · W1: the gate reads notes/);
  expect(box).toHaveAttribute('aria-modal', 'true');
});

test('F5: a link in the popup sends live.link with the item and the link\'s index', async () => {
  const user = userEvent.setup();
  const view: View = viewOf({ 'e-link': entry(1, { code: 'e-link', type: 'epic', name: 'E-LINK: one link', status: 'building', links: [{ label: 'The plan', kind: 'doc', path: 'docs/work/plan.html', tip: 'a'.repeat(40) }, { label: 'Changes', kind: 'diff', branch: 'wu/E-A/w1-sign' }] }) }, 'e-link');
  const stub = stubWith(view);
  stub.answer('live.link', () => ok({ done: true }));
  show(stub.bridge);
  const box = await findDialog(/^Epic · E-LINK: one link/);
  await user.click(within(box).getByRole('button', { name: 'Changes' }));
  await waitFor(() => expect(stub.names()).toContain('live.link'));
  expect(stub.asks.find((a) => a.name === 'live.link')?.args).toEqual({ item: 'e-link', index: '1' });
});

test('F6: a sign-off\'s step asks unit.get, and Code changes sends unit.changes', async () => {
  const user = userEvent.setup();
  const stub = makeStub({ 'state.get': () => ok(sampleState()), 'waiting.get': () => ok(structuredClone(VIEWS['popup-failed'])), 'router.status': () => ok(NOT_RUNNING) });
  stub.answer('unit.get', (args) => ok(unitAnswer('FAIL', args.item ?? '')));
  stub.answer('unit.changes', () => ok({ done: true }));
  show(stub.bridge);
  const box = await findDialog(/^Work unit · W2: to sign, the review did not pass/);
  await waitFor(() => expect(stub.names()).toContain('unit.get'));
  await user.click(within(box).getAllByRole('button', { name: 'Code changes' })[0] as HTMLElement);
  await waitFor(() => expect(stub.names()).toContain('unit.changes'));
  const unit = stub.asks.find((a) => a.name === 'unit.get')?.args.item;
  expect(unit).toMatch(/^result\/E-POPUP\.W2-[0-9a-f]{8}@2{7,12}$/);
  expect(stub.asks.find((a) => a.name === 'unit.changes')?.args.item).toBe(unit);
  expect(stub.names().indexOf('unit.get')).toBeLessThan(stub.names().indexOf('unit.changes'));
});

test('F7: Sign off, waive, confirm and accept send run.sign, run.waive, run.waive-confirm and run.accept with what was typed', async () => {
  const user = userEvent.setup();
  const failed = makeStub({ 'state.get': () => ok(sampleState()), 'waiting.get': () => ok(structuredClone(VIEWS['popup-failed'])), 'router.status': () => ok(NOT_RUNNING) });
  failed.answer('unit.get', (args) => ok(unitAnswer('FAIL', args.item ?? '')));
  for (const name of ['run.waive', 'run.waive-confirm', 'run.sign'] as const) failed.answer(name, () => ok({ done: true }));
  const first = show(failed.bridge);
  const box = await findDialog(/^Work unit · W2: to sign, the review did not pass/);
  await user.type(within(box).getByRole('textbox', { name: 'Why the review is waived' }), 'Markup only');
  await user.click(within(box).getByRole('button', { name: 'Show the waiver…' }));
  await waitFor(() => expect(failed.names()).toContain('run.waive'));
  expect(failed.asks.find((a) => a.name === 'run.waive')?.args).toMatchObject({ reason: 'Markup only' });
  expect(failed.asks.find((a) => a.name === 'run.waive')?.args.item ?? '').toMatch(/^result\/E-POPUP\.W2-[0-9a-f]{8}@2{7,12}$/);
  await user.type(within(box).getByRole('textbox', { name: 'The code keel showed' }), 'abcdef123456');
  await user.click(within(box).getByRole('button', { name: 'Confirm the waiver…' }));
  await waitFor(() => expect(failed.names()).toContain('run.waive-confirm'));
  expect(failed.asks.find((a) => a.name === 'run.waive-confirm')?.args).toMatchObject({ reason: 'Markup only', code: 'abcdef123456' });
  await user.click(within(box).getByRole('button', { name: 'Sign off…' }));
  await waitFor(() => expect(failed.names()).toContain('run.sign'));
  expect(failed.asks.find((a) => a.name === 'run.sign')?.args.item ?? '').toMatch(/^result\/E-POPUP\.W2-[0-9a-f]{8}@2{7,12}$/);
  first.unmount();

  const waived = makeStub({ 'state.get': () => ok(sampleState()), 'waiting.get': () => ok(structuredClone(VIEWS['popup-waived'])), 'router.status': () => ok(NOT_RUNNING) });
  waived.answer('unit.get', (args) => ok(unitAnswer('WAIVED', args.item ?? '')));
  waived.answer('run.accept', () => ok({ done: true }));
  show(waived.bridge);
  const next = await findDialog(/^Work unit · W3: to sign, the review waived it/);
  fireEvent.change(within(next).getByRole('textbox', { name: 'The code keel showed' }), { target: { value: 'abcdef123456' } });
  await user.click(within(next).getByRole('button', { name: 'Accept the waiver…' }));
  await waitFor(() => expect(waived.names()).toContain('run.accept'));
  expect(waived.asks.find((a) => a.name === 'run.accept')?.args).toMatchObject({ code: 'abcdef123456' });
});

test('F8: Merge and Push on a store item send live.act with the item and the action, and no text', async () => {
  const user = userEvent.setup();
  const store = {
    'e-merge': entry(1, {
      code: 'e-merge',
      type: 'epic',
      name: 'E-MERGE: merge and push',
      status: 'to-sign',
      actions: [
        { id: 'merge', label: 'Merge', level: 'predefined', kind: 'merge', branch: 'wu/E-A/w1-sign', tip: 'a'.repeat(40) },
        { id: 'push', label: 'Push', level: 'predefined', kind: 'push' },
      ],
    }),
  };
  const stub = stubWith(viewOf(store, 'e-merge'));
  stub.answer('live.act', () => ok({ done: true }));
  show(stub.bridge);
  const box = await findDialog(/^Epic · E-MERGE: merge and push/);
  await user.click(within(box).getByRole('button', { name: 'Merge…' }));
  await waitFor(() => expect(stub.asks.some((a) => a.name === 'live.act' && a.args.action === 'merge')).toBe(true));
  await user.click(within(box).getByRole('button', { name: 'Push…' }));
  await waitFor(() => expect(stub.asks.some((a) => a.name === 'live.act' && a.args.action === 'push')).toBe(true));
  expect(stub.asks.filter((a) => a.name === 'live.act').map((a) => a.args)).toEqual([
    { item: 'e-merge', action: 'merge' },
    { item: 'e-merge', action: 'push' },
  ]);
});

test('F9: a rule commit sends live.act with the message the owner typed', async () => {
  const user = userEvent.setup();
  const stub = stubWith(structuredClone(VIEWS['popup-commit']));
  stub.answer('live.act', () => ok({ done: true }));
  show(stub.bridge);
  const box = await findDialog(/^Work unit · W4: a rule commit to type/);
  await user.type(within(box).getByRole('textbox', { name: 'Commit message' }), 'docs(E-A): a rule page');
  await user.click(within(box).getByRole('button', { name: 'Commit the rule files…' }));
  await waitFor(() => expect(stub.names()).toContain('live.act'));
  expect(stub.asks.find((a) => a.name === 'live.act')?.args).toEqual({ item: 'e-popup-w4', action: 'commit', text: 'docs(E-A): a rule page' });
});

test('F10: an answer on a notice card sends live.act with its choice or text, and Copy sends live.copy', async () => {
  const user = userEvent.setup();
  const choose = stubWith(structuredClone(VIEWS.live));
  choose.answer('live.act', () => ok({ done: true }));
  const first = show(choose.bridge);
  const question = await within(pane('Right pane')).findByRole('button', { name: /^Question / });
  await user.click(within(question.parentElement as HTMLElement).getByRole('button', { name: 'Yes' }));
  expect(choose.asks.filter((a) => a.name === 'live.act')).toEqual([{ name: 'live.act', args: { item: 'n-question', action: 'answer', choice: 'Yes' } }]);
  first.unmount();

  const typed = stubWith(structuredClone(VIEWS.live));
  typed.answer('live.act', () => ok({ done: true }));
  const second = show(typed.bridge);
  const q2 = await within(pane('Right pane')).findByRole('button', { name: /^Question / });
  await user.type(within(q2.parentElement as HTMLElement).getByRole('textbox', { name: 'Answer' }), 'After the gate{Enter}');
  expect(typed.asks.filter((a) => a.name === 'live.act')).toEqual([{ name: 'live.act', args: { item: 'n-question', action: 'answer', text: 'After the gate' } }]);
  second.unmount();

  const copy = stubWith(structuredClone(VIEWS.live));
  copy.answer('live.act', () => ok({ done: false, why: 'a router outside the app is running', line: 'Owner (app): n-question answer: Yes' }));
  copy.answer('live.copy', () => ok({ done: true }));
  show(copy.bridge);
  const q3 = await within(pane('Right pane')).findByRole('button', { name: /^Question / });
  await user.click(within(q3.parentElement as HTMLElement).getByRole('button', { name: 'Yes' }));
  expect(await screen.findByText(/^Not sent: a router outside the app is running\./)).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Copy' }));
  expect(copy.asks.filter((a) => a.name === 'live.copy')).toEqual([{ name: 'live.copy', args: { item: 'n-question', action: 'answer', choice: 'Yes' } }]);
});

test('F11: Start router, Stop router and Stop the outside router send router.start, router.stop and router.stop-outside', async () => {
  const user = userEvent.setup();
  const cases: Array<[RouterInfo, string, string]> = [
    [{ state: 'not-running', outside: [] }, 'Start router', 'router.start'],
    [{ state: 'running', since: '2026-12-08T09:00:00+07:00', session: null, outside: [] }, 'Stop router…', 'router.stop'],
    [{ state: 'not-running', outside: [{ pid: 7, started: 'Mon Dec 8 09:15:00 2026' }] }, 'Stop the outside router…', 'router.stop-outside'],
  ];
  for (const [info, label, name] of cases) {
    const stub = stubWith();
    stub.answer('router.status', () => ok(info));
    stub.answer(name as 'router.start', () => ok({ done: true }));
    const { unmount } = show(stub.bridge);
    const before = stub.names().filter((n) => n === name).length;
    await user.click(await screen.findByRole('button', { name: label }));
    await waitFor(() => expect(stub.names().filter((n) => n === name).length).toBeGreaterThan(before));
    expect(stub.asks.filter((a) => a.name === name).at(-1)?.args).toEqual({ project: PROJECT });
    unmount();
  }
});

test('F14: Attach on a tile sends live.act, and a terminal.changed shows the Attach tab', async () => {
  const user = userEvent.setup();
  const store = {
    'e-work': entry(1, { code: 'e-work', type: 'epic', name: 'E-WORK: one worker', status: 'building' }),
    'e-work-w2': entry(2, {
      code: 'e-work-w2',
      type: 'wu',
      parent: 'e-work',
      name: 'W2: its worker',
      status: 'building',
      links: [{ label: 'Changes', kind: 'diff', branch: 'wu/E-A/w2-open' }],
      actions: [{ id: 'attach', label: 'Attach', level: 'predefined', kind: 'attach', worker: 'keel-a-w2' }],
    }),
  };
  const view = viewOf(store);
  view.router.values['worker/keel-a-w2'] = { state: 'busy', session: '7a1b2c3d-0000-4000-8000-0000000000c2', branch: 'wu/E-A/w2-open', tip: '7a1b2c3', dirty: 0, active: '2026-12-08T09:00:00+07:00' };
  const stub = stubWith(view);
  stub.answer('live.act', () => ok({ done: true }));
  stub.answer('terminal.get', () => ok({ terminals: [] }));
  show(stub.bridge);
  await user.click(await within(pane('Left pane')).findByRole('button', { name: /^Epic e-work:/ }));
  await user.click(within(tileIn('e-work-w2')).getByRole('button', { name: 'Attach' }));
  await waitFor(() => expect(stub.names()).toContain('live.act'));
  expect(stub.asks.find((a) => a.name === 'live.act')?.args).toEqual({ item: 'e-work-w2', action: 'attach' });
  stub.answer('terminal.get', () => ok({ terminals: [{ tab: 602, kind: 'attach', label: 'Attach keel-a-w2', ended: false, opened: '2026-12-08T09:01:00+07:00' }] }));
  act(() => {
    stub.push('terminal.changed');
  });
  expect(await within(pane('Bottom pane')).findByRole('button', { name: 'Attach keel-a-w2' })).toBeInTheDocument();
});

test('F15: a run\'s tab sends terminal.focus, Fold and Show send terminal.dock, and Stop sends run.stop', async () => {
  const run = TERMINAL_VIEWS.terminals.runs[0] as Run;
  const stub = stubWith();
  stub.answer('run.get', () => ok({ runs: [run] }));
  stub.answer('terminal.get', () => ok({ terminals: [] }));
  for (const name of ['terminal.dock', 'terminal.focus', 'run.stop'] as const) stub.answer(name, () => ok({ done: true }));
  const rect = { x: 0, y: 497, width: 1024, height: 271, top: 497, left: 0, right: 1024, bottom: 768, toJSON: () => ({}) } as DOMRect;
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(rect);
  try {
    show(stub.bridge);
    const bottom = pane('Bottom pane');
    const tab = await within(bottom).findByRole('button', { name: 'Sign off E-SANDTRIM.W2' });
    await waitFor(() => expect(stub.asks.some((a) => a.name === 'terminal.dock' && a.args.height === '271')).toBe(true));
    fireEvent.click(tab);
    await waitFor(() => expect(stub.asks.filter((a) => a.name === 'terminal.focus').at(-1)?.args).toEqual({ tab: String(run.id) }));
    fireEvent.click(within(bottom).getByRole('button', { name: 'Fold' }));
    await waitFor(() => expect(stub.asks.filter((a) => a.name === 'terminal.dock').at(-1)?.args.height).toBe('0'));
    fireEvent.click(within(bottom).getByRole('button', { name: 'Show' }));
    await waitFor(() => expect(stub.asks.filter((a) => a.name === 'terminal.dock').at(-1)?.args.height).toBe('271'));
    fireEvent.click(within(bottom).getByRole('button', { name: 'Stop…' }));
    await waitFor(() => expect(stub.names()).toContain('run.stop'));
    expect(stub.asks.find((a) => a.name === 'run.stop')?.args).toEqual({ project: PROJECT, run: String(run.id) });
  } finally {
    vi.restoreAllMocks();
  }
});

test('F16: New terminal sends terminal.project, and an item\'s Terminal sends live.act', async () => {
  const user = userEvent.setup();
  const store = {
    'e-term': entry(1, { code: 'e-term', type: 'epic', name: 'E-TERM: a terminal', status: 'building', actions: [{ id: 'term', label: 'Terminal', level: 'predefined', kind: 'terminal', folder: '/tmp/work' }] }),
  };
  const stub = stubWith(viewOf(store, 'e-term'));
  stub.answer('terminal.project', () => ok({ done: true }));
  stub.answer('live.act', () => ok({ done: true }));
  show(stub.bridge);
  await user.click(await within(pane('Bottom pane')).findByRole('button', { name: 'New terminal' }));
  await waitFor(() => expect(stub.asks.filter((a) => a.name === 'terminal.project')).toEqual([{ name: 'terminal.project', args: { project: PROJECT } }]));
  const box = await findDialog(/^Epic · E-TERM: a terminal/);
  await user.click(within(box).getByRole('button', { name: 'Terminal' }));
  await waitFor(() => expect(stub.names()).toContain('live.act'));
  expect(stub.asks.find((a) => a.name === 'live.act')?.args).toEqual({ item: 'e-term', action: 'term' });
});

test('F18: a build mismatch says restart Keel and turns every button off', async () => {
  render(
    <BridgeProvider bridge={makeFakeBridge('build-mismatch', { wait: now })}>
      <Screen windowBuild="this-window @ ffffffff" />
    </BridgeProvider>,
  );
  expect(await screen.findByText("This window and Keel's main part are different builds:")).toBeInTheDocument();
  expect(screen.getByText('restart Keel.')).toBeInTheDocument();
  expect(await screen.findByRole('button', { name: 'Start router' })).toBeDisabled();
});
