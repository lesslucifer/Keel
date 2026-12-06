// ProblemLine (ui/ProblemLine.tsx), through the parts index: a problem is its words in the problem colour,
// never colour alone; no problem draws nothing at all; a long sentence wraps whole.
import { render, screen } from '@testing-library/react';
import { expect, test } from 'vitest';
import { ProblemLine } from '../../src/window/ui/index.ts';

test('the text is drawn in the problem colour, as words', () => {
  render(<ProblemLine text="2 tests are red: auth.spec.ts and gate.spec.ts." />);
  const line = screen.getByText('2 tests are red: auth.spec.ts and gate.spec.ts.');
  expect(line.className).toContain('text-problem');
  expect(line.textContent ?? '').toMatch(/[A-Za-z]{3,}/);
});

test('each of the four problems of the mockup is its own sentence', () => {
  for (const text of [
    '2 tests are red: auth.spec.ts and gate.spec.ts.',
    'Merge conflict in 2 files: src/paths.ts and src/profile.ts.',
    'Could not read the store: store.db is locked.',
    'The run failed: npm test exited with 1.',
  ]) {
    const { unmount } = render(<ProblemLine text={text} />);
    expect(screen.getByText(text), text).toBeInTheDocument();
    unmount();
  }
});

test('no problem draws nothing: not a box, not an empty line', () => {
  for (const text of [undefined, null, '', '   ']) {
    const { container, unmount } = render(<ProblemLine text={text} />);
    expect(container.innerHTML, String(text)).toBe('');
    unmount();
  }
});

test('a long sentence wraps whole: no cut, no ellipsis', () => {
  const long = 'The run failed because the build said '.repeat(12).trim();
  render(<ProblemLine text={long} />);
  const line = screen.getByText(long);
  expect(line.textContent).toBe(long);
  expect(line.className).not.toMatch(/\b(truncate|text-ellipsis|overflow-hidden|whitespace-nowrap)\b/);
});
