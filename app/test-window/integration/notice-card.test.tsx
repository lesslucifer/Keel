// NoticeCard (ui/NoticeCard.tsx), through the parts index (E-APPBUILD.W5): an alert reads in one order (kind
// heavy, the time, status and badges, New when unread, Waits on you, the problem line, the headline, every
// line, then the foot); a log alert holds only the kind and its lines; a question's choices and typed box
// answer with its action; Sending is busy, Not sent is a ProblemLine with Copy for a router outside the app;
// off turns every control off while a press still picks; and long text wraps with no ellipsis.
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import type { AnswerArgs, Delivery } from '../../src/shared/router.ts';
import type { NoticeEntry } from '../../src/window/notices.ts';
import type { ActionEntry } from '../../src/window/acts.ts';
import { NoticeCard } from '../../src/window/ui/index.ts';

const AT = '2026-12-06T10:12:00+07:00';
const ARGS: AnswerArgs = { item: 'n-question', action: 'answer', choice: 'Yes' };
const LONG = 'A headline, a line, a choice and a line to type long enough to wrap over several lines, never cut and never ending in dots';
const act = (id: string, words: string, care: ActionEntry['care'], over: Partial<ActionEntry> = {}): ActionEntry => ({ id, words, care, opens: false, run: null, running: false, off: false, ...over });

function alert(over: Partial<NoticeEntry> = {}): NoticeEntry {
  return {
    source: 'store',
    key: 'store:n-question:7',
    kind: 'Alert',
    run: null,
    code: 'n-question',
    wu: null,
    item: 'n-question',
    n: 7,
    at: AT,
    headline: 'Review passed for W2',
    lines: ['The gate is green.', 'Every check passed.'],
    status: null,
    badges: [],
    waits: false,
    links: [],
    actions: [],
    answer: null,
    problem: null,
    unread: false,
    ...over,
  };
}

const QUESTION: Partial<NoticeEntry> = {
  kind: 'Question',
  headline: 'Merge E-SANDTRIM first?',
  lines: ['Both change the same files.'],
  status: 'waiting',
  badges: [{ text: 'app', tone: 'info' }],
  waits: true,
  links: ['Plan', 'Changes'],
  actions: [act('later', 'Merge later', 'types the line', { opens: true })],
  answer: { id: 'answer', prompt: 'Merge E-SANDTRIM first this time?', choices: ['Yes', 'No'], typed: true },
};

interface Props {
  delivery?: Delivery | null;
  picked?: boolean;
  off?: boolean;
  onAnswer?: () => void;
  onCopy?: () => void;
  onOpenLink?: () => void;
  onPick?: () => void;
  onPressAction?: (id: string) => void;
}

function draw(over: Partial<NoticeEntry> = {}, props: Props = {}) {
  cleanup();
  const a = alert(over);
  const onAnswer = vi.fn(props.onAnswer);
  const onCopy = vi.fn(props.onCopy);
  const onOpenLink = vi.fn(props.onOpenLink);
  const onPick = vi.fn(props.onPick);
  const onPressAction = vi.fn(props.onPressAction);
  render(<NoticeCard alert={a} unread={a.unread} delivery={props.delivery ?? null} onAnswer={onAnswer} onCopy={onCopy} onOpenLink={onOpenLink} onPressAction={onPressAction} now={new Date('2026-12-07T09:30:00Z')} picked={props.picked ?? false} onPick={onPick} off={props.off ?? false} />);
  const card = screen.getByRole('button', { name: new RegExp(`^${a.kind} `) });
  return { a, card, onAnswer, onCopy, onOpenLink, onPressAction, onPick };
}

test('the card reads in one order: kind heavy, the time, status, badges, New, Waits on you, then the headline and every line', () => {
  const { card } = draw({ status: 'to-read', badges: [{ text: 'app', tone: 'info' }], waits: true, unread: true });
  const kind = within(card).getByText('Alert');
  expect(kind.className).toContain('font-medium');
  expect(kind.className).toContain('text-ui');
  expect(within(card).getByText(/\d{1,2}:\d{2}/)).toBeInTheDocument();
  expect(within(card).getByText('To read')).toBeInTheDocument();
  expect(within(card).getByText('app')).toBeInTheDocument();
  expect(within(card).getByText('New')).toBeInTheDocument();
  expect(within(card).getByText('Waits on you')).toBeInTheDocument();
  const text = card.textContent ?? '';
  expect(text.indexOf('Alert')).toBeLessThan(text.indexOf('To read'));
  expect(text.indexOf('To read')).toBeLessThan(text.indexOf('app'));
  expect(text.indexOf('app')).toBeLessThan(text.indexOf('New'));
  expect(text.indexOf('New')).toBeLessThan(text.indexOf('Waits on you'));
  expect(text.indexOf('Waits on you')).toBeLessThan(text.indexOf('Review passed for W2'));
  expect(text.indexOf('Review passed for W2')).toBeLessThan(text.indexOf('The gate is green.'));
  expect(text.indexOf('The gate is green.')).toBeLessThan(text.indexOf('Every check passed.'));
});

