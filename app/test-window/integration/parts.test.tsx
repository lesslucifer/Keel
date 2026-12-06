// The parts page (fake/parts.tsx): with no specimens every ui file is listed as waived and no box is drawn;
// with specimens it draws one data-specimen box per state, the state's name above it. With the real
// specimens every part of ui/ has its section and a box for every state of its contract a picture can show
// (hover and focused are the two it cannot), no box is empty, and the waived list is not drawn.
import { render, screen, within } from '@testing-library/react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { split } from '../../design/contract.js';
import { readParts } from '../../design/registry.js';
import { PartsPage } from '../../src/window/fake/parts.tsx';
import { SPECIMENS, UNDRAWABLE, type Specimen } from '../../src/window/fake/specimens.tsx';

const UI = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'window', 'ui');

/** The parts page's own list: src/window/ui/*.tsx, by name. */
const UI_FILES = Object.keys(import.meta.glob('../../src/window/ui/*.tsx'))
  .map((file) => file.slice(file.lastIndexOf('/') + 1).replace(/\.tsx$/, ''))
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
      { state: 'pressed', draw: () => <span>lit</span> },
    ],
    Empty: [{ state: 'default', draw: () => null }],
  };
  const { container } = render(<PartsPage specimens={specimens} />);
  expect(screen.getByRole('heading', { level: 2, name: 'Button' })).toBeInTheDocument();
  expect(screen.getByRole('heading', { level: 2, name: 'Empty' })).toBeInTheDocument();
  expect(within(screen.getByRole('region', { name: 'No contract yet (waived)' })).queryByText('Button')).not.toBeInTheDocument();
  const boxes = [...container.querySelectorAll('[data-specimen]')];
  expect(boxes.map((b) => b.getAttribute('data-specimen'))).toEqual(['Button:default', 'Button:pressed', 'Empty:default']);
  expect(boxes.map((b) => b.textContent)).toEqual(['idle', 'lit', '']);
  expect(screen.getAllByText('default')).toHaveLength(2);
  expect(screen.getByText('pressed')).toBeInTheDocument();
});

test('the waived section is not drawn when every ui file has specimens', () => {
  const { entries } = readParts(UI);
  const all = Object.fromEntries(entries.map((part) => [part.name, [{ state: 'rest', draw: () => part.name }]]));
  render(<PartsPage specimens={all} />);
  expect(screen.queryByRole('region', { name: 'No contract yet (waived)' })).not.toBeInTheDocument();
});

test('the real page has all eight parts, each with a box for every state of its contract that a picture can show, and no empty box', () => {
  const { container } = render(<PartsPage />);
  const { entries } = readParts(UI);
  expect(entries.map((part) => part.name).sort()).toEqual(['Button', 'Fold', 'Link', 'Pill', 'ProblemLine', 'Section', 'StatusPill', 'TextBox']);
  expect(screen.queryByRole('region', { name: 'No contract yet (waived)' })).not.toBeInTheDocument();
  for (const part of entries) {
    expect(screen.getByRole('heading', { level: 2, name: part.name }), part.name).toBeInTheDocument();
    const drawn = [...container.querySelectorAll(`[data-specimen^="${part.name}:"]`)].map((box) => (box.getAttribute('data-specimen') ?? '').slice(part.name.length + 1));
    const wanted = split(part.states).filter((state) => !UNDRAWABLE.includes(state));
    expect(drawn.sort(), part.name).toEqual([...wanted].sort());
  }
  for (const box of container.querySelectorAll('[data-specimen]')) expect(box.innerHTML, box.getAttribute('data-specimen') ?? '').not.toBe('');
});

test('the specimens name only parts that have a file in ui/, and every UNDRAWABLE state is one a part really lists', () => {
  expect(Object.keys(SPECIMENS).sort()).toEqual(UI_FILES);
  const listed = new Set(readParts(UI).entries.flatMap((part) => split(part.states)));
  for (const state of UNDRAWABLE) expect(listed.has(state), state).toBe(true);
});

test('a wide specimen takes the page\'s whole width and a plain one does not; every TextBox specimen is wide, so its text is not cut at a narrow box', () => {
  const specimens: Record<string, readonly Specimen[]> = {
    Wide: [{ state: 'a', draw: () => 'x', wide: true }],
    Plain: [{ state: 'b', draw: () => 'y' }],
  };
  const { container, unmount } = render(<PartsPage specimens={specimens} />);
  expect(container.querySelector('[data-specimen="Wide:a"]')?.closest('figure')?.className).toMatch(/\bw-full\b/);
  expect(container.querySelector('[data-specimen="Plain:b"]')?.closest('figure')?.className).not.toMatch(/\bw-full\b/);
  unmount();
  const boxes = SPECIMENS.TextBox ?? [];
  expect(boxes.length).toBeGreaterThan(0);
  for (const box of boxes) expect(box.wide, box.state).toBe(true);
});

test('the specimens sit on a common cell grid: a narrow one is a cell wide, a wide one the whole row, and the frames are quiet hairlines', () => {
  const specimens: Record<string, readonly Specimen[]> = {
    Part: [
      { state: 'narrow', draw: () => 'x' },
      { state: 'wide', draw: () => 'y', wide: true },
    ],
  };
  const { container } = render(<PartsPage specimens={specimens} />);
  const figure = (state: string): string => container.querySelector(`[data-specimen="Part:${state}"]`)?.closest('figure')?.className ?? '';
  expect(figure('narrow')).toMatch(/\bw-cell\b/);
  expect(figure('wide')).toMatch(/\bw-full\b/);
  const frame = container.querySelector('[data-specimen="Part:narrow"]')?.className ?? '';
  expect(frame).toContain('border-line');
  expect(frame).not.toContain('border-edge');
});

test('the page opens with a jump list that names every part and links to its section', () => {
  const { container } = render(<PartsPage />);
  const nav = screen.getByRole('navigation', { name: 'Parts' });
  const { entries } = readParts(UI);
  const links = [...nav.querySelectorAll('a')].map((a) => [a.textContent, a.getAttribute('href')]);
  expect(links).toEqual(entries.map((part) => part.name).sort().map((name) => [name, `#part-${name}`]));
  for (const part of entries) expect(container.querySelector(`section#part-${part.name}`), part.name).not.toBeNull();
  expect(entries).toHaveLength(8);
});
