// The window's one action path (E-APPBUILD.W6, docs/work/2026-12-07-board-popup-design.json): an item's actions as
// three holders draw them - a tile, an alert card, the popup - and the request a press sends. The words, the care
// after the app's floor, whether a press opens the popup at a step, and the run in its button are decided once here;
// the parts only draw and report. A press names an item, an action and what the owner typed; never a line, a folder
// or a branch (the main part reads those again at the press). Pure except the line's sha256, which WebCrypto gives.

import type { LiveAction, LiveLevel, LiveRow, Run, View } from '../shared/contract.ts';
import { resultItemId } from '../shared/items.ts';
import { epicOfBranch, wuOfBranch } from '../shared/names.ts';
import { actionRunCode, itemRunCode, runCode } from '../shared/run.ts';
import type { Request } from './bridge.ts';
import { elapsedText, runStateText } from './hooks.ts';

/** How careful an action is, after the app's floor: a predefined action runs, a normal one is typed, a needs-review one asks. */
export type Care = 'none' | 'types the line' | 'asks first';

export const CARE: Readonly<Record<LiveLevel, Care>> = Object.freeze({ predefined: 'none', normal: 'types the line', 'needs-review': 'asks first' });

/** Where an action is drawn: on a tile, on an alert card, or in the popup. */
export type ActWhere = 'tile' | 'card' | 'popup';

/** One action as its holder draws it. */
export interface ActionEntry {
  /** The router action's id; a press names it and the item. */
  id: string;
  /** The action's label, with … when something comes before its run. */
  words: string;
  care: Care;
  /** A press on a tile or a card opens the popup at this action's step instead of running it. Never in the popup. */
  opens: boolean;
  /** This action's newest run, while it runs or after it ended; null when none, or when another action of the item now runs. */
  run: Run | null;
  /** This action's run runs now. */
  running: boolean;
  /** Another action of the item runs, or the router catches up and this is a command: the button is off. */
  off: boolean;
}

/** The git unit whose waiver steps a sign-off needs (its review is not a PASS), or null: the row's own `unit`, else derived from the review note at the tip. */
export type UnitOf = (act: LiveAction) => string | null;

/** The action codes a sign-off, a merge, a rule commit, a push or a needs-review line sends Keel's confirm for: its words end in …. */
const CONFIRMS: ReadonlySet<string> = new Set(['sign-off', 'merge', 'rule-commit', 'push']);

const levelOf = (row: LiveRow, act: LiveAction): LiveLevel => row.acts.find((a) => a.id === act.id)?.level ?? act.level;

/** The words of an action's button: its label, and … when a confirm or the popup comes before its run. */
export function wordsOf(act: LiveAction, level: LiveLevel, opens: boolean): string {
  const confirms = act.level === 'predefined' ? CONFIRMS.has(act.kind) : level === 'needs-review';
  const ellipsis = confirms || opens;
  return ellipsis && !act.label.endsWith('…') ? `${act.label}…` : act.label;
}

/** The git unit a sign-off needs the waiver steps for: the row's unit when the store carries it, else, when the review at its tip is not a PASS, the list item `result/<wu>@<tip>` (or `epic-result` for an epic branch); null for any other action or a passed review. */
export function unitOfSignOff(view: View, act: LiveAction): string | null {
  if (act.level !== 'predefined' || act.kind !== 'sign-off') return null;
  if ((view.git?.reviews?.[act.tip]?.verdict ?? null) === 'PASS') return null;
  const unit = wuOfBranch(act.branch);
  if (unit === null && epicOfBranch(act.branch) === null) return null;
  return resultItemId(act.branch, act.tip, unit === null);
}

const unitIn = (row: LiveRow, act: LiveAction): string | null => row.acts.find((a) => a.id === act.id)?.unit ?? null;

/** Whether a press on a tile or a card opens the popup at this action's step: it needs a message, an answer, a waiver, or a line read first; in the popup nothing opens. */
export function opensOf(row: LiveRow, act: LiveAction, where: ActWhere, unitOf: UnitOf): boolean {
  if (where === 'popup') return false;
  if (act.level !== 'predefined') return true;
  if (act.kind === 'rule-commit' || act.kind === 'answer') return true;
  return act.kind === 'sign-off' && unitOf(act) !== null;
}

/** Whether `run` was started on the item `item` (a run code): its own item, or the router item it was pressed on (E-APPBUILD.W9). */
const onItem = (run: Run, item: string): boolean => run.item === item || run.from?.item === item;

/** The run kinds of a sign-off and its waiver steps: the only runs on its git unit that are the sign-off's own. */
const SIGN_KINDS: ReadonlySet<Run['kind']> = new Set(['sign', 'waive', 'waive-confirm', 'accept']);

/**
 * The newest run of an action: its own (item and action), one pressed on it (a git item's run, E-APPBUILD.W9), or a
 * sign-off or waiver-step run on its git unit (the waiver steps run there from the popup, naming the unit). A merge
 * on the same result is never the sign-off's.
 */
