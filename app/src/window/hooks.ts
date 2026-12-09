// The screens' hooks over the bridge, and the sentences an answer becomes. useAppState holds the
// main part's state, asked on mount and again on each state.changed; useWaiting (W6) holds the waiting
// view, asked on mount and again on each waiting.changed; useAction runs one request at a time and
// says its outcome. Every text here is shown as React text, never as markup.

import { createContext, createElement, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { INBOX_GONE_WHY, type AlertOutcome, type Answer, type AppState, type Change, type HistoryItem, type HistoryKind, type HistoryLimit, type HistoryList, type HistoryRange, type InboxMark, type MessageAnswer, type OwnerMessage, type RequestName, type RouterInfo, type Run, type Runs, type Terminal, type Terminals, type UnitAnswer, type View } from '../shared/contract.ts';
import type { AnswerArgs, Delivery } from '../shared/router.ts';
import { ask, onPush, useBridge, type Request } from './bridge.ts';

/** A sentence ends with one full stop. */
const sentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`);

/** Nothing for a value; the refusal (nothing ran) or the failure, in words. */
export function answerText(a: Answer): string {
  if (a.ok) return '';
  return 'refused' in a ? `Keel refused the request (${a.refused}).` : sentence(`The request failed: ${a.failed}`);
}

/** A change's outcome: `done` when it was done, else why not, or the refusal or failure. */
export function changeText(a: Answer<Change>, done = 'Done.'): string {
  if (!a.ok) return answerText(a);
  return a.value.done ? done : sentence(`Not done: ${a.value.why}`);
}

/** The test alert's outcome in words; not shown names where macOS files the app's alerts (W9): Keel when packaged, Electron under pnpm start. */
/** E-APPSIGN.W5, backlog A4's follow-up: macOS counts an alert as shown while a Focus (Do Not Disturb, Sleep) holds its banner back, so each outcome names a Focus as a cause. */
export const FOCUS_HINT = 'No banner? A macOS Focus (Do Not Disturb, Sleep) holds banners back: check Control Center > Focus.';

function alertWords(outcome: AlertOutcome, packaged: boolean): string {
  switch (outcome) {
    case 'shown':
      return `The test alert was shown. ${FOCUS_HINT}`;
    case 'not-shown':
      return `The test alert was not shown within 5 s. Check System Settings > Notifications > ${packaged ? 'Keel' : 'Electron'}, and whether a macOS Focus (Do Not Disturb, Sleep) is on in Control Center > Focus.`;
    case 'not-supported':
      return 'This Mac does not support alerts from Keel.';
  }
}

/** The test alert's outcome in words, for the packaged app or not (the state's packaged). */
export function alertText(a: Answer<AlertOutcome>, packaged = true): string {
  return a.ok ? alertWords(a.value, packaged) : answerText(a);
}

/** What each change says when it was done. */
const STARTED = 'Started: its words show under the item as they come.';
const DONE_TEXT: Record<Exclude<RequestName, 'state.get' | 'alert.test' | 'waiting.get' | 'item.mark' | 'unit.get' | 'run.get' | 'terminal.get' | 'router.status' | 'router.messages' | 'live.message' | 'router.inbox' | 'history.list' | 'history.item'>, string> = {
  'run.sign': STARTED,
  'run.waive': 'Started: keel shows the waiver and its code under the item. Type the code to confirm it.',
  'run.waive-confirm': STARTED,
  'run.accept': STARTED,
  'run.merge': STARTED,
  'run.push': STARTED,
  'run.commit': STARTED,
  'run.stop': 'Stop sent: the run is interrupted as Ctrl-C would.',
  'item.open': 'Opened in your browser.',
  'item.changed': 'Opened in your browser, showing what changed.',
  'unit.changes': 'The code changes opened in your browser.',
  'projects.add': 'Project added.',
  'projects.remove': 'Project removed from the list. Add brings it back.',
  'settings.choose': 'Saved: Keel uses the chosen file.',
  'settings.reset': 'Saved: Keel uses the one on the PATH.',
  'terminal.open': "Opened a shell tab in the item's folder.",
  'terminal.project': "Opened a shell tab in the project's main folder.",
  'terminal.hooks': "Opened a shell tab with keel hooks install typed (with --force where another tool's hooks are in the way: it replaces them): read it and press Return there only if you mean to.",
  'terminal.handoff': 'Opened a shell tab with the line typed: check it, then press Return there to run it.',
  'terminal.dock': 'Done.',
  'terminal.close': 'Closed the terminal.',
  'terminal.focus': 'Done.',
  'link.open': 'Opened in your browser.',
  'router.start': 'The router started. It runs on when Keel quits; Keel finds it again when it opens.',
  'router.stop': 'The router stopped.',
  'router.stop-outside': 'The router started outside the app stopped.',
  'live.act': 'Done.',
  'live.copy': "Copied: paste it in your router's terminal and press Return there.",
  'live.copy-message': "Copied: paste it in your router's terminal and press Return there.",
  'live.link': 'Opened.',
  'history.link': 'Opened.',
  'workers.attach': "Opened an Attach tab with the attach line typed: press Return there to attach. What you type there goes to the worker.",
};

/** The sentence a request's answer becomes; `packaged` as the state says (the test alert's settings place). */
function outcomeText(request: Request, a: Answer, packaged: boolean): string {
  switch (request.name) {
    case 'state.get':
    case 'waiting.get':
    case 'unit.get':
    case 'run.get':
    case 'terminal.get':
    case 'router.status':
    case 'router.messages':
    case 'live.message':
    case 'router.inbox':
    case 'history.list':
    case 'history.item':
      return answerText(a);
    case 'alert.test':
      return alertText(a as Answer<AlertOutcome>, packaged);
    case 'item.mark':
      return changeText(a as Answer<Change>, request.args.sent === 'yes' ? 'Marked sent: it waits for a sign under Sent.' : 'Back on your list.');
    default:
      return changeText(a as Answer<Change>, DONE_TEXT[request.name]);
  }
}

export interface AppStateView {
  /** The last state the main part gave; null until the first. */
  state: AppState | null;
  /** The last ask's refusal or failure in words; '' once an ask succeeds. */
  error: string;
  /** True until the first answer. */
  loading: boolean;
}

/** The main part's state: asked on mount and on each state.changed; the newest ask wins. */
export function useAppState(): AppStateView {
  const bridge = useBridge();
  const [view, setView] = useState<AppStateView>({ state: null, error: '', loading: true });
  const latest = useRef(0);

  useEffect(() => {
    let live = true;
    const refresh = async () => {
      const mine = (latest.current += 1);
      let a: Answer<AppState>;
      try {
        a = await ask(bridge, 'state.get', {});
      } catch (e) {
        a = { ok: false, failed: e instanceof Error ? e.message : String(e) };
      }
      if (!live || mine !== latest.current) return;
      setView((v) => (a.ok ? { state: a.value, error: '', loading: false } : { state: v.state, error: answerText(a), loading: false }));
    };
    void refresh();
    const off = onPush(bridge, 'state.changed', () => void refresh());
    return () => {
      live = false;
      off();
    };
  }, [bridge]);

  return view;
}

export interface WaitingView {
  /** The last view the main part gave; null until the first. */
  view: View | null;
  /** The last ask's refusal or failure in words; '' once an ask succeeds. */
  error: string;
}

/** The waiting view (the list): asked on mount and on each waiting.changed; the newest ask wins. */
export function useWaiting(): WaitingView {
  const bridge = useBridge();
  const [waiting, setWaiting] = useState<WaitingView>({ view: null, error: '' });
  const latest = useRef(0);

  useEffect(() => {
    let live = true;
    const refresh = async () => {
      const mine = (latest.current += 1);
      let a: Answer<View>;
      try {
        a = await ask(bridge, 'waiting.get', {});
      } catch (e) {
        a = { ok: false, failed: e instanceof Error ? e.message : String(e) };
      }
      if (!live || mine !== latest.current) return;
      setWaiting((w) => (a.ok ? { view: a.value, error: '' } : { view: w.view, error: answerText(a) }));
    };
    void refresh();
    const off = onPush(bridge, 'waiting.changed', () => void refresh());
    return () => {
      live = false;
      off();
    };
  }, [bridge]);

  return waiting;
}

/** When an item has waited since, in words: the time today, else the day and the time. */
export function sinceText(iso: string | null, now: Date = new Date()): string {
  if (iso === null) return '';
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';
  const time = at.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  const today = at.toDateString() === now.toDateString();
  return today ? `since ${time}` : `since ${at.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}, ${time}`;
}

export interface ActionView {
  /** True while a request runs; every control is off then. */
  busy: boolean;
  /** The last request's outcome, a sentence; '' before the first. */
  note: string;
  /**
   * The item or project the last request named (its item or project argument), or null: the row that asked shows
   * the outcome beside its buttons (the owner's live check: a note only at the page's foot went unseen).
   */
  subject: string | null;
  /**
   * Send `request` unless one is running; resolves with its answer once its outcome is shown (null when another
   * ran). With `answer` (an item's answer, A23) the outcome is that item's delivery mark, not the note.
   */
  run(request: Request, opts?: { answer?: { project: string; args: AnswerArgs; words: string } }): Promise<Answer | null>;
  /** E-APPTALK.W1, A23: each answered item's delivery, by deliveryKey(project, item); kept until the app quits. */
  marks: ReadonlyMap<string, Delivery>;
}

/** A delivery mark's key: the project and the item. */
export const deliveryKey = (project: string, item: string): string => `${project} ${item}`;

/** An answer's outcome as its delivery mark (A23). */
export function deliveryOf(a: Answer, args: AnswerArgs, words: string, at: string): Delivery {
  if (!a.ok) return { state: 'not-sent', answer: words, args, why: answerText(a).replace(/\.$/, ''), line: null };
  const c = a.value as Change;
  if (c.done) return typeof c.inbox === 'string' ? { state: 'sent', at, answer: words, args, inbox: c.inbox } : { state: 'sent', at, answer: words, args };
  return { state: 'not-sent', answer: words, args, why: c.why, line: typeof c.line === 'string' && c.line !== '' ? c.line : null };
}

/**
 * One request at a time, and its outcome as a sentence; `packaged` from the state (true until it is read). E-APPTALK.W3:
 * while an answer sits in the inbox of a router outside the app, its file is asked about every `inboxEveryMs`
 * (router.inbox) until that router's watch reads or refuses it.
 */
export function useAction(packaged = true, inboxEveryMs = 3000): ActionView {
  const bridge = useBridge();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [subject, setSubject] = useState<string | null>(null);
  const [marks, setMarks] = useState<ReadonlyMap<string, Delivery>>(() => new Map());
  const running = useRef(false);
  const isPackaged = useRef(packaged);
  isPackaged.current = packaged;

  const run = useCallback(
    async (request: Request, opts: { answer?: { project: string; args: AnswerArgs; words: string } } = {}): Promise<Answer | null> => {
      if (running.current) return null;
      running.current = true;
      setBusy(true);
      const args = request.args as Record<string, string>;
      const answer = opts.answer;
      const mark = (d: Delivery) => {
        if (answer !== undefined) setMarks((m) => new Map(m).set(deliveryKey(answer.project, answer.args.item), d));
      };
      if (answer !== undefined) {
        // An answer's outcome is its item's delivery mark (A23): the note is cleared, so nothing says it twice.
        setSubject(null);
        setNote('');
        mark({ state: 'sending', answer: answer.words, args: answer.args });
      } else {
        setSubject(args.item ?? args.project ?? null);
        // Said while it waits, so a request that never answers shows as waiting, never as nothing.
        setNote(`Waiting for Keel to answer ${request.name}…`);
      }
      let a: Answer;
      try {
        a = (await bridge.ask(request.name, request.args as Record<string, string>)) as Answer;
      } catch (e) {
        a = { ok: false, failed: e instanceof Error ? e.message : String(e) };
      }
      try {
        if (answer !== undefined) mark(deliveryOf(a, answer.args, answer.words, new Date().toISOString()));
        else setNote(outcomeText(request, a, isPackaged.current));
      } finally {
        running.current = false;
        setBusy(false);
      }
      return a;
    },
    [bridge],
  );

  const marksNow = useRef(marks);
  marksNow.current = marks;
  const waiting = [...marks.values()].some((d) => d.state === 'sent' && d.inbox !== undefined);
  useEffect(() => {
    if (!waiting) return undefined;
    let live = true;
    let asking = false;
    const tick = async () => {
      // One round at a time: a slow answer never stacks a second round on the first.
      if (asking) return;
      asking = true;
      try {
        for (const [key, d] of marksNow.current) {
          if (d.state !== 'sent' || d.inbox === undefined) continue;
          const file = d.inbox;
          let a: Answer<InboxMark>;
          try {
            a = await ask(bridge, 'router.inbox', { project: key.slice(0, key.indexOf(' ')), file });
          } catch {
            continue;
          }
          // Every mark but waiting is final (review round 1, I5): read; refused by the watch or unread past its 30
          // minutes; gone from the inbox unread. Each one ends the asking for this answer.
          if (!live || !a.ok || a.value.state === 'waiting') continue;
          const m = a.value;
          const next: Delivery = m.state === 'read'
            ? { state: 'read', at: m.at ?? new Date().toISOString(), answer: d.answer, args: d.args }
            : { state: 'refused', answer: d.answer, args: d.args, why: m.why ?? INBOX_GONE_WHY };
          setMarks((all) => {
            const cur = all.get(key);
            return cur?.state === 'sent' && cur.inbox === file ? new Map(all).set(key, next) : all;
          });
        }
      } finally {
        asking = false;
      }
    };
    void tick();
    const timer = setInterval(() => void tick(), inboxEveryMs);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [bridge, waiting, inboxEveryMs]);

  return { busy, note, subject, run, marks };
}

export interface UnitView {
  /** The last answer for the item; null until the first. */
  answer: UnitAnswer | null;
  /** The ask's refusal or failure in words; '' once an ask succeeds. */
  error: string;
}

/** Screen 3's unit (E-APPSIGN.W2): asked when `item` is set, and again on each waiting.changed (a moved tip then says so). */
export function useUnit(item: string | null): UnitView {
  const bridge = useBridge();
  const [unit, setUnit] = useState<UnitView>({ answer: null, error: '' });
  const latest = useRef(0);

  useEffect(() => {
    if (item === null) return;
    let live = true;
    setUnit({ answer: null, error: '' });
    const refresh = async () => {
      const mine = (latest.current += 1);
      let a: Answer<UnitAnswer>;
      try {
        a = await ask(bridge, 'unit.get', { item });
      } catch (e) {
        a = { ok: false, failed: e instanceof Error ? e.message : String(e) };
      }
      if (!live || mine !== latest.current) return;
      setUnit((u) => (a.ok ? { answer: a.value, error: '' } : { answer: u.answer, error: answerText(a) }));
    };
    void refresh();
    const off = onPush(bridge, 'waiting.changed', () => void refresh());
    return () => {
      live = false;
      off();
    };
  }, [bridge, item]);

  return unit;
}

/** E-APPSIGN.W3: the runs as the main part holds them, asked on mount and on each run.changed; the newest ask wins. */
function useOwnRuns(active: boolean): Run[] {
  const bridge = useBridge();
  const [runs, setRuns] = useState<Run[]>([]);
  const latest = useRef(0);

  useEffect(() => {
    if (!active) return undefined;
    let live = true;
    const refresh = async () => {
      const mine = (latest.current += 1);
      let a: Answer<Runs>;
      try {
        a = await ask(bridge, 'run.get', {});
      } catch {
        return;
      }
      if (!live || mine !== latest.current || !a.ok) return;
      setRuns(a.value.runs);
    };
    void refresh();
    const off = onPush(bridge, 'run.changed', () => void refresh());
    return () => {
      live = false;
      off();
    };
  }, [bridge, active]);

  return runs;
}

/** One run subscription for the window (E-RUNFIX.W5): the run panel and the screens share it, so one run.changed asks run.get once. */
const RunsContext = createContext<Run[] | null>(null);

export function RunsProvider({ children }: { children: ReactNode }) {
  const runs = useOwnRuns(true);
  return createElement(RunsContext.Provider, { value: runs }, children);
}

/** The runs, shared from the nearest RunsProvider; with none, this component's own subscription. */
export function useRuns(): Run[] {
  const shared = useContext(RunsContext);
  const own = useOwnRuns(shared === null);
  return shared ?? own;
}

/** E-APPBUILD.W7: the bottom pane's shells and Attach sessions, asked on mount and on each terminal.changed; the newest ask wins. */
export function useTerminals(): Terminal[] {
  const bridge = useBridge();
  const [tabs, setTabs] = useState<Terminal[]>([]);
  const latest = useRef(0);

  useEffect(() => {
    let live = true;
    const refresh = async () => {
      const mine = (latest.current += 1);
      let a: Answer<Terminals>;
      try {
        a = await ask(bridge, 'terminal.get', {});
      } catch {
        return;
      }
      if (!live || mine !== latest.current || !a.ok) return;
      setTabs(a.value.terminals);
    };
    void refresh();
    const off = onPush(bridge, 'terminal.changed', () => void refresh());
    return () => {
      live = false;
      off();
    };
  }, [bridge]);

  return tabs;
}

/**
 * E-APPLIVE.W2: the listed project's router, asked on mount, on each state.changed, every `everyMs` and on
 * refresh(); the newest ask wins. null until the first answer; a refusal or failure keeps the last one.
 */
export function useRouter(project: string | null, everyMs = 10_000): { info: RouterInfo | null; refresh: () => void } {
  const bridge = useBridge();
  const [info, setInfo] = useState<RouterInfo | null>(null);
  const latest = useRef(0);
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => setTick((n) => n + 1), []);

  useEffect(() => {
    if (project === null) return undefined;
    let live = true;
    const read = async () => {
      const mine = (latest.current += 1);
      let a: Answer<RouterInfo>;
      try {
        a = await ask(bridge, 'router.status', { project });
      } catch {
        return;
      }
      if (!live || mine !== latest.current || !a.ok) return;
      setInfo(a.value);
    };
    void read();
    const off = onPush(bridge, 'state.changed', () => void read());
    const timer = setInterval(() => void read(), everyMs);
    return () => {
      live = false;
      off();
      clearInterval(timer);
    };
  }, [bridge, project, everyMs, tick]);

  return { info, refresh };
}

/** How long a run has run, in words: 4 s, 2 min 5 s, 1 h 3 min. */
export function elapsedText(fromIso: string, toIso: string | null, now: Date = new Date()): string {
  const to = toIso === null ? now.getTime() : Date.parse(toIso);
  const s = Math.max(0, Math.floor((to - Date.parse(fromIso)) / 1000));
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min ${s % 60} s`;
  return `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`;
}

