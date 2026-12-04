import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { run } from '../../design/check.js';
import { commit, leaf, paths, repo } from '../support/design-tree.ts';

const A = 'app/src/window/screens/A.tsx';
const B = 'app/src/window/screens/B.tsx';
const C = 'app/src/window/ui/C.tsx';
const DESIGN = 'docs/work/2026-12-05-w9-design.json';
const HANDOFF = 'docs/work/2026-12-05-w9-handoff.json';
const PART = 'docs/work/2026-12-05-part-Stop-design.json';
const USAGE = 'usage: design [--doc <file> | --retire <file> | --parts | --since <base> [--epic-end]]';

const screenText = 'export function A() { return <p>ok</p>; }\n';

const baseFiles = (): Record<string, string> => ({
  [A]: screenText,
  [B]: screenText,
  'app/src/window/ui/Box.tsx': leaf('Box'),
  'docs/work/notes.md': 'the work docs\n',
});

/** A branch cut from main, then the commits of one case. */
function checkout(dir: string, name: string): void {
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'checkout', '-q', '-b', name, 'main'], { cwd: dir });
}

const screenDesign = (status: string, builds: string[]): string => JSON.stringify({ kind: 'screen-design', status, builds });
const partDesign = (over: Record<string, unknown>): string => JSON.stringify({ kind: 'part-design', name: 'Stop', ...over });

