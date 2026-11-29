// The owner's commands (E-APPSIGN.W3; docs/local-app.html 'The hand-off'). The window names an item and a
// kind (and hands what he typed); this part re-reads every value from git - the branch and its full tip,
// the folder from git worktree list with exactly that branch and nothing uncommitted, the signer in the
// target's committed roster, the report present at the tip with its role (an epic's: in its folder's
// docs/.archive, the one he chooses when there are several) - builds the line (values.ts), shows the folder
// and the full line in a macOS dialog, reads the values again after his confirm (a moved tip or a changed
// folder runs nothing), and runs it (runner.ts): no shell, no timeout, no input, one run per project. Its
// words reach the window live; Stop… asks once, then interrupts it as Ctrl-C would. The app reads nothing
// into the exit code but what the run left: git mid-merge, or a run that needed input (its line is kept for
// the app's terminal, E-APPSIGN.W4: handoff()).

import path from 'node:path';
import type { Change, GitBranch, GitWorktree, Item, Run, RunKind, View } from '../../shared/contract.ts';
import { epicOfUnit, isEpicBranch, isTaskBranch, isUnitBranch, keelBranch, unitOfTask } from '../../shared/names.ts';
import { RESULT_TITLE } from '../../shared/items.ts';
import { visible } from '../../shared/hidden.ts';
import { ProjectRunner, runStaged, type Captured, type CommandName, type RunOptions } from '../commands.ts';
import { parseRefs, parseRemote, parseWorktrees } from '../reader/git.ts';
import { archivedResults, resultPageAt, type OpenParts } from '../open/open.ts';
import { commitLine, FULL_TIP, identities, mergeLine, mrTiers, neededInput, parseRoster, pushLine, type RosterEntry, shown, signLine, signsWithKey, type Line, type Waiver } from './values.ts';
import { runEnv, startRun, type Running } from './runner.ts';

/** The most of a run's words kept: the last this many characters. */
export const RUN_OUTPUT_CAP = 200_000;

/** How often, at most, a run's new words are pushed to the window. */
export const PUSH_EVERY_MS = 250;

/** The most of a run's words run.get sends: the last this many characters (review round 1, run.ts:388); the rest stays here. */
export const RUN_VIEW_CAP = 16_000;

/** What the owner typed for a run: a waiver's reason, the code keel showed, a commit message. */
export interface Typed {
  reason?: string;
  code?: string;
  message?: string;
}

/** What the confirm shows: what the run does, its folder, its full line, and anything he should know first. */
export interface Confirm {
  title: string;
  folder: string;
  line: string;
  detail: string;
}

/** What a run needs from the app: the listed project, the tools, the dialogs, the push. */
export interface RunParts {
  appDir: string;
  project: { id: string; path: string };
  git: string;
  keel: string | null;
  runOptions: Omit<RunOptions, 'before245' | 'timeoutMs'>;
  runner?: ProjectRunner;
  /** The macOS dialog: true only on his confirm. */
  confirm(c: Confirm): Promise<boolean>;
  /** A choice among a few values (a signer, an archived result): its index, or null when cancelled. */
  choose(title: string, message: string, options: readonly string[]): Promise<number | null>;
  /** The unpackaged run's trace (log.ts): each step of a run, and why it stopped (E-APPSIGN.W4, the owner's live check). */
  log?: (line: string) => void;
}

/** A line a run needed input for, kept for the app's terminal (W4): its program, arguments and folder. */
export interface Handoff {
  program: string;
  args: string[];
  folder: string;
  line: string;
}

const DONE: Change = Object.freeze({ done: true });
const notDone = (why: string): Change => ({ done: false, why });
const MOVED = 'its tip moved since the list was drawn: nothing ran, and the list shows it as it is now';

/** The plan a check makes: the line, the program's path, and the check run again after the confirm. */
interface Plan {
  title: string;
  line: Line;
  program: string;
  detail: string;
  again(): Promise<string | null>;
}

function readFailed(r: Captured | string, what: string): string | null {
  if (typeof r === 'string') return r;
  if (r.startError !== null) return `git could not start (${r.startError})`;
  if (r.timedOut) return `git did not answer (${what})`;
  if (r.code !== 0) return `git could not read ${what}`;
  if (r.cut) return `git's answer was cut (${what})`;
  return null;
}

