// @ts-check
// The part contract, read from a comment block: the six lines a contract declares (summary, @tier,
// @use, @avoid, @states, @madeof) and nothing else. Ported from Trawler's scripts/design-registry.mjs,
// with Keel's messages and three tiers. Pure: strings in, strings out.

/** The five tags a contract declares beside its summary line, in the order they are read. */
export const TAGS = ['tier', 'use', 'avoid', 'states', 'madeof'];

/**
 * Split a comment body into its summary and tags; a line continued on the next comment line
 * joins the open field with one space.
 * @param {string} block
 * @returns {Record<string, string>}
 */
export function tagsOf(block) {
  /** @type {Record<string, string>} */
  const tags = {};
  let open = 'summary';
  for (const line of block.split('\n')) {
    const lineText = line.replace(/^\s*\*?\s?/, '').trim();
    const tag = /^@(\w+)\s*(.*)$/.exec(lineText);
    if (tag) {
      open = tag[1] ?? '';
      tags[open] = (tag[2] ?? '').trim();
    } else {
      tags[open] = `${tags[open] ?? ''} ${lineText}`.trim();
    }
  }
  return tags;
}

/**
 * The bodies of every comment block in a source that carries @tier.
 * @param {string} source
 * @returns {string[]}
 */
export function tierBlocks(source) {
  return [...source.matchAll(/\/\*\*([\s\S]*?)\*\//g)]
    .map((block) => block[1] ?? '')
    .filter((body) => 'tier' in tagsOf(body));
}

/**
 * Split a @use, @avoid or @states value on its ' · ' separator.
 * @param {string} value
 * @returns {string[]}
 */
export function split(value) {
  return value
    .split(' · ')
    .map((item) => item.trim())
    .filter(Boolean);
}

/**
 * A @madeof value as the parts it names: '—' (with any note after it) is a leaf.
 * @param {string} value
 * @returns {string[]}
 */
function madeof(value) {
  if (value.startsWith('—')) return [];
  return split(value)
    .map((item) => (item.split(/\s+/)[0] ?? '').trim())
    .filter(Boolean);
}

/**
 * @typedef {{name: string, summary: string, tier: 'T1' | 'T2' | 'T3', why: string,
 *   use: string, avoid: string, states: string, madeof: string[]}} Entry
 */

/**
 * A part's entry from its source, or null when no block declares @tier.
 * @param {string} source
 * @param {string} name
 * @returns {Entry | null}
 */
export function entry(source, name) {
  const declared = tierBlocks(source);
  if (declared.length === 0) return null;
  if (declared.length > 1) throw new Error(`${name}: ${declared.length} blocks declare @tier - a part has one contract`);

  const tags = tagsOf(declared[0] ?? '');
  const summary = tags.summary ?? '';
  if (!summary) throw new Error(`${name}: the contract opens with no summary line`);
  if (!summary.startsWith(`${name} — `)) throw new Error(`${name}: the summary must open with "${name} — "`);

  for (const tag of Object.keys(tags)) {
    if (tag === 'summary') continue;
    if (!TAGS.includes(tag)) throw new Error(`${name}: @${tag} is not a contract tag`);
  }
  for (const tag of TAGS) {
    if (!(tag in tags)) throw new Error(`${name}: @${tag} is missing`);
    if (!tags[tag]) throw new Error(`${name}: @${tag} is empty`);
  }

  const tierText = tags.tier ?? '';
  if (!/^T[123]\b/.test(tierText)) throw new Error(`${name}: @tier reads "${tierText}" - it must open with T1, T2 or T3`);
  const tier = /** @type {'T1' | 'T2' | 'T3'} */ (tierText.slice(0, 2));
  const why = tierText.includes(' — ') ? tierText.split(' — ').slice(1).join(' — ') : '';

  return {
    name,
    summary,
    tier,
    why,
    use: tags.use ?? '',
    avoid: tags.avoid ?? '',
    states: tags.states ?? '',
    madeof: madeof(tags.madeof ?? ''),
  };
}

/**
 * A part design's one-line contract, rewritten so each ' @tag' starts its own comment line and
 * the contract reader reads it like the part's own block.
 * @param {string} text
 * @returns {string}
 */
export function contractOfDesign(text) {
  const found = /\/\*\*([\s\S]*?)\*\//.exec(text);
  if (!found) return text;
  const parts = (found[1] ?? '')
    .split(/ (?=@\w)/)
    .map((part) => part.replace(/^\s*\*?\s?/, '').trim())
    .filter(Boolean);
  return `/**\n * ${parts.join('\n * ')}\n */`;
}
