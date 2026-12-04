// The terminal window's wire (E-APPSIGN.W4): its own channels, apart from the main window's bridge
// (contract.ts). Only a terminal window's main frame on the terminal page may use them, and only for its
// own shell (main/terminal/host.ts). The main window has no channel here: its bridge names items only.
// Types and plain data only - no import - so the main part, the terminal preload and the page share it.

/** The terminal page's keystrokes (and pasted text) to its own shell: one string per send. */
export const TERM_INPUT = 'keel:term-in';

/** The page's size in cells, {cols, rows}: sent once the page is drawn (the shell starts then) and on each resize. */
export const TERM_SIZE = 'keel:term-size';

/** The shell's output to its own terminal window only: one string per send. */
export const TERM_OUTPUT = 'keel:term-out';

/** The shell ended: its exit code (or null), to its own terminal window only. */
export const TERM_EXIT = 'keel:term-exit';

/** The page's acknowledgement of output it has drawn: a count of characters (review round 1, host.ts:178, flow control). */
export const TERM_ACK = 'keel:term-ack';

/** Output sent but not yet drawn above which the shell is paused, and below which it resumes. */
export const TERM_HIGH_WATER = 256_000;
export const TERM_LOW_WATER = 32_000;

/** A link the owner clicked in the terminal (invoke): the main part judges it and shows its address before anything opens. */
export const TERM_LINK = 'keel:term-link';

/** The most characters one input send carries (a paste larger than this is refused, not cut). */
export const TERM_INPUT_CAP = 65_536;

/** A terminal's size bounds, in cells. */
export const TERM_COLS = Object.freeze({ min: 2, max: 1000 });
export const TERM_ROWS = Object.freeze({ min: 1, max: 500 });

/** A run terminal's header: its command (or line), its folder and its state ("running", "ended, exit 0", ...), to its own view only. */
export const TERM_HEAD = 'keel:term-head';

/** A run terminal's header as plain data. */
export interface TermHead {
  label: string;
  folder: string;
  state: string;
}

/** A run view's Close: the owner closes it (the file and the record stay); only a run view may send it. */
export const TERM_CLOSE = 'keel:term-close';