/** The checks, against git as it is now. */
class Checks {
  private readonly parts: RunParts;
  private readonly runner: ProjectRunner;

  constructor(parts: RunParts) {
    this.parts = parts;
    this.runner = parts.runner ?? new ProjectRunner(parts.project.path, parts.runOptions);
  }

  read(name: CommandName, slots: Record<string, string> = {}): Promise<Captured | string> {
    return this.runner.run(this.parts.git, name, slots);
  }

  async branches(): Promise<GitBranch[] | string> {
    const r = await this.read('refs');
    const why = readFailed(r, 'the branches');
    return why !== null ? why : parseRefs((r as Captured).stdout).branches;
  }

  async worktrees(): Promise<GitWorktree[] | string> {
    const r = await this.read('worktrees');
    const why = readFailed(r, 'the worktrees');
    return why !== null ? why : parseWorktrees((r as Captured).stdout);
  }

  /** The branch's tip now, checked: keel's shape and git's check-ref-format, a full id. */
  async tipOf(name: string): Promise<string | { why: string }> {
    if (!keelBranch(name)) return { why: `${name} is not a branch name keel gives` };
    const ref = await this.read('check-ref', { ref: `refs/heads/${name}` });
    if (typeof ref === 'string') return { why: ref };
    if (ref.code !== 0) return { why: `git does not take ${name} as a branch name` };
    const bs = await this.branches();
    if (typeof bs === 'string') return { why: bs };
    const b = bs.find((x) => x.name === name);
    if (b === undefined) return { why: `${name} is not a branch here` };
    if (!FULL_TIP.test(b.tip)) return { why: `${name}'s tip is not a full commit id` };
    return b.tip;
  }

  /** The folder git worktree list gives `branch`, with nothing uncommitted (unless `dirtyOk`). */
  async folderOf(branch: string, dirtyOk = false): Promise<string | { why: string }> {
    const wts = await this.worktrees();
    if (typeof wts === 'string') return { why: wts };
    const found = wts.filter((w) => w.branch === branch);
    const wt = found[0];
    if (wt === undefined || found.length !== 1) return { why: `${branch} has no folder here (git worktree list shows none with exactly that branch)` };
    if (!path.isAbsolute(wt.path) || /[\u0000-\u001f\u007f-\u009f]/.test(wt.path)) return { why: `${branch}'s folder has a name the app does not run in` };
    if (dirtyOk) return wt.path;
    const st = await this.read('status', { project: wt.path });
    const why = readFailed(st, `${branch}'s folder`);
    if (why !== null) return { why };
    if ((st as Captured).stdout !== '') return { why: `${wt.path} has uncommitted changes: commit or set them aside there first` };
    return wt.path;
  }

  /**
   * The identities that may sign, read as keel reads them (mr.rs roster): the roster committed at `judge` (the merge
   * target's tip, or HEAD for a commit), else - keel's bootstrap - the one the change carries (`carried`: its tip, or
   * the folder's staged copy); [mr] tiers from the .keel/config.toml committed at `config` (the folder's HEAD, where
   * keel runs). A bad line or an unknown tier refuses, as keel's run would. Epic review round 1 (values.ts:35).
   */
  async roster(judge: string, where: string, carried: { tip: string } | { staged: string }, config: string): Promise<{ ids: string[]; entries: RosterEntry[] } | { why: string }> {
    const cfg = await this.read('config-at', { object: config });
    if (typeof cfg === 'string') return { why: cfg };
    let tiers: string[];
    try {
      tiers = mrTiers(cfg.code === 0 ? cfg.stdout : null);
    } catch (e) {
      return { why: (e as Error).message };
    }
    let text: string;
    let src: string;
    const r = await this.read('roster', { object: judge });
    if (typeof r === 'string') return { why: r };
    if (r.code === 0) {
      text = r.stdout;
      src = `${where}:.keel/mr-allowed`;
    } else {
      const c = 'tip' in carried ? await this.read('roster', { object: carried.tip }) : await this.read('roster-staged', { project: carried.staged });
      if (typeof c === 'string') return { why: c };
      if (c.code !== 0) return { why: `nobody is listed: neither ${where} nor the change commits .keel/mr-allowed` };
      text = c.stdout;
      src = 'tip' in carried ? `${carried.tip.slice(0, 10)}:.keel/mr-allowed` : 'the staged .keel/mr-allowed';
    }
    let entries: RosterEntry[];
    try {
      entries = parseRoster(text, tiers, src);
    } catch (e) {
      return { why: `keel would refuse the roster: ${(e as Error).message}` };
    }
    const ids = identities(entries);
    if (ids.length === 0) return { why: `${src} lists nobody keel accepts` };
    return { ids, entries };
  }

