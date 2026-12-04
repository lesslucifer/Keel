import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { CHECKS, PATHS, run } from '../../design/check.js';
import { TAGS } from '../../design/contract.js';
import { PART_FIELDS, SCREEN_FIELDS } from '../../design/docs.js';
import { OWNERS } from '../../design/book.js';
import { book, REPO } from '../support/design-tree.ts';

const noContract = (name: string) => `RED waived  no-contract  ${name}  built before the rule book; its contract comes with the build epic`;
const stateColour = (name: string) => `RED waived  state-colour  ${name}  draws the problem colour, whose owner part comes with the build epic`;

const TODAY = [
  noContract('Badge'),
  noContract('Button'),
  noContract('ItemRow'),
  noContract('Linked'),
  noContract('LiveRow'),
  noContract('Messages'),
  noContract('Path'),
  noContract('Pill'),
  noContract('Row'),
  noContract('RunPanel'),
  noContract('Section'),
  noContract('TextBox'),
  noContract('WorkerLine'),
  'RED waived  no-index  ui/index.ts  screens import parts by file today; the parts index comes with the build epic',
  stateColour('App.tsx'),
  stateColour('screens/History.tsx'),
  stateColour('screens/Items.tsx'),
  stateColour('screens/Projects.tsx'),
  stateColour('screens/UnitScreen.tsx'),
  stateColour('screens/Waits.tsx'),
  stateColour('screens/Workers.tsx'),
  stateColour('ui/LiveRow.tsx'),
  stateColour('ui/Messages.tsx'),
  stateColour('ui/RunPanel.tsx'),
  'RED waived  hand-drawn  screens/History.tsx  4 raw text-action buttons, drawn before the rule book; the text action part comes with the build epic',
  'RED waived  hand-drawn  screens/Nav.tsx  4 raw nav buttons, drawn before the rule book; the nav item part comes with the build epic',
  'RED waived  hand-drawn  screens/Projects.tsx  a raw fold (details), drawn before the rule book; the fold part comes with the build epic',
  'RED waived  hand-drawn  screens/UnitScreen.tsx  a raw fold (details), drawn before the rule book; the fold part comes with the build epic',
  'design: 28 red, 28 waived, 0 open, 0 stale waivers, 0 design docs',
];

test('the real tree gives exactly today\'s 28 waived reds, 0 open and 0 stale', () => {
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

test('--parts on the real tree: no contracted parts, the 13 files with no contract waived', () => {
  const result = run(['--parts'], PATHS);
  assert.equal(result.code, 0);
  const parsed = JSON.parse(result.lines[0] ?? '{}');
  assert.deepEqual(parsed.parts, []);
  assert.deepEqual(parsed.waived, ['Badge', 'Button', 'ItemRow', 'Linked', 'LiveRow', 'Messages', 'Path', 'Pill', 'Row', 'RunPanel', 'Section', 'TextBox', 'WorkerLine']);
});

test('the book and the checker agree on the contract tags, the two field lists, the colour owners and every check', () => {
  assert.deepEqual(book().contractFields, ['summary', ...TAGS.map((tag) => `@${tag}`)]);
  assert.deepEqual(book().screenFields, SCREEN_FIELDS);
  assert.deepEqual(book().partFields, PART_FIELDS);
  assert.deepEqual(book().checks, CHECKS);
  assert.deepEqual(Object.keys(OWNERS), book().colours);
  for (const colour of book().colours) {
    for (const name of OWNERS[colour as keyof typeof OWNERS]) assert.ok(book().colourOwners[colour]?.includes(name), `${name} is not in ${colour}'s owner cell`);
  }
});
