// B1 (the owner's ruling of 2026-12-01): which program runs the router's host. Packaged: the Node Keel ships, never
// Keel's own binary (its RunAsNode fuse is off); unpackaged: KEEL_APP_NODE, else the PATH's node. And the build's
// pin: the shipped Node is copied only when its sha256 and version are the pinned ones, for an arch it holds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { BUNDLED_NODE, hostProgram, hostScript } from '../../src/main/router/host-program.ts';
import { NODE_PIN, NODE_RUNTIME_DIR, NODE_RUNTIME_NAME, prepareNodeRuntime } from '../../src/build/node-runtime.ts';
import { NODE_ENTITLEMENTS, perFileSign, signOptions } from '../../src/build/package-options.ts';
import { tempDir } from '../support/fs.ts';

const EXEC = process.execPath;
const RES = '/Applications/Keel.app/Contents/Resources';
const has = (...files: string[]) => (f: string): boolean => files.includes(f);

test('packaged: the host runs on the Node Keel ships, never on Keel\'s own binary, whatever KEEL_APP_NODE or the PATH say', () => {
  const p = { packaged: true, resourcesPath: RES, env: { KEEL_APP_NODE: '/opt/node' }, pathEntries: ['/usr/local/bin'], executable: has(`${RES}/node`, '/opt/node', '/usr/local/bin/node', EXEC) };
  assert.equal(hostProgram(p), `${RES}/node`);
  assert.notEqual(hostProgram(p), EXEC);
  assert.deepEqual(hostProgram({ ...p, executable: has('/opt/node', EXEC) }), { why: `Keel's own Node is missing (${RES}/node): reinstall Keel` });
});

test('unpackaged: KEEL_APP_NODE when it is an executable absolute path, else the first node on the PATH; else why', () => {
  const p = { packaged: false, resourcesPath: '/x', env: {}, pathEntries: ['relative/bin', '/usr/bin', '/usr/local/bin', '/opt/homebrew/bin'], executable: has('/usr/local/bin/node', '/opt/homebrew/bin/node', '/opt/node') };
  assert.equal(hostProgram(p), '/usr/local/bin/node');
  assert.equal(hostProgram({ ...p, env: { KEEL_APP_NODE: '/opt/node' } }), '/opt/node');
  assert.match((hostProgram({ ...p, env: { KEEL_APP_NODE: 'node' } }) as { why: string }).why, /KEEL_APP_NODE/);
  assert.match((hostProgram({ ...p, pathEntries: ['/usr/bin'] }) as { why: string }).why, /no node on the PATH/);
  for (const env of [{}, { KEEL_APP_NODE: EXEC }]) assert.notEqual(hostProgram({ ...p, env, executable: has(EXEC) }), path.join('/usr/bin', 'node'));
});

test('the build copies the pinned Node only: its sha256, its version and an arch it holds; thinned to that arch, executable', (t) => {
  const dir = tempDir(t, 'node-runtime');
  const source = path.join(dir, 'node-src');
  writeFileSync(source, 'a fake node');
  const pin = { version: 'v24.18.0', sha256: createHash('sha256').update('a fake node').digest('hex'), source, archs: ['arm64', 'x64'] };
  const thinned: string[] = [];
  const parts = { version: () => 'v24.18.0\n', thin: (from: string, arch: string, to: string) => (thinned.push(arch), writeFileSync(to, readFileSync(from))) };
  const out = prepareNodeRuntime(dir, 'arm64', source, pin, parts);
  assert.equal(out, path.join(dir, NODE_RUNTIME_DIR, 'node'));
  assert.deepEqual(thinned, ['arm64']);
  assert.equal(statSync(out).mode & 0o777, 0o755);
  prepareNodeRuntime(dir, 'x64', source, pin, parts);
  assert.deepEqual(thinned, ['arm64', 'x86_64']);
  assert.throws(() => prepareNodeRuntime(dir, 'arm64', source, { ...pin, sha256: '0'.repeat(64) }, parts), /is not the pinned Node: sha256/);
  assert.throws(() => prepareNodeRuntime(dir, 'arm64', source, pin, { ...parts, version: () => 'v22.0.0' }), /says v22\.0\.0, pinned v24\.18\.0/);
  assert.throws(() => prepareNodeRuntime(dir, 'ia32', source, pin, parts), /not ia32/);
  rmSync(path.join(dir, NODE_RUNTIME_DIR), { recursive: true, force: true });
  assert.throws(() => prepareNodeRuntime(dir, 'arm64', source, { ...pin, sha256: '0'.repeat(64) }, parts));
  assert.equal(existsSync(path.join(dir, NODE_RUNTIME_DIR, 'node')), false, 'a refused source leaves no copy');
});

test('the pin: an official Node version, a sha256, the installer\'s path, both Mac arches', () => {
  assert.match(NODE_PIN.version, /^v\d+\.\d+\.\d+$/);
  assert.match(NODE_PIN.sha256, /^[0-9a-f]{64}$/);
  assert.equal(NODE_PIN.source, '/usr/local/bin/node');
  assert.deepEqual([...NODE_PIN.archs], ['arm64', 'x64']);
  assert.equal(BUNDLED_NODE, NODE_RUNTIME_NAME, 'the app looks for the file the build ships');
});

test('the signer signs the shipped Node with the hardened runtime and its two entitlements, never get-task-allow', () => {
  const named = signOptions({ KEEL_SIGN_IDENTITY: 'Developer ID Application: Owner (TEAM)' });
  const node = perFileSign('/out/Keel-darwin-arm64/Keel.app/Contents/Resources/node', named);
  assert.deepEqual(node, { hardenedRuntime: true, entitlements: [...NODE_ENTITLEMENTS] });
  assert.ok(!NODE_ENTITLEMENTS.includes('com.apple.security.get-task-allow'));
  assert.deepEqual(perFileSign('/out/Keel-darwin-arm64/Keel.app/Contents/Resources/other', named), { hardenedRuntime: true });
});

test('Start with no node to run the host says why and starts nothing', async (t) => {
  const { RouterApp } = await import('../../src/main/router/app.ts');
  const checkout = tempDir(t, 'no-node');
  const app = new RouterApp({ appDir: tempDir(t, 'no-node-app'), claude: async () => '/bin/claude', env: () => ({}), hostCommand: () => ({ why: 'no node on the PATH' }), confirm: async () => false, listen: 'tcp', startOf: () => null, ps: () => '', cwdOf: () => null });
  assert.deepEqual(await app.start(checkout), { done: false, why: 'no node on the PATH' });
});

test('the host\'s bundle: packaged, the copy unpacked beside app.asar (a plain Node cannot read inside an asar); unpackaged, the build\'s own', () => {
  const asar = '/Applications/Keel.app/Contents/Resources/app.asar/.vite/build';
  assert.equal(hostScript(asar, true), '/Applications/Keel.app/Contents/Resources/app.asar.unpacked/.vite/build/router-host.cjs');
  assert.equal(hostScript('/w/app/.vite/build', false), '/w/app/.vite/build/router-host.cjs');
});
