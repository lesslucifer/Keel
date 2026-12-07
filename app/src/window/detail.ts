// The popup's content, computed (E-APPBUILD.W6, docs/work/2026-12-07-board-popup-design.json): one item in the
// owner's order - its identity marks, the actions that run, the steps of those that need input, its links, what it
// is, who works on it - and, from history.item, its timeline and related items, or its gone time. The Board holds
// the inputs (the view, the workers, the runs, the history); this file turns them into what ItemDetail draws.

import type { HistoryItem, LiveAction, LiveItem, LiveRow, LiveTone, Run, View } from '../shared/contract.ts';
import { tiedTo, type WorkerRow } from '../shared/workers.ts';
import { entriesOf, unitOfSignOff, type ActionEntry } from './acts.ts';
import { kindWord, waitsOn, type BadgeEntry } from './board.ts';
import type { Dependency } from './graph.ts';
import { timeText, type NoticeEntry } from './notices.ts';

/** One action that needs more than a press: a message, an answer, a waiver, or a line read first. */
export interface DetailStep {
  /** The router's action, with its line, folder, why and limit when it is a command. */
  act: LiveAction;
  /** The action as the action path draws it: its words, care, run and lock. */
  entry: ActionEntry;
  /** The git unit of a sign-off whose review is not a PASS: its waiver steps' requests name it. */
  unit: string | null;
  /** Why the app's floor raised a command's level, or null. */
  raised: string | null;
}

/** One item as the popup draws it. */
export interface Detail {
  /** The item code; a row that could not be read keeps its row id. */
  id: string;
  /** Epic, Work unit, Step, Alert, Question, or Item for a row that could not be read. */
  kind: string;
  name: string;
  status: string | null;
  badges: BadgeEntry[];
  waits: boolean;
  /** 'Gone at 10:40' when the store no longer holds it and history says it left; else null. */
  gone: string | null;
  description: string[];
  dependsOn: Dependency[];
  /** A part's epic by name; null for a root item. */
  epic: string | null;
  workers: Array<{ name: string; word: string }>;
  /** The label of each link, in the item's order. */
  links: string[];
  /** The actions a press runs, in the router's order (with their run and lock). */
  actions: ActionEntry[];
  /** The actions that need more, in the router's order. */
  steps: DetailStep[];
  /** Why the row could not be read, or why history could not be, or null. */
  problem: string | null;
  /** The live item when the store still holds it; null for a gone or unreadable one. */
  item: LiveItem | null;
  /** The router is catching up: a command's button waits, and the popup says why. */
  catchingUp: boolean;
}

/** One line of an item's history, as the popup draws it. */
export interface HistoryLine {
  /** The time as the popup reads it (the clock today, the date before it on another day). */
  time: string;
  /** Who: router, watchdog, worker:<name>, you; null when the store does not say. */
  who: string | null;
  text: string;
  lines: string[];
}

/** An item's history as the popup draws it: its lines (oldest first), whether the store cut it, and why it could not be read. */
export interface HistoryBody {
  lines: HistoryLine[];
  cut: boolean;
  problem: string | null;
}

const TONES: ReadonlySet<string> = new Set(['neutral', 'info', 'good', 'warn', 'bad']);
const toneOf = (tone: string): LiveTone => (TONES.has(tone) ? (tone as LiveTone) : 'neutral');
const KIND: Readonly<Record<string, string>> = { epic: 'Epic', wu: 'Work unit', step: 'Step', notice: 'Alert' };

/** The popup's kind word for a live item: Alert or Question for a notice, by whether it asks. */
function kindOf(item: LiveItem): string {
  if (item.type !== 'notice') return kindWord(item);
  return item.actions.some((a) => a.level === 'predefined' && a.kind === 'answer') ? 'Question' : 'Alert';
}

/** The row the popup names: the live row whose item carries `id`, else the row whose id is `id` (an unreadable one). */
export function rowOf(view: View, id: string): LiveRow | null {
  return view.live.rows.find((row) => row.item?.code === id) ?? view.live.rows.find((row) => row.id === id) ?? null;
}

/** An item's name by its code, or the code when the store does not hold it. */
function nameOf(view: View, code: string): string {
  const row = view.live.rows.find((r) => r.id === code) ?? null;
  return row?.item === null || row?.item === undefined ? code : row.item.name || row.item.code;
}

/** Whether an action needs a step inside the popup: a message, an answer, a waiver, or a line read first. */
export function needsStep(act: LiveAction, unit: string | null): boolean {
  if (act.level !== 'predefined') return true;
  if (act.kind === 'rule-commit' || act.kind === 'answer') return true;
  return act.kind === 'sign-off' && unit !== null;
}

const EMPTY: Omit<Detail, 'id' | 'kind' | 'name' | 'problem' | 'gone' | 'item'> = {
  status: null,
  badges: [],
  waits: false,
  description: [],
  dependsOn: [],
  epic: null,
  workers: [],
  links: [],
  actions: [],
  steps: [],
  catchingUp: false,
};

