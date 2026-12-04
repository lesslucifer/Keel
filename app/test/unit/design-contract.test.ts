import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contractOfDesign, entry } from '../../design/contract.js';
import { book } from '../support/design-tree.ts';

/** A valid contract from its lines. */
function block(lines: string[]): string {
  return `/**\n${lines.map((line) => ` * ${line}`).join('\n')}\n */`;
}

const base = (): string[] => [
  "WorkerLine — one worker under an item: its state, name and quiet time.",
  "@tier T2 — owns how a worker's state shows",
  '@use under an item, one line per worker',
  "@avoid the Workers screen's own row — use Row",
  '@states busy · waiting · stuck · gone · Attach shown or not',
  '@madeof Pill · Button',
];

const without = (tag: string): string[] => base().filter((line) => !line.startsWith(`@${tag}`));
const empty = (tag: string): string[] => base().map((line) => (line.startsWith(`@${tag}`) ? `@${tag}` : line));

test("the book's contract example reads: WorkerLine, T2, its why, its madeof and its states", () => {
  const found = entry(book().examples.contract, 'WorkerLine');
  assert.ok(found);
  assert.equal(found.name, 'WorkerLine');
  assert.equal(found.tier, 'T2');
  assert.equal(found.why, "owns how a worker's state shows");
  assert.deepEqual(found.madeof, ['Pill', 'Button']);
  assert.equal(found.states, 'busy · waiting · stuck · gone · Attach shown or not');
});

test('a source with no comment block carrying @tier reads null', () => {
  assert.equal(entry('export function Box() { return null; }', 'Box'), null);
  assert.equal(entry('/** Box — a box. */\nexport function Box() { return null; }', 'Box'), null);
});

test('two @tier blocks are refused', () => {
  assert.throws(() => entry(`${block(base())}\n${block(base())}`, 'WorkerLine'), /WorkerLine: 2 blocks declare @tier - a part has one contract/);
});

test('a contract with no summary line is refused', () => {
  assert.throws(() => entry(block(base().slice(1)), 'WorkerLine'), /WorkerLine: the contract opens with no summary line/);
});

test('a summary not opening with the part name is refused', () => {
  const lines = base();
  lines[0] = 'Worker — one worker under an item.';
  assert.throws(() => entry(block(lines), 'WorkerLine'), /WorkerLine: the summary must open with "WorkerLine — "/);
});

for (const tag of ['use', 'avoid', 'states', 'madeof']) {
  test(`a contract missing @${tag} is refused, naming it`, () => {
    assert.throws(() => entry(block(without(tag)), 'WorkerLine'), new RegExp(`WorkerLine: @${tag} is missing`));
  });
  test(`a contract whose @${tag} is empty is refused, naming it`, () => {
    assert.throws(() => entry(block(empty(tag)), 'WorkerLine'), new RegExp(`WorkerLine: @${tag} is empty`));
  });
}

test('a contract missing @tier is no contract at all: the block is not read', () => {
  assert.equal(entry(block(without('tier')), 'WorkerLine'), null);
});

test('a seventh tag is refused', () => {
  const lines = [...base(), '@anatomy a shape'];
  assert.throws(() => entry(block(lines), 'WorkerLine'), /WorkerLine: @anatomy is not a contract tag/);
});

test('@tier T4 and @tier one are refused with the tier message', () => {
  const t4 = base().map((line) => (line.startsWith('@tier') ? '@tier T4 — too high' : line));
  assert.throws(() => entry(block(t4), 'WorkerLine'), /WorkerLine: @tier reads "T4 — too high" - it must open with T1, T2 or T3/);
  const one = base().map((line) => (line.startsWith('@tier') ? '@tier one' : line));
  assert.throws(() => entry(block(one), 'WorkerLine'), /WorkerLine: @tier reads "one" - it must open with T1, T2 or T3/);
});

test('a tag continued on the next comment line joins with one space', () => {
  const lines = base();
  lines[2] = '@use under an item';
  lines.splice(3, 0, 'one line per worker');
  const found = entry(block(lines), 'WorkerLine');
  assert.equal(found?.use, 'under an item one line per worker');
});

test('@madeof — a leaf reads []', () => {
  const lines = base();
  lines[5] = '@madeof — a leaf';
  assert.deepEqual(entry(block(lines), 'WorkerLine')?.madeof, []);
});

test("the book's part design contract compiles to ConfirmButton, T1, madeof Button", () => {
  const partDesign = book().examples.partDesign as { contract: string };
  const found = entry(contractOfDesign(partDesign.contract), 'ConfirmButton');
  assert.ok(found);
  assert.equal(found.name, 'ConfirmButton');
  assert.equal(found.tier, 'T1');
  assert.deepEqual(found.madeof, ['Button']);
});
