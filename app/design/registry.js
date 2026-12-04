// @ts-check
// The parts registry and the checks over it: every ui/ file's contract, the parts index, @madeof,
// citations, a T1 part's imports, state-colour ownership, and the part designs that wait on a
// built part. Ported from Trawler's scripts/design-registry.mjs and scripts/design-citations.mjs,
// with Keel's tree (app/src/window) and messages. node:fs only.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { contractOfDesign, entry, split, tierBlocks } from './contract.js';

/**
 * @typedef {{check: string, subject: string, text: string}} Red
 * @typedef {import('./contract.js').Entry} Entry
 * @typedef {{file: string, json: any}} PartDesign
 * @typedef {{names: Set<string>, packages: Set<string>, exists: (path: string) => boolean}} Tree
 */

const NAME = /\b[A-Z][a-z0-9]+(?:[A-Z][a-z0-9]+)+\b/g;
const PATH = /\b[\w./-]*\w\.(?:tsx?|mjs|js|json|html|rs)\b(?::\d+)?/g;
const TIER_INDEX = { T1: 1, T2: 2, T3: 3 };

/** @param {string} text @returns {string} */
/** @param {string} text @returns {string} */
const fold = (text) => text.toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * Read every ui/ part: its entry, the files with no contract, the files whose contract is broken.
 * @param {string} uiDir
 * @returns {{entries: Entry[], waived: string[], broken: {name: string, error: string}[], sources: Map<string, string>}}
 */
export function readParts(uiDir) {
  /** @type {Entry[]} */
  const entries = [];
  /** @type {string[]} */
  const waived = [];
  /** @type {{name: string, error: string}[]} */
  const broken = [];
  /** @type {Map<string, string>} */
  const sources = new Map();
  const files = existsSync(uiDir)
    ? readdirSync(uiDir)
        .filter((file) => file.endsWith('.tsx') && !file.includes('.test.') && file !== 'index.ts')
        .sort()
    : [];
  for (const file of files) {
    const name = file.replace(/\.tsx$/, '');
    const source = readFileSync(join(uiDir, file), 'utf8');
    sources.set(name, source);
    let found = null;
    try {
      found = entry(source, name);
    } catch (error) {
      broken.push({ name, error: error instanceof Error ? error.message : String(error) });
      waived.push(name);
      continue;
    }
    if (found === null) waived.push(name);
    else entries.push(found);
  }
  return { entries, waived, broken, sources };
}

/**
 * The capitalised names a parts index exports.
 * @param {string} source
 * @returns {string[]}
 */
export function indexExports(source) {
  /** @type {string[]} */
  const names = [];
  for (const found of source.matchAll(/export\s*(?:type\s*)?\{([^}]*)\}\s*from\s*['"][^'"]+['"]/g)) {
    for (const part of (found[1] ?? '').split(',')) {
      const raw = part.trim().replace(/^type\s+/, '');
      const local = raw.split(/\s+as\s+/).pop()?.trim() ?? '';
      if (/^[A-Z]/.test(local)) names.push(local);
    }
  }
  for (const found of source.matchAll(/export\s*\*\s*from\s*['"]([^'"]+)['"]/g)) {
    const base = (found[1] ?? '').replace(/.*\//, '').replace(/\.tsx?$/, '');
    if (/^[A-Z]/.test(base)) names.push(base);
  }
  return names;
}

/**
 * @param {string[]} exported
 * @param {Entry[]} entries
 * @returns {Red[]}
 */
export function indexMismatch(exported, entries) {
  /** @type {Red[]} */
  const reds = [];
  const contracted = new Set(entries.map((part) => part.name));
  const found = new Set(exported);
  for (const name of found) {
    if (!contracted.has(name)) reds.push({ check: 'index-mismatch', subject: name, text: `${name} is exported by ui/index.ts but has no contract` });
  }
  for (const part of entries) {
    if (!found.has(part.name)) reds.push({ check: 'index-mismatch', subject: part.name, text: `${part.name} has a contract but ui/index.ts does not export it` });
  }
  return reds;
}

/**
 * @param {Entry[]} entries
 * @returns {Red[]}
 */
