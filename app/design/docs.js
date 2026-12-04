// @ts-check
// The screen design doc and the part design, checked against the rule book: every field present,
// every input answered, every element a part, every state, key, word and colour from the tables,
// and the retirement list. Pure: objects in, reds out. check.js fills each red's subject.
import { REQUIRED_STATES } from './book.js';
import { contractOfDesign, entry, tagsOf, tierBlocks } from './contract.js';

/**
 * @typedef {{check: string, text: string}} Red
 * @typedef {import('./contract.js').Entry} Entry
 * @typedef {{file: string, json: any}} Design
 * @typedef {{book: import('./book.js').Book, parts: Map<string, Entry>, pressable: (name: string) => string | null,
 *   partDesigns: Map<string, Design>, proposedAnywhere: Set<string>, workFiles: Set<string>,
 *   exists: (repoPath: string) => boolean, decisionIds: Set<string>}} Ctx
 */

/** Every field of a screen design doc, in the book's order. */
export const SCREEN_FIELDS = [
  'kind',
  'screen',
  'for',
  'status',
  'given',
  'not-given',
  'elements',
  'states',
  'overflow',
  'keys',
  'words',
  'colours',
  'rules',
  'proposals',
  'blocked-on',
  'decisions',
  'builds',
  'review',
];

/** Every field of a part design, in the book's order. */
export const PART_FIELDS = [
  'kind',
  'name',
  'for',
  'status',
  'summary',
  'tier',
  'drivers',
  'behaviour',
  'states',
  'forks',
  'props',
  'contract',
  'use',
  'avoid',
  'dropped-why',
];

const SCREEN_ROWS = {
  given: ['input', 'answer', 'how'],
  elements: ['what', 'part', 'fit', 'states'],
  states: ['state', 'shown-by'],
  overflow: ['zone', 'scrolls', 'cap'],
  keys: ['action', 'keys'],
  words: ['word', 'in-table'],
  colours: ['colour', 'meaning'],
  'blocked-on': ['missing', 'whose-call', 'meanwhile'],
  decisions: ['choice', 'rejected', 'why'],
  review: ['said', 'moved', 'contract'],
};

const PART_ROWS = {
  for: ['wu', 'design-doc'],
  tier: ['tier', 'why'],
  drivers: ['need', 'consequence'],
  behaviour: ['rule', 'why'],
  states: ['state', 'shown-by'],
  forks: ['choice', 'rejected', 'why'],
  props: ['name', 'why'],
  avoid: ['where', 'instead'],
};

const SCREEN_NONE_OK = new Set(['not-given', 'colours', 'proposals', 'blocked-on', 'decisions', 'review']);
const PART_NONE_OK = new Set(['forks', 'props']);

/** @param {unknown} value @returns {boolean} */
/** @param {unknown} value @returns {boolean} */
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * A field, its rows and its kind/status.
 * @param {any} doc
 * @param {string[]} fields
 * @param {Record<string, string[]>} rowKeys
 * @param {Set<string>} noneOk
 * @param {string} noun
 * @param {string} check
 * @param {string} kind
 * @param {string[]} statuses
 * @param {Set<string>} [optional]
 * @returns {Red[]}
 */
function fieldProblems(doc, fields, rowKeys, noneOk, noun, check, kind, statuses, optional = new Set()) {
  /** @type {Red[]} */
  const reds = [];
  for (const key of Object.keys(doc)) {
    if (!fields.includes(key)) reds.push({ check, text: `${key} is not a field of a ${noun}` });
  }
  for (const field of fields) {
    if (optional.has(field)) continue;
    if (!(field in doc)) {
      reds.push({ check, text: `${field} is missing` });
      continue;
    }
    const value = doc[field];
    if (value === null || value === undefined || value === '') {
      reds.push({ check, text: `${field} is empty` });
      continue;
    }
    if (value === 'none') {
      if (!noneOk.has(field)) reds.push({ check, text: `${field} is empty` });
      continue;
    }
    if (Array.isArray(value) && value.length === 0) {
      // keys are owned by doc-keys: an empty list names each pressed element it lacks.
      if (!noneOk.has(field) && field !== 'keys') reds.push({ check, text: `${field} is empty` });
      continue;
    }
    const keys = rowKeys[field];
    if (keys && Array.isArray(value)) {
      value.forEach((row, index) => {
        if (!isObject(row)) {
          reds.push({ check, text: `${field}[${index}].${keys[0]} is missing` });
          return;
        }
        for (const key of keys) if (!(key in row)) reds.push({ check, text: `${field}[${index}].${key} is missing` });
      });
    } else if (keys && isObject(value)) {
      for (const key of keys) if (!(key in value)) reds.push({ check, text: `${field}.${key} is missing` });
    }
  }
  if ('kind' in doc && doc.kind !== kind) reds.push({ check, text: `kind must be "${kind}"` });
  if ('status' in doc && !statuses.includes(String(doc.status))) {
    reds.push({ check, text: `status reads "${String(doc.status)}": ${statuses.join(', ')}` });
  }
  return reds;
}

