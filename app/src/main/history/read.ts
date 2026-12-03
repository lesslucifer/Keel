// History's reads (E-APPHIST.W2): the list, an item's timeline and related items, and an item's link, from the
// router's store (store.db, read-only, one read transaction: store-read.ts) and the app's record (app.db), two
// connections merged here (the record is never attached to the store's). Nothing here writes the store; the
// record is written only to fill an inbox answer's end once its router's watch took or refused it.

import type { DatabaseSync } from 'node:sqlite';
import { INBOX_GONE_WHY, RELATED_CAP, type HistoryItem, type HistoryList, type HistoryRow, type LiveLinkTarget, type OwnerMessage } from '../../shared/contract.ts';
import { readItem } from '../../shared/live.ts';
import { itemOfRow, type ItemRow } from '../reader/log.ts';
import { inboxMark } from '../router/inbox.ts';
import { answersQuery, itemsQuery, lists, messagesQuery, pressesQuery, runsQuery, type Filter } from './filter.ts';
import { answerOfRow, messageOfRow, pressOfRow, recordAt, recordWhy, type AppRecord } from './record.ts';
import { inStore, storeName } from './store-read.ts';
import { buildTimeline, cut, pressEnd, relatedOf, TIMELINE_CAP, type ChangelogRow, type HistoryNoteRow, type RelatedRow, type WorkerRow } from './timeline.ts';

const str = (v: unknown): v is string => typeof v === 'string';
const ms = (at: string): number => {
  const t = Date.parse(at);
  return Number.isFinite(t) ? t : 0;
};

/** Fill the end of each answer written into an inbox once that router's watch took it, or refused it, or it went unread. */
export function refreshInboxAnswers(record: AppRecord, folder: string): void {
  for (const a of record.inboxAnswersOpen()) {
    if (a.inbox === null) continue;
    const mark = inboxMark(folder, a.inbox);
    if (mark.state === 'read') record.endAnswer(a.seq, { read: mark.at });
    else if (mark.state !== 'waiting') record.endAnswer(a.seq, { refused: mark.why ?? INBOX_GONE_WHY });
  }
}

