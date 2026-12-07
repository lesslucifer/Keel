// The fake bridge: a KeelBridge that answers from an in-memory AppState, so the window runs in a
// browser with no Electron (DEC-74) and the tests draw screens from fixtures. It checks each call as
// the main part does (src/main/bridge.ts check: the name in the contract's table, args exactly its
// slots, each value one its slot allows), answers every request with a handler from a table typed
// by RequestName (a name the contract gains fails tsc here too), and pushes state.changed once per
// change. waiting.get answers the scenario's view (fixtures.ts VIEWS), or the view ?view= names; item.open
// answers as the main part would (an item listed now, with a page) and opens nothing; item.mark moves an
// item to Sent and back (the list drawn again by src/shared/items.ts) and pushes waiting.changed. Never part of the shipped page: only browser.tsx and the window's tests import fake/.

import { ITEM_ID_SOURCE, PROJECT_ID_SOURCE, PUSH_EVENTS, REQUESTS, SLOT_CAP, TYPED_SLOT_CAP, CODE_SOURCE, HISTORY_ROW_SOURCE, LINK_SLOT_CAP, MESSAGE_SLOT_SOURCE, INBOX_FILE_SOURCE, type AlertOutcome, type Answer, type AppState, type Change, type Item, type OwnerMessage, type Replies, type RequestName, type Run, type RunKind, type Slot, type Terminal, type Tool, type View } from '../../shared/contract.ts';
import type { KeelBridge } from '../bridge.ts';
import { itemsOf, countsOf } from '../../shared/items.ts';
import { typedWhy } from '../../shared/typed.ts';
import { ACTION_ID_SOURCE, LIVE_ID_SOURCE, WORKER_NAME_SOURCE } from '../../shared/names.ts';
import { answerTextOk, answerWhy, liveItem, MESSAGE_WHY, NO_ROUTER, NO_ROUTER_MESSAGE } from '../../shared/live.ts';
import { CHOSEN, HISTORY_ITEMS, HISTORY_ROWS, NEXT_PROJECT, ON_PATH, POPUP_HISTORY, SCENARIOS, TERMINAL_VIEWS, VIEWS, fakeUnit, routerInfoOf, type RouterName, type ScenarioName, type ViewName } from './fixtures.ts';

export interface FakeOptions {
  /** How the fake waits before each answer; a test passes one that does not. */
  wait?: (ms: number) => Promise<void>;
  /** The runs the view starts with (the popup's running sign-off); a press replaces them. */
  runs?: readonly Run[];
  /** The waiting view to answer instead of the scenario's own (browser mode's ?view=). */
  view?: ViewName | null;
  /** The router router.status answers (browser mode's ?router=); not running when none. */
  router?: RouterName | null;
}

/** How long router.start takes in browser mode, so the chip's Starting is there to see. */
export const FAKE_START_MS = 1200;

const PROJECT_ID = new RegExp(PROJECT_ID_SOURCE);
const ITEM_ID = new RegExp(ITEM_ID_SOURCE);
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

function slotAccepts(slot: Slot, v: unknown): boolean {
  // E-RUNFIX.W5: a whole number 0-999999999 on the wire: 1-9 decimal digits.
  if (slot.kind === 'whole') return typeof v === 'string' && /^\d{1,9}$/.test(v);
  if (slot.kind === 'typed') return typeof v === 'string' && v.length <= TYPED_SLOT_CAP && typedWhy(v, 'text') === null;
  if (slot.kind === 'answer') return answerTextOk(v);
  if (slot.kind === 'code') return typeof v === 'string' && new RegExp(CODE_SOURCE).test(v);
  if (slot.kind === 'link') return typeof v === 'string' && v.length > 0 && v.length <= LINK_SLOT_CAP && !CONTROL.test(v);
  if (typeof v !== 'string' || v.length === 0 || v.length > SLOT_CAP || CONTROL.test(v)) return false;
  if (slot.kind === 'enum') return slot.values.includes(v);
  if (slot.kind === 'live-id') return new RegExp(LIVE_ID_SOURCE).test(v);
  if (slot.kind === 'action-id') return new RegExp(ACTION_ID_SOURCE).test(v);
  if (slot.kind === 'message-id') return new RegExp(MESSAGE_SLOT_SOURCE).test(v);
  if (slot.kind === 'inbox-file') return new RegExp(INBOX_FILE_SOURCE).test(v);
  if (slot.kind === 'sha256') return /^[0-9a-f]{64}$/.test(v);
  if (slot.kind === 'worker-name') return new RegExp(WORKER_NAME_SOURCE).test(v);
  return slot.kind === 'project-id' ? PROJECT_ID.test(v) : ITEM_ID.test(v);
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
}

