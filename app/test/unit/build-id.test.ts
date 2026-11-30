// E-APPSIGN.W5: the build id the window's footer shows (src/build/build-id.ts), on an injected git and on a real repository.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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

test('review round 1: an untracked file the build may use marks the id "+ changes" (a real repository)', (t) => {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'keel-build-id-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@x.invalid', '-c', 'commit.gpgsign=false', ...a], { cwd: dir, encoding: 'utf8', env: { PATH: '/usr/bin:/bin', HOME: dir, GIT_CONFIG_NOSYSTEM: '1' } });
  git('init', '-q', '-b', 'main');
  writeFileSync(path.join(dir, 'a'), 'a\n');
  git('add', 'a');
  git('commit', '-q', '-m', 'a');
  assert.match(buildId(dir), /^main @ [0-9a-f]{8}$/);
  writeFileSync(path.join(dir, 'new.ts'), 'export {};\n');
  assert.match(buildId(dir), /^main @ [0-9a-f]{8} \+ changes$/);
});
