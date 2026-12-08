// E-APPBUILD.W9 (owner ruling 2026-12-08): the real-Electron e2e runs hidden, by its launch alone, and its worlds seal
// the caller's Keel out and put their own tools on the PATH the app reads from the login shell.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { HIDDEN_ENV, hiddenEnv, shownWindows } from '../../e2e/hidden.ts';
import { sealedEnv } from '../../e2e/sealed-env.ts';
import { PROMPT, writeStartupFiles } from '../../e2e/sign-world.ts';
import { seamsOf } from '../../src/main/alerter/seams.ts';

const E2E = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'e2e');

test('the launch sets KEEL_APP_HIDDEN=1 over whatever the caller passed', () => {
  assert.deepEqual(HIDDEN_ENV, { KEEL_APP_HIDDEN: '1' });
  assert.deepEqual(hiddenEnv({ A: 'b' }), { A: 'b', KEEL_APP_HIDDEN: '1' });
  assert.equal(hiddenEnv({ KEEL_APP_HIDDEN: '0' }).KEEL_APP_HIDDEN, '1');
});

test('the e2e starts Electron in one place, launch.ts, and that launch passes the hidden env', () => {
  const launches = readdirSync(E2E).filter((f) => f.endsWith('.ts') && /electron\.launch\(/.test(readFileSync(path.join(E2E, f), 'utf8')));
  assert.deepEqual(launches, ['launch.ts']);
  assert.match(readFileSync(path.join(E2E, 'launch.ts'), 'utf8'), /electron\.launch\(\{[^}]*env: hiddenEnv\(env\)/);
});

test('a shown window fails the run, naming it; none shown passes', () => {
  assert.equal(shownWindows([]), null);
  assert.equal(shownWindows([false, false]), null);
  assert.match(shownWindows([false, true]) ?? '', /^window 1 was shown on the owner's screen/);
});

test('the hidden seam is read only unpackaged, and only as 1', () => {
  assert.equal(seamsOf({ KEEL_APP_HIDDEN: '1' }, false).hidden, true);
  assert.equal(seamsOf({ KEEL_APP_HIDDEN: '1' }, true).hidden, false);
  for (const v of ['0', 'true', '', ' 1', 'yes']) assert.equal(seamsOf({ KEEL_APP_HIDDEN: v }, false).hidden, false, v);
  assert.equal(seamsOf({}, false).hidden, false);
});

test('the seal drops every caller KEEL_ variable: the owner\'s KEEL_HOME made the app run the installed keel', () => {
  const out = sealedEnv({ KEEL_HOME: '/Applications/Keel.app/Contents/Resources/keel', KEEL_EXCEPT_TOKEN: 'x', KEEL_APP_DIR: '/tmp/k', KEELX: 'kept', PATH: '/usr/bin' }, '/w', () => '/w/bin');
  assert.deepEqual(Object.keys(out).filter((k) => k.startsWith('KEEL')), ['KEELX']);
  assert.equal(out.HOME, '/w');
  assert.equal(out.PATH, '/w/bin');
});

test('the world\'s startup files put its folders first on the login shell\'s PATH and keep its prompt', (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'keel-app-startup-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeStartupFiles(root, ['/w/fake-bin', '/w/git bin']);
  for (const f of ['.zshrc', '.bashrc', '.bash_profile']) assert.equal(readFileSync(path.join(root, f), 'utf8'), `PS1='${PROMPT}'\nexport PATH='/w/fake-bin':'/w/git bin':"$PATH"\n`);
  const said = execFileSync('/bin/sh', ['-c', `. '${path.join(root, '.zshrc')}'; printf %s "$PATH"`], { encoding: 'utf8', env: { PATH: '/usr/bin:/bin' } });
  assert.equal(said, '/w/fake-bin:/w/git bin:/usr/bin:/bin');
});
