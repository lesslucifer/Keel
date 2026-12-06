// TextBox's send rule (ui/TextBox.tsx), pure: over every key, with and without Shift and with and without
// composition, only a plain Return that is not composing sends.
import { expect, test } from 'vitest';
import { shouldSend } from '../../src/window/ui/TextBox.tsx';

const KEYS = ['Enter', 'Tab', 'Escape', ' ', 'a', 'A', 'ArrowDown', 'Backspace', 'Process', 'NumpadEnter', 'enter'];

test('Return sends; Return with Shift, Return while composing and every other key do not', () => {
  for (const key of KEYS) {
    for (const shiftKey of [false, true]) {
      for (const isComposing of [false, true]) {
        const sends = key === 'Enter' && !shiftKey && !isComposing;
        expect(shouldSend({ key, shiftKey, isComposing }), `${key} shift=${shiftKey} composing=${isComposing}`).toBe(sends);
      }
    }
  }
});