/**
 * @param {any} element
 * @returns {string}
 */
const partName = (element) => String(element?.part ?? '');

/**
 * @param {any} design
 * @returns {string | null}
 */
function firstOnProp(design) {
  const props = /** @type {any[]} */ (Array.isArray(design?.props) ? design.props : []);
  const on = props.find((prop) => /^on[A-Z]/.test(String(prop?.name ?? '')));
  return on ? String(on.name) : null;
}

/**
 * @param {any} doc
 * @param {Ctx} ctx
 * @returns {Red[]}
 */
export function screenDocProblems(doc, ctx) {
  const check = 'doc-field';
  /** @type {Red[]} */
  const reds = fieldProblems(doc, SCREEN_FIELDS, SCREEN_ROWS, SCREEN_NONE_OK, 'screen design doc', check, 'screen-design', ['draft', 'ready', 'built']);

  const blockedOnNone = doc['blocked-on'] === 'none';
  for (const row of Array.isArray(doc.given) ? doc.given : []) {
    const input = String(row?.input ?? '');
    const answer = String(row?.answer ?? '');
    if (!['used', 'unused', 'blocked'].includes(answer)) {
      reds.push({ check: 'doc-given', text: `given "${input}" answers "${answer}": used, unused or blocked` });
    }
    if (!String(row?.how ?? '').trim()) reds.push({ check: 'doc-given', text: `given "${input}" has no how` });
    if (answer === 'blocked' && blockedOnNone) reds.push({ check: 'doc-given', text: `given "${input}" is blocked but blocked-on is none` });
  }

  const elements = /** @type {any[]} */ (Array.isArray(doc.elements) ? doc.elements : []);
  for (const element of elements) {
    const what = String(element?.what ?? '');
    const part = partName(element);
    if (part === 'hand-drawn') {
      reds.push({ check: 'doc-part', text: `element "${what}" is hand-drawn: use a part or propose one` });
    } else if (!part.startsWith('proposed:') && !ctx.parts.has(part)) {
      reds.push({ check: 'doc-part', text: `element "${what}" uses ${part}, which is not a part with a contract` });
    }
  }

  const proposals = Array.isArray(doc.proposals) ? doc.proposals : [];
  const proposed = elements.filter((element) => partName(element).startsWith('proposed:')).map((element) => partName(element).slice('proposed:'.length));
  for (const element of elements) {
    const part = partName(element);
    if (!part.startsWith('proposed:')) continue;
    const name = part.slice('proposed:'.length);
    if (!proposals.includes(name)) reds.push({ check: 'doc-proposal', text: `element "${String(element?.what ?? '')}" proposes ${name}, but proposals does not list it` });
  }
  for (const name of proposals) {
    if (!proposed.includes(name)) reds.push({ check: 'doc-proposal', text: `proposals lists ${name}, but no element proposes it` });
  }
  for (const name of new Set([...proposals, ...proposed])) {
    if (!ctx.partDesigns.has(name)) reds.push({ check: 'doc-proposal', text: `${name} is proposed but has no part design` });
  }

  const states = (/** @type {any[]} */ (Array.isArray(doc.states) ? doc.states : [])).map((row) => String(row?.state ?? ''));
  for (const state of REQUIRED_STATES) if (!states.includes(state)) reds.push({ check: 'doc-states', text: `states lacks "${state}"` });

  const keys = /** @type {any[]} */ (Array.isArray(doc.keys) ? doc.keys : []);
  const actions = new Set(keys.map((row) => String(row?.action ?? '')));
  for (const element of elements) {
    const what = String(element?.what ?? '');
    const part = partName(element);
    const name = part.startsWith('proposed:') ? part.slice('proposed:'.length) : part;
    let on = null;
    if (part.startsWith('proposed:')) {
      const design = ctx.partDesigns.get(name);
      on = design ? firstOnProp(design.json) : null;
    } else if (ctx.parts.has(name)) {
      on = ctx.pressable(name);
    }
    if (on !== null && !actions.has(what)) reds.push({ check: 'doc-keys', text: `element "${what}" is pressed (${name} takes ${on}) but keys has no row for it` });
  }
  const whats = new Set(elements.map((element) => String(element?.what ?? '')));
  for (const row of keys) {
    const action = String(row?.action ?? '');
    if (!whats.has(action)) reds.push({ check: 'doc-keys', text: `keys row "${action}" names no element` });
    if (!String(row?.keys ?? '').trim()) reds.push({ check: 'doc-keys', text: `keys row "${action}" has no keys` });
  }

  const tableWords = new Set(ctx.book.words.map((word) => word.word));
  const neverWords = ctx.book.words.filter((word) => word.never !== null);
  for (const row of Array.isArray(doc.words) ? doc.words : []) {
    const word = String(row?.word ?? '');
    const inTable = String(row?.['in-table'] ?? '');
    const never = neverWords.find((entryWord) => entryWord.never === word);
    if (never) reds.push({ check: 'doc-words', text: `word "${word}" is a never word: use "${never.word}"` });
    else if (inTable === 'yes' && !tableWords.has(word)) reds.push({ check: 'doc-words', text: `word "${word}" is not in the words table: mark it proposed` });
    if (inTable !== 'yes' && inTable !== 'proposed') reds.push({ check: 'doc-words', text: `word "${word}" in-table reads "${inTable}": yes or proposed` });
  }

  for (const row of Array.isArray(doc.colours) ? doc.colours : []) {
    const colour = String(row?.colour ?? '');
    if (!ctx.book.colours.includes(colour)) reds.push({ check: 'doc-colour', text: `colour "${colour}" is not in the colours table` });
    if (!String(row?.meaning ?? '').trim()) reds.push({ check: 'doc-colour', text: `colour "${colour}" has no meaning` });
  }

  const rules = isObject(doc.rules) ? doc.rules : {};
  for (const slug of ctx.book.rules) {
    if (!(slug in rules)) reds.push({ check: 'doc-rules', text: `rules lacks ${slug}` });
    else if (!String(rules[slug] ?? '').trim()) reds.push({ check: 'doc-rules', text: `rules ${slug} is empty` });
  }
  for (const slug of Object.keys(rules)) {
    if (!ctx.book.rules.includes(slug)) reds.push({ check: 'doc-rules', text: `rules answers ${slug}, which is not a rule of the book` });
  }

  if (doc.status === 'built') {
    if (!Array.isArray(doc.review) || doc.review.length === 0) reds.push({ check: 'doc-built', text: 'status is built but review is empty' });
    for (const path of Array.isArray(doc.builds) ? doc.builds : []) {
      if (!ctx.exists(String(path))) reds.push({ check: 'doc-built', text: `status is built but builds names ${String(path)}, which does not exist` });
    }
  }

  return reds;
}

