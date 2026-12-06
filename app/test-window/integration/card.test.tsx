// Card (ui/Card.tsx), through the parts index: a press anywhere on the surface, Return and Space each
// call onPress once; picked sets aria-current and a firmer edge, and picking moves nothing (the edge is as
// thick in both states); the press is named by its label; a long text wraps and is never cut.
import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import { Card } from '../../src/window/ui/index.ts';

test('a click on the text, Return and Space each call onPress once', async () => {
  const user = userEvent.setup();
  const onPress = vi.fn();
  render(
    <Card label="E-X, an epic" onPress={onPress}>
      <p>E-X</p>
      <p>W1 ✓ · W2 building</p>
    </Card>,
  );
  await user.click(screen.getByText('W2', { exact: false }));
  expect(onPress).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: 'E-X, an epic' })).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(onPress).toHaveBeenCalledTimes(2);
  await user.keyboard(' ');
  expect(onPress).toHaveBeenCalledTimes(3);
});

test('its accessible name is its label, not its several lines of content', () => {
  render(
    <Card label="E-X, the plan" onPress={() => undefined}>
      <p>Epic</p>
      <p>E-X</p>
    </Card>,
  );
  expect(screen.getByRole('button', { name: 'E-X, the plan' })).toBeInTheDocument();
});

test('picked sets aria-current true and the ink edge; not picked sets neither, and the edge is as thick in both', () => {
  const { rerender } = render(<Card label="A" onPress={() => undefined}>a</Card>);
  const card = screen.getByRole('button', { name: 'A' });
  expect(card).not.toHaveAttribute('aria-current');
  expect(card.className).toContain('border-edge');
  expect(card.className).not.toContain('border-ink');
  const thickness = card.className.split(' ').filter((c) => c === 'border-thick');
  rerender(<Card label="A" onPress={() => undefined} picked>a</Card>);
  expect(card).toHaveAttribute('aria-current', 'true');
  expect(card.className).toContain('border-ink');
  expect(card.className).not.toContain('border-edge');
  expect(card.className.split(' ').filter((c) => c === 'border-thick')).toEqual(thickness);
});

test('a long text wraps inside the card: no ellipsis class cuts it', () => {
  const long = 'A long name that has to wrap over several lines inside the card, because a card is never cut and never ends in dots';
  render(
    <Card label="Long" onPress={() => undefined}>
      <p className="break-words">{long}</p>
    </Card>,
  );
  const card = screen.getByRole('button', { name: 'Long' });
  expect(card).toHaveTextContent(long);
  expect(card.className).not.toMatch(/truncate|overflow-hidden|text-ellipsis|whitespace-nowrap/);
});

test('it is a native button of its own, in the Tab order, and a second card is the next stop', async () => {
  const user = userEvent.setup();
  render(
    <>
      <Card label="One" onPress={() => undefined}>one</Card>
      <Card label="Two" onPress={() => undefined}>two</Card>
    </>,
  );
  await user.tab();
  expect(screen.getByRole('button', { name: 'One' })).toHaveFocus();
  await user.tab();
  expect(screen.getByRole('button', { name: 'Two' })).toHaveFocus();
});

test('it is compact: tight padding and gap, and the small type', () => {
  render(<Card label="A" onPress={() => undefined}>a</Card>);
  const card = screen.getByRole('button', { name: 'A' });
  expect(card.className).toMatch(/\bp-sm\b/);
  expect(card.className).toMatch(/\bgap-xs\b/);
  expect(card.className).toContain('text-ui-sm');
});