/** The list: the store's items (removed ones too) and runs, and the record's answers, presses and messages, newest first, at most f.limit. */
export async function historyList(root: string, folder: string, f: Filter, now: Date = new Date()): Promise<HistoryList> {
  const rows: HistoryRow[] = [];
  let more = false;
  const problems: string[] = [];
  if (lists(f.kind, 'items') || lists(f.kind, 'runs')) {
    const r = await inStore(root, (db) => ({
      items: lists(f.kind, 'items') ? (db.prepare(itemsQuery(f, now).sql).all(...itemsQuery(f, now).args) as Array<Record<string, unknown>>) : [],
      runs: lists(f.kind, 'runs') ? (db.prepare(runsQuery(f, now).sql).all(...runsQuery(f, now).args) as Array<Record<string, unknown>>) : [],
    }));
    if (r.kind === 'problem') problems.push(r.why);
    if (r.kind === 'ok') {
      if (r.value.items.length > f.limit || r.value.runs.length > f.limit) more = true;
      for (const i of r.value.items.slice(0, f.limit)) {
        if (!str(i.code) || !str(i.at) || typeof i.id !== 'number') continue;
        const left = str(i.removed);
        rows.push({ key: `item:${i.id}`, kind: 'item', at: i.at, code: i.code, name: str(i.name) ? cut(i.name) : '', status: str(i.status) ? i.status : '', left, text: left ? `Taken off Items at ${String(i.removed)}` : `On Items since ${str(i.created) ? i.created : '?'}` });
      }
      for (const run of r.value.runs.slice(0, f.limit)) {
        if (!str(run.run) || !str(run.at)) continue;
        rows.push({ key: `run:${run.run}`, kind: 'run', at: run.at, code: null, name: null, status: null, left: false, text: `The router ${str(run.router) ? run.router : ''} started (run ${run.run})` });
      }
    }
  }
  if (lists(f.kind, 'answers') || lists(f.kind, 'presses') || lists(f.kind, 'messages')) {
    try {
      const record = recordAt(folder);
      refreshInboxAnswers(record, folder);
      if (lists(f.kind, 'answers')) {
        const q = answersQuery(f, now);
        const got = record.rows(q.sql, q.args, answerOfRow);
        if (got.length > f.limit) more = true;
        for (const a of got.slice(0, f.limit)) {
          const state = a.route === null ? (a.why === null ? 'not sent' : `not sent: ${a.why}`) : a.route === 'host' ? 'sent' : a.refused !== null ? `not read: ${a.refused}` : a.read !== null ? 'read from the inbox' : 'written to the inbox';
          rows.push({ key: `answer:${a.seq}`, kind: 'answer', at: a.at, code: a.item, name: null, status: null, left: false, text: `You answered ${a.item} ${a.action}: ${cut(a.choice ?? a.text ?? '')} (${state})` });
        }
      }
      if (lists(f.kind, 'presses')) {
        const q = pressesQuery(f, now);
        const got = record.rows(q.sql, q.args, pressOfRow);
        if (got.length > f.limit) more = true;
        for (const p of got.slice(0, f.limit)) {
          rows.push({ key: `press:${p.seq}`, kind: 'press', at: p.at, code: p.source === 'item' ? p.item : null, name: null, status: null, left: false, text: `You pressed ${p.action} on ${p.item}: ${pressEnd(p)}` });
        }
      }
      if (lists(f.kind, 'messages')) {
        const q = messagesQuery(f, now);
        const got = record.rows(q.sql, q.args, messageOfRow);
        if (got.length > f.limit) more = true;
        for (const m of got.slice(0, f.limit)) {
          const state = m.answered !== null ? 'answered' : m.sent !== null ? 'sent' : m.why === null ? 'not sent' : `not sent: ${m.why}`;
          rows.push({ key: `message:${m.id}`, kind: 'message', at: m.at, code: null, name: null, status: null, left: false, text: `You wrote to the router (${m.id}): ${cut(m.text)} (${state})` });
        }
      }
    } catch (e) {
      problems.push(recordWhy(e));
    }
  }
  rows.sort((a, b) => ms(b.at) - ms(a.at));
  if (rows.length > f.limit) more = true;
  return { rows: rows.slice(0, f.limit), more, problem: problems.length === 0 ? null : problems.join('; ') };
}

/** The store's columns History reads of an item, its parent as its code. */
const ITEM_SQL = `SELECT i.id AS id, i.code AS code, i.type AS type, p.code AS parent, i.path AS path, i.name AS name, i.description AS description, i.status AS status,
  i.needs_user AS needs_user, i.links AS links, i.actions AS actions, i.deps AS deps, i.parent_id AS parent_id, i.created_at AS created_at, i.updated_at AS updated_at, i.updated_seq AS updated_seq, i.removed_at AS removed_at
  FROM items i LEFT JOIN items p ON p.id = i.parent_id WHERE i.code = ?`;

type FullRow = ItemRow & { id: number; parent_id: unknown; path: string; created_at: unknown; removed_at: unknown };

/** How many related items of a kind (parents, children, dependencies, dependents) an item's page shows; past it, the page says it is cut: the shared contract's cap (History.tsx states the same number). */
export { RELATED_CAP };
const RELATED_COLS = 'id, code, name, status, parent_id, deps, removed_at';
/** A related kind's query: its rows in id order, one past the cap asked. */
export const relatedSql = (where: string): string => `SELECT ${RELATED_COLS} FROM items WHERE ${where} ORDER BY id LIMIT ?`;
/** Who needs an item (its parent, its id, its code): its siblings whose deps name it, a deps that is not JSON read as '[]'. */
export const NEEDED_BY = "parent_id = ? AND id != ? AND EXISTS (SELECT 1 FROM json_each(CASE WHEN json_valid(items.deps) THEN items.deps ELSE '[]' END) WHERE value = ?)";

