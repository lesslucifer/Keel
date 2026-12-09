import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { CHECKS, PATHS, run } from '../../design/check.js';
import { TAGS } from '../../design/contract.js';
import { PART_FIELDS, SCREEN_FIELDS } from '../../design/docs.js';
import { book, REPO } from '../support/design-tree.ts';

// After E-APPBUILD.W2: eight parts and no waiver, so the tree is green: 0 red, 0 waived, 0 open, 0 stale, with
// however many design docs are open (the W2 designs are retired at the end, and each later WU has its own).
const GREEN = /^design: 0 red, 0 waived, 0 open, 0 stale waivers, \d+ design docs$/;

test('the real tree gives exactly no red at all: 0 waived, 0 open and 0 stale', () => {
  const result = run([], PATHS);
  assert.equal(result.lines.length, 1);
  assert.match(result.lines[0] ?? '', GREEN);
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
  assert.match(found.stdout.trimEnd().split('\n').at(-1) ?? '', GREEN);
});

test('the real CLI spawned from app/ with design/check.js exits 0', () => {
  const found = spawnSync(process.execPath, ['design/check.js'], { cwd: path.join(REPO, 'app'), encoding: 'utf8' });
  assert.equal(found.status, 0, found.stderr);
  assert.match(found.stdout.trimEnd().split('\n').at(-1) ?? '', GREEN);
});

test('--parts on the real tree: the parts of W2, W3, W4, W5 and W6 so far and no file waived', () => {
  const result = run(['--parts'], PATHS);
  assert.equal(result.code, 0);
  const parsed = JSON.parse(result.lines[0] ?? '{}');
  assert.deepEqual((parsed.parts as { name: string }[]).map((part) => part.name).sort(), ['ActionRow', 'Button', 'Card', 'Fold', 'Graph', 'ItemDetail', 'Link', 'NoticeCard', 'Notices', 'Pill', 'Popup', 'ProblemLine', 'ProjectSwitch', 'RootCard', 'RouterChip', 'Section', 'Splitter', 'StatusPill', 'TerminalTabs', 'TextBox', 'Tile']);
  assert.deepEqual(parsed.waived, []);
});

test('the book and the checker agree on the contract tags, the two field lists, the colour owners and every check', () => {
  assert.deepEqual(book().contractFields, ['summary', ...TAGS.map((tag) => `@${tag}`)]);
  assert.deepEqual(book().screenFields, SCREEN_FIELDS);
  assert.deepEqual(book().partFields, PART_FIELDS);
  assert.deepEqual(book().checks, CHECKS);
  assert.deepEqual(book().colourOwners, {
    set: ['Pill'],
    found: ['Pill'],
    missing: ['Pill'],
    warn: ['Pill'],
    problem: ['ProblemLine'],
  });
});