/**
 * @param {any} pd
 * @param {Ctx} ctx
 * @returns {Red[]}
 */
export function partDesignProblems(pd, ctx) {
  const check = 'pd-field';
  /** @type {Red[]} */
  const reds = fieldProblems(pd, PART_FIELDS, PART_ROWS, PART_NONE_OK, 'part design', check, 'part-design', ['draft', 'ready', 'built', 'dropped'], new Set(['dropped-why']));

  const name = String(pd.name ?? '');
  const source = contractOfDesign(String(pd.contract ?? ''));
  const blocks = tierBlocks(source);
  let contractName = null;
  if (blocks.length === 1) {
    const summary = String(tagsOf(blocks[0] ?? '').summary ?? '').trim();
    const named = /^(\S+)\s+—/.exec(summary);
    contractName = named ? (named[1] ?? null) : null;
  }
  if (contractName !== null && contractName !== name) {
    reds.push({ check: 'pd-contract', text: `contract names ${contractName} but the part design is ${name}` });
  } else {
    let declared = null;
    let failed = false;
    try {
      declared = entry(source, name);
    } catch (error) {
      failed = true;
      reds.push({ check: 'pd-contract', text: `contract: ${error instanceof Error ? error.message : String(error)}` });
    }
    if (failed) {
      // The reader's message is the red.
    } else if (declared === null) {
      reds.push({ check: 'pd-contract', text: `contract: ${name}: @tier is missing` });
    } else if (String(pd.tier?.tier ?? '') !== declared.tier) {
      reds.push({ check: 'pd-contract', text: `contract @tier ${declared.tier} differs from tier ${String(pd.tier?.tier ?? '')}` });
    }
  }

  const proposed = ctx.proposedAnywhere;
  for (const row of Array.isArray(pd.avoid) ? pd.avoid : []) {
    const where = String(row?.where ?? '');
    const instead = String(row?.instead ?? '');
    if (!instead.trim()) reds.push({ check: 'pd-avoid', text: `avoid "${where}" names no instead` });
    else if (!ctx.parts.has(instead) && !proposed.has(instead)) reds.push({ check: 'pd-avoid', text: `avoid "${where}" sends to ${instead}, which is neither a part nor proposed` });
  }

  const status = String(pd.status ?? '');
  const droppedWhy = String(pd['dropped-why'] ?? '');
  if (status === 'dropped' && !droppedWhy.trim()) reds.push({ check: 'pd-dropped', text: 'status is dropped but dropped-why is empty' });
  if (status !== 'dropped' && 'dropped-why' in pd) reds.push({ check: 'pd-dropped', text: `dropped-why is set but status is ${status}` });

  const designDoc = String(pd.for?.['design-doc'] ?? '');
  if (designDoc && !ctx.workFiles.has(designDoc)) reds.push({ check: 'pd-doc', text: `for.design-doc names ${designDoc}, which is not in docs/work` });

  return reds;
}

