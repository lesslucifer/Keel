// An item's timeline and its related items, built from rows already read (E-APPHIST.W2). Pure: the store's
// changelog (one JSON object a change: created, restored, removed, or each field it touched as [old, new]), its
// history (notes and alerts), its worker ties, and the record's answers and presses on it, merged in time order -
// ties broken by the store's change number, then the record's. Every value is drawn as text, cut to a cap.

import { TIMELINE_CAP, type RelatedItem, type TimelineEntry } from '../../shared/contract.ts';
import { historyAlert } from '../reader/log.ts';
import { codePoints } from '../text.ts';
import type { AnswerRow, PressRow } from './record.ts';

/** The most code points a value in a line keeps. */
export const VALUE_CAP = 200;
/** The most entries of each kind one timeline reads; past it the timeline says it was cut: the shared contract's cap (History.tsx states the same number). */
export { TIMELINE_CAP };

export interface ChangelogRow {
  seq: number;
  at: string;
  changes: string;
}
export interface HistoryNoteRow {
  seq: number;
  at: string;
  kind: string;
  by: string;
  text: string;
}
export interface WorkerRow {
  worker: string;
  from_seq: number;
  from_at: string;
  to_seq: number | null;
  to_at: string | null;
}

/** `s` cut to `cap` code points, with … when cut. */
export function cut(s: string, cap = VALUE_CAP): string {
  if (codePoints(s) <= cap) return s;
  return `${Array.from(s).slice(0, cap - 1).join('')}…`;
}

