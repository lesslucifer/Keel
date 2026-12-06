import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseProjects, mintId, MAX_PROJECTS, PROJECTS_FILE, defaultProjects, commitsConfig } from '../../src/main/projects.ts';
import { seeded } from '../support/seeded.ts';

test('the project list lives in projects.json and starts empty', () => {
  assert.equal(PROJECTS_FILE, 'projects.json');
  assert.deepEqual(defaultProjects(), { version: 1, projects: [] });
});

test('project list parse: version 1, each project an id, an absolute path and a plain name', () => {
  const one = { version: 1, projects: [{ id: 'p0123abcd', path: '/Users/me/Keel', name: 'Keel' }] };
  assert.deepEqual(parseProjects(one), one);
});

test('project list parse refuses a half list: unknown version, extra keys, a bad id, a relative path, a name with a control, repeats', () => {
  const p = { id: 'p0123abcd', path: '/Users/me/Keel', name: 'Keel' };
  const bad: unknown[] = [
    null, [], { version: 2, projects: [] }, { version: 1 }, { version: 1, projects: [], x: 1 }, { version: 1, projects: {} },
    { version: 1, projects: [{ ...p, extra: 1 }] }, { version: 1, projects: [{ ...p, id: 'P0123ABCD' }] }, { version: 1, projects: [{ ...p, path: 'Keel' }] },
    { version: 1, projects: [{ ...p, path: '/a\nb' }] }, { version: 1, projects: [{ ...p, name: 'a\u0007b' }] }, { version: 1, projects: [{ ...p, name: 7 }] },
    { version: 1, projects: [p, { ...p, path: '/x' }] }, { version: 1, projects: [p, { ...p, id: 'p00000000' }] },
    { version: 1, projects: [{ id: 'p0123abcd', path: '/Users/me/Keel' }] }, { version: 1, projects: [null] },
  ];
  for (const v of bad) assert.equal(parseProjects(v), null, JSON.stringify(v));
});

test('E-APPLIST keeps one project', () => {
  assert.equal(MAX_PROJECTS, 1);
});

test('a minted id is p and 8 hex digits, never one already taken', () => {
  const rng = seeded(0x1d07);
  const bytes = (n: number) => Buffer.from(Array.from({ length: n }, () => Math.floor(rng() * 256)));
  const taken: string[] = [];
  for (let i = 0; i < 200; i++) {
    const id = mintId(taken, bytes);
    assert.match(id, /^p[0-9a-f]{8}$/);
    assert.ok(!taken.includes(id));
    taken.push(id);
  }
  let calls = 0;
  const stuck = (n: number) => (calls++ < 3 ? Buffer.alloc(n, 0) : Buffer.alloc(n, 1));
  assert.equal(mintId(['p00000000'], stuck), 'p01010101');
});

test('HEAD commits .keel/config.toml only as a regular file: ls-tree shows mode 100644 or 100755 and a blob, and nothing else', () => {
  const sha1 = 'a'.repeat(40);
  const sha256 = 'b'.repeat(64);
  assert.equal(commitsConfig(`100644 blob ${sha1}\t.keel/config.toml\n`), true);
  assert.equal(commitsConfig(`100755 blob ${sha256}\t.keel/config.toml\n`), true);
  for (const out of [
    '',
    `040000 tree ${sha1}\t.keel/config.toml\n`,
    `120000 blob ${sha1}\t.keel/config.toml\n`,
    `160000 commit ${sha1}\t.keel/config.toml\n`,
    `100644 blob ${sha1}\t.keel/config.tom\n`,
    `100644 blob ${sha1}\t.keel/config.toml`,
    `100644 blob ${sha1}\t.keel/config.toml\n100644 blob ${sha1}\t.keel/config.toml\n`,
    `100644 blob ${'a'.repeat(39)}\t.keel/config.toml\n`,
    `100644 tree ${sha1}\t.keel/config.toml\n`,
  ]) {
    assert.equal(commitsConfig(out), false, JSON.stringify(out));
  }
});

// E-APPBUNDLE.W5: Add project's one step, decided from the facts alone.
import { pinRefusal, setupStep, type SetupFacts } from '../../src/main/projects.ts';
import { SETUP_LINES, COMMANDS } from '../../src/main/commands.ts';

const facts = (f: Partial<SetupFacts> = {}): SetupFacts => ({ committed: true, inTree: true, pinLine: null, hooks: 'keel', ...f });

test('setupStep: no policy anywhere offers keel init; a policy only in the tree says commit it; a pin too new says update; foreign hooks offer the install; else add', () => {
  assert.deepEqual(setupStep(facts({ committed: false, inTree: false })), { step: 'init' });
  assert.deepEqual(setupStep(facts({ committed: false, inTree: true })), { step: 'commit' });
  assert.deepEqual(setupStep(facts({ pinLine: 'keel: refused - this project needs Keel 9.0 or newer' })), { step: 'update', line: 'keel: refused - this project needs Keel 9.0 or newer' });
  assert.deepEqual(setupStep(facts({ hooks: 'other' })), { step: 'hooks' });
  assert.deepEqual(setupStep(facts({ hooks: 'unset' })), { step: 'hooks' }, 'no hooks at all: install them');
  assert.deepEqual(setupStep(facts()), { step: 'add' });
  assert.deepEqual(setupStep(facts({ hooks: 'unknown' })), { step: 'add' }, 'with no keel to run, nothing is offered');
});

test('setupStep: a pin that is too new is judged before the hooks, and an uncommitted policy before everything else', () => {
  assert.equal(setupStep(facts({ pinLine: 'x', hooks: 'other' })).step, 'update');
  assert.equal(setupStep(facts({ committed: false, inTree: true, pinLine: 'x', hooks: 'other' })).step, 'commit');
});

test('the pin refusal is keel\'s own text from "keel: refused" on, with its upgrade line; any other failure or a success is none', () => {
  const said = 'keel: refused - this project needs Keel 0.9 or newer ([keel] requires = "0.9" in .keel/config.toml at HEAD); this keel is 0.2.0, so it ran nothing\n  upgrade: install the newer Keel.app';
  assert.equal(pinRefusal({ code: 1, stdout: '', stderr: `${said}\n` }), said);
  assert.equal(pinRefusal({ code: 1, stdout: '', stderr: `noise\n${said}\n` }), said);
  assert.equal(pinRefusal({ code: 0, stdout: '', stderr: said }), null);
  assert.equal(pinRefusal({ code: 1, stdout: '', stderr: 'keel: no .keel/config.toml\n' }), null);
  assert.equal(pinRefusal({ code: null, stdout: '', stderr: '' }), null);
});

test('the lines the app runs in a project are keel init and keel hooks install, never with -f or --force; the hooks path is read by one fixed git line', () => {
  assert.deepEqual(SETUP_LINES, { init: ['init'], hooks: ['hooks', 'install'] });
  for (const line of Object.values(SETUP_LINES)) assert.ok(!line.some((a) => a === '-f' || a === '--force'));
  assert.deepEqual(COMMANDS['hooks-path']?.slice(2), ['config', '--get', 'core.hooksPath']);
});
