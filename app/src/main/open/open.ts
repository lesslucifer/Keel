// Open (docs/local-app.html 'The hand-off': "Open shows the committed bytes"; E-APPLIST.W6). A plan or a
// work unit's result: the tip's docs/ is copied from git into the app's folder (open/<project>/<tip>/,
// through the fixed reads only, regular files only, capped), the page is found through its data file at
// that tip, and its file URL goes to the owner's browser, so he reads what keel hashes and the links
// between docs still work. An epic result is untracked (docs/.archive/ in the epic's folder), so it opens
// in place, found through its data file there. Nothing is written into the project. The opener (Electron's
// shell.openExternal, or W9's file sink) is handed in.

import { mkdir, readdir, readFile, rename, rm, stat, lstat, utimes, writeFile } from 'node:fs/promises';
import { createHash, randomBytes } from 'node:crypto';
import path from 'node:path';
import type { Change, GitFacts, Item, ProjectEntry, View } from '../../shared/contract.ts';
import { ProjectRunner, type Captured, type RunOptions } from '../commands.ts';
import { copyPlan, fileUrlInside, findPage, headBatches, parseTree, roleOf, COPY_CAP, type DataHead } from './docs.ts';
import { docHeads } from './roles.ts';

/** The most copies kept per project; the least recently opened go first. */
export const KEPT_COPIES = 8;

const DONE: Change = Object.freeze({ done: true });
const notDone = (why: string): Change => ({ done: false, why });
const COMPLETE = '.complete';

export interface OpenParts {
  /** The app's own folder. */
  appDir: string;
  /** The listed project: its id and main checkout. */
  project: { id: string; path: string };
  /** The git to read with (absolute). */
  git: string;
  /** The keel that reads each data file's roles (absolute; keel doc-roles, roles.ts). */
  keel: string;
  runOptions: Omit<RunOptions, 'before245' | 'timeoutMs'>;
  /** Hand a file URL to the owner's browser. */
  openUrl(url: string): Promise<void>;
  /** The ids of the projects listed now: copies of any other project's docs are removed (review round 1, open.ts:78). */
  listed?: readonly string[];
  /** The project's runner, shared with the git reader (W12 review round 1 nit, open.ts:132); a new one when not given. */
  runner?: ProjectRunner;
}

/**
 * Before a copy: a temp folder under the project's copies is a crash's leftover (Opens run one at a time,
 * handlers.ts), so it goes (review round 1, open.ts:70); and the copies of a project no longer listed go.
 */
async function sweep(parts: OpenParts, base: string): Promise<void> {
  for (const n of await readdir(base)) if (n.startsWith('.tmp-')) await rm(path.join(base, n), { recursive: true, force: true });
  if (parts.listed === undefined) return;
  const open = path.dirname(base);
  for (const n of await readdir(open)) if (!parts.listed.includes(n) && n !== parts.project.id) await rm(path.join(open, n), { recursive: true, force: true });
}

/** Why a read gave no whole answer, or null. */
function failed(r: Captured, what: string): string | null {
  if (r.startError !== null) return `git could not start (${r.startError})`;
  if (r.timedOut) return `git did not answer (${what})`;
  if (r.code !== 0) return `git could not read ${what} (exit ${r.code ?? 'killed'})`;
  if (r.cut) return `git's answer was cut (${what})`;
  return null;
}

async function exists(p: string): Promise<boolean> {
  try {
    await lstat(p);
    return true;
  } catch {
    return false;
  }
}

/** Keep the KEPT_COPIES copies opened last (by their folder's time), `keep` among them. */
async function prune(base: string, keep: string): Promise<void> {
  const names = (await readdir(base)).filter((n) => !n.startsWith('.') && n !== keep);
  const timed = await Promise.all(names.map(async (n) => ({ n, t: (await stat(path.join(base, n))).mtimeMs })));
  timed.sort((a, b) => b.t - a.t);
  for (const { n } of timed.slice(KEPT_COPIES - 1)) await rm(path.join(base, n), { recursive: true, force: true });
}

/** Bytes under `dir`. */
async function sizeOf(dir: string): Promise<number> {
  let n = 0;
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    n += e.isDirectory() ? await sizeOf(p) : (await lstat(p)).size;
  }
  return n;
}

/** Whether `code` says the path is taken already or a part of it is a file (a case twin on a case-insensitive disk). */
const collides = (e: unknown) => ['EEXIST', 'ENOTDIR', 'EISDIR'].includes((e as NodeJS.ErrnoException).code ?? '');