  /** The folder is mid-merge (MERGE_HEAD exists there). */
  async midMerge(folder: string): Promise<boolean> {
    const r = await this.read('merge-head', { project: folder });
    return typeof r !== 'string' && r.code === 0;
  }
}

const isWhy = (v: unknown): v is { why: string } => typeof v === 'object' && v !== null && 'why' in v;

/** The signer: the one the roster lists, or the one the owner chooses among several. */
async function signer(parts: RunParts, ids: string[]): Promise<string | { why: string }> {
  if (ids.length === 1) return ids[0] as string;
  const at = await parts.choose('Sign as', 'The roster lists several signers. Who signs?', ids);
  return at === null ? { why: 'cancelled: nothing ran' } : (ids[at] as string);
}

/** The item as one this kind applies to, or why not. */
export function applies(kind: RunKind, item: Item): string | null {
  const toSign = item.title === RESULT_TITLE.sign || item.title === RESULT_TITLE.epicSign;
  const toMerge = item.title === RESULT_TITLE.merge || item.title === RESULT_TITLE.epicMerge;
  if (kind === 'sign' || kind === 'waive' || kind === 'waive-confirm' || kind === 'accept') return toSign ? null : 'only a result to sign is signed off';
  if (kind === 'merge') return toMerge || item.kind === 'task' ? null : 'only a signed result or a task is merged';
  if (kind === 'push') return item.kind === 'push' ? null : 'only main not pushed is pushed';
  return item.kind === 'result' ? null : "a rule-file commit is made in a work unit's folder, from its result";
}

async function signPlan(kind: RunKind, item: Item, typed: Typed, parts: RunParts, c: Checks, branch: string, tip: string): Promise<Plan | string> {
  if (parts.keel === null) return 'keel was not found: choose it in the settings';
  const keel = parts.keel;
  const epic = item.kind === 'epic-result';
  if (epic ? !isEpicBranch(branch) : !isUnitBranch(branch)) return `${branch} is not ${epic ? 'an epic' : 'a work unit'} branch`;
  const target = epic ? 'main' : epicOfUnit(branch);
  const folderBranch = epic ? branch : target;
  const folder = await c.folderOf(folderBranch);
  if (isWhy(folder)) return folder.why;
  const targetTip = await c.tipOf(target);
  if (isWhy(targetTip)) return targetTip.why;
  // keel runs in the folder, whose HEAD is the epic's tip: the target's for a unit, the signed tip for an epic.
  const roster = await c.roster(targetTip, target, { tip }, epic ? tip : targetTip);
  if (isWhy(roster)) return roster.why;
  const id = await signer(parts, roster.ids);
  if (isWhy(id)) return id.why;
  let report: string;
  if (epic) {
    const found = await archivedResults(folder, item.epic ?? '', keel, parts.runOptions);
    if (typeof found === 'string') return found;
    if (found.length === 0) return `no epic-result page for ${item.epic ?? '?'} in ${folder}/docs/.archive`;
    if (found.length === 1) report = found[0] as string;
    else {
      const at = await parts.choose('Which result?', `${found.length} archived results name ${item.epic ?? 'this epic'}. Which one did you read?`, found);
      if (at === null) return 'cancelled: nothing ran';
      report = found[at] as string;
    }
  } else {
    const openParts: OpenParts = { appDir: parts.appDir, project: parts.project, git: parts.git, keel, runOptions: parts.runOptions, openUrl: async () => undefined, ...(parts.runner === undefined ? {} : { runner: parts.runner }) };
    const page = await resultPageAt(openParts, tip, item.wu ?? '');
    if (typeof page !== 'string') return page.done ? 'the result page was not found' : page.why;
    report = page;
  }
  let waiver: Waiver = { mode: 'none' };
  if (kind === 'waive') waiver = { mode: 'waive', reason: typed.reason ?? '', code: null };
  if (kind === 'waive-confirm') waiver = { mode: 'waive', reason: typed.reason ?? '', code: typed.code ?? '' };
  if (kind === 'accept') waiver = { mode: 'accept', code: typed.code ?? '' };
  let line: Line;
  try {
    line = signLine({ level: epic ? 'epic' : 'wu', tip, id, target: epic ? null : target, report, waiver, folder });
  } catch (e) {
    return (e as Error).message;
  }
  const notes: string[] = [];
  if (kind === 'waive') notes.push('This shows the waiver and its code in keel\'s words; it writes nothing. Then type the code keel shows.');
  if (signsWithKey(roster.entries, id)) notes.push(`${id} signs with a key: touch it when it blinks. A key that asks for a passphrase or a PIN signs in a terminal.`);
  const title = kind === 'waive' ? 'Show the waiver' : epic ? 'Sign off the epic' : 'Sign off the work unit';
  return {
    title,
    line,
    program: keel,
    detail: notes.join('\n'),
    again: async () => {
      const now = await c.tipOf(branch);
      if (isWhy(now)) return now.why;
      if (now !== tip) return MOVED;
      const f = await c.folderOf(folderBranch);
      if (isWhy(f)) return f.why;
      return f === folder ? null : `${folderBranch}'s folder changed: nothing ran`;
    },
  };
}

