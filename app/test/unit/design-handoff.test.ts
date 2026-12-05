import { test } from 'node:test';
import assert from 'node:assert/strict';
import { account, HANDOFF_CHECKS, parseDeleted, parseNameStatus, readHandoff, surfaceOf } from '../../design/handoff.js';
import type { Design, Handoff } from '../../design/handoff.js';

const A = 'app/src/window/screens/A.tsx';
const B = 'app/src/window/screens/B.tsx';
const C = 'app/src/window/ui/C.tsx';

const change = (status: 'A' | 'M' | 'D', path: string) => ({ status, path });

const design = (over: Partial<Design> = {}): Design => ({
  file: '2026-12-05-w9-design.json',
  path: 'docs/work/2026-12-05-w9-design.json',
  json: { kind: 'screen-design', status: 'ready', builds: [A] },
  retired: false,
  added: true,
  inRange: true,
  ...over,
});

const handoff = (json: unknown, file = '2026-12-05-w9-handoff.json'): Handoff => ({ file, path: `docs/work/${file}`, json });

function run(over: Partial<Parameters<typeof account>[0]> = {}): ReturnType<typeof account> {
  return account({ base: 'b', epicEnd: false, changed: [], designs: [], handoffs: [], contracted: new Set(), ...over });
}

test('surfaceOf reads a .tsx directly in screens/ or ui/ and nothing else', () => {
  assert.equal(surfaceOf('app/src/window/screens/Nav.tsx'), 'screen');
  assert.equal(surfaceOf('app/src/window/ui/Pill.tsx'), 'part');
  for (const path of [
    'app/src/window/ui/index.ts',
    'app/src/window/screens/sub/X.tsx',
    'app/src/window/App.tsx',
    'app/src/window/browser.tsx',
    'app/src/window/fake/parts.tsx',
    'app/test-window/X.tsx',
    'screens/Nav.tsx',
  ]) {
    assert.equal(surfaceOf(path), null, path);
  }
});

test('parseNameStatus reads A, M and D, reads T as M, and skips blank lines and other letters', () => {
  assert.deepEqual(parseNameStatus('A\tp1\nM\tp2\nD\tp3\nT\tp4\n\nX\tp5\n'), [
    { status: 'A', path: 'p1' },
    { status: 'M', path: 'p2' },
    { status: 'D', path: 'p3' },
    { status: 'M', path: 'p4' },
  ]);
});

test('parseDeleted reads each commit and the paths under it, newest first as git prints them', () => {
  const text = 'commit bbb\ndocs/work/x.json\ndocs/work/y.json\ncommit aaa\ndocs/work/z.json\n';
  assert.deepEqual(parseDeleted(text), [
    { sha: 'bbb', path: 'docs/work/x.json' },
    { sha: 'bbb', path: 'docs/work/y.json' },
    { sha: 'aaa', path: 'docs/work/z.json' },
  ]);
});

test('readHandoff keeps a good list and names each bad row, keeping the good rows', () => {
  const good = readHandoff([{ path: A, why: 'a label word' }], 'h.json');
  assert.deepEqual(good.rows, [{ path: A, why: 'a label word' }]);
  assert.deepEqual(good.reds, []);

  assert.deepEqual(readHandoff('nope', 'h.json'), { rows: [], reds: [{ check: 'handoff-row', subject: 'h.json', text: 'not [{path, why}]' }] });
  assert.equal(readHandoff([1], 'h.json').reds[0]?.text, 'not [{path, why}]');
  assert.equal(readHandoff([{ why: 'x' }], 'h.json').reds[0]?.text, 'row 1 has no path');
  assert.equal(readHandoff([{ path: A }], 'h.json').reds[0]?.text, `row 1 (${A}) has no why`);
  assert.equal(readHandoff([{ path: A, why: '  ' }], 'h.json').reds[0]?.text, `row 1 (${A}) has no why`);

  const repeated = readHandoff([{ path: A, why: 'x' }, { path: A, why: 'y' }], 'h.json');
  assert.deepEqual(repeated.rows, [{ path: A, why: 'x' }]);
  assert.deepEqual(repeated.reds, [{ check: 'handoff-row', subject: 'h.json', text: `row 2 repeats ${A}` }]);
});

