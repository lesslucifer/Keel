// @ts-check
// The rule book (docs/decisions/app-rules.html), read as data: its colours, words, rules and
// field lists, and its three filled examples. Pure (no node: import) so the tests and the
// checker read the same tables; the book is the one source, and a table or example it loses
// makes every run red with 'BAD book <what> not found in the rule book'.

/**
 * @typedef {{word: string, never: string | null}} Word
 * @typedef {{contract: string, screenDesign: unknown, partDesign: unknown}} Examples
 * @typedef {{colours: string[], colourOwners: Record<string, string[]>, words: Word[], rules: string[],
 *   contractFields: string[], screenFields: string[], partFields: string[], t0: string[], checks: string[],
 *   examples: Examples}} Book
 */

/**
 * The part names an Owner part cell allows, before any parenthetical note: 'Pill, Badge (…)' is
 * both, and 'none yet (…)' or '—' is none. The book's cell is the one source.
 * @param {string} cell
 * @returns {string[]}
 */
function ownerParts(cell) {
  const head = cell.split('(')[0]?.trim() ?? '';
  if (head === '' || head === '—' || /^none\b/i.test(head)) return [];
  return head
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean);
}

/** The states every screen design must show. */
export const REQUIRED_STATES = ['empty', 'busy', 'error', 'long value'];

/**
 * Turn the book's entities back into text and drop every tag.
 * @param {string} text
 * @returns {string}
 */
function text(text) {
  const unescaped = text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
  return unescaped.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
}

/**
 * The tbody rows of a table the book names with data-c, cells as text.
 * @param {string} html
 * @param {string} name
 * @returns {string[][]}
 */
function table(html, name) {
  const found = new RegExp(`<table data-c="${name}">([\\s\\S]*?)</table>`).exec(html);
  if (!found) throw new Error(`${name} not found in the rule book`);
  const body = /<tbody>([\s\S]*?)<\/tbody>/.exec(found[1] ?? '');
  if (!body) throw new Error(`${name} not found in the rule book`);
  const rows = [...(body[1] ?? '').matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((row) =>
    [...(row[1] ?? '').matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((cell) => text(cell[1] ?? '')),
  );
  // An emptied table would make its check vacuous: refuse it as a bad book, never read [].
  if (rows.length === 0) throw new Error(`${name} has no rows in the rule book`);
  return rows;
}

/**
 * One <pre> example the book names with data-c, entities unescaped, whitespace kept.
 * @param {string} html
 * @param {string} name
 * @returns {string}
 */
function example(html, name) {
  const found = new RegExp(`<pre data-c="${name}">([\\s\\S]*?)</pre>`).exec(html);
  if (!found) throw new Error(`${name} not found in the rule book`);
  return (found[1] ?? '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .trim();
}

/**
 * Parse a parsed JSON example, red as a named error when it does not parse.
 * @param {string} html
 * @param {string} name
 * @returns {unknown}
 */
function jsonExample(html, name) {
  const raw = example(html, name);
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error(`${name} is not JSON in the rule book`);
  }
}

/**
 * Read the book's tables and examples.
 * @param {string} html
 * @returns {Book}
 */
export function readBook(html) {
  const colours = [];
  /** @type {Record<string, string[]>} */
  const colourOwners = {};
  for (const row of table(html, 'colours-table')) {
    const cell = row[0] ?? '';
    if (/^every other colour/.test(cell)) continue;
    const colour = cell.split(/\s+/)[0] ?? '';
    colours.push(colour);
    colourOwners[colour] = ownerParts(row[2] ?? '');
  }

  const words = table(html, 'words-table').map((row) => {
    const neverCell = row[2] ?? '';
    return {
      word: ((row[0] ?? '').split(' (')[0] ?? '').trim(),
      never: neverCell.startsWith('—') ? null : ((neverCell.split(' (')[0] ?? '').trim()),
    };
  });

  const rules = table(html, 'rules-table').map((row) => row[0] ?? '');
  const contractFields = table(html, 'contract-fields').map((row) => row[0] ?? '');
  const screenFields = table(html, 'design-doc-fields').map((row) => row[0] ?? '');
  const partFields = table(html, 'part-design-fields').map((row) => row[0] ?? '');
  const tiers = table(html, 'tiers-table');
  const t0Row = tiers.find((row) => row[0] === 'T0');
  if (!t0Row) throw new Error('tiers-table T0 row not found in the rule book');
  // The cell reads 'a native element: button, input, select, textarea, details': the tags after ': '.
  const t0 = (t0Row[1] ?? '')
    .split(': ')
    .slice(1)
    .join(': ')
    .split(', ')
    .map((tag) => tag.trim())
    .filter(Boolean);
  const checks = table(html, 'checks-table').map((row) => row[0] ?? '');

  return {
    colours,
    colourOwners,
    words,
    rules,
    contractFields,
    screenFields,
    partFields,
    t0,
    checks,
    examples: {
      contract: example(html, 'example-contract'),
      screenDesign: jsonExample(html, 'example-screen-design'),
      partDesign: jsonExample(html, 'example-part-design'),
    },
  };
}
