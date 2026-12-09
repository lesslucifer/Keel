// E-APPBUILD.W9 review round 1, finding 1: the sign-off's own run kinds live once (shared/run.ts), so a kind added
// there is not filtered out by a private copy in the window or the main part. This is an app-stage unit test, run by
// keel check: it scans the sites that mean "a sign-off's own runs", the way run-identity.test.ts scans for the
// action code's cap.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SCREEN_KINDS } from '../../src/main/history/record.ts';
import { SIGN_RUN_KINDS, isSignRun } from '../../src/shared/run.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

test('the sign-off run kinds are one shared list: sign, waive, waive-confirm, accept', () => {
  assert.deepEqual([...SIGN_RUN_KINDS], ['sign', 'waive', 'waive-confirm', 'accept']);
  for (const kind of SIGN_RUN_KINDS) assert.equal(isSignRun(kind), true, kind);
  for (const kind of ['merge', 'push', 'commit', 'keel', 'run', 'line'] as const) assert.equal(isSignRun(kind), false, kind);
});

test('history/record.ts\'s SCREEN_KINDS is a different set: what a history screen lists, never the sign-off\'s own runs', () => {
  // The two lists overlap in the sign-off's four but differ in meaning: SCREEN_KINDS adds merge, push and commit
  // (every run a screen can show), so that site must not take the sign-off's list and this one must not take it.
  assert.deepEqual(SCREEN_KINDS, ['sign', 'waive', 'waive-confirm', 'accept', 'merge', 'push', 'commit']);
  assert.ok(!SIGN_RUN_KINDS.has('merge') && !SIGN_RUN_KINDS.has('push') && !SIGN_RUN_KINDS.has('commit'));
});

test('every site that means "the sign-off\'s own run kinds" takes the shared list, never a private copy', () => {
  // The window's button matcher (acts.ts), and the main part's two sites that give a sign-off and its steps no
  // time limit (run.ts's limitMin and terminal/views.ts's default). Each spells its own four today; one list.
  const sites = ['src/window/acts.ts', 'src/main/run/run.ts', 'src/main/terminal/views.ts'];
  const privateSet = /new Set(?:<[^>]*>)?\(\s*\[[^\]]*'sign'[^\]]*'waive'[^\]]*'waive-confirm'[^\]]*'accept'/s;
  const privateChain = /'sign'[^;\n]{0,80}'waive'[^;\n]{0,80}'waive-confirm'[^;\n]{0,80}'accept'/;
  for (const site of sites) {
    const src = readFileSync(path.join(APP, site), 'utf8');
    assert.doesNotMatch(src, privateSet, `${site} keeps its own set of the sign-off run kinds`);
    assert.doesNotMatch(src, privateChain, `${site} keeps its own list of the sign-off run kinds`);
    assert.match(src, /\bisSignRun\b|\bSIGN_RUN_KINDS\b/, `${site} does not take the shared sign-off run kinds`);
  }
});
