// Button (ui/Button.tsx), through the parts index: a press calls onPress (pointer, Return, Space); off
// calls nothing, is skipped by Tab and still reads; pressed and expanded are told to a screen reader;
// solid and small change fill and size and never the box.
import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import { Button } from '../../src/window/ui/index.ts';

test('a click, Return and Space each call onPress once', async () => {
  const user = userEvent.setup();
  const onPress = vi.fn();
  render(<Button label="Sign off" onPress={onPress} />);
  await user.click(screen.getByRole('button', { name: 'Sign off' }));
  expect(onPress).toHaveBeenCalledTimes(1);
  await user.keyboard('{Enter}');
  expect(onPress).toHaveBeenCalledTimes(2);
  await user.keyboard(' ');
  expect(onPress).toHaveBeenCalledTimes(3);
});

test('it is reached with Tab', async () => {
  const user = userEvent.setup();
  render(<Button label="Sign off" onPress={() => undefined} />);
  await user.tab();
  expect(screen.getByRole('button', { name: 'Sign off' })).toHaveFocus();
});

test('off calls nothing, Tab skips it and its label is still read', async () => {
  const user = userEvent.setup();
  const onPress = vi.fn();
  render(
    <>
      <Button label="Not now" onPress={onPress} off />
      <Button label="Next" onPress={() => undefined} />
    </>,
  );
  const off = screen.getByRole('button', { name: 'Not now' });
  expect(off).toBeDisabled();
  expect(off).toHaveTextContent('Not now');
  await user.click(off);
  await user.tab();
  expect(onPress).not.toHaveBeenCalled();
  expect(off).not.toHaveFocus();
  expect(screen.getByRole('button', { name: 'Next' })).toHaveFocus();
});

test('pressed says aria-pressed and expanded says aria-expanded, and neither says it when not given', () => {
  const { rerender } = render(<Button label="Pin" onPress={() => undefined} />);
  const button = screen.getByRole('button', { name: 'Pin' });
  expect(button).not.toHaveAttribute('aria-pressed');
  expect(button).not.toHaveAttribute('aria-expanded');
  rerender(<Button label="Pin" onPress={() => undefined} pressed />);
  expect(button).toHaveAttribute('aria-pressed', 'true');
  rerender(<Button label="Pin" onPress={() => undefined} pressed={false} />);
  expect(button).toHaveAttribute('aria-pressed', 'false');
  rerender(<Button label="Pin" onPress={() => undefined} expanded />);
  expect(button).toHaveAttribute('aria-expanded', 'true');
  rerender(<Button label="Pin" onPress={() => undefined} expanded={false} />);
  expect(button).toHaveAttribute('aria-expanded', 'false');
});

test('solid and small change the fill and the size; every state has the same edge and the same pill shape', () => {
  const shape = (classes: string): string => ['rounded-pill', 'border'].filter((c) => classes.split(/\s+/).includes(c)).join(' ');
  const classesOf = (props: { solid?: boolean; small?: boolean; pressed?: boolean; off?: boolean }): string => {
    const { unmount } = render(<Button label="x" onPress={() => undefined} {...props} />);
    const classes = screen.getByRole('button').className;
    unmount();
    return classes;
  };
  const rest = classesOf({});
  const solid = classesOf({ solid: true });
  const small = classesOf({ small: true });
  expect(solid).toContain('bg-primary');
  expect(rest).not.toContain('bg-primary');
  expect(small).toContain('text-legal');
  expect(rest).toContain('text-ui');
  for (const classes of [rest, solid, small, classesOf({ pressed: true }), classesOf({ off: true })]) expect(shape(classes)).toBe('rounded-pill border');
});

test('a long label wraps and is never cut', () => {
  const long = 'a label '.repeat(30).trim();
  render(<Button label={long} onPress={() => undefined} />);
  const button = screen.getByRole('button');
  expect(button).toHaveTextContent(long);
  expect(button.className).not.toMatch(/\b(truncate|text-ellipsis|overflow-hidden|whitespace-nowrap)\b/);
  expect(button.className).toContain('min-h-control');
});