/** The item `code` read from the store: its row and badges, as the live check takes them. */
function itemAndBadges(db: DatabaseSync, code: string): { row: FullRow; badges: Array<{ text: string; tone: string }> } | null {
  const row = db.prepare(ITEM_SQL).get(code) as FullRow | undefined;
  if (row === undefined) return null;
  const badges = db.prepare('SELECT text, tone FROM item_badges WHERE item_id = ? ORDER BY pos LIMIT 64').all(row.id) as Array<{ text: string; tone: string }>;
  return { row, badges };
}

const listOf = (json: unknown): unknown[] => {
  if (!str(json)) return [];
  try {
    const v = JSON.parse(json) as unknown;
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};

/** An item's page on History: the item as it stands, its timeline (oldest first) and related items; found false with why. */
export async function historyItem(root: string, folder: string, code: string): Promise<HistoryItem> {
  const none = (why: string): HistoryItem => ({ found: false, why, code, type: '', name: '', status: '', description: [], badges: [], links: [], actions: [], unreadable: null, created: null, left: null, timeline: [], related: [], message: null, cut: false, relatedCut: false, problem: null });
  const r = await inStore(root, (db) => {
    const got = itemAndBadges(db, code);
    if (got === null) return null;
    const { row } = got;
    const changelog = db.prepare('SELECT seq, at, changes FROM item_changelog WHERE item_id = ? ORDER BY seq LIMIT ?').all(row.id, TIMELINE_CAP + 1) as unknown as ChangelogRow[];
    const history = db.prepare('SELECT seq, at, kind, by, text FROM item_history WHERE item_id = ? ORDER BY seq LIMIT ?').all(row.id, TIMELINE_CAP + 1) as unknown as HistoryNoteRow[];
    const workers = db
      .prepare('SELECT w.worker AS worker, w.from_seq AS from_seq, f.at AS from_at, w.to_seq AS to_seq, t.at AS to_at FROM item_workers w JOIN changes f ON f.seq = w.from_seq LEFT JOIN changes t ON t.seq = w.to_seq WHERE w.item_id = ? ORDER BY w.from_seq LIMIT ?')
      .all(row.id, TIMELINE_CAP + 1) as unknown as WorkerRow[];
    // Review round 1, B2, I2, I3: each kind of related item by its own indexed query, in id order, cut at RELATED_CAP
    // with the cut said; a row whose deps is not JSON is passed over, never failing the page.
    const ids = listOf(row.path).filter((x): x is number => typeof x === 'number');
    const deps = listOf(row.deps).filter(str);
    const each = (where: string, ...args: Array<string | number>) => db.prepare(relatedSql(where)).all(...args, RELATED_CAP + 1) as unknown as RelatedRow[];
    const kinds = [
      each('id IN (SELECT value FROM json_each(?))', JSON.stringify(ids)),
      each('parent_id = ?', row.id),
      each('code IN (SELECT value FROM json_each(?))', JSON.stringify(deps)),
      // Who needs it: the writer takes a dep only as a wu under the same epic (router-app.sh), so only its siblings
      // can name it, found through items_parent; an item with no parent is needed by none.
      typeof row.parent_id === 'number' ? each(NEEDED_BY, row.parent_id, row.id, code) : [],
    ];
    const relatedCut = kinds.some((k) => k.length > RELATED_CAP);
    const seen = new Set<number>();
    const related = kinds.flatMap((k) => k.slice(0, RELATED_CAP)).filter((x) => !seen.has(x.id) && (seen.add(x.id), true));
    return { ...got, changelog, history, workers, related, relatedCut, store: storeName(db) };
  });
  if (r.kind === 'missing') return none('the router has kept no store yet');
  if (r.kind === 'problem') return none(r.why);
  if (r.value === null) return none(`the store holds no item ${code}`);
  const v = r.value;
  const row = v.row;
  let answers: ReturnType<typeof answerOfRow>[] = [];
  let presses: ReturnType<typeof pressOfRow>[] = [];
  let message: OwnerMessage | null = null;
  let problem: string | null = null;
  try {
    const record = recordAt(folder);
    refreshInboxAnswers(record, folder);
    answers = record.rows("SELECT * FROM answers WHERE item = ? AND store IN (?, '') ORDER BY seq LIMIT ?", [code, v.store, TIMELINE_CAP + 1], answerOfRow);
    presses = record.rows("SELECT * FROM presses WHERE source = 'item' AND item = ? AND store IN (?, '') ORDER BY seq LIMIT ?", [code, v.store, TIMELINE_CAP + 1], pressOfRow);
    const reply = /^reply-(m[0-9]{1,9})$/.exec(code);
    if (reply !== null) message = record.message(reply[1] as string);
  } catch (e) {
    // The record does not open: the store's side is still shown, and why the owner's side is not (review round 1, I5).
    problem = recordWhy(e);
  }
  const cutAt = (xs: readonly unknown[]) => xs.length > TIMELINE_CAP;
  const wasCut = [v.changelog, v.history, v.workers, answers, presses].some(cutAt);
  const timeline = buildTimeline({
    changelog: v.changelog.slice(0, TIMELINE_CAP),
    history: v.history.slice(0, TIMELINE_CAP),
    workers: v.workers.slice(0, TIMELINE_CAP),
    answers: answers.slice(0, TIMELINE_CAP).filter((a) => a !== null),
    presses: presses.slice(0, TIMELINE_CAP).filter((p) => p !== null),
  });
  const related = relatedOf({ id: row.id, code, path: str(row.path) ? row.path : '[]', deps: str(row.deps) ? row.deps : '[]' }, v.related.filter((x) => typeof x.id === 'number' && str(x.code)).map((x) => ({ ...x, name: str(x.name) ? x.name : '', status: str(x.status) ? x.status : '' })));
  const checked = readItem(itemOfRow(row, v.badges), code);
  const base = { found: true, why: null, code, created: str(row.created_at) ? row.created_at : null, left: str(row.removed_at) ? row.removed_at : null, timeline, related, message, cut: wasCut, relatedCut: v.relatedCut, problem };
  if (checked.ok) {
    const it = checked.item;
    return { ...base, type: it.type, name: it.name, status: it.status, description: it.description, badges: it.badges, links: it.links, actions: it.actions.map((a) => a.label), unreadable: null };
  }
  // History never hides an old item the check no longer reads (the plan's open point 4): its fields as plain text, no link.
  return {
    ...base,
    type: str(row.type) ? cut(row.type, 40) : '',
    name: str(row.name) ? cut(row.name) : '',
    status: str(row.status) ? cut(row.status, 40) : '',
    description: str(row.description) ? row.description.split('\n').slice(0, 20).map((l) => cut(l, 500)) : [],
    badges: v.badges.filter((b) => str(b.text) && str(b.tone)).map((b) => ({ text: cut(b.text, 40), tone: cut(b.tone, 20) })),
    links: [],
    actions: [],
    unreadable: checked.why,
  };
}

/** The open-only link at `index` on the item `code`, as the store holds it now and the live check reads it; or why none. */
export async function historyLink(root: string, code: string, index: number): Promise<LiveLinkTarget | { why: string }> {
  const r = await inStore(root, (db) => itemAndBadges(db, code));
  if (r.kind === 'missing') return { why: 'the router has kept no store yet' };
  if (r.kind === 'problem') return { why: r.why };
  if (r.value === null) return { why: `the store holds no item ${code}` };
  const checked = readItem(itemOfRow(r.value.row, r.value.badges), code);
  if (!checked.ok) return { why: `the item does not read: ${checked.why}` };
  const l = checked.item.links[index];
  if (l === undefined) return { why: 'that item has no such link' };
  const { label: _label, ...target } = l;
  return target as LiveLinkTarget;
}
