// Screen 3's reads (E-APPSIGN.W2; docs/local-app.html 'The screens'): one work unit, from a result item
// the list shows. Its range (base..tip) from git's merge-base with its epic; the gate's checks as badges
// from keel's own JSON (K1: verify-dod wu <tip> --no-receipt --json, which writes nothing); its commits,
// review rounds and changed docs from the fixed git reads. And Code changes: the range's diff written as
// one escaped, script-free page in the app's folder (changes/<project>/), then opened in the browser.
// An item that is not listed, not a result, or whose tip moved is refused before any read, and nothing
// is written. Nothing is written into the project.

import { mkdir, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import type { Change, CheckVerdict, GitFacts, Item, Unit, UnitAnswer, UnitCheck, UnitCommit, UnitFile, UnitGate, UnitRound } from '../../shared/contract.ts';
import { epicOfBranch, epicOfUnit, isUnitBranch, wuOfBranch } from '../../shared/names.ts';
import { ProjectRunner, runChecks, type Captured, type RunOptions } from '../commands.ts';
import { fileUrlInside } from '../open/docs.ts';
import { renderPage } from './page.ts';

/** The most code-changes pages kept per project; the oldest go first. */
export const KEPT_PAGES = 8;

export interface UnitParts {
  appDir: string;
  project: { id: string; path: string };
  git: string;
  /** The keel that judges the gate (K1); null when none is usable: the badges then say why. */
  keel: string | null;
  runOptions: Omit<RunOptions, 'before245' | 'timeoutMs'>;
  /** Hand a file URL to the owner's browser. */
  openUrl(url: string): Promise<void>;
  runner?: ProjectRunner;
}

/** What a result item names, checked against git as it stands: the full tip, the epic branch and its tip. */
interface Range {
  wu: string;
  branch: string;
  tip: string;
  target: string;
  targetTip: string;
}

const notDone = (why: string): Change => ({ done: false, why });

/** Why `item` names no work unit range now, or its range. A moved tip is refused: the list redraws it. */
export function rangeOf(item: Item, facts: GitFacts | null): Range | string {
  if (item.kind !== 'result' || item.wu === null || item.branch === null || item.tip === null) return 'only a work unit result has a work unit screen';
  if (facts === null) return 'git was not read';
  if (!isUnitBranch(item.branch)) return 'its branch is not a work unit branch';
  const branch = facts.branches.find((b) => b.name === item.branch);
  if (branch === undefined || !branch.tip.startsWith(item.tip)) return 'its tip moved since the list was drawn: the list shows it as it is now';
  const target = epicOfUnit(item.branch);
  const epic = facts.branches.find((b) => b.name === target);
  if (epic === undefined) return `its epic branch ${target} is not here`;
  return { wu: item.wu, branch: item.branch, tip: branch.tip, target, targetTip: epic.tip };
}

function failed(r: Captured | string, what: string): string | null {
  if (typeof r === 'string') return r;
  if (r.startError !== null) return `git could not start (${r.startError})`;
  if (r.timedOut) return `git did not answer (${what})`;
  if (r.code !== 0) return `git could not read ${what} (exit ${r.code ?? 'killed'})`;
  return null;
}

const VERDICTS: readonly CheckVerdict[] = ['green', 'red', 'waived', 'exempt'];
const isVerdict = (v: unknown): v is CheckVerdict => typeof v === 'string' && (VERDICTS as readonly string[]).includes(v);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** keel's dod-checks/v1 answer as the badges: each check's id, name, verdict, failures and waivers; anything else is a problem, never a guess. */
export function parseChecks(r: Captured, tip: string): UnitGate {
  const none = (problem: string): UnitGate => ({ verdict: null, checks: [], problem });
  if (r.startError !== null) return none(`keel could not start (${r.startError})`);
  if (r.timedOut) return none('keel did not answer');
  if (r.cut) return none("keel's answer was cut");
  let doc: unknown;
  try {
    doc = JSON.parse(r.stdout);
  } catch {
    const said = r.stderr.trim().split('\n')[0] ?? '';
    return none(`keel gave no checks (exit ${r.code ?? 'killed'})${said === '' ? '' : `: ${said}`}`);
  }
  if (typeof doc !== 'object' || doc === null) return none('keel gave no checks');
  const d = doc as Record<string, unknown>;
  if (d.schema !== 'dod-checks/v1') return none(`keel answered another schema (${str(d.schema) || 'none'}): update keel`);
  if (d.tip !== tip) return none("keel judged another tip than the item's");
  if (!Array.isArray(d.checks)) return none('keel gave no checks');
  const checks: UnitCheck[] = [];
  for (const c of d.checks as unknown[]) {
    if (typeof c !== 'object' || c === null) return none('keel gave a check that does not read');
    const x = c as Record<string, unknown>;
    if (!isVerdict(x.verdict) || typeof x.id !== 'string') return none('keel gave a check that does not read');
    const failures = Array.isArray(x.failures) ? (x.failures as unknown[]).map((f) => ({ what: str((f as Record<string, unknown>)?.what), fix: str((f as Record<string, unknown>)?.fix) })) : [];
    const waivers = Array.isArray(x.waivers) ? (x.waivers as unknown[]).map(str) : [];
    checks.push({ id: x.id, name: str(x.name), verdict: x.verdict, failures, waivers });
  }
  return { verdict: isVerdict(d.verdict) ? d.verdict : null, checks, problem: null };
}

const ROUND = /\breview round (\d{1,3})\b/i;

/** git log -z with %H%x00%cI%x00%s: the commits, newest first, the subject's review round if it names one. */
export function parseLog(out: string): Array<UnitCommit & { round: number | null }> {
  const f = out.split('\0');
  const list: Array<UnitCommit & { round: number | null }> = [];
  for (let i = 0; i + 2 < f.length; i += 3) {
    const hash = (f[i] as string).replace(/^\n/, '');
    if (!/^[0-9a-f]{40,64}$/.test(hash)) continue;
    const subject = f[i + 2] as string;
    const m = ROUND.exec(subject);
    list.push({ hash: hash.slice(0, 7), at: f[i + 1] as string, subject, round: m === null ? null : Number(m[1]) });
  }
  return list;
}

/** The commits outside any round (history), and the rounds newest first. */
export function foldRounds(commits: ReadonlyArray<UnitCommit & { round: number | null }>): { history: UnitCommit[]; rounds: UnitRound[] } {
  const history: UnitCommit[] = [];
  const rounds = new Map<number, UnitCommit[]>();
  for (const { round, ...c } of commits) {
    if (round === null) history.push(c);
    else rounds.set(round, [...(rounds.get(round) ?? []), c]);
  }
  return { history, rounds: [...rounds.entries()].sort((a, b) => b[0] - a[0]).map(([n, cs]) => ({ n, commits: cs })) };
}

/** git diff --name-status -z: each path with its status letter; a rename or copy as "from -> to". */
export function parseFiles(out: string): UnitFile[] {
  const f = out.split('\0');
  const list: UnitFile[] = [];
  let i = 0;
  while (i < f.length) {
    const st = f[i] as string;
    if (st === '') {
      i++;
      continue;
    }
    const letter = st.charAt(0);
    if (letter === 'R' || letter === 'C') {
      list.push({ status: letter, path: `${f[i + 1] ?? ''} -> ${f[i + 2] ?? ''}` });
      i += 3;
    } else {
      list.push({ status: letter, path: f[i + 1] ?? '' });
      i += 2;
    }
  }
  return list;
}

/** Where the range starts: git's merge-base of the epic's tip and the unit's tip. */
async function baseOf(runner: ProjectRunner, git: string, r: Range): Promise<string> {
  const mb = await runner.run(git, 'merge-base', { base: r.targetTip, object: r.tip });
  const why = failed(mb, 'where the unit leaves its epic');
  if (why !== null) throw new Error(why);
  const base = (mb as Captured).stdout.trim();
  if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(base)) throw new Error('git gave no merge-base');
  return base;
}

