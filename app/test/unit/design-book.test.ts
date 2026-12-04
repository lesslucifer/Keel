import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { OWNERS, readBook } from '../../design/book.js';
import { book, REPO } from '../support/design-tree.ts';

const real = (): string => readFileSync(path.join(REPO, 'docs', 'decisions', 'app-rules.html'), 'utf8');

test('the real book gives the colours, rules, words, contract fields and three examples', () => {
  const found = readBook(real());
  assert.deepEqual(found.colours, ['set', 'found', 'missing', 'warn', 'problem']);
  assert.deepEqual(found.rules, ['closed-tokens', 'colour-plus-words', 'one-meaning-per-colour', 'keyboard-parity', 'never-cut-silently', 'one-word-per-thing']);
  assert.deepEqual(found.words.find((word) => word.word === 'work unit'), { word: 'work unit', never: 'task' });
  assert.deepEqual(found.words.find((word) => word.word === 'worker'), { word: 'worker', never: null });
  assert.deepEqual(found.contractFields, ['summary', '@tier', '@use', '@avoid', '@states', '@madeof']);
  assert.ok(found.examples.contract.includes('WorkerLine —'));
  assert.equal((found.examples.screenDesign as { kind: string }).kind, 'screen-design');
  assert.equal((found.examples.partDesign as { kind: string }).kind, 'part-design');
});

const missing = [
  ['table', 'colours-table'],
  ['table', 'words-table'],
  ['table', 'rules-table'],
  ['table', 'contract-fields'],
  ['table', 'design-doc-fields'],
  ['table', 'part-design-fields'],
  ['example', 'example-contract'],
  ['example', 'example-screen-design'],
  ['example', 'example-part-design'],
] as const;

for (const [kind, name] of missing) {
  test(`a book without ${name} is refused, naming it`, () => {
    const html = kind === 'table'
      ? real().replace(new RegExp(`<table data-c="${name}">[\\s\\S]*?</table>`), '')
      : real().replace(new RegExp(`<pre data-c="${name}">[\\s\\S]*?</pre>`), '');
    assert.throws(() => readBook(html), new RegExp(`${name} not found in the rule book`));
  });
}

test('OWNERS holds exactly the book\'s colours, and each owner appears in that colour\'s owner cell', () => {
  assert.deepEqual(Object.keys(OWNERS), book().colours);
  for (const colour of book().colours) {
    const owners = OWNERS[colour as keyof typeof OWNERS];
    for (const name of owners) assert.ok(book().colourOwners[colour]?.includes(name), `${name} is not in ${colour}'s owner cell`);
  }
});
