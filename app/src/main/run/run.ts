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
import type { Change, GitBranch, GitWorktree, Item, Run, RunFrom, RunKind, View } from '../../shared/contract.ts';
import { epicOfUnit, isEpicBranch, isTaskBranch, isUnitBranch, keelBranch, unitOfTask } from '../../shared/names.ts';
import { RESULT_TITLE } from '../../shared/items.ts';
import { visible } from '../../shared/hidden.ts';
import { ProjectRunner, runRoster, runStaged, type Captured, type CommandName, type RunOptions } from '../commands.ts';
import { parseRefs, parseRemote, parseWorktrees } from '../reader/git.ts';
import { archivedResults, resultPageAt, type OpenParts } from '../open/open.ts';
import { commitLine, FULL_TIP, identities, mergeLine, neededInput, pushLine, readRoster, readRunsList, runEntryWhy, type RunEntry, type RosterEntry, shown, signLine, signsWithKey, type Line, type Waiver } from './values.ts';
import { runEnv, startRun, type Running } from './runner.ts';
import { actionRunCode, itemRunCode, runCode } from './end.ts';

/**
 * E-APPRUN.W3: the folder git worktree list names for `branch`, with nothing uncommitted (unless `dirtyOk`), for a
 * keel or run action's press; or why not. The same check run.ts's own runs make.
 */
export async function folderOfBranch(parts: Pick<RunParts, 'project' | 'git' | 'runOptions' | 'runner'>, branch: string, dirtyOk = false): Promise<string | { why: string }> {
  return new Checks(parts as RunParts).folderOf(branch, dirtyOk);
}

/** E-APPRUN.W3: the folder's HEAD now, a full commit id, or why not. */
export async function headOfFolder(parts: Pick<RunParts, 'project' | 'git' | 'runOptions' | 'runner'>, folder: string): Promise<string | { why: string }> {
  const r = await new Checks(parts as RunParts).read('head', { project: folder });
  if (typeof r === 'string') return { why: r };
  if (r.startError !== null || r.timedOut || r.code !== 0 || r.cut) return { why: 'git could not read the folder\'s HEAD' };
  const tip = r.stdout.trim();
  return FULL_TIP.test(tip) ? tip : { why: 'the folder\'s HEAD is not a full commit id' };
}

/** E-APPRUN.W3: main's committed .keel/runs.json, read now; or why not (no file, or not a list this app reads). */
export async function runsOfMain(parts: Pick<RunParts, 'project' | 'git' | 'runOptions' | 'runner'>, main: string): Promise<RunEntry[] | { why: string }> {
  const r = await new Checks(parts as RunParts).read('show-runs', { project: main });
  if (typeof r === 'string') return { why: r };
  if (r.startError !== null || r.timedOut || r.cut || r.code !== 0) return { why: "main has no .keel/runs.json this app can read" };
  const list = readRunsList(r.stdout);
  if (list === null) return { why: "main's .keel/runs.json is not a list this app reads" };
  return list;
}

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
  /**
   * E-APPRUN.W3: every run's terminal (terminal/views.ts). When given, a run starts there - its output file, its
   * record, its start and end lines and its view - instead of runner.ts's child process, and `main` is the main
   * checkout whose .router/out/ keeps them. Absent: runner.ts, as E-APPSIGN.W3 had it.
   */
  command?: CommandStarter;
  /** The main checkout the run's output file and record go under (with `command`). */
  main?: string;
  /** E-APPBUILD.W9: the router item's action it was pressed on, kept on the run so that action's button finds it. */
  pressed?: RunFrom;
}

/** A run a command starter starts: the line's words, its folder, and the run as the window should see its end. */
export interface CommandStart {
  project: string;
  main: string;
  item: string;
  action: string;
  kind: RunKind;
  label: string;
  folder: string;
  program: string;
  args: readonly string[];
  /** The limit in whole minutes; null: none (a sign-off waits on a key's touch). */
  limitMin: number | null;
  branch: string | null;
  /** The router item's action it was pressed on (RunParts.pressed). */
  from?: RunFrom;
  onEnd?: (run: Run) => void;
}