/** A value as one line of text: a string as it is, anything else as its JSON; none as none. */
export function valueText(v: unknown): string {
  if (v === null || v === undefined) return 'none';
  if (typeof v === 'string') return cut(v.replace(/\s+/g, ' '));
  return cut(JSON.stringify(v));
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** One changelog row as its timeline entries: came, back, left, and one changed entry with a line per field. */
export function changelogEntries(row: ChangelogRow): Array<Omit<TimelineEntry, 'at'>> {
  let v: unknown;
  try {
    v = JSON.parse(row.changes);
  } catch {
    v = null;
  }
  if (!isObj(v)) return [{ kind: 'changed', by: null, text: 'A change the app cannot read', lines: [] }];
  const out: Array<Omit<TimelineEntry, 'at'>> = [];
  const { created, restored, removed, ...fields } = v;
  if (created !== undefined) {
    const it = Array.isArray(created) && isObj(created[1]) ? created[1] : {};
    const lines = (['type', 'name', 'status'] as const).filter((k) => k in it).map((k) => `${k}: ${valueText(it[k])}`);
    out.push({ kind: 'came', by: null, text: 'Put on Items', lines });
  }
  if (restored !== undefined) out.push({ kind: 'back', by: null, text: 'Put on Items again', lines: [] });
  const keys = Object.keys(fields);
  if (keys.length > 0) {
    out.push({
      kind: 'changed',
      by: null,
      text: `Changed: ${keys.join(', ')}`,
      lines: keys.map((k) => {
        const pair = fields[k];
        return Array.isArray(pair) && pair.length === 2 ? `${k}: ${valueText(pair[0])} → ${valueText(pair[1])}` : `${k}: ${valueText(pair)}`;
      }),
    });
  }
  if (removed !== undefined) out.push({ kind: 'left', by: null, text: 'Taken off Items', lines: [] });
  return out;
}

/** One history row: a note by who wrote it, or an alert with its lines. */
export function noteEntry(row: HistoryNoteRow): Omit<TimelineEntry, 'at'> {
  if (row.kind === 'alert') {
    const a = historyAlert(row.text);
    return a === null ? { kind: 'alert', by: row.by, text: 'An alert the app cannot read', lines: [] } : { kind: 'alert', by: row.by, text: cut(a.headline), lines: a.lines.map((l) => cut(l)) };
  }
  return { kind: 'note', by: row.by, text: cut(row.text, 2000), lines: [] };
}

/** An answer in words: what he chose or typed, and where it went. */
export function answerEntry(a: AnswerRow): Omit<TimelineEntry, 'at'> {
  const what = a.choice !== null ? a.choice : (a.text ?? '');
  const lines: string[] = [];
  if (a.route === 'host') lines.push(a.sent === null ? 'Sent to your router' : `Sent to your router at ${a.sent}`);
  else if (a.route === 'inbox') lines.push(a.refused !== null ? `Written to your router's inbox; not read: ${a.refused}` : a.read !== null ? `Written to your router's inbox; read at ${a.read}` : "Written to your router's inbox");
  else if (a.why !== null) lines.push(`Not sent: ${a.why}`);
  return { kind: 'answer', by: 'you', text: `You answered ${a.action}: ${cut(what)}`, lines };
}

/** How a press ended, in words. */
export function pressEnd(p: PressRow): string {
  switch (p.state) {
    case 'started':
      return 'Started; its end was not recorded';
    case 'refused':
      return `Nothing ran: ${p.why ?? 'refused'}`;
    case 'typed':
      return 'Typed in a terminal for your Return';
    case 'opened':
      return 'A terminal opened';
    case 'done':
      return `Done, exit ${p.exit ?? 0}`;
    case 'failed':
      return `Failed${p.exit === null ? '' : `, exit ${p.exit}`}${p.why === null ? '' : `: ${p.why}`}`;
    case 'stopped':
      return 'Stopped';
    case 'not-started':
      return `It could not start${p.why === null ? '' : `: ${p.why}`}`;
    case 'timed-out':
      return 'Stopped past its time limit';
    case 'lost':
      return 'Lost: the app stopped during it';
  }
}

/** A press in words: what he pressed, how it ended, its line and folder. */
export function pressEntry(p: PressRow): Omit<TimelineEntry, 'at'> {
  const lines = [pressEnd(p)];
  if (p.line !== null) lines.push(cut(p.line, 500));
  if (p.folder !== null) lines.push(`in ${cut(p.folder, 500)}`);
  return { kind: 'press', by: 'you', text: `You pressed ${p.action} (${p.kind})`, lines };
}

/**
 * A sortable time, in whole seconds: the store writes seconds, the record milliseconds, so within one second the
 * order is the tie rule's (the store first), never a fraction only one side has. A time that does not parse sorts
 * first, in source order.
 */
const ms = (at: string): number => {
  const t = Date.parse(at);
  return Number.isFinite(t) ? Math.floor(t / 1000) : 0;
};

/** The timeline, oldest first (by the second; a tie: the store's rows first, by seq, then the record's). */
export function buildTimeline(rows: { changelog: readonly ChangelogRow[]; history: readonly HistoryNoteRow[]; workers: readonly WorkerRow[]; answers: readonly AnswerRow[]; presses: readonly PressRow[] }): TimelineEntry[] {
  // [time, source (0 the store, 1 the record), seq, order inside a row, entry]
  const all: Array<[number, number, number, number, TimelineEntry]> = [];
  for (const r of rows.changelog) changelogEntries(r).forEach((e, i) => all.push([ms(r.at), 0, r.seq, i, { at: r.at, ...e }]));
  for (const r of rows.history) all.push([ms(r.at), 0, r.seq, 10, { at: r.at, ...noteEntry(r) }]);
  for (const w of rows.workers) {
    all.push([ms(w.from_at), 0, w.from_seq, 20, { at: w.from_at, kind: 'worker', by: null, text: `Worker ${w.worker} took it`, lines: [] }]);
    if (w.to_seq !== null && w.to_at !== null) all.push([ms(w.to_at), 0, w.to_seq, 21, { at: w.to_at, kind: 'worker', by: null, text: `Worker ${w.worker} left it`, lines: [] }]);
  }
  for (const a of rows.answers) all.push([ms(a.at), 1, a.seq, 0, { at: a.at, ...answerEntry(a) }]);
  for (const p of rows.presses) all.push([ms(p.at), 1, p.seq, 1, { at: p.at, ...pressEntry(p) }]);
  all.sort((x, y) => x[0] - y[0] || x[1] - y[1] || x[2] - y[2] || x[3] - y[3]);
  return all.map((x) => x[4]);
}

/** A row of the store's items, as related() takes it. */
export interface RelatedRow {
  id: number;
  code: string;
  name: string;
  status: string;
  parent_id: number | null;
  deps: string;
  removed_at: string | null;
}

const listOf = (json: string): unknown[] => {
  try {
    const v = JSON.parse(json) as unknown;
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};

/**
 * The items related to `self`: its parent path (top first, from its path of ids), its children, the codes it
 * depends on (one the store does not hold named as such), and the items whose deps name it. Removed ones too.
 */
export function relatedOf(self: { id: number; code: string; path: string; deps: string }, rows: readonly RelatedRow[]): RelatedItem[] {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const byCode = new Map(rows.map((r) => [r.code, r]));
  const one = (r: RelatedRow, how: RelatedItem['how']): RelatedItem => ({ code: r.code, name: cut(r.name), status: r.status, left: r.removed_at !== null, how });
  const out: RelatedItem[] = [];
  for (const id of listOf(self.path)) {
    const r = typeof id === 'number' ? byId.get(id) : undefined;
    if (r !== undefined) out.push(one(r, 'parent'));
  }
  for (const r of rows) if (r.parent_id === self.id && r.id !== self.id) out.push(one(r, 'child'));
  for (const d of listOf(self.deps)) {
    if (typeof d !== 'string') continue;
    const r = byCode.get(d);
    out.push(r === undefined ? { code: d, name: 'not in the store', status: '', left: false, how: 'depends on' } : one(r, 'depends on'));
  }
  for (const r of rows) if (r.id !== self.id && listOf(r.deps).includes(self.code)) out.push(one(r, 'needed by'));
  return out;
}
