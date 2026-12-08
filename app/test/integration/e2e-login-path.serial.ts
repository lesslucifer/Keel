// E-APPBUILD.W9: the e2e worlds as the app reads them at its start (the owner's run of 2026-12-08). The app takes its
// PATH from the login shell with the world's HOME (login-path.ts) and picks keel, git and claude there (tools.ts): the
// worlds' startup files put their own tools first, the live world's fake claude among them, and its Keel folder holds
// the persona file Start router reads. The work world's facts run writes the busy worker's session Attach types.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { readLoginPath } from '../../src/main/login-path.ts';
import { toolStates } from '../../src/main/tools.ts';
import { defaultSettings } from '../../src/main/settings.ts';
import { keelCandidates, keelFolder } from '../../src/main/keel-folder.ts';
import { keelPath } from '../../src/main/keel-layout.ts';
import { makeSignWorld, FIXTURE_AGENTS } from '../../e2e/sign-world.ts';
import { makeLiveWorld } from '../../e2e/applive-world.ts';
import { makeWorkWorld, BUSY } from '../../e2e/appwork-world.ts';
import { withStore } from '../support/router.ts';

/** The tools the app would choose in `root`'s world, read as index.ts reads them (unpackaged, no settings). */
async function chosen(root: string, project: string) {
  const loginPath = await readLoginPath({ source: { HOME: root } });
  assert.equal(loginPath.source, 'login-shell', loginPath.reason ?? '');
  const folder = keelFolder({ packaged: false, resourcesPath: '/nowhere', env: {}, home: root });
  return { folder, tools: await toolStates(defaultSettings(), loginPath.entries, [project], keelCandidates(folder, root)) };
}

test('the sign world\'s login shell gives the app the world\'s git and keel, never the owner\'s', async (t) => {
  const w = makeSignWorld('login-sign');
  t.after(() => w.close());
  const { tools } = await chosen(w.root, w.project);
  assert.equal(tools.git.path, w.git);
  assert.equal(tools.keel.path, w.keel);
});

test('the live world\'s login shell gives the app its fake claude, and its Keel folder the fixture persona', async (t) => {
  const w = makeLiveWorld('login-live');
  t.after(() => w.close());
  const { folder, tools } = await chosen(w.root, w.project);
  assert.equal(tools.claude.path, w.claude);
  assert.equal(tools.keel.path, w.keel);
  assert.equal(folder, path.join(w.root, '.keel', 'app'));
  assert.deepEqual(JSON.parse(readFileSync(keelPath(folder, 'agents'), 'utf8')), FIXTURE_AGENTS);
});

test('a slow keel waits only before a sign-off and is the keel the app picks', async (t) => {
  const w = makeSignWorld('login-slow');
  t.after(() => w.close());
  w.slowKeel(1);
  const { tools } = await chosen(w.root, w.project);
  assert.equal(tools.keel.path, path.join(w.root, 'slow-keel', 'keel'));
  assert.equal(readFileSync(tools.keel.path as string, 'utf8'), `#!/bin/sh\n[ "$1 $2" = 'mr confirm' ] && sleep 1\nexec '${w.keel}' "$@"\n`);
});

test('the work world\'s facts run writes the busy worker\'s session, which Attach types', (t) => {
  const w = makeWorkWorld('login-work');
  t.after(() => w.close());
  w.seedWork();
  const values = withStore(w.project, (db) => JSON.parse((db.prepare('SELECT "values" FROM router_state').get() as { values: string }).values) as Record<string, { session?: string }>);
  assert.equal(values[`worker/${BUSY.name}`]?.session, BUSY.session);
});
