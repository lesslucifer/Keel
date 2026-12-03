// History's time words (src/window/screens/History.tsx whenOf): a time the screen reads, with an offset or in UTC,
// is a short local date and clock; one that does not read is shown as it is, never as "Invalid Date".
import { expect, test } from 'vitest';
import { whenOf } from '../../src/window/screens/History.tsx';

test('a time with an offset and the same time in UTC read as one local date and clock; a time that does not read stays as it is', () => {
  expect(whenOf('2026-12-03T10:10:00+07:00')).toBe(whenOf('2026-12-03T03:10:00.000Z'));
  expect(whenOf('2026-12-03T10:10:00+07:00')).toBe(new Date('2026-12-03T03:10:00Z').toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }));
  expect(whenOf('not a time')).toBe('not a time');
  expect(whenOf('')).toBe('');
});
