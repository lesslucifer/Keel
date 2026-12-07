// The notices pane's pure logic (E-APPBUILD.W5, docs/work/2026-12-06-part-Notices-design.json): the alerts of
// the router's update log and the store's notice items merged newest first, the stable key of each, the read
// marks the window keeps for itself (the router is never told), the page of 20 with Show more, the words of an
// answer's delivery and the time as the card reads it. Pure: a view and a storage in, values out.

import type { LiveAction, LiveRow, Run, View } from '../shared/contract.ts';
import { deliveryText, NOT_SENT_NO_ROUTER, type Delivery } from '../shared/router.ts';
import { NO_ROUTER } from '../shared/live.ts';
import { entriesOf, unitOfSignOff, type ActionEntry } from './acts.ts';
import type { BadgeEntry } from './board.ts';

/** The 20 newest alerts show; Show more adds this many older ones each press. */
export const PAGE_SIZE = 20;

/** The rules table: a line the router raises for you is an alert, never a notice. */
export type NoticeKind = 'Alert' | 'Question';

/** One alert in the right pane: a line of the router's update log, or a store item of type notice (or a row that could not be read). */
export interface NoticeEntry {
  source: 'log' | 'store';
  /** Stable across reads: `log:<run>:<n>` or `store:<code>:<n>`. */
  key: string;
  /** Alert, or Question when it asks. */
  kind: NoticeKind;
  /** The log's run, or null for a store row. */
  run: string | null;
  /** The item's code for a store row; the row's id for one that could not be read; null for a log alert. */
  code: string | null;
  /** The work unit a log alert names, or null. */
  wu: string | null;
  /** The item code an answer is sent for, or null. */
  item: string | null;
  /** The ordering number within its source. */
  n: number;
  /** When it came. */
  at: string;
  headline: string;
  lines: readonly string[];
  /** The item's status, or null for a log alert or a row that could not be read. */
  status: string | null;
  badges: readonly BadgeEntry[];
  waits: boolean;
  /** The label of each link, in the item's order. */
  links: readonly string[];
  /** Each other action as the action path draws it; the answer action is not here. */
  actions: readonly ActionEntry[];
  /** The answer action when it asks, with what it draws. */
  answer: { id: string; prompt: string; choices: readonly string[]; typed: boolean } | null;
  /** Why the row could not be read, or null. */
  problem: string | null;
  /** The owner has not read it: drawn as New. */
  unread: boolean;
}

/** One answer pressed on a card: the action, and the choice or the typed text. */
export interface NoticeAnswer {
  action: string;
  choice?: string;
  text?: string;
}

/** What the read marks need from storage: the window's own localStorage, or a fake in a test. */
export interface MarksStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const READ_PREFIX = 'keel.notices.read';
const EMPTY: ReadonlySet<string> = new Set();

const isAnswer = (a: LiveAction): a is Extract<LiveAction, { kind: 'answer' }> => a.level === 'predefined' && a.kind === 'answer';
const timeValue = (at: string): number => {
  const t = Date.parse(at);
  return Number.isNaN(t) ? 0 : t;
};

/** The stable key of an alert: the log's run and n; the store's code (or its row's id) and n. */
export function keyOf(alert: Pick<NoticeEntry, 'source' | 'run' | 'code' | 'n'>): string {
  return alert.source === 'log' ? `log:${alert.run ?? ''}:${alert.n}` : `store:${alert.code ?? ''}:${alert.n}`;
}

function fromStore(view: View, row: LiveRow, runs: readonly Run[]): NoticeEntry {
  const item = row.item;
  const answerAction = item?.actions.find(isAnswer) ?? null;
  const entry: NoticeEntry = {
    source: 'store',
    key: '',
    kind: answerAction === null ? 'Alert' : 'Question',
    run: null,
    code: item?.code ?? row.id,
    wu: null,
    item: item?.code ?? null,
    n: row.n,
    at: row.at,
    headline: item?.name ?? '',
    lines: item === null ? [] : [...item.description],
    status: item?.status ?? null,
    badges: item === null ? [] : item.badges.map((b) => ({ text: b.text, tone: b.tone })),
    waits: item?.['needs-user'] === true,
    links: item === null ? [] : item.links.map((l) => l.label),
    actions:
      item === null
        ? []
        : entriesOf(row, runs, view.live.catchingUp, 'card', (act) => row.acts.find((seen) => seen.id === act.id)?.unit ?? unitOfSignOff(view, act)).filter(
            (entry) => entry.id !== answerAction?.id,
          ),
    answer: answerAction === null ? null : { id: answerAction.id, prompt: answerAction.prompt, choices: [...answerAction.choices], typed: answerAction.typed },
    problem: row.problem,
    unread: true,
  };
  return { ...entry, key: keyOf(entry) };
}

