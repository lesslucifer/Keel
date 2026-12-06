// ProblemLine (ui/ProblemLine.tsx), through the parts index: a problem is its words in the problem colour,
// never colour alone, a heavy lead and an optional lighter detail; no problem draws nothing at all; a long
// sentence wraps whole.
import { render, screen } from '@testing-library/react';
import { expect, test } from 'vitest';
import { ProblemLine } from '../../src/window/ui/index.ts';

test('the text is drawn in the problem colour, as words', () => {
  render(<ProblemLine text="2 tests are red: auth.spec.ts and gate.spec.ts." />);
  const line = screen.getByText('2 tests are red: auth.spec.ts and gate.spec.ts.').closest('p');
  expect(line?.className).toContain('text-problem');
  expect(line?.className).toContain('leading-body');
  expect(line?.textContent ?? '').toMatch(/[A-Za-z]{3,}/);
});

test('each of the four problems of the mockup is its own sentence', () => {
  for (const [text, detail] of [
    ['2 tests are red.', 'auth.spec.ts and gate.spec.ts failed.'],
    ['Merge conflict in 2 files.', 'src/paths.ts and src/profile.ts.'],
    ['Could not read the store.', 'store.db is locked.'],
    ['The run failed.', 'npm test exited with 1.'],
  ] as const) {
    const { container, unmount } = render(<ProblemLine text={text} detail={detail} />);
    expect(container.textContent, text).toBe(`${text} ${detail}`);
    unmount();
  }
});

test('the lead is the heavy weight and the detail the regular one, both in the problem colour', () => {
  render(<ProblemLine text="The run failed." detail="npm test exited with 1." />);
  const lead = screen.getByText('The run failed.');
  const detail = screen.getByText('npm test exited with 1.');
  expect(lead.className).toContain('font-medium');
  expect(detail.className).toContain('font-regular');
  expect(detail.className).not.toContain('font-medium');
  expect(lead.closest('p')?.className).toContain('text-problem');
  expect(detail.closest('p')).toBe(lead.closest('p'));
  for (const part of [lead, detail]) expect(part.className).not.toMatch(/text-ink/);
});

test('the lead is underlined as well as heavy, and the detail is not underlined', () => {
  render(<ProblemLine text="The run failed." detail="npm test exited with 1." />);
  expect(screen.getByText('The run failed.').className).toContain('underline');
  expect(screen.getByText('npm test exited with 1.').className).not.toContain('underline');
});

test('a lead with no detail draws the lead alone, with no empty span', () => {
  for (const detail of [undefined, null, '', '  ']) {
    const { container, unmount } = render(<ProblemLine text="The router is not running." detail={detail} />);
    expect(container.querySelectorAll('span')).toHaveLength(1);
    expect(container.textContent).toBe('The router is not running.');
    unmount();
  }
});

test('no problem draws nothing: not a box, not an empty line, and a detail alone is no problem', () => {
  for (const [text, detail] of [[undefined, undefined], [null, null], ['', undefined], ['   ', undefined], [undefined, 'orphan detail'], ['', 'orphan detail']] as const) {
    const { container, unmount } = render(<ProblemLine text={text} detail={detail} />);
    expect(container.innerHTML, `${String(text)}/${String(detail)}`).toBe('');
    unmount();
  }
});

test('a long sentence wraps whole: no cut, no ellipsis', () => {
  const long = 'The run failed because the build said '.repeat(12).trim();
  render(<ProblemLine text={long} detail={long} />);
  const line = screen.getAllByText(long)[0]?.closest('p');
  expect(line?.textContent).toBe(`${long} ${long}`);
  expect(line?.className).not.toMatch(/\b(truncate|text-ellipsis|overflow-hidden|whitespace-nowrap)\b/);
});