export function madeofProblems(entries) {
  /** @type {Red[]} */
  const reds = [];
  const byName = new Map(entries.map((part) => [part.name, part]));
  for (const part of entries) {
    for (const item of part.madeof) {
      if (item === part.name) {
        reds.push({ check: 'madeof-unknown', subject: part.name, text: `${part.name} @madeof names itself` });
        continue;
      }
      const member = byName.get(item);
      if (!member) {
        reds.push({ check: 'madeof-unknown', subject: part.name, text: `${part.name} @madeof names ${item}, which is not a part with a contract` });
        continue;
      }
      if (TIER_INDEX[member.tier] > TIER_INDEX[part.tier]) {
        reds.push({ check: 'madeof-tier', subject: part.name, text: `${part.name} (${part.tier}) is made of ${item} (${member.tier}): a part is made of parts at or below its tier` });
      }
    }
  }
  return reds;
}

/** @param {string} dir @returns {string[]} */
function sourceFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((found) => {
    const path = join(dir, found.name);
    if (found.isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(found.name) ? [path] : [];
  });
}

/** @param {string} source @returns {Set<string>} */
function declared(source) {
  const names = new Set();
  for (const found of source.matchAll(/export\s+(?:default\s+)?(?:async\s+)?(?:function|const|let|var|class|type|interface|enum)\s+([A-Za-z_$][\w$]*)/g)) names.add(found[1] ?? '');
  for (const found of source.matchAll(/export\s*(?:type\s*)?\{([^}]*)\}/g)) {
    for (const name of identifiers(found[1] ?? '')) names.add(name);
  }
  return names;
}

