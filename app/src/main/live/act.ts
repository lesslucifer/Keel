// The owner's press on a router item (E-APPLIVE.W3; the W3 plan's details.actions and details.links). The
// window names an item and an action id (or a link's place), and what he chose or typed; everything else is
// read here, at the press, from the store and git: nothing a field says runs by itself (DEC-86, DEC-87).
//
// By level, after the app's floor (floor.ts; a level raised, never lowered):
//  - predefined: sign-off, merge, rule-commit and push resolve to the item git shows for that branch (and
//    tip) in today's list and call today's checked run path with it (run.ts: the same checks, line, confirm
//    and live words as its buttons); no such item at that tip runs nothing. open is a link; terminal opens the
//    app's terminal in a folder git worktree list names now; attach types claude attach with the worker's
//    session in the main checkout, for the owner's Return; answer goes to the one answer function, checked first.
//  - a free line (always needs-review, E-APPRUN.W2 rule 8): the window draws the line, folder and why under the
//    item with one Run (E-RUNFIX.W4; no Cancel); Run sends its sha256, and the app checks the line and folder
//    again, then runs it in a run terminal (E-APPRUN.W3; no Mac dialog, no typing).
//  - keel and run: the branch's worktree, HEAD checked at the tip, then the built argv in a run terminal.
// While the router catches up (the store's sync mark), free lines wait.

import { createHash } from 'node:crypto';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import type { Change, Item, LiveAction, LiveItem, LiveLinkTarget, RunKind, View } from '../../shared/contract.ts';
import { answerWhy, linkTarget, liveItem, NO_ROUTER, type AnswerInput } from '../../shared/live.ts';
import { RESULT_TITLE, shQuote } from '../../shared/items.ts';
import { answerContent } from '../router/answer.ts';
import { typedWhy } from '../../shared/typed.ts';
import { effectiveLevel } from './floor.ts';
import { ProjectRunner, type RunOptions } from '../commands.ts';
import { parseWorktrees } from '../reader/git.ts';
import { isUnitBranch, wuOfBranch } from '../../shared/names.ts';
import type { PressFrom, TerminalFrom } from '../history/presses.ts';
import { shortSession } from '../../shared/workers.ts';
import { entryLine, findRun, keelLine, limitMinutes, readRunsList, type RunEntry } from '../run/values.ts';
import { runCode } from '../run/end.ts';

/** The paths git worktree list --porcelain gives in `main` now (the main checkout first); or why not. */
export async function readWorktrees(git: string, main: string, runOptions: Omit<RunOptions, 'before245' | 'timeoutMs'>, runner?: ProjectRunner): Promise<string[] | { why: string }> {
  const r = await (runner ?? new ProjectRunner(main, runOptions)).run(git, 'worktrees', {});
  if (typeof r === 'string') return { why: r };
  if (r.startError !== null || r.timedOut || r.code !== 0 || r.cut) return { why: 'git could not list the worktrees' };
  return parseWorktrees(r.stdout).map((w) => w.path);
}

/** W2's words for an answer while no router runs: shared/live.ts's one copy. */
export { NO_ROUTER };

/** The words for a command while the store catches up (W1 details.sync). */
export const CATCHING_UP = 'waits while the router catches up';

/** The one answer function (the W3 plan's beside-w2.seam-answer): W2's client, joined by routerAnswer. */
export type AnswerFn = (item: string, action: string, input: AnswerInput) => Promise<Change>;

/** The shipped default: no router runs, so the answer is refused and nothing changes; the item keeps waiting. */
export const noRouter: AnswerFn = async () => ({ done: false, why: NO_ROUTER });

/**
 * The join (the W3 plan's beside-w2.at-the-join 1): the answer function over the app's router (W2's
 * RouterApp.answer), given the listed project's main checkout at the press. The host checks the answer again
 * and refuses it with NO_ROUTER's words while no router runs; a project not listed is refused before it.
 */
export function routerAnswer(main: () => Promise<string | { why: string }>, send: (checkout: string, a: { item: string; action: string; kind: 'choice' | 'text'; value: string }) => Promise<Change>): AnswerFn {
  return async (item, action, input) => {
    const m = await main();
    if (typeof m !== 'string') return { done: false, why: m.why };
    return 'choice' in input ? send(m, { item, action, kind: 'choice', value: input.choice }) : send(m, { item, action, kind: 'text', value: input.text });
  };
}

