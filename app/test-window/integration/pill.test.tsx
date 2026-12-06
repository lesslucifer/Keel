// Pill (ui/Pill.tsx), through the parts index: its words are always drawn, a tone is a fill and
// nothing else, outline has no fill, and a long text wraps whole.
import { render, screen } from '@testing-library/react';
import { expect, test } from 'vitest';
import { Pill } from '../../src/window/ui/index.ts';

const FILLED = { set: 'bg-set', found: 'bg-found', missing: 'bg-missing', warn: 'bg-warn' } as const;

test('every tone draws its words', () => {
  for (const tone of ['outline', 'set', 'found', 'missing', 'warn'] as const) {
    const { unmount } = render(<Pill text={`word-${tone}`} tone={tone} />);
    expect(screen.getByText(`word-${tone}`), tone).toBeInTheDocument();
    unmount();
  }
});

test('each filled tone carries its own fill and its own words colour; no other tone carries it', () => {
  for (const [tone, fill] of Object.entries(FILLED)) {
    const { unmount } = render(<Pill text={tone} tone={tone as keyof typeof FILLED} />);
    const box = screen.getByText(tone);
    expect(box.className, tone).toContain(fill);
    expect(box.className, tone).toContain(`text-on-${tone}`);
    for (const other of Object.values(FILLED).filter((f) => f !== fill)) expect(box.className, `${tone} vs ${other}`).not.toContain(other);
    unmount();
  }
});

test('outline is the default and has no fill, only an edge', () => {
  render(<Pill text="plain" />);
  const box = screen.getByText('plain');
  // A label is read, not pressed: the quiet ink for the edge, not the black ring an act has, and not a hairline that vanishes at night.
  expect(box.className).toContain('border-ink-secondary');
  expect(box.className).not.toContain('border-outline');
  expect(box.className).not.toContain('border-edge');
  expect(box.className).not.toMatch(/\bbg-/);
});

test('every tone has the same edge width, so tones differ by fill and never by shape', () => {
  const widths = new Set<string>();
  for (const tone of ['outline', 'set', 'found', 'missing', 'warn'] as const) {
    const { unmount } = render(<Pill text={tone} tone={tone} />);
    widths.add(/(?:^|\s)border(?=\s|$)/.test(screen.getByText(tone).className) ? 'edge' : 'none');
    unmount();
  }
  expect([...widths]).toEqual(['edge']);
});

test('a long text is drawn whole and wraps: no cut, no ellipsis, a least height and no fixed one', () => {
  const long = 'a '.repeat(80).trim();
  render(<Pill text={long} tone="warn" />);
  const box = screen.getByText(long);
  expect(box.textContent).toBe(long);
  expect(box.className).not.toMatch(/\b(truncate|text-ellipsis|overflow-hidden|whitespace-nowrap)\b/);
  expect(box.className).toContain('min-h-badge');
  expect(box.className).not.toMatch(/(?:^|\s)h-badge/);
});

test('a pill is in the regular weight, and bold (the medium weight) when it is asked to be', () => {
  const { rerender } = render(<Pill text="label" />);
  expect(screen.getByText('label').className).toContain('font-regular');
  expect(screen.getByText('label').className).not.toContain('font-medium');
  rerender(<Pill text="label" bold />);
  expect(screen.getByText('label').className).toContain('font-medium');
  expect(screen.getByText('label').className).not.toContain('font-regular');
});

test('the text has room inside the edge: 16px at the sides and 6px above and below', () => {
  render(<Pill text="padded" tone="found" />);
  const box = screen.getByText('padded');
  expect(box.className).toContain('px-md');
  expect(box.className).toContain('py-snug');
  expect(box.className).not.toMatch(/(?:^|\s)(px-xs|px-sm|py-half)\b/);
  // The legal size in the regular weight, as the mockup draws a pill: quieter than a control's name.
  expect(box.className).toContain('text-legal');
  expect(box.className).toContain('font-regular');
  expect(box.className).not.toContain('font-ui');
});