async function mergePlan(item: Item, parts: RunParts, c: Checks, branch: string, tip: string): Promise<Plan | string> {
  let target: string;
  if (item.kind === 'task') {
    if (!isTaskBranch(branch)) return `${branch} is not a task branch`;
    target = unitOfTask(branch);
  } else if (item.kind === 'epic-result') {
    if (!isEpicBranch(branch)) return `${branch} is not an epic branch`;
    target = 'main';
  } else {
    if (!isUnitBranch(branch)) return `${branch} is not a work unit branch`;
    target = epicOfUnit(branch);
  }
  const targetTip = await c.tipOf(target);
  if (isWhy(targetTip)) return targetTip.why;
  const folder = await c.folderOf(target);
  if (isWhy(folder)) return folder.why;
  let line: Line;
  try {
    line = mergeLine(branch, folder);
  } catch (e) {
    return (e as Error).message;
  }
  const title = item.kind === 'task' ? 'Merge the task' : item.kind === 'epic-result' ? 'Merge into main' : 'Merge the work unit';
  return {
    title,
    line,
    program: parts.git,
    detail: `${branch} merges into ${target}. Stopped half-way, a merge leaves git mid-merge in that folder.`,
    again: async () => {
      const now = await c.tipOf(branch);
      if (isWhy(now)) return now.why;
      if (now !== tip) return MOVED;
      const t = await c.tipOf(target);
      if (isWhy(t)) return t.why;
      if (t !== targetTip) return `${target} moved since the check: nothing ran`;
      const f = await c.folderOf(target);
      if (isWhy(f)) return f.why;
      return f === folder ? null : `${target}'s folder changed: nothing ran`;
    },
  };
}

async function pushPlan(parts: RunParts, c: Checks, tip: string): Promise<Plan | string> {
  const r = await c.read('main-remote');
  const why = readFailed(r, "main's upstream remote");
  if (why !== null) return "main has no upstream remote to push to";
  const remote = parseRemote((r as Captured).stdout);
  if (remote === null || remote === '.') return 'main has no remote upstream to push to';
  const folder = await c.folderOf('main', true);
  if (isWhy(folder)) return folder.why;
  let line: Line;
  try {
    line = pushLine(remote, folder);
  } catch (e) {
    return (e as Error).message;
  }
  return {
    title: 'Push main',
    line,
    program: parts.git,
    detail: `main goes to ${remote}. If git needs a password or a passphrase, the push fails with git's words: push it in a terminal.`,
    // Review round 1 (run.ts:302): main's tip, its remote and its folder, all as they were at the confirm.
    again: async () => {
      const now = await c.tipOf('main');
      if (isWhy(now)) return now.why;
      if (now !== tip) return MOVED;
      const r2 = await c.read('main-remote');
      if (readFailed(r2, "main's upstream remote") !== null || parseRemote((r2 as Captured).stdout) !== remote) return "main's remote changed since the check: nothing ran";
      const f = await c.folderOf('main', true);
      if (isWhy(f)) return f.why;
      return f === folder ? null : "main's folder changed since the check: nothing ran";
    },
  };
}

