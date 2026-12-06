import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { CHECKS, PATHS, run } from '../../design/check.js';
import { TAGS } from '../../design/contract.js';
import { PART_FIELDS, SCREEN_FIELDS } from '../../design/docs.js';
import { book, REPO } from '../support/design-tree.ts';

// After the E-APPBUILD.W1 reset: no part, no screen, no waiver, so the tree is green with nothing to say.
const TODAY = ['design: 0 red, 0 waived, 0 open, 0 stale waivers, 0 design docs'];

test('the real tree gives exactly no red at all: 0 waived, 0 open and 0 stale', () => {
  const result = run([], PATHS);
  assert.deepEqual(result.lines, TODAY);
  assert.equal(result.code, 0);
});

test('--since HEAD on the real repository changes nothing, so it is green', () => {
  const result = run(['--since', 'HEAD'], PATHS);
  assert.equal(result.code, 0);
  assert.deepEqual(result.lines, ['since HEAD: 0 screen or part files changed, 0 design files', 'design --since HEAD: green']);
});

test('the real CLI spawned from the repository root exits 0 with the summary last', () => {
  const found = spawnSync(process.execPath, ['app/design/check.js'], { cwd: REPO, encoding: 'utf8' });
  assert.equal(found.status, 0, found.stderr);
  assert.equal(found.stdout.trimEnd().split('\n').at(-1), TODAY.at(-1));
});

test('the real CLI spawned from app/ with design/check.js exits 0', () => {
  const found = spawnSync(process.execPath, ['design/check.js'], { cwd: path.join(REPO, 'app'), encoding: 'utf8' });
  assert.equal(found.status, 0, found.stderr);
  assert.equal(found.stdout.trimEnd().split('\n').at(-1), TODAY.at(-1));
});

test('--parts on the real tree: no part and no file waived', () => {
  const result = run(['--parts'], PATHS);
  assert.equal(result.code, 0);
  const parsed = JSON.parse(result.lines[0] ?? '{}');
  assert.deepEqual(parsed.parts, []);
  assert.deepEqual(parsed.waived, []);
});

test('the book and the checker agree on the contract tags, the two field lists, the colour owners and every check', () => {
  assert.deepEqual(book().contractFields, ['summary', ...TAGS.map((tag) => `@${tag}`)]);
  assert.deepEqual(book().screenFields, SCREEN_FIELDS);
  assert.deepEqual(book().partFields, PART_FIELDS);
  assert.deepEqual(book().checks, CHECKS);
  assert.deepEqual(book().colourOwners, {
    set: ['Pill', 'Badge'],
    found: ['Pill', 'Badge'],
    missing: ['Pill', 'Badge'],
    warn: ['Pill'],
    problem: [],
  });
});
