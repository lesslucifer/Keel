// What the owner types (E-APPSIGN.W3): a commit message or a waiver's reason, into a box that starts empty.
// The one rule the bridge, the main part's line builder and the window's fake bridge all apply. Pure.

import { HIDDEN } from './hidden.ts';

/** The most characters the owner may type into a message or a reason (the contract's TYPED_SLOT_CAP). */
export const TYPED_CAP = 500;

const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
const ONE_HIDDEN = new RegExp(HIDDEN.source, 'u');

/** Why a typed text may not go on a line, or null: empty, too long, broken, a control or hidden character, or a leading '-' (read as an option). */
export function typedWhy(s: unknown, what: string): string | null {
  if (typeof s !== 'string' || s.trim() === '') return `the ${what} is empty: type it`;
  if (s.length > TYPED_CAP) return `the ${what} is longer than ${TYPED_CAP} characters`;
  if (!s.isWellFormed()) return `the ${what} holds a broken character: type it again`;
  if (CONTROL.test(s)) return `the ${what} holds a control character or a line break: type it on one line`;
  if (ONE_HIDDEN.test(s)) return `the ${what} holds a hidden character: type it again`;
  if (s.trimStart().startsWith('-')) return `the ${what} starts with -, which keel or git would read as an option`;
  return null;
}