/** A file's bytes as git ids them (a blob's id: sha-1, or sha-256 for a 64-digit id), or null when it is no regular file. */
async function blobIdOf(file: string, idLength: number): Promise<string | null> {
  const st = await lstat(file).catch(() => null);
  if (st === null || !st.isFile()) return null;
  const bytes = await readFile(file);
  return createHash(idLength === 64 ? 'sha256' : 'sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
}

/** Whether `file` is a regular file holding exactly `text`. */
async function holds(file: string, text: string): Promise<boolean> {
  const st = await lstat(file).catch(() => null);
  return st !== null && st.isFile() && (await readFile(file, 'utf8')) === text;
}

/**
 * keel's reading of `read` (data files' texts from git, by their tree paths): written into a temp folder of
 * their own, one flat name each, asked of keel doc-roles, and the folder removed before this returns, so the
 * folder holds one batch at most (headBatches: HEADS_DISK_CAP bytes; epic review round 2, docs.ts:24). A
 * sweep removes a crash's leftover. The app reads no YAML itself (W12 review round 1, owner ruling 2026-11-23).
 */
async function askHeads(parts: OpenParts, base: string, read: ReadonlyArray<{ path: string; text: string }>): Promise<Array<{ path: string; head: DataHead }> | string> {
  const dir = path.join(base, `.tmp-heads-${process.pid}-${randomBytes(4).toString('hex')}`);
  const named = read.map((_, i) => path.join(dir, `${i}.yaml`));
  await mkdir(dir, { mode: 0o700 });
  let asked: Map<string, DataHead> | string;
  try {
    for (const [i, r] of read.entries()) await writeFile(named[i] as string, r.text, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    asked = await docHeads(parts.keel, named, parts.runOptions);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  if (typeof asked === 'string') return asked;
  const answered = asked;
  return read.flatMap((r, i) => {
    const head = answered.get(named[i] as string);
    return head === undefined ? [] : [{ path: r.path, head }];
  });
}

/**
 * The copy of `tip`'s docs/ in the app folder holding the `role` page for `id`, and that page's path.
 * The page and its data file are found from git's blobs, never from the copy on disk. A kept copy is
 * reused only while its data file and page hold exactly those blobs' bytes (a case twin on a
 * case-insensitive disk can stand at their path: review round 2, open.ts:117); otherwise the copy is
 * rebuilt whole in a temp folder and renamed over the kept one, never written into in place (open.ts:151).
 * The data file and the page are written first and the cap is charged on what is written (round 1,
 * docs.ts:52); a path that collides with one already written (a case twin) is skipped (round 1, open.ts:100);
 * a copy without its page is never kept. Every data file the copy takes is asked of keel, whatever its size:
 * keel judges it (epic review round 2, docs.ts:24).
 */
async function copyOf(parts: OpenParts, tip: string, role: string, id: string, wanted: string | null = null): Promise<{ dir: string; page: string } | Change> {
  const base = path.join(parts.appDir, 'open', parts.project.id);
  const final = path.join(base, tip);
  await mkdir(base, { recursive: true, mode: 0o700 });
  await sweep(parts, base);
  // Through the project's runner, so a git older than 2.45 reads too (epic review round 1, open.ts:131).
  const runner = parts.runner ?? new ProjectRunner(parts.project.path, parts.runOptions);
  const read = (name: 'ls-docs' | 'blob', object: string) => runner.run(parts.git, name, { object });
  const tree = await read('ls-docs', tip);
  if (typeof tree === 'string') return notDone(tree);
  const why = failed(tree, 'the docs at the tip');
  if (why !== null) return notDone(why);
  const { files } = copyPlan(parseTree(tree.stdout));
  // A kept copy is reused when its data file and page are the tree's blobs, checked in-process against the
  // ids the tree read gave (review round 3, open.ts:124): one git call per reuse, a blob read only on a rebuild.
  // E-APPLIVE.W3, a doc link: the page the link names, reused while it holds its blob's bytes.
  if (wanted !== null && (await exists(path.join(final, COMPLETE)))) {
    const entry = files.find((f) => f.path === wanted);
    if (entry !== undefined && (await blobIdOf(path.join(final, wanted), entry.oid.length)) === entry.oid) {
      const now = new Date();
      await utimes(final, now, now);
      return { dir: final, page: wanted };
    }
  }
  if (wanted === null && (await exists(path.join(final, COMPLETE)))) {
    const keptFiles: string[] = [];
    for (const f of files) {
      if (!f.path.endsWith('.yaml')) continue;
      if ((await blobIdOf(path.join(final, f.path), f.oid.length)) === f.oid) keptFiles.push(f.path);
    }
    // Their roles as keel reads them (W12 review round 1, owner ruling 2026-11-23).
    const keptHeads = keptFiles.length === 0 ? new Map<string, DataHead>() : await docHeads(parts.keel, keptFiles.map((p) => path.join(final, p)), parts.runOptions);
    if (typeof keptHeads === 'string') return notDone(keptHeads);
    const kept = keptFiles.flatMap((p) => {
      const head = keptHeads.get(path.join(final, p));
      return head === undefined ? [] : [{ path: p, head }];
    });
    const keptPage = findPage(kept, role, id);
    const entry = keptPage === null ? undefined : files.find((f) => f.path === keptPage);
    if (keptPage !== null && entry !== undefined && (await blobIdOf(path.join(final, keptPage), entry.oid.length)) === entry.oid) {
      const now = new Date();
      await utimes(final, now, now);
      return { dir: final, page: keptPage };
    }
  }
  // A file read whole and as text, or not at all: a cut answer, or bytes that are not UTF-8, would not be the committed file.
  const text = async (f: (typeof files)[number]): Promise<string | null> => {
    const blob = await read('blob', f.oid);
    return typeof blob === 'string' || failed(blob, f.path) !== null || Buffer.byteLength(blob.stdout, 'utf8') !== f.size || blob.stdout.includes('\uFFFD') ? null : blob.stdout;
  };
  // The head pass, batch by batch (headBatches): each data file's text, kept until the copy loop writes it
  // (round 3 nit, open.ts:143) while the kept texts stay within COPY_CAP, so no file the copy takes is read twice
  // and memory stays bounded; keel reads each batch from a temp folder of its own (askHeads).
  const texts = new Map<string, string>();
  let held = 0;
  const heads: Array<{ path: string; head: DataHead }> = [];
  if (wanted !== null) {
    // A doc link names its page: no data file is looked for, and the page alone must be copied whole.
    const entry = files.find((f) => f.path === wanted);
    if (entry === undefined) return notDone(`${wanted} is not among the docs at ${tip.slice(0, 7)}`);
    const t = await text(entry);
    if (t === null) return notDone(`${wanted} could not be copied as text`);
    return writeCopy(parts, base, final, tip, tree.stdout, new Map([[wanted, t]]), text, wanted, `${wanted} could not be copied as text`);
  }
  for (const batch of headBatches(files)) {
    const read: Array<{ path: string; text: string }> = [];
    for (const f of batch) {
      const t = await text(f);
      if (t === null) continue;
      read.push({ path: f.path, text: t });
      if (held + (f.size as number) <= COPY_CAP) {
        texts.set(f.path, t);
        held += f.size as number;
      }
    }
    if (read.length === 0) continue;
    const asked = await askHeads(parts, base, read);
    if (typeof asked === 'string') return notDone(asked);
    heads.push(...asked);
  }
  const page = findPage(heads, role, id);
  if (page === null) return notDone(`no ${role} page for ${id} at its tip`);
  const dataPath = heads.find((h) => h.head.page !== null && path.posix.join(path.posix.dirname(h.path), h.head.page) === page)?.path;
  heads.length = 0;
  const dataEntry = dataPath === undefined ? undefined : files.find((f) => f.path === dataPath);
  const dataText = dataPath === undefined ? null : (texts.get(dataPath) ?? (dataEntry === undefined ? null : await text(dataEntry)));
  const pageEntry = files.find((f) => f.path === page);
  const pageText = pageEntry === undefined ? null : await text(pageEntry);
  if (dataPath === undefined || dataText === null || pageText === null) return notDone(`the ${role} page for ${id} could not be copied as text`);
  const data = dataPath;
  texts.set(data, dataText);
  texts.set(page, pageText);
  return writeCopy(parts, base, final, tip, tree.stdout, texts, text, page, `the ${role} page for ${id} could not be copied as text`, data);
}

/**
 * The copy itself (copyOf): `page` (and `data`, when given) first, then the rest of the tip's docs within
 * COPY_CAP, in a temp folder renamed over the kept one only when the page (and its data file) hold exactly
 * the committed texts. `texts` holds the texts already read; `text` reads any other.
 */
async function writeCopy(
  parts: OpenParts,
  base: string,
  final: string,
  tip: string,
  treeText: string,
  texts: Map<string, string>,
  text: (f: ReturnType<typeof copyPlan>['files'][number]) => Promise<string | null>,
  page: string,
  why: string,
  data: string | null = null,
): Promise<{ dir: string; page: string } | Change> {
  const pageText = texts.get(page) as string;
  const dataText = data === null ? null : (texts.get(data) as string);
  const firsts = new Set(data === null ? [page] : [data, page]);
  const tmp = path.join(base, `.tmp-${process.pid}-${randomBytes(4).toString('hex')}`);
  await mkdir(tmp, { mode: 0o700 });
  let total = 0;
  try {
    for (const f of copyPlan(parseTree(treeText), [...firsts]).files) {
      const dest = path.join(tmp, f.path);
      if (await exists(dest)) continue;
      if (!firsts.has(f.path) && total + (f.size as number) > COPY_CAP) continue;
      const t = texts.get(f.path) ?? (await text(f));
      texts.delete(f.path);
      if (t === null) continue;
      try {
        await mkdir(path.dirname(dest), { recursive: true, mode: 0o700 });
        await writeFile(dest, t, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
      } catch (e) {
        if (collides(e)) continue;
        throw e;
      }
      total += f.size as number;
    }
    // Never kept without its page and data file, exactly as committed.
    if (!(await holds(path.join(tmp, page), pageText)) || (data !== null && !(await holds(path.join(tmp, data), dataText as string)))) {
      await rm(tmp, { recursive: true, force: true });
      return notDone(why);
    }
    await writeFile(path.join(tmp, COMPLETE), `${tip}\n`, { mode: 0o600, flag: 'wx' });
    if (await exists(final)) await rm(final, { recursive: true, force: true });
    await rename(tmp, final);
  } catch (e) {
    await rm(tmp, { recursive: true, force: true });
    throw e;
  }
  await prune(base, tip);
  return { dir: final, page };
}

/** An epic result, in place: the epic's worktree's docs/.archive/, the page its data file names. */
async function openArchive(item: Item, facts: GitFacts, parts: OpenParts, diff: boolean): Promise<Change> {
  const branch = item.branch ?? '';
  const wt = facts.worktrees.find((w) => w.branch === branch);
  if (wt === undefined) return notDone(`${branch} has no worktree here, so its result in docs/.archive cannot be found`);
  const dir = path.join(wt.path, 'docs', '.archive');
  const heads: Array<{ path: string; head: DataHead }> = [];
  let names: string[] = [];
  try {
    names = (await readdir(dir)).sort();
  } catch {
    return notDone(`${branch}'s worktree has no docs/.archive`);
  }
  const data: string[] = [];
  for (const name of names) {
    if (!name.endsWith('.yaml')) continue;
    const st = await lstat(path.join(dir, name));
    // Whatever its size: keel judges it (epic review round 2, docs.ts:24).
    if (st.isFile()) data.push(name);
  }
  // Their roles as keel reads them, in place (W12 review round 1, owner ruling 2026-11-23).
  const asked = data.length === 0 ? new Map<string, DataHead>() : await docHeads(parts.keel, data.map((n) => path.join(dir, n)), parts.runOptions);
  if (typeof asked === 'string') return notDone(asked);
  for (const name of data) {
    const head = asked.get(path.join(dir, name));
    if (head !== undefined) heads.push({ path: name, head });
  }
  const page = findPage(heads, 'epic-result', item.epic ?? '');
  const file = page === null ? null : path.join(dir, page);
  const st = file === null ? null : await lstat(file).catch(() => null);
  const url = file === null || st === null || !st.isFile() ? null : fileUrlInside(file, [dir]);
  if (url === null) return notDone(`no epic-result page for ${item.epic ?? '?'} in docs/.archive of ${branch}'s worktree`);
  await parts.openUrl(diff ? url + DIFF_LATEST : url);
  return DONE;
}

/**
 * E-APPSIGN.W3, R1's report: the wu-result page for `id` at `tip`, found as Open finds it (the tip's docs/
 * copied from git, its roles read by keel doc-roles), as a path in the repository (docs/...); or why not.
 */
export async function resultPageAt(parts: OpenParts, tip: string, id: string): Promise<string | Change> {
  const copy = await copyOf(parts, tip, 'wu-result', id);
  return 'done' in copy ? copy : copy.page;
}

/**
 * W3, R3's report: every epic-result page for `epic` in `folder`'s docs/.archive, as keel doc-roles reads
 * their data files there, each as a path in the repository (docs/.archive/<name>), sorted; or why not. The
 * owner chooses among several; the app never guesses (the owner's ruling of 2026-11-29).
 */
export async function archivedResults(folder: string, epic: string, keel: string, runOptions: OpenParts['runOptions']): Promise<string[] | string> {
  const dir = path.join(folder, 'docs', '.archive');
  let names: string[];
  try {
    names = (await readdir(dir)).sort();
  } catch {
    return 'the epic\'s folder has no docs/.archive';
  }
  const data: string[] = [];
  for (const name of names) {
    if (!name.endsWith('.yaml')) continue;
    if ((await lstat(path.join(dir, name))).isFile()) data.push(name);
  }
  const asked = data.length === 0 ? new Map<string, DataHead>() : await docHeads(keel, data.map((n) => path.join(dir, n)), runOptions);
  if (typeof asked === 'string') return asked;
  const pages = new Set<string>();
  for (const name of data) {
    const head = asked.get(path.join(dir, name));
    if (head === undefined) continue;
    const page = findPage([{ path: name, head }], 'epic-result', epic);
    if (page === null) continue;
    const st = await lstat(path.join(dir, page)).catch(() => null);
    if (st !== null && st.isFile()) pages.add(`docs/.archive/${page}`);
  }
  return [...pages].sort();
}

/**
 * E-APPLIVE.W3, a doc link on a router item: the page `page` (docs/...) as committed at `tip`, copied as Open
 * copies a tip's docs into the app's folder and opened. A tip not in the repository, or a page not at it, is refused.
 */
export async function openDocAt(parts: OpenParts, tip: string, page: string): Promise<Change> {
  if (!/^[0-9a-f]{40}$/.test(tip)) return notDone('a doc link names its tip by its 40 hex digits');
  const copy = await copyOf(parts, tip, 'doc', page, page);
  if ('done' in copy) return copy;
  const file = path.join(copy.dir, copy.page);
  const url = (await exists(file)) ? fileUrlInside(file, [path.join(parts.appDir, 'open')]) : null;
  if (url === null) return notDone(`${page} could not be copied as text`);
  await parts.openUrl(url);
  return DONE;
}

/** htmldoc's deep link (E-APPSIGN.W2, What changed): the page opens in diff mode on its latest snapshot. */
export const DIFF_LATEST = '?diff=latest';

/** Open `item` (a plan, a work unit's result, an epic result) in the owner's browser, as the facts stand now; `diff`: with htmldoc's ?diff=latest. */
export async function openItem(item: Item, facts: GitFacts | null, parts: OpenParts, diff = false): Promise<Change> {
  const role = roleOf(item.kind);
  if (role === null) return notDone('this item has nothing to open');
  if (facts === null) return notDone('git was not read');
  if (item.open === 'archive') return openArchive(item, facts, parts, diff);
  const id = item.wu;
  const branch = facts.branches.find((b) => b.name === item.branch);
  if (id === null || branch === undefined || item.tip === null || !branch.tip.startsWith(item.tip)) {
    return notDone('its tip moved since the list was drawn: the list shows it as it is now');
  }
  const copy = await copyOf(parts, branch.tip, role, id);
  if ('done' in copy) return copy;
  const file = path.join(copy.dir, copy.page);
  const url = (await exists(file)) ? fileUrlInside(file, [path.join(parts.appDir, 'open')]) : null;
  if (url === null) return notDone(`the ${role} page for ${id} could not be copied as text`);
  await parts.openUrl(diff ? url + DIFF_LATEST : url);
  return DONE;
}

/**
 * Open `item` as `view` lists it: the project, the item and the facts all from that one view (review round
 * 2, index.ts:233), the project's checkout from `projects` (projects.json). A view of a project no longer
 * listed (a switch the reader has not read yet) opens nothing and says so.
 */
export async function openListed(
  item: Item,
  view: View,
  projects: readonly ProjectEntry[],
  parts: Omit<OpenParts, 'project' | 'listed' | 'runner'> & { runnerFor?: (root: string) => ProjectRunner | null },
  diff = false,
): Promise<Change> {
  if (view.project === null) return notDone('no project is listed');
  const id = view.project.id;
  const project = projects.find((p) => p.id === id);
  if (project === undefined) return notDone('the list is of a project no longer listed: it shows the listed one at its next read');
  const { runnerFor, ...rest } = parts;
  const runner = runnerFor?.(project.path) ?? undefined;
  return openItem(item, view.git, { ...rest, project: { id, path: project.path }, listed: projects.map((p) => p.id), ...(runner === undefined ? {} : { runner }) }, diff);
}
