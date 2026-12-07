// ItemDetail (ui/ItemDetail.tsx), through the parts index: the owner's order and every section's words; the empty
// lines; the gone item; an unreadable row; the commit step's box and its button off until text; the waiver step's
// buttons and what each sends; a command's line, folder, limit, Review first and raised reason; the answer step as
// NoticeCard's, with its delivery and Copy; History reading, read and cut; a related item's Link; the focus on a
// step; off; and long values wrapping.
import { render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import type { HistoryItem, Item, LiveAction, Unit } from '../../src/shared/contract.ts';
import type { Detail } from '../../src/window/detail.ts';
import type { HistoryItemView, UnitView } from '../../src/window/hooks.ts';
import { ItemDetail } from '../../src/window/ui/index.ts';

const NOW = new Date('2026-12-07T09:30:00Z');
const noop = (): void => undefined;

const SIGN: LiveAction = { id: 'sign', label: 'Sign off', level: 'predefined', kind: 'sign-off', branch: 'wu/E-X/w1', tip: 'a'.repeat(40) };
const MERGE: LiveAction = { id: 'merge', label: 'Merge', level: 'predefined', kind: 'merge', branch: 'wu/E-X/w1', tip: 'a'.repeat(40) };
const COMMIT: LiveAction = { id: 'commit', label: 'Commit the rule files', level: 'predefined', kind: 'rule-commit', branch: 'wu/E-X/w1' };
const ANSWER: LiveAction = { id: 'answer', label: 'Answer', level: 'predefined', kind: 'answer', prompt: 'Merge E-SANDTRIM first?', choices: ['Yes', 'No'], typed: true };
const COMMAND: LiveAction = { id: 'test', label: 'Run the window tests', level: 'needs-review', line: 'pnpm -C app test:window', folder: '/Users/you/code/keel', why: 'It reads the app once more.', limit: 30 };

const entryOf = (act: LiveAction, over: Partial<Detail['actions'][number]> = {}): Detail['actions'][number] => ({
  id: act.id,
  words: act.level === 'predefined' && (act.kind === 'sign-off' || act.kind === 'merge') ? `${act.label}…` : act.label,
  care: act.level === 'predefined' ? 'none' : 'asks first',
  opens: false,
  run: null,
  running: false,
  off: false,
  ...over,
});

const DETAIL: Detail = {
  id: 'e-x-w1',
  kind: 'Work unit',
  name: 'W1: the thing',
  status: 'to-sign',
  badges: [{ text: 'app', tone: 'info' }],
  waits: true,
  gone: null,
  description: ['The result is written.', 'The review passed.'],
  dependsOn: [{ name: 'W0: the base', outside: false }],
  epic: 'E-X: the thing',
  workers: [{ name: 'w-one', word: 'Busy' }],
  links: ['Result', 'Plan'],
  actions: [entryOf(MERGE)],
  steps: [],
  problem: null,
  item: null,
  catchingUp: false,
};
const detail = (over: Partial<Detail> = {}): Detail => ({ ...DETAIL, ...over });
const step = (act: LiveAction, over: Partial<Detail['steps'][number]> = {}): Detail['steps'][number] => ({ act, entry: entryOf(act), unit: null, raised: null, ...over });

const ITEM: Item = { id: 'result/E-X.W1@aaaaaaaaaaa', kind: 'result', group: 'yours', wu: 'E-X.W1', epic: 'E-X', title: 'Result to sign', branch: 'wu/E-X/w1', tip: 'aaaaaaa', since: null, why: 'Its review did not pass.', open: 'page', markable: false, worker: null, line: null, text: [] };
const unit = (verdict: 'PASS' | 'FAIL' | 'WAIVED'): UnitView => ({
  answer: { found: true, unit: { item: ITEM, tip: 'a'.repeat(40), base: 'b'.repeat(40), target: 'epic/E-X', gate: { verdict: 'red', problem: null, checks: [{ id: '1', name: 'notes', verdict: 'green', failures: [], waivers: [] }, { id: '2', name: 'review', verdict: 'red', failures: [{ what: 'x', fix: 'y' }], waivers: [] }] }, review: { verdict, blockers: 2, importants: 1 }, history: [], rounds: [], docs: [], files: 2 } as Unit },
  error: '',
});

const history = (over: Partial<HistoryItemView> = {}): HistoryItemView => ({
  item: {
    found: true,
    why: null,
    code: 'e-x-w1',
    type: 'wu',
    name: 'W1: the thing',
    status: 'to-sign',
    description: [],
    badges: [],
    links: [],
    actions: [],
    unreadable: null,
    created: null,
    left: null,
    timeline: [
      { at: '2026-12-07T08:00:00Z', kind: 'came', by: null, text: 'Put on Items', lines: ['type: wu'] },
      { at: '2026-12-07T08:05:00Z', kind: 'note', by: 'you', text: 'You answered the plan', lines: [] },
    ],
    related: [{ code: 'e-x', name: 'E-X: the thing', status: 'building', left: false, how: 'parent' }],
    message: null,
    cut: false,
    relatedCut: false,
    problem: null,
  } as HistoryItem,
  error: '',
  ...over,
});

type Props = Parameters<typeof ItemDetail>[0];
const draw = (props: Partial<Props> = {}) =>
  render(<ItemDetail detail={props.detail ?? detail()} history={props.history ?? history()} unit={props.unit ?? unit('PASS')} delivery={props.delivery ?? null} note={props.note ?? ''} at={props.at ?? null} now={props.now ?? NOW} onAct={props.onAct ?? noop} onOpenLink={props.onOpenLink ?? noop} onOpenItem={props.onOpenItem ?? noop} off={props.off ?? false} />);

const order = (haystack: string, needles: string[]): number[] => needles.map((n) => haystack.indexOf(n));

test('the sections come in the owner\'s order: actions, links, what it is, who works on it, history, related items', () => {
  draw();
  const text = document.body.textContent ?? '';
  const at = order(text, ['Actions', 'Links', 'What it is', 'Who works on it', 'History (', 'Related items (']);
  expect(at.every((n) => n >= 0)).toBe(true);
  expect([...at].sort((a, b) => a - b)).toEqual(at);
});

test('the identity line: kind, status, badges, Waits on you, then the problem in words', () => {
  draw({ detail: detail({ problem: 'The gate is red: 1 of 2 checks.' }) });
  expect(screen.getByText('Work unit')).toBeInTheDocument();
  expect(screen.getByText('To sign')).toBeInTheDocument();
  expect(screen.getByText('app')).toBeInTheDocument();
  expect(screen.getByText('Waits on you')).toBeInTheDocument();
  expect(screen.getByText('The gate is red: 1 of 2 checks.').closest('p')?.className).toContain('text-problem');
});

test('an empty item says No actions, No links, No worker, Nothing yet. and Nothing related.', async () => {
  const user = userEvent.setup();
  draw({ detail: detail({ actions: [], steps: [], links: [], workers: [], status: null, waits: false, badges: [] }), history: history({ item: { ...(history().item as HistoryItem), timeline: [], related: [] } }) });
  expect(screen.getByText('No actions')).toBeInTheDocument();
  expect(screen.getByText('No links')).toBeInTheDocument();
  expect(screen.getByText('No worker')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'History (0)' }));
  expect(screen.getByText('Nothing yet.')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Related items (0)' }));
  expect(screen.getByText('Nothing related.')).toBeInTheDocument();
});