test('a changed screen with no design doc and no row is handoff-uncovered, code 1', () => {
  const result = run({ changed: [change('M', A)] });
  assert.equal(result.code, 1);
  assert.deepEqual(result.lines, [
    'since b: 1 screen or part files changed, 0 design files',
    `RED  handoff-uncovered  ${A}  ${A} changed, but no ready or built design doc builds it and no hand-off row explains it`,
    'design --since b: 1 red',
  ]);
});

test('a changed screen a ready doc builds is a built-by line, green; a draft doc never covers', () => {
  const built = run({ changed: [change('M', A)], designs: [design()] });
  assert.equal(built.code, 0);
  assert.ok(built.lines.includes(`changed  ${A}  built by 2026-12-05-w9-design.json`), built.lines.join('\n'));
  assert.ok(built.lines.includes('design --since b: green'));

  const draft = run({ changed: [change('M', A)], designs: [design({ json: { kind: 'screen-design', status: 'draft', builds: [A] } })] });
  assert.equal(draft.code, 1);
  assert.equal(draft.reds[0]?.check, 'handoff-uncovered');
});

test('a changed screen one row explains is an explained line, green', () => {
  const result = run({ changed: [change('M', A)], handoffs: [handoff([{ path: A, why: 'a label word' }])] });
  assert.equal(result.code, 0);
  assert.ok(result.lines.includes(`changed  ${A}  explained: a label word`), result.lines.join('\n'));
});

test('a file both built and explained is handoff-row, keep one', () => {
  const result = run({ changed: [change('M', A)], designs: [design()], handoffs: [handoff([{ path: A, why: 'a label word' }])] });
  assert.equal(result.code, 1);
  assert.deepEqual(result.reds.map((red) => [red.check, red.subject, red.text]), [
    ['handoff-row', '2026-12-05-w9-handoff.json', `${A} is built by 2026-12-05-w9-design.json and explained: keep one`],
  ]);
});

test('a screen answered by rows in two hand-off files is handoff-row, one answer per file', () => {
  const result = run({
    changed: [change('M', A)],
    handoffs: [handoff([{ path: A, why: 'a label word' }], 'h1.json'), handoff([{ path: A, why: 'another answer' }], 'h2.json')],
  });
  assert.equal(result.code, 1);
  assert.deepEqual(result.reds.map((red) => [red.check, red.subject, red.text]), [
    ['handoff-row', 'h2.json', `${A} is answered in more than one hand-off file (h1.json, h2.json): one answer per file`],
  ]);
  assert.ok(!result.lines.some((line) => line.includes('explained:')), result.lines.join('\n'));
});

test('a new part is built by a doc and never explained by a row', () => {
  const byDoc = run({ changed: [change('A', C)], designs: [design({ json: { kind: 'screen-design', status: 'ready', builds: [C] } })] });
  assert.equal(byDoc.code, 0);
  assert.ok(byDoc.lines.includes(`new  ${C}  built by 2026-12-05-w9-design.json`), byDoc.lines.join('\n'));

  const byRow = run({ changed: [change('A', C)], handoffs: [handoff([{ path: C, why: 'a reason' }])] });
  assert.equal(byRow.code, 1);
  assert.deepEqual(byRow.reds.map((red) => red.check), ['handoff-new']);
});

test('a deleted screen one row explains is a deleted line, green', () => {
  const result = run({ changed: [change('D', A)], handoffs: [handoff([{ path: A, why: 'folded into B' }])] });
  assert.equal(result.code, 0);
  assert.ok(result.lines.includes(`deleted  ${A}  explained: folded into B`), result.lines.join('\n'));
});

test('a row naming a file the range does not change is handoff-row', () => {
  const result = run({ changed: [change('M', A)], handoffs: [handoff([{ path: A, why: 'a label word' }, { path: B, why: 'a note' }])] });
  assert.equal(result.code, 1);
  assert.deepEqual(result.reds.map((red) => red.text), [`${B} is in the hand-off list, but the range does not change it as a screen or part`]);
});