/** K5's answer (rule-files/v1): the staged paths and the rule-bearing ones; or why not. */
export function parseStaged(out: string): { staged: string[]; ruleBearing: string[] } | null {
  let v: unknown;
  try {
    v = JSON.parse(out);
  } catch {
    return null;
  }
  if (typeof v !== 'object' || v === null) return null;
  const o = v as Record<string, unknown>;
  const strings = (x: unknown): x is string[] => Array.isArray(x) && x.every((s) => typeof s === 'string');
  if (o.schema !== 'rule-files/v1' || !strings(o.staged) || !strings(o.rule_bearing)) return null;
  return { staged: o.staged, ruleBearing: o.rule_bearing };
}

/** The commit dialog's words: each staged name with its hidden characters as visible marks (epic review round 1 nit, run.ts:374: a zero-width character made two names look alike). */
export function commitDetail(staged: readonly string[], ruleBearing: readonly string[]): string {
  const names = (l: readonly string[]) => l.map((f) => visible(f)).join(', ');
  return `Staged: ${names(staged)}. Rule-bearing: ${names(ruleBearing)}. The commit carries your Reviewed-By trailer.`;
}

async function commitPlan(typed: Typed, parts: RunParts, c: Checks, branch: string, tip: string): Promise<Plan | string> {
  if (parts.keel === null) return 'keel was not found: choose it in the settings';
  const keel = parts.keel;
  if (!isUnitBranch(branch)) return `${branch} is not a work unit branch`;
  const folder = await c.folderOf(branch, true);
  if (isWhy(folder)) return folder.why;
  const staged = async (): Promise<{ staged: string[]; ruleBearing: string[] } | string> => {
    const r = await runStaged(keel, folder, parts.runOptions);
    if (r.startError !== null) return `keel could not start (${r.startError})`;
    if (r.code !== 0 || r.timedOut || r.cut) return "keel could not read the folder's staged files";
    return parseStaged(r.stdout) ?? "keel's mr staged answer is not one this app reads (rule-files/v1): update keel";
  };
  // Review round 1 (run.ts:355): the staged content itself, each path's blob ids, so a re-stage under the same paths is seen.
  const content = async (): Promise<string | { why: string }> => {
    const r = await c.read('staged-raw', { project: folder });
    const why = readFailed(r, "the folder's staged content");
    return why !== null ? { why } : (r as Captured).stdout;
  };
  const first = await staged();
  if (typeof first === 'string') return first;
  if (first.ruleBearing.length === 0) return `no rule-bearing file is staged in ${folder}`;
  const firstContent = await content();
  if (isWhy(firstContent)) return firstContent.why;
  const roster = await c.roster(tip, branch, { staged: folder }, tip);
  if (isWhy(roster)) return roster.why;
  const id = await signer(parts, roster.ids);
  if (isWhy(id)) return id.why;
  let line: Line;
  try {
    line = commitLine(typed.message ?? '', id, folder);
  } catch (e) {
    return (e as Error).message;
  }
  const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
  return {
    title: 'Commit the rule files',
    line,
    program: keel,
    detail: commitDetail(first.staged, first.ruleBearing),
    again: async () => {
      const now = await c.tipOf(branch);
      if (isWhy(now)) return now.why;
      if (now !== tip) return MOVED;
      const s = await staged();
      if (typeof s === 'string') return s;
      if (!same(s.staged, first.staged) || !same(s.ruleBearing, first.ruleBearing)) return 'the staged files changed since the check: nothing ran';
      const nowContent = await content();
      if (isWhy(nowContent)) return nowContent.why;
      return nowContent === firstContent ? null : 'the staged content changed since the check: nothing ran';
    },
  };
}

/** A run's words: chunks kept with their total, cut from the front past RUN_OUTPUT_CAP, joined only when read (review round 1 nit, run.ts:452). */
export class Words {
  private chunks: string[] = [];
  private size = 0;
  add(t: string): void {
    this.chunks.push(t);
    this.size += t.length;
    // Drop whole chunks only while each lies wholly past the cap; cut the first one kept from its front (epic review
    // round 1, run.ts:393: a chunk text() joined is near the cap, and dropping it whole lost all but the latest words).
    while (this.size > RUN_OUTPUT_CAP) {
      const first = this.chunks[0] as string;
      const excess = this.size - RUN_OUTPUT_CAP;
      if (first.length <= excess) {
        this.chunks.shift();
        this.size -= first.length;
      } else {
        this.chunks[0] = first.slice(excess);
        this.size -= excess;
      }
    }
  }
  text(): string {
    if (this.chunks.length > 1) this.chunks = [this.chunks.join('')];
    return this.chunks[0] ?? '';
  }
}

