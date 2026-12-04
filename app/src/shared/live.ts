// The router's items (E-APPLIVE.W3, E-APPHIST.W1; docs/app-contract.html, item/v2): what the app takes from the
// store router-app.sh keeps in store.db (the items on Items, each as {n, at, item}, and the sync mark's since),
// checked again here before anything draws it. readItem is item/v2 as router-app.sh's item_check has it - the same
// keys, caps, types, statuses, kinds, tones and character rules, the same words for a refusal - so what put took,
// it takes, and anything else (a hand-broken row) is one problem line, never a half-drawn item. buildLive places
// the items by their parent, needs-user first. answerWhy checks an answer against the listed action;
// alertKey names an alert from an item's history once; linkTarget says where a link opens. Pure: no import but the
// contract's types, the app's names and items.ts's short hash, so the main part and the window share it.

import { MESSAGE_SLOT_SOURCE, type LiveAct, type LiveAction, type LiveAlert, type LiveItem, type LiveLevel, type LiveLink, type LiveLinkTarget, type LiveRow, type LiveStatus, type LiveTone, type LiveType, type LiveView } from './contract.ts';
import { ACTION_ID_SOURCE, epicOfUnit, LIVE_EPIC_SOURCE, LIVE_ID_SOURCE, LIVE_TASK_SUFFIX, LIVE_UNIT_SOURCE, unitOfTask } from './names.ts';

/** item/v2's top-level keys (router-app.sh's def fields), in its order. */
export const LIVE_FIELDS = Object.freeze(['schema', 'code', 'type', 'parent', 'name', 'description', 'status', 'badges', 'links', 'actions', 'needs-user', 'deps', 'alert'] as const);
/** The types (def types). */
export const LIVE_TYPES = Object.freeze(['epic', 'wu', 'step', 'notice'] as const);
/** The fixed status list of item/v2, each with its colour (details.item_v2.statuses): the app draws the pill in it; a new status is a contract change. */
export const LIVE_STATUS_TONES: Readonly<Record<LiveStatus, LiveTone>> = Object.freeze({
  planning: 'neutral',
  'to-read': 'info',
  approved: 'good',
  building: 'info',
  'in-review': 'info',
  'to-sign': 'warn',
  merged: 'good',
  waiting: 'warn',
  blocked: 'warn',
  failed: 'bad',
  done: 'good',
  closed: 'neutral',
});
/** The statuses, in the list's order. */
export const LIVE_STATUSES = Object.freeze(Object.keys(LIVE_STATUS_TONES) as LiveStatus[]);
/** The predefined kinds (def kinds; E-APPRUN.W2 adds keel and run). */
export const LIVE_KINDS = Object.freeze(['sign-off', 'merge', 'rule-commit', 'push', 'open', 'answer', 'terminal', 'attach', 'keel', 'run'] as const);
/** The tones (def tone), and the order the screen sorts by: bad first. */
export const LIVE_TONES = Object.freeze(['neutral', 'info', 'good', 'warn', 'bad'] as const);
export const TONE_ORDER: readonly LiveTone[] = Object.freeze(['bad', 'warn', 'info', 'good', 'neutral']);
/** The levels. */
export const LIVE_LEVELS = Object.freeze(['predefined', 'normal', 'needs-review'] as const);

/** The caps, as router-app.sh's item_check has them (the drift test reads both). */
export const LIVE_CAPS = Object.freeze({
  draft: 8192,
  items: 100,
  depth: 3,
  name: 120,
  badges: 8,
  badge: 24,
  deps: 8,
  descLines: 20,
  descLine: 400,
  links: 8,
  label: 40,
  docPath: 200,
  url: 400,
  actions: 6,
  line: 1000,
  why: 400,
  prompt: 200,
  choices: 4,
  choice: 24,
  headline: 80,
  alertLines: 2,
  alertLine: 200,
});

