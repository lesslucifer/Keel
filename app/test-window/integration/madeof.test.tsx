// A part's @madeof members really render inside it: the Card fixture renders its Box (spied), the
// Liar fixture only says it does, and madeofMissing names the member that never rendered. SPECIMENS
// is exactly the contracted parts of the real ui/ folder, and each real part renders every part its
// @madeof names (StatusPill its Pill, Fold its Button, RootCard its Card, Section, StatusPill, Pill and ProblemLine, Tile those and Link, Graph its Tile and Button).
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, test, vi } from 'vitest';
import { render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { entry } from '../../design/contract.js';
import { readParts } from '../../design/registry.js';
import { Box } from '../design-fixtures/Box.tsx';
import { Card } from '../design-fixtures/Card.tsx';
import { Liar } from '../design-fixtures/Liar.tsx';
import { ActionRow } from '../../src/window/ui/ActionRow.tsx';
import { Button } from '../../src/window/ui/Button.tsx';
import { Card as CardPart } from '../../src/window/ui/Card.tsx';
import { Fold } from '../../src/window/ui/Fold.tsx';
import { Link } from '../../src/window/ui/Link.tsx';
import { NoticeCard } from '../../src/window/ui/NoticeCard.tsx';
import { Pill } from '../../src/window/ui/Pill.tsx';
import { ProblemLine } from '../../src/window/ui/ProblemLine.tsx';
import { Section } from '../../src/window/ui/Section.tsx';
import { StatusPill } from '../../src/window/ui/StatusPill.tsx';
import { TextBox } from '../../src/window/ui/TextBox.tsx';
import { Tile } from '../../src/window/ui/Tile.tsx';
import { madeofMissing, SPECIMENS } from '../support/specimens.tsx';

vi.mock('../design-fixtures/Box.tsx', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../design-fixtures/Box.tsx')>();
  return { ...actual, Box: vi.fn(actual.Box) };
});

vi.mock('../../src/window/ui/Pill.tsx', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/window/ui/Pill.tsx')>();
  return { ...actual, Pill: vi.fn(actual.Pill) };
});
vi.mock('../../src/window/ui/Tile.tsx', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/window/ui/Tile.tsx')>();
  return { ...actual, Tile: vi.fn(actual.Tile) };
});
vi.mock('../../src/window/ui/Link.tsx', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/window/ui/Link.tsx')>();
  return { ...actual, Link: vi.fn(actual.Link) };
});
vi.mock('../../src/window/ui/Card.tsx', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/window/ui/Card.tsx')>();
  return { ...actual, Card: vi.fn(actual.Card) };
});
vi.mock('../../src/window/ui/ProblemLine.tsx', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/window/ui/ProblemLine.tsx')>();
  return { ...actual, ProblemLine: vi.fn(actual.ProblemLine) };
});
vi.mock('../../src/window/ui/Fold.tsx', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/window/ui/Fold.tsx')>();
  return { ...actual, Fold: vi.fn(actual.Fold) };
});
vi.mock('../../src/window/ui/Section.tsx', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/window/ui/Section.tsx')>();
  return { ...actual, Section: vi.fn(actual.Section) };
});
vi.mock('../../src/window/ui/StatusPill.tsx', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/window/ui/StatusPill.tsx')>();
  return { ...actual, StatusPill: vi.fn(actual.StatusPill) };
});
vi.mock('../../src/window/ui/ActionRow.tsx', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/window/ui/ActionRow.tsx')>();
  return { ...actual, ActionRow: vi.fn(actual.ActionRow) };
});
vi.mock('../../src/window/ui/Button.tsx', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/window/ui/Button.tsx')>();
  return { ...actual, Button: vi.fn(actual.Button) };
});
vi.mock('../../src/window/ui/TextBox.tsx', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/window/ui/TextBox.tsx')>();
  return { ...actual, TextBox: vi.fn(actual.TextBox) };
});
vi.mock('../../src/window/ui/NoticeCard.tsx', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/window/ui/NoticeCard.tsx')>();
  return { ...actual, NoticeCard: vi.fn(actual.NoticeCard) };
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

test('every real part renders each part its @madeof names, and a leaf names none', () => {
  const parts = readParts(path.join(REPO, 'app', 'src', 'window', 'ui'));
  const spies = { ActionRow: vi.mocked(ActionRow), Fold: vi.mocked(Fold), Pill: vi.mocked(Pill), Link: vi.mocked(Link), Tile: vi.mocked(Tile), Button: vi.mocked(Button), Card: vi.mocked(CardPart), ProblemLine: vi.mocked(ProblemLine), Section: vi.mocked(Section), StatusPill: vi.mocked(StatusPill), TextBox: vi.mocked(TextBox), NoticeCard: vi.mocked(NoticeCard) };
  const made = parts.entries.filter((part) => part.madeof.length > 0).map((part) => part.name);
  expect(made.sort()).toEqual(['ActionRow', 'Fold', 'Graph', 'ItemDetail', 'NoticeCard', 'Notices', 'Popup', 'ProjectSwitch', 'RootCard', 'RouterChip', 'StatusPill', 'TerminalTabs', 'Tile']);
  for (const part of parts.entries) {
    vi.clearAllMocks();
    const draw = SPECIMENS[part.name];
    expect(draw, part.name).toBeDefined();
    const { unmount } = render(<>{draw?.() as ReactNode}</>);
    expect(madeofMissing(part, spies), part.name).toEqual([]);
    unmount();
  }
});
