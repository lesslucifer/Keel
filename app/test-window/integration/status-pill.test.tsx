// StatusPill (ui/StatusPill.tsx), through the parts index: each of the twelve statuses draws its word through
// Pill with the fill of its tone, and a status the app does not know draws its own text, as outline.
import { render, screen } from '@testing-library/react';
import { expect, test } from 'vitest';
import { LIVE_STATUS_TONES, LIVE_STATUSES } from '../../src/shared/live.ts';
import { StatusPill } from '../../src/window/ui/index.ts';

const FILL = { neutral: null, info: 'bg-set', good: 'bg-found', warn: 'bg-warn', bad: 'bg-missing' } as const;

test('each of the twelve statuses draws its word, in the fill of its tone', () => {
  for (const status of LIVE_STATUSES) {
    const spaced = status.split('-').join(' ');
    const word = `${spaced.charAt(0).toUpperCase()}${spaced.slice(1)}`;
    const { unmount } = render(<StatusPill status={status} />);
    const box = screen.getByText(word);
    const fill = FILL[LIVE_STATUS_TONES[status]];
    if (fill === null) expect(box.className, status).not.toMatch(/\bbg-/);
    else expect(box.className, status).toContain(fill);
    expect(box.className, status).toContain('font-medium');
    expect(screen.queryByText(status.includes('-') ? status : '\u0000'), status).not.toBeInTheDocument();
    unmount();
  }
});

test('a status the app does not know draws its own text, as outline', () => {
  render(<StatusPill status="on hold" />);
  const box = screen.getByText('on hold');
  expect(box.className).toContain('border-ink-secondary');
  expect(box.className).not.toMatch(/\bbg-/);
  // An unknown status is the text it came as, in the same bold weight.
  expect(box.className).toContain('font-medium');
});

test('compact passes through: the word beside a dot in the status\'s tone, no fill on the word', () => {
  render(<StatusPill status="to-sign" compact />);
  const label = screen.getByText('To sign');
  expect((label.firstElementChild as HTMLElement).className).toContain('bg-warn');
  expect(label.className).not.toMatch(/\bbg-/);
  expect(label.className).toContain('font-medium');
});