export { ACTION_ID_SOURCE, LIVE_ID_SOURCE };
const ITEM_ID = new RegExp(LIVE_ID_SOURCE);
const ACTION_ID = new RegExp(ACTION_ID_SOURCE);
const TIP = /^[0-9a-f]{40}$/;
const SIGN_BRANCH = new RegExp(`^(?:${LIVE_EPIC_SOURCE}|${LIVE_UNIT_SOURCE})$`);
const BRANCH = new RegExp(`^(?:${LIVE_EPIC_SOURCE}|${LIVE_UNIT_SOURCE}(?:${LIVE_TASK_SUFFIX})?)$`);
/** A keel or run action's branch (E-APPRUN.W2, def keel_branch): main, an epic or a work unit; whether git lists it is checked at the press. */
const KEEL_BRANCH = new RegExp(`^(?:main|${LIVE_EPIC_SOURCE}|${LIVE_UNIT_SOURCE}(?:${LIVE_TASK_SUFFIX})?)$`);
/** A run action's id (E-APPRUN.W2, def run_entry's id): an entry of main's committed .keel/runs.json. */
const RUN_ID = /^[a-z0-9][a-z0-9-]{0,31}$/;
/** A keel action's verb (E-APPRUN.W2, def predefined's keel). */
const KEEL_VERB = /^(?:check|preflight|verify-dod)$/;
/** A time limit in whole minutes (E-APPRUN.W2, def limit_ok): 1-240. */
const limit = (v: unknown): boolean => typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 240;
/** A line that runs a script instead of one command (E-APPRUN.W2, def runs_script): its first word of each ; & | newline part is sh, bash or source, or a file under .router/. */
const runsScript = (line: string): boolean =>
  line.split(/[;&|\n]/).some((part) => {
    const word = /^\s*(\S+)/.exec(part)?.[1] ?? '';
    return /^(?:sh|bash|source)$/.test(word) || /(?:^|\/)\.router\//.test(word);
  });