async function filesOf(runner: ProjectRunner, git: string, base: string, tip: string): Promise<UnitFile[]> {
  const r = await runner.run(git, 'unit-files', { base, object: tip });
  const why = failed(r, 'the changed paths');
  if (why !== null) throw new Error(why);
  return parseFiles((r as Captured).stdout);
}

/** unit.get: the unit `item` names, read now; an item that is not a result, not here or moved is refused. */
export async function readUnit(item: Item, facts: GitFacts | null, parts: UnitParts): Promise<UnitAnswer> {
  const r = rangeOf(item, facts);
  if (typeof r === 'string') return { found: false, why: r };
  const runner = parts.runner ?? new ProjectRunner(parts.project.path, parts.runOptions);
  let base: string;
  let files: UnitFile[];
  let log: Captured | string;
  try {
    base = await baseOf(runner, parts.git, r);
    // Independent reads, side by side (review round 1 nit, unit.ts:175).
    [files, log] = await Promise.all([filesOf(runner, parts.git, base, r.tip), runner.run(parts.git, 'unit-log', { base, object: r.tip })]);
  } catch (e) {
    return { found: false, why: e instanceof Error ? e.message : String(e) };
  }
  const logWhy = failed(log, 'the unit\'s commits');
  if (logWhy !== null) return { found: false, why: logWhy };
  const { history, rounds } = foldRounds(parseLog((log as Captured).stdout));
  const gate: UnitGate = parts.keel === null ? { verdict: null, checks: [], problem: 'keel was not found: choose it in the settings' } : parseChecks(await runChecks(parts.keel, parts.project.path, r.tip, r.target, parts.runOptions), r.tip);
  const unit: Unit = {
    item,
    tip: r.tip,
    base,
    target: r.target,
    gate,
    review: (facts as GitFacts).reviews[r.tip] ?? null,
    history,
    rounds,
    docs: files.filter((f) => f.path.startsWith('docs/') || f.path.includes(' -> docs/')),
    files: files.length,
  };
  return { found: true, unit };
}