/** What a press needs from the app. */
export interface ActParts {
  /** The reader's view as it stands. */
  view(): View;
  /** The listed project's main checkout, or why none. */
  main(view: View): Promise<string | { why: string }>;
  /** The paths git worktree list --porcelain gives in the main checkout, read now; or why not. */
  worktrees(main: string): Promise<string[] | { why: string }>;
  /** Today's checked run path (run.ts Runs.start, through handlers' parts.run) on a listed git item; `from` names the router item and action pressed (E-APPHIST.W2: the record keeps the press). */
  run(kind: RunKind, item: Item, view: View, typed: { message?: string }, from?: PressFrom): Promise<Change>;
  /** The app's terminal in `folder` (terminal/host.ts), `line` typed there, never followed by Return; `from` as for run (a screen's button names a ScreenPress: the record keeps it as source screen). */
  terminal(folder: string, line: string | null, from?: TerminalFrom): Promise<Change>;
  /** The answer function: routerAnswer over the app's router (index.ts); noRouter where none is wired. */
  answer: AnswerFn;
  /** E-APPTALK.W1, A23: put a text on the clipboard (Electron's, in index.ts); absent where none is wired. */
  copy?: (text: string) => void | Promise<void>;
  /** A link's target opened: a doc at its tip, a branch's diff, a web address after its dialog. */
  open(target: LiveLinkTarget, view: View): Promise<Change>;
  /** The unpackaged run's trace. */
  log?: (line: string) => void;
  /** E-APPRUN.W3: a run terminal (terminal/views.ts RunTerminals), built here from checked values. */
  command?(req: TerminalRunAsk): Promise<Change> | Change;
  /** The folder git worktree list names for `branch` now, with nothing uncommitted; or why not. */
  folderOf?(branch: string): Promise<string | { why: string }>;
  /** The worktree's HEAD at `folder` now, a full id; or why not. */
  headOf?(folder: string): Promise<string | { why: string }>;
  /** main's committed .keel/runs.json, read now (git show main:.keel/runs.json); or why not. */
  runsOf?(main: string): Promise<RunEntry[] | { why: string }>;
  /** The configured program for a run's first word (keel's chosen path, E-APPRUN.W3's nit): the same one a sign-off runs. */
  program?(name: string): Promise<string>;
}

/** What a run terminal starts (terminal/views.ts RunStart, in this module's words). */
export interface TerminalRunAsk {
  project: string;
  main: string;
  item: string;
  action: string;
  kind: 'keel' | 'run' | 'line';
  label: string;
  folder: string;
  /** A free line, in the owner's login shell. */
  line?: string;
  /** A built argv, run with no shell. */
  program?: string;
  args?: readonly string[];
  limitMin: number;
  branch: string;
}

/** The sha256 of a free line as the window drew it: its line and its folder, one after the other, with a NUL between. */
export function lineHash(line: string, folder: string): string {
  return createHash('sha256').update(`${line}\u0000${folder}`).digest('hex');
}

const notDone = (why: string): Change => ({ done: false, why });

/**
 * A press's open, a doc's or a diff's in the Opens' queue (the epic review, I1: they copy and write under the app
 * folder, as Open does). A web link's is not queued: it writes nothing, and its address dialog would hold the
 * queue while the owner reads it (epic review round 2's nit, index.ts:607).
 */
export function queuedOpen(open: ActParts['open'], inOpens: <T>(f: () => Promise<T>) => Promise<T>): ActParts['open'] {
  return (target, view) => (linkTarget(target).open === 'web' ? open(target, view) : inOpens(() => open(target, view)));
}
const NOT_LISTED = "that item is not in the router's store now: the screen shows it as it is";

/** The git item today's list shows for `branch` at the full `tip` (a moved tip finds none), by `want`. */
function gitItem(view: View, branch: string, tip: string | null, want: (i: Item) => boolean): Item | null {
  const b = view.git?.branches.find((x) => x.name === branch);
  if (b === undefined || (tip !== null && b.tip !== tip)) return null;
  return view.items.find((i) => i.branch === branch && i.tip !== null && b.tip.startsWith(i.tip) && want(i)) ?? null;
}

/**
 * The owner's bug of 2026-12-02 (epic review round 1): a rule commit comes before its unit's review, so the list has no
 * result item for the branch yet. The work unit branch git lists now, at its tip, stands in for it; the run path
 * (run.ts commitPlan) then finds its folder by git worktree list and reads the staged files there, as Commit… does.
 */