test('design --since over one fixture repository, one branch per case', async (t) => {
  const dir = repo(t, baseFiles());
  const at = (...args: string[]) => run(['--since', ...args], paths(dir));

  await t.test('a changed screen with no design doc and no row is handoff-uncovered, exit 1', () => {
    checkout(dir, 'case1');
    commit(dir, { [A]: `${screenText}// one word\n` }, 'change A');
    const result = at('main');
    assert.equal(result.code, 1);
    assert.deepEqual(result.lines, [
      'since main: 1 screen or part files changed, 0 design files',
      `RED  handoff-uncovered  ${A}  ${A} changed, but no ready or built design doc builds it and no hand-off row explains it`,
      'design --since main: 1 red',
    ]);
  });

  await t.test('a hand-off row with a why explains a changed screen, green', () => {
    checkout(dir, 'case2');
    commit(dir, { [A]: `${screenText}// one word\n` }, 'change A');
    commit(dir, { [HANDOFF]: JSON.stringify([{ path: A, why: 'a label word' }]) }, 'explain it');
    const result = at('main');
    assert.equal(result.code, 0);
    assert.ok(result.lines.includes(`changed  ${A}  explained: a label word`), result.lines.join('\n'));
    assert.equal(result.lines.at(-1), 'design --since main: green');
  });

  await t.test('a screen answered in two hand-off files is handoff-row, one answer per file', () => {
    checkout(dir, 'case2dup');
    const second = 'docs/work/2026-12-05-w9b-handoff.json';
    commit(
      dir,
      { [A]: `${screenText}// one word\n`, [HANDOFF]: JSON.stringify([{ path: A, why: 'a label word' }]), [second]: JSON.stringify([{ path: A, why: 'another answer' }]) },
      'two answers',
    );
    const result = at('main');
    assert.equal(result.code, 1);
    assert.ok(
      result.lines.includes(`RED  handoff-row  2026-12-05-w9b-handoff.json  ${A} is answered in more than one hand-off file (2026-12-05-w9-handoff.json, 2026-12-05-w9b-handoff.json): one answer per file`),
      result.lines.join('\n'),
    );
    assert.ok(!result.lines.some((line) => line.includes('explained:')), result.lines.join('\n'));
  });

  await t.test('a ready design doc building the screen is green; a draft doc covers nothing', () => {
    checkout(dir, 'case3');
    commit(dir, { [A]: `${screenText}// one word\n`, [DESIGN]: screenDesign('ready', [A]) }, 'design and change A');
    const built = at('main');
    assert.equal(built.code, 0);
    assert.ok(built.lines.includes(`changed  ${A}  built by 2026-12-05-w9-design.json`), built.lines.join('\n'));

    checkout(dir, 'case3draft');
    commit(dir, { [A]: `${screenText}// one word\n`, [DESIGN]: screenDesign('draft', [A]) }, 'a draft design');
    const draft = at('main');
    assert.equal(draft.code, 1);
    assert.ok(draft.lines.includes(`RED  handoff-uncovered  ${A}  ${A} changed, but no ready or built design doc builds it and no hand-off row explains it`), draft.lines.join('\n'));
  });

  await t.test('a new part is only built by a design doc; a row alone is handoff-new', () => {
    checkout(dir, 'case4row');
    commit(dir, { [C]: 'export function C() { return null; }\n', [HANDOFF]: JSON.stringify([{ path: C, why: 'a small part' }]) }, 'a new part with a row');
    const row = at('main');
    assert.equal(row.code, 1);
    assert.ok(row.lines.includes(`RED  handoff-new  ${C}  ${C} is new: a new screen or part is built by a design doc's builds list; a hand-off row never explains one`), row.lines.join('\n'));

    checkout(dir, 'case4doc');
    commit(dir, { [C]: 'export function C() { return null; }\n', [DESIGN]: screenDesign('ready', [C]) }, 'a new part from a design');
    const doc = at('main');
    assert.equal(doc.code, 0);
    assert.ok(doc.lines.includes(`new  ${C}  built by 2026-12-05-w9-design.json`), doc.lines.join('\n'));
  });

  await t.test('a design doc retired later in the range still covers, and its line ends retired', () => {
    checkout(dir, 'case5');
    commit(dir, { [A]: `${screenText}// one word\n`, [DESIGN]: screenDesign('built', [A]) }, 'build A from its design');
    commit(dir, {}, 'retire the design', [DESIGN]);
    const result = at('main');
    assert.equal(result.code, 0);
    assert.deepEqual(result.lines, [
      'since main: 1 screen or part files changed, 1 design files',
      'design  2026-12-05-w9-design.json  screen-design  built  retired',
      `changed  ${A}  built by 2026-12-05-w9-design.json`,
      'design --since main: green',
    ]);
  });

  await t.test('a row for an unchanged file, and a row with no why, are each handoff-row', () => {
    checkout(dir, 'case6a');
    commit(dir, { [A]: `${screenText}// one word\n`, [HANDOFF]: JSON.stringify([{ path: A, why: 'a label word' }, { path: B, why: 'a note' }]) }, 'a row for B');
    const unchanged = at('main');
    assert.equal(unchanged.code, 1);
    assert.ok(unchanged.lines.includes(`RED  handoff-row  2026-12-05-w9-handoff.json  ${B} is in the hand-off list, but the range does not change it as a screen or part`), unchanged.lines.join('\n'));

    checkout(dir, 'case6b');
    commit(dir, { [A]: `${screenText}// one word\n`, [DESIGN]: screenDesign('ready', [A]), [HANDOFF]: JSON.stringify([{ path: A, why: '' }]) }, 'a row with no why');
    const noWhy = at('main');
    assert.equal(noWhy.code, 1);
    assert.ok(noWhy.lines.includes(`RED  handoff-row  2026-12-05-w9-handoff.json  row 1 (${A}) has no why`), noWhy.lines.join('\n'));
  });

  await t.test('--epic-end: a part design left ready is handoff-unbuilt, built without a contract the same, and dropped and archived is green', () => {
    checkout(dir, 'case7ready');
    commit(dir, { [PART]: partDesign({ status: 'ready' }) }, 'a ready part design');
    const ready = at('main', '--epic-end');
    assert.equal(ready.code, 1);
    assert.ok(ready.lines.includes("RED  handoff-unbuilt  2026-12-05-part-Stop-design.json  Stop's part design is ready at the epic's end: build it or drop it with a reason"), ready.lines.join('\n'));

    checkout(dir, 'case7built');
    commit(dir, { [PART]: partDesign({ status: 'built' }), 'app/src/window/ui/Stop.tsx': leaf('Stop') }, 'a built part design still at the tip');
    const built = at('main', '--epic-end');
    assert.equal(built.code, 1);
    assert.ok(built.lines.includes('RED  handoff-unretired  2026-12-05-part-Stop-design.json  docs/work/2026-12-05-part-Stop-design.json is still in docs/work at the epic\'s end: retire it (pnpm design --retire, then archive)'), built.lines.join('\n'));

    checkout(dir, 'case7dropped');
    commit(dir, { [PART]: partDesign({ status: 'dropped', 'dropped-why': 'Button asks already' }) }, 'a dropped part design');
    commit(dir, {}, 'archive it', [PART]);
    const dropped = at('main', '--epic-end');
    assert.equal(dropped.code, 0, dropped.lines.join('\n'));
    assert.ok(dropped.lines.includes('design  2026-12-05-part-Stop-design.json  part-design  dropped  retired'), dropped.lines.join('\n'));
  });

  await t.test('a part-design name embedding a newline and a ../ path is unbuilt, never a crash', () => {
    checkout(dir, 'case7oddname');
    commit(dir, { [PART]: partDesign({ status: 'built', name: 'Stop\nHEAD:../x' }) }, 'a built part design with an odd name');
    const result = at('main', '--epic-end');
    assert.equal(result.code, 1, result.lines.join('\n'));
    assert.ok(result.lines.some((line) => line.startsWith('RED  handoff-unbuilt')), result.lines.join('\n'));
    assert.equal(result.lines.at(-1), 'design --since main --epic-end: 1 red');
  });

  await t.test('only the shell and the parts index change: 0 screen or part files, green', () => {
    checkout(dir, 'case8');
    commit(dir, { 'app/src/window/browser.tsx': 'export const b = 1;\n', 'app/src/window/ui/index.ts': 'export const x = 1;\n' }, 'shell and index');
    const result = at('main');
    assert.equal(result.code, 0);
    assert.deepEqual(result.lines, ['since main: 0 screen or part files changed, 0 design files', 'design --since main: green']);
  });

  await t.test('a base with no shared history exits 2, never a stack trace', () => {
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'checkout', '-q', '--orphan', 'island'], { cwd: dir });
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'an island'], { cwd: dir });
    execFileSync('git', ['checkout', '-q', 'main'], { cwd: dir });
    const result = at('island');
    assert.equal(result.code, 2);
    assert.deepEqual(result.stderr, ['design --since: island shares no history with HEAD']);
  });

  await t.test('a bad base exits 2 naming it, and --epic-end or --since without its argument is the usage line', () => {
    const bad = at('nope');
    assert.equal(bad.code, 2);
    assert.deepEqual(bad.stderr, ['design --since: nope is not a commit']);
    for (const argv of [['--epic-end'], ['--since'], ['--since', 'main', '--epic-end', 'extra']]) {
      const result = run(argv, paths(dir));
      assert.equal(result.code, 2, argv.join(' '));
      assert.deepEqual(result.stderr, [USAGE]);
    }
  });
});
