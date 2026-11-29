// Guard: the app tests run git's own binary from its --exec-path folder, never macOS's /usr/bin/git
// launcher, which costs about 40 ms per call under a test's temp HOME (E-APPCHECK.W1).
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { gitInExecPath, realGit } from '../support/fs.ts';

test('gitInExecPath() takes the git inside an absolute exec-path folder, and nothing else', () => {
  const has = (p: string) => p === '/x/libexec/git-core/git';
  assert.equal(gitInExecPath('/x/libexec/git-core\n', has), '/x/libexec/git-core/git');
  assert.equal(gitInExecPath('relative/git-core', () => true), undefined);
  assert.equal(gitInExecPath('/y/git-core', has), undefined);
  assert.equal(gitInExecPath('', () => true), undefined);
});

test('realGit() is the git in its own exec-path folder', () => {
  const git = realGit();
  const execPath = execFileSync(git, ['--exec-path'], { encoding: 'utf8' }).trim();
  assert.equal(path.dirname(git), execPath);
  assert.notEqual(git, '/usr/bin/git');
});
