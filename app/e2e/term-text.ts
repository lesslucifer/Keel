// The pure part of term-screen.ts (E-APPLIVE.W4, the owner's e2e runs 2 and 4): what the shell's line holds,
// read from the rows Keel's terminal drew. No Playwright here, so test/unit/term-text.test.ts reads it.

/**
 * The end of the screen's text: its rows joined, each without its trailing blanks (the cursor's cell, the empty
 * rows below), so a line the terminal wrapped reads whole. A wrap that falls just after a space drops that space:
 * no line the specs type has a space near the 101st column.
 */
export function screenEnd(rows: readonly string[]): string {
  return rows.map((r) => r.trimEnd()).join('');
}

/**
 * Whether the shell's line, at the end of the screen, is `prompt` then `line` and nothing else. A key from outside
 * the test, before or after the line, makes it false. The line's own echo, when it was typed while the shell still
 * started, lands before the prompt and is not read. One key passes unseen, by choice (E-APPLIVE close): a space
 * after the line. The drawn rows cannot tell it from the cursor's cell and the empty cells after it, and the shell
 * runs the same command with it, so it cannot make a step pass that should fail.
 */
export function lineAloneIn(rows: readonly string[], prompt: string, line: string): boolean {
  return screenEnd(rows).endsWith(prompt + line);
}
