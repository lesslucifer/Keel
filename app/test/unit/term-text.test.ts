// The e2e's check before Return (app/e2e/term-text.ts, E-APPLIVE.W4): the shell's line holds the typed line
// alone. The screens are the owner's runs of 2026-12-01, as Keel's terminal drew them (trailing blanks cut).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lineAloneIn, screenEnd } from '../../e2e/term-text.ts';

const PROMPT = 'e2e-ready$ ';
const LINE = 'touch review-ran.txt';
const PAD = ' '.repeat(80);

test('the line typed after the prompt, the cursor cell and the empty rows below: alone', () => {
  assert.equal(lineAloneIn([`${PROMPT}${LINE}${PAD}`, '', '', ''], PROMPT, LINE), true);
  assert.equal(lineAloneIn([`${PROMPT}${LINE} `], PROMPT, LINE), true);
});

test('the line\'s own echo before the prompt (typed while the shell still started), then the prompt and the line: alone', () => {
  assert.equal(lineAloneIn([`${LINE}%${PAD}`, `${PROMPT}${LINE}`, ''], PROMPT, LINE), true);
});

test('run 4: a key before the line and one after it (" " and "@"): not alone', () => {
  assert.equal(lineAloneIn([` ${LINE}%${PAD}`, `${PROMPT} ${LINE}@`, ''], PROMPT, LINE), false);
});

test('run 2: keys before and after it ("u", "de"): not alone; nor a key after it only, nor the line missing', () => {
  assert.equal(lineAloneIn([`u${LINE}%${PAD}`, `${PROMPT}u${LINE}de `, ''], PROMPT, LINE), false);
  assert.equal(lineAloneIn([`${PROMPT}${LINE}x`], PROMPT, LINE), false);
  assert.equal(lineAloneIn([PROMPT, ''], PROMPT, LINE), false);
});

test('a stray space after the line passes, by choice: it reads as the cursor cell and runs the same command', () => {
  assert.equal(lineAloneIn([`${PROMPT}${LINE}  `, ''], PROMPT, LINE), true);
  assert.equal(lineAloneIn([`${PROMPT}${LINE} x`, ''], PROMPT, LINE), false);
});

test('a line longer than a row, wrapped by the terminal, reads whole', () => {
  const line = `pwd > '/private/var/folders/fy/xdktytm16l3b3s06f3n7x5wr0000gp/T/keel-app-e2e-sign-W08liz/terminal-pwd.txt'`;
  const text = `${PROMPT}${line}`;
  assert.equal(screenEnd([text.slice(0, 101), text.slice(101), '']), text);
  assert.equal(lineAloneIn([text.slice(0, 101), text.slice(101), ''], PROMPT, line), true);
});
