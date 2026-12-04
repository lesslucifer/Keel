// @ts-check
// The hand-off accounting: every changed screen or part file is built by a ready or built design
// doc's builds list or explained by one row of a hand-off list, a new one only by a design doc, and
// at the epic's end every part design the epic added is built or dropped and every design file it
// added is retired. Pure: parsed git output and JSON in, lines and reds out. No node: import.

/**
 * @typedef {{check: string, subject: string, text: string}} Red
 * @typedef {{status: 'A' | 'M' | 'D', path: string}} Change
 * @typedef {{path: string, why: string}} Row
 * @typedef {{file: string, path: string, json: any, retired: boolean, added: boolean, inRange: boolean}} Design
 * @typedef {{file: string, path: string, json: any}} Handoff
 */

/** The checks in the order their reds print. */
export const HANDOFF_CHECKS = ['handoff-new', 'handoff-uncovered', 'handoff-row', 'handoff-unbuilt', 'handoff-unretired'];

const SCREEN = /^app\/src\/window\/screens\/[^/]+\.tsx$/;
const PART = /^app\/src\/window\/ui\/[^/]+\.tsx$/;

/**
 * 'screen' or 'part' for a repo-relative .tsx directly in those two folders, else null.
 * @param {string} path
 * @returns {'screen' | 'part' | null}
 */
export function surfaceOf(path) {
  if (SCREEN.test(path)) return 'screen';
  if (PART.test(path)) return 'part';
  return null;
}

/**
 * parse `git diff --name-status --no-renames`: tab-separated status and path; T reads as M;
 * blank lines and any other letter are skipped.
 * @param {string} text
 * @returns {Change[]}
 */
export function parseNameStatus(text) {
  /** @type {Change[]} */
  const changes = [];
  for (const line of text.split('\n')) {
    const found = /^([A-Z])\t(.+)$/.exec(line);
    if (!found) continue;
    const letter = found[1] ?? '';
    const path = found[2] ?? '';
    if (letter === 'A' || letter === 'D') changes.push({ status: letter, path });
    else if (letter === 'M' || letter === 'T') changes.push({ status: 'M', path });
  }
  return changes;
}

/**
 * parse `git log --diff-filter=D --name-only --format=commit %H`: 'commit <sha>' lines then paths,
 * newest first as git prints them.
 * @param {string} text
 * @returns {{sha: string, path: string}[]}
 */
export function parseDeleted(text) {
  /** @type {{sha: string, path: string}[]} */
  const deleted = [];
  let sha = null;
  for (const line of text.split('\n')) {
    const commit = /^commit ([0-9a-f]+)$/.exec(line);
    if (commit) {
      sha = commit[1] ?? '';
      continue;
    }
    const path = line.trim();
    if (sha === null || path === '') continue;
    deleted.push({ sha, path });
  }
  return deleted;
}

/**
 * A hand-off list: [{path, why}], every row with a path and a why and no repeated path. Bad rows
 * are handoff-row reds; the good rows are kept.
 * @param {unknown} json
 * @param {string} file
 * @returns {{rows: Row[], reds: Red[]}}
 */
export function readHandoff(json, file) {
  /** @param {string} text @returns {Red} */
  const bad = (text) => ({ check: 'handoff-row', subject: file, text });
  /** @type {Row[]} */
  const rows = [];
  /** @type {Red[]} */
  const reds = [];
  if (!Array.isArray(json)) return { rows, reds: [bad('not [{path, why}]')] };
  /** @type {Map<string, number>} */
  const seen = new Map();
  json.forEach((item, index) => {
    const n = index + 1;
    if (item === null || typeof item !== 'object' || Array.isArray(item)) {
      reds.push(bad('not [{path, why}]'));
      return;
    }
    const { path, why } = /** @type {{path?: unknown, why?: unknown}} */ (item);
    const pathText = typeof path === 'string' ? path.trim() : '';
    const whyText = typeof why === 'string' ? why.trim() : '';
    if (pathText === '') {
      reds.push(bad(`row ${n} has no path`));
      return;
    }
    if (whyText === '') {
      reds.push(bad(`row ${n} (${pathText}) has no why`));
      return;
    }
    if (seen.has(pathText)) {
      reds.push(bad(`row ${n} repeats ${pathText}`));
      return;
    }
    seen.set(pathText, n);
    rows.push({ path: pathText, why: whyText });
  });
  return { rows, reds };
}

/**
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
const byFile = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The hand-off accounting over a commit range.
 * @param {{base: string, epicEnd: boolean, changed: Change[], designs: Design[],
 *   handoffs: Handoff[], contracted: Set<string>}} input
 * @returns {{lines: string[], reds: Red[], code: 0 | 1}}
 */
