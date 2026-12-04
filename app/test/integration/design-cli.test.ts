import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { run } from '../../design/check.js';
import type { Paths } from '../../design/check.js';
import { book, REPO, tree } from '../support/design-tree.ts';

// Spelled apart, so the guards' import reader does not take a sample for this file's own import.
const FROM = 'from';
const realBook = (): string => readFileSync(path.join(REPO, 'docs', 'decisions', 'app-rules.html'), 'utf8');

function repo(t: { after: (fn: () => void) => void }, files: Record<string, string>): { dir: string; paths: Paths } {
  const dir = tree(t, {
    'app/package.json': JSON.stringify({ dependencies: {}, devDependencies: {} }),
    'docs/decisions/app-rules.html': realBook(),
    'docs/decisions/decisions-index.yaml': '  - id: DEC-97\n  - id: DEC-100\n',
    'app/design/waivers.json': '[]',
    ...files,
  });
  return {
    dir,
    paths: {
      APP: path.join(dir, 'app'),
      REPO: dir,
      UI: path.join(dir, 'app/src/window/ui'),
      WINDOW: path.join(dir, 'app/src/window'),
      WORK: path.join(dir, 'docs/work'),
      BOOK: path.join(dir, 'docs/decisions/app-rules.html'),
      INDEX: path.join(dir, 'docs/decisions/decisions-index.yaml'),
      WAIVERS: path.join(dir, 'app/design/waivers.json'),
    },
  };
}

const bare = (): Record<string, string> => ({
  'app/src/window/ui/Bare.tsx': 'export function Bare() { return null; }\n',
  'app/src/window/ui/index.ts': '',
});

const waiver = (subject: string, reason = 'known'): string => JSON.stringify([{ check: 'no-contract', subject, reason }]);

test('a red with its waiver prints waived, the summary counts it, and the run passes', (t) => {
  const { paths } = repo(t, { ...bare(), 'app/design/waivers.json': waiver('Bare') });
  const result = run([], paths);
  assert.equal(result.code, 0);
  assert.deepEqual(result.lines, [
    'RED waived  no-contract  Bare  known',
    'design: 1 red, 1 waived, 0 open, 0 stale waivers, 0 design docs',
  ]);
});

test('without its waiver the red is open and the run fails', (t) => {
  const { paths } = repo(t, bare());
  const result = run([], paths);
  assert.equal(result.code, 1);
  assert.equal(result.lines[0], 'RED open  no-contract  Bare  Bare has no contract: no /** */ block with @tier');
});

test('a waiver nothing needs is stale and the run fails', (t) => {
  const { paths } = repo(t, { ...bare(), 'app/design/waivers.json': waiver('Ghost') });
  const result = run([], paths);
  assert.equal(result.code, 1);
  assert.ok(result.lines.includes('STALE waiver  no-contract  Ghost  nothing is red here: remove the waiver'));
});

test('a waiver with an empty reason is bad and the run fails', (t) => {
  const { paths } = repo(t, { ...bare(), 'app/design/waivers.json': waiver('Bare', '') });
  const result = run([], paths);
  assert.equal(result.code, 1);
  assert.ok(result.lines.includes('BAD waiver  1  reason is empty'));
});

test('a malformed waivers.json is a BAD waiver red, not a stack trace', (t) => {
  const { paths } = repo(t, { ...bare(), 'app/design/waivers.json': '{"check": ' });
  const result = run([], paths);
  assert.equal(result.code, 1);
  assert.ok(result.lines.includes('BAD waiver  1  waivers.json does not parse'), result.lines.join('\n'));
  assert.equal(result.lines.at(-1), 'design: 1 red, 0 waived, 1 open, 0 stale waivers, 0 design docs');
});

