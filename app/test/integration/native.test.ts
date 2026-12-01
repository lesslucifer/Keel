// E-APPSIGN.W5: node-pty packaged into Keel.app (src/build/native.ts, forge.config.ts's packageAfterCopy):
// the runtime files copied into a build folder with spawn-helper executable, on a made install and on the
// app's real node-pty (its pnpm link followed); a missing prebuild fails the package.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { ASAR_UNPACK, PREBUILDS, copyNodePty, executable, shipped } from '../../src/build/native.ts';
import { tempDir } from '../support/fs.ts';

function put(file: string, body = 'x'): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, body);
}

test('shipped: package.json, LICENSE, lib/*.js but tests and maps, the macOS prebuilds only', () => {
  for (const f of ['package.json', 'LICENSE', 'lib/index.js', 'lib/shared/conout.js', 'prebuilds/darwin-arm64/pty.node', 'prebuilds/darwin-x64/spawn-helper']) assert.equal(shipped(f), true, f);
  for (const f of ['lib/index.js.map', 'lib/terminal.test.js', 'prebuilds/win32-x64/pty.node', 'src/unix/pty.cc', 'binding.gyp', 'deps/x/y.c', 'README.md', 'prebuilds/darwin-arm64/sub/x']) assert.equal(shipped(f), false, f);
  assert.deepEqual(PREBUILDS, ['darwin-arm64', 'darwin-x64']);
  assert.equal(ASAR_UNPACK, '{**/node_modules/node-pty/**,**/.vite/build/router-host.cjs}');
});

test('copyNodePty on a made install behind a link: the shipped files land, spawn-helper executable; a missing prebuild fails naming it', (t) => {
  const dir = tempDir(t, 'native');
  const real = path.join(dir, 'store', 'node-pty');
  for (const f of ['package.json', 'LICENSE', 'lib/index.js', 'lib/index.js.map', 'lib/a.test.js', 'src/x.cc', 'prebuilds/win32-x64/pty.node']) put(path.join(real, f));
  for (const a of PREBUILDS) {
    put(path.join(real, 'prebuilds', a, 'pty.node'), `node ${a}`);
    put(path.join(real, 'prebuilds', a, 'spawn-helper'));
    chmodSync(path.join(real, 'prebuilds', a, 'spawn-helper'), 0o644);
  }
  mkdirSync(path.join(dir, 'app', 'node_modules'), { recursive: true });
  symlinkSync(real, path.join(dir, 'app', 'node_modules', 'node-pty'));
  const build = path.join(dir, 'build');
  const files = copyNodePty(path.join(dir, 'app', 'node_modules', 'node-pty'), build);
  assert.deepEqual(files, ['LICENSE', 'lib/index.js', 'package.json', 'prebuilds/darwin-arm64/pty.node', 'prebuilds/darwin-arm64/spawn-helper', 'prebuilds/darwin-x64/pty.node', 'prebuilds/darwin-x64/spawn-helper']);
  const out = path.join(build, 'node_modules', 'node-pty');
  for (const a of PREBUILDS) {
    assert.equal(executable(path.join(out, 'prebuilds', a, 'spawn-helper')), true, a);
    assert.equal(readFileSync(path.join(out, 'prebuilds', a, 'pty.node'), 'utf8'), `node ${a}`);
  }
  assert.equal(existsSync(path.join(out, 'src')), false);
  assert.equal(existsSync(path.join(out, 'prebuilds', 'win32-x64')), false);
  assert.equal(statSync(path.join(real, 'prebuilds', 'darwin-arm64', 'spawn-helper')).mode & 0o111, 0, 'the install itself is not changed');

  const broken = path.join(dir, 'broken');
  put(path.join(broken, 'package.json'));
  put(path.join(broken, 'prebuilds', 'darwin-arm64', 'pty.node'));
  assert.throws(() => copyNodePty(broken, path.join(dir, 'b2')), /has no prebuilds\/darwin-arm64\/spawn-helper/);
});

test('copyNodePty on the app\'s own node-pty: its lib/index.js, both Mac prebuilds and an executable spawn-helper reach the build', (t) => {
  const from = path.dirname(createRequire(import.meta.url).resolve('node-pty/package.json'));
  const build = tempDir(t, 'native-real');
  const files = copyNodePty(from, build);
  const out = path.join(build, 'node_modules', 'node-pty');
  assert.ok(files.includes('lib/index.js') && files.includes('lib/unixTerminal.js'));
  assert.equal(JSON.parse(readFileSync(path.join(out, 'package.json'), 'utf8')).version, '1.1.0');
  for (const a of PREBUILDS) assert.equal(executable(path.join(out, 'prebuilds', a, 'spawn-helper')), true, a);
});
