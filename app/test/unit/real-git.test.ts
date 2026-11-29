// Guard: the app tests run git's own binary from its --exec-path folder, never macOS's /usr/bin/git
// launcher, which costs about 40 ms per call under a test's temp HOME (E-APPCHECK.W1).
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gitInExecPath, realGit } from '../support/fs.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** Every .ts file under app/test and app/e2e, as a path relative to app/. */
function testSources(): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(path.join(APP, dir), { withFileTypes: true })) {
      const rel = path.join(dir, e.name);
      if (e.isDirectory()) walk(rel);
      else if (e.name.endsWith('.ts')) out.push(rel);
    }
  };
  walk('test');
  walk('e2e');
  return out;
}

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

test('no app test or e2e world takes git from PATH: each goes through realGit()', () => {
  const fromPath = /onPath\(\s*['"]git['"]/;
  const found = testSources().filter((f) => fromPath.test(readFileSync(path.join(APP, f), 'utf8')));
  assert.deepEqual(found, [], `git found on PATH (macOS's launcher) instead of realGit() in: ${found.join(', ')}`);
});