function runOf(runs: readonly Run[], code: string, id: string, unit: string | null = null): Run | null {
  const item = itemRunCode(code);
  const action = actionRunCode(id);
  const onUnit = unit === null ? null : itemRunCode(unit);
  let newest: Run | null = null;
  for (const run of runs) {
    const own = run.item === item && run.action === action;
    const pressed = run.from?.item === item && run.from.action === action;
    const onItsUnit = run.item === onUnit && SIGN_KINDS.has(run.kind);
    if (!own && !pressed && !onItsUnit) continue;
    if (newest === null || Date.parse(run.startedAt) >= Date.parse(newest.startedAt)) newest = run;
  }
  return newest;
}

/**
 * An item's actions as one holder draws them, in the router's order, with their care after the floor, whether a
 * press opens the popup, the per-item run lock and the run of each action (E-RUNFIX.W5: one run per item at a time;
 * the running action's own button shows it, the others are off). A command waits while the router catches up.
 */
export function entriesOf(row: LiveRow, runs: readonly Run[], catchingUp: string | null, where: ActWhere, unitOf: UnitOf = (act) => unitIn(row, act)): ActionEntry[] {
  if (row.item === null) return [];
  const code = row.item.code;
  const locked = runs.find((run) => onItem(run, itemRunCode(code)) && run.state === 'running') ?? null;
  return row.item.actions.map((act): ActionEntry => {
    const level = levelOf(row, act);
    const mine = runOf(runs, code, act.id, unitOf(act));
    const running = mine !== null && mine.state === 'running';
    const opens = opensOf(row, act, where, unitOf);
    const waiting = level !== 'predefined' && catchingUp !== null;
    const other = locked !== null && !running;
    return {
      id: act.id,
      words: wordsOf(act, level, opens),
      care: CARE[level],
      opens,
      run: other ? null : mine,
      running,
      off: other || waiting,
    };
  });
}

/** What a step sends: the action's run (a press, a choice or a text), or a waiver step's request. */
export type ActStep =
  | { kind: 'run' }
  | { kind: 'choice'; choice: string }
  | { kind: 'text'; text: string }
  | { kind: 'waive'; reason: string }
  | { kind: 'waive-confirm'; reason: string; code: string }
  | { kind: 'accept'; code: string }
  | { kind: 'sign' }
  | { kind: 'changes' }
  | { kind: 'copy'; choice?: string; text?: string };

/** The sha256 of a free line as the window drew it: its line and folder, a NUL between (main/live/act.ts lineHash). */
export async function lineHash(line: string, folder: string): Promise<string> {
  const bytes = new TextEncoder().encode(`${line}\u0000${folder}`);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * The request a press sends: `live.act` for the action (with the choice, the text, or a command's line hash);
 * a waiver step to `run.waive`, `run.waive-confirm`, `run.accept` or `run.sign`, Code changes to `unit.changes`,
 * Copy to `live.copy` - each naming the item and the action, or the git unit, and nothing else.
 */
export async function requestOf(itemCode: string, act: LiveAction, step: ActStep = { kind: 'run' }, unit: string | null = null): Promise<Request> {
  const waiver = (name: string, args: Record<string, string>): Request => {
    if (unit === null) throw new Error(`${name} needs a git unit: ${itemCode} ${act.id} has none`);
    return { name, args: { item: unit, ...args } } as Request;
  };
  switch (step.kind) {
    case 'changes':
      return waiver('unit.changes', {});
    case 'sign':
      return waiver('run.sign', {});
    case 'waive':
      return waiver('run.waive', { reason: step.reason });
    case 'waive-confirm':
      return waiver('run.waive-confirm', { reason: step.reason, code: step.code });
    case 'accept':
      return waiver('run.accept', { code: step.code });
    case 'copy': {
      const args: Record<string, string> = { item: itemCode, action: act.id };
      if (step.choice !== undefined) args.choice = step.choice;
      else if (step.text !== undefined) args.text = step.text;
      return { name: 'live.copy', args } as Request;
    }
    case 'choice':
      return { name: 'live.act', args: { item: itemCode, action: act.id, choice: step.choice } };
    case 'text':
      return { name: 'live.act', args: { item: itemCode, action: act.id, text: step.text } };
    case 'run': {
      if (act.level !== 'predefined') return { name: 'live.act', args: { item: itemCode, action: act.id, hash: await lineHash(act.line, act.folder) } };
      return { name: 'live.act', args: { item: itemCode, action: act.id } };
    }
  }
}

const clockOf = (iso: string): string => {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return iso;
  return at.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
};

/** The words a run shows beside its button: running since the time, else its end (or the run's own note when it left one). */
export function runLine(run: Run, now: Date = new Date()): string {
  if (run.state === 'running') return `Running since ${clockOf(run.startedAt)}.`;
  if (run.note !== '') return run.note;
  return runStateText(run, now);
}

/** A run that failed or was lost: its words are a ProblemLine. */
export const failedRun = (run: Run): boolean => run.state === 'failed' || run.state === 'lost';

/** A running button's words: its label, then the time it has run ('Sign off… - 30 s'). */
export function runningWords(label: string, run: Run, now: Date = new Date()): string {
  return `${label} - ${elapsedText(run.startedAt, null, now)}`;
}