/** @param {string} source @returns {Set<string>} */
function imported(source) {
  const names = new Set();
  for (const found of source.matchAll(/import\s+([\s\S]*?)\s+from\s+["']/g)) {
    for (const name of identifiers(found[1] ?? '')) names.add(name);
  }
  return names;
}

/** @param {string} clause @returns {string[]} */
function identifiers(clause) {
  return clause
    .replace(/[{}]/g, ' ')
    .split(',')
    .map((part) => part.trim().replace(/^type\s+/, '').split(/\s+as\s+/).pop()?.trim() ?? '')
    .filter((name) => /^[A-Za-z_$][\w$]*$/.test(name));
}

/**
 * Every name and path the window's tree can reach, derived from what it declares and imports,
 * the app's dependencies, and what git tracks.
 * @param {string} windowDir
 * @param {{dependencies?: Record<string, string>, devDependencies?: Record<string, string>}} pkgJson
 * @param {string[]} tracked
 * @returns {Tree}
 */
export function reachable(windowDir, pkgJson, tracked) {
  const names = new Set();
  if (existsSync(windowDir)) {
    for (const file of sourceFiles(windowDir)) {
      const source = readFileSync(file, 'utf8');
      for (const name of declared(source)) names.add(name);
      for (const name of imported(source)) names.add(name);
      if (!file.includes('.test.')) names.add(file.replace(/.*\/|\.tsx?$/g, ''));
    }
  }
  const packages = new Set(
    Object.keys({ ...pkgJson.dependencies, ...pkgJson.devDependencies })
      .flatMap((dep) => dep.replace(/^@/, '').split('/'))
      .map(fold),
  );
  const trackedSet = new Set(tracked.flatMap((path) => [path, path.replace(/.*\//, '')]));
  return { names, packages, exists: (path) => trackedSet.has(path) };
}

/**
 * @param {string} block
 * @param {Tree} tree
 * @returns {string[]}
 */
export function refusals(block, tree) {
  /** @type {string[]} */
  const found = [];
  for (const match of block.matchAll(PATH)) {
    const citation = match[0] ?? '';
    if (!tree.exists(citation.split(':')[0] ?? '')) found.push(citation);
  }
  for (const match of block.matchAll(NAME)) {
    const citation = match[0] ?? '';
    if (!tree.names.has(citation) && !tree.packages.has(fold(citation))) found.push(citation);
  }
  return [...new Set(found)];
}

/**
 * @param {Entry[]} entries
 * @param {Map<string, string>} sources
 * @param {Tree} tree
 * @returns {Red[]}
 */
export function unresolved(entries, sources, tree) {
  /** @type {Red[]} */
  const reds = [];
  for (const part of entries) {
    const block = tierBlocks(sources.get(part.name) ?? '')[0] ?? '';
    for (const citation of refusals(block, tree)) {
      reds.push({ check: 'unresolved', subject: part.name, text: `${part.name} cites ${citation}, which nothing in the tree declares, imports or tracks` });
    }
  }
  return reds;
}

/**
 * @param {string} source
 * @returns {string[]}
 */
function importSpecs(source) {
  /** @type {string[]} */
  const specs = [];
  for (const found of source.matchAll(/from\s+['"]([^'"]+)['"]/g)) specs.push(found[1] ?? '');
  for (const found of source.matchAll(/import\s+['"]([^'"]+)['"]/g)) specs.push(found[1] ?? '');
  return [...new Set(specs)];
}

/**
 * @param {Entry[]} entries
 * @param {Map<string, string>} sources
 * @returns {Red[]}
 */
export function t1Imports(entries, sources) {
  /** @type {Red[]} */
  const reds = [];
  const t1 = new Set(entries.filter((part) => part.tier === 'T1').map((part) => part.name));
  for (const part of entries) {
    if (part.tier !== 'T1') continue;
    for (const spec of importSpecs(sources.get(part.name) ?? '')) {
      const local = /^\.\/([^/]+)\.tsx$/.exec(spec);
      const localName = local ? (local[1] ?? '') : '';
      if (spec === 'react' || spec.startsWith('react/')) continue;
      if (local && t1.has(localName)) continue;
      reds.push({ check: 't1-imports', subject: part.name, text: `${part.name} is T1 but imports ${spec}: a T1 part imports only react and other T1 parts` });
    }
  }
  return reds;
}

/**
 * @param {{path: string, text: string}[]} files
 * @param {string[]} colours
 * @param {Record<string, string[]>} owners
 * @returns {Red[]}
 */
export function stateColours(files, colours, owners) {
  /** @type {Red[]} */
  const reds = [];
  // The colour may sit after side or offset modifiers (border-t-problem, ring-offset-problem,
  // divide-x-problem): a state colour anywhere in a utility is a red.
  const pattern = new RegExp(
    `\\b(?:[\\w-]+:)*(?:bg|text|border|ring|outline|fill|stroke|decoration|divide|from|via|to|shadow|accent|caret|placeholder)-(?:[\\w-]+-)*(?:on-)?(${colours.join('|')})\\b`,
    'g',
  );
  for (const file of files) {
    /** @type {Map<string, Set<string>>} */
    const byColour = new Map();
    for (const found of file.text.matchAll(pattern)) {
      const colour = found[1] ?? '';
      if (!byColour.has(colour)) byColour.set(colour, new Set());
      byColour.get(colour)?.add(found[0] ?? '');
    }
    const part = file.path.startsWith('ui/') && file.path.endsWith('.tsx') ? file.path.slice(3).replace(/\.tsx$/, '') : null;
    for (const [colour, classes] of byColour) {
      if (part !== null && (owners[colour] ?? []).includes(part)) continue;
      const allowed = owners[colour] ?? [];
      const only = allowed.length > 0 ? allowed.join(', ') : 'no part yet';
      reds.push({ check: 'state-colour', subject: file.path, text: `${file.path} draws ${[...classes].join(', ')}: only ${only} may draw ${colour}` });
    }
  }
  return reds;
}

/** @param {string} dir @param {string} base @returns {string[]} */
function windowFiles(dir, base) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((found) => {
    const path = join(dir, found.name);
    if (found.isDirectory()) return windowFiles(path, base);
    return /\.(?:html|js|jsx|mjs|cjs|ts|tsx|mts|cts|css)$/.test(found.name)
      ? [/** @type {string} */ (relative(base, path))]
      : [];
  });
}

/**
 * @param {Entry} part
 * @param {PartDesign} design
 * @returns {string | null}
 */
function driftField(part, design) {
  /** @param {unknown} value */
  const foldText = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();
  const reg = (() => {
    try {
      return entry(contractOfDesign(String(design.json.contract ?? '')), part.name);
    } catch {
      return null;
    }
  })();
  if (!reg) return null;
  const pairs = [
    ['summary', foldText(part.summary), foldText(reg.summary)],
    ['tier', part.tier, reg.tier],
    ['use', foldText(part.use), foldText(reg.use)],
    ['avoid', foldText(part.avoid), foldText(reg.avoid)],
    ['states', foldText(part.states), foldText(reg.states)],
    ['madeof', split(part.madeof.join(' · ')).join(' · '), split(reg.madeof.join(' · ')).join(' · ')],
  ];
  for (const [field, mine, theirs] of pairs) if (mine !== theirs) return String(field);
  return null;
}

/**
 * A screen that draws its own native control, counted by its opening tags after its /* *\/ comments
 * are removed. The tag list is the rule book's T0 row (book.js t0), never written here; the match
 * is case-sensitive, so a part (<Button>) is not a native tag.
 * @param {{path: string, text: string}[]} files
 * @param {string[]} t0
 * @returns {Red[]}
 */
export function handDrawn(files, t0) {
  /** @type {Red[]} */
  const reds = [];
  if (t0.length === 0) return reds;
  const pattern = new RegExp(`<(${t0.join('|')})(?=[\\s>/])`, 'g');
  for (const file of files) {
    if (!/^screens\/[^/]+\.tsx$/.test(file.path)) continue;
    const source = file.text.replace(/\/\*[\s\S]*?\*\//g, '');
    /** @type {Map<string, number>} */
    const counts = new Map();
    for (const found of source.matchAll(pattern)) {
      const tag = found[1] ?? '';
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
    if (counts.size === 0) continue;
    const n = [...counts.values()].reduce((sum, count) => sum + count, 0);
    const list = [...counts].map(([tag, count]) => `${tag} ${count}`).join(', ');
    reds.push({
      check: 'hand-drawn',
      subject: file.path,
      text: `${file.path} draws ${n} native control${n === 1 ? '' : 's'} (${list}): a screen is built from parts; use one from the parts list or propose one`,
    });
  }
  return reds;
}

/**
 * @param {{uiDir: string, windowDir: string, pkgJson: any, tracked: string[], colours: string[],
 *   owners: Record<string, string[]>, partDesigns: Map<string, PartDesign>, t0?: string[]}} input
 * @returns {Red[]}
 */
export function partChecks(input) {
  const { uiDir, windowDir, pkgJson, tracked, colours, owners, partDesigns } = input;
  const parts = readParts(uiDir);
  /** @type {Red[]} */
  const reds = [];

  const brokenNames = new Set(parts.broken.map((found) => found.name));
  for (const name of parts.waived) {
    if (brokenNames.has(name)) continue;
    reds.push({ check: 'no-contract', subject: name, text: `${name} has no contract: no /** */ block with @tier` });
  }
  for (const found of parts.broken) reds.push({ check: 'bad-contract', subject: found.name, text: found.error });

  const indexPath = join(uiDir, 'index.ts');
  if (!existsSync(indexPath)) {
    reds.push({ check: 'no-index', subject: 'ui/index.ts', text: 'ui/index.ts does not exist: screens have no parts index' });
  } else {
    reds.push(...indexMismatch(indexExports(readFileSync(indexPath, 'utf8')), parts.entries));
  }

  reds.push(...madeofProblems(parts.entries));
  const tree = reachable(windowDir, pkgJson, tracked);
  reds.push(...unresolved(parts.entries, parts.sources, tree));
  reds.push(...t1Imports(parts.entries, parts.sources));

  const files = windowFiles(windowDir, windowDir)
    .sort()
    .map((path) => ({ path, text: readFileSync(join(windowDir, path), 'utf8') }));
  reds.push(...stateColours(files, colours, owners));
  reds.push(...handDrawn(files, input.t0 ?? []));

  for (const part of parts.entries) {
    const design = partDesigns.get(part.name);
    if (!design) continue;
    const status = String(design.json.status ?? '');
    if (status === 'draft' || status === 'ready') {
      reds.push({ check: 'part-design-open', subject: part.name, text: `${part.name} is built but its part design ${design.file} is still ${status}: mark it built` });
    }
    if (status === 'built') {
      const field = driftField(part, design);
      if (field !== null) reds.push({ check: 'part-drift', subject: part.name, text: `${part.name}'s contract in code differs from its part design ${design.file} at ${field}` });
    }
  }
  return reds;
}

/**
 * The parts a contract's @avoid cites whole (its redirects).
 * @param {Entry} part
 * @param {Entry[]} entries
 * @returns {string[]}
 */
export function redirectsOf(part, entries) {
  return entries.map((other) => other.name).filter((name) => new RegExp(`\\b${name}\\b`).test(part.avoid));
}

export { dirname };
