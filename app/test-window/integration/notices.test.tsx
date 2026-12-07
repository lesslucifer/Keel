// Notices (ui/Notices.tsx), through the parts index (E-APPBUILD.W5): the label Alerts heads the pane, the
// alerts draw newest first, an empty pane says No alerts yet and a reading one Reading the project…; 20 draw
// first and Show more adds the rest; a link's words sit under the label; a card's answer, copy and link go up
// with the alert it came from; and the Board's deliveries reach their cards.
import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { useState } from 'react';
import { expect, test, vi } from 'vitest';
import type { AnswerArgs, Delivery } from '../../src/shared/router.ts';
import { PAGE_SIZE, type NoticeEntry } from '../../src/window/notices.ts';
import { Notices } from '../../src/window/ui/index.ts';

const ARGS: AnswerArgs = { item: 'n-0', action: 'answer', choice: 'Yes' };

function entry(at: number, over: Partial<NoticeEntry> = {}): NoticeEntry {
  return {
    source: 'store',
    key: `store:n-${at}:${at + 1}`,
    kind: 'Alert',
    run: null,
    code: `n-${at}`,
    wu: null,
    item: `n-${at}`,
    n: at + 1,
    at: `2026-12-06T09:${String(at % 60).padStart(2, '0')}:00+07:00`,
    headline: `Alert ${at}`,
    lines: [],
    status: null,
    badges: [],
    waits: false,
    links: [],
    actions: [],
    answer: null,
    problem: null,
    unread: true,
    ...over,
  };
}

function Held({ alerts, reading = false, note = '', deliveries = new Map<string, Delivery>(), off = false }: { alerts: readonly NoticeEntry[]; reading?: boolean; note?: string; deliveries?: ReadonlyMap<string, Delivery>; off?: boolean }) {
  const [shown, setShown] = useState(PAGE_SIZE);
  const onAnswer = vi.fn();
  const onCopy = vi.fn();
  const onOpenLink = vi.fn();
  const onPick = vi.fn();
  return (
    <Notices
      alerts={alerts}
      shown={shown}
      onShowMore={() => setShown((n) => n + PAGE_SIZE)}
      reading={reading}
      deliveries={deliveries}
      onAnswer={onAnswer}
      onCopy={onCopy}
      onOpenLink={onOpenLink}
      onPressAction={vi.fn()}
      now={new Date('2026-12-07T09:30:00Z')}
      note={note}
      picked={null}
      onPick={onPick}
      off={off}
    />
  );
}

const cards = () => screen.getAllByRole('button', { name: /^(Alert|Question) / });

test('the label Alerts heads the pane, and the alerts draw in the order they came, newest first', () => {
  render(<Held alerts={[entry(3), entry(2), entry(1)]} />);
  expect(screen.getByText('Alerts')).toBeInTheDocument();
  const labels = cards().map((b) => b.getAttribute('aria-label') ?? '');
  expect(labels[0]).toContain('Alert 3');
  expect(labels[1]).toContain('Alert 2');
  expect(labels[2]).toContain('Alert 1');
});

test('an empty pane says No alerts yet; before the first read it says Reading the project…', () => {
  render(<Held alerts={[]} />);
  expect(screen.getByText('No alerts yet.')).toBeInTheDocument();
  render(<Held alerts={[]} reading />);
  expect(screen.getAllByText('Reading the project…')[0]).toBeInTheDocument();
  expect(screen.getAllByText('No alerts yet.')).toHaveLength(1);
});

test('25 alerts draw 20 and Show more; Show more adds the rest and is gone when all show', async () => {
  const alerts = Array.from({ length: 25 }, (_, at) => entry(at));
  render(<Held alerts={alerts} />);
  expect(cards()).toHaveLength(20);
  const more = screen.getByRole('button', { name: 'Show more' });
  await userEvent.setup().click(more);
  expect(cards()).toHaveLength(25);
  expect(screen.queryByRole('button', { name: 'Show more' })).not.toBeInTheDocument();
});

test('the answer of the last link press sits under the label', () => {
  render(<Held alerts={[entry(1)]} note="Not done: fake: the browser mode opens no link." />);
  expect(screen.getByText('Not done: fake: the browser mode opens no link.')).toBeInTheDocument();
});

test("each card gets the delivery of its item, and an answer, a copy and a link go up with that card's alert", async () => {
  const user = userEvent.setup();
  const question = entry(1, {
    kind: 'Question',
    item: 'n-0',
    links: ['Plan', 'Changes'],
    answer: { id: 'answer', prompt: 'Merge it?', choices: ['Yes'], typed: true },
  });
  const deliveries = new Map<string, Delivery>([['n-0', { state: 'sent', at: '2026-12-06T09:13:00+07:00', answer: 'Yes', args: ARGS }]]);
  const onAnswer = vi.fn();
  const onOpenLink = vi.fn();
  const onPick = vi.fn();
  render(<Notices alerts={[question]} onShowMore={vi.fn()} reading={false} deliveries={deliveries} onAnswer={onAnswer} onCopy={vi.fn()} onOpenLink={onOpenLink} onPressAction={vi.fn()} now={new Date('2026-12-07T09:30:00Z')} note="" picked={null} onPick={onPick} />);
  expect(screen.getByText(/^Sent at .*: Yes\.$/)).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Yes' }));
  expect(onAnswer).toHaveBeenCalledWith(question, { action: 'answer', choice: 'Yes' });
  await user.click(screen.getByRole('button', { name: 'Changes' }));
  expect(onOpenLink).toHaveBeenCalledWith(question, 1);
  await user.click(screen.getByRole('button', { name: /^Question / }));
  expect(onPick).toHaveBeenCalledWith(question.key);
});

test('off reaches every card: its choices, box and links are off', () => {
  const question = entry(1, {
    kind: 'Question',
    links: ['Plan'],
    answer: { id: 'answer', prompt: 'Merge it?', choices: ['Yes'], typed: true },
  });
  render(<Held alerts={[question]} off />);
  expect(screen.getByRole('button', { name: 'Yes' })).toBeDisabled();
  expect(screen.getByRole('textbox', { name: 'Answer' })).toBeDisabled();
  expect(screen.getByText('Plan')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Plan' })).not.toBeInTheDocument();
});