/** A popup item's git unit for unit.get: the store item whose sign-off tip the id names, with the review note at that tip. */
function unitInStore(view: View, id: string): Replies['unit.get'] {
  const m = /^(?:result|epic-result)\/([^@]+)@([0-9a-f]{7,12})$/.exec(id);
  if (m === null) return { found: false, why: 'only a work unit result has a work unit screen' };
  const wu = m[1] as string;
  const tips: string[] = [];
  for (const row of view.live.rows) {
    for (const act of row.item?.actions ?? []) if (act.level === 'predefined' && act.kind === 'sign-off') tips.push(act.tip);
  }
  const tip = tips.find((t) => t.startsWith(m[2] as string));
  if (tip === undefined) return { found: false, why: 'that work unit is not in the store now' };
  const branch = `wu/${wu.slice(0, wu.indexOf('.'))}/${wu.toLowerCase().replace('.', '-')}`;
  const item: Item = { id, kind: 'result', group: 'yours', wu, epic: wu.slice(0, wu.indexOf('.')), title: 'Result to sign', branch, tip: tip.slice(0, 7), since: null, why: 'Its review did not pass.', open: 'page', markable: false, worker: null, line: null, text: [] };
  const unit = fakeUnit(item);
  const review = view.git?.reviews?.[tip] ?? null;
  unit.review = review;
  if (review?.verdict === 'PASS') {
    unit.gate = { verdict: 'green', problem: null, checks: [] };
  }
  return { found: true, unit };
}

/** Why the main part would refuse this call, or null. */
function refusal(name: unknown, args: unknown): string | null {
  if (typeof name !== 'string' || !Object.hasOwn(REQUESTS, name)) return 'unknown-name';
  const table = REQUESTS[name as RequestName];
  const keys = Object.keys(table);
  if (!isPlainObject(args) || Object.getOwnPropertySymbols(args).length > 0) return 'bad-args';
  const own = Object.getOwnPropertyNames(args);
  const optional = keys.filter((k) => table[k]?.optional === true);
  if (!own.every((k) => keys.includes(k) && Object.prototype.propertyIsEnumerable.call(args, k)) || !keys.every((k) => optional.includes(k) || own.includes(k))) return 'bad-args';
  for (const k of keys) {
    if (optional.includes(k) && !own.includes(k)) continue;
    if (!slotAccepts(table[k] as Slot, args[k])) return `bad-slot:${k}`;
  }
  return null;
}

