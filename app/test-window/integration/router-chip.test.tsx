// RouterChip (ui/RouterChip.tsx), through the parts index: each state is a word on a Pill, a line beside it and
// exactly the buttons it allows; Not heard lies over a router that runs but is silent; off turns every button
// off and keeps the words; busy is not off; onAct hears each button by its name.
import { render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import type { RouterInfo } from '../../src/shared/contract.ts';
import { RouterChip } from '../../src/window/ui/index.ts';

type Props = Parameters<typeof RouterChip>[0];
const SINCE = '2026-12-06T09:12:00+07:00';
const RUNNING: RouterInfo = { state: 'running', since: SINCE, session: null, outside: [] };

const draw = (info: RouterInfo | null, extra: Partial<Props> = {}) => render(<RouterChip info={info} heard={null} starting={false} onAct={() => undefined} {...extra} />);
const buttons = () => screen.queryAllByRole('button').map((b) => b.textContent);

const CASES: Array<{ name: string; info: RouterInfo | null; extra?: Partial<Props>; word: string; tone: string; line: RegExp; buttons: string[] }> = [
  { name: 'not read', info: null, word: 'Not read', tone: 'bg-set', line: /Reading the router…/, buttons: [] },
  { name: 'starting', info: { state: 'not-running', outside: [] }, extra: { starting: true }, word: 'Starting', tone: 'bg-set', line: /Starting the router…/, buttons: [] },
  { name: 'running', info: RUNNING, extra: { heard: { heard: true, lastAt: SINCE } }, word: 'Running', tone: 'bg-found', line: /Running since \d{2}:\d{2}\./, buttons: ['Stop router…'] },
  { name: 'running with a problem', info: { ...RUNNING, problem: 'This folder is not trusted yet' }, word: 'Running, with a problem', tone: 'bg-missing', line: /claude said: This folder is not trusted yet.*trust the folder/, buttons: ['Stop router…'] },
  { name: 'not heard', info: RUNNING, extra: { heard: { heard: false, lastAt: '2026-12-06T09:58:00+07:00' } }, word: 'Not heard', tone: 'bg-warn', line: /Not heard since .*: live states may be old\./, buttons: ['Stop router…'] },
  { name: 'not running', info: { state: 'not-running', outside: [] }, word: 'Not running', tone: 'bg-set', line: /^Not running\.$/, buttons: ['Start router'] },
  { name: 'stopped', info: { state: 'stopped', at: SINCE, code: 0, signal: null, outside: [] }, word: 'Stopped', tone: 'bg-set', line: /Stopped at \d{2}:\d{2}, exit 0\./, buttons: ['Start router'] },
  { name: 'could not start', info: { state: 'stopped', at: SINCE, code: 1, signal: null, outside: [], problem: 'not trusted' }, word: 'Could not start', tone: 'bg-missing', line: /claude said: not trusted/, buttons: ['Start router'] },
  { name: 'lost', info: { state: 'lost', since: SINCE, why: 'no answer', outside: [] }, word: 'Lost', tone: 'bg-missing', line: /the router is running but the app cannot reach it/, buttons: ['Reconnect', 'Stop router…'] },
  { name: 'outside', info: { state: 'not-running', outside: [{ pid: 4242, started: 'Sun Dec 6 09:15:00 2026' }] }, word: 'Outside the app', tone: 'bg-missing', line: /pid 4242/, buttons: ['Stop the outside router…'] },
];

for (const c of CASES) {
  test(`${c.name}: the word ${c.word} on a ${c.tone} Pill, its line, and the buttons ${JSON.stringify(c.buttons)}`, () => {
    draw(c.info, c.extra);
    const pill = screen.getByText(c.word, { selector: 'span' });
    expect(pill.className).toContain(c.tone);
    expect(screen.getByText(c.line)).toBeInTheDocument();
    expect(buttons()).toEqual(c.buttons);
  });
}

test('Not heard keeps Stop router…, and a heard log or no run reads Running', () => {
  const { rerender } = draw(RUNNING, { heard: { heard: false, lastAt: SINCE } });
  expect(buttons()).toEqual(['Stop router…']);
  rerender(<RouterChip info={RUNNING} heard={{ heard: true, lastAt: SINCE }} starting={false} onAct={() => undefined} />);
  expect(screen.getByText('Running', { selector: 'span' })).toBeInTheDocument();
  rerender(<RouterChip info={RUNNING} heard={null} starting={false} onAct={() => undefined} />);
  expect(screen.getByText('Running', { selector: 'span' })).toBeInTheDocument();
});

test('off turns every button off, keeps the words and the buttons, and skips them in the Tab order', async () => {
  const user = userEvent.setup();
  draw({ state: 'lost', since: SINCE, why: 'no answer', outside: [] }, { off: true });
  expect(screen.getByText('Lost', { selector: 'span' })).toBeInTheDocument();
  expect(buttons()).toEqual(['Reconnect', 'Stop router…']);
  for (const b of screen.getAllByRole('button')) expect(b).toBeDisabled();
  await user.tab();
  expect(document.body).toHaveFocus();
});

test('busy is not off: the buttons stay in the Tab order, are aria-busy and ignore a press', async () => {
  const user = userEvent.setup();
  const onAct = vi.fn();
  draw({ state: 'not-running', outside: [] }, { busy: true, onAct });
  const start = screen.getByRole('button', { name: 'Start router' });
  expect(start).not.toBeDisabled();
  expect(start).toHaveAttribute('aria-busy', 'true');
  await user.click(start);
  expect(onAct).not.toHaveBeenCalled();
});

test('onAct hears each button by its name: start, stop, reconnect and stop-outside', async () => {
  const user = userEvent.setup();
  const onAct = vi.fn();
  const { rerender } = draw({ state: 'not-running', outside: [] }, { onAct });
  await user.click(screen.getByRole('button', { name: 'Start router' }));
  rerender(<RouterChip info={{ state: 'lost', since: SINCE, why: 'x', outside: [] }} heard={null} starting={false} onAct={onAct} />);
  await user.click(screen.getByRole('button', { name: 'Reconnect' }));
  await user.click(screen.getByRole('button', { name: 'Stop router…' }));
  rerender(<RouterChip info={{ state: 'not-running', outside: [{ pid: 1, started: 'x' }] }} heard={null} starting={false} onAct={onAct} />);
  await user.click(screen.getByRole('button', { name: 'Stop the outside router…' }));
  expect(onAct.mock.calls.map((call) => call[0])).toEqual(['start', 'reconnect', 'stop', 'stop-outside']);
});

test('Start is the one solid button of the chip; the others are plain', () => {
  const { rerender } = draw({ state: 'not-running', outside: [] });
  expect(screen.getByRole('button', { name: 'Start router' }).className).toContain('bg-primary');
  rerender(<RouterChip info={{ state: 'lost', since: SINCE, why: 'x', outside: [] }} heard={null} starting={false} onAct={() => undefined} />);
  for (const b of screen.getAllByRole('button')) expect(b.className).not.toContain('bg-primary');
});

test('a long line wraps under the word: nothing is cut', () => {
  draw({ state: 'stopped', at: SINCE, code: 1, signal: null, outside: [], problem: 'a very long complaint '.repeat(8) });
  const line = screen.getByText(/a very long complaint/);
  expect(line.className).toContain('break-words');
  expect(line.className).not.toMatch(/truncate|ellipsis|nowrap/);
  expect(within(line.parentElement as HTMLElement).getByText('Could not start', { selector: 'span' })).toBeInTheDocument();
});
