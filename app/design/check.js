// @ts-check
// pnpm design: the checker. Reads every part in app/src/window/ui, every design doc in docs/work
// and the rule book, prints each red with its check id, and exits 1 on an open red, a stale
// waiver or a bad waiver. Also the doc check (--doc), the retire check (--retire) and the parts
// list (--parts). Every path is resolved from this file, never the cwd.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { entry } from './contract.js';
import { account, HANDOFF_CHECKS, parseDeleted, parseNameStatus } from './handoff.js';
import { readBook } from './book.js';
import { partDesignProblems, retireProblems, screenDocProblems } from './docs.js';
import { partChecks, readParts, redirectsOf } from './registry.js';
import { applyWaivers, readWaivers } from './waivers.js';

/**
 * @typedef {{check: string, subject?: string, text: string}} Red
 * @typedef {{APP: string, REPO: string, UI: string, WINDOW: string, WORK: string, BOOK: string,
 *   INDEX: string, WAIVERS: string, tracked?: string[]}} Paths
 * @typedef {{lines: string[], code: 0 | 1 | 2, stderr?: string[]}} Result
 */

const HERE = dirname(fileURLToPath(import.meta.url));
const APP = resolve(HERE, '..');
const REPO = resolve(APP, '..');

/** The checker's paths, resolved from this file. */
export const PATHS = {
  APP,
  REPO,
  UI: join(APP, 'src/window/ui'),
  WINDOW: join(APP, 'src/window'),
  WORK: join(REPO, 'docs/work'),
  BOOK: join(REPO, 'docs/decisions/app-rules.html'),
  INDEX: join(REPO, 'docs/decisions/decisions-index.yaml'),
  WAIVERS: join(APP, 'design/waivers.json'),
};

/** The checks in the order their reds print. */
const PART_ORDER = [
  'no-contract',
  'bad-contract',
  'no-index',
  'index-mismatch',
  'madeof-unknown',
  'madeof-tier',
  'unresolved',
  't1-imports',
  'state-colour',
  'hand-drawn',
  'part-design-open',
  'part-drift',
];

/** The screen design, part design and retire checks, in the book's checks-table order. */
const DOC_ORDER = [
  'doc-field',
  'doc-given',
  'doc-part',
  'doc-proposal',
  'doc-states',
  'doc-keys',
  'doc-words',
  'doc-colour',
  'doc-rules',
  'doc-built',
  'pd-field',
  'pd-contract',
  'pd-avoid',
  'pd-dropped',
  'pd-doc',
  'retire-status',
  'retire-unbuilt',
  'retire-fork',
];

/** Every check id, in the order the book's checks table lists them. */
export const CHECKS = [...PART_ORDER, ...DOC_ORDER, ...HANDOFF_CHECKS];

const USAGE = 'usage: design [--doc <file> | --retire <file> | --parts | --since <base> [--epic-end]]';

/**
 * @param {string} workDir
 * @returns {{file: string, json: any, error: string | null}[]}
 */
function readDesignDocs(workDir) {
  if (!existsSync(workDir)) return [];
  return readdirSync(workDir)
    .filter((file) => file.endsWith('-design.json'))
    .sort()
    .map((file) => {
      try {
        const json = JSON.parse(readFileSync(join(workDir, file), 'utf8'));
        // A JSON that is not an object (null, an array, a scalar) is not a design doc.
        if (json === null || typeof json !== 'object' || Array.isArray(json)) return { file, json: null, error: 'does not parse' };
        return { file, json, error: null };
      } catch {
        return { file, json: null, error: 'does not parse' };
      }
    });
}

/**
 * @param {unknown} value
 * @returns {boolean}
 */
