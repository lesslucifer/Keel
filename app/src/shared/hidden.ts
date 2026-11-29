// The characters a worker's text may not show as themselves (E-APPSIGN.W2 review round 1): the one
// definition both surfaces use - the code-changes page (main/unit/page.ts) and the window's screens
// (window/ui/Shown via visible()). A principled class, not a hand list: every control (Cc), every
// format character (Cf: bidi marks and isolates, soft hyphen, the Arabic letter mark, tags), every
// default-ignorable code point (zero-width characters, the Hangul fillers, variation selectors, the
// combining grapheme joiner) and every bidi control, and the line and paragraph separators. Each could
// hide text, reorder a line or make two paths look alike. Tab and newline are kept where text keeps
// lines (keepLines). Pure: no import.

/** Every hidden character, tab and newline included. */
export const HIDDEN = /[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\p{Bidi_Control}\p{Zl}\p{Zp}]/gu;

/** The same class without tab and newline, for text that keeps its lines (a diff). */
export const HIDDEN_BUT_LINES = /(?![\t\n])[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\p{Bidi_Control}\p{Zl}\p{Zp}]/gu;

/** Whether `s` holds a hidden character (tab and newline included); stateless, unlike HIDDEN's /g. */
export function hasHidden(s: string): boolean {
  return new RegExp(HIDDEN.source, 'u').test(s);
}

/** A hidden character's visible mark: \u{202e}. */
export function markOf(c: string): string {
  return `\\u{${(c.codePointAt(0) as number).toString(16)}}`;
}

/** `s` with each hidden character (tab and newline too unless `keepLines`) as its visible mark, lone surrogates replaced. */
export function visible(s: string, keepLines = false): string {
  return String(s).toWellFormed().replace(keepLines ? HIDDEN_BUT_LINES : HIDDEN, markOf);
}