/** A detail for an item the store does not hold (or cannot read): its history's facts when found, else its id. */
function absent(id: string, history: HistoryItem | null, problem: string | null): Detail {
  if (history !== null && history.found) {
    const gone = history.left === null ? null : `Gone at ${timeText(history.left)}`;
    return {
      ...EMPTY,
      id,
      kind: KIND[history.type] ?? 'Alert',
      name: history.name === '' ? id : history.name,
      status: history.status === '' ? null : history.status,
      badges: history.badges.map((b) => ({ text: b.text, tone: toneOf(b.tone) })),
      description: [...history.description],
      links: history.links.map((l) => l.label),
      gone,
      problem: problem ?? history.unreadable,
      item: null,
    };
  }
  return { ...EMPTY, id, kind: 'Item', name: id, problem, gone: null, item: null };
}

/**
 * One item in full, from the store or its history: the identity marks, the actions that run and the steps that need
 * input (in the router's order), links, description, dependencies, epic, workers, and a problem when there is one.
 * A row that could not be read is Item with its problem and no action; an item the store no longer holds is Gone at
 * its leave time, with its history's facts. `catchingUp` comes from the view.
 */
export function detailOf(view: View, id: string, workers: readonly WorkerRow[], runs: readonly Run[], history: HistoryItem | null, historyProblem = ''): Detail {
  const row = rowOf(view, id);
  if (row === null) return absent(id, history, historyProblem === '' ? null : historyProblem);
  if (row.item === null) {
    return {
      ...EMPTY,
      id: row.id,
      kind: 'Item',
      name: row.id,
      problem: row.problem,
      gone: null,
      item: null,
    };
  }
  const item = row.item;
  const worktrees = view.git?.worktrees ?? [];
  const unitOf = (act: LiveAction): string | null => row.acts.find((a) => a.id === act.id)?.unit ?? unitOfSignOff(view, act);
  const entries = entriesOf(row, runs, view.live.catchingUp, 'popup', unitOf);
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const actions: ActionEntry[] = [];
  const steps: DetailStep[] = [];
  for (const act of item.actions) {
    const unit = unitOf(act);
    const entry = byId.get(act.id);
    if (entry === undefined) continue;
    if (needsStep(act, unit)) steps.push({ act, entry, unit, raised: row.acts.find((a) => a.id === act.id)?.raised ?? null });
    else actions.push(entry);
  }
  const parent = item.parent === undefined ? null : view.live.rows.find((r) => r.id === item.parent) ?? null;
  return {
    id: item.code,
    kind: kindOf(item),
    name: item.name === '' ? item.code : item.name,
    status: item.status,
    badges: item.badges.map((b) => ({ text: b.text, tone: b.tone })),
    waits: waitsOn(item),
    gone: null,
    description: [...item.description],
    dependsOn: (item.deps ?? []).map((dep) => ({ name: nameOf(view, dep), outside: !view.live.rows.some((r) => r.id === dep) })),
    epic: parent?.item?.name ?? null,
    workers: tiedTo(item, workers, worktrees).map((w) => ({ name: w.name, word: w.word })),
    links: item.links.map((l) => l.label),
    actions,
    steps,
    problem: row.problem,
    item,
    catchingUp: view.live.catchingUp !== null,
  };
}

/** The work unit id a log alert names, as a store code: its dots as dashes, lower case (E-APPLIST.W5 -> e-applist-w5). */
const wuCode = (wu: string): string => wu.toLowerCase().replaceAll('.', '-');

/** The item a press on an alert opens: a store alert its own item; a log alert the work unit it names when the store holds it; null otherwise. */
export function itemOfAlert(view: View, entry: NoticeEntry): string | null {
  if (entry.source === 'store') {
    if (entry.code === null) return null;
    const row = rowOf(view, entry.code);
    return row === null ? null : (row.item?.code ?? row.id);
  }
  if (entry.wu === null) return null;
  const code = wuCode(entry.wu);
  for (const row of view.live.rows) {
    if (row.item === null) continue;
    if (row.item.code === code || row.item.code === entry.wu || row.item.badges.some((b) => b.text.includes(entry.wu as string))) return row.item.code;
  }
  return null;
}

/** An item's timeline as the popup draws it: each line's time, who, text and lines; the store's cut said in words. */
export function historyLines(history: HistoryItem | null): HistoryBody {
  if (history === null) return { lines: [], cut: false, problem: null };
  return {
    lines: history.timeline.map((entry) => ({ time: timeText(entry.at), who: entry.by, text: entry.text, lines: [...entry.lines] })),
    cut: history.cut,
    problem: history.problem,
  };
}

/** What the history fold's title says: how many entries (the timeline's own count) and whether it was cut. */
export function historyCount(history: HistoryItem | null): number {
  return history === null ? 0 : history.timeline.length;
}