interface Record_ {
  run: Run;
  words: Words;
  running: Running | null;
  handoff: Handoff | null;
}

/** The runs: one per project at a time, its state and words for the window. */
export class Runs {
  private readonly records = new Map<string, Record_>();
  /** The projects whose run is being checked or confirmed: a second click finds the project busy. */
  private readonly preparing = new Set<string>();
  private readonly push: () => void;
  private readonly now: () => Date;
  private timer: NodeJS.Timeout | null = null;

  constructor(push: () => void, now: () => Date = () => new Date()) {
    this.push = push;
    this.now = now;
  }

  /**
   * The runs the window draws: only `project`'s (the listed one; every project's when not given), each with
   * the last RUN_VIEW_CAP characters of its words (review round 1, run.ts:388: run.changed asks this up to
   * four times a second, never the whole output of every project).
   */
  list(project?: string | null): Run[] {
    return [...this.records.entries()]
      .filter(([id]) => project === undefined || project === id)
      .map(([, r]) => {
        const output = r.words.text();
        return { ...r.run, output: output.length > RUN_VIEW_CAP ? output.slice(output.length - RUN_VIEW_CAP) : output, cut: output.length > RUN_VIEW_CAP };
      });
  }

  /** Whether any run is going (quitting asks first). */
  running(): boolean {
    return [...this.records.values()].some((r) => r.run.state === 'running');
  }

  /** The project's last run that needed input, for the app's terminal (W4): its checked line. */
  handoff(project: string): Handoff | null {
    return this.records.get(project)?.handoff ?? null;
  }

