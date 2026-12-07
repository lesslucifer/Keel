// Tile (ui/Tile.tsx), through the parts index: the order of its parts, the kind word heavy and the code only in the
// accessible name, Waits on you as a warn pill with words, every description line, Depends on by name and outside
// this graph, workers (No worker), links (No links) and actions with their care (No actions), a link calling
// onOpenLink with its index and not onPick, the links off, an unreadable row as Item with its problem, nothing cut.
import { render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import type { ActionEntry } from '../../src/window/acts.ts';
import { Tile } from '../../src/window/ui/index.ts';

const act = (id: string, words: string, care: ActionEntry['care'] = 'none', over: Partial<ActionEntry> = {}): ActionEntry => ({ id, words, care, opens: false, run: null, running: false, off: false, ...over });

type Props = Parameters<typeof Tile>[0];

const BASE: Props = {
  kind: 'Work unit',
  code: 'e-x-w3',
  status: 'building',
  name: 'W3: the board',
  badges: [],
  waits: false,
  description: [],
  dependsOn: [],
  workers: [],
  links: [],
  actions: [],
  problem: null,
  picked: false,
  onPick: () => undefined,
  onOpenLink: () => undefined,
  onPressAction: () => undefined,
  now: new Date('2026-12-07T09:30:00Z'),
};

const draw = (change: Partial<Props> = {}) => render(<Tile {...BASE} {...change} />);
const press = () => screen.getByRole('button', { name: /^(Epic|Work unit|Step|Item) / });

test('its press is named by the kind, the code and the name; the code is not drawn', () => {
  draw();
  expect(press()).toHaveAccessibleName('Work unit e-x-w3: W3: the board');
  expect(screen.queryByText('e-x-w3')).not.toBeInTheDocument();
  expect(press()).not.toHaveTextContent('e-x-w3');
});

test('the kind word opens the identity line, heavy and in the ink colour, then the status', () => {
  draw({ kind: 'Epic', status: 'to-sign' });
  const kind = screen.getByText('Epic');
  expect(kind.className).toContain('font-medium');
  expect(kind.className).toContain('text-ink');
  expect(kind.className).toContain('text-ui');
  const line = kind.parentElement as HTMLElement;
  expect(line.firstElementChild).toBe(kind);
  const status = within(line).getByText('To sign');
  expect((status.firstElementChild as HTMLElement).className).toContain('bg-warn');
  expect(status.className).not.toMatch(/\bbg-|\bpx-/);
});

test('every badge is a compact mark: a dot in its tone and its own words, no fill', () => {
  draw({ badges: [{ text: 'app', tone: 'info' }, { text: 'rule files', tone: 'bad' }] });
  expect((screen.getByText('app').firstElementChild as HTMLElement).className).toContain('bg-set');
  expect((screen.getByText('rule files').firstElementChild as HTMLElement).className).toContain('bg-missing');
});

test('Waits on you is a warn mark in words, in the identity line, only when the item waits', () => {
  const { rerender } = draw({ waits: true });
  const pill = screen.getByText('Waits on you');
  expect((pill.firstElementChild as HTMLElement).className).toContain('bg-warn');
  expect(pill.className).not.toMatch(/\bbg-/);
  expect(pill.parentElement).toBe(screen.getByText('Work unit').parentElement);
  rerender(<Tile {...BASE} />);
  expect(screen.queryByText('Waits on you')).not.toBeInTheDocument();
});

test('the name, then every description line as its own paragraph, none cut', () => {
  draw({ description: ['First line.', 'Second line.', 'Third line.'] });
  for (const line of ['First line.', 'Second line.', 'Third line.']) expect(screen.getByText(line).tagName).toBe('P');
  const text = press().textContent ?? '';
  expect(text.indexOf('W3: the board')).toBeLessThan(text.indexOf('First line.'));
  expect(text.indexOf('First line.')).toBeLessThan(text.indexOf('Third line.'));
});

test('Depends on names each dependency, joined by a dot; one outside the graph says so; none draws no such line', () => {
  const { rerender } = draw({
    dependsOn: [
      { name: 'W2: the basic parts', outside: false },
      { name: 'W1 of the other epic', outside: true },
    ],
  });
  const section = screen.getByText('Depends on').closest('section') as HTMLElement;
  expect(section).toHaveTextContent('W2: the basic parts · W1 of the other epic (outside this graph)');
  expect(section).not.toHaveTextContent('W2: the basic parts (outside this graph)');
  rerender(<Tile {...BASE} />);
  expect(screen.queryByText('Depends on')).not.toBeInTheDocument();
});

test('workers: one line each with the name and the state word; none says No worker', () => {
  const { rerender } = draw({ workers: [{ name: 'w-three', word: 'Busy' }, { name: 'w-two', word: 'Stuck? quiet 18m' }] });
  expect(screen.getByText('w-three · Busy')).toBeInTheDocument();
  expect(screen.getByText('w-two · Stuck? quiet 18m')).toBeInTheDocument();
  expect(screen.queryByText('No worker')).not.toBeInTheDocument();
  rerender(<Tile {...BASE} />);
  expect(screen.getByText('No worker')).toBeInTheDocument();
});

test('Checks is one quiet dash: the app reads no checks yet', () => {
  draw();
  expect(screen.getByText('Checks –')).toBeInTheDocument();
});

test('the parts come in their order: identity, name, description, Depends on, worker, Checks, then the links and the actions', () => {
  draw({
    description: ['A line.'],
    dependsOn: [{ name: 'W2', outside: false }],
    workers: [{ name: 'w-three', word: 'Busy' }],
    links: ['Plan'],
    actions: [act('sign', 'Sign off…', 'none')],
  });
  const text = (press().parentElement as HTMLElement).textContent ?? '';
  const order = ['Work unit', 'W3: the board', 'A line.', 'Depends on', 'w-three · Busy', 'Checks –', 'Plan', 'Sign off…'].map((part) => text.indexOf(part));
  expect(order.every((at) => at >= 0)).toBe(true);
  expect([...order].sort((a, b) => a - b)).toEqual(order);
});

test('each link is a Link in the foot, outside the press; pressing it calls onOpenLink with its index and not onPick', async () => {
  const user = userEvent.setup();
  const onOpenLink = vi.fn();
  const onPick = vi.fn();
  draw({ links: ['Plan', 'Changes'], onOpenLink, onPick });
  const second = screen.getByRole('button', { name: 'Changes' });
  expect(press()).not.toContainElement(second);
  await user.click(second);
  expect(onOpenLink).toHaveBeenCalledWith(1);
  await user.click(screen.getByRole('button', { name: 'Plan' }));
  expect(onOpenLink).toHaveBeenLastCalledWith(0);
  expect(onOpenLink).toHaveBeenCalledTimes(2);
  expect(onPick).not.toHaveBeenCalled();
});

test('no link says No links', () => {
  draw();
  expect(screen.getByText('No links')).toBeInTheDocument();
});

test('each action is a button with its care after it; none says No actions', async () => {
  const user = userEvent.setup();
  const onPressAction = vi.fn();
  const { rerender } = draw({
    actions: [act('sign', 'Sign off…', 'none'), act('test', 'Run the tests', 'types the line'), act('clean', 'Remove the scratch…', 'asks first', { opens: true })],
    onPressAction,
  });
  expect(screen.getByRole('button', { name: 'Sign off…' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Run the tests' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Remove the scratch…' })).toBeInTheDocument();
  expect(screen.getByText('types the line')).toBeInTheDocument();
  expect(screen.getByText('asks first')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Run the tests' }));
  expect(onPressAction).toHaveBeenCalledWith('test');
  expect(screen.queryByText('No actions')).not.toBeInTheDocument();
  rerender(<Tile {...BASE} />);
  expect(screen.getByText('No actions')).toBeInTheDocument();
});

test('a press on the surface calls onPick once; picked sets aria-current', async () => {
  const user = userEvent.setup();
  const onPick = vi.fn();
  const { rerender } = draw({ onPick });
  await user.click(screen.getByText('W3: the board'));
  expect(onPick).toHaveBeenCalledTimes(1);
  expect(press()).not.toHaveAttribute('aria-current');
  rerender(<Tile {...BASE} picked onPick={onPick} />);
  expect(press()).toHaveAttribute('aria-current', 'true');
});

test('off turns the links into words and nothing else: the press still picks, the foot has no link button', async () => {
  const user = userEvent.setup();
  const onOpenLink = vi.fn();
  const onPick = vi.fn();
  draw({ links: ['Plan'], actions: [act('sign', 'Sign off…', 'none')], off: true, onOpenLink, onPick });
  expect(screen.getByRole('button', { name: 'Sign off…' })).toBeDisabled();
  expect(screen.queryByRole('button', { name: 'Plan' })).not.toBeInTheDocument();
  await user.click(screen.getByText('Plan'));
  expect(onOpenLink).not.toHaveBeenCalled();
  await user.click(press());
  expect(onPick).toHaveBeenCalledTimes(1);
});

test('a row that could not be read is an Item: its problem in words and its id in the name\'s place, no status', () => {
  draw({ kind: 'Item', code: 'e-bad-w1', status: null, name: 'e-bad-w1', problem: 'An item could not be read: e-bad-w1: no name' });
  expect(screen.getByText('Item')).toBeInTheDocument();
  expect(screen.getByText(/An item could not be read: e-bad-w1/).closest('p')?.className).toContain('text-problem');
  expect(press()).toHaveAccessibleName('Item e-bad-w1');
  expect(screen.getByText('e-bad-w1').tagName).toBe('P');
});

test('a long name, description line, link, dependency and worker wrap: no class cuts the tile and nothing ends in dots', () => {
  const long = 'A long text that has to wrap over several lines inside the tile because a tile is never cut and never ends in dots';
  const { container } = draw({
    name: long,
    description: [long],
    dependsOn: [{ name: long, outside: true }],
    workers: [{ name: long, word: 'Busy' }],
    links: [long],
    actions: [act('long', long, 'asks first')],
  });
  for (const el of container.querySelectorAll('*')) expect(String(el.getAttribute('class') ?? ''), el.tagName).not.toMatch(/truncate|overflow-hidden|text-ellipsis|whitespace-nowrap|line-clamp/);
  expect(container.textContent ?? '').not.toMatch(/…|\.\.\./);
  expect(container.textContent ?? '').toContain(long);
});