function unitBranchItem(view: View, branch: string): Item | null {
  const b = view.git?.branches.find((x) => x.name === branch);
  if (b === undefined || !isUnitBranch(branch)) return null;
  return { id: `rule-commit ${branch}`, kind: 'motion', group: 'yours', wu: wuOfBranch(branch), epic: null, title: 'Rule files to commit', branch, tip: b.tip.slice(0, 7), since: null, why: 'Its staged rule files wait for your commit.', open: 'none', markable: false, worker: null, line: null, text: [] };
}

const toSign = (i: Item) => i.title === RESULT_TITLE.sign || i.title === RESULT_TITLE.epicSign;
const toMerge = (i: Item) => i.title === RESULT_TITLE.merge || i.title === RESULT_TITLE.epicMerge || i.kind === 'task';

/**
 * E-APPLIVE.W3: the git item a sign-off resolves to, when its review is not a PASS: the waiver steps are on that
 * unit's screen 3, so the window opens it there instead of pressing (the W3 plan's details.actions.predefined).
 */
export function waiverUnit(view: View, action: LiveAction): string | null {
  if (action.level !== 'predefined' || action.kind !== 'sign-off') return null;
  const i = gitItem(view, action.branch, action.tip, toSign);
  if (i === null || i.kind !== 'result') return null;
  const tip = view.git?.branches.find((b) => b.name === action.branch)?.tip ?? '';
  return view.git?.reviews[tip]?.verdict === 'PASS' ? null : i.id;
}

/** The folder, if git worktree list names it now; else why not. */
async function folderNow(parts: ActParts, view: View, folder: string): Promise<{ main: string; folders: string[] } | string> {
  const main = await parts.main(view);
  if (typeof main !== 'string') return main.why;
  const wts = await parts.worktrees(main);
  if (!Array.isArray(wts)) return wts.why;
  if (!path.isAbsolute(folder) || !wts.includes(folder)) return `${folder} is no longer a folder of this project`;
  return { main, folders: wts };
}