/**
 * One alert for each line of the update log and for each depth-0 row of the store that is a notice or that could
 * not be read; no epic, work unit or step row. Newest first by time, the larger n first at the same time.
 */
export function alertsOf(view: View, memory: ReadonlySet<string> = EMPTY, runs: readonly Run[] = []): NoticeEntry[] {
  const entries: NoticeEntry[] = view.alerts.map((alert) => {
    const entry: NoticeEntry = {
      source: 'log',
      key: '',
      kind: 'Alert',
      run: view.router.run,
      code: null,
      wu: alert.wu,
      item: null,
      n: alert.n,
      at: alert.at,
      headline: alert.headline,
      lines: [...alert.lines],
      status: null,
      badges: [],
      waits: false,
      links: [],
      actions: [],
      answer: null,
      problem: null,
      unread: true,
    };
    return { ...entry, key: keyOf(entry) };
  });
  for (const row of view.live.rows) {
    if (row.depth !== 0) continue;
    if (row.item !== null && row.item.type !== 'notice') continue;
    entries.push(fromStore(view, row, runs));
  }
  for (const entry of entries) entry.unread = !memory.has(entry.key);
  return entries.sort((a, b) => timeValue(b.at) - timeValue(a.at) || b.n - a.n || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/** The first `shown` alerts, 20 at first and 20 more per Show more. */
export function page<T>(list: readonly T[], shown: number = PAGE_SIZE): readonly T[] {
  return list.slice(0, Math.max(0, shown));
}

/** The marks the window has kept for a project; a storage that is empty, missing or refuses reads them as none. */
export function readMarks(storage: MarksStorage | null | undefined, project: string): ReadonlySet<string> {
  if (storage === null || storage === undefined || project === '') return EMPTY;
  try {
    const raw = storage.getItem(`${READ_PREFIX}.${project}`);
    if (raw === null) return EMPTY;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return EMPTY;
    const marks = parsed.filter((value): value is string => typeof value === 'string');
    return marks.length === 0 ? EMPTY : new Set(marks);
  } catch {
    return EMPTY;
  }
}

/** `key` marked read for `project`, and every mark the window has for it; a storage that refuses the write keeps the mark for this launch. */
export function markRead(storage: MarksStorage | null | undefined, project: string, key: string): ReadonlySet<string> {
  const marks = readMarks(storage, project);
  if (key === '' || project === '' || marks.has(key)) return marks;
  const next = new Set(marks);
  next.add(key);
  if (storage !== null && storage !== undefined && project !== '') {
    try {
      storage.setItem(`${READ_PREFIX}.${project}`, JSON.stringify([...next]));
    } catch {
      // A storage that refuses the write still lets this launch remember the mark.
    }
  }
  return next;
}

/** The window's own localStorage, or null where it cannot be reached. */
export function windowStorage(): MarksStorage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** The words for an answer while no router runs: the shared sentence, with the Projects screen it names replaced. */
export const NOT_SENT_NO_ROUTER_HERE = 'Not sent: the router is not running. Press Start router, then answer again.';

/** An answer's delivery in words: the shared words, and the one sentence the window maps (the Projects screen is gone). */
export function deliveryWords(delivery: Delivery): string {
  const words = deliveryText(delivery, NO_ROUTER);
  return words === NOT_SENT_NO_ROUTER ? NOT_SENT_NO_ROUTER_HERE : words;
}

/** The alert's time as the card reads it: the clock today, the date before it on another day. */
export function timeText(iso: string, now: Date = new Date()): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return iso;
  const time = at.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  if (at.toDateString() === now.toDateString()) return time;
  return `${at.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}, ${time}`;
}
