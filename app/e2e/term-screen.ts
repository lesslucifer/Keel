// What Keel's terminal window drew, printed when a step's check after Return fails (E-APPLIVE.W4, the owner's
// e2e run of 2026-12-01: a typed line and Return ran nothing, and no screen was kept). The screen shows whether
// the line reached the shell, whether Return did, and what the shell said.
// Before Return, lineAlone proves the shell's line holds the typed line and nothing else. The owner's runs 2
// and 4 (2026-12-01): each terminal window takes the macOS focus as it opens, keys typed elsewhere landed in it
// (run 4: " " before the line and "@" after it), and Return ran another command - touch review-ran.txt@ made
// no review-ran.txt. Without this check that showed only as a proof file missing after 30 s.
import { expect, type Page } from '@playwright/test';
import { lineAloneIn, screenEnd } from './term-text.ts';

/** The terminal's text, as drawn: one string per row. */
async function rows(term: Page): Promise<string[]> {
  return (await term.locator('.xterm-rows').innerText({ timeout: 2_000 })).split('\n');
}

/** Run `check`; when it fails, print the terminal's screen to stderr and fail as it did. */
export async function screenOnFail(term: Page, what: string, check: () => Promise<unknown>): Promise<void> {
  try {
    await check();
  } catch (e) {
    const screen = await rows(term).then((r) => r.join('\n')).catch((err: unknown) => `(unreadable: ${String(err)})`);
    console.error([`--- ${what}: Keel's terminal shows:`, screen, '---'].join('\n'));
    throw e;
  }
}

/**
 * Wait (10 s at most) until the shell's line is `prompt` then `line` alone (term-text.ts lineAloneIn); else fail
 * with the screen printed, naming a key from outside the test as the cause.
 */
export async function lineAlone(term: Page, prompt: string, line: string): Promise<void> {
  await screenOnFail(term, 'before Return', () =>
    expect
      .poll(async () => (lineAloneIn(await rows(term), prompt, line) ? 'alone' : screenEnd(await rows(term)).slice(-200)), {
        timeout: 10_000,
        message: `the shell's line is not "${prompt}${line}" alone: a key from outside the test reached Keel's terminal (each terminal window takes the focus as it opens; type nothing anywhere while the e2e runs)`,
      })
      .toBe('alone')
  );
}
