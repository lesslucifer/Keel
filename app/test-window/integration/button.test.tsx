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
  // A small button has the Pill's box: padding and type, no fixed height.
  expect(small).toContain('py-half');
  expect(small).not.toMatch(/\b(h|min-h)-(badge|control)\b/);
  expect(rest).toContain('text-ui');
  for (const classes of [rest, solid, small, classesOf({ pressed: true }), classesOf({ off: true })]) expect(shape(classes)).toBe('rounded-pill border');
});

test('every size has a least width and a least height, and a circle at its size for icon only', () => {
  const classesOf = (props: { small?: boolean; icon?: boolean; iconOnly?: boolean }): string => {
    const { unmount } = render(<Button label="x" onPress={() => undefined} small={props.small} icon={props.icon ? <svg /> : undefined} iconOnly={props.iconOnly} />);
    const classes = screen.getByRole('button').className;
    unmount();
    return classes;
  };
  const normal = classesOf({});
  expect(normal).toContain('min-h-control');
  expect(normal).toContain('min-w-button');
  const small = classesOf({ small: true });
  expect(small).toContain('min-h-compact');
  expect(small).toContain('min-w-button-small');
  expect(classesOf({ icon: true })).toContain('min-w-button');
  expect(classesOf({ small: true, icon: true })).toContain('min-w-button-small');
  const round = classesOf({ icon: true, iconOnly: true });
  expect(round).toContain('h-control');
  expect(round).toContain('w-control');
  const smallRound = classesOf({ icon: true, iconOnly: true, small: true });
  expect(smallRound).toContain('h-compact');
  expect(smallRound).toContain('w-compact');
  // A circle is as wide as it is tall: its width token is its height token.
  for (const classes of [round, smallRound]) {
    const h = /\bh-(control|compact)\b/.exec(classes)?.[1];
    expect(classes).toContain(`w-${h}`);
  }
});

test('a long label wraps and is never cut', () => {
  const long = 'a label '.repeat(30).trim();
  render(<Button label={long} onPress={() => undefined} />);
  const button = screen.getByRole('button');
  expect(button).toHaveTextContent(long);
  expect(button.className).not.toMatch(/\b(truncate|text-ellipsis|overflow-hidden|whitespace-nowrap)\b/);
  expect(button.className).toContain('min-h-control');
});

test('busy ignores a press, says aria-busy, stays in the Tab order and dims like off', async () => {
  const user = userEvent.setup();
  const onPress = vi.fn();
  render(<Button label="Merge" onPress={onPress} busy />);
  const button = screen.getByRole('button', { name: 'Merge' });
  expect(button).toHaveAttribute('aria-busy', 'true');
  expect(button).toBeEnabled();
  expect(button.className).toContain('opacity-disabled');
  await user.tab();
  expect(button).toHaveFocus();
  await user.keyboard('{Enter}');
  await user.keyboard(' ');
  await user.click(button);
  expect(onPress).not.toHaveBeenCalled();
  expect(button).toHaveFocus();
});

test('not busy says no aria-busy and presses as usual', async () => {
  const user = userEvent.setup();
  const onPress = vi.fn();
  render(<Button label="Merge" onPress={onPress} />);
  const button = screen.getByRole('button', { name: 'Merge' });
  expect(button).not.toHaveAttribute('aria-busy');
  expect(button.className).not.toMatch(/(?:^|\s)opacity-disabled/);
  await user.click(button);
  expect(onPress).toHaveBeenCalledTimes(1);
});

test('the pointer being down shows the wash (the active state) on a plain button, and not on solid', () => {
  const plain = render(<Button label="a" onPress={() => undefined} />);
  expect(screen.getByRole('button').className).toContain('active:bg-ink/hover');
  plain.unmount();
  render(<Button label="a" onPress={() => undefined} solid />);
  expect(screen.getByRole('button').className).not.toContain('active:');
});

const ICON = <svg data-testid="icon" viewBox="0 0 12 12" />;

test('icon and text: the icon comes before the label, is hidden from a screen reader, and the name is the label alone', () => {
  render(<Button label="Pin" onPress={() => undefined} icon={ICON} />);
  const button = screen.getByRole('button', { name: 'Pin' });
  const icon = screen.getByTestId('icon');
  expect(button).toContainElement(icon);
  expect(icon.closest('[aria-hidden="true"]')).not.toBeNull();
  expect(button.textContent).toBe('Pin');
  expect(button.innerHTML.indexOf('<svg')).toBeLessThan(button.innerHTML.indexOf('Pin'));
});

test('icon only draws the picture, keeps the label as the accessible name and not as visible text, in a round pill of the same height', () => {
  const { rerender } = render(<Button label="Pin" onPress={() => undefined} icon={ICON} />);
  const withText = screen.getByRole('button', { name: 'Pin' }).className;
  rerender(<Button label="Pin" onPress={() => undefined} icon={ICON} iconOnly />);
  const button = screen.getByRole('button', { name: 'Pin' });
  expect(screen.getByTestId('icon')).toBeInTheDocument();
  expect(button.querySelector('.sr-only')).toHaveTextContent('Pin');
  expect([...button.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE)).toHaveLength(0);
  // As wide as it is tall: a true circle at either size, never an oval that follows the icon.
  expect(button.className).toContain('h-control');
  expect(button.className).toContain('w-control');
  expect(button.className).toContain('rounded-pill');
  expect(withText).toContain('px-row');
  expect(withText).toContain('min-h-control');
  expect(button.className).not.toContain('px-row');
});

test('icon only with no icon draws the label, so a button is never empty', () => {
  render(<Button label="Pin" onPress={() => undefined} iconOnly />);
  const button = screen.getByRole('button', { name: 'Pin' });
  expect(button.querySelector('.sr-only')).toBeNull();
  expect(button.textContent).toBe('Pin');
});

test('an icon-only button presses, with Return and Space, like any other', async () => {
  const user = userEvent.setup();
  const onPress = vi.fn();
  render(<Button label="Close" onPress={onPress} icon={ICON} iconOnly small />);
  await user.tab();
  await user.keyboard('{Enter}');
  await user.keyboard(' ');
  expect(onPress).toHaveBeenCalledTimes(2);
  const close = screen.getByRole('button', { name: 'Close' }).className;
  expect(close).toContain('h-compact');
  expect(close).toContain('w-compact');
});
