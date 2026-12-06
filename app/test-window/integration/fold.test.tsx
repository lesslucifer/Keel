// Fold (ui/Fold.tsx), through the parts index: open shows the content and the bar says aria-expanded true;
// folded hides the content (and shows the last line, if one is given); the bar answers Return and Space; the
// caller holds the state, so a press only calls onToggle.
import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { useState } from 'react';
import { expect, test, vi } from 'vitest';
import { Fold } from '../../src/window/ui/index.ts';

test('open: the content shows and the bar says aria-expanded true', () => {
  render(
    <Fold title="Notices" open onToggle={() => undefined} lastLine="N-3 review passed">
      <p>the frame</p>
    </Fold>,
  );
  expect(screen.getByText('the frame')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Notices' })).toHaveAttribute('aria-expanded', 'true');
  expect(screen.queryByText('N-3 review passed')).not.toBeInTheDocument();
});

test('the bar has a chevron before its title, pointing down while open and right while folded, hidden from a screen reader', () => {
  const drawn = (open: boolean): string => {
    const { container, unmount } = render(<Fold title="Notices" open={open} onToggle={() => undefined} />);
    const path = container.querySelector('button svg path')?.getAttribute('d') ?? '';
    expect(container.querySelector('button [aria-hidden="true"] svg'), String(open)).not.toBeNull();
    expect(screen.getByRole('button').textContent).toBe('Notices');
    unmount();
    return path;
  };
  const open = drawn(true);
  const folded = drawn(false);
  expect(open).not.toBe('');
  expect(folded).not.toBe('');
  expect(open).not.toBe(folded);
});

test('folded: no content, aria-expanded false, the bar alone', () => {
  render(
    <Fold title="Notices" open={false} onToggle={() => undefined}>
      <p>the frame</p>
    </Fold>,
  );
  expect(screen.queryByText('the frame')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Notices' })).toHaveAttribute('aria-expanded', 'false');
  expect(screen.getAllByRole('button')).toHaveLength(1);
});

test('folded with a last line: the line shows beside the bar', () => {
  render(
    <Fold title="Terminal" open={false} onToggle={() => undefined} lastLine="npm test: 12 passed">
      <p>the frame</p>
    </Fold>,
  );
  expect(screen.getByText('npm test: 12 passed')).toBeInTheDocument();
  expect(screen.queryByText('the frame')).not.toBeInTheDocument();
});

test('a press, Return and Space on the bar each call onToggle once; Fold changes nothing by itself', async () => {
  const user = userEvent.setup();
  const onToggle = vi.fn();
  render(
    <Fold title="Notices" open={false} onToggle={onToggle}>
      <p>the frame</p>
    </Fold>,
  );
  await user.click(screen.getByRole('button', { name: 'Notices' }));
  expect(onToggle).toHaveBeenCalledTimes(1);
  await user.keyboard('{Enter}');
  expect(onToggle).toHaveBeenCalledTimes(2);
  await user.keyboard(' ');
  expect(onToggle).toHaveBeenCalledTimes(3);
  expect(screen.queryByText('the frame')).not.toBeInTheDocument();
});

test('a caller that flips open on onToggle opens and folds the region', async () => {
  const user = userEvent.setup();
  function Held() {
    const [open, setOpen] = useState(false);
    return (
      <Fold title="Notices" open={open} onToggle={() => setOpen(!open)}>
        <p>the frame</p>
      </Fold>
    );
  }
  render(<Held />);
  await user.click(screen.getByRole('button', { name: 'Notices' }));
  expect(screen.getByText('the frame')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Notices' }));
  expect(screen.queryByText('the frame')).not.toBeInTheDocument();
});