async function predefined(parts: ActParts, view: View, item: LiveItem, a: Extract<LiveAction, { level: 'predefined' }>, input: { choice?: string | undefined; text?: string | undefined }): Promise<Change> {
  const from: PressFrom = { code: item.code, action: a.id, kind: a.kind, level: a.level };
  if (a.kind !== 'answer' && input.choice !== undefined) return notDone('that action takes no answer');
  if (a.kind !== 'answer' && a.kind !== 'rule-commit' && input.text !== undefined) return notDone('that action takes no text');
  switch (a.kind) {
    case 'answer': {
      const why = answerWhy(a, input);
      if (why !== null) return notDone(why);
      const answer: AnswerInput = input.choice !== undefined ? { choice: input.choice } : { text: input.text as string };
      return parts.answer(item.code, a.id, answer);
    }
    case 'sign-off': {
      const i = gitItem(view, a.branch, a.tip, toSign);
      if (i === null) return notDone('nothing to sign at that tip: the list shows it as it is now');
      return parts.run('sign', i, view, {}, from);
    }
    case 'merge': {
      const i = gitItem(view, a.branch, a.tip, toMerge);
      if (i === null) return notDone('nothing to merge at that tip: the list shows it as it is now');
      return parts.run('merge', i, view, {}, from);
    }
    case 'rule-commit': {
      const i = gitItem(view, a.branch, null, (x) => x.kind === 'result') ?? unitBranchItem(view, a.branch);
      if (i === null) return notDone('nothing to commit on that branch: the list shows it as it is now');
      const why = typedWhy(input.text, 'commit message');
      if (why !== null) return notDone(why);
      return parts.run('commit', i, view, { message: input.text as string }, from);
    }
    case 'push': {
      const i = view.items.find((x) => x.kind === 'push') ?? null;
      if (i === null) return notDone('nothing to push: the list shows main as it is now');
      return parts.run('push', i, view, {}, from);
    }
    case 'open':
      return parts.open(a.link, view);
    case 'terminal': {
      const f = await folderNow(parts, view, a.folder);
      if (typeof f === 'string') return notDone(f);
      return parts.terminal(a.folder, null, from);
    }
    case 'attach':
      return attachWorker(parts, view, a.worker, from);
    case 'keel':
    case 'run': {
      if (parts.command === undefined || parts.folderOf === undefined || parts.headOf === undefined) return notDone('run terminals are not available');
      const main = await parts.main(view);
      if (typeof main !== 'string') return notDone(main.why);
      const project = view.project?.id ?? '';
      const folder = await parts.folderOf(a.branch);
      if (typeof folder !== 'string') return notDone(folder.why);
      // HEAD at the tip: a moved branch runs nothing (the plan's press).
      const head = await parts.headOf(folder);
      if (typeof head !== 'string') return notDone(head.why);
      if (head !== a.tip) return notDone(`the worktree at ${folder} has HEAD ${head.slice(0, 7)}, not ${a.tip.slice(0, 7)}: nothing ran`);
      if (a.kind === 'keel') {
        let line;
        try {
          line = keelLine(a.verb, a.branch, a.tip, folder);
        } catch (e) {
          return notDone((e as Error).message);
        }
        // The configured keel path, as a sign-off runs it (review round 1's nit): never a bare name off the PATH.
        const program = parts.program !== undefined ? await parts.program(line.program) : line.program;
        parts.log?.(`keel ${a.verb} in ${folder}: ${program} ${line.args.join(' ')}`);
        return parts.command({ project, main, item: runCode(item.code, 41), action: runCode(a.id, 25), kind: 'keel', label: a.label, folder, program, args: line.args, limitMin: limitMinutes(a.limit), branch: a.branch });
      }
      if (parts.runsOf === undefined) return notDone('run entries are not available');
      const list = await parts.runsOf(main);
      if (!Array.isArray(list)) return notDone(list.why);
      const entry = findRun(list, a.run);
      if (entry === null) return notDone(`${a.run} is not an id in main's .keel/runs.json: nothing ran`);
      // The entry's worktrees kind: an `app` entry runs only where the worktree carries the app (its dir).
      let carriesApp = true;
      if (entry.worktrees === 'app') {
        try {
          carriesApp = (await stat(path.join(folder, entry.dir))).isDirectory();
        } catch {
          carriesApp = false;
        }
      }
      let line;
      try {
        line = entryLine(entry, folder, carriesApp);
      } catch (e) {
        return notDone((e as Error).message);
      }
      parts.log?.(`run ${a.run} in ${line.folder}: ${line.program} ${line.args.join(' ')}`);
      return parts.command({ project, main, item: runCode(item.code, 41), action: runCode(a.id, 25), kind: 'run', label: a.label, folder: line.folder, program: line.program, args: line.args, limitMin: limitMinutes(entry.limit), branch: a.branch });
    }
  }
}

/**
 * E-APPWORK.W2 (DEC-95): Attach on a worker, the one path - a router item's attach action, the Workers screen's and an
 * item's worker line (workers.attach). The worker's session is read from the router's store as the reader holds it at
 * the press (worker/<name>, the watchdog's one writer), shortened to the id claude attach takes (E-APPRUN.W1,
 * shortSession: its first 8 hex), and typed as claude attach <short id> in Keel's terminal in the main checkout;
 * never followed by Return: what runs, and what the owner types to the worker after, is his. Nothing here sends a
 * worker anything. `from` is the press the record keeps: a router item's attach action passes its PressFrom; the
 * Workers screen passes a ScreenPress naming the worker (epic review round 1, B1).
 */
export async function attachWorker(parts: Pick<ActParts, 'main' | 'terminal' | 'log'>, view: View, name: string, from?: TerminalFrom): Promise<Change> {
  const w = view.router.values[`worker/${name}`];
  const short = shortSession(typeof w === 'object' && w !== null && !Array.isArray(w) ? (w as Record<string, unknown>).session : undefined);
  if (short === null) return notDone(`the router names no session claude attach takes for ${name}`);
  const main = await parts.main(view);
  if (typeof main !== 'string') return notDone(main.why);
  parts.log?.(`attach ${name}: typing claude attach ${short} in ${main}'s terminal, for his Return`);
  return parts.terminal(main, `claude attach ${shQuote(short)}`, from);
}

/**
 * E-APPTALK.W1, A23: a line on the clipboard, for a router started outside the app (live.copy), or (E-RUNFIX.W4) a
 * free line's command. The item and its action are read from the store now and checked as a press checks them: an
 * answer through answerWhy, a free line through the run path's folder, floor and sha256 checks. The window never
 * names the text: an answer's line is "Owner (app): <item> <action>: <answer>", the one the host would write; a free
 * line's is "cd <folder> && <line>", checked against the line and folder it showed.
 */
