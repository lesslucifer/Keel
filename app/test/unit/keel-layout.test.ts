// Where the app looks in the Keel folder (src/main/keel-layout.ts): one table, joined the same way by every reader. That the table is
// the folder `keel bundle write` writes is held in the other direction by tests/suite/claude.rs, against a real bundle.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KEEL_LAYOUT, keelPath } from '../../src/main/keel-layout.ts';
import { keelCandidates } from '../../src/main/keel-folder.ts';
import { routerArgs } from '../../src/main/router/args.ts';

test('every layout key is a relative path in / form under the folder', () => {
  assert.deepEqual(KEEL_LAYOUT, { bin: 'bin/keel', plugin: 'plugin', routerSettings: 'settings/router.json', agents: 'settings/agents.json' });
  for (const k of Object.keys(KEEL_LAYOUT) as Array<keyof typeof KEEL_LAYOUT>) assert.equal(keelPath('/K', k), `/K/${KEEL_LAYOUT[k]}`);
});

test('the app\'s readers name the folder\'s files only through the layout', () => {
  assert.equal(keelCandidates('/K', '/h')[0], keelPath('/K', 'bin'));
  const argv = routerArgs(undefined, { folder: '/K', bin: '/K/bin/keel', agents: 'A' });
  assert.equal(argv[argv.indexOf('--plugin-dir') + 1], keelPath('/K', 'plugin'));
  assert.equal(argv[argv.indexOf('--settings') + 1], keelPath('/K', 'routerSettings'));
  assert.equal(argv[argv.indexOf('--agents') + 1], 'A');
});
