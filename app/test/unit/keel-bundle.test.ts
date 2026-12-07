// E-APPBUNDLE.W5: the packaging step that builds keel for the arch and writes the Keel folder into Resources.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { KEEL_BUNDLE_DIR, KEEL_RESOURCE, bundleFolder, bundleSteps, cargoTarget, prepareKeelBundle, type Step } from '../../src/build/keel-bundle.ts';
import { perFileSign, signOptions } from '../../src/build/package-options.ts';
import { tempDir } from '../support/fs.ts';

test('forge arches map to cargo\'s darwin targets, and no other arch is built', () => {
  assert.equal(cargoTarget('arm64'), 'aarch64-apple-darwin');
  assert.equal(cargoTarget('x64'), 'x86_64-apple-darwin');
  assert.throws(() => cargoTarget('ia32'), /not ia32/);
});

test('the step builds release for the target at the repository root, then runs that binary\'s bundle write into app/.keel-bundle/keel', (t) => {
  const repo = tempDir(t, 'bundle-repo');
  const app = path.join(repo, 'app');
  const [build, write] = bundleSteps(app, 'arm64') as [Step, Step];
  assert.deepEqual(build, { file: 'cargo', args: ['build', '--release', '--target', 'aarch64-apple-darwin'], cwd: repo });
  assert.deepEqual(write, { file: path.join(repo, 'target', 'aarch64-apple-darwin', 'release', 'keel'), args: ['bundle', 'write', path.join(app, KEEL_BUNDLE_DIR, KEEL_RESOURCE)], cwd: repo });
  assert.equal(bundleFolder(app), path.join(app, '.keel-bundle', 'keel'));
  assert.equal((bundleSteps(app, 'x64')[1] as Step).file, path.join(repo, 'target', 'x86_64-apple-darwin', 'release', 'keel'));
});

test('prepareKeelBundle runs the two steps in order, clears an old folder first and returns the folder', (t) => {
  const app = path.join(tempDir(t, 'bundle-run'), 'app');
  mkdirSync(path.join(app, KEEL_BUNDLE_DIR, KEEL_RESOURCE), { recursive: true });
  writeFileSync(path.join(app, KEEL_BUNDLE_DIR, KEEL_RESOURCE, 'stale'), 'x');
  const ran: string[] = [];
  const out = prepareKeelBundle(app, 'arm64', { run: (s) => ran.push(`${path.basename(s.file)} ${s.args.join(' ')}`) });
  assert.equal(out, bundleFolder(app));
  assert.deepEqual(ran, ['cargo build --release --target aarch64-apple-darwin', `keel bundle write ${out}`]);
  assert.equal(existsSync(path.join(out, 'stale')), false, 'a file Keel no longer ships never rides along');
});

test('a failed build or a keel that cannot run here stops the packaging with the step named', (t) => {
  const app = path.join(tempDir(t, 'bundle-fail'), 'app');
  assert.throws(() => prepareKeelBundle(app, 'x64', { run: (s) => { if (s.file === 'cargo') throw new Error('exit 101'); } }), /building keel for x64 failed.*rustup target add x86_64-apple-darwin.*exit 101/);
  assert.throws(() => prepareKeelBundle(app, 'x64', { run: (s) => { if (s.file !== 'cargo') throw new Error('Bad CPU type in executable'); } }), /could not write its folder.*must run on this Mac.*Rosetta.*Bad CPU type/);
});

test('the signer signs Resources/keel/bin/keel with the app, forge ships the folder as an extra resource and git ignores the build\'s copy', () => {
  const named = signOptions({ KEEL_SIGN_IDENTITY: 'Developer ID Application: Owner (TEAM)' });
  assert.deepEqual(perFileSign('/out/Keel-darwin-arm64/Keel.app/Contents/Resources/keel/bin/keel', named), { hardenedRuntime: true });
  assert.deepEqual(perFileSign('/out/Keel.app/Contents/Resources/keel/bin/keel', signOptions({})), { hardenedRuntime: false });
  const root = path.join(import.meta.dirname, '..', '..');
  const forge = readFileSync(path.join(root, 'forge.config.ts'), 'utf8');
  assert.match(forge, /extraResource: \[[^\]]*bundleFolder\(appRoot\)\]/);
  assert.match(forge, /prepareKeelBundle\(appRoot, arch\)/);
  assert.ok(readFileSync(path.join(root, '..', '.gitignore'), 'utf8').split('\n').includes('app/.keel-bundle/'));
});
