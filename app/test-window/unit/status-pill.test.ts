// StatusPill's mapping (ui/StatusPill.tsx), pure: over every status of item/v2 (LIVE_STATUSES) the word
// is non-empty text that is never the hyphenated code, and the tone is the pill tone of the status's
// own tone in LIVE_STATUS_TONES; a status the app does not know is its own text, as outline.
import { expect, test } from 'vitest';
import { LIVE_STATUS_TONES, LIVE_STATUSES } from '../../src/shared/live.ts';
import { statusTone, statusWord } from '../../src/window/ui/StatusPill.tsx';

/** The rule of the part design, written once here and not read from the part: the router's tone to a pill's. */
const PILL_OF_TONE = { neutral: 'outline', info: 'set', good: 'found', warn: 'warn', bad: 'missing' } as const;

test('every status of the router has a word and a pill tone from its own tone, and its word is never the hyphenated code', () => {
  expect(LIVE_STATUSES).toHaveLength(12);
  for (const status of LIVE_STATUSES) {
    const word = statusWord(status);
    expect(word.trim().length, status).toBeGreaterThan(0);
    expect(word, status).not.toContain('-');
    // Capitalised: the first letter in upper case, the rest as the code with spaces for hyphens.
    const spaced = status.split('-').join(' ');
    expect(word, status).toBe(spaced.charAt(0).toUpperCase() + spaced.slice(1));
    expect(word.charAt(0), status).toBe(word.charAt(0).toUpperCase());
    expect(statusTone(status), status).toBe(PILL_OF_TONE[LIVE_STATUS_TONES[status]]);
  }
});

test('the words of the twelve are distinct, so no two statuses read alike', () => {
  expect(new Set(LIVE_STATUSES.map(statusWord)).size).toBe(LIVE_STATUSES.length);
});

test('a status the app does not know is drawn as the text it was given, as outline', () => {
  for (const status of ['on hold', 'to-be-named', 'Done', '', 'constructor', 'toString']) {
    expect(statusWord(status), status).toBe(status);
    expect(statusTone(status), status).toBe('outline');
  }
});