/** Keep the KEPT_PAGES pages written last in `dir`, `keep` among them. */
async function prune(dir: string, keep: string): Promise<void> {
  const names = (await readdir(dir)).filter((n) => n.endsWith('.html') && n !== keep);
  const timed = await Promise.all(names.map(async (n) => ({ n, t: (await stat(path.join(dir, n))).mtimeMs })));
  timed.sort((a, b) => b.t - a.t);
  for (const { n } of timed.slice(KEPT_PAGES - 1)) await rm(path.join(dir, n), { force: true });
}

/**
 * E-APPLIVE.W3, a diff link on a router item: `branch` against `base` (the launcher's grammar, shared/live.ts
 * linkTarget), both read from git's facts as they stand; or why not. The page is named by the branch's id.
 */
export function branchRange(branch: string, base: string, facts: GitFacts | null): Range | string {
  if (facts === null) return 'git was not read';
  const b = facts.branches.find((x) => x.name === branch);
  if (b === undefined) return `${branch} is not a branch here`;
  const t = facts.branches.find((x) => x.name === base);
  if (t === undefined) return `its base ${base} is not a branch here`;
  return { wu: wuOfBranch(branch) ?? epicOfBranch(branch) ?? branch, branch, tip: b.tip, target: base, targetTip: t.tip };
}

/** unit.changes: the unit's diff as a page in the app's folder (changes/<project>/<tip>.html), opened in the browser. */
export async function writeChanges(item: Item, facts: GitFacts | null, parts: UnitParts): Promise<Change> {
  const r = rangeOf(item, facts);
  if (typeof r === 'string') return notDone(r);
  return writeRange(r, parts);
}

/** E-APPLIVE.W3: a diff link's page, as Code changes writes a unit's: `branch` against `base`. */
export async function writeBranchChanges(branch: string, base: string, facts: GitFacts | null, parts: UnitParts): Promise<Change> {
  const r = branchRange(branch, base, facts);
  if (typeof r === 'string') return notDone(r);
  return writeRange(r, parts);
}

async function writeRange(r: Range, parts: UnitParts): Promise<Change> {
  const runner = parts.runner ?? new ProjectRunner(parts.project.path, parts.runOptions);
  let base: string;
  let files: UnitFile[];
  let diff: Captured | string;
  try {
    base = await baseOf(runner, parts.git, r);
    // Independent reads, side by side (review round 1 nit, unit.ts:216).
    [files, diff] = await Promise.all([filesOf(runner, parts.git, base, r.tip), runner.run(parts.git, 'unit-diff', { base, object: r.tip })]);
  } catch (e) {
    return notDone(e instanceof Error ? e.message : String(e));
  }
  const why = failed(diff, 'the code changes');
  if (why !== null) return notDone(why);
  const d = diff as Captured;
  const html = renderPage({ wu: r.wu, branch: r.branch, tip: r.tip, base, diff: d.stdout, cut: d.cut, files });
  const root = path.join(parts.appDir, 'changes');
  const dir = path.join(root, parts.project.id);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const name = `${r.tip}.html`;
  const file = path.join(dir, name);
  const tmp = path.join(dir, `.tmp-${process.pid}-${randomBytes(4).toString('hex')}`);
  try {
    await writeFile(tmp, html, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    await rename(tmp, file);
  } catch (e) {
    // No temp file is left behind when the write or the rename fails (review round 1 nit, unit.ts:232).
    await rm(tmp, { force: true });
    throw e;
  }
  await prune(dir, name);
  const url = fileUrlInside(file, [root]);
  if (url === null) return notDone('the page could not be written in the app folder');
  await parts.openUrl(url);
  return { done: true };
}
