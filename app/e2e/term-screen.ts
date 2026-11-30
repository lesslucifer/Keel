// What Keel's terminal window drew, printed when a step's check after Return fails (E-APPLIVE.W4, the owner's
// e2e run of 2026-12-01: a typed line and Return ran nothing, and no screen was kept). The screen shows whether
// the line reached the shell, whether Return did, and what the shell said.
import type { Page } from '@playwright/test';

/** Run `check`; when it fails, print the terminal's screen to stderr and fail as it did. */
export async function screenOnFail(term: Page, what: string, check: () => Promise<unknown>): Promise<void> {
  try {
    await check();
  } catch (e) {
    const screen = await term.locator('.xterm-rows').innerText({ timeout: 2_000 }).catch((err: unknown) => `(unreadable: ${String(err)})`);
    console.error([`--- ${what}: Keel's terminal shows:`, screen, '---'].join('\n'));
    throw e;
  }
}
