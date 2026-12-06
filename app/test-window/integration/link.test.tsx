// Link (ui/Link.tsx), through the parts index: a press, Return and Space each call onOpen once, and the
// Link opens nothing itself: no href that leaves the window, no window.open.
import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, expect, test, vi } from 'vitest';
import { Link } from '../../src/window/ui/index.ts';

afterEach(() => vi.restoreAllMocks());

test('a click, Return and Space each call onOpen once', async () => {
  const user = userEvent.setup();
  const onOpen = vi.fn();
  render(<Link label="the plan" onOpen={onOpen} />);
  await user.click(screen.getByRole('button', { name: 'the plan' }));
  expect(onOpen).toHaveBeenCalledTimes(1);
  await user.keyboard('{Enter}');
  expect(onOpen).toHaveBeenCalledTimes(2);
  await user.keyboard(' ');
  expect(onOpen).toHaveBeenCalledTimes(3);
});

test('it is reached with Tab', async () => {
  const user = userEvent.setup();
  render(<Link label="the plan" onOpen={() => undefined} />);
  await user.tab();
  expect(screen.getByRole('button', { name: 'the plan' })).toHaveFocus();
});

test('it opens nothing by itself: no anchor, no href, and a press never calls window.open', async () => {
  const user = userEvent.setup();
  const open = vi.spyOn(window, 'open').mockImplementation(() => null);
  const { container } = render(<Link label="https://example.com/a/very/long/path" onOpen={() => undefined} />);
  expect(container.querySelector('a, [href]')).toBeNull();
  await user.click(screen.getByRole('button'));
  await user.keyboard('{Enter}');
  expect(open).not.toHaveBeenCalled();
});

test('the label is underlined, a long one wraps whole and is never cut', () => {
  const long = 'docs/work/' + 'a-long-name/'.repeat(12) + 'plan.html';
  render(<Link label={long} onOpen={() => undefined} />);
  const link = screen.getByRole('button');
  expect(link).toHaveTextContent(long);
  expect(link.className).toContain('underline');
  // Regular weight like the sentence around it, the body line height when it wraps, a square wash on hover.
  expect(link.className).toContain('font-regular');
  expect(link.className).not.toMatch(/\bfont-(ui|medium)\b/);
  expect(link.className).toContain('leading-body');
  expect(link.className).toContain('rounded-mark');
  expect(link.className).not.toMatch(/\b(truncate|text-ellipsis|overflow-hidden|whitespace-nowrap)\b/);
});