export function account(input) {
  const { base, epicEnd, changed, designs, handoffs, contracted } = input;
  /** @type {Red[]} */
  const reds = [];

  const sortedDesigns = [...designs].sort((a, b) => byFile(a.file, b.file));
  const sortedHandoffs = [...handoffs].sort((a, b) => byFile(a.file, b.file));

  /** @type {{file: string, path: string, why: string}[]} */
  const rows = [];
  for (const handoff of sortedHandoffs) {
    const read = readHandoff(handoff.json, handoff.file);
    reds.push(...read.reds);
    for (const row of read.rows) rows.push({ file: handoff.file, path: row.path, why: row.why });
  }

  // One answer per file: a path answered by rows in more than one hand-off list is a handoff-row
  // red, and neither answer explains it (a second answer is never picked silently).
  /** @type {Map<string, string[]>} */
  const answerFiles = new Map();
  for (const row of rows) {
    const files = answerFiles.get(row.path) ?? [];
    if (!files.includes(row.file)) files.push(row.file);
    answerFiles.set(row.path, files);
  }
  /** @type {Set<string>} */
  const secondAnswer = new Set();
  for (const [path, files] of answerFiles) {
    if (files.length < 2) continue;
    secondAnswer.add(path);
    const sorted = [...files].sort(byFile);
    reds.push({ check: 'handoff-row', subject: sorted[1] ?? '', text: `${path} is answered in more than one hand-off file (${sorted.join(', ')}): one answer per file` });
  }

  const surfaces = changed.filter((change) => surfaceOf(change.path) !== null);
  const statusOf = new Map(surfaces.map((change) => [change.path, change.status]));

  /** @param {string} path @returns {Design | null} */
  const coverage = (path) =>
    sortedDesigns.find(
      (design) =>
        design.json !== null &&
        typeof design.json === 'object' &&
        design.json.kind === 'screen-design' &&
        (design.json.status === 'ready' || design.json.status === 'built') &&
        Array.isArray(design.json.builds) &&
        design.json.builds.map(String).includes(path),
    ) ?? null;

  /** @type {string[]} */
  const designLines = sortedDesigns
    .filter((design) => design.inRange)
    .map((design) => {
      const known = design.json !== null && typeof design.json === 'object';
      const kind = known ? String(design.json.kind ?? '?') : '?';
      const status = known ? String(design.json.status ?? '?') : '?';
      return `design  ${design.file}  ${kind}  ${status}${design.retired ? '  retired' : ''}`;
    });
  const lines = [`since ${base}: ${surfaces.length} screen or part files changed, ${designLines.length} design files`, ...designLines];

  // A row that names no changed screen or part explains nothing; a row for a new file is answered
  // by handoff-new, not doubled.
  for (const row of rows) {
    if (surfaceOf(row.path) === null) {
      reds.push({ check: 'handoff-row', subject: row.file, text: `${row.path} is in the hand-off list, but the range does not change it as a screen or part` });
      continue;
    }
    if (statusOf.has(row.path)) continue;
    reds.push({ check: 'handoff-row', subject: row.file, text: `${row.path} is in the hand-off list, but the range does not change it as a screen or part` });
  }

  /** @type {string[]} */
  const fileLines = [];
  for (const change of [...surfaces].sort((a, b) => byFile(a.path, b.path))) {
    if (secondAnswer.has(change.path)) continue; // the handoff-row red stands in for this line
    const doc = coverage(change.path);
    const mine = rows.filter((row) => row.path === change.path);
    if (change.status === 'A') {
      if (doc) fileLines.push(`new  ${change.path}  built by ${doc.file}`);
      else reds.push({ check: 'handoff-new', subject: change.path, text: `${change.path} is new: a new screen or part is built by a design doc's builds list; a hand-off row never explains one` });
      continue;
    }
    const label = change.status === 'D' ? 'deleted' : 'changed';
    if (doc && mine.length > 0) {
      reds.push({ check: 'handoff-row', subject: mine[0]?.file ?? '', text: `${change.path} is built by ${doc.file} and explained: keep one` });
    } else if (doc) {
      fileLines.push(`${label}  ${change.path}  built by ${doc.file}`);
    } else if (mine.length > 0) {
      fileLines.push(`${label}  ${change.path}  explained: ${mine[0]?.why ?? ''}`);
    } else {
      reds.push({ check: 'handoff-uncovered', subject: change.path, text: `${change.path} changed, but no ready or built design doc builds it and no hand-off row explains it` });
    }
  }
  lines.push(...fileLines);

  if (epicEnd) {
    for (const design of sortedDesigns) {
      if (!design.added) continue;
      const known = design.json !== null && typeof design.json === 'object';
      const kind = known ? design.json.kind : null;
      const name = known && typeof design.json.name === 'string' ? design.json.name : '';
      const status = known ? String(design.json.status ?? '') : '';
      if (kind === 'part-design') {
        if (status === 'draft' || status === 'ready') {
          reds.push({ check: 'handoff-unbuilt', subject: design.file, text: `${name}'s part design is ${status} at the epic's end: build it or drop it with a reason` });
          continue;
        }
        if (status === 'built' && !contracted.has(name)) {
          reds.push({ check: 'handoff-unbuilt', subject: design.file, text: `${name}'s part design is built, but ui/${name}.tsx has no complete contract` });
          continue;
        }
      }
      if (!design.retired) {
        reds.push({ check: 'handoff-unretired', subject: design.file, text: `${design.path} is still in docs/work at the epic's end: retire it (pnpm design --retire, then archive)` });
      }
    }
  }

  reds.sort((a, b) => HANDOFF_CHECKS.indexOf(a.check) - HANDOFF_CHECKS.indexOf(b.check) || byFile(a.subject, b.subject));
  for (const red of reds) lines.push(`RED  ${red.check}  ${red.subject}  ${red.text}`);
  const flag = epicEnd ? ' --epic-end' : '';
  lines.push(`design --since ${base}${flag}: ${reds.length === 0 ? 'green' : `${reds.length} red`}`);
  return { lines, reds, code: reds.length === 0 ? 0 : 1 };
}