export async function copyAnswer(parts: ActParts, args: { item: string; action: string; choice?: string | undefined; text?: string | undefined; hash?: string | undefined }): Promise<Change> {
  const view = parts.view();
  const item = liveItem(view.live, args.item);
  if (item === null) return notDone(NOT_LISTED);
  const a = item.actions.find((x) => x.id === args.action);
  if (a === undefined) return notDone(`no action ${args.action} on ${item.code} now`);
  if (a.level !== 'predefined') {
    // E-RUNFIX.W4: a free line's command, after the checks a run makes (the store's sync mark, the folder now, the
    // floor, the sha256 it showed), then the line for the owner's own terminal.
    if (args.choice !== undefined || args.text !== undefined) return notDone('that action takes no answer');
    if (view.live.catchingUp !== null) return notDone(CATCHING_UP);
    const first = await folderNow(parts, view, a.folder);
    if (typeof first === 'string') return notDone(first);
    const level = effectiveLevel(a, first.folders);
    if (level.level !== 'needs-review') return notDone('a free line is always needs-review');
    if (args.hash !== lineHash(a.line, a.folder)) return notDone('the line or folder changed since it was shown: nothing copied, the list shows it as it is now');
    if (parts.copy === undefined) return notDone('the clipboard is not available');
    await parts.copy(`cd ${shQuote(a.folder)} && ${a.line}`);
    return { done: true };
  }
  if (a.kind !== 'answer') return notDone(`no answer action ${args.action} on ${item.code} now`);
  const why = answerWhy(a, args);
  if (why !== null) return notDone(why);
  if (parts.copy === undefined) return notDone('the clipboard is not available');
  const answer = args.choice !== undefined ? args.choice : (args.text as string);
  await parts.copy(answerContent(item.code, a.id, answer));
  return { done: true };
}

/** A press on `action` of `item` (live.act): checked against the store and git now, then run by its level. */
export async function act(parts: ActParts, args: { item: string; action: string; choice?: string | undefined; text?: string | undefined; hash?: string | undefined }): Promise<Change> {
  const view = parts.view();
  const item = liveItem(view.live, args.item);
  if (item === null) return notDone(NOT_LISTED);
  const a = item.actions.find((x) => x.id === args.action);
  if (a === undefined) return notDone(`that action is not on ${item.code} now`);
  const log = (line: string) => parts.log?.(`live ${item.code} ${a.id}: ${line}`);
  if (a.level === 'predefined') {
    log(`predefined ${a.kind}`);
    return predefined(parts, view, item, a, args);
  }
  if (args.choice !== undefined || args.text !== undefined) return notDone('that action takes no answer');
  if (view.live.catchingUp !== null) return notDone(CATCHING_UP);
  const first = await folderNow(parts, view, a.folder);
  if (typeof first === 'string') return notDone(first);
  // The floor again, with git worktree list read now.
  const level = effectiveLevel(a, first.folders);
  if (level.level !== 'needs-review') return notDone('a free line is always needs-review');
  // The sha256 of the line as the window drew it: a line or folder changed since is not run.
  if (args.hash !== lineHash(a.line, a.folder)) return notDone('the line or folder changed since it was shown: nothing ran, the list shows it as it is now');
  if (parts.command === undefined) return notDone('run terminals are not available');
  const main = await parts.main(view);
  if (typeof main !== 'string') return notDone(main.why);
  const project = view.project?.id ?? '';
  log(`running the free line in ${a.folder}: ${a.line}`);
  return parts.command({ project, main, item: runCode(item.code, 41), action: runCode(a.id, 25), kind: 'line', label: a.label, folder: a.folder, line: a.line, limitMin: limitMinutes(a.limit), branch: item.code });
}

/** A press on a link (live.link): the link at `index` on `item`, opened by its kind. */
export async function openLink(parts: Pick<ActParts, 'view' | 'open'>, args: { item: string; index: string }): Promise<Change> {
  const view = parts.view();
  const item = liveItem(view.live, args.item);
  if (item === null) return notDone(NOT_LISTED);
  const l = item.links[Number(args.index)];
  if (l === undefined) return notDone('that item has no such link');
  const { label: _label, ...target } = l;
  return parts.open(target as LiveLinkTarget, view);
}
