// ProjectSwitch (ui/ProjectSwitch.tsx), through the parts index: with a project, its name alone and no button;
// with none, No project and Add project; the add busy (not off); a build mismatch turns Add project off and
// keeps the words; the add's answer is a note under the button; a long name wraps.
import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import { ProjectSwitch } from '../../src/window/ui/index.ts';

test('with a project it is the name alone: a heading, no button, no Add project', () => {
  render(<ProjectSwitch project="keel" onAdd={() => undefined} />);
  expect(screen.getByRole('heading', { name: 'keel' })).toBeInTheDocument();
  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.queryByText('Add project')).toBeNull();
});

test('with none it says No project and offers Add project, which calls onAdd once by a click, Return and Space', async () => {
  const user = userEvent.setup();
  const onAdd = vi.fn();
  render(<ProjectSwitch project={null} onAdd={onAdd} />);
  expect(screen.getByRole('heading', { name: 'No project' })).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Add project' }));
  expect(onAdd).toHaveBeenCalledTimes(1);
  await user.keyboard('{Enter}');
  expect(onAdd).toHaveBeenCalledTimes(2);
  await user.keyboard(' ');
  expect(onAdd).toHaveBeenCalledTimes(3);
});

test('Add project is the one solid button, and is reached with Tab', async () => {
  const user = userEvent.setup();
  render(<ProjectSwitch project={null} onAdd={() => undefined} />);
  await user.tab();
  const add = screen.getByRole('button', { name: 'Add project' });
  expect(add).toHaveFocus();
  expect(add.className).toContain('bg-primary');
});

test('while the add runs the button is busy, not off, and a press does nothing', async () => {
  const user = userEvent.setup();
  const onAdd = vi.fn();
  render(<ProjectSwitch project={null} onAdd={onAdd} busy />);
  const add = screen.getByRole('button', { name: 'Add project' });
  expect(add).toHaveAttribute('aria-busy', 'true');
  expect(add).not.toBeDisabled();
  await user.click(add);
  expect(onAdd).not.toHaveBeenCalled();
});

test('off (a build mismatch) turns Add project off and keeps the words', async () => {
  const user = userEvent.setup();
  const onAdd = vi.fn();
  render(<ProjectSwitch project={null} onAdd={onAdd} off />);
  expect(screen.getByRole('heading', { name: 'No project' })).toBeInTheDocument();
  const add = screen.getByRole('button', { name: 'Add project' });
  expect(add).toBeDisabled();
  await user.click(add);
  expect(onAdd).not.toHaveBeenCalled();
});

test('the answer of a refused add is a note in words under the button; no note draws nothing', () => {
  const { rerender } = render(<ProjectSwitch project={null} onAdd={() => undefined} note="Keel refused the request (this version keeps one project: remove keel first)." />);
  expect(screen.getByText(/this version keeps one project/)).toBeInTheDocument();
  rerender(<ProjectSwitch project={null} onAdd={() => undefined} />);
  expect(screen.queryByText(/this version keeps one project/)).toBeNull();
  expect(document.querySelector('p')).toBeNull();
});

test('a long project name wraps: it is drawn whole and nothing cuts it', () => {
  const name = 'keel-design-system-and-window-parts-rework-with-a-very-long-folder-name';
  render(<ProjectSwitch project={name} onAdd={() => undefined} />);
  const heading = screen.getByRole('heading', { name });
  expect(heading.className).toContain('break-words');
  expect(heading.className).not.toMatch(/truncate|ellipsis|nowrap|overflow-hidden/);
});