/** Where a run stands, in one sentence, with the time it has run. */
export function runStateText(run: Run, now: Date = new Date()): string {
  const time = elapsedText(run.startedAt, run.endedAt, now);
  switch (run.state) {
    case 'running':
      return `Running for ${time}.`;
    case 'done':
      return `Ended after ${time}: exit 0.`;
    case 'failed':
      return `Ended after ${time}: exit ${run.code ?? 'by a signal'}. Read its words above.`;
    case 'stopped':
      return `Stopped after ${time}.`;
    case 'not-started':
      return 'It did not start.';
    case 'timed-out':
      return `Stopped after ${time}: it passed its time limit.`;
    case 'lost':
      return 'Lost: the app stopped during it; its output was kept.';
  }
}

/** E-APPTALK.W2 (A28): the listed project's messages to the router, as the window draws them. */
export interface MessagesView {
  /** The kept messages, oldest first; [] until the first answer. */
  list: OwnerMessage[];
  /** The text being sent, shown as Sending until the main part answers; else null. */
  sending: string | null;
  /** Why the last send kept nothing (a bad text, no listed project), or ''. */
  error: string;
  /** Send `text`; true when the main part kept it (sent or not). One send at a time. */
  send(text: string): Promise<boolean>;
}

/**
 * The messages (A28): asked when the project changes, on each state.changed and whenever `replies` changes (the
 * reply items the store holds, so a reply marks its message answered at once); the newest ask wins.
 */