function isDesign(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * @param {string} indexPath
 * @returns {Set<string>}
 */
function decisionIds(indexPath) {
  if (!existsSync(indexPath)) return new Set();
  const found = [];
  for (const line of readFileSync(indexPath, 'utf8').split('\n')) {
    const match = /^\s*-\s*id:\s*(DEC-\d+)\s*$/.exec(line);
    if (match) found.push(match[1] ?? '');
  }
  return new Set(found);
}

/**
 * @param {{entries: import('./contract.js').Entry[], sources: Map<string, string>}} parts
 * @returns {(name: string) => string | null}
 */
function pressableOf(parts) {
  return (name) => {
    const source = parts.sources.get(name) ?? '';
    const found = /\b(on[A-Z]\w*)\??\s*:/.exec(source);
    return found ? (found[1] ?? null) : null;
  };
}

/**
 * @param {import('./book.js').Book} book
 * @param {ReturnType<typeof readParts>} parts
 * @param {{file: string, json: any, error: string | null}[]} docs
 * @param {Paths} paths
 * @returns {import('./docs.js').Ctx}
 */
function contextFor(book, parts, docs, paths) {
  const partDesigns = new Map();
  for (const doc of docs) {
    if (doc.json && doc.json.kind === 'part-design' && typeof doc.json.name === 'string') partDesigns.set(doc.json.name, { file: doc.file, json: doc.json });
  }
  const proposedAnywhere = new Set(partDesigns.keys());
  for (const doc of docs) {
    if (doc.json && Array.isArray(doc.json.proposals)) for (const name of doc.json.proposals) proposedAnywhere.add(String(name));
  }
  return {
    book,
    parts: new Map(parts.entries.map((part) => [part.name, part])),
    pressable: pressableOf(parts),
    partDesigns,
    proposedAnywhere,
    workFiles: new Set(docs.map((doc) => doc.file)),
    exists: (repoPath) => existsSync(join(paths.REPO, repoPath)),
    decisionIds: decisionIds(paths.INDEX),
  };
}

/**
 * @param {string} arg
 * @returns {string}
 */
function absolute(arg) {
  return isAbsolute(arg) ? arg : resolve(process.cwd(), arg);
}

/**
 * @param {string[]} argv
 * @param {Paths} [paths]
 * @returns {Result}
 */
export function run(argv, paths = PATHS) {
  const mode = argv[0];
  if (argv.length === 0) return plain(paths);
  if (mode === '--parts' && argv.length === 1) return partsList(paths);
  if (mode === '--doc' && argv.length === 2) return docCheck(absolute(argv[1] ?? ''), paths);
  if (mode === '--retire' && argv.length === 2) return retireCheck(absolute(argv[1] ?? ''), paths);
  if (mode === '--since' && argv.length === 2 && argv[1]) return sinceCheck(argv[1], false, paths);
  if (mode === '--since' && argv.length === 3 && argv[1] && argv[2] === '--epic-end') return sinceCheck(argv[1], true, paths);
  return { lines: [], code: 2, stderr: [USAGE] };
}

/**
 * @param {Paths} paths
 * @returns {import('./book.js').Book}
 */
function loadBook(paths) {
  return readBook(readFileSync(paths.BOOK, 'utf8'));
}

/**
 * @param {Paths} paths
 * @returns {string[]}
 */
function trackedFiles(paths) {
  if (paths.tracked) return paths.tracked;
  try {
    return execFileSync('git', ['-C', paths.REPO, 'ls-files'], { encoding: 'utf8' })
      .split('\n')
      .filter(Boolean);
  } catch {
    return [];
  }
}

/**
 * @param {Paths} paths
 * @returns {Result}
 */
function plain(paths) {
  let book;
  try {
    book = loadBook(paths);
  } catch (error) {
    return { lines: [`BAD book ${error instanceof Error ? error.message : String(error)}`], code: 1 };
  }
  const parts = readParts(paths.UI);
  const docs = readDesignDocs(paths.WORK);
  const ctx = contextFor(book, parts, docs, paths);
  const pkgJson = JSON.parse(readFileSync(join(paths.APP, 'package.json'), 'utf8'));

  const partReds = partChecks({
    uiDir: paths.UI,
    windowDir: paths.WINDOW,
    pkgJson,
    tracked: trackedFiles(paths),
    colours: book.colours,
    owners: book.colourOwners,
    partDesigns: ctx.partDesigns,
    t0: book.t0,
  });
  /** @param {Red} a @param {Red} b @returns {number} */
  const order = (a, b) => PART_ORDER.indexOf(a.check) - PART_ORDER.indexOf(b.check) || ((a.subject ?? '') < (b.subject ?? '') ? -1 : (a.subject ?? '') > (b.subject ?? '') ? 1 : 0);
  partReds.sort(order);

  /** @type {import('./waivers.js').Waiver[]} */
  let waivers = [];
  /** @type {{n: number, why: string}[]} */
  let bad = [];
  if (existsSync(paths.WAIVERS)) {
    /** @type {unknown} */
    let parsed;
    let readIt = true;
    try {
      parsed = JSON.parse(readFileSync(paths.WAIVERS, 'utf8'));
    } catch {
      // A malformed file is a BAD waiver, like every other parse failure: a red, never a stack trace.
      bad = [{ n: 1, why: 'waivers.json does not parse' }];
      readIt = false;
    }
    if (readIt) {
      const read = readWaivers(parsed);
      waivers = read.waivers;
      bad = read.bad;
    }
  } else {
    bad = [{ n: 1, why: 'waivers.json is missing' }];
  }

  /** @type {string[]} */
  const lines = [];
  let waited = 0;
  let opened = 0;
  const paired = applyWaivers(partReds, waivers);
  const reasonOf = new Map(paired.waived.map(({ red, reason }) => [red, reason]));
  for (const red of partReds) {
    const reason = reasonOf.get(red);
    if (reason !== undefined) {
      waited += 1;
      lines.push(`RED waived  ${red.check}  ${red.subject ?? ''}  ${reason}`);
    } else {
      opened += 1;
      lines.push(`RED open  ${red.check}  ${red.subject ?? ''}  ${red.text}`);
    }
  }

  let designDocs = 0;
  for (const doc of docs) {
    if (doc.error !== null) {
      designDocs += 1;
      opened += 1;
      lines.push(`RED open  doc-field  ${doc.file}  ${doc.error}`);
      continue;
    }
    if (doc.json.status === 'draft') continue;
    designDocs += 1;
    const reds = doc.json.kind === 'part-design' ? partDesignProblems(doc.json, ctx) : screenDocProblems(doc.json, ctx);
    for (const red of reds) {
      opened += 1;
      lines.push(`RED open  ${red.check}  ${doc.file}  ${red.text}`);
    }
  }

  const stale = paired.stale;
  for (const waiver of stale) lines.push(`STALE waiver  ${waiver.check}  ${waiver.subject}  nothing is red here: remove the waiver`);
  for (const badWaiver of bad) lines.push(`BAD waiver  ${badWaiver.n}  ${badWaiver.why}`);

  const red = waited + opened;
  lines.push(`design: ${red} red, ${waited} waived, ${opened} open, ${stale.length} stale waivers, ${designDocs} design docs`);
  return { lines, code: opened === 0 && stale.length === 0 && bad.length === 0 ? 0 : 1 };
}

/**
 * @param {Paths} paths
 * @returns {Result}
 */
function partsList(paths) {
  let book;
  try {
    book = loadBook(paths);
  } catch (error) {
    return { lines: [`BAD book ${error instanceof Error ? error.message : String(error)}`], code: 1 };
  }
  void book;
  const parts = readParts(paths.UI);
  const entries = parts.entries
    .map((part) => ({
      name: part.name,
      file: `ui/${part.name}.tsx`,
      summary: part.summary,
      tier: part.tier,
      why: part.why,
      use: part.use,
      avoid: part.avoid,
      states: part.states,
      madeof: part.madeof,
      redirects: redirectsOf(part, parts.entries),
    }))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return { lines: [JSON.stringify({ parts: entries, waived: parts.waived })], code: 0 };
}

/**
 * @param {string} file
 * @param {Paths} paths
 * @returns {Result}
 */
function docCheck(file, paths) {
  let book;
  try {
    book = loadBook(paths);
  } catch (error) {
    return { lines: [`BAD book ${error instanceof Error ? error.message : String(error)}`], code: 1 };
  }
  const parts = readParts(paths.UI);
  const docs = readDesignDocs(paths.WORK);
  const ctx = contextFor(book, parts, docs, paths);

  let doc;
  try {
    doc = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return { lines: [`RED  doc-field  ${file}  does not parse`, `design --doc: ${file} 1 red`], code: 1 };
  }
  if (!isDesign(doc)) return { lines: [`RED  doc-field  ${file}  does not parse`, `design --doc: ${file} 1 red`], code: 1 };
  const reds = doc.kind === 'part-design' ? partDesignProblems(doc, ctx) : screenDocProblems(doc, ctx);
  const lines = reds.map((red) => `RED  ${red.check}  ${file}  ${red.text}`);
  lines.push(reds.length === 0 ? `design --doc: ${file} green` : `design --doc: ${file} ${reds.length} red`);
  return { lines, code: reds.length === 0 ? 0 : 1 };
}

/**
 * @param {string} file
 * @param {Paths} paths
 * @returns {Result}
 */
function retireCheck(file, paths) {
  let book;
  try {
    book = loadBook(paths);
  } catch (error) {
    return { lines: [`BAD book ${error instanceof Error ? error.message : String(error)}`], code: 1 };
  }
  const parts = readParts(paths.UI);
  const docs = readDesignDocs(paths.WORK);
  const ctx = contextFor(book, parts, docs, paths);

  let doc;
  try {
    doc = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return { lines: [`RED  doc-field  ${file}  does not parse`, `design --retire: ${file} 1 red`], code: 1 };
  }
  if (!isDesign(doc)) return { lines: [`RED  doc-field  ${file}  does not parse`, `design --retire: ${file} 1 red`], code: 1 };

  const proposals = Array.isArray(doc.proposals) ? doc.proposals.map(String) : [];
  const mine = new Map();
  for (const name of proposals) {
    const design = ctx.partDesigns.get(name);
    if (design) mine.set(name, design);
  }

  /** @type {string[]} */
  const lines = [];
  const docReds = screenDocProblems(doc, ctx);
  for (const red of docReds) lines.push(`RED  ${red.check}  ${file}  ${red.text}`);
  for (const [name, design] of mine) {
    for (const red of partDesignProblems(design.json, ctx)) lines.push(`RED  ${red.check}  ${design.file}  ${red.text}`);
    void name;
  }
  const retireReds = retireProblems(doc, mine, ctx);
  for (const red of retireReds) lines.push(`RED  ${red.check}  ${file}  ${red.text}`);

  if (lines.length > 0) {
    lines.push(`design --retire: ${file} ${lines.length} red`);
    return { lines, code: 1 };
  }

  lines.push(`design --retire: ${file} may retire`);
  lines.push(`archive  docs/work/${file.split('/').pop()}`);
  for (const [, design] of mine) lines.push(`archive  docs/work/${design.file}`);
  lines.push('then: git rm them, keel notes write doc --distill (skill keel-distill)');
  return { lines, code: 0 };
}

/**
 * Read the commits from the merge base of a base to HEAD and account for every changed screen or
 * part file; with epicEnd, also judge every design file the range added.
 * @param {string} base
 * @param {boolean} epicEnd
 * @param {Paths} paths
 * @returns {Result}
 */
function sinceCheck(base, epicEnd, paths) {
  /** @param {string[]} args @returns {string} */
  const git = (args) => execFileSync('git', ['-C', paths.REPO, ...args], { encoding: 'utf8' });
  try {
    git(['rev-parse', '--verify', '--quiet', `${base}^{commit}`]);
  } catch {
    return { lines: [], code: 2, stderr: [`design --since: ${base} is not a commit`] };
  }
  let mergeBase;
  try {
    mergeBase = git(['merge-base', base, 'HEAD']).trim();
  } catch {
    return { lines: [], code: 2, stderr: [`design --since: ${base} shares no history with HEAD`] };
  }
  const changed = parseNameStatus(git(['diff', '--name-status', '--no-renames', mergeBase, 'HEAD']));
  const atBase = new Set(git(['ls-tree', '-r', '--name-only', mergeBase, '--', 'docs/work']).split('\n').filter(Boolean));
  const atTip = new Set(git(['ls-tree', '-r', '--name-only', 'HEAD', '--', 'docs/work']).split('\n').filter(Boolean));
  const statusOf = new Map(changed.map((change) => [change.path, change.status]));

  /**
   * A spec that is safe on `git cat-file --batch`'s line-separated stdin: no newline, NUL or `..`
   * path segment. A design doc's name is untrusted JSON, so `HEAD:…ui/<name>.tsx` is checked here
   * before it is ever joined into the batch.
   * @param {string} spec
   * @returns {boolean}
   */
  const safeSpec = (spec) => !/[\n\r\0]/.test(spec) && !/(^|\/)\.\.(\/|$)/.test(spec);

  /**
   * Read several git object specs — `HEAD:<path>`, `<sha>^:<path>` — in one `git cat-file --batch`
   * call, never one `git show` per file. A missing or unsafe object maps to null; a batch git
   * refuses falls back to a per-spec `git show` that is caught, so neither path throws.
   * @param {string[]} specs
   * @returns {Map<string, string | null>}
   */
  const readBlobs = (specs) => {
    /** @type {Map<string, string | null>} */
    const blobs = new Map();
    const unique = [...new Set(specs)];
    if (unique.length === 0) return blobs;
    const safe = unique.filter(safeSpec);
    for (const spec of unique) if (!safeSpec(spec)) blobs.set(spec, null);
    if (safe.length === 0) return blobs;
    let raw;
    try {
      raw = execFileSync('git', ['-C', paths.REPO, 'cat-file', '--batch'], { input: `${safe.join('\n')}\n`, maxBuffer: 64 * 1024 * 1024 });
    } catch {
      // A spec the batch still refuses must not crash the run: read each one as before batching did.
      for (const spec of safe) {
        try {
          blobs.set(spec, git(['show', spec]));
        } catch {
          blobs.set(spec, null);
        }
      }
      return blobs;
    }
    let at = 0;
    for (const spec of safe) {
      const lineEnd = raw.indexOf(0x0a, at);
      if (lineEnd < 0) break;
      const header = raw.toString('utf8', at, lineEnd);
      if (header.endsWith(' missing')) {
        blobs.set(spec, null);
        at = lineEnd + 1;
        continue;
      }
      const size = Number(header.split(' ')[2] ?? '');
      const start = lineEnd + 1;
      if (Number.isFinite(size)) {
        blobs.set(spec, raw.toString('utf8', start, start + size));
        at = start + size + 1;
      } else {
        blobs.set(spec, null);
        at = start;
      }
    }
    return blobs;
  };

  /** @param {string} path @returns {string} */
  const fileOf = (path) => path.replace(/.*\//, '');
  const tipDesigns = [...atTip].filter((path) => path.endsWith('-design.json')).sort();

  // A design or hand-off list the range deleted is read at its last state, from the parent of the
  // newest commit that deleted it.
  const deleted = parseDeleted(git(['log', '--no-renames', '--diff-filter=D', '--name-only', '--format=commit %H', `${mergeBase}..HEAD`, '--', 'docs/work']));
  const seen = new Set();
  /** @type {{sha: string, path: string}[]} */
  const deletedDesigns = [];
  /** @type {{sha: string, path: string}[]} */
  const deletedHandoffs = [];
  for (const found of deleted) {
    if (atTip.has(found.path) || seen.has(found.path)) continue;
    seen.add(found.path);
    if (found.path.endsWith('-design.json')) deletedDesigns.push(found);
    else if (found.path.endsWith('-handoff.json')) deletedHandoffs.push(found);
  }
  const changedHandoffs = changed.filter(
    (change) => (change.status === 'A' || change.status === 'M') && change.path.startsWith('docs/work/') && change.path.endsWith('-handoff.json'),
  );

  const blobs = readBlobs([
    ...tipDesigns.map((path) => `HEAD:${path}`),
    ...deletedDesigns.map((found) => `${found.sha}^:${found.path}`),
    ...deletedHandoffs.map((found) => `${found.sha}^:${found.path}`),
    ...changedHandoffs.map((change) => `HEAD:${change.path}`),
  ]);
  /** @param {string} spec @returns {any} */
  const jsonAt = (spec) => {
    const text = blobs.get(spec);
    if (text === null || text === undefined) return null;
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  };

  /** @type {import('./handoff.js').Design[]} */
  const designs = tipDesigns.map((path) => ({
    file: fileOf(path),
    path,
    json: jsonAt(`HEAD:${path}`),
    retired: false,
    added: !atBase.has(path),
    inRange: statusOf.has(path),
  }));
  for (const found of deletedDesigns) {
    designs.push({ file: fileOf(found.path), path: found.path, json: jsonAt(`${found.sha}^:${found.path}`), retired: true, added: !atBase.has(found.path), inRange: true });
  }

  /** @type {import('./handoff.js').Handoff[]} */
  const handoffs = [
    ...deletedHandoffs.map((found) => ({ file: fileOf(found.path), path: found.path, json: jsonAt(`${found.sha}^:${found.path}`) })),
    ...changedHandoffs.map((change) => ({ file: fileOf(change.path), path: change.path, json: jsonAt(`HEAD:${change.path}`) })),
  ];

  /** @type {Set<string>} */
  const contracted = new Set();
  if (epicEnd) {
    const added = [];
    for (const design of designs) {
      if (!design.added) continue;
      const json = design.json;
      if (json === null || typeof json !== 'object' || json.kind !== 'part-design' || typeof json.name !== 'string') continue;
      added.push({ name: json.name, spec: `HEAD:app/src/window/ui/${json.name}.tsx` });
    }
    const sources = readBlobs(added.map((item) => item.spec));
    for (const { name, spec } of added) {
      const text = sources.get(spec);
      if (text === null || text === undefined) continue;
      try {
        if (entry(text, name) !== null) contracted.add(name);
      } catch {
        // A refused contract: the part has no complete contract.
      }
    }
  }

  const result = account({ base, epicEnd, changed, designs, handoffs, contracted });
  return { lines: result.lines, code: result.code };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = run(process.argv.slice(2), PATHS);
  for (const line of result.lines) process.stdout.write(`${line}\n`);
  for (const line of result.stderr ?? []) process.stderr.write(`${line}\n`);
  process.exit(result.code);
}
