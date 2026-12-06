import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handDrawn, indexExports, refusals, stateColours, t1Imports } from '../../design/registry.js';
import type { Entry } from '../../design/contract.js';
import { book } from '../support/design-tree.ts';

// Spelled apart, so the guards' import reader does not take a sample for this file's own import.
const FROM = 'from';

const state = (path: string, text: string) => [{ path, text }];

test('a problem-colour class in a screen is red, naming problem and that no part owns it', () => {
  const reds = stateColours(state('screens/A.tsx', '<p className="m-0 font-medium text-problem">'), book().colours, book().colourOwners);
  assert.equal(reds.length, 1);
  assert.equal(reds[0]?.check, 'state-colour');
  assert.equal(reds[0]?.subject, 'screens/A.tsx');
  assert.match(reds[0]?.text ?? '', /text-problem/);
  assert.match(reds[0]?.text ?? '', /problem/);
  assert.match(reds[0]?.text ?? '', /only ProblemLine may draw problem/);
});

test('the colour fills in their owner parts are green', () => {
  assert.deepEqual(stateColours(state('ui/Pill.tsx', 'bg-set text-on-set'), book().colours, book().colourOwners), []);
  assert.deepEqual(stateColours(state('ui/ProblemLine.tsx', 'font-medium text-problem'), book().colours, book().colourOwners), []);
});

test('a part that is not the colour\'s owner is red: Badge no longer owns set, and Pill does not own problem', () => {
  assert.equal(stateColours(state('ui/Badge.tsx', 'bg-set text-on-set'), book().colours, book().colourOwners).length, 1);
  assert.equal(stateColours(state('ui/Pill.tsx', 'text-problem'), book().colours, book().colourOwners).length, 1);
});

test('warn drawn by another part is red: only Pill owns it', () => {
  const reds = stateColours(state('ui/Badge.tsx', 'hover:bg-warn'), book().colours, book().colourOwners);
  assert.equal(reds.length, 1);
  assert.match(reds[0]?.text ?? '', /warn/);
  assert.match(reds[0]?.text ?? '', /only Pill/);
});

test('the owners the gate uses are exactly the book cell, both ways: add one and it passes, remove one and it reds', () => {
  const plus = { ...book().colourOwners, warn: ['Pill', 'Badge'] };
  assert.deepEqual(stateColours(state('ui/Badge.tsx', 'hover:bg-warn'), book().colours, plus), []);
  const minus = { ...book().colourOwners, warn: ['Pill'] };
  assert.equal(stateColours(state('ui/Badge.tsx', 'hover:bg-warn'), book().colours, minus).length, 1);
});

test('a token that only starts like a colour, and a plain word, are not matches', () => {
  assert.deepEqual(stateColours(state('screens/A.tsx', 'text-settled reset'), book().colours, book().colourOwners), []);
});

test('side and offset forms of a state colour are red too: the colour anywhere in a utility counts', () => {
  const reds = stateColours(state('screens/A.tsx', 'border-t-problem border-b-problem ring-offset-problem divide-x-problem'), book().colours, book().colourOwners);
  assert.equal(reds.length, 1);
  for (const cls of ['border-t-problem', 'border-b-problem', 'ring-offset-problem', 'divide-x-problem']) {
    assert.ok((reds[0]?.text ?? '').includes(cls), cls);
  }
});

const T0 = ['button', 'input', 'select', 'textarea', 'details'];

test('a screen drawing four buttons and a fold is one hand-drawn red, tags in first-seen order', () => {
  const text = '<button type="button">a</button><button>b</button><details><summary>c</summary></details><button>d</button><button>e</button>';
  const reds = handDrawn([{ path: 'screens/A.tsx', text }], T0);
  assert.equal(reds.length, 1);
  assert.equal(reds[0]?.check, 'hand-drawn');
  assert.equal(reds[0]?.subject, 'screens/A.tsx');
  assert.equal(reds[0]?.text, 'screens/A.tsx draws 5 native controls (button 4, details 1): a screen is built from parts; use one from the parts list or propose one');
});

test('a capitalised or longer tag and a tag inside a comment are not native controls; input and select are', () => {
  const text = '<Button /><buttons>x</buttons> /* <button> */ <input/> <select\n';
  const reds = handDrawn([{ path: 'screens/A.tsx', text }], T0);
  assert.equal(reds.length, 1);
  assert.equal(reds[0]?.text, 'screens/A.tsx draws 2 native controls (input 1, select 1): a screen is built from parts; use one from the parts list or propose one');
});

test('one native control reads "control", and only a screen file is read', () => {
  assert.match(handDrawn([{ path: 'screens/A.tsx', text: '<details>' }], T0)[0]?.text ?? '', /draws 1 native control \(details 1\)/);
  assert.deepEqual(handDrawn([{ path: 'ui/Pill.tsx', text: '<button>' }], T0), []);
  assert.deepEqual(handDrawn([{ path: 'screens/sub/A.tsx', text: '<button>' }], T0), []);
});

test('indexExports reads named and star exports, capitalised only', () => {
  const source = `export { A, B } ${FROM} './A.tsx';\nexport * ${FROM} './C.tsx';\nexport { lower } ${FROM} './x.ts';\n`;
  assert.deepEqual(indexExports(source), ['A', 'B', 'C']);
});

test('a contract citing a missing name or path refuses both; citing a part or a package resolves', () => {
  const tree = { names: new Set(['WorkerLine', 'Pill']), packages: new Set(['react']), exists: () => false };
  const refused = refusals('@avoid ghosts — use GhostTable · ghost.tsx', tree);
  assert.ok(refused.includes('GhostTable'));
  assert.ok(refused.includes('ghost.tsx'));
  assert.deepEqual(refusals('@avoid ghosts — use WorkerLine · Pill · react', tree), []);
});

function part(name: string, tier: 'T1' | 'T2'): Entry {
  return { name, summary: `${name} — a test part.`, tier, why: '', use: 'a test', avoid: 'nothing', states: 'plain', madeof: [] };
}

test('a T1 part importing anything but react and other T1 parts is red', () => {
  const entries = [part('Box', 'T1'), part('Card', 'T2')];
  const red = (source: string) => t1Imports(entries, new Map([['Box', source]]));
  assert.equal(red(`import { x } ${FROM} '../hooks.ts';`).length, 1);
  assert.equal(red(`import type { T } ${FROM} '../../shared/contract.ts';`).length, 1);
  assert.deepEqual(red(`import { useState } ${FROM} 'react';\nimport { A } ${FROM} './Box.tsx';`), []);
  assert.equal(red(`import { B } ${FROM} './Card.tsx';`).length, 1);
});
