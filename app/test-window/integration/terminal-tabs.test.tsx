// E-APPBUILD.W7: TerminalTabs (ui/TerminalTabs.tsx) as a part - one tab per open terminal in order with its
// kind word, name and a mark in words; a press shows; Close on shell and Attach only; Stop… only on the shown
// running run; Fold keeps the bar; Pin pressed; No terminal open; browser-mode words; a long name wraps; a build
// mismatch turns New terminal, Close and Stop… off while a tab still shows.
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import { TerminalTabs, type TerminalTabsProps } from '../../src/window/ui/TerminalTabs.tsx';
import type { Tab } from '../../src/window/terminals.ts';

const RUN: Tab = { tab: 501, kind: 'run', label: 'Sign off E-SANDTRIM.W2', mark: 'Running', opened: '2026-12-07T09:09:00+07:00' };
const SHELL: Tab = { tab: 601, kind: 'shell', label: 'Shell keel', mark: null, opened: '2026-12-07T09:10:00+07:00' };
const ENDED: Tab = { tab: 602, kind: 'attach', label: 'Attach Keel-SAND-trim', mark: 'Ended', opened: '2026-12-07T09:11:00+07:00' };

function show(over: Partial<TerminalTabsProps> = {}) {
  const props = {
    tabs: [RUN, SHELL, ENDED],
    shown: 501,
    onShow: vi.fn(),
    onClose: vi.fn(),
    onStop: vi.fn(),
    onNew: vi.fn(),
    folded: false,
    onFold: vi.fn(),
    pinned: false,
    onPin: vi.fn(),
    height: 225,
    onStage: vi.fn(),
    covered: false,
    drawn: true,
    problem: null,
    busy: false,
    off: false,
    ...over,
  };
  const view = render(<TerminalTabs {...props} />);
  return { ...props, ...view };
}

test('three kinds of tab in the order they opened, each its words and a mark in words; only shell and Attach have Close', () => {
  show();
  const tabs = screen.getAllByRole('button').filter((b) => [RUN.label, SHELL.label, ENDED.label].includes(b.textContent ?? ''));
  expect(tabs.map((b) => b.textContent)).toEqual([RUN.label, SHELL.label, ENDED.label]);
  expect(screen.getByText('Running')).toBeInTheDocument();
  expect(screen.getByText('Ended')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: `Close ${SHELL.label}` })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: `Close ${ENDED.label}` })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: `Close ${RUN.label}` })).not.toBeInTheDocument();
});

test('a press on a tab calls onShow with its number; the shown tab is held (aria-pressed)', () => {
  const props = show({ shown: 601 });
  fireEvent.click(screen.getByRole('button', { name: RUN.label }));
  expect(props.onShow).toHaveBeenCalledWith(501);
  expect(screen.getByRole('button', { name: SHELL.label })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('button', { name: RUN.label })).toHaveAttribute('aria-pressed', 'false');
});

test('Close calls onClose with the tab number', () => {
  const props = show();
  fireEvent.click(screen.getByRole('button', { name: `Close ${ENDED.label}` }));
  expect(props.onClose).toHaveBeenCalledWith(602);
});

test('Stop… shows only while the shown tab is a running run, and calls onStop', () => {
  const run = show({ shown: 501 });
  fireEvent.click(screen.getByRole('button', { name: 'Stop…' }));
  expect(run.onStop).toHaveBeenCalledTimes(1);
  run.unmount();
  show({ shown: 601 });
  expect(screen.queryByRole('button', { name: 'Stop…' })).not.toBeInTheDocument();
});

test('Fold calls onFold; folded, the bar keeps every tab and the room is gone; a folded pane says Show', () => {
  const props = show({ folded: false });
  fireEvent.click(screen.getByRole('button', { name: 'Fold' }));
  expect(props.onFold).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: RUN.label })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: SHELL.label })).toBeInTheDocument();
  props.unmount();
  show({ folded: true, drawn: false });
  expect(screen.queryByText(/Browser mode: the app draws this terminal here\./)).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Show' })).toHaveAttribute('aria-expanded', 'false');
});

test('Pin is a held control: aria-pressed says whether the pane stays open', () => {
  const props = show({ pinned: true });
  expect(screen.getByRole('button', { name: 'Pin' })).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(screen.getByRole('button', { name: 'Pin' }));
  expect(props.onPin).toHaveBeenCalledTimes(1);
});

test("no terminal: 'No terminal open.' with New terminal", () => {
  const props = show({ tabs: [], shown: null });
  expect(screen.getByText('No terminal open.')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'New terminal' }));
  expect(props.onNew).toHaveBeenCalledTimes(1);
});

test('New terminal is busy while it waits', () => {
  show({ busy: true });
  expect(screen.getByRole('button', { name: 'New terminal' })).toHaveAttribute('aria-busy', 'true');
});

test('browser mode: the room says the app draws this terminal here, with the shown tab\'s name', () => {
  show({ drawn: false, shown: 601 });
  expect(screen.getByText((content, el) => el?.tagName === 'P' && content === 'Browser mode: the app draws this terminal here. (Shell keel)')).toBeInTheDocument();
});

test('a long name wraps in its tab, never cut and never ending in dots', () => {
  const long = 'Attach Keel-SAND-trim-and-the-design-system-and-window-parts-rework-with-a-very-long-name';
  show({ tabs: [{ ...ENDED, label: long }], shown: 602 });
  const button = screen.getByRole('button', { name: long });
  expect(button.textContent).toBe(long);
  expect(button.className).toContain('break-words');
  expect(button.textContent ?? '').not.toMatch(/…|\.\.\.$/);
});

test('a build mismatch turns New terminal, Close and Stop… off while a tab still shows', () => {
  const props = show({ off: true, shown: 501 });
  expect(screen.getByRole('button', { name: 'New terminal' })).toBeDisabled();
  expect(screen.getByRole('button', { name: `Close ${SHELL.label}` })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Stop…' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: RUN.label }));
  expect(props.onShow).toHaveBeenCalledWith(501);
});

test('a refused act shows as a ProblemLine in the bar', () => {
  show({ problem: 'Not done: a run\'s tab closes with its run.' });
  expect(screen.getByText('Not done: a run\'s tab closes with its run.')).toBeInTheDocument();
});

test('the room reports its rectangle in whole px, and none while folded or covered', () => {
  const rect = { x: 10.4, y: 20.6, width: 800.5, height: 200.4, top: 20.6, left: 10.4, right: 810.9, bottom: 221, toJSON: () => ({}) } as DOMRect;
  const spy = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(rect);
  const one = show({ shown: 601 });
  expect(one.onStage).toHaveBeenLastCalledWith({ x: 10, y: 21, width: 801, height: 200 });
  one.unmount();
  const folded = show({ folded: true });
  expect(folded.onStage).toHaveBeenLastCalledWith(null);
  folded.unmount();
  const covered = show({ covered: true });
  expect(covered.onStage).toHaveBeenLastCalledWith(null);
  covered.unmount();
  const none = show({ tabs: [], shown: null });
  expect(none.onStage).toHaveBeenLastCalledWith(null);
  spy.mockRestore();
});