function fullTree(t: { after: (fn: () => void) => void }, extra: Record<string, string>): { dir: string; paths: Paths } {
  const found = book();
  const contract = found.examples.contract;
  const partDesign = JSON.stringify(found.examples.partDesign);
  const leaves = ['Pill', 'Button'].map((name) => `/**\n * ${name} — a test part.\n * @tier T1 — knows nothing of Keel\n * @use a test\n * @avoid nothing — use ${name}\n * @states plain\n * @madeof —\n */\nexport function ${name}() { return null; }\n`);
  return repo(t, {
    'app/src/window/ui/WorkerLine.tsx': `${contract}\nexport function WorkerLine() { return null; }\n`,
    'app/src/window/ui/Pill.tsx': leaves[0] ?? '',
    'app/src/window/ui/Button.tsx': leaves[1] ?? '',
    'app/src/window/ui/index.ts': `export { WorkerLine } ${FROM} './WorkerLine.tsx';\nexport { Pill } ${FROM} './Pill.tsx';\nexport { Button } ${FROM} './Button.tsx';\n`,
    'app/src/window/screens/Workers.tsx': 'export function Workers() { return null; }\n',
    ...extra,
  });
}

test("--doc on the book's screen example with its part design is green", (t) => {
  const found = book();
  const { dir, paths } = fullTree(t, {
    'docs/work/2026-12-04-workers-design.json': JSON.stringify(found.examples.screenDesign),
    'docs/work/2026-12-04-part-ConfirmButton-design.json': JSON.stringify(found.examples.partDesign),
    'app/src/window/ui/ConfirmButton.tsx': 'export function ConfirmButton() { return null; }\n',
  });
  const file = path.join(dir, 'docs/work/2026-12-04-workers-design.json');
  const result = run(['--doc', file], paths);
  assert.equal(result.code, 0, result.lines.join('\n'));
  assert.deepEqual(result.lines, [`design --doc: ${file} green`]);
});

test('--doc names the gap when the words list is dropped', (t) => {
  const found = book();
  const doc = JSON.parse(JSON.stringify(found.examples.screenDesign));
  delete doc.words;
  const { dir, paths } = fullTree(t, {
    'docs/work/2026-12-04-workers-design.json': JSON.stringify(doc),
    'docs/work/2026-12-04-part-ConfirmButton-design.json': JSON.stringify(found.examples.partDesign),
    'app/src/window/ui/ConfirmButton.tsx': 'export function ConfirmButton() { return null; }\n',
  });
  const file = path.join(dir, 'docs/work/2026-12-04-workers-design.json');
  const result = run(['--doc', file], paths);
  assert.equal(result.code, 1);
  assert.deepEqual(result.lines, [`RED  doc-field  ${file}  words is missing`, `design --doc: ${file} 1 red`]);
});

test('--doc checks a draft fully; the plain run skips it', (t) => {
  const { dir, paths } = fullTree(t, {
    'docs/work/2026-12-04-draft-design.json': JSON.stringify({ kind: 'screen-design', status: 'draft' }),
  });
  const file = path.join(dir, 'docs/work/2026-12-04-draft-design.json');
  const doc = run(['--doc', file], paths);
  assert.equal(doc.code, 1);
  assert.ok(doc.lines.some((line) => line.startsWith('RED  doc-field')));
  const plain = run([], paths);
  assert.ok(plain.lines.at(-1)?.endsWith('0 design docs'), plain.lines.at(-1));
});

test('--retire refuses while the proposed part is unbuilt, then passes with both kept lines and DEC-97', (t) => {
  const found = book();
  const screen = JSON.parse(JSON.stringify(found.examples.screenDesign));
  screen.decisions[0].kept = 'DEC-97';
  const design = JSON.parse(JSON.stringify(found.examples.partDesign));
  design.forks[0].kept = '@avoid of ConfirmButton';
  const { dir, paths } = fullTree(t, {
    'docs/work/2026-12-04-workers-design.json': JSON.stringify(screen),
    'docs/work/2026-12-04-part-ConfirmButton-design.json': JSON.stringify(design),
  });
  const file = path.join(dir, 'docs/work/2026-12-04-workers-design.json');

  const refused = run(['--retire', file], paths);
  assert.equal(refused.code, 1);
  assert.ok(refused.lines.some((line) => line.includes('retire-unbuilt')), refused.lines.join('\n'));

  const contract = path.join(dir, 'app/src/window/ui/ConfirmButton.tsx');
  const text = `/**\n * ConfirmButton — a button that asks once before an act that cannot be undone.\n * @tier T1 — knows nothing of Keel\n * @use an act that cannot be undone\n * @avoid an act that can be undone — use Button\n * @states idle · asking\n * @madeof Button\n */\nexport function ConfirmButton() { return null; }\n`;
  writeFileSync(contract, text);

  const passed = run(['--retire', file], paths);
  assert.equal(passed.code, 0, passed.lines.join('\n'));
  assert.ok(passed.lines.includes(`design --retire: ${file} may retire`));
  assert.equal(passed.lines.filter((line) => line.startsWith('archive  ')).length, 2);
});

