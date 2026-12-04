import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { OWNERS } from '../../design/book.js';
import { partChecks } from '../../design/registry.js';
import type { Red } from '../../design/registry.js';
import { book, tree } from '../support/design-tree.ts';

const pkgJson = { dependencies: { react: '19.3.1' }, devDependencies: {} };
// Spelled apart, so the guards' import reader does not take a sample for this file's own import.
const FROM = 'from';

function source(name: string, lines: string[]): string {
  return `/**\n${lines.map((line) => ` * ${line}`).join('\n')}\n */\nexport function ${name}() { return null; }\n`;
}

const box = (over: Partial<{ madeof: string; imports: string }> = {}): string => `${over.imports ?? ''}${source('Box', [
  'Box — a box.',
  '@tier T1 — knows nothing of Keel',
  '@use a box',
  '@avoid nothing — use Box',
  '@states plain',
  `@madeof ${over.madeof ?? '—'}`,
])}`;

const card = (over: Partial<{ madeof: string; avoid: string }> = {}): string => source('Card', [
  'Card — a card.',
  '@tier T2 — a Keel part',
  '@use a card',
  `@avoid ${over.avoid ?? 'nothing — use Box'}`,
  '@states plain',
  `@madeof ${over.madeof ?? 'Box'}`,
]);

const index = (extra = ''): string => `export { Box } ${FROM} './Box.tsx';\nexport { Card } ${FROM} './Card.tsx';\n${extra}`;

const base = (): Record<string, string> => ({
  'ui/Box.tsx': box(),
  'ui/Card.tsx': card(),
  'ui/index.ts': index(),
  'screens/A.tsx': 'export function A() { return <p className="m-0">ok</p>; }\n',
});

function run(t: { after: (fn: () => void) => void }, files: Record<string, string>, partDesigns = new Map()): Red[] {
  const dir = tree(t, files);
  return partChecks({
    uiDir: path.join(dir, 'ui'),
    windowDir: dir,
    pkgJson,
    tracked: [],
    colours: book().colours,
    owners: OWNERS,
    partDesigns,
    t0: book().t0,
  });
}

test('a good tree is green', (t) => {
  assert.deepEqual(run(t, base()), []);
});

const badCases: [string, (files: Record<string, string>) => void, string, string][] = [
  ['a part with no contract', (files) => { files['ui/Bare.tsx'] = 'export function Bare() { return null; }\n'; }, 'no-contract', 'Bare has no contract: no /** */ block with @tier'],
  ['a contract missing a tag', (files) => { files['ui/Pill.tsx'] = source('Pill', ['Pill — a pill.', '@tier T1 — knows nothing', '@use a pill', '@states plain', '@madeof —']); }, 'bad-contract', 'Pill: @avoid is missing'],
  ['no parts index', (files) => { delete files['ui/index.ts']; }, 'no-index', 'ui/index.ts does not exist: screens have no parts index'],
  ['an index exporting a part with no contract', (files) => { files['ui/index.ts'] = index(`export { Stray } ${FROM} './Stray.tsx';\n`); }, 'index-mismatch', 'Stray is exported by ui/index.ts but has no contract'],
  ['an index missing a contracted part', (files) => { files['ui/index.ts'] = `export { Box } ${FROM} './Box.tsx';\n`; }, 'index-mismatch', 'Card has a contract but ui/index.ts does not export it'],
  ['a madeof naming nothing', (files) => { files['ui/Card.tsx'] = card({ madeof: 'Ghost' }); }, 'madeof-unknown', 'Card @madeof names Ghost, which is not a part with a contract'],
  ['a madeof naming itself', (files) => { files['ui/Card.tsx'] = card({ madeof: 'Card' }); }, 'madeof-unknown', 'Card @madeof names itself'],
  ['a part made of a higher tier', (files) => { files['ui/Box.tsx'] = box({ madeof: 'Card' }); }, 'madeof-tier', 'Box (T1) is made of Card (T2): a part is made of parts at or below its tier'],
  ['a contract citing a name nothing holds', (files) => { files['ui/Card.tsx'] = card({ avoid: 'ghosts — use GhostTable' }); }, 'unresolved', 'Card cites GhostTable, which nothing in the tree declares, imports or tracks'],
  ['a T1 part importing a hook', (files) => { files['ui/Box.tsx'] = box({ imports: `import { useState } ${FROM} '../hooks.ts';\n` }); }, 't1-imports', "Box is T1 but imports ../hooks.ts: a T1 part imports only react and other T1 parts"],
  ['a screen drawing the problem colour', (files) => { files['screens/A.tsx'] = '<p className="m-0 text-problem">bad</p>'; }, 'state-colour', 'screens/A.tsx draws text-problem: only no part yet may draw problem'],
  ['a screen drawing its own button', (files) => { files['screens/A.tsx'] = '<button type="button">go</button>'; }, 'hand-drawn', 'screens/A.tsx draws 1 native control (button 1): a screen is built from parts; use one from the parts list or propose one'],
];

for (const [name, mutate, check, text] of badCases) {
  test(`${name} is one ${check} red`, (t) => {
    const files = base();
    mutate(files);
    const reds = run(t, files);
    assert.equal(reds.length, 1, JSON.stringify(reds));
    assert.equal(reds[0]?.check, check);
    assert.equal(reds[0]?.text, text);
  });
}

const cardDesign = (over: { status: string; contract?: string }): { file: string; json: any } => ({
  file: '2026-12-04-part-Card-design.json',
  json: { status: over.status, contract: over.contract ?? card() },
});

test('a built part whose part design is still ready is one part-design-open red', (t) => {
  const reds = run(t, base(), new Map([['Card', cardDesign({ status: 'ready' })]]));
  assert.equal(reds.length, 1, JSON.stringify(reds));
  assert.equal(reds[0]?.check, 'part-design-open');
  assert.equal(reds[0]?.text, 'Card is built but its part design 2026-12-04-part-Card-design.json is still ready: mark it built');
});

test('a built part with the same contract in its built part design is green', (t) => {
  assert.deepEqual(run(t, base(), new Map([['Card', cardDesign({ status: 'built' })]]),), []);
});

test('a built part whose design contract differs is one part-drift red', (t) => {
  const different = card().replace('@states plain', '@states busy');
  const reds = run(t, base(), new Map([['Card', cardDesign({ status: 'built', contract: different })]]));
  assert.equal(reds.length, 1, JSON.stringify(reds));
  assert.equal(reds[0]?.check, 'part-drift');
  assert.equal(reds[0]?.text, "Card's contract in code differs from its part design 2026-12-04-part-Card-design.json at states");
});