const DOC_PATH = /^docs\/[A-Za-z0-9._/-]+$/;
const WEB = /^https?:\/\/[A-Za-z0-9][A-Za-z0-9.-]*(?::[0-9]{1,5})?(?:[/?#][A-Za-z0-9._~:/?#@!$&'()*+,;=%-]*)?$/;
const WORKER = ITEM_ID;

const CF = /\p{Cf}/u;

/** W1's character rule (def clean): no format character, no control, none of the blank fillers and selectors that draw as nothing. */
export function clean(v: unknown): v is string {
  if (typeof v !== 'string' || CF.test(v)) return false;
  for (const ch of v) {
    const c = ch.codePointAt(0) as number;
    if (c < 32 || (c >= 127 && c <= 159)) return false;
    if ((c >= 8203 && c <= 8207) || (c >= 8232 && c <= 8238) || (c >= 8288 && c <= 8303)) return false;
    if (c === 65279 || c === 65533 || c === 847 || c === 4447 || c === 4448 || c === 12644 || c === 65440) return false;
    if ((c >= 65024 && c <= 65039) || (c >= 917760 && c <= 917999)) return false;
    // A lone surrogate is no character at all (jq would never have one).
    if (c >= 0xd800 && c <= 0xdfff) return false;
  }
  return true;
}

/** Code points, as jq's length counts them. */
function points(s: string): number {
  let n = 0;
  for (const _ of s) n++;
  return n;
}

const str = (v: unknown, lo: number, hi: number): v is string => clean(v) && points(v) >= lo && points(v) <= hi;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const only = (v: unknown, ks: readonly string[]): v is Record<string, unknown> => isObject(v) && Object.keys(v).every((k) => ks.includes(k));
const needs = (v: Record<string, unknown>, ks: readonly string[]) => ks.every((k) => Object.hasOwn(v, k));
const list = (v: unknown, hi: number, f: (x: unknown) => boolean): v is unknown[] => Array.isArray(v) && v.length <= hi && v.every((x) => f(x));
/** jq's unique compares values; every list it judges here holds strings. */
const distinct = (v: unknown[]): boolean => new Set(v.map((x) => JSON.stringify(x))).size === v.length;
const tone = (v: unknown): v is LiveTone => typeof v === 'string' && (LIVE_TONES as readonly string[]).includes(v);
const whole = (v: unknown, re: RegExp): v is string => typeof v === 'string' && re.test(v);
/** jq's keys are sorted by code point. */
const keysOf = (v: Record<string, unknown>) => Object.keys(v).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

function docPath(v: unknown): boolean {
  return whole(v, DOC_PATH) && v.length <= LIVE_CAPS.docPath && v.endsWith('.html') && v.split('/').every((p) => p !== '' && p !== '.' && p !== '..');
}

function target(v: Record<string, unknown>): boolean {
  if (v.kind === 'doc') return only(v, ['kind', 'path', 'tip']) && needs(v, ['path', 'tip']) && docPath(v.path) && whole(v.tip, TIP);
  if (v.kind === 'diff') return only(v, ['kind', 'branch']) && needs(v, ['branch']) && whole(v.branch, BRANCH);
  if (v.kind === 'web') return only(v, ['kind', 'url']) && needs(v, ['url']) && whole(v.url, WEB) && v.url.length <= LIVE_CAPS.url;
  return false;
}

function link(v: unknown): boolean {
  if (!isObject(v) || !str(v.label, 1, LIVE_CAPS.label)) return false;
  const { label: _label, ...rest } = v;
  return target(rest);
}

const TAKES: Record<string, string> = {
  'sign-off': 'branch (wu/E-<CODE>/<slug> or epic/E-<CODE>) and tip (40 hex)',
  merge: 'branch (a work unit, task or epic) and tip (40 hex)',
  'rule-commit': 'branch (a work unit, task or epic)',
  push: 'nothing',
  open: 'link (a doc, diff or web link without label)',
  answer: 'prompt (1-200), choices (0-4 distinct of 1-24) and typed (true|false), with a choice or typed true',
  terminal: 'folder (the main checkout or one of its worktrees)',
  attach: `worker (${LIVE_ID_SOURCE.slice(1, -1)})`,
  keel: 'verb (check|preflight|verify-dod), branch (main, an epic or a work unit branch git lists), tip (40 hex) and an optional limit (1-240 minutes)',
  run: 'run (an id in the .keel/runs.json committed on main), branch (main, an epic or a work unit branch git lists) and tip (40 hex)',
};

/** A folder as the reader can judge it without git: an absolute path, clean. Whether git worktree list names it is checked at the press. */
const folder = (v: unknown): v is string => clean(v) && v.startsWith('/') && v.length <= 4096;

function predefined(v: Record<string, unknown>): boolean {
  switch (v.kind) {
    case 'sign-off':
      return only(v, ['kind', 'branch', 'tip']) && needs(v, ['branch', 'tip']) && whole(v.branch, SIGN_BRANCH) && whole(v.tip, TIP);
    case 'merge':
      return only(v, ['kind', 'branch', 'tip']) && needs(v, ['branch', 'tip']) && whole(v.branch, BRANCH) && whole(v.tip, TIP);
    case 'rule-commit':
      return only(v, ['kind', 'branch']) && needs(v, ['branch']) && whole(v.branch, BRANCH);
    case 'push':
      return only(v, ['kind']);
    case 'open':
      return only(v, ['kind', 'link']) && needs(v, ['link']) && isObject(v.link) && target(v.link);
    case 'answer':
      return (
        only(v, ['kind', 'prompt', 'choices', 'typed']) &&
        needs(v, ['prompt', 'choices', 'typed']) &&
        str(v.prompt, 1, LIVE_CAPS.prompt) &&
        list(v.choices, LIVE_CAPS.choices, (c) => str(c, 1, LIVE_CAPS.choice)) &&
        distinct(v.choices) &&
        typeof v.typed === 'boolean' &&
        (v.choices.length > 0 || v.typed)
      );
    case 'terminal':
      return only(v, ['kind', 'folder']) && needs(v, ['folder']) && folder(v.folder);
    case 'attach':
      return only(v, ['kind', 'worker']) && needs(v, ['worker']) && whole(v.worker, WORKER);
    case 'keel':
      return (
        only(v, ['kind', 'verb', 'branch', 'tip', 'limit']) &&
        needs(v, ['verb', 'branch', 'tip']) &&
        whole(v.verb, KEEL_VERB) &&
        whole(v.branch, KEEL_BRANCH) &&
        whole(v.tip, TIP) &&
        (!Object.hasOwn(v, 'limit') || limit(v.limit))
      );
    case 'run':
      return only(v, ['kind', 'run', 'branch', 'tip']) && needs(v, ['run', 'branch', 'tip']) && whole(v.run, RUN_ID) && whole(v.branch, KEEL_BRANCH) && whole(v.tip, TIP);
    default:
      return false;
  }
}

/**
 * The owner's mark at the start of his line, the one copy: answer.ts builds OWNER_PREFIX from it, and a choice the
 * router writes never holds it, so the line an answer makes holds it once, at its start (E-APPTALK.W2, A29).
 */
export const OWNER_MARK = 'Owner (app):';
/** The item code kept for the owner's messages: "Owner (app): message <id>: <text>" never reads as an answer (E-APPTALK.W2, A28). */
export const MESSAGE_ITEM_ID = 'message';
export const MESSAGE_ID_WHY = "the item code message is kept for the owner's messages";
/** A message's id (E-APPTALK.W2): m and 1-9 digits, given by the main part, one count per project; the bridge's slot, one grammar. */
export const MESSAGE_ID_SOURCE = MESSAGE_SLOT_SOURCE;

/** One action's problem, in router-app.sh's words, or null. */
function actionWhy(v: unknown, i: number): string | null {
  if (!isObject(v)) return `action ${i} is not an object`;
  if (!whole(v.id, ACTION_ID)) return `action ${i}: id must be [a-z0-9][a-z0-9-]{0,24}`;
  if (!str(v.label, 1, LIVE_CAPS.label)) return `action ${i}: label must be 1-40 visible characters`;
  if (!Object.hasOwn(v, 'level')) return `action ${i}: no level (predefined|normal|needs-review)`;
  if (!(typeof v.level === 'string' && (LIVE_LEVELS as readonly string[]).includes(v.level))) return `action ${i}: level must be predefined|normal|needs-review`;
  if (v.level === 'predefined') {
    if (!(typeof v.kind === 'string' && (LIVE_KINDS as readonly string[]).includes(v.kind))) return `action ${i}: a predefined kind must be one of ${LIVE_KINDS.join('|')}`;
    if (v.kind === 'answer' && Array.isArray(v.choices) && v.choices.some((c) => typeof c === 'string' && c.includes(OWNER_MARK))) return `action ${i}: a choice must not hold the owner's prefix ${OWNER_MARK}`;
    const { id: _id, label: _label, level: _level, ...rest } = v;
    if (!predefined(rest)) return `action ${i}: ${v.kind} takes ${TAKES[v.kind] as string}`;
    return null;
  }
  if (!(only(v, ['id', 'label', 'level', 'line', 'folder', 'why', 'limit']) && needs(v, ['line', 'folder', 'why']))) return `action ${i}: a ${String(v.level)} action is {id, label, level, line, folder, why, limit?}`;
  if (v.level === 'normal') return `action ${i}: a free line is always needs-review, never normal (the router never marks its own line normal)`;
  if (!str(v.line, 1, LIVE_CAPS.line)) return `action ${i}: line must be 1-1000 visible characters`;
  if (runsScript(v.line)) return `action ${i}: the command is inline, never sh, bash, source or a file under .router/; a file holds only data the command reads`;
  if (!folder(v.folder)) return `action ${i}: folder must be the main checkout or one of its worktrees (git worktree list)`;
  if (!str(v.why, 1, LIVE_CAPS.why)) return `action ${i}: why must be 1-400 visible characters`;
  if (Object.hasOwn(v, 'limit') && !limit(v.limit)) return `action ${i}: limit must be whole minutes 1-240`;
  return null;
}

const isType = (v: unknown): v is LiveType => typeof v === 'string' && (LIVE_TYPES as readonly string[]).includes(v);
const isStatus = (v: unknown): v is LiveStatus => typeof v === 'string' && Object.hasOwn(LIVE_STATUS_TONES, v);

/** Why `v` is not an item/v2 whose code is `code`, in router-app.sh's words; null when it is one (what the draft alone says: the items beside it are put's to judge). */
export function itemWhy(v: unknown, code: string): string | null {
  if (!isObject(v)) return 'the draft is not one JSON object';
  if (v.schema !== 'item/v2') return 'schema must be "item/v2" (an item/v1 draft is refused: write item/v2)';
  const unknown = keysOf(v).filter((k) => !(LIVE_FIELDS as readonly string[]).includes(k));
  if (unknown.length > 0) return `unknown key: ${unknown.join(', ')}`;
  const required = LIVE_FIELDS.filter((f) => f !== 'parent' && f !== 'deps' && f !== 'alert');
  const missing = required.filter((k) => !Object.hasOwn(v, k));
  if (missing.length > 0) return `missing: ${missing.join(', ')}`;
  if (v.code !== code) return `code must be ${code}, the file name`;
  if (!isType(v.type)) return `type must be ${LIVE_TYPES.join('|')}`;
  if (Object.hasOwn(v, 'parent') && !(whole(v.parent, ITEM_ID) && v.parent !== code)) return 'parent must be another item code';
  if (v.type === 'epic' && Object.hasOwn(v, 'parent')) return 'an epic has no parent';
  if ((v.type === 'wu' || v.type === 'step') && !Object.hasOwn(v, 'parent')) return `a ${v.type} needs its epic item as parent`;
  if (Object.hasOwn(v, 'deps') && !(list(v.deps, LIVE_CAPS.deps, (d) => whole(d, ITEM_ID)) && distinct(v.deps) && v.deps.every((d) => d !== code))) return 'deps must be 0-8 distinct item codes, never the item itself';
  if (Object.hasOwn(v, 'deps') && v.type !== 'wu' && (v.deps as unknown[]).length > 0) return 'deps are for a wu only';
  if (!isStatus(v.status)) return `status must be one of ${LIVE_STATUSES.join('|')}`;
  if (!str(v.name, 1, LIVE_CAPS.name)) return 'name must be 1-120 visible characters';
  if (!list(v.description, LIVE_CAPS.descLines, (l) => str(l, 1, LIVE_CAPS.descLine))) return 'description must be 0-20 lines of 1-400 visible characters';
  if (!(list(v.badges, LIVE_CAPS.badges, (b) => only(b, ['text', 'tone']) && needs(b, ['text', 'tone']) && str(b.text, 1, LIVE_CAPS.badge) && tone(b.tone)) && distinct(v.badges.map((b) => (isObject(b) ? b.text : null))))) {
    return 'badges must be 0-8 of {text: 1-24 visible characters, tone: neutral|info|good|warn|bad}, texts distinct';
  }
  if (!list(v.links, LIVE_CAPS.links, link)) return 'links must be 0-8 of {label, kind: doc, path, tip} | {label, kind: diff, branch} | {label, kind: web, url}';
  if (!(Array.isArray(v.actions) && v.actions.length <= LIVE_CAPS.actions)) return 'actions must be a list of at most 6';
  // jq's map(.id) fails on anything but an object or null: put says the ids are not distinct then.
  if (v.actions.some((a) => a !== null && !isObject(a)) || !distinct(v.actions.map((a) => (isObject(a) ? (a.id ?? null) : null)))) return 'action ids must be distinct';
  for (const [i, a] of v.actions.entries()) {
    const why = actionWhy(a, i);
    if (why !== null) return why;
  }
  if (typeof v['needs-user'] !== 'boolean') return 'needs-user must be true or false';
  if (Object.hasOwn(v, 'alert') && alertOf(v.alert) === null) {
    return 'alert must be {headline: 1-80, lines: 1 or 2 of 1-200 visible characters}';
  }
  return null;
}

/**
 * An item/v2 alert as item/v2 holds it ({headline, lines}, each 1-80 and 1 or 2 of 1-200 visible characters), or
 * null when `v` is not one: itemWhy's alert field and the store's item_history alert rows (reader/log.ts
 * historyAlert) are this one rule, so a change here moves both.
 */
export function alertOf(v: unknown): { headline: string; lines: string[] } | null {
  if (!only(v, ['headline', 'lines']) || !needs(v, ['headline', 'lines'])) return null;
  if (!str(v.headline, 1, LIVE_CAPS.headline)) return null;
  if (!list(v.lines, LIVE_CAPS.alertLines, (l) => str(l, 1, LIVE_CAPS.alertLine))) return null;
  if (v.lines.length < 1) return null;
  return { headline: v.headline, lines: [...(v.lines as string[])] };
}

/** The checked item as a plain copy, or why not: what put took, it takes; anything else is one problem line. A draft's alert is a history event, never part of the item. */
export function readItem(v: unknown, code: string): { ok: true; item: LiveItem } | { ok: false; why: string } {
  if (!whole(code, ITEM_ID)) return { ok: false, why: 'its code is not an item code' };
  if (code === MESSAGE_ITEM_ID) return { ok: false, why: MESSAGE_ID_WHY };
  // A stored item is at most a draft's size (put refuses more): a bigger one is no checked item.
  let text: string;
  try {
    text = JSON.stringify(v);
  } catch {
    return { ok: false, why: 'the item is not plain JSON' };
  }
  if (text === undefined || new TextEncoder().encode(text).length > LIVE_CAPS.draft) return { ok: false, why: `the item is over ${LIVE_CAPS.draft} bytes` };
  const why = itemWhy(v, code);
  if (why !== null) return { ok: false, why };
  const item = JSON.parse(text) as LiveItem & { alert?: unknown };
  delete item.alert;
  return { ok: true, item };
}

// ---- The tree ----

/** One stored entry as the reader hands it over: {n, at, item} - the row's last change number and time, and the item as the row holds it (unchecked). */
export interface StoredEntry {
  n: number;
  at: string;
  item: unknown;
}

/** An action's level as the app draws it: the router's, or raised (the floor, main/live/floor.ts), with why. */
export type Leveller = (action: LiveAction) => { level: LiveLevel; raised: string | null };

const KEEP: Leveller = (a) => ({ level: a.level, raised: null });

/** A stored entry's number and time, or nulls when the entry is not {n, at, item}. */
function entryHead(e: unknown): { n: number; at: string; item: unknown } | null {
  if (!isObject(e) || typeof e.n !== 'number' || !Number.isInteger(e.n) || e.n < 1 || typeof e.at !== 'string' || !Object.hasOwn(e, 'item')) return null;
  return { n: e.n, at: e.at, item: e.item };
}

interface Node {
  id: string;
  n: number;
  at: string;
  item: LiveItem | null;
  problem: string | null;
  parent: string | null;
}

/**
 * The store as the screen draws it (the W3 plan's details.screen): each entry checked, placed under its
 * parent (a broken item is a problem line, its children under it; an item whose parent is not in the store,
 * whose parents loop, or that sits deeper than LIVE_CAPS.depth, is a problem line at the top, its own children
 * under it; past LIVE_CAPS.items, the newest drawn and the rest one problem line (naming `total`, the store's count); a wu or step whose parent is
 * not an epic is a problem line too), each set of siblings in order: anything waiting on the owner first (an item,
 * or anything under it), then by the status's colour (bad, warn, info, good, neutral; a problem line counts as
 * bad), then the store's n, newest first, then the code.
 */
export function buildLive(items: Readonly<Record<string, unknown>>, sync: string | null, level: Leveller = KEEP, total: number = Object.keys(items).length): LiveView {
  const nodes = new Map<string, Node>();
  // The items cap (round 1, live.ts:266): the store holds at most LIVE_CAPS.items; a hand-broken one with
  // more has its newest drawn and the rest as one problem line. `total` is the store's own count: its reader
  // takes at most its rows cap, so more items than it hands here can be in the store (review round 1, I4).
  const all = Object.entries(items);
  const held = Math.max(total, all.length);
  const nOf = (e: unknown) => entryHead(e)?.n ?? 0;
  const kept = all.length <= LIVE_CAPS.items ? all : [...all].sort(([a, x], [b, y]) => nOf(y) - nOf(x) || (a < b ? -1 : a > b ? 1 : 0));
  const over = kept.splice(LIVE_CAPS.items);
  const first = over[0];
  if (first !== undefined) {
    nodes.set(first[0], { id: first[0], n: nOf(first[1]), at: '', item: null, problem: `the store holds ${held} items, over the cap of ${LIVE_CAPS.items}: the ${held - kept.length} older ones are not drawn, this the newest of them`, parent: null });
  }
  for (const [id, e] of kept) {
    const head = entryHead(e);
    if (head === null) {
      nodes.set(id, { id, n: 0, at: '', item: null, problem: 'the store does not hold it as {n, at, item}', parent: null });
      continue;
    }
    const r = readItem(head.item, id);
    // A broken item keeps its children: its parent is taken when it names one plainly.
    const raw = isObject(head.item) && whole(head.item.parent, ITEM_ID) && head.item.parent !== id ? head.item.parent : null;
    nodes.set(id, r.ok ? { id, n: head.n, at: head.at, item: r.item, problem: null, parent: r.item.parent ?? null } : { id, n: head.n, at: head.at, item: null, problem: r.why, parent: raw });
  }
  // A parent not in the store, a chain that loops, or an item deeper than LIVE_CAPS.depth levels: the item
  // is a problem line at the top. The walk up stops past the depth cap, so a hand-broken chain costs little.
  // Each chain is read on the parents as they stand before any is moved.
  const up = new Map<string, string | null>([...nodes.values()].map((n) => [n.id, n.parent]));
  for (const node of nodes.values()) {
    if (node.parent === null) continue;
    if (!nodes.has(node.parent)) {
      if (node.problem === null) node.problem = `its parent ${node.parent} is not in the store`;
      node.parent = null;
      continue;
    }
    const seen = new Set<string>([node.id]);
    let at: string | null = node.parent;
    while (at !== null) {
      if (seen.has(at)) {
        if (node.problem === null) node.problem = 'its parents loop';
        node.parent = null;
        break;
      }
      if (seen.size >= LIVE_CAPS.depth) {
        if (node.problem === null) node.problem = `it sits deeper than ${LIVE_CAPS.depth} levels`;
        node.parent = null;
        break;
      }
      seen.add(at);
      at = up.get(at) ?? null;
    }
  }
  // A wu or a step belongs to an epic (item/v2): its parent, when it is a checked item, must be an epic. A broken parent leaves its child as it is.
  const types = new Map<string, LiveType | null>([...nodes.values()].map((n) => [n.id, n.item?.type ?? null]));
  for (const node of nodes.values()) {
    if (node.parent === null || node.item === null || (node.item.type !== 'wu' && node.item.type !== 'step')) continue;
    const parentType = types.get(node.parent) ?? null;
    if (parentType !== null && parentType !== 'epic') {
      node.problem = `its parent ${node.parent} is not an epic`;
      node.item = null;
    }
  }
  const children = new Map<string | null, Node[]>();
  for (const node of nodes.values()) children.set(node.parent, [...(children.get(node.parent) ?? []), node]);
  const waits = new Map<string, boolean>();
  const waiting = (node: Node, seen: Set<string> = new Set()): boolean => {
    const known = waits.get(node.id);
    if (known !== undefined) return known;
    if (seen.has(node.id)) return false;
    seen.add(node.id);
    const w = node.item?.['needs-user'] === true || (children.get(node.id) ?? []).some((c) => waiting(c, seen));
    waits.set(node.id, w);
    return w;
  };
  const rank = (node: Node) => TONE_ORDER.indexOf(node.item === null ? 'bad' : LIVE_STATUS_TONES[node.item.status]);
  const order = (a: Node, b: Node) => Number(waiting(b)) - Number(waiting(a)) || rank(a) - rank(b) || b.n - a.n || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const rows: LiveRow[] = [];
  const placed = new Set<string>();
  const walk = (parent: string | null, depth: number, top: string | null) => {
    for (const node of [...(children.get(parent) ?? [])].sort(order)) {
      if (placed.has(node.id)) continue;
      placed.add(node.id);
      const acts: LiveAct[] = node.item === null ? [] : node.item.actions.map((a) => ({ id: a.id, ...level(a) }));
      rows.push({ id: node.id, depth, top: top ?? node.id, n: node.n, at: node.at, item: node.item, problem: node.problem, acts, waits: waiting(node) });
      walk(node.id, depth + 1, top ?? node.id);
    }
  };
  walk(null, 0, null);
  return {
    present: nodes.size > 0,
    catchingUp: sync,
    rows,
    problems: rows.filter((r) => r.problem !== null).map((r) => ({ id: r.id, why: r.problem as string })),
    waiting: rows.filter((r) => r.item?.['needs-user'] === true).length,
  };
}

/** The view's live part before anything is read: no store. */
export function emptyLive(): LiveView {
  return { present: false, catchingUp: null, rows: [], problems: [], waiting: 0 };
}

// ---- Answers, alerts, links ----

/**
 * An answer's text and a choice, the one rule (the epic review, B4 and I5): 1-1,000 code points by W1's character
 * rule (clean), not blank. Never a line or an argv: a choice is matched against the item's own list and a text goes
 * into one stream-json line, so a leading - or a character the store took is no reason to refuse it.
 */
export const ANSWER_CAP = 1000;
export const ANSWER_WHY = `the answer must be 1-${ANSWER_CAP} visible characters, no control or format character`;
export function answerTextOk(s: unknown, cap = ANSWER_CAP): s is string {
  if (typeof s !== 'string' || !clean(s) || s.trim() === '') return false;
  const points = [...s].length;
  return points >= 1 && points <= cap;
}

/** What the owner answered: one of the choices, or a text he typed. */
export type AnswerInput = { choice: string } | { text: string };

/** Why `input` is no answer `action` takes, or null: an answer action; a choice of its choices; a text only when it is typed, by the answer rule (answerTextOk). */
export function answerWhy(action: LiveAction | undefined, input: { choice?: string | undefined; text?: string | undefined }): string | null {
  if (action === undefined || action.level !== 'predefined' || action.kind !== 'answer') return 'that action is no answer';
  const hasChoice = input.choice !== undefined;
  const hasText = input.text !== undefined;
  if (hasChoice === hasText) return 'an answer is one choice or one typed text';
  if (hasChoice) return action.choices.includes(input.choice as string) ? null : 'that is not one of its choices';
  if (!action.typed) return 'this question takes one of its choices, not a typed answer';
  return answerTextOk(input.text) ? null : ANSWER_WHY;
}


/**
 * An alert from an item's history, named once: the project, the store (its first run), its item code and the number of
 * the change that wrote it. The history is kept for good and a change number is never reused within a store, but the
 * app's record of shown alerts is one for every project and a store made again starts its numbers over (review round
 * 1, I2), so the project and the store are part of the key.
 */
export function alertKey(alert: Pick<LiveAlert, 'store' | 'code' | 'seq'>, project: string): string {
  return `${project}/${alert.store}/${alert.code}:${alert.seq}`;
}

/** Where a link opens: a doc at its tip (Open), a branch's diff against its base by the launcher's grammar (Code changes), a web address (after the address dialog). */
export type LinkOpen = { open: 'doc'; path: string; tip: string } | { open: 'diff'; branch: string; base: string } | { open: 'web'; url: string };

/** A link's target (W3 plan details.links): a unit against its epic, an epic against main, a task against its unit. */
export function linkTarget(link: LiveLinkTarget | LiveLink): LinkOpen {
  if (link.kind === 'doc') return { open: 'doc', path: link.path, tip: link.tip };
  if (link.kind === 'web') return { open: 'web', url: link.url };
  const b = link.branch;
  const base = b.startsWith('epic/') ? 'main' : b.includes('_') ? unitOfTask(b) : epicOfUnit(b);
  return { open: 'diff', branch: b, base };
}

/** A message's text: the answer rule (answerTextOk), in a message's words (E-APPTALK.W2). */
export const MESSAGE_WHY = `the message must be 1-${ANSWER_CAP} visible characters, no control or format character`;
/** A message while no router runs (E-APPTALK.W2): kept as not sent, never queued. */
export const NO_ROUTER_MESSAGE = 'the router is not running: start it on Projects, then send again';

/** W2's words for an answer while no router runs (the W2 plan's details.app.answer-while-stopped): the one copy the main part, the host's client and the browser mode say. */
export const NO_ROUTER = 'The router is not running: start it to answer.';

/** The item `id` in the view's rows, checked, or null. */
export function liveItem(view: LiveView, id: string): LiveItem | null {
  return view.rows.find((r) => r.id === id)?.item ?? null;
}

// ---- The owner's messages and a command's end (E-APPTALK.W2) ----

/** The suffix of the answer the router puts beside a command: <command id>-end, "How did it go?" (A26). */
export const END_SUFFIX = '-end';

/**
 * A command's end answer (A26): each predefined answer action whose id is <command id>-end, for a normal or
 * needs-review action <command id> on the same item, wherever either sits in the list. ends maps the command's id
 * to its answer; paired holds the answers so placed, drawn under their command and not among the other answers.
 * An -end with no such command (none, or a predefined one) is no end: drawn as any answer.
 */
export function pairEnds(actions: readonly LiveAction[]): { ends: Map<string, LiveAction>; paired: Set<string> } {
  const ends = new Map<string, LiveAction>();
  const paired = new Set<string>();
  const byId = new Map(actions.map((a) => [a.id, a]));
  for (const a of actions) {
    if (a.level !== 'predefined' || a.kind !== 'answer' || !a.id.endsWith(END_SUFFIX)) continue;
    const command = byId.get(a.id.slice(0, -END_SUFFIX.length));
    if (command === undefined || command.level === 'predefined') continue;
    ends.set(command.id, a);
    paired.add(a.id);
  }
  return { ends, paired };
}

/** The reply item's id for message `id` (the router's recipe, keel-router App mode): reply-<id>. The one copy. */
export const replyItemId = (id: string): string => `reply-${id}`;

const REPLY_ID = /^reply-m([0-9]{1,9})$/;

/** The highest message number a reply item among `ids` names (reply-m<n>), or 0: the next message id is above it. */
export function highestReply(ids: Iterable<string>): number {
  let top = 0;
  for (const id of ids) {
    const m = REPLY_ID.exec(id);
    if (m !== null) top = Math.max(top, Number(m[1]));
  }
  return top;
}

/** The message ids the reply items among `ids` answer (reply-m<n> gives m<n>), in their order. */
export function replyMessageIds(ids: Iterable<string>): string[] {
  const out: string[] = [];
  for (const id of ids) {
    const m = REPLY_ID.exec(id);
    if (m !== null) out.push(`m${m[1]}`);
  }
  return out;
}

/**
 * The time the store put message `id`'s reply item, or null (E-APPTALK.W3, W2's review point (a)): only an entry that
 * is {n, at, item} and whose item passes the item reader, as the window draws it; an entry written outside item put
 * marks nothing.
 */
export function replyEntryAt(items: Readonly<Record<string, unknown>>, id: string): string | null {
  const rid = replyItemId(id);
  if (!Object.hasOwn(items, rid)) return null;
  const head = entryHead(items[rid]);
  if (head === null || !readItem(head.item, rid).ok) return null;
  return head.at;
}

/**
 * Whether a reply put at `replyAt` answers a message kept at `messageAt` (review round 1, I1): only a reply put at or
 * after the message, to the second (the store stamps whole seconds); a reply older than its message is another
 * message's of the same id, from before the kept messages were lost. A time that does not read answers nothing.
 */
export function replyAnswers(messageAt: string, replyAt: string): boolean {
  const m = Date.parse(messageAt);
  const r = Date.parse(replyAt);
  if (Number.isNaN(m) || Number.isNaN(r)) return false;
  return Math.floor(r / 1000) >= Math.floor(m / 1000);
}

/**
 * The router's replies to the owner's messages (A28): each top-level row reply-<id> whose message `id` is kept, and
 * that was put at or after the message (replyAnswers), is taken out of the list with the rows under it and given to
 * that message; a reply whose message is not kept, an older one, or one under another item stays in the list.
 */
export function pairReplies(rows: readonly LiveRow[], kept: Iterable<{ id: string; at: string }>): { rest: LiveRow[]; replies: Map<string, LiveRow[]> } {
  const ids = new Map<string, { id: string; at: string }>();
  for (const m of kept) ids.set(replyItemId(m.id), m);
  // A reply put before its message is not its reply (replyAnswers): it stays in the list.
  const tops = new Map<string, string>();
  for (const r of rows) {
    const m = ids.get(r.id);
    if (r.depth === 0 && m !== undefined && replyAnswers(m.at, r.at)) tops.set(r.id, m.id);
  }
  const replies = new Map<string, LiveRow[]>();
  const rest: LiveRow[] = [];
  for (const r of rows) {
    // r.top is the row's top-level item (buildLive): a reply placed under another item has that item as its top.
    const message = tops.get(r.top);
    if (message !== undefined) replies.set(message, [...(replies.get(message) ?? []), r]);
    else rest.push(r);
  }
  return { rest, replies };
}
