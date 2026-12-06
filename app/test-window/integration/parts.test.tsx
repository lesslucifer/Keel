// The parts page (fake/parts.tsx): with no specimens every ui/ file is listed as waived and no box is
// drawn; with specimens it draws one data-specimen box per state, the state's name above it.
import { render, screen, within } from '@testing-library/react';
import { expect, test } from 'vitest';
import { PartsPage } from '../../src/window/fake/parts.tsx';
import type { Specimen } from '../../src/window/fake/specimens.tsx';

/** The parts page's own list: src/window/ui/*.tsx, by name. */
const UI_FILES = Object.keys(import.meta.glob('../../src/window/ui/*.tsx'))
  .map((path) => path.slice(path.lastIndexOf('/') + 1).replace(/\.tsx$/, ''))
  .sort();

test('with no specimens, every ui file is listed as waived and no box is drawn', () => {
  const { container } = render(<PartsPage specimens={{}} />);
  expect(screen.getByRole('heading', { level: 1, name: 'Parts' })).toBeInTheDocument();
  const waived = screen.getByRole('region', { name: 'No contract yet (waived)' });
  for (const name of UI_FILES) expect(within(waived).getByText(name), name).toBeInTheDocument();
  expect(container.querySelectorAll('[data-specimen]')).toHaveLength(0);
});

test('with specimens, one box per state is drawn as <Part>:<state>, the state above it, and the part leaves the waived list', () => {
  const specimens: Record<string, readonly Specimen[]> = {
    Button: [
      { state: 'default', draw: () => 'idle' },
      { state: 'hover', draw: () => <span>lit</span> },
    ],
    Empty: [{ state: 'default', draw: () => null }],
  };
  const { container } = render(<PartsPage specimens={specimens} />);
  expect(screen.getByRole('heading', { level: 2, name: 'Button' })).toBeInTheDocument();
  expect(screen.getByRole('heading', { level: 2, name: 'Empty' })).toBeInTheDocument();
  expect(within(screen.getByRole('region', { name: 'No contract yet (waived)' })).queryByText('Button')).not.toBeInTheDocument();
  const boxes = [...container.querySelectorAll('[data-specimen]')];
  expect(boxes.map((b) => b.getAttribute('data-specimen'))).toEqual(['Button:default', 'Button:hover', 'Empty:default']);
  expect(boxes.map((b) => b.textContent)).toEqual(['idle', 'lit', '']);
  expect(screen.getAllByText('default')).toHaveLength(2);
  expect(screen.getByText('hover')).toBeInTheDocument();
});