test('a gone item: Gone at its time, No actions: the item is gone., and its sections still there', () => {
  draw({ detail: detail({ gone: 'Gone at 10:40', actions: [], steps: [] }) });
  expect(screen.getByText('Gone at 10:40')).toBeInTheDocument();
  expect(screen.getByText('No actions: the item is gone.')).toBeInTheDocument();
  expect(screen.getByText('Result')).toBeInTheDocument();
});

test('a row that could not be read is Item with its problem and no action', () => {
  draw({ detail: detail({ kind: 'Item', name: 'e-broken', status: null, badges: [], waits: false, actions: [], steps: [], problem: 'An item could not be read: e-broken: its name is missing' }) });
  expect(screen.getByText('Item')).toBeInTheDocument();
  expect(screen.getByText('An item could not be read: e-broken: its name is missing')).toBeInTheDocument();
  expect(screen.getByText('No actions')).toBeInTheDocument();
});

test('a rule commit\'s step: a Commit message box and a button off until it holds text; the press sends the text', async () => {
  const user = userEvent.setup();
  const onAct = vi.fn();
  draw({ detail: detail({ actions: [], steps: [step(COMMIT)] }), onAct });
  const box = screen.getByRole('textbox', { name: 'Commit message' });
  const button = screen.getByRole('button', { name: 'Commit the rule files' });
  expect(button).toBeDisabled();
  await user.type(box, 'docs(E-X.W1): the plan');
  expect(button).toBeEnabled();
  await user.click(button);
  expect(onAct).toHaveBeenCalledWith({ id: 'commit', step: 'text', text: 'docs(E-X.W1): the plan' });
});

