// A part's @madeof members really render inside it: the Card fixture renders its Box (spied), the
// Liar fixture only says it does, and madeofMissing names the member that never rendered. SPECIMENS
// is exactly the contracted parts of the real ui/ folder (none today).
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, test, vi } from 'vitest';
import { render } from '@testing-library/react';
import { entry } from '../../design/contract.js';
import { readParts } from '../../design/registry.js';
import { Box } from '../design-fixtures/Box.tsx';
import { Card } from '../design-fixtures/Card.tsx';
import { Liar } from '../design-fixtures/Liar.tsx';
import { madeofMissing, SPECIMENS } from '../support/specimens.tsx';

vi.mock('../design-fixtures/Box.tsx', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../design-fixtures/Box.tsx')>();
  return { ...actual, Box: vi.fn(actual.Box) };
});

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..', '..');
const fixture = (name: string): string => readFileSync(path.join(HERE, '..', 'design-fixtures', name), 'utf8');

afterEach(() => vi.clearAllMocks());

test('Card renders its @madeof Box, so nothing is missing', () => {
  const card = entry(fixture('Card.tsx'), 'Card');
  expect(card).not.toBeNull();
  render(<Card>hi</Card>);
  expect(vi.mocked(Box)).toHaveBeenCalled();
  expect(madeofMissing(card!, { Box: vi.mocked(Box) })).toEqual([]);
});

test('Liar never renders Box, and madeofMissing names it', () => {
  const liar = entry(fixture('Liar.tsx'), 'Liar');
  expect(liar).not.toBeNull();
  render(<Liar>hi</Liar>);
  expect(vi.mocked(Box)).not.toHaveBeenCalled();
  expect(madeofMissing(liar!, { Box: vi.mocked(Box) })).toEqual(['Box']);
});

test('SPECIMENS names exactly the contracted parts of the real ui folder', () => {
  const parts = readParts(path.join(REPO, 'app', 'src', 'window', 'ui'));
  expect(Object.keys(SPECIMENS).sort()).toEqual(parts.entries.map((part) => part.name).sort());
});
