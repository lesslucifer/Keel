// Popup (ui/Popup.tsx), through the parts index: the dialog is named by its title, the focus goes to the title (or
// stays on a control the content took), Escape and Close close it, a press that starts and ends on the dim layer
// closes it (one inside, or dragged out, does not), Tab and Shift-Tab wrap inside, and after unmount the focus returns
// to what had it.
import { fireEvent, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import { Popup } from '../../src/window/ui/index.ts';

const title = 'Work unit · W6: the detail popup';

function draw(onClose = vi.fn()) {
  const view = render(
    <Popup title={title} onClose={onClose}>
      <input aria-label="A box" />
      <button type="button">One</button>
      <button type="button">Two</button>
    </Popup>,
  );
  return { ...view, onClose, dialog: screen.getByRole('dialog', { name: title }) };
}

test('the dialog has the title as its name, and the focus lands on the title', () => {
  const { dialog } = draw();
  expect(dialog).toHaveAttribute('aria-modal', 'true');
  expect(within(dialog).getByRole('heading', { level: 2, name: title })).toHaveFocus();
});

test('when the content already focused one of its controls, the focus stays there', () => {
  render(
    <Popup title={title} onClose={() => undefined}>
      <input aria-label="The code keel showed" autoFocus />
    </Popup>,
  );
  expect(screen.getByRole('textbox', { name: 'The code keel showed' })).toHaveFocus();
});

test('Escape calls onClose, but not while a box is composing; Close calls it too', async () => {
  const user = userEvent.setup();
  const one = draw();
  fireEvent.keyDown(one.dialog, { key: 'Escape', isComposing: true });
  expect(one.onClose).not.toHaveBeenCalled();
  fireEvent.keyDown(one.dialog, { key: 'Escape' });
  expect(one.onClose).toHaveBeenCalledTimes(1);
  one.unmount();
  const two = draw();
  await user.click(screen.getByRole('button', { name: 'Close' }));
  expect(two.onClose).toHaveBeenCalledTimes(1);
});

test('a press that starts and ends on the dim layer closes it; one inside the box, or dragged out of it, does not', () => {
  const { dialog, onClose } = draw();
  const dim = dialog.parentElement as HTMLElement;
  fireEvent.pointerDown(dialog, { pointerType: 'mouse' });
  fireEvent.pointerUp(dim, { pointerType: 'mouse' });
  expect(onClose).not.toHaveBeenCalled();
  fireEvent.pointerDown(dialog, { pointerType: 'mouse' });
  fireEvent.pointerUp(dialog, { pointerType: 'mouse' });
  expect(onClose).not.toHaveBeenCalled();
  fireEvent.pointerDown(dim, { pointerType: 'mouse' });
  fireEvent.pointerUp(dim, { pointerType: 'mouse' });
  expect(onClose).toHaveBeenCalledTimes(1);
});

test('Tab after the last control lands on the first; Shift-Tab before the first lands on the last', () => {
  const { dialog } = draw();
  const close = screen.getByRole('button', { name: 'Close' });
  const last = screen.getByRole('button', { name: 'Two' });
  last.focus();
  fireEvent.keyDown(last, { key: 'Tab' });
  expect(dialog.contains(document.activeElement)).toBe(true);
  expect(document.activeElement).toBe(close);
  close.focus();
  fireEvent.keyDown(close, { key: 'Tab', shiftKey: true });
  expect(document.activeElement).toBe(last);
});

test('after it closes, the focus goes back to the element that had it', () => {
  const opener = document.createElement('button');
  opener.textContent = 'The tile';
  document.body.append(opener);
  opener.focus();
  try {
    const { unmount } = draw();
    expect(opener).not.toHaveFocus();
    unmount();
    expect(opener).toHaveFocus();
  } finally {
    opener.remove();
  }
});

test('Escape closes while the focus sits on the page, not in the box; the box takes a press so a click never drops the focus onto the page', () => {
  const { dialog, onClose } = draw();
  expect(dialog).toHaveAttribute('tabindex', '-1');
  (document.activeElement as HTMLElement | null)?.blur();
  expect(document.activeElement).toBe(document.body);
  fireEvent.keyDown(document.body, { key: 'Escape' });
  expect(onClose).toHaveBeenCalledTimes(1);
});

test('Tab while the focus sits outside the box brings it back inside: to the first control, or the last with Shift', () => {
  const { dialog } = draw();
  (document.activeElement as HTMLElement | null)?.blur();
  fireEvent.keyDown(document.body, { key: 'Tab' });
  expect(dialog.contains(document.activeElement)).toBe(true);
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close' }));
  (document.activeElement as HTMLElement | null)?.blur();
  fireEvent.keyDown(document.body, { key: 'Tab', shiftKey: true });
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Two' }));
});

test('a long title wraps and the body scrolls; the head stays', () => {
  render(
    <Popup title={'A title '.repeat(20)} onClose={() => undefined}>
      <p>{'A line. '.repeat(100)}</p>
    </Popup>,
  );
  const heading = screen.getByRole('heading', { level: 2 });
  expect(heading.className).toContain('break-words');
  const body = heading.closest('div')?.nextElementSibling as HTMLElement;
  expect(body.className).toContain('overflow-y-auto');
});
