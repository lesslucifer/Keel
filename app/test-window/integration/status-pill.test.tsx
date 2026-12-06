// StatusPill (ui/StatusPill.tsx), through the parts index: each of the twelve statuses draws its word through
// Pill with the fill of its tone, and a status the app does not know draws its own text, as outline.
import { render, screen } from '@testing-library/react';
import { expect, test } from 'vitest';
import { LIVE_STATUS_TONES, LIVE_STATUSES } from '../../src/shared/live.ts';
import { StatusPill } from '../../src/window/ui/index.ts';

const FILL = { neutral: null, info: 'bg-set', good: 'bg-found', warn: 'bg-warn', bad: 'bg-missing' } as const;

test('each of the twelve statuses draws its word, in the fill of its tone', () => {
  for (const status of LIVE_STATUSES) {
    const word = status.split('-').join(' ');
    const { unmount } = render(<StatusPill status={status} />);
    const box = screen.getByText(word);
    const fill = FILL[LIVE_STATUS_TONES[status]];
    if (fill === null) expect(box.className, status).not.toMatch(/\bbg-/);
    else expect(box.className, status).toContain(fill);
    expect(screen.queryByText(status.includes('-') ? status : '\u0000'), status).not.toBeInTheDocument();
    unmount();
  }
});

test('a status the app does not know draws its own text, as outline', () => {
  render(<StatusPill status="on hold" />);
  const box = screen.getByText('on hold');
  expect(box.className).toContain('border-ink-secondary');
  expect(box.className).not.toMatch(/\bbg-/);
});