test('a retired design doc still covers its builds and its design line ends retired', () => {
  const result = run({ changed: [change('M', A)], designs: [design({ retired: true, json: { kind: 'screen-design', status: 'built', builds: [A] } })] });
  assert.equal(result.code, 0);
  assert.ok(result.lines.includes(`changed  ${A}  built by 2026-12-05-w9-design.json`), result.lines.join('\n'));
  assert.ok(result.lines.includes('design  2026-12-05-w9-design.json  screen-design  built  retired'), result.lines.join('\n'));
});

test('a list older than the range is not passed in, so its row explains nothing', () => {
  const result = run({ changed: [change('M', A)] });
  assert.equal(result.code, 1);
  assert.deepEqual(result.reds.map((red) => red.check), ['handoff-uncovered']);
});

test('other changed files are not accounted', () => {
  const result = run({ changed: [change('M', 'app/src/window/browser.tsx'), change('M', 'app/src/window/ui/index.ts')] });
  assert.equal(result.code, 0);
  assert.deepEqual(result.lines, ['since b: 0 screen or part files changed, 0 design files', 'design --since b: green']);
});

const partDesign = (over: { status: string; retired?: boolean; added?: boolean }): Design =>
  design({
    file: '2026-12-05-part-Stop-design.json',
    path: 'docs/work/2026-12-05-part-Stop-design.json',
    json: { kind: 'part-design', name: 'Stop', status: over.status, 'dropped-why': over.status === 'dropped' ? 'Button asks already' : undefined },
    retired: over.retired ?? false,
    added: over.added ?? true,
  });

test('--epic-end: an added part design still ready at the tip is handoff-unbuilt only', () => {
  const result = run({ epicEnd: true, designs: [partDesign({ status: 'ready' })] });
  assert.equal(result.code, 1);
  assert.deepEqual(result.reds.map((red) => [red.check, red.text]), [
    ['handoff-unbuilt', "Stop's part design is ready at the epic's end: build it or drop it with a reason"],
  ]);
  assert.ok(result.lines.at(-1)?.endsWith(': 1 red'));
});

test('--epic-end: a built part design with a contract but still at the tip is handoff-unretired', () => {
  const result = run({ epicEnd: true, designs: [partDesign({ status: 'built' })], contracted: new Set(['Stop']) });
  assert.equal(result.code, 1);
  assert.deepEqual(result.reds.map((red) => red.check), ['handoff-unretired']);
});

test('--epic-end: a built part design with no contract is handoff-unbuilt even when retired', () => {
  const result = run({ epicEnd: true, designs: [partDesign({ status: 'built', retired: true })] });
  assert.equal(result.code, 1);
  assert.deepEqual(result.reds.map((red) => [red.check, red.text]), [
    ['handoff-unbuilt', "Stop's part design is built, but ui/Stop.tsx has no complete contract"],
  ]);
});

test('--epic-end: a part design dropped with a reason and archived is green', () => {
  const result = run({ epicEnd: true, designs: [partDesign({ status: 'dropped', retired: true })] });
  assert.equal(result.code, 0);
  assert.ok(result.lines.includes('design  2026-12-05-part-Stop-design.json  part-design  dropped  retired'), result.lines.join('\n'));
});

test('--epic-end: a screen design doc built and retired is green, and a design the range did not add is not judged', () => {
  const retired = run({ epicEnd: true, designs: [design({ retired: true, json: { kind: 'screen-design', status: 'built', builds: [A] } })] });
  assert.equal(retired.code, 0);
  const old = run({ epicEnd: true, designs: [partDesign({ status: 'ready', added: false })] });
  assert.equal(old.code, 0);
});

test('the reds print in HANDOFF_CHECKS order and the summary names the flag', () => {
  const result = run({ changed: [change('M', A), change('A', C)] });
  assert.deepEqual(result.reds.map((red) => red.check), ['handoff-new', 'handoff-uncovered']);
  assert.deepEqual(HANDOFF_CHECKS.slice(0, 2), ['handoff-new', 'handoff-uncovered']);
  assert.equal(result.lines.at(-1), 'design --since b: 2 red');

  const clean = run({ epicEnd: true });
  assert.equal(clean.lines.at(-1), 'design --since b --epic-end: green');
});