/** The run terminals a run starts in (terminal/views.ts RunTerminals, behind an injected pty). */
export interface CommandStarter {
  start(req: CommandStart): Change & { run?: Run };
  stop(id: string): void;
  stopAll(): void;
  running(project: string): boolean;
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
   * Who may sign, asked of keel in `folder`, where the signing command will run, so keel loads the config and the
   * roster it will (keel mr roster: confirm <tip> --target R, or commit). The app judges no roster line and no tier
   * itself (E-APPSIGN epic review round 2); a roster keel refuses is refused here in keel's words.
   */
  async roster(folder: string, how: { confirm: { tip: string; target: string } } | 'commit'): Promise<{ ids: string[]; entries: RosterEntry[] } | { why: string }> {
    if (this.parts.keel === null) return { why: 'keel was not found: choose it in the settings' };
    const r = await runRoster(this.parts.keel, folder, how, this.parts.runOptions);
    if (r.timedOut) return { why: 'keel did not answer who may sign' };
    if (r.code !== 0) return { why: `keel refuses: ${r.stderr.trim().split('\n').slice(0, 3).join(' ') || 'it gave no reason'}` };
    const answer = readRoster(r.stdout);
    if (answer === null) return { why: "keel's answer on who may sign was not roster/v1: update keel" };
    const ids = identities(answer.entries);
    if (ids.length === 0) return { why: `${answer.source} lists nobody keel accepts` };
    return { ids, entries: answer.entries };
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
  // E-APPBUILD.W9: a review that did not pass is waived from its unit's waiver step (UC-APP-3), so the waiver's two
  // runs also take a result whose review failed; keel judges the waiver. Sign off and Accept stay a result to sign's.
  const failed = item.title === RESULT_TITLE.failed && (item.kind === 'result' || item.kind === 'epic-result');
  if (kind === 'waive' || kind === 'waive-confirm') return toSign || failed ? null : 'only a result to sign or one whose review failed is waived';
  if (kind === 'sign' || kind === 'accept') return toSign ? null : 'only a result to sign is signed off';
  if (kind === 'merge') return toMerge || item.kind === 'task' ? null : 'only a signed result or a task is merged';
  if (kind === 'push') return item.kind === 'push' ? null : 'only main not pushed is pushed';
  // A rule commit comes before the unit's review (the owner's bug, 2026-12-02): a work unit's branch is enough, its
  // folder and staged files are checked by commitPlan; a result item (screen 3's Commit…) is one such item.
  return item.branch !== null && isUnitBranch(item.branch) ? null : "a rule-file commit is made in a work unit's folder";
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
  const roster = await c.roster(folder, { confirm: { tip, target } });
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
  const roster = await c.roster(folder, 'commit');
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

/** The ended records kept per project: the newest this many, as the run terminals keep their ended ten. A
 * running record is never dropped. */
export const RUNS_KEPT = 10;

/**
 * The key of `project`'s run from `item`, the identity every layer uses (epic review round 1, finding 3): the
 * shared run code (shared/run.ts), never the raw item id. The run terminals refuse a second run on that code
 * (views.ts runningOn) and the window matches by it, so a lossy code that brings two raw ids together is one
 * identity here too: they share the lock instead of each layer disagreeing about which item is busy.
 */
export const runKeyOf = (project: string, item: string): string => `${project}\u0000${itemRunCode(item)}`;

/** The keys of the ended records past the newest `RUNS_KEPT` in their project; a running record is never chosen
 * (E-RUNFIX epic review round 1, finding 4: records were only ever added).
 *
 * Ordered by when a record ENDED, not when it started, as the run terminals keep their ended ten (terminal/views.ts:
 * a run is the newest by `endedAt`). A run that started long ago but just ended is the newest, not the oldest; and
 * `keep`, the record whose own end reply is being drawn, is never chosen, so a prune cannot drop the run from the
 * very reply that reports its end (epic review round 2, finding 1). */
export function trimEnded<T extends { run: Pick<Run, 'project' | 'state' | 'startedAt' | 'endedAt'> }>(records: Iterable<readonly [string, T]>, keep?: string): string[] {
  const ended = new Map<string, Array<readonly [string, T]>>();
  for (const entry of records) {
    const run = entry[1].run;
    if (run.state === 'running') continue;
    const list = ended.get(run.project) ?? [];
    list.push(entry);
    ended.set(run.project, list);
  }
  const drop: string[] = [];
  for (const list of ended.values()) {
    if (list.length <= RUNS_KEPT) continue;
    const endedAt = (e: readonly [string, T]): number => Date.parse(e[1].run.endedAt ?? e[1].run.startedAt);
    list.sort((a, b) => endedAt(b) - endedAt(a));
    for (const entry of list.slice(RUNS_KEPT)) if (entry[0] !== keep) drop.push(entry[0]);
  }
  return drop;
}

/** The runs, E-RUNFIX.W5's per-item lock: one run at a time from an item, different items side by side. */
export class Runs {
  /** A record per project and item code (the key is `runKeyOf`): a second command on the same item finds it busy. */
  private readonly records = new Map<string, Record_>();
  /** E-APPRUN.W3: the run terminals every run started here goes through, or null (runner.ts). */
  private command: CommandStarter | null = null;
  /** The project+item keys being checked or confirmed: a second click on one item finds it busy. */
  private readonly preparing = new Set<string>();
  private readonly push: () => void;
  private readonly now: () => Date;
  private timer: NodeJS.Timeout | null = null;

  constructor(push: () => void, now: () => Date = () => new Date()) {
    this.push = push;
    this.now = now;
  }

  /** The record key of `project`'s item: a project and an item never share a run (the shared code, never the raw id). */
  private static keyOf(project: string, item: string): string {
    return runKeyOf(project, item);
  }

  /**
   * Drop the ended records past RUNS_KEPT in their project: the run.get reply stops growing with every item ever
   * run. `keep` is the record whose own end this is: it stays for that reply, so its end is never pruned before
   * the window reads it (epic review round 2, finding 1).
   */
  private pruneEnded(keep?: string): void {
    for (const key of trimEnded(this.records.entries(), keep)) this.records.delete(key);
  }

  /**
   * The runs the window draws: only `project`'s (the listed one; every project's when not given), each with
   * the last RUN_VIEW_CAP characters of its words (review round 1, run.ts:388: run.changed asks this up to
   * four times a second, never the whole output of every project).
   */
  list(project?: string | null): Run[] {
    return [...this.records.values()]
      .filter((r) => project === undefined || r.run.project === project)
      .map((r) => {
        const output = r.words.text();
        return { ...r.run, output: output.length > RUN_VIEW_CAP ? output.slice(output.length - RUN_VIEW_CAP) : output, cut: output.length > RUN_VIEW_CAP };
      });
  }

  /** Whether any run is going (quitting asks first). */
  running(): boolean {
    return [...this.records.values()].some((r) => r.run.state === 'running');
  }

  /** The project's newest run that needed input, for the app's terminal (W4): its checked line. */
  handoff(project: string): Handoff | null {
    let found: Record_ | null = null;
    for (const r of this.records.values()) {
      if (r.run.project !== project || r.handoff === null) continue;
      if (found === null || Date.parse(r.run.startedAt) > Date.parse(found.run.startedAt)) found = r;
    }
    return found?.handoff ?? null;
  }

  private soon(): void {
    if (this.timer !== null) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.push();
    }, PUSH_EVERY_MS);
    this.timer.unref?.();
  }