test('--parts prints the parts list as one JSON line', (t) => {
  const { paths } = repo(t, {
    'app/src/window/ui/Box.tsx': '/**\n * Box — a box.\n * @tier T1 — knows nothing\n * @use a box\n * @avoid nothing — use Box\n * @states plain\n * @madeof —\n */\nexport function Box() { return null; }\n',
    'app/src/window/ui/Card.tsx': '/**\n * Card — a card.\n * @tier T2 — a Keel part\n * @use a card\n * @avoid nothing — use Box\n * @states plain\n * @madeof Box\n */\nexport function Card() { return null; }\n',
    'app/src/window/ui/index.ts': `export { Box } ${FROM} './Box.tsx';\nexport { Card } ${FROM} './Card.tsx';\n`,
  });
  const result = run(['--parts'], paths);
  assert.equal(result.code, 0);
  const parsed = JSON.parse(result.lines[0] ?? '{}');
  assert.deepEqual(parsed.parts.map((part: { name: string }) => part.name), ['Box', 'Card']);
  assert.deepEqual(parsed.waived, []);
});

test('an unknown flag is a usage error', (t) => {
  const { paths } = repo(t, {});
  const result = run(['--bogus'], paths);
  assert.equal(result.code, 2);
  assert.deepEqual(result.stderr, ['usage: design [--doc <file> | --retire <file> | --parts | --since <base> [--epic-end]]']);
});

test('--epic-end without --since, and --since without a base, are usage errors', (t) => {
  const { paths } = repo(t, {});
  for (const argv of [['--epic-end'], ['--since'], ['--since', 'main', '--epic-end', 'extra']]) {
    const result = run(argv, paths);
    assert.equal(result.code, 2, argv.join(' '));
    assert.deepEqual(result.stderr, ['usage: design [--doc <file> | --retire <file> | --parts | --since <base> [--epic-end]]']);
  }
});

test('a book missing its colours table is a BAD book, exit 1', (t) => {
  const broken = realBook().replace(/<table data-c="colours-table">[\s\S]*?<\/table>/, '');
  const { paths } = repo(t, { 'docs/decisions/app-rules.html': broken });
  const result = run([], paths);
  assert.equal(result.code, 1);
  assert.deepEqual(result.lines, ['BAD book colours-table not found in the rule book']);
});

test('a book table with an empty tbody is a BAD book, exit 1, so its checks cannot run on nothing', (t) => {
  const empty = realBook().replace(/(<table data-c="colours-table">[\s\S]*?<tbody>)[\s\S]*?(<\/tbody>)/, '$1$2');
  const { paths } = repo(t, { 'docs/decisions/app-rules.html': empty });
  const result = run([], paths);
  assert.equal(result.code, 1);
  assert.deepEqual(result.lines, ['BAD book colours-table has no rows in the rule book']);
});

test('a design JSON holding null is a doc-field red, not a crash', (t) => {
  const { paths } = repo(t, { 'docs/work/2026-12-04-null-design.json': 'null' });
  const result = run([], paths);
  assert.equal(result.code, 1);
  assert.ok(result.lines.includes('RED open  doc-field  2026-12-04-null-design.json  does not parse'), result.lines.join('\n'));
});

test('--doc on a null design JSON is a doc-field red, not a crash', (t) => {
  const { dir, paths } = repo(t, { 'docs/work/2026-12-04-null-design.json': 'null' });
  const file = path.join(dir, 'docs/work/2026-12-04-null-design.json');
  const result = run(['--doc', file], paths);
  assert.equal(result.code, 1);
  assert.deepEqual(result.lines, [`RED  doc-field  ${file}  does not parse`, `design --doc: ${file} 1 red`]);
});