test('the code is not drawn beside the kind; the card\'s accessible name still carries it', () => {
  const { card } = draw();
  expect(card.textContent).not.toContain('n-question');
  expect(card).toHaveAccessibleName(/Alert .* n-question: Review passed for W2/);
});

test('a log alert holds only the kind, the time, its headline and every line: no status, badge, link or action', () => {
  const { card } = draw({
    source: 'log',
    key: 'log:keel-1c:40',
    code: null,
    item: null,
    wu: 'E-APPBUILD.W5',
    headline: 'Plan to read',
    lines: ['The plan is committed.', 'Five choices.'],
  });
  expect(card.textContent).not.toContain('E-APPBUILD.W5');
  expect(card).toHaveAccessibleName(/Alert .* E-APPBUILD.W5: Plan to read/);
  expect(within(card).queryByText('New')).not.toBeInTheDocument();
  expect(within(card).getByText('Plan to read')).toBeInTheDocument();
  expect(within(card).getByText('Five choices.')).toBeInTheDocument();
  expect(screen.queryByRole('link')).not.toBeInTheDocument();
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
});

test('a question shows its prompt, one small plain choice per answer (none solid), and a typed box with Send', () => {
  draw(QUESTION);
  expect(screen.getByText('Merge E-SANDTRIM first this time?')).toBeInTheDocument();
  const yes = screen.getByRole('button', { name: 'Yes' });
  const no = screen.getByRole('button', { name: 'No' });
  for (const choice of [yes, no]) {
    expect(choice.className).not.toContain('bg-primary');
    expect(choice.className).toContain('min-h-control');
  }
  expect(screen.getByRole('textbox', { name: 'Answer' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Send' })).toBeInTheDocument();
});

test('a choice press calls onAnswer with the action and the choice; the card runs nothing itself', async () => {
  const { onAnswer, onPick } = draw(QUESTION);
  await userEvent.setup().click(screen.getByRole('button', { name: 'No' }));
  expect(onAnswer).toHaveBeenCalledWith({ action: 'answer', choice: 'No' });
  expect(onPick).not.toHaveBeenCalled();
});

test('the typed box sends its text by Return and by Send, and not while an input method is composing', async () => {
  const user = userEvent.setup();
  const { onAnswer } = draw(QUESTION);
  const box = screen.getByRole('textbox', { name: 'Answer' });
  await user.type(box, 'After the gate');
  fireEvent.keyDown(box, { key: 'Enter', isComposing: true });
  expect(onAnswer).not.toHaveBeenCalled();
  fireEvent.keyDown(box, { key: 'Enter', isComposing: false });
  expect(onAnswer).toHaveBeenCalledWith({ action: 'answer', text: 'After the gate' });
  await user.clear(box);
  await user.type(box, 'Next week');
  await user.click(screen.getByRole('button', { name: 'Send' }));
  expect(onAnswer).toHaveBeenCalledWith({ action: 'answer', text: 'Next week' });
});

test('Sending shows its words and makes every choice and Send busy', () => {
  draw(QUESTION, { delivery: { state: 'sending', answer: 'Yes', args: ARGS } });
  expect(screen.getByText('Sending: Yes…')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Yes' })).toHaveAttribute('aria-busy', 'true');
  expect(screen.getByRole('button', { name: 'Send' })).toHaveAttribute('aria-busy', 'true');
});

test('Sent and Read are plain words; the controls stay so a second answer can follow', () => {
  draw(QUESTION, { delivery: { state: 'sent', at: AT, answer: 'Yes', args: ARGS } });
  expect(screen.getByText(/^Sent at .*: Yes\.$/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Yes' })).toBeInTheDocument();
});

test('Not sent is a ProblemLine; a line for a router outside the app follows whole with Copy', async () => {
  const line = 'Owner (app): n-question answer: Yes';
  const { onCopy } = draw(QUESTION, { delivery: { state: 'not-sent', answer: 'Yes', args: ARGS, why: 'a router outside the app is running', line } });
  const problem = screen.getByText(/^Not sent: a router outside the app is running\./);
  expect(problem.closest('p')?.className).toContain('text-problem');
  expect(screen.getByText(line)).toBeInTheDocument();
  await userEvent.setup().click(screen.getByRole('button', { name: 'Copy' }));
  expect(onCopy).toHaveBeenCalledTimes(1);
});

test('Not read is a ProblemLine too, and no router reads Press Start router', () => {
  draw(QUESTION, { delivery: { state: 'not-sent', answer: 'Yes', args: ARGS, why: 'The router is not running: start it to answer.', line: null } });
  expect(screen.getByText('Not sent: the router is not running. Press Start router, then answer again.')).toBeInTheDocument();
  draw(QUESTION, { delivery: { state: 'refused', answer: 'Yes', args: ARGS, why: 'too old' } });
  const refused = screen.getAllByText(/^Not read: .*Answer again\.$/);
  expect(refused[0]?.closest('p')?.className).toContain('text-problem');
});

test('New is a compact mark in words, and gone once the alert is read', () => {
  const { card } = draw({ unread: true });
  const mark = within(card).getByText('New');
  expect(mark.className).toContain('text-legal');
  draw({ unread: false });
  expect(screen.queryByText('New')).not.toBeInTheDocument();
});

test('a link calls onOpenLink with its index; with no link and no other action the foot draws nothing', async () => {
  const { onOpenLink } = draw({ links: ['Plan', 'Changes'] });
  await userEvent.setup().click(screen.getByRole('button', { name: 'Changes' }));
  expect(onOpenLink).toHaveBeenCalledWith(1);
  draw({ links: [], actions: [] });
  expect(screen.queryByRole('button', { name: 'Plan' })).not.toBeInTheDocument();
  expect(screen.queryByText('No links')).not.toBeInTheDocument();
  expect(screen.queryByText('No actions')).not.toBeInTheDocument();
});

test('another action is a button with its care after it, and its press reports the action', async () => {
  const user = userEvent.setup();
  const { onPressAction } = draw({ actions: [act('later', 'Merge later', 'asks first', { opens: true })] });
  expect(screen.getByText('asks first')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Merge later' }));
  expect(onPressAction).toHaveBeenCalledWith('later');
});

test('with a problem the row\'s ProblemLine takes the headline\'s place', () => {
  const { card } = draw({ code: 'n-broken', item: null, headline: '', lines: [], problem: 'An item could not be read: n-broken: its name is missing' });
  expect(within(card).getByText('An item could not be read: n-broken: its name is missing')).toBeInTheDocument();
  expect(within(card).queryByText('Review passed for W2')).not.toBeInTheDocument();
});

test('off turns every choice, the box, Send, Copy and each link off; the press still picks', async () => {
  const user = userEvent.setup();
  const { onPick, onCopy } = draw(QUESTION, { off: true, delivery: { state: 'not-sent', answer: 'Yes', args: ARGS, why: 'a router outside the app', line: 'Owner (app): n-question answer: Yes' } });
  for (const name of ['Yes', 'No', 'Send', 'Copy', 'Merge later']) expect(screen.getByRole('button', { name })).toBeDisabled();
  expect(screen.getByRole('textbox', { name: 'Answer' })).toBeDisabled();
  expect(screen.queryByRole('button', { name: 'Plan' })).not.toBeInTheDocument();
  expect(screen.getByText('Plan')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: /^Question / }));
  expect(onPick).toHaveBeenCalledTimes(1);
  expect(onCopy).not.toHaveBeenCalled();
});

test('a picked card says so to a screen reader', () => {
  const { card } = draw({}, { picked: true });
  expect(card).toHaveAttribute('aria-current', 'true');
});

test('every long text wraps and nothing ends in dots', () => {
  const { card } = draw({ headline: LONG, lines: [LONG], links: [LONG], actions: [act('long', LONG, 'asks first')], badges: [{ text: LONG, tone: 'info' }], answer: { id: 'answer', prompt: LONG, choices: [LONG], typed: true } });
  for (const text of within(card).getAllByText(new RegExp(`^${LONG.slice(0, 20)}`))) expect(text.className).toContain('break-words');
  expect(card.querySelectorAll('.truncate')).toHaveLength(0);
  expect(card.textContent?.endsWith('…')).toBe(false);
  expect(within(card).getAllByText(LONG).length).toBeGreaterThan(0);
});
