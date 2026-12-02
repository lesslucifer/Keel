// What claude says as it starts (E-APPTALK.W1, backlog A24): a claude that cannot run in the folder (not yet
// trusted, a bad setting) writes to its error output and exits, or waits, and the owner saw only Running. The
// host keeps the lines claude writes to its error output in its first EARLY_MS (host.log keeps everything, as
// before): at most EARLY_LINES lines of EARLY_LINE_CAP code points, terminal escapes and invisible characters
// dropped (the window shows them as text). The status reply and exit.json carry them, and the Router card and
// the Items line show them in words. Pure, so a node test reads the same rules.

import { clean } from '../../shared/live.ts';

export const EARLY_MS = 30_000;
export const EARLY_LINES = 5;
export const EARLY_LINE_CAP = 300;

/** A terminal escape (colour, cursor), dropped before a line is kept. */
const ESCAPE = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b[@-_]/g;

/** One line as the window may show it: escapes and every character W1's clean refuses dropped, blanks trimmed, capped. */
export function keptLine(raw: string): string {
  const text = Array.from(raw.replace(ESCAPE, '').replace(/\t/g, ' '))
    .filter((ch) => ch === ' ' || clean(ch))
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
  return Array.from(text).slice(0, EARLY_LINE_CAP).join('');
}

/** The problem in one text: the kept lines joined, capped; null when there are none. */
export function problemOf(lines: readonly string[]): string | null {
  const text = Array.from(lines.filter((l) => l !== '').join(' ')).slice(0, EARLY_LINE_CAP).join('');
  return text === '' ? null : text;
}

/** claude's error output in its first `windowMs`, as lines. */
export class EarlyLines {
  readonly #start: number;
  readonly #now: () => number;
  readonly #windowMs: number;
  readonly #lines: string[] = [];
  #pending = '';

  constructor(start: number, now: () => number = Date.now, windowMs: number = EARLY_MS) {
    this.#start = start;
    this.#now = now;
    this.#windowMs = windowMs;
  }

  /** Whether `at` lies inside the first window. */
  early(at: number = this.#now()): boolean {
    return at - this.#start < this.#windowMs;
  }

  /** A chunk of claude's error output; kept only inside the window and while lines are left. */
  feed(chunk: Buffer | string): void {
    if (!this.early() || this.#lines.length >= EARLY_LINES) return;
    this.#pending += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
    let nl: number;
    while ((nl = this.#pending.search(/\r?\n|\r/)) >= 0) {
      this.#keep(this.#pending.slice(0, nl));
      this.#pending = this.#pending.slice(nl + 1).replace(/^\n/, '');
      if (this.#lines.length >= EARLY_LINES) {
        this.#pending = '';
        return;
      }
    }
    // A line with no end yet is kept whole only at its end; an endless one is cut at a fixed size.
    if (this.#pending.length > EARLY_LINE_CAP * 8) {
      this.#keep(this.#pending);
      this.#pending = '';
    }
  }

  #keep(raw: string): void {
    const line = keptLine(raw);
    if (line !== '' && this.#lines.length < EARLY_LINES) this.#lines.push(line);
  }

  /** The kept lines, a last line with no end included. */
  lines(): string[] {
    const tail = this.#lines.length < EARLY_LINES ? keptLine(this.#pending) : '';
    return tail === '' ? [...this.#lines] : [...this.#lines, tail];
  }
}
