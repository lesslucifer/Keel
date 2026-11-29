// E-APPSIGN.W2 review round 1: the one class of hidden characters (shared/hidden.ts), checked over
// every member on the code-changes page (escapeText) and in the window's text (visible()).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HIDDEN, HIDDEN_BUT_LINES, markOf, visible } from '../../src/shared/hidden.ts';
import { escapeText } from '../../src/main/unit/page.ts';

/** Every code point of the class (no surrogate is a code point a string can hold alone). */
function members(): string[] {
  const out: string[] = [];
  const one = new RegExp(HIDDEN.source, 'u');
  for (let c = 0; c <= 0x10ffff; c++) {
    if (c >= 0xd800 && c <= 0xdfff) continue;
    const s = String.fromCodePoint(c);
    if (one.test(s)) out.push(s);
  }
  return out;
}
const ALL = members();

test('the class holds every character the review named, and is a property class (Cc, Cf, default-ignorable, bidi controls, separators)', () => {
  const named = [0x061c, 0x00ad, 0x034f, 0x180e, 0x115f, 0x1160, 0x3164, 0xfe00, 0xfe0f, 0xe0000, 0xe007f, 0x202e, 0x2066, 0x2069, 0x200b, 0x200e, 0xfeff, 0x2028, 0x2029, 0x1b, 0x7f, 0x85];
  const set = new Set(ALL);
  for (const c of named) assert.ok(set.has(String.fromCodePoint(c)), c.toString(16));
  for (let c = 0xfe00; c <= 0xfe0f; c++) assert.ok(set.has(String.fromCodePoint(c)));
  for (let c = 0xe0000; c <= 0xe007f; c++) assert.ok(set.has(String.fromCodePoint(c)));
  assert.ok(ALL.length > 4000, `${ALL.length}`);
  assert.equal(set.has('a'), false);
  assert.equal(set.has(' '), false);
  assert.equal(new RegExp(HIDDEN_BUT_LINES.source, 'u').test('\t\n'), false);
});

test('the page marks every member (tab and newline kept as lines); no member survives', () => {
  const one = new RegExp(HIDDEN.source, 'u');
  for (const c of ALL) {
    const out = escapeText(`a${c}b`);
    if (c === '\t' || c === '\n') assert.equal(out, `a${c}b`);
    else assert.equal(out, `a<span class="mark">${markOf(c)}</span>b`, c.codePointAt(0)?.toString(16));
  }
  assert.equal(one.test(escapeText(ALL.join('')).replace(/[\t\n]/g, '')), false);
});

test('the window\'s visible() marks every member; none survives', () => {
  const one = new RegExp(HIDDEN.source, 'u');
  for (const c of ALL) assert.equal(visible(`a${c}b`), `a${markOf(c)}b`);
  assert.equal(one.test(visible(ALL.join(''))), false);
  assert.equal(visible('x\ny', true), 'x\ny');
  assert.equal(visible('\ud800'), '�');
});
