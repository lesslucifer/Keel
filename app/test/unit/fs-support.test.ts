// The test support's copied() (app/test/support/fs.ts): a fixture built once per process and copied
// per test. E-CHECKFAST epic review round 1: a build that throws must not leave its half-built seed
// for the next call.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { copied } from '../support/fs.ts';

test('a fixture build that throws is not kept: the next call builds again, from an empty folder', (t) => {
  const tag = `half-built-${process.pid}`;
  assert.throws(() => copied(t, tag, (root) => {
    writeFileSync(path.join(root, 'half'), 'x');
    throw new Error('build failed');
  }), /build failed/);
  let builds = 0;
  const { root, seed } = copied(t, tag, (r) => {
    builds += 1;
    assert.equal(existsSync(path.join(r, 'half')), false, 'the new build starts from an empty folder');
    writeFileSync(path.join(r, 'whole'), 'y');
  });
  assert.equal(builds, 1);
  assert.equal(readFileSync(path.join(root, 'whole'), 'utf8'), 'y');
  assert.equal(existsSync(path.join(root, 'half')), false);
  assert.equal(copied(t, tag, () => assert.fail('built twice')).seed, seed, 'a whole build is kept');
});
