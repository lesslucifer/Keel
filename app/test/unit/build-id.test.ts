// E-APPSIGN.W5: the build id the window's footer shows (src/build/build-id.ts), on an injected git and on a real repository.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildId, type GitRead } from '../../src/build/build-id.ts';

const fake = (answers: Record<string, string | Error>): GitRead => (args) => {
  const a = answers[args[0] as string];
  if (a === undefined || a instanceof Error) throw a ?? new Error('no');
  return a;
};

test('buildId: branch @ commit, "+ changes" for a dirty tree, detached with no branch, unknown when git fails or answers no commit', () => {
  assert.equal(buildId('/x', fake({ 'rev-parse': '36698ece', 'symbolic-ref': 'wu/E-APPSIGN/w5-epic-test', status: '' })), 'wu/E-APPSIGN/w5-epic-test @ 36698ece');
  assert.equal(buildId('/x', fake({ 'rev-parse': '36698ece', 'symbolic-ref': 'main', status: ' M app/src/x.ts' })), 'main @ 36698ece + changes');
  assert.equal(buildId('/x', fake({ 'rev-parse': '36698ece', 'symbolic-ref': new Error('detached'), status: '' })), 'detached @ 36698ece');
  assert.equal(buildId('/x', fake({ 'rev-parse': new Error('not a repo') })), 'unknown');
  assert.equal(buildId('/x', fake({ 'rev-parse': 'garbage\nline', 'symbolic-ref': 'main', status: '' })), 'unknown');
  assert.equal(buildId('/x', fake({ 'rev-parse': '36698ece', 'symbolic-ref': 'a b\u001b', status: '' })), 'a?b? @ 36698ece');
});

test('buildId on this repository: its branch or detached, and an 8-hex commit', () => {
  assert.match(buildId(import.meta.dirname), /^(\S+|detached) @ [0-9a-f]{8}( \+ changes)?$|^unknown$/);
});
