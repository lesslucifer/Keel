// TextBox (ui/TextBox.tsx), through the parts index: typing calls onChange with the new value, Return calls
// onEnter once (not Shift-Return, not while composing), the box clears nothing itself, off takes no typing,
// and the label is its accessible name while the placeholder is only a hint.
import { fireEvent, render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { useState } from 'react';
import { expect, test, vi } from 'vitest';
import { TextBox } from '../../src/window/ui/index.ts';

function Held({ onEnter, clearOnSend = false, off = false }: { onEnter: (text: string) => void; clearOnSend?: boolean; off?: boolean }) {
  const [value, setValue] = useState('');
  return (
    <TextBox
      label="Message to the router"
      placeholder="Or answer in your own words"
      value={value}
      off={off}
      onChange={setValue}
      onEnter={() => {
        onEnter(value);
        if (clearOnSend) setValue('');
      }}
    />
  );
}

test('typing shows the words and Return sends them once; the box keeps them unless the caller clears', async () => {
  const user = userEvent.setup();
  const onEnter = vi.fn();
  render(<Held onEnter={onEnter} />);
  const box = screen.getByRole('textbox', { name: 'Message to the router' });
  await user.type(box, 'merge it{Enter}');
  expect(onEnter).toHaveBeenCalledTimes(1);
  expect(onEnter).toHaveBeenCalledWith('merge it');
  expect(box).toHaveValue('merge it');
});

test('a caller that clears on send gets an empty box after one send', async () => {
  const user = userEvent.setup();
  const onEnter = vi.fn();
  render(<Held onEnter={onEnter} clearOnSend />);
  const box = screen.getByRole('textbox');
  await user.type(box, 'hello{Enter}');
  expect(onEnter).toHaveBeenCalledTimes(1);
  expect(box).toHaveValue('');
});

test('Shift-Return and Return while composing do not send', async () => {
  const user = userEvent.setup();
  const onEnter = vi.fn();
  render(<Held onEnter={onEnter} />);
  const box = screen.getByRole('textbox');
  await user.type(box, 'xin chào');
  await user.keyboard('{Shift>}{Enter}{/Shift}');
  fireEvent.keyDown(box, { key: 'Enter', isComposing: true });
  expect(onEnter).not.toHaveBeenCalled();
  fireEvent.keyDown(box, { key: 'Enter', isComposing: false });
  expect(onEnter).toHaveBeenCalledTimes(1);
});

test('without onEnter, Return does nothing', async () => {
  const user = userEvent.setup();
  render(<TextBox label="Search" value="a" onChange={() => undefined} />);
  await user.type(screen.getByRole('textbox'), '{Enter}');
  expect(screen.getByRole('textbox')).toHaveValue('a');
});

test('off takes no typing and no focus, and the value still reads', async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  render(<TextBox label="Message" value="held words" onChange={onChange} off />);
  const box = screen.getByRole('textbox', { name: 'Message' });
  expect(box).toBeDisabled();
  expect(box).toHaveValue('held words');
  await user.type(box, 'more');
  await user.tab();
  expect(onChange).not.toHaveBeenCalled();
  expect(box).not.toHaveFocus();
});

test('the label is the accessible name; the placeholder shows only a hint, never the name', () => {
  render(<TextBox label="Answer" placeholder="Or answer in your own words" value="" onChange={() => undefined} />);
  expect(screen.getByRole('textbox', { name: 'Answer' })).toHaveAttribute('placeholder', 'Or answer in your own words');
  expect(screen.queryByRole('textbox', { name: 'Or answer in your own words' })).not.toBeInTheDocument();
});

test('the value and the placeholder are in the thin weight, visibly lighter than a control\'s label', () => {
  render(<TextBox label="Answer" placeholder="hint" value="typed" onChange={() => undefined} />);
  const box = screen.getByRole('textbox', { name: 'Answer' });
  expect(box.className).toContain('font-thin');
  // The hairline edge on the canvas ground, set into its card; the black ring is for acts.
  expect(box.className).toContain('border-edge');
  expect(box.className).toContain('bg-canvas');
  expect(box.className).not.toContain('border-outline');
  expect(box.className).not.toMatch(/\bfont-(ui|medium|regular)\b/);
});