/**
 * @param {any} doc
 * @param {Map<string, Design>} partDesigns
 * @param {Ctx} ctx
 * @returns {Red[]}
 */
export function retireProblems(doc, partDesigns, ctx) {
  /** @type {Red[]} */
  const reds = [];
  const status = String(doc.status ?? '');
  if (status !== 'built') reds.push({ check: 'retire-status', text: `status is ${status}: a design retires only when built` });

  for (const name of Array.isArray(doc.proposals) ? doc.proposals : []) {
    const design = partDesigns.get(name);
    const built = ctx.parts.has(name) && design !== undefined && String(design.json.status ?? '') === 'built';
    const dropped = design !== undefined && String(design.json.status ?? '') === 'dropped' && String(design.json['dropped-why'] ?? '').trim() !== '';
    if (built || dropped) continue;
    if (!ctx.parts.has(name)) reds.push({ check: 'retire-unbuilt', text: `${name} is proposed but not built: ui/${name}.tsx has no complete contract` });
    else if (design) reds.push({ check: 'retire-unbuilt', text: `${name} is built but its part design is still ${String(design.json.status ?? '')}` });
    else reds.push({ check: 'retire-unbuilt', text: `${name} has no part design` });
  }

  /**
   * @param {string} kept
   * @returns {string | null}
   */
  const keptProblem = (kept) => {
    const decs = [...kept.matchAll(/DEC-(\d+)/g)].map((found) => `DEC-${found[1]}`);
    if (decs.length > 0) {
      const missing = decs.find((dec) => !ctx.decisionIds.has(dec));
      return missing ? `kept "${kept}" cites ${missing}, which decisions-index.yaml does not list` : null;
    }
    const tag = /@(tier|use|avoid|states|madeof)\b/.test(kept);
    const part = [...ctx.parts.keys()].some((name) => kept.includes(name));
    if (tag && part) return null;
    if (ctx.book.rules.some((slug) => kept.includes(slug))) return null;
    return `kept "${kept}" cites no DEC, contract tag or rule slug`;
  };

  for (const row of Array.isArray(doc.decisions) ? doc.decisions : []) {
    const choice = String(row?.choice ?? '');
    const kept = String(row?.kept ?? '').trim();
    if (!kept) reds.push({ check: 'retire-fork', text: `decision "${choice}" has no kept: name the DEC, contract tag or rule it now lives in` });
    else {
      const problem = keptProblem(kept);
      if (problem) reds.push({ check: 'retire-fork', text: problem });
    }
  }

  for (const [name, design] of partDesigns) {
    if (String(design.json.status ?? '') === 'dropped') continue;
    for (const row of Array.isArray(design.json.forks) ? design.json.forks : []) {
      const choice = String(row?.choice ?? '');
      const kept = String(row?.kept ?? '').trim();
      if (!kept) reds.push({ check: 'retire-fork', text: `fork "${choice}" in ${design.file} has no kept` });
      else {
        const problem = keptProblem(kept);
        if (problem) reds.push({ check: 'retire-fork', text: problem });
      }
    }
    void name;
  }

  return reds;
}
