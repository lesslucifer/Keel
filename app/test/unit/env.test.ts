// The one environment rule for the children the app starts (review finding 12): Electron's, NODE_OPTIONS and npm's variables stay
// out, whatever the child, and the three places that build a child's environment all go through it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { childEnv } from '../../src/main/env.ts';
import { linkEnv } from '../../src/main/keel-folder.ts';
import { routerEnv } from '../../src/main/router/args.ts';
import { shellEnv } from '../../src/main/terminal/host.ts';

const BASE = { PATH: '/usr/bin', HOME: '/h', KEEL_HOME: '/k', ELECTRON_RUN_AS_NODE: '1', ELECTRON_FOO: 'x', NODE_OPTIONS: '--x', npm_config_cache: '/c', npm_lifecycle_event: 'e', UNSET: undefined, npmish: 'kept' };

test('childEnv leaves out undefined values, ELECTRON_*, NODE_OPTIONS and npm_*, and any name the caller adds', () => {
  assert.deepEqual(childEnv(BASE), { PATH: '/usr/bin', HOME: '/h', KEEL_HOME: '/k', npmish: 'kept' });
  assert.deepEqual(childEnv(BASE, ['KEEL_HOME', 'HOME']), { PATH: '/usr/bin', npmish: 'kept' });
});

test('the link, the router and the terminal take their environment through childEnv: a variable it drops is dropped by all three', () => {
  const dropped = ['ELECTRON_RUN_AS_NODE', 'ELECTRON_FOO', 'NODE_OPTIONS', 'npm_config_cache', 'npm_lifecycle_event', 'UNSET'];
  const out = [linkEnv(BASE), routerEnv(BASE), shellEnv(BASE, [])];
  for (const env of out) for (const k of dropped) assert.equal(k in env, false, `${k} reached a child`);
  assert.equal('KEEL_HOME' in out[0]!, false, 'the link runs from its own folder');
  assert.equal(out[1]!.HOME, '/h');
});

test('no main-process file but env.ts spells the scrub: the rule is written once', () => {
  const root = path.join(import.meta.dirname, '..', '..', 'src', 'main');
  const files: string[] = [];
  const walk = (d: string): void => {
    for (const n of readdirSync(d)) {
      const p = path.join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else if (p.endsWith('.ts')) files.push(p);
    }
  };
  walk(root);
  const spells = files.filter((f) => /startsWith\('(ELECTRON_|npm_)'\)|=== 'NODE_OPTIONS'/.test(readFileSync(f, 'utf8'))).map((f) => path.relative(root, f));
  assert.deepEqual(spells, ['env.ts']);
});