  private soon(): void {
    if (this.timer !== null) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.push();
    }, PUSH_EVERY_MS);
    this.timer.unref?.();
  }

  /** Check, confirm, check again, then start `kind` on `item` (as `view` lists it). Done means it started; its end shows in run.get. */
  async start(kind: RunKind, item: Item, view: View, typed: Typed, parts: RunParts): Promise<Change> {
    const project = parts.project.id;
    const log = (line: string) => parts.log?.(`run ${kind} ${item.id}: ${line}`);
    const refuse = (why: string): Change => {
      log(`not run: ${why}`);
      return notDone(why);
    };
    log(`received (project ${project}, branch ${item.branch ?? 'none'}, tip ${item.tip ?? 'none'}, title "${item.title}")`);
    if (view.project === null || view.project.id !== project) return refuse('the list is of a project no longer listed');
    if (this.preparing.has(project) || this.records.get(project)?.run.state === 'running') return refuse('a run is going in this project: wait for it to end, or Stop… it');
    this.preparing.add(project);
    try {
      const why = applies(kind, item);
      if (why !== null) return refuse(why);
      const c = new Checks(parts);
      const branch = item.branch;
      if (branch === null || item.tip === null) return refuse('this item names no branch');
      log(`checking ${branch}'s tip`);
      const tip = await c.tipOf(branch);
      if (isWhy(tip)) return refuse(tip.why);
      if (!tip.startsWith(item.tip)) return refuse(MOVED);
      log(`tip ${tip} matches; checking the folder, the signer list and the report`);
      const plan =
        kind === 'merge'
          ? await mergePlan(item, parts, c, branch, tip)
          : kind === 'push'
            ? await pushPlan(parts, c, tip)
            : kind === 'commit'
              ? await commitPlan(typed, parts, c, branch, tip)
              : await signPlan(kind, item, typed, parts, c, branch, tip);
      if (typeof plan === 'string') return refuse(plan);
      const line = shown(plan.line, plan.program);
      log(`checks passed; asking you to confirm, in ${plan.line.folder}: ${line}`);
      const yes = await parts.confirm({ title: plan.title, folder: plan.line.folder, line, detail: plan.detail });
      if (!yes) return refuse('cancelled: nothing ran');
      log('confirmed; checking again');
      const again = await plan.again();
      if (again !== null) return refuse(again);
      this.begin(project, item, kind, plan, line, parts, c);
      log('started');
      return DONE;
    } catch (e) {
      log(`failed: ${e instanceof Error ? e.message : String(e)}`);
      throw e;
    } finally {
      this.preparing.delete(project);
    }
  }

  private begin(project: string, item: Item, kind: RunKind, plan: Plan, line: string, parts: RunParts, c: Checks): void {
    const run: Run = { project, item: item.id, branch: item.branch, kind, line, folder: plan.line.folder, startedAt: this.now().toISOString(), endedAt: null, state: 'running', code: null, output: '', cut: false, note: '', needsInput: false };
    const record: Record_ = { run, words: new Words(), running: null, handoff: null };
    this.records.set(project, record);
    const running = startRun(plan.program, plan.line.args, runEnv(parts.runOptions.path, parts.runOptions.source), plan.line.folder, (text) => {
      record.words.add(text);
      this.soon();
    });
    record.running = running;
    this.push();
    void running.ended.then(async (end) => {
      run.endedAt = this.now().toISOString();
      run.code = end.code;
      record.running = null;
      if (end.startError !== null) {
        run.state = 'not-started';
        run.note = `It could not start (${end.startError}).`;
      } else if (end.stopped) {
        run.state = 'stopped';
      } else {
        run.state = end.code === 0 ? 'done' : 'failed';
      }
      const notes: string[] = [];
      if (run.state === 'stopped') notes.push('You stopped it.');
      if (kind === 'merge' && run.state !== 'done' && (await c.midMerge(plan.line.folder).catch(() => false))) {
        notes.push(`git is mid-merge in ${plan.line.folder}: finish the merge there, or undo it with git merge --abort.`);
      }
      if (run.state === 'stopped' && (kind === 'sign' || kind === 'waive-confirm' || kind === 'accept' || kind === 'commit')) {
        notes.push(kind === 'commit' ? 'Check whether the commit landed: the list and screen 3 show the branch as it is at their next read.' : 'Check whether the sign-off landed: the item moves to Result to merge if it did.');
      }
      if (run.state === 'failed' && neededInput(record.words.text())) {
        run.needsInput = true;
        record.handoff = { program: plan.program, args: [...plan.line.args], folder: plan.line.folder, line };
        notes.push(`It needs input a button's run cannot give (a passphrase, a password or a PIN): run its line in a terminal, in ${plan.line.folder}: ${line}`);
      }
      if (notes.length > 0) run.note = [run.note, ...notes].filter((n) => n !== '').join(' ');
      parts.log?.(`run ${kind} ${item.id}: ended ${run.state}, exit ${String(run.code)}${run.note === '' ? '' : `; ${run.note}`}`);
      this.push();
    });
  }

  /** Stop every run at once, with no confirm: quitting with Quit anyway (review round 1 nit, index.ts:369), so no run is left detached. */
  stopAll(): void {
    for (const r of this.records.values()) r.running?.stop();
  }

  /** Stop the project's run, after one confirm. */
  async stop(project: string, confirm: (c: Confirm) => Promise<boolean>): Promise<Change> {
    const r = this.records.get(project);
    if (r === undefined || r.run.state !== 'running' || r.running === null) return notDone('nothing runs in this project');
    const yes = await confirm({ title: 'Stop the run', folder: r.run.folder, line: r.run.line, detail: 'Stop interrupts it as Ctrl-C would. A merge stopped half-way leaves git mid-merge.' });
    if (!yes) return notDone('cancelled: it still runs');
    if (r.running === null) return notDone('it had already ended');
    r.running.stop();
    return DONE;
  }
}

/**
 * E-APPSIGN.W4: the folder the app's terminal opens in for `item` - its branch's folder as git worktree list
 * gives it now (uncommitted changes allowed: he opens a terminal to look); or why none.
 */
export async function terminalFolder(item: Item, parts: Pick<RunParts, 'project' | 'git' | 'runOptions' | 'runner'>): Promise<string | { why: string }> {
  const branch = item.branch;
  if (branch === null) return { why: 'this item names no branch, so it has no folder' };
  if (!keelBranch(branch)) return { why: `${branch} is not a branch name keel gives` };
  return new Checks(parts as RunParts).folderOf(branch, true);
}