test('a sign-off whose review did not pass: the review and gate in words, Code changes, the two boxes and their buttons, then Sign off…', async () => {
  const user = userEvent.setup();
  const onAct = vi.fn();
  draw({ detail: detail({ actions: [], steps: [step(SIGN, { unit: ITEM.id })] }), unit: unit('FAIL'), onAct });
  expect(screen.getByText('The review did not pass: 2 blockers, 1 importants.')).toBeInTheDocument();
  expect(screen.getByText('The gate is red: 1 of 2 checks.')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Code changes' }));
  expect(onAct).toHaveBeenLastCalledWith({ id: 'sign', step: 'changes' });
  await user.type(screen.getByRole('textbox', { name: 'Why the review is waived' }), 'Markup only');
  await user.click(screen.getByRole('button', { name: 'Show the waiver…' }));
  expect(onAct).toHaveBeenLastCalledWith({ id: 'sign', step: 'waive', reason: 'Markup only' });
  await user.type(screen.getByRole('textbox', { name: 'The code keel showed' }), 'abcdef123456');
  await user.click(screen.getByRole('button', { name: 'Confirm the waiver…' }));
  expect(onAct).toHaveBeenLastCalledWith({ id: 'sign', step: 'waive-confirm', reason: 'Markup only', code: 'abcdef123456' });
  await user.click(screen.getByRole('button', { name: 'Sign off…' }));
  expect(onAct).toHaveBeenLastCalledWith({ id: 'sign', step: 'sign' });
  expect(screen.queryByRole('button', { name: 'Accept the waiver…' })).not.toBeInTheDocument();
});

test('a review that waived it offers Accept the waiver… with the code, and no reason box', async () => {
  const user = userEvent.setup();
  const onAct = vi.fn();
  draw({ detail: detail({ actions: [], steps: [step(SIGN, { unit: ITEM.id })] }), unit: unit('WAIVED'), onAct });
  expect(screen.getByText('The review waived it.')).toBeInTheDocument();
  expect(screen.queryByRole('textbox', { name: 'Why the review is waived' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Show the waiver…' })).not.toBeInTheDocument();
  await user.type(screen.getByRole('textbox', { name: 'The code keel showed' }), 'abcdef123456');
  await user.click(screen.getByRole('button', { name: 'Accept the waiver…' }));
  expect(onAct).toHaveBeenLastCalledWith({ id: 'sign', step: 'accept', code: 'abcdef123456' });
});

test('a command\'s step reads its line, folder, limit and Review first, with the raised reason; its button runs it', async () => {
  const user = userEvent.setup();
  const onAct = vi.fn();
  draw({ detail: detail({ actions: [], steps: [step(COMMAND, { raised: 'it runs the app’s tests' })] }), onAct });
  expect(screen.getByText('Run the window tests: pnpm -C app test:window, in /Users/you/code/keel')).toBeInTheDocument();
  expect(screen.getByText('up to 30 minutes')).toBeInTheDocument();
  expect(screen.getByText('Review first.')).toBeInTheDocument();
  expect(screen.getByText('It reads the app once more.')).toBeInTheDocument();
  expect(screen.getByText('The app raised it: it runs the app’s tests.')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Run the window tests' }));
  expect(onAct).toHaveBeenCalledWith({ id: 'test', step: 'run' });
});

test('a command waits while the router catches up, and its button is off', () => {
  draw({ detail: detail({ actions: [], steps: [step(COMMAND)], catchingUp: true }) });
  expect(screen.getByText('Commands wait while the router catches up.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Run the window tests' })).toBeDisabled();
});

test('a question\'s step answers as a notice card does: choices, a box and Send, and the delivery with Copy', async () => {
  const user = userEvent.setup();
  const onAct = vi.fn();
  const delivery = { state: 'not-sent' as const, answer: 'Yes', args: { item: 'e-x', action: 'answer', choice: 'Yes' }, why: 'a router outside the app is running', line: 'Owner (app): e-x answer: Yes' };
  draw({ detail: detail({ kind: 'Question', actions: [], steps: [step(ANSWER)] }), delivery, onAct });
  expect(screen.getByText('Merge E-SANDTRIM first?')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Yes' }));
  expect(onAct).toHaveBeenLastCalledWith({ id: 'answer', step: 'choice', choice: 'Yes' });
  await user.type(screen.getByRole('textbox', { name: 'Answer' }), 'After the gate');
  await user.click(screen.getByRole('button', { name: 'Send' }));
  expect(onAct).toHaveBeenLastCalledWith({ id: 'answer', step: 'text', text: 'After the gate' });
  expect(screen.getByText('Owner (app): e-x answer: Yes')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Copy' }));
  expect(onAct).toHaveBeenLastCalledWith({ id: 'answer', step: 'copy', choice: 'Yes' });
  for (const choice of screen.getAllByRole('button', { name: /^(Yes|No)$/ })) expect(choice.className).not.toContain('bg-primary');
});

test('an answer that was sent clears the box it was typed in', async () => {
  const user = userEvent.setup();
  const body = (delivery: Props['delivery']) => (
    <ItemDetail detail={detail({ kind: 'Question', actions: [], steps: [step(ANSWER)] })} history={history()} unit={unit('PASS')} delivery={delivery} note="" at={null} now={NOW} onAct={noop} onOpenLink={noop} onOpenItem={noop} />
  );
  const { rerender } = render(body(null));
  const box = screen.getByRole('textbox', { name: 'Answer' });
  await user.type(box, 'After the gate');
  expect(box).toHaveValue('After the gate');
  rerender(body({ state: 'sent', at: '2026-12-07T08:05:00Z', answer: 'After the gate', args: { item: 'e-x', action: 'answer', text: 'After the gate' } }));
  expect(screen.getByRole('textbox', { name: 'Answer' })).toHaveValue('');
  expect(screen.getByText(/Sent at /)).toBeInTheDocument();
});

test('history: Reading the history… before the answer, a ProblemLine when it cannot be read, its lines when read, and the cut said', async () => {
  const user = userEvent.setup();
  const reading = draw({ history: { item: null, error: '' } });
  await user.click(screen.getByRole('button', { name: 'History (0)' }));
  expect(screen.getByText('Reading the history…')).toBeInTheDocument();
  reading.unmount();
  const failed = draw({ history: { item: null, error: 'The store is locked.' } });
  await user.click(screen.getByRole('button', { name: 'History (0)' }));
  expect(screen.getByText('The store is locked.')).toBeInTheDocument();
  failed.unmount();
  draw({ history: history({ item: { ...(history().item as HistoryItem), cut: true } }) });
  await user.click(screen.getByRole('button', { name: 'History (2)' }));
  expect(screen.getByText(/Put on Items/)).toBeInTheDocument();
  expect(screen.getByText(/You answered the plan/)).toBeInTheDocument();
  expect(screen.getByText('The store cut this timeline at its cap.')).toBeInTheDocument();
});

test('a related item\'s name is a Link that opens its popup; a related item that left says Gone', async () => {
  const user = userEvent.setup();
  const onOpenItem = vi.fn();
  draw({ history: history({ item: { ...(history().item as HistoryItem), related: [{ code: 'e-x', name: 'E-X: the thing', status: 'building', left: true, how: 'parent' }] } }), onOpenItem });
  await user.click(screen.getByRole('button', { name: 'Related items (1)' }));
  await user.click(screen.getByRole('button', { name: 'E-X: the thing' }));
  expect(onOpenItem).toHaveBeenCalledWith('e-x');
  expect(screen.getByText('Gone')).toBeInTheDocument();
});

test('opened at an action, its step takes the focus', async () => {
  draw({ detail: detail({ actions: [], steps: [step(COMMIT)] }), at: 'commit' });
  await waitFor(() => expect(screen.getByRole('textbox', { name: 'Commit message' })).toHaveFocus());
});

test('off: every button and box off, the links words, the folds still open', async () => {
  const user = userEvent.setup();
  draw({ detail: detail({ actions: [], steps: [step(COMMIT), step(SIGN, { unit: ITEM.id })] }), off: true });
  for (const button of screen.getAllByRole('button')) {
    if (button.textContent?.startsWith('History') || button.textContent?.startsWith('Related')) continue;
    expect(button).toBeDisabled();
  }
  expect(screen.getByRole('textbox', { name: 'Commit message' })).toBeDisabled();
  expect(screen.queryByRole('button', { name: 'Result' })).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'History (2)' }));
  expect(screen.getByText(/Put on Items/)).toBeInTheDocument();
});

test('long values wrap: names, links, lines and history; nothing is cut', async () => {
  const long = 'A value as long as a value may be, long enough that it has to wrap over several lines inside the popup';
  draw({ detail: detail({ name: long, description: [long], links: [long], workers: [{ name: long, word: 'Busy' }], dependsOn: [{ name: long, outside: true }] }) });
  expect(document.body.textContent).toContain(long);
  for (const element of document.querySelectorAll('*')) expect(String(element.getAttribute('class') ?? '')).not.toMatch(/truncate|text-ellipsis|whitespace-nowrap|line-clamp/);
});