const DONE: Change = { done: true };
const notDone = (why: string): Change => ({ done: false, why });
const realWait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function makeFakeBridge(name: ScenarioName, options: FakeOptions = {}): KeelBridge {
  const scenario = SCENARIOS[name];
  const wait = options.wait ?? realWait;
  const state: AppState = structuredClone(scenario.state);
  const listeners = new Set<(payload: unknown) => void>();
  const changed = () => {
    for (const cb of [...listeners]) cb(null);
  };
  const view: View = structuredClone(options.view === undefined || options.view === null ? scenario.view : VIEWS[options.view]);
  const waitingListeners = new Set<(payload: unknown) => void>();
  const waitingChanged = () => {
    for (const cb of [...waitingListeners]) cb(null);
  };
  const listed = (id: string): Item | undefined => view.items.find((i) => i.id === id);
  // The marks the fixture view starts with, then the owner's; the list is drawn again by the main part's rules.
  const sent = new Set(view.items.filter((i) => i.group === 'sent').map((i) => i.id));

  // E-APPSIGN.W3: the runs, in memory; a run ends at once with the fake's words and pushes run.changed.
  const fixtureRun = options.view === undefined || options.view === null ? undefined : TERMINAL_VIEWS[options.view as 'terminals' | 'terminals-empty' | 'terminals-long'];
  const runs: Run[] = [...structuredClone(fixtureRun === undefined ? (options.runs ?? []) : fixtureRun.runs)];
  const runListeners = new Set<(payload: unknown) => void>();
  const runChanged = () => {
    for (const cb of [...runListeners]) cb(null);
  };
  // E-APPBUILD.W7: the bottom pane's shells and Attach sessions, in memory; New terminal adds one.
  const terminals: Terminal[] = fixtureRun === undefined ? [] : structuredClone(fixtureRun.terminals);
  const terminalListeners = new Set<(payload: unknown) => void>();
  const terminalChanged = () => {
    for (const cb of [...terminalListeners]) cb(null);
  };
  let nextTab = 700;
  const fakeRun = (kind: RunKind, id: string): Change => {
    const i = listed(id);
    if (i === undefined) return notDone('that item has left the list or moved on: the list shows it as it is now');
    const at = new Date().toISOString();
    const project = state.projects[0]?.id ?? 'p00000000';
    // The fake run ends at once: its view went with its end, so no tab (E-RUNFIX.W5).
    runs.splice(0, runs.length, { project, item: i.id, branch: i.branch, kind, line: `fake: the ${kind} line for ${i.branch ?? i.id}`, folder: '/Users/owner/code/keel', startedAt: at, endedAt: at, state: 'done', code: 0, output: `fake: ${kind} ran\n`, cut: false, note: '', needsInput: false, view: false });
    runChanged();
    return DONE;
  };

  const messages: OwnerMessage[] = [];
  type Handlers = { [N in RequestName]: (args: Record<string, string>) => Replies[N] };
  const handlers: Handlers = {
    // E-APPBUILD.W7: New terminal adds a shell tab; the pane's dock and focus change nothing here (no native view);
    // Close removes a shell or Attach tab and a run's tab is refused, as the main part refuses it.
    'terminal.get': () => ({ terminals: structuredClone(terminals) }),
    'terminal.dock': () => DONE,
    'terminal.focus': ({ tab }) => (terminals.some((x) => x.tab === Number(tab)) || runs.some((r) => r.view === true && Number(r.id) === Number(tab)) ? DONE : notDone("that tab's view is not open")),
    'terminal.close': ({ tab }) => {
      if (runs.some((r) => r.view === true && Number(r.id) === Number(tab))) return notDone("a run's tab closes with its run: Stop… interrupts it, and its own view has Close");
      const at = terminals.findIndex((x) => x.tab === Number(tab));
      if (at < 0) return notDone('that terminal is not open');
      terminals.splice(at, 1);
      terminalChanged();
      return DONE;
    },
    // E-APPSIGN.W4: the browser mode has no terminal and opens no link.
    'terminal.open': () => notDone('fake: the browser mode has no terminal'),
    'terminal.project': () => {
      terminals.push({ tab: nextTab++, kind: 'shell', label: 'Shell keel', ended: false, opened: new Date().toISOString() });
      terminalChanged();
      return DONE;
    },
    'terminal.hooks': () => notDone('fake: the browser mode has no terminal'),
    'terminal.handoff': () => notDone('fake: the browser mode has no terminal'),
    'link.open': () => notDone('fake: the browser mode opens no link'),
    // E-APPLIVE.W2: the browser mode runs no router.
    'router.status': () => routerInfoOf(options.router ?? 'not-running'),
    'router.start': () => notDone('fake: the browser mode runs no router'),
    'router.stop': () => notDone('fake: the browser mode runs no router'),
    'router.stop-outside': () => notDone('fake: the browser mode runs no router'),
    // E-APPLIVE.W3: an item and an action the view lists; an answer is checked as the main part checks it, and refused as no router runs.
    'live.act': ({ item, action, choice, text }) => {
      const it = liveItem(view.live, item as string);
      if (it === null) return notDone('that item is not in the router\'s store now');
      const a = it.actions.find((x) => x.id === action);
      if (a === undefined) return notDone('that action is not on the item now');
      if (a.level === 'predefined' && a.kind === 'answer') {
        const why = answerWhy(a, { choice, text });
        return notDone(why ?? NO_ROUTER);
      }
      if (a.level !== 'predefined' && view.live.catchingUp !== null) return notDone('waits while the router catches up');
      return notDone(`fake: the browser mode runs nothing (${a.label})`);
    },
    'live.copy': () => notDone('fake: the browser mode has no clipboard'),
    // E-APPTALK.W2: the browser mode keeps its messages for the page's life; none is sent, as no router runs.
    'router.messages': () => structuredClone(messages),
    'live.message': ({ text }) => {
      if (!answerTextOk(text)) return { ok: false, why: MESSAGE_WHY };
      const m = { id: `m${messages.length + 1}`, at: new Date().toISOString(), text: text as string, sent: null, why: NO_ROUTER_MESSAGE, line: null, answered: null };
      messages.push(m);
      return { ok: true, message: structuredClone(m) };
    },
    'live.copy-message': () => notDone('fake: the browser mode has no clipboard'),
    'router.inbox': (args) => ({ file: String(args.file), state: 'gone', at: null, why: null }),
    // E-APPHIST.W2, History: the fixtures' rows, by kind and text (no clock: the range takes all); an item by its code.
    'history.list': ({ kind, text, limit }) => {
      const want = (r: (typeof HISTORY_ROWS)[number]) => kind === 'all' || HISTORY_ROW_SOURCE[r.kind] === kind;
      const found = HISTORY_ROWS.filter((r) => want(r) && (text === undefined || `${r.code ?? ''} ${r.name ?? ''} ${r.text}`.toLowerCase().includes(text.toLowerCase())));
      return { rows: structuredClone(found.slice(0, Number(limit))), more: found.length > Number(limit), problem: null };
    },
    'history.item': ({ item }) => {
      const it = POPUP_HISTORY[item as string] ?? HISTORY_ITEMS[item as string];
      return it !== undefined ? structuredClone(it) : { found: false, why: `the store holds no item ${String(item)}`, code: String(item), type: '', name: '', status: '', description: [], badges: [], links: [], actions: [], unreadable: null, created: null, left: null, timeline: [], related: [], message: null, cut: false, relatedCut: false, problem: null };
    },
    'history.link': () => notDone('fake: the browser mode opens no link'),
    // E-APPWORK.W2: the browser mode has no terminal; a worker gone from the view is refused as the main part refuses it.
    'workers.attach': ({ name }) => (view.router.values[`worker/${String(name)}`] === undefined ? notDone(`${String(name)} is not in the router's store now`) : notDone('fake: the browser mode has no terminal')),
    'live.link': ({ item, index }) => {
      const it = liveItem(view.live, item as string);
      if (it === null) return notDone('that item is not in the router\'s store now');
      return it.links[Number(index)] === undefined ? notDone('that item has no such link') : notDone('fake: the browser mode opens no link');
    },
    'state.get': () => structuredClone(state),
    'projects.add': () => {
      if (state.projects.length > 0) return notDone('Keel holds one project; remove it first');
      state.projects.push({ ...NEXT_PROJECT });
      return DONE;
    },
    'projects.remove': ({ project }) => {
      const at = state.projects.findIndex((p) => p.id === project);
      if (at < 0) return notDone('that project is not in the list');
      state.projects.splice(at, 1);
      return DONE;
    },
    'settings.choose': ({ tool }) => {
      state.tools[tool as Tool] = { path: CHOSEN[tool as Tool], source: 'set', problem: null };
      return DONE;
    },
    'settings.reset': ({ tool }) => {
      state.tools[tool as Tool] = { path: ON_PATH[tool as Tool], source: 'path', problem: null };
      return DONE;
    },
    'alert.test': (): AlertOutcome => 'shown',
    'waiting.get': () => structuredClone(view),
    'item.open': ({ item }) => {
      const i = listed(item as string);
      if (i === undefined) return notDone('that item has left the list or moved on: the list shows it as it is now');
      if (i.open === 'text') return notDone('a question shows its text in the list itself');
      if (i.open === 'none') return notDone('this item has nothing to open');
      return DONE;
    },
    'item.changed': ({ item }) => {
      const i = listed(item as string);
      if (i === undefined) return notDone('that item has left the list or moved on: the list shows it as it is now');
      if (i.open !== 'page' && i.open !== 'archive') return notDone('this item has no page to show the changes of');
      return DONE;
    },
    'unit.get': ({ item }) => {
      const i = listed(item as string);
      if (i !== undefined) {
        if (i.kind !== 'result') return { found: false, why: 'only a work unit result has a work unit screen' };
        return { found: true, unit: fakeUnit(i) };
      }
      return unitInStore(view, String(item));
    },
    'unit.changes': ({ item }) => {
      const i = listed(item as string);
      if (i === undefined) return notDone('that item has left the list or moved on: the list shows it as it is now');
      if (i.kind !== 'result') return notDone('only a work unit result has a work unit screen');
      return DONE;
    },
    'run.sign': ({ item }) => fakeRun('sign', item as string),
    'run.waive': ({ item }) => fakeRun('waive', item as string),
    'run.waive-confirm': ({ item }) => fakeRun('waive-confirm', item as string),
    'run.accept': ({ item }) => fakeRun('accept', item as string),
    'run.merge': ({ item }) => fakeRun('merge', item as string),
    'run.push': ({ item }) => fakeRun('push', item as string),
    'run.commit': ({ item }) => fakeRun('commit', item as string),
    'run.stop': () => notDone('nothing runs in this project'),
    'run.get': () => ({ runs: structuredClone(runs) }),
    'item.mark': ({ item, sent: mark }) => {
      const i = listed(item as string);
      if (i === undefined) return notDone('that item has left the list or moved on: the list shows it as it is now');
      if (!i.markable) return notDone('only a plan to read or a question can be marked sent');
      if (mark === 'yes') sent.add(i.id);
      else sent.delete(i.id);
      view.items = itemsOf({ git: view.git, router: view.router, sent });
      view.counts = countsOf(view.items);
      return DONE;
    },
  };

  const answer = (request: string, args: Record<string, string>): Answer => {
    const why = refusal(request, args);
    if (why !== null) return { ok: false, refused: why };
    const n = request as RequestName;
    if (scenario.answers === 'refuse') return { ok: false, refused: 'fixture: the refusing scenario refuses every request' };
    if (scenario.answers === 'fail' && n !== 'state.get') return { ok: false, failed: 'fixture: the failing scenario fails every change' };
    const value = handlers[n](args);
    if (n === 'item.mark' && (value as Change).done) waitingChanged();
    else if (n !== 'state.get' && n !== 'alert.test' && n !== 'waiting.get' && n !== 'item.open' && n !== 'item.changed' && n !== 'unit.get' && n !== 'unit.changes' && !n.startsWith('run.') && !n.startsWith('terminal.') && (value as Change).done) changed();
    return { ok: true, value };
  };

  return Object.freeze({
    async ask(request: string, args: Record<string, string>): Promise<unknown> {
      await wait(scenario.delayMs);
      if (request === 'router.start') await wait(FAKE_START_MS);
      return answer(request, args);
    },
    on(event: string, callback: (payload: unknown) => void): () => void {
      if (typeof event !== 'string' || !Object.hasOwn(PUSH_EVENTS, event)) throw new Error(`not a push event: ${String(event)}`);
      const set = event === 'waiting.changed' ? waitingListeners : event === 'run.changed' ? runListeners : event === 'terminal.changed' ? terminalListeners : listeners;
      set.add(callback);
      return () => {
        set.delete(callback);
      };
    },
  });
}
