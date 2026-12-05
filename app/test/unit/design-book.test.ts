import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { REQUIRED_STATES, readBook } from '../../design/book.js';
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

test('the real book gives the T0 tags from its tiers row, and refuses a book without that row', () => {
  assert.deepEqual(readBook(real()).t0, ['button', 'input', 'select', 'textarea', 'details']);
  const noT0 = real().replace(/<tr><td>T0<\/td>[\s\S]*?<\/tr>/, '');
  assert.throws(() => readBook(noT0), /tiers-table T0 row not found in the rule book/);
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

test('the book\'s Owner part cell is the one source of the colour owners, in both directions', () => {
  assert.deepEqual(readBook(real()).colourOwners, {
    set: ['Pill', 'Badge'],
    found: ['Pill', 'Badge'],
    missing: ['Pill', 'Badge'],
    warn: ['Pill'],
    problem: [],
  });
  const withCell = (colour: string, owners: string): string =>
    real().replace(new RegExp(`(<tr><td>${colour} \\([^)]*\\)</td><td>[^<]*</td><td>)[^<]*(</td></tr>)`), `$1${owners}$2`);
  assert.deepEqual(readBook(withCell('warn', 'Pill, Badge')).colourOwners.warn, ['Pill', 'Badge']);
  assert.deepEqual(readBook(withCell('set', 'Pill')).colourOwners.set, ['Pill']);
  assert.deepEqual(readBook(withCell('problem', 'none yet (later)')).colourOwners.problem, []);
});

test('a book table with an empty tbody is refused, naming it, so its checks cannot run on nothing', () => {
  const empty = real().replace(/(<table data-c="colours-table">[\s\S]*?<tbody>)[\s\S]*?(<\/tbody>)/, '$1$2');
  assert.throws(() => readBook(empty), /colours-table has no rows in the rule book/);
});

test('REQUIRED_STATES is pinned to the book\'s states row', () => {
  const table = /<table data-c="design-doc-fields">([\s\S]*?)<\/table>/.exec(real())?.[1] ?? '';
  const row = /<tr><td><code>states<\/code><\/td><td>([\s\S]*?)<\/td>/.exec(table)?.[1] ?? '';
  const cell = row.replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/g, ' ').replace(/\s+/g, ' ').trim();
  const phrase = /at least (.+)$/.exec(cell)?.[1] ?? '';
  const found = phrase
    .replace(/ and /g, ', ')
    .split(',')
    .map((state) => state.trim().replace(/^an? /, '').replace(/\.$/, ''))
    .filter(Boolean);
  assert.deepEqual(found, [...REQUIRED_STATES]);
});
