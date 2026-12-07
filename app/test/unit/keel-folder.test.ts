// E-APPBUNDLE.W5: where the Keel folder is, which keel the app runs, and the one link at a packaged start.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { keelCandidates, keelFolder, linkEnv, linkKeel } from '../../src/main/keel-folder.ts';
import { toolState, toolStates } from '../../src/main/tools.ts';
import { defaultSettings } from '../../src/main/settings.ts';
import { program, tempDir } from '../support/fs.ts';

const facts = { packaged: false, resourcesPath: '/Applications/Keel.app/Contents/Resources', env: {}, home: '/Users/o' };

test('the Keel folder is Resources/keel when packaged, KEEL_HOME when set, else ~/.keel/app', () => {
  assert.equal(keelFolder({ ...facts, packaged: true }), '/Applications/Keel.app/Contents/Resources/keel');
  assert.equal(keelFolder({ ...facts, packaged: true, env: { KEEL_HOME: '/tmp/k' } }), '/Applications/Keel.app/Contents/Resources/keel', 'a packaged app ignores KEEL_HOME');
  assert.equal(keelFolder({ ...facts, env: { KEEL_HOME: '/tmp/k' } }), '/tmp/k');
  assert.equal(keelFolder(facts), '/Users/o/.keel/app');
  for (const bad of ['', 'relative/dir']) assert.equal(keelFolder({ ...facts, env: { KEEL_HOME: bad } }), '/Users/o/.keel/app', `KEEL_HOME=${bad}`);
});

test('the keels tried before the PATH: the folder\'s own, then the one keel link keeps in ~/.keel', () => {
  assert.deepEqual(keelCandidates('/f', '/Users/o'), ['/f/bin/keel', '/Users/o/.keel/bin/keel']);
});

test('keel link runs without KEEL_HOME, Electron\'s, Node\'s and npm\'s variables', () => {
  assert.deepEqual(linkEnv({ HOME: '/h', PATH: '/bin', KEEL_HOME: '/x', ELECTRON_RUN_AS_NODE: '1', NODE_OPTIONS: '--x', npm_config_y: '1', GONE: undefined }), { HOME: '/h', PATH: '/bin' });
});

test('keel of the app: a set path wins, then the folder\'s keel, then ~/.keel/bin/keel, then the PATH', async (t) => {
  const root = tempDir(t, 'keel-order');
  const mk = (rel: string) => {
    const dir = path.join(root, path.dirname(rel));
    mkdirSync(dir, { recursive: true });
    return program(path.join(root, rel), '#!/bin/sh\nexit 0\n');
  };
  const set = mk('set/keel');
  const own = mk('folder/bin/keel');
  const linked = mk('home/.keel/bin/keel');
  const onPath = mk('path/keel');
  const first = [own, linked];
  const none = defaultSettings();
  assert.deepEqual(await toolState('keel', { ...none, tools: { keel: set } }, [path.dirname(onPath)], [], first), { path: set, source: 'set', problem: null });
  assert.equal((await toolState('keel', none, [path.dirname(onPath)], [], first)).path, own);
  const noOwn = [path.join(root, 'nowhere/bin/keel'), linked];
  assert.equal((await toolState('keel', none, [path.dirname(onPath)], [], noOwn)).path, linked);
  const noneFirst = [path.join(root, 'nowhere/bin/keel'), path.join(root, 'nowhere2/keel')];
  assert.equal((await toolState('keel', none, [path.dirname(onPath)], [], noneFirst)).path, onPath);
  assert.deepEqual(await toolState('keel', none, [], [], noneFirst), { path: null, source: 'missing', problem: 'not found on the PATH' });
  // Only keel takes the candidates: toolStates hands them to keel alone.
  const all = await toolStates(none, [], [], [own]);
  assert.equal(all.keel.path, own);
  assert.equal(all.git.source, 'missing');
  // A candidate inside a listed project is refused like any tool (a project's own file is never the program the app runs).
  assert.equal((await toolState('keel', none, [], [path.join(root, 'folder')], [own])).path, null);
});

test('a packaged start runs <Resources>/keel/bin/keel link once; an unpackaged one runs nothing', async (t) => {
  const res = tempDir(t, 'link-res');
  const log = path.join(res, 'argv.log');
  mkdirSync(path.join(res, 'keel', 'bin'), { recursive: true });
  program(path.join(res, 'keel', 'bin', 'keel'), `#!/bin/sh\necho "argv=$* KEEL_HOME=\${KEEL_HOME-unset}" >> ${log}\nexit 0\n`);
  const env = { PATH: '/usr/bin:/bin', HOME: res, KEEL_HOME: '/dev/null/never' };
  assert.deepEqual(await linkKeel({ packaged: false, resourcesPath: res, env, home: res }), { ran: false });
  assert.equal(existsSync(log), false);
  assert.deepEqual(await linkKeel({ packaged: true, resourcesPath: res, env, home: res }), { ran: true, ok: true });
  assert.equal(readFileSync(log, 'utf8'), 'argv=link KEEL_HOME=unset\n');
});

test('a link that fails says the first line keel printed; a keel that will not start or is missing says so', async (t) => {
  const res = tempDir(t, 'link-fail');
  mkdirSync(path.join(res, 'keel', 'bin'), { recursive: true });
  const bin = path.join(res, 'keel', 'bin', 'keel');
  const f = { packaged: true, resourcesPath: res, env: { PATH: '/usr/bin:/bin' }, home: res };
  const missing = await linkKeel(f);
  assert.ok(missing.ran && !missing.ok && /did not start/.test(missing.why), JSON.stringify(missing));
  program(bin, '#!/bin/sh\necho "" >&2\necho "keel link: ~/.keel/bin is a folder, not a link" >&2\nexit 1\n');
  assert.deepEqual(await linkKeel(f), { ran: true, ok: false, why: 'keel link: ~/.keel/bin is a folder, not a link' });
  program(bin, '#!/bin/sh\nexit 3\n');
  assert.deepEqual(await linkKeel(f), { ran: true, ok: false, why: 'keel link exited 3 and printed nothing' });
  writeFileSync(path.join(res, 'x'), '');
  chmodSync(bin, 0o644);
  const noexec = await linkKeel(f);
  assert.ok(noexec.ran && !noexec.ok);
});
