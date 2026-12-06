// Section (ui/Section.tsx), through the parts index: a label is drawn above the content and names the
// region; with no label only the content is drawn, with no empty heading and no unnamed region.
import { render, screen } from '@testing-library/react';
import { expect, test } from 'vitest';
import { Section } from '../../src/window/ui/index.ts';

test('with a label, the label is the region name and sits above the content', () => {
  render(
    <Section label="Checks">
      <p>gate: passed</p>
    </Section>,
  );
  const region = screen.getByRole('region', { name: 'Checks' });
  expect(region).toHaveTextContent('Checks');
  expect(region).toHaveTextContent('gate: passed');
  // The label is the legal size, smaller than the content below it.
  expect(screen.getByText('Checks').className).toContain('text-legal');
  expect(region.textContent?.indexOf('Checks')).toBeLessThan(region.textContent?.indexOf('gate: passed') ?? -1);
});

test('without a label, the content alone: no heading, no region name, no empty label', () => {
  const { container } = render(
    <Section>
      <p>gate: passed</p>
    </Section>,
  );
  expect(screen.getByText('gate: passed')).toBeInTheDocument();
  expect(screen.queryByRole('heading')).not.toBeInTheDocument();
  expect(screen.queryByRole('region')).not.toBeInTheDocument();
  expect(container.querySelector('[id]')).toBeNull();
  expect(container.textContent).toBe('gate: passed');
});

test('an empty label is no label', () => {
  render(
    <Section label="">
      <p>body</p>
    </Section>,
  );
  expect(screen.queryByRole('region')).not.toBeInTheDocument();
});

test('two sections keep their own names', () => {
  render(
    <>
      <Section label="Identity">
        <p>E-APPBUILD</p>
      </Section>
      <Section label="Checks">
        <p>gate</p>
      </Section>
    </>,
  );
  expect(screen.getByRole('region', { name: 'Identity' })).toHaveTextContent('E-APPBUILD');
  expect(screen.getByRole('region', { name: 'Checks' })).toHaveTextContent('gate');
});

test('a long label wraps whole and is never cut', () => {
  const long = 'a long label '.repeat(20).trim();
  render(<Section label={long}>x</Section>);
  const region = screen.getByRole('region', { name: long });
  expect(region).toHaveTextContent(long);
  expect(region.innerHTML).not.toMatch(/truncate|text-ellipsis|overflow-hidden|whitespace-nowrap/);
});