  /**
   * Check, confirm, check again, then start `kind` on `item` (as `view` lists it). Done means it started; its end shows
   * in run.get, and is handed to `onEnd` (E-APPHIST.W2: the owner's record keeps it).
   */
  async start(kind: RunKind, item: Item, view: View, typed: Typed, parts: RunParts, onEnd?: (run: Run) => void): Promise<Change> {
    const project = parts.project.id;
    const key = Runs.keyOf(project, item.id);
    this.command = parts.command ?? null;
    const log = (line: string) => parts.log?.(`run ${kind} ${item.id}: ${line}`);
    const refuse = (why: string): Change => {
      log(`not run: ${why}`);
      return notDone(why);
    };
    log(`received (project ${project}, branch ${item.branch ?? 'none'}, tip ${item.tip ?? 'none'}, title "${item.title}")`);
    if (view.project === null || view.project.id !== project) return refuse('the list is of a project no longer listed');
    if (this.preparing.has(key) || this.records.get(key)?.run.state === 'running') return refuse('a run from this item is going: wait for it to end, or Stop… it');
    this.preparing.add(key);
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
      const began = await this.begin(project, item, kind, plan, line, parts, c, onEnd);
      if (!began.done) return began;
      log('started');
      return DONE;
    } catch (e) {
      log(`failed: ${e instanceof Error ? e.message : String(e)}`);
      throw e;
    } finally {
      this.preparing.delete(key);
    }
  }

  private async begin(project: string, item: Item, kind: RunKind, plan: Plan, line: string, parts: RunParts, c: Checks, onEnd?: (run: Run) => void): Promise<Change> {
    const key = Runs.keyOf(project, item.id);
    // The run's item is the shared code, the identity RunTerminals.runningOn and the window match on (finding 3).
    const from = parts.pressed === undefined ? {} : { from: parts.pressed };
    const run: Run = { project, item: itemRunCode(item.id), branch: item.branch, kind, line, folder: plan.line.folder, startedAt: this.now().toISOString(), endedAt: null, state: 'running', code: null, output: '', cut: false, note: '', needsInput: false, ...from };
    if (parts.command !== undefined && parts.main !== undefined) {
      const notes = async (ended: Run): Promise<void> => {
        const extra: string[] = [];
        if (ended.state === 'stopped') extra.push('You stopped it.');
        if (kind === 'merge' && ended.state !== 'done' && (await c.midMerge(plan.line.folder).catch(() => false))) {
          extra.push(`git is mid-merge in ${plan.line.folder}: finish the merge there, or undo it with git merge --abort.`);
        }
        if (ended.state === 'stopped' && (kind === 'sign' || kind === 'waive-confirm' || kind === 'accept' || kind === 'commit')) {
          extra.push(kind === 'commit' ? 'Check whether the commit landed: the list and screen 3 show the branch as it is at their next read.' : 'Check whether the sign-off landed: the item moves to Result to merge if it did.');
        }
        if (ended.state === 'failed' && neededInput(ended.output)) {
          extra.push(`It needs input a button's run cannot give (a passphrase, a password or a PIN): run its line in a terminal, in ${plan.line.folder}: ${line}`);
        }
        const done: Run = { ...ended, note: [ended.note, ...extra].filter((n) => n !== '').join(' '), needsInput: ended.state === 'failed' && neededInput(ended.output) };
        const rec = this.records.get(key);
        if (rec !== undefined && rec.run.item === done.item) this.records.set(key, { ...rec, run: done });
        this.pruneEnded(key);
        parts.log?.(`run ${kind} ${item.id}: ended ${done.state}, exit ${String(done.code)}${done.note === '' ? '' : `; ${done.note}`}`);
        onEnd?.({ ...done });
        this.push();
      };
      const started = parts.command.start({ project, main: parts.main, item: itemRunCode(item.id), action: actionRunCode(kind), kind, label: plan.title, folder: plan.line.folder, program: plan.program, args: plan.line.args, limitMin: kind === 'sign' || kind === 'waive' || kind === 'waive-confirm' || kind === 'accept' ? null : 30, branch: item.branch, ...from, onEnd: (ended) => void notes(ended) });
      if (!started.done) {
        parts.log?.(`run ${kind} ${item.id}: not run: ${started.why}`);
        return started;
      }
      const shownRun = started.run ?? run;
      this.records.set(key, { run: shownRun, words: new Words(), running: null, handoff: null });
      this.push();
      return DONE;
    }
    const record: Record_ = { run, words: new Words(), running: null, handoff: null };
    this.records.set(key, record);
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
      this.pruneEnded(key);
      parts.log?.(`run ${kind} ${item.id}: ended ${run.state}, exit ${String(run.code)}${run.note === '' ? '' : `; ${run.note}`}`);
      onEnd?.({ ...run });
      this.push();
    });
    return DONE;
  }

  /** Stop every run at once, with no confirm: quitting with Quit anyway (review round 1 nit, index.ts:369), so no run is left detached. */
  stopAll(parts?: RunParts): void {
    for (const r of this.records.values()) r.running?.stop();
    parts?.command?.stopAll();
  }

  /** Stop a project's run (the oldest still going, when several items run side by side), after one confirm. */
  async stop(project: string, confirm: (c: Confirm) => Promise<boolean>): Promise<Change> {
    const r = [...this.records.values()].find((x) => x.run.project === project && x.run.state === 'running');
    if (r === undefined) return notDone('nothing runs in this project');
    const yes = await confirm({ title: 'Stop the run', folder: r.run.folder, line: r.run.line, detail: 'Stop interrupts it as Ctrl-C would. A merge stopped half-way leaves git mid-merge.' });
    if (!yes) return notDone('cancelled: it still runs');
    if (r.running !== null) {
      r.running.stop();
      return DONE;
    }
    if (r.run.id !== undefined && this.command !== null) {
      this.command.stop(r.run.id);
      return DONE;
    }
    return notDone('it had already ended');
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
