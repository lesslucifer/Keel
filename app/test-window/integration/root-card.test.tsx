// RootCard (ui/RootCard.tsx), through the parts index: four sections in the mockup's order (identity, name,
// parts, waits and workers); the kind word first; N wait a warn Pill with words, else Nothing waits; the worker
// words; the item's badges as Pills; a problem as a ProblemLine under the identity; No parts yet; a long text
// wraps; a press or Return picks it.
import { render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import { RootCard } from '../../src/window/ui/index.ts';

type Props = Parameters<typeof RootCard>[0];

const BASE: Props = {
  kind: 'Epic',
  code: 'E-X',
  status: 'building',
  name: 'The first epic',
  badges: [],
  parts: [
    { code: 'W1', word: '✓' },
    { code: 'W2', word: 'building' },
    { code: 'W3', word: 'planning' },
  ],
  waits: 0,
  workers: 0,
  problem: null,
  picked: false,
  onPick: () => undefined,
};

const draw = (change: Partial<Props> = {}) => render(<RootCard {...BASE} {...change} />);
const card = () => screen.getByRole('button');

test('it holds four sections in order: identity, name, parts, then waits and workers', () => {
  draw({ waits: 2, workers: 1 });
  const sections = [...card().querySelectorAll('section')];
  expect(sections).toHaveLength(4);
  expect(sections[0]).toHaveTextContent(/Epic.*Building/);
  expect(sections[1]).toHaveTextContent('The first epic');
  expect(sections[2]).toHaveTextContent('W1 ✓ · W2 building · W3 planning');
  expect(sections[3]).toHaveTextContent('2 wait');
  expect(sections[3]).toHaveTextContent('1 worker');
});

test('the kind word comes first in the identity: Epic, Work unit and Step', () => {
  for (const kind of ['Epic', 'Work unit', 'Step']) {
    const { unmount } = draw({ kind });
    const identity = card().querySelector('section') as HTMLElement;
    expect(identity.textContent?.startsWith(kind), kind).toBe(true);
    unmount();
  }
});

test('N wait is a warn Pill with the words; nothing waiting is the words Nothing waits and no pill', () => {
  const { rerender } = draw({ waits: 3 });
  const pill = within(card()).getByText('3 wait');
  expect(pill.className).toContain('bg-warn');
  expect(card()).not.toHaveTextContent('Nothing waits');
  rerender(<RootCard {...BASE} waits={0} />);
  expect(card()).toHaveTextContent('Nothing waits');
  expect(card().querySelector('.bg-warn')).toBeNull();
  rerender(<RootCard {...BASE} waits={1} />);
  expect(within(card()).getByText('1 wait')).toBeInTheDocument();
});

test('the workers are words: No workers, 1 worker, N workers', () => {
  const { rerender } = draw({ workers: 0 });
  expect(card()).toHaveTextContent('No workers');
  rerender(<RootCard {...BASE} workers={1} />);
  expect(card()).toHaveTextContent('1 worker');
  expect(card()).not.toHaveTextContent('1 workers');
  rerender(<RootCard {...BASE} workers={4} />);
  expect(card()).toHaveTextContent('4 workers');
});

test('no parts reads No parts yet', () => {
  draw({ parts: [] });
  expect(card()).toHaveTextContent('No parts yet');
});

test('the item\'s badges are Pills after its status, each in its own tone', () => {
  draw({
    badges: [
      { text: 'app', tone: 'neutral' },
      { text: 'rule files', tone: 'bad' },
      { text: '4 parts', tone: 'info' },
      { text: 'ready', tone: 'good' },
      { text: 'late', tone: 'warn' },
    ],
  });
  const identity = card().querySelector('section') as HTMLElement;
  const text = identity.textContent ?? '';
  expect(text.indexOf('Building')).toBeLessThan(text.indexOf('app'));
  expect(within(identity).getByText('app').className).toContain('border-ink-secondary');
  expect(within(identity).getByText('rule files').className).toContain('bg-missing');
  expect(within(identity).getByText('4 parts').className).toContain('bg-set');
  expect(within(identity).getByText('ready').className).toContain('bg-found');
  expect(within(identity).getByText('late').className).toContain('bg-warn');
});

test('a problem is a ProblemLine under the identity, in words; with none no line is drawn', () => {
  const { rerender } = draw({ problem: 'its parent E-GONE is not in the store' });
  const identity = card().querySelector('section') as HTMLElement;
  expect(within(identity).getByText('its parent E-GONE is not in the store').className).toContain('underline');
  expect(identity.querySelector('.text-problem')).not.toBeNull();
  rerender(<RootCard {...BASE} problem={null} />);
  expect(card().querySelector('.text-problem')).toBeNull();
});

test('a row that could not be read has no status pill, and its code stands in the name\'s place so the card still says which item it is', () => {
  draw({ kind: 'Item', code: 'broken', status: null, name: '', parts: [], problem: 'a badge text is too long' });
  expect(card()).toHaveTextContent('Item');
  expect(card()).toHaveTextContent('broken');
  expect(card()).toHaveTextContent('a badge text is too long');
  expect(screen.getByRole('button', { name: 'Item broken' })).toBeInTheDocument();
});

test('a press and Return pick it once each; picked sets aria-current and not picked does not', async () => {
  const user = userEvent.setup();
  const onPick = vi.fn();
  const { rerender } = draw({ onPick });
  expect(card()).not.toHaveAttribute('aria-current');
  await user.click(screen.getByText('The first epic'));
  expect(onPick).toHaveBeenCalledTimes(1);
  await user.keyboard('{Enter}');
  expect(onPick).toHaveBeenCalledTimes(2);
  rerender(<RootCard {...BASE} onPick={onPick} picked />);
  expect(card()).toHaveAttribute('aria-current', 'true');
});

test('its accessible name is its kind, code and name', () => {
  draw();
  expect(screen.getByRole('button', { name: 'Epic E-X: The first epic' })).toBeInTheDocument();
});

test('a long name and a long parts line are drawn whole and wrap: no cut', () => {
  const name = 'A very long name that has to wrap over several lines in the left pane because a card shows everything it holds';
  const parts = ['W1', 'W2', 'W3', 'W4', 'W5', 'W6', 'W7', 'W8', 'W9'].map((code) => ({ code, word: 'in review' }));
  draw({ name, parts });
  expect(card()).toHaveTextContent(name);
  expect(card()).toHaveTextContent('W9 in review');
  expect(card().innerHTML).not.toMatch(/truncate|text-ellipsis|whitespace-nowrap|overflow-hidden/);
  expect(screen.getByText(name).className).toContain('break-words');
});

test('it is compact: the parts and counts in the legal type, the name in the small one, and the card in tight padding', () => {
  draw({ waits: 1, workers: 1 });
  expect(card().className).toMatch(/\bp-sm\b/);
  expect(card().className).toMatch(/\bgap-xs\b/);
  expect(card().className).not.toMatch(/\bp-md\b/);
  expect(screen.getByText('The first epic').className).toContain('text-ui-sm');
  expect(screen.getByText('W1 ✓ · W2 building · W3 planning').className).toContain('text-legal');
  expect(screen.getByText('1 worker').className).toContain('text-legal');
});

test('the kind is more visible than the rest of the card: the heavier weight, the ink colour and the larger small type', () => {
  draw();
  const kind = screen.getByText('Epic', { selector: 'span' });
  expect(kind.className).toContain('font-medium');
  expect(kind.className).toContain('text-ink');
  expect(kind.className).not.toContain('text-ink-secondary');
  expect(kind.className).toContain('text-ui');
  expect(screen.getByText('W1 ✓ · W2 building · W3 planning').className).toContain('text-legal');
});

test('the code is not drawn on the card, only in its accessible name', () => {
  draw({ code: 'e-keelfix' });
  const identity = card().querySelector('section') as HTMLElement;
  expect(identity).not.toHaveTextContent('e-keelfix');
  expect(card()).not.toHaveTextContent('e-keelfix');
  expect(screen.getByRole('button', { name: 'Epic e-keelfix: The first epic' })).toBeInTheDocument();
});
