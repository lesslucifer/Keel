// ActionRow (ui/ActionRow.tsx), through the parts index: one Button per action in the router's order, its care
// after it, the … words, the lead button alone solid, a running button busy with its spinner and its counting time
// while the other buttons are off, an ended run's words after the resting button (a failure a ProblemLine), off
// turning all off with the words kept, no action drawing nothing, a press reporting the id, and long labels wrapping.
import { render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import type { Run } from '../../src/shared/contract.ts';
import type { ActionEntry } from '../../src/window/acts.ts';
import { ActionRow } from '../../src/window/ui/index.ts';

const NOW = new Date('2026-12-07T09:30:00Z');
const entry = (id: string, over: Partial<ActionEntry> = {}): ActionEntry => ({ id, words: id, care: 'none', opens: false, run: null, running: false, off: false, ...over });

const run = (state: Run['state'], over: Partial<Run> = {}): Run => ({
  project: 'p0a1b2c3d',
  item: 'e-x',
  action: 'sign',
  branch: 'wu/E-X/w1',
  kind: 'sign',
  line: 'keel mr confirm wu a --as you',
  folder: '/Users/you/code/keel',
  startedAt: '2026-12-07T09:29:30Z',
  endedAt: state === 'running' ? null : '2026-12-07T09:32:05Z',
  state,
  code: state === 'done' ? 0 : state === 'failed' ? 2 : null,
  output: '',
  cut: false,
  note: '',
  needsInput: false,
  ...over,
});

const draw = (actions: readonly ActionEntry[], over: { lead?: boolean; now?: Date; off?: boolean; onPress?: (id: string) => void } = {}) =>
  render(<ActionRow actions={actions} now={over.now ?? NOW} lead={over.lead} onPress={over.onPress ?? (() => undefined)} off={over.off} />);

test('one button per action, in the router\'s order, each calling onPress with its id', async () => {
  const user = userEvent.setup();
  const onPress = vi.fn();
  draw([entry('sign', { words: 'Sign off…' }), entry('merge', { words: 'Merge…' }), entry('open', { words: 'Open' })], { onPress });
  const buttons = screen.getAllByRole('button');
  expect(buttons.map((b) => b.textContent)).toEqual(['Sign off…', 'Merge…', 'Open']);
  await user.click(buttons[1] as HTMLElement);
  expect(onPress).toHaveBeenCalledWith('merge');
});

test('each care is a word after its button; no care draws no word', () => {
  draw([entry('sign', { care: 'none' }), entry('test', { care: 'types the line' }), entry('clean', { care: 'asks first' })]);
  expect(screen.getByText('types the line')).toBeInTheDocument();
  expect(screen.getByText('asks first')).toBeInTheDocument();
  expect(screen.queryByText('none')).not.toBeInTheDocument();
});

test('only the first button is solid when the holder says it leads', () => {
  draw([entry('sign'), entry('merge')], { lead: true });
  const [first, second] = screen.getAllByRole('button');
  expect(first?.className).toContain('bg-primary');
  expect(second?.className).not.toContain('bg-primary');
  draw([entry('sign')]);
  expect(screen.getAllByRole('button').at(-1)?.className).not.toContain('bg-primary');
});

test('a running action: a busy button with its spinner and its time, the others off, the time moving with now', () => {
  const running = entry('sign', { words: 'Sign off…', running: true, run: run('running') });
  const { rerender } = draw([running, entry('merge', { words: 'Merge…', off: true })]);
  const button = screen.getByRole('button', { name: 'Sign off… - 30 s' });
  expect(button).toHaveAttribute('aria-busy', 'true');
  expect(button.querySelector('svg')).not.toBeNull();
  expect(button.querySelector('svg')?.getAttribute('class')).toContain('animate-spin');
  expect(button.querySelector('svg')?.getAttribute('class')).toContain('motion-reduce:animate-none');
  expect(screen.getByRole('button', { name: 'Merge…' })).toBeDisabled();
  rerender(<ActionRow actions={[running, entry('merge', { words: 'Merge…', off: true })]} now={new Date('2026-12-07T09:30:05Z')} onPress={() => undefined} />);
  expect(screen.getByRole('button', { name: 'Sign off… - 35 s' })).toBeInTheDocument();
});

test('an ended run rests its button and follows it in words; a failed run is a ProblemLine', () => {
  draw([entry('sign', { words: 'Sign off…', run: run('done') }), entry('test', { words: 'Run…', run: run('failed', { action: 'test' }) })]);
  expect(screen.getByRole('button', { name: 'Sign off…' })).toBeEnabled();
  expect(screen.getByText(/^Ended after .+: exit 0\.$/)).toBeInTheDocument();
  const failed = screen.getByText(/^Ended after .+: exit 2\./);
  expect(failed.closest('p')?.className).toContain('text-problem');
});

test('off turns every button off and keeps the words', () => {
  draw([entry('sign', { words: 'Sign off…', care: 'asks first' }), entry('merge', { words: 'Merge…' })], { off: true });
  for (const button of screen.getAllByRole('button')) expect(button).toBeDisabled();
  expect(screen.getByText('asks first')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Sign off…' })).toBeInTheDocument();
});

test('no action draws nothing', () => {
  const { container } = draw([]);
  expect(container.innerHTML).toBe('');
});

test('a long label wraps inside its button, and nothing is cut', () => {
  const long = 'A label as long as a label may be, long enough to wrap inside its own button';
  draw([entry('long', { words: long, care: 'asks first' })]);
  const button = within(screen.getByRole('button', { name: long })).queryByText(long) ?? screen.getByRole('button', { name: long });
  expect(button).toHaveTextContent(long);
  for (const element of document.querySelectorAll('*')) expect(String(element.getAttribute('class') ?? '')).not.toMatch(/truncate|text-ellipsis|whitespace-nowrap|line-clamp/);
});