export function useMessages(project: string | null, replies: string, inboxEveryMs = 3000): MessagesView {
  const bridge = useBridge();
  const [list, setList] = useState<OwnerMessage[]>([]);
  const [sending, setSending] = useState<string | null>(null);
  const [error, setError] = useState('');
  const latest = useRef(0);
  const busy = useRef(false);

  const read = useCallback(async () => {
    if (project === null) return;
    const mine = (latest.current += 1);
    let a: Answer<OwnerMessage[]>;
    try {
      a = await ask(bridge, 'router.messages', { project });
    } catch {
      return;
    }
    if (mine !== latest.current || !a.ok) return;
    setList(a.value);
  }, [bridge, project]);

  useEffect(() => {
    setList([]);
    setError('');
    if (project === null) return undefined;
    let live = true;
    const go = () => {
      if (live) void read();
    };
    go();
    const off = onPush(bridge, 'state.changed', go);
    return () => {
      live = false;
      off();
    };
  }, [bridge, project, read]);

  useEffect(() => {
    if (replies !== '') void read();
  }, [replies, read]);

  // E-APPTALK.W3: while a message sits in the inbox of a router outside the app, its file is asked about every
  // inboxEveryMs until that router's watch reads or refuses it. Epic review round 1, I2: a tick asks router.inbox
  // (one look at the file) and reads the whole list again only once a mark is final, never the store each tick.
  const waiting = list
    .filter((m) => typeof m.inbox === 'string' && (m.read ?? null) === null && (m.refused ?? null) === null)
    .map((m) => m.inbox as string)
    .join(' ');
  useEffect(() => {
    if (waiting === '' || project === null) return undefined;
    let live = true;
    let asking = false;
    const tick = async () => {
      if (asking) return;
      asking = true;
      try {
        for (const file of waiting.split(' ')) {
          let a: Answer<InboxMark>;
          try {
            a = await ask(bridge, 'router.inbox', { project, file });
          } catch {
            continue;
          }
          if (live && a.ok && a.value.state !== 'waiting') {
            await read();
            return;
          }
        }
      } finally {
        asking = false;
      }
    };
    const timer = setInterval(() => void tick(), inboxEveryMs);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [bridge, project, waiting, read, inboxEveryMs]);

  const send = useCallback(
    async (text: string): Promise<boolean> => {
      if (project === null || busy.current) return false;
      busy.current = true;
      setSending(text);
      setError('');
      let a: Answer<MessageAnswer>;
      try {
        a = await ask(bridge, 'live.message', { project, text });
      } catch (e) {
        a = { ok: false, failed: e instanceof Error ? e.message : String(e) };
      }
      busy.current = false;
      setSending(null);
      if (!a.ok) {
        setError(answerText(a));
        return false;
      }
      if (!a.value.ok) {
        setError(sentence(`Not sent: ${a.value.why}`));
        return false;
      }
      const m = a.value.message;
      latest.current += 1;
      setList((l) => [...l.filter((x) => x.id !== m.id), m]);
      return true;
    },
    [bridge, project],
  );

  return { list, sending, error, send };
}

/** E-APPHIST.W2: History's filters, as the screen holds them. */
export interface HistoryFilter {
  range: HistoryRange;
  kind: HistoryKind;
  /** The text to find; '' for none. */
  text: string;
  limit: HistoryLimit;
}

export interface HistoryListView {
  list: HistoryList | null;
  error: string;
}

/** E-APPHIST.W2: History's list for `project` by `filter`, asked on each change of either and on each waiting.changed; the newest ask wins. */
export function useHistoryList(project: string | null, filter: HistoryFilter): HistoryListView {
  const bridge = useBridge();
  const [view, setView] = useState<HistoryListView>({ list: null, error: '' });
  const latest = useRef(0);
  const { range, kind, text, limit } = filter;
  useEffect(() => {
    if (project === null) return;
    let live = true;
    const refresh = async () => {
      const mine = (latest.current += 1);
      let a: Answer<HistoryList>;
      try {
        a = await ask(bridge, 'history.list', text === '' ? { project, range, kind, limit } : { project, range, kind, text, limit });
      } catch (e) {
        a = { ok: false, failed: e instanceof Error ? e.message : String(e) };
      }
      if (!live || mine !== latest.current) return;
      setView((v) => (a.ok ? { list: a.value, error: '' } : { list: v.list, error: answerText(a) }));
    };
    void refresh();
    const off = onPush(bridge, 'waiting.changed', () => void refresh());
    return () => {
      live = false;
      off();
    };
  }, [bridge, project, range, kind, text, limit]);
  return view;
}

export interface HistoryItemView {
  item: HistoryItem | null;
  error: string;
}

/** E-APPHIST.W2: one item's History page, asked when the code changes and on each waiting.changed; the newest ask wins. */
export function useHistoryItem(project: string | null, code: string | null): HistoryItemView {
  const bridge = useBridge();
  const [view, setView] = useState<HistoryItemView>({ item: null, error: '' });
  const latest = useRef(0);
  useEffect(() => {
    if (project === null || code === null) return;
    let live = true;
    setView({ item: null, error: '' });
    const refresh = async () => {
      const mine = (latest.current += 1);
      let a: Answer<HistoryItem>;
      try {
        a = await ask(bridge, 'history.item', { project, item: code });
      } catch (e) {
        a = { ok: false, failed: e instanceof Error ? e.message : String(e) };
      }
      if (!live || mine !== latest.current) return;
      setView((v) => (a.ok ? { item: a.value, error: '' } : { item: v.item, error: answerText(a) }));
    };
    void refresh();
    const off = onPush(bridge, 'waiting.changed', () => void refresh());
    return () => {
      live = false;
      off();
    };
  }, [bridge, project, code]);
  return view;
}

export interface WindowSize {
  width: number;
  height: number;
}

/** The window's inner size in whole px, drawn again on each resize: the board's panes are held between bounds that depend on it. */
export function useWindowSize(): WindowSize {
  const [size, setSize] = useState<WindowSize>(() => ({ width: window.innerWidth, height: window.innerHeight }));
  useEffect(() => {
    const read = () => setSize((s) => (s.width === window.innerWidth && s.height === window.innerHeight ? s : { width: window.innerWidth, height: window.innerHeight }));
    read();
    window.addEventListener('resize', read);
    return () => window.removeEventListener('resize', read);
  }, []);
  return size;
}
