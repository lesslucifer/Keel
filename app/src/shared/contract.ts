// The window's wire contract: what the window may ask the main part, and what the main part may
// push to the window. Types and plain data only - no electron, no react, no import - so the main
// part, the preload, the window and W8's fake bridge all read the same table. Every name, slot and
// event here is snapshot-locked by app/test/integration/bridge.test.ts: a change here is a change
// to what the window may do.

/** The channel the preload invokes for a request ({name, args}); the main part checks each call. */
export const ASK_CHANNEL = 'keel:ask';

/** The channel the main part sends push events on ({event, payload}), to the app's window only. */
export const PUSH_CHANNEL = 'keel:push';

export const TOOL_NAMES = Object.freeze(['keel', 'git', 'claude'] as const);
export type Tool = (typeof TOOL_NAMES)[number];

/** A project's id, minted in the main part: 'p' and 8 lowercase hex digits. */
export const PROJECT_ID_SOURCE = '^p[0-9a-f]{8}$';

/** No slot value is longer than this; checked before any pattern. */
export const SLOT_CAP = 64;

/** The kinds of item on the list (W6): a work unit's result, an epic's, a plan to read, a router question, a worker waiting on the owner, a task to merge into its work unit, main not pushed, and work in motion. */
export const ITEM_KINDS = Object.freeze(['result', 'epic-result', 'plan', 'question', 'worker', 'task', 'push', 'motion'] as const);
export type ItemKind = (typeof ITEM_KINDS)[number];

/**
 * An item's id, minted in the main part: its kind, its subject (a work unit, an epic, a question id, a
 * worker's name, main, or a short hash when the name is long) and its version (a tip's first hex digits,
 * or a short hash of what the router said), so a moved tip or a new question is a new item. At most SLOT_CAP.
 */
export const ITEM_ID_SOURCE = `^(?:${ITEM_KINDS.join('|')})/[A-Za-z0-9._-]{1,41}@[0-9a-f]{7,12}$`;

/**
 * An argument slot: one of a fixed list of values, a project id, an item id, a text the owner typed into an
 * empty box (E-APPSIGN.W3: a commit message, a waiver's reason), or the 12 hex digits of a code keel showed
 * him, or (E-APPSIGN.W4) a link the owner clicked, which opens only by the link rule after its dialog, or
 * (E-APPLIVE.W3) a router item's or action's id (router-app.sh's grammar, shared/names.ts). No slot
 * takes a path, a command, a commit or a line.
 */
export type Slot = ({ readonly kind: 'enum'; readonly values: readonly string[] } | { readonly kind: 'project-id' } | { readonly kind: 'item-id' } | { readonly kind: 'typed' } | { readonly kind: 'code' } | { readonly kind: 'link' } | { readonly kind: 'live-id' } | { readonly kind: 'action-id' } | { readonly kind: 'answer' } | { readonly kind: 'message-id' } | { readonly kind: 'inbox-file' } | { readonly kind: 'worker-name' } | { readonly kind: 'sha256' } | { readonly kind: 'whole' }) & {
  /** E-APPLIVE.W3: a slot the call may leave out (an answer's choice or its text); every other slot is required. */
  readonly optional?: true;
};

/** E-APPLIVE.W3: a router item's id and an action's: shared/names.ts LIVE_ID_SOURCE and ACTION_ID_SOURCE (one grammar), checked by the bridge. */

/** The most characters a typed slot takes (the other slots: SLOT_CAP). */
export const TYPED_SLOT_CAP = 500;

/** A waiver code's shape: keel's 12 hex digits. */
export const CODE_SOURCE = '^[0-9a-f]{12}$';

const TOOL_SLOT: Slot = Object.freeze({ kind: 'enum', values: TOOL_NAMES });
const PROJECT_SLOT: Slot = Object.freeze({ kind: 'project-id' });
const ITEM_SLOT: Slot = Object.freeze({ kind: 'item-id' });
const SENT_SLOT: Slot = Object.freeze({ kind: 'enum', values: Object.freeze(['yes', 'no']) });
const TYPED_SLOT: Slot = Object.freeze({ kind: 'typed' });
const CODE_SLOT: Slot = Object.freeze({ kind: 'code' });
const LINK_SLOT: Slot = Object.freeze({ kind: 'link' });
const LIVE_SLOT: Slot = Object.freeze({ kind: 'live-id' });
const ACTION_SLOT: Slot = Object.freeze({ kind: 'action-id' });
// An answer's choice or text, or a rule commit's message (the main part checks a message by the typed rule): the
// answer rule, shared/live.ts answerTextOk (the epic review B4, I5).
const OPTIONAL_ANSWER: Slot = Object.freeze({ kind: 'answer', optional: true });
/** A link's place on its item: item/v2 holds at most 8. */
// E-APPTALK.W2: a message's text (the answer rule, required) and a kept message's id (m and digits).
const ANSWER: Slot = Object.freeze({ kind: 'answer' });
const MESSAGE_SLOT: Slot = Object.freeze({ kind: 'message-id' });
/** A kept message's id: m and 1-9 digits, the one copy (shared/live.ts MESSAGE_ID_SOURCE is this). */
export const MESSAGE_SLOT_SOURCE = '^m[0-9]{1,9}$';
/** E-APPTALK.W3: a file the app wrote into a router's inbox, <13-digit ms>-<a|m>-<8 hex>.line, the one copy. */
export const INBOX_FILE_SOURCE = '^[0-9]{13}-[amr]-[0-9a-f]{8}\\.line$';
const INBOX_FILE_SLOT: Slot = Object.freeze({ kind: 'inbox-file' });
/** E-APPRUN.W3: the sha256 of a free line as the window drew it (live.act), 64 lowercase hex. */
const SHA256_SLOT: Slot = Object.freeze({ kind: 'sha256', optional: true });
/** E-RUNFIX.W5: a whole number 0-999999999 on the wire (the run's id and a rectangle's edge), 1-9 decimal digits. */
const WHOLE_SLOT: Slot = Object.freeze({ kind: 'whole' });
const OPTIONAL_WHOLE: Slot = Object.freeze({ kind: 'whole', optional: true });
/** E-APPWORK.W2: a worker's name (shared/names.ts WORKER_NAME_SOURCE), checked by the bridge. */
const WORKER_SLOT: Slot = Object.freeze({ kind: 'worker-name' });
const LINK_INDEX: Slot = Object.freeze({ kind: 'enum', values: Object.freeze(['0', '1', '2', '3', '4', '5', '6', '7']) });

/** The most characters a link slot takes. */
export const LINK_SLOT_CAP = 2048;

/** E-APPHIST.W2, History's filters: a time range (today on the app's clock, the last 7 or 30 days, all), a kind, and how many rows a list holds. */
export const HISTORY_RANGES = Object.freeze(['today', '7d', '30d', 'all'] as const);
export type HistoryRange = (typeof HISTORY_RANGES)[number];
export const HISTORY_KINDS = Object.freeze(['all', 'items', 'answers', 'presses', 'messages'] as const);
export type HistoryKind = (typeof HISTORY_KINDS)[number];
export const HISTORY_LIMITS = Object.freeze(['100', '500', '2000'] as const);
/** How many rows History asks for at most in one read: HISTORY_LIMITS's values, never a list of its own (hooks.ts's filter; the window steps through them in window/limits.ts). */
export type HistoryLimit = (typeof HISTORY_LIMITS)[number];
/** History's caps: the related items one item's page lists of a kind, and the entries each of its timeline's sources keeps (main/history/read.ts, timeline.ts cut by them; History.tsx says so by them). */
export const RELATED_CAP = 200;
export const TIMELINE_CAP = 1000;
const HISTORY_RANGE_SLOT: Slot = Object.freeze({ kind: 'enum', values: HISTORY_RANGES });
const HISTORY_KIND_SLOT: Slot = Object.freeze({ kind: 'enum', values: HISTORY_KINDS });
const HISTORY_LIMIT_SLOT: Slot = Object.freeze({ kind: 'enum', values: HISTORY_LIMITS });

export type RequestName = 'state.get' | 'projects.add' | 'projects.remove' | 'settings.choose' | 'settings.reset' | 'alert.test' | 'waiting.get' | 'item.open' | 'item.mark' | 'item.changed' | 'unit.get' | 'unit.changes' | 'run.sign' | 'run.waive' | 'run.waive-confirm' | 'run.accept' | 'run.merge' | 'run.push' | 'run.commit' | 'run.stop' | 'run.get' | 'terminal.open' | 'terminal.project' | 'terminal.hooks' | 'terminal.handoff' | 'terminal.get' | 'terminal.dock' | 'terminal.close' | 'terminal.focus' | 'link.open' | 'router.status' | 'router.start' | 'router.stop' | 'router.stop-outside' | 'live.act' | 'live.copy' | 'live.link' | 'router.messages' | 'live.message' | 'live.copy-message' | 'router.inbox' | 'history.list' | 'history.item' | 'history.link' | 'workers.attach';

function frozenTable<V>(entries: Record<string, V>): Readonly<Record<string, V>> {
  return Object.freeze(Object.assign(Object.create(null) as Record<string, V>, entries));
}

/** The request table: each name the window may send, and its argument slots (an empty table: no arguments). */
export const REQUESTS: Readonly<Record<RequestName, Readonly<Record<string, Slot>>>> = frozenTable({
  'state.get': frozenTable<Slot>({}),
  'projects.add': frozenTable<Slot>({}),
  'projects.remove': frozenTable<Slot>({ project: PROJECT_SLOT }),
  'settings.choose': frozenTable<Slot>({ tool: TOOL_SLOT }),
  'settings.reset': frozenTable<Slot>({ tool: TOOL_SLOT }),
  'alert.test': frozenTable<Slot>({}),
  'waiting.get': frozenTable<Slot>({}),
  // W6: open an item's page (a copy of the committed docs) or its epic result in place, in the owner's browser.
  'item.open': frozenTable<Slot>({ item: ITEM_SLOT }),
  // W6: mark a plan or a question sent (yes), or back on the list (no).
  'item.mark': frozenTable<Slot>({ item: ITEM_SLOT, sent: SENT_SLOT }),
  // E-APPSIGN.W2: open an item's page as Open does, with htmldoc's ?diff=latest (What changed).
  'item.changed': frozenTable<Slot>({ item: ITEM_SLOT }),
  // W2, screen 3: one work unit read from git and keel (K1) for a result item; runs nothing that writes.
  'unit.get': frozenTable<Slot>({ item: ITEM_SLOT }),
  // W2, Code changes: write the unit's base..tip diff as an escaped, script-free page in the app's folder and open it.
  'unit.changes': frozenTable<Slot>({ item: ITEM_SLOT }),
  // E-APPSIGN.W3, the owner's commands. Each names an item (and what he typed), never a line: the main part
  // re-reads every value from git, builds the line, shows it with its folder in a macOS dialog, and runs it
  // only on his confirm. Sign off… (R1, R3) on a result to sign.
  'run.sign': frozenTable<Slot>({ item: ITEM_SLOT }),
  // The waiver steps: the reason he types (--waive-review, a preview that shows keel's code), then the code he typed (--confirm-waiver).
  'run.waive': frozenTable<Slot>({ item: ITEM_SLOT, reason: TYPED_SLOT }),
  'run.waive-confirm': frozenTable<Slot>({ item: ITEM_SLOT, reason: TYPED_SLOT, code: CODE_SLOT }),
  // Accept the waiver the review wrote, with the code he typed (--accept-waiver).
  'run.accept': frozenTable<Slot>({ item: ITEM_SLOT, code: CODE_SLOT }),
  // Merge… (R2, R4) on a signed result; Merge task… on a task.
  'run.merge': frozenTable<Slot>({ item: ITEM_SLOT }),
  // Push…: main to its upstream.
  'run.push': frozenTable<Slot>({ item: ITEM_SLOT }),
  // Commit… (R5): the rule files staged in a work unit's folder (K5), with the message he typed.
  'run.commit': frozenTable<Slot>({ item: ITEM_SLOT, message: TYPED_SLOT }),
  // Stop…: asks once, then interrupts the run's terminal as Ctrl-C would (the named run; the project's newest without one).
  'run.stop': frozenTable<Slot>({ project: PROJECT_SLOT, run: OPTIONAL_WHOLE }),
  // The runs as they stand: each one's line, folder, words so far and state.
  'run.get': frozenTable<Slot>({}),
  // E-APPSIGN.W4, the app's terminal: a window of its own, in the item's folder (git worktree list), the project's
  // main folder, or the folder of the run that needed input with its checked line typed (never run until Return).
  // E-APPBUNDLE.W5: terminal.hooks opens it in the project's folder with `keel hooks install` typed (`--force` added where another
  // tool's hooks are in the way), for a project git does not gate: the owner reads the line and presses Return himself (DEC-87).
  // The window names the item or project only; the terminal window alone sends keystrokes, to its own shell.
  'terminal.open': frozenTable<Slot>({ item: ITEM_SLOT }),
  'terminal.project': frozenTable<Slot>({ project: PROJECT_SLOT }),
  'terminal.hooks': frozenTable<Slot>({ project: PROJECT_SLOT }),
  'terminal.handoff': frozenTable<Slot>({ project: PROJECT_SLOT }),
  // E-APPBUILD.W7 (DEC-101, DEC-87 amended): the bottom pane's terminals. terminal.get lists the open shells
  // and Attach sessions (a tab, its kind, its label, whether it ended and when it opened; never a folder or a
  // line); terminal.dock shows one tab's view in the room's whole-px rectangle (height 0 hides every view; it
  // replaces run.dock); terminal.close closes a shell or Attach tab (never a run's); terminal.focus moves the
  // keyboard focus into that tab's view.
  'terminal.get': frozenTable<Slot>({}),
  'terminal.dock': frozenTable<Slot>({ tab: WHOLE_SLOT, x: WHOLE_SLOT, y: WHOLE_SLOT, width: WHOLE_SLOT, height: WHOLE_SLOT }),
  'terminal.close': frozenTable<Slot>({ tab: WHOLE_SLOT }),
  'terminal.focus': frozenTable<Slot>({ tab: WHOLE_SLOT }),
  // A link the owner clicked in the app's text: http(s) after a dialog shows its full address, the app's own pages, else nothing.
  'link.open': frozenTable<Slot>({ link: LINK_SLOT }),
  // E-APPLIVE.W2, the app's router (screen 6's Router card): its state (the run file read, the host asked,
  // routers started outside the app listed), Start (refused while any router runs), Stop and Stop the
  // outside router (each after a confirm in the main part). The owner's answer to an item goes through
  // live.act only (the join); the host checks it again against the store and builds the one line the router reads.
  'router.status': frozenTable<Slot>({ project: PROJECT_SLOT }),
  'router.start': frozenTable<Slot>({ project: PROJECT_SLOT }),
  'router.stop': frozenTable<Slot>({ project: PROJECT_SLOT }),
  'router.stop-outside': frozenTable<Slot>({ project: PROJECT_SLOT }),
  // E-APPLIVE.W3, the router's items: the window names an item and an action id, and what the owner chose or
  // typed (an answer's choice or text, a rule commit's message); the main part reads every other value from the
  // store and git at the press, and runs the action by its level after the app's floor.
  'live.act': frozenTable<Slot>({ item: LIVE_SLOT, action: ACTION_SLOT, choice: OPTIONAL_ANSWER, text: OPTIONAL_ANSWER, hash: SHA256_SLOT }),
  // E-APPTALK.W1, A23: an answer's line on the clipboard, for a router started outside the app: the main part checks
  // the answer as live.act does and builds the line itself; the window never puts its own text on the clipboard.
  'live.copy': frozenTable<Slot>({ item: LIVE_SLOT, action: ACTION_SLOT, choice: OPTIONAL_ANSWER, text: OPTIONAL_ANSWER }),
  // A link on an item, by its place: a doc at its tip through Open, a branch's diff through Code changes, a web address after its dialog.
  'live.link': frozenTable<Slot>({ item: LIVE_SLOT, index: LINK_INDEX }),
  // E-APPTALK.W2 (A28), the owner's messages to the router: the kept ones (each marked answered once its reply item
  // shows); a new one, its text by the answer rule, kept and sent as one line the host builds; and a kept one's line
  // on the clipboard for a router started outside the app, rebuilt by the main part from the kept record.
  'router.messages': frozenTable<Slot>({ project: PROJECT_SLOT }),
  'live.message': frozenTable<Slot>({ project: PROJECT_SLOT, text: ANSWER }),
  'live.copy-message': frozenTable<Slot>({ project: PROJECT_SLOT, message: MESSAGE_SLOT }),
  // E-APPTALK.W3 (DEC-90): where an answer the app wrote into the inbox of a router started outside it stands
  // (waiting, read, refused with the wait's why, or gone), by the file's name; the main part reads only that file.
  'router.inbox': frozenTable<Slot>({ project: PROJECT_SLOT, file: INBOX_FILE_SLOT }),
  // E-APPHIST.W2, History: reads only. The list (the store's items, removed ones too, and the record's answers,
  // presses and messages, newest first) by a time range, a kind, an optional text and how many rows; one item's
  // timeline and related items by its code; and one of its open-only links, opened as on Items (a doc at its tip, a
  // diff, a web address after its dialog). Nothing on History runs an action.
  'history.list': frozenTable<Slot>({ project: PROJECT_SLOT, range: HISTORY_RANGE_SLOT, kind: HISTORY_KIND_SLOT, text: OPTIONAL_ANSWER, limit: HISTORY_LIMIT_SLOT }),
  'history.item': frozenTable<Slot>({ project: PROJECT_SLOT, item: LIVE_SLOT }),
  'history.link': frozenTable<Slot>({ project: PROJECT_SLOT, item: LIVE_SLOT, index: LINK_INDEX }),
  // E-APPWORK.W2 (DEC-95), Attach on a worker: the window names the listed project and the worker only; the main part
  // reads the worker's session from the store at the press, checks it, and types claude attach <short id> (its first 8
  // hex, E-APPRUN.W1) in Keel's terminal in the main checkout, never followed by Return. The window never names a session, a line or a folder.
  'workers.attach': frozenTable<Slot>({ project: PROJECT_SLOT, name: WORKER_SLOT }),
}) as Readonly<Record<RequestName, Readonly<Record<string, Slot>>>>;

export type PushEvent = 'state.changed' | 'waiting.changed' | 'run.changed' | 'terminal.changed';

/** The push events, each with its payload's shape in words. W7 listed state.changed; W5 adds waiting.changed. */
export const PUSH_EVENTS: Readonly<Record<PushEvent, 'none'>> = frozenTable({
  // A project or a setting changed: the window calls state.get again. An event carries no data a request could not fetch.
  'state.changed': 'none',
  // What git or the router says changed, an alert was shown or clicked: the window calls waiting.get again.
  'waiting.changed': 'none',
  // E-APPSIGN.W3: a run started, said more, or ended: the window calls run.get again.
  'run.changed': 'none',
  // E-APPBUILD.W7: a shell or Attach tab opened, ended or closed: the window calls terminal.get again.
  'terminal.changed': 'none',
}) as Readonly<Record<PushEvent, 'none'>>;

/** What travels on the push channel. */
export interface PushMessage {
  readonly event: PushEvent;
  readonly payload: null;
}

// ---- Replies (types only) ----

/** Every answer to a request: its value, a refusal by the bridge (nothing ran), or a handler's failure. */
export type Answer<T = unknown> = { ok: true; value: T } | { ok: false; refused: string } | { ok: false; failed: string };

export interface LoginPathState {
  entries: string[];
  source: 'login-shell' | 'fallback';
  /** Why the fallback was taken; null for the login shell's PATH. */
  reason: string | null;
}

export interface ToolState {
  path: string | null;
  source: 'set' | 'path' | 'missing';
  /** Why the tool is not usable, or null. */
  problem: string | null;
}

export interface ProjectEntry {
  id: string;
  path: string;
  name: string;
  /** E-APPBUNDLE.W5: set while git does not run Keel's hooks in the project ("not gated: hooks not installed"); read at each state.get. */
  warning?: string;
}

/** state.get's value. */
export interface AppState {
  version: string;
  /** E-APPSIGN.W5, the owner's live check: the build this window runs, its branch and commit as Vite built it ('unknown' when git was not read). */
  build: string;
  /** W5: when a second launch last lost the single-instance lock to this Keel (HH:MM, local), or null: the window says so, not only stderr. */
  secondLaunch: string | null;
  /** W9: the packaged Keel.app (true), or the unpackaged app under pnpm start (false): macOS files their alerts under Keel or Electron. */
  packaged: boolean;
  path: LoginPathState;
  tools: Record<Tool, ToolState>;
  projects: ProjectEntry[];
}

/**
 * projects.add, projects.remove, settings.choose and settings.reset: done, or why not (nothing saved). line
 * (E-APPTALK.W1, A23): an answer refused because the router runs outside the app carries the exact line to type
 * in its terminal, "Owner (app): <item> <action>: <answer>".
 */
export type Change = { done: true; inbox?: string } | { done: false; why: string; line?: string };

/** alert.test's value. */
export type AlertOutcome = 'shown' | 'not-shown' | 'not-supported';

/** The note kinds the view reads: which tips carry a sign-off (mr), a review (cr), a gate receipt (dod). */
export const NOTE_KINDS = Object.freeze(['mr', 'cr', 'dod'] as const);
export type NoteKind = (typeof NOTE_KINDS)[number];

/** A local branch: its short name (main, epic/E-X, wu/E-X/w1), its tip, and where it stands against its upstream (no fetch). */
export interface GitBranch {
  name: string;
  tip: string;
  upstream: string | null;
  ahead: number;
  behind: number;
  /** The upstream is configured but its branch is gone. */
  gone: boolean;
  /** W6, main only: its upstream's remote as git has it (branch.main.remote): '.' for a local upstream; null when none; absent when not read. */
  remote?: string | null;
}

export interface GitWorktree {
  path: string;
  /** Its branch's short name, or null when detached or bare. */
  branch: string | null;
  tip: string | null;
}

/** A review note's verdict on a tip (cr/v1): PASS, FAIL or WAIVED and the open counts; verdict null when the note does not read as one. */
export interface Review {
  verdict: 'PASS' | 'FAIL' | 'WAIVED' | null;
  blockers: number;
  importants: number;
}

/** What git says, read with the fixed commands only. */
export interface GitFacts {
  branches: GitBranch[];
  /** Per kind, the tips of the open epics and open work units (as `merged` says) that carry a note of that kind. */
  notes: Record<NoteKind, string[]>;
  /**
   * Per target branch, the branches whose tips it holds: main, the epics it holds; each open epic, its
   * work units; each open work unit with a task, its tasks. An epic is open when main does not hold it,
   * or while it has no commit of its own and one of its work units is outside main (then it is both in
   * main's list and a key here). A work unit is open when its epic is open and does not hold it.
   */
  merged: Record<string, string[]>;
  worktrees: GitWorktree[];
  /**
   * W6: the open branches the list draws from, by the reader's one rule (reader/git.ts openSets): keel's
   * names only; an epic main does not hold (or holds while it has no commit of its own); a work unit of an
   * open epic whose read says it does not hold it; a task of an open work unit whose read says the same.
   */
  open: { epics: string[]; units: string[]; tasks: string[] };
  /** W6: per tip in notes.cr, its review note's verdict. */
  reviews: Record<string, Review>;
  /** W6: per tip the list shows (main, the open epics, work units and tasks), its commit time (ISO 8601). */
  times: Record<string, string>;
  /** Why git could not be read, or null. */
  problem: string | null;
}

/** One alert line the router wrote, as the update log's state keeps it, and whether this app has shown it. */
export interface RouterAlert {
  n: number;
  at: string;
  headline: string;
  lines: string[];
  wu: string | null;
  link: string | null;
  shown: boolean;
}

/** What the router said, folded from its update log; a key it has not written is at its default. */
export interface RouterView {
  /** The run the values belong to; null when no run could be read (every router field at its default). */
  run: string | null;
  /** The number of the last line folded in; 0 with no run. */
  n: number;
  /** Each key the router set (router, facts, wu/<id>/stage, question/<id>, worker/<name>, ...), its JSON value as written. */
  values: Record<string, unknown>;
  /** A line (any line: the watchdog writes a heartbeat each tick) within the silence limit, 15 minutes. */
  heard: boolean;
  /** The newest line's time, as the router wrote it. */
  lastAt: string | null;
  /** Why the log could not be read, or null. */
  problem: string | null;
}

/** Where a click on an alert or a keel:// link points the window: a work unit, or none (the list); seq grows per click. */
export interface Focus {
  wu: string | null;
  seq: number;
  /** E-APPLIVE.W3: the router item a click on its alert points at (the Items screen scrolls to it); absent otherwise. */
  item?: string;
}

/** Which group an item sits in: the owner acts, a worker acts, or the owner marked it sent and waits for a sign. */
export type ItemGroup = 'yours' | 'not-yours' | 'sent';

/** What Open does: a page copied from the tip, an epic result in place, a question's text in the list, or nothing. */
export type ItemOpen = 'page' | 'archive' | 'text' | 'none';

/** One item on the list (docs/local-app.html 'The hand-off'), drawn in the main part from the view's facts. */
export interface Item {
  id: string;
  kind: ItemKind;
  group: ItemGroup;
  /** The work unit it is about, or null. */
  wu: string | null;
  /** The epic it is about, or null. */
  epic: string | null;
  /** What it is, in words: "Result to sign", "Plan to read", ... */
  title: string;
  /** The branch it is about, or null. */
  branch: string | null;
  /** The tip it is about, 7 hex digits, or null. */
  tip: string | null;
  /** Since when it waits (ISO 8601), or null. */
  since: string | null;
  /** Why it waits, in one sentence. */
  why: string;
  open: ItemOpen;
  /** Mark sent applies (a plan or a question). */
  markable: boolean;
  /** The worker who acts or waits, or null. */
  worker: string | null;
  /** A line the owner may run himself, shown as text (a push, a merge, an attach), or null. Never run by the app. */
  line: string | null;
  /** A question's lines (open 'text'); else empty. */
  text: string[];
}

export interface ItemCounts {
  yours: number;
  notYours: number;
  sent: number;
}

/** waiting.get's value: the one listed project's facts, and (W6) the items drawn from them. */
export interface View {
  project: { id: string; name: string } | null;
  git: GitFacts | null;
  router: RouterView;
  /** The router's last alerts (at most 20), oldest first. */
  alerts: RouterAlert[];
  focus: Focus | null;
  /** The app macOS opens keel:// links with, or null when unknown or none. */
  scheme: string | null;
  /** When the view was last read. */
  readAt: string | null;
  /** W6: when a read last found something changed (screen 6's 'last change'), or null. */
  changedAt: string | null;
  /** W6: the list, yours first, then not yours, then sent. */
  items: Item[];
  counts: ItemCounts;
  /** E-APPLIVE.W3: the router's items, as its store holds them, checked again and placed by parent. */
  live: LiveView;
}

// ---- The router's items (E-APPLIVE.W3, E-APPHIST.W1; docs/app-contract.html, item/v2) ----

export type LiveTone = 'neutral' | 'info' | 'good' | 'warn' | 'bad';
export type LiveLevel = 'predefined' | 'normal' | 'needs-review';
export type LiveLinkTarget = { kind: 'doc'; path: string; tip: string } | { kind: 'diff'; branch: string } | { kind: 'web'; url: string };
export type LiveLink = LiveLinkTarget & { label: string };
export type LivePredefined =
  | { kind: 'sign-off'; branch: string; tip: string }
  | { kind: 'merge'; branch: string; tip: string }
  | { kind: 'rule-commit'; branch: string }
  | { kind: 'push' }
  | { kind: 'open'; link: LiveLinkTarget }
  | { kind: 'answer'; prompt: string; choices: string[]; typed: boolean }
  | { kind: 'terminal'; folder: string }
  | { kind: 'attach'; worker: string }
  | { kind: 'keel'; verb: 'check' | 'preflight' | 'verify-dod'; branch: string; tip: string; limit?: number }
  | { kind: 'run'; run: string; branch: string; tip: string };
export type LiveAction = ({ id: string; label: string; level: 'predefined' } & LivePredefined) | { id: string; label: string; level: 'normal' | 'needs-review'; line: string; folder: string; why: string; limit?: number };

/** The four types of an item (item/v2): an epic, a work unit (wu), a step of an epic, a notice about no epic. */
export type LiveType = 'epic' | 'wu' | 'step' | 'notice';

/** The fixed status list of item/v2, each with its colour (shared/live.ts LIVE_STATUS_TONES); a new status is a contract change. */
export type LiveStatus = 'planning' | 'to-read' | 'approved' | 'building' | 'in-review' | 'to-sign' | 'merged' | 'waiting' | 'blocked' | 'failed' | 'done' | 'closed';

/** One item as item/v2 has it, as the store holds it (the router's draft without its alert, which is a history event). */
export interface LiveItem {
  schema: 'item/v2';
  code: string;
  type: LiveType;
  parent?: string;
  name: string;
  description: string[];
  status: LiveStatus;
  badges: Array<{ text: string; tone: LiveTone }>;
  links: LiveLink[];
  actions: LiveAction[];
  'needs-user': boolean;
  deps?: string[];
}

/** An alert the router sent with an item put, as the store keeps it in the item's history (kind alert); seq is its change's number. */
export interface LiveAlert {
  /** The store that holds it, named by its first run: a store made again starts its seq over (review round 1, I2). */
  store: string;
  seq: number;
  at: string;
  code: string;
  headline: string;
  lines: string[];
}

/** An action as the app draws it: its level after the floor, and why the floor raised it (null: the router's level). */
export interface LiveAct {
  id: string;
  level: LiveLevel;
  raised: string | null;
  /** A sign-off whose review is not a PASS: the git item whose screen 3 holds the waiver steps; the window opens it there. */
  unit?: string;
}

/** One line of the Items screen: a checked item, or a problem line in its place; its depth under its top item. */
export interface LiveRow {
  id: string;
  depth: number;
  /** The top item this row's card belongs to (its own id at depth 0). */
  top: string;
  /** The store's number and time for it. */
  n: number;
  at: string;
  item: LiveItem | null;
  /** Why it could not be read ("An item could not be read: <id>: <why>"), or null. */
  problem: string | null;
  acts: LiveAct[];
  /** It, or something under it, waits on the owner. */
  waits: boolean;
}

/** waiting.get's live part: whether the Items screen leads, the catch-up mark, the rows in draw order. */
export interface LiveView {
  /** The store holds an item: Items takes the place of Waits on you (the sync mark alone does not: every router start sets it). */
  present: boolean;
  /** Since when the router is catching up (sync's since), or null. */
  catchingUp: string | null;
  rows: LiveRow[];
  problems: Array<{ id: string; why: string }>;
  /** How many items wait on the owner (the tab's count). */
  waiting: number;
}

export interface Replies {
  'state.get': AppState;
  'projects.add': Change;
  'projects.remove': Change;
  'settings.choose': Change;
  'settings.reset': Change;
  'alert.test': AlertOutcome;
  'waiting.get': View;
  'item.open': Change;
  'item.mark': Change;
  'item.changed': Change;
  'unit.get': UnitAnswer;
  'unit.changes': Change;
  'run.sign': Change;
  'run.waive': Change;
  'run.waive-confirm': Change;
  'run.accept': Change;
  'run.merge': Change;
  'run.push': Change;
  'run.commit': Change;
  'run.stop': Change;
  'run.get': Runs;
  'terminal.open': Change;
  'terminal.project': Change;
  'terminal.hooks': Change;
  'terminal.handoff': Change;
  'terminal.get': Terminals;
  'terminal.dock': Change;
  'terminal.close': Change;
  'terminal.focus': Change;
  'link.open': Change;
  'router.status': RouterInfo;
  'router.start': Change;
  'router.stop': Change;
  'router.stop-outside': Change;
  'live.act': Change;
  'live.copy': Change;
  'live.link': Change;
  'router.messages': OwnerMessage[];
  'live.message': MessageAnswer;
  'live.copy-message': Change;
  'router.inbox': InboxMark;
  'workers.attach': Change;
  'history.list': HistoryList;
  'history.item': HistoryItem;
  'history.link': Change;
}

// ---- History (E-APPHIST.W2) ----

/** One row of History's list: a store item (on Items or left), or one of the record's answers, presses, messages, or a router start. */
export interface HistoryRow {
  /** Unique in the list: its source and its number there. */
  key: string;
  kind: 'item' | 'answer' | 'press' | 'message' | 'run';
  /** When: an item's last change, else the event's own time. */
  at: string;
  /** The store item it names, or null (a message, a router start, a screen's press on a git item). */
  code: string | null;
  /** An item's name and status as the store holds them (plain text); null for an event. */
  name: string | null;
  status: string | null;
  /** An item taken off Items. */
  left: boolean;
  /** What happened, in one line. */
  text: string;
}

/** The filter source each row kind is listed by (main/history/filter.ts lists one per kind; History.tsx's browser-mode fake filters by this): 'run' is listed by 'runs', never by its name plus an s. */
export const HISTORY_ROW_SOURCE = Object.freeze({ item: 'items', answer: 'answers', press: 'presses', message: 'messages', run: 'runs' } as const);

/** history.list's value: the rows, newest first; more when the store or the record held more than the limit; or why nothing was read. */
export interface HistoryList {
  rows: HistoryRow[];
  more: boolean;
  problem: string | null;
}

/** One line of an item's timeline. */
export type TimelineKind = 'came' | 'back' | 'left' | 'changed' | 'note' | 'alert' | 'worker' | 'answer' | 'press';
export interface TimelineEntry {
  at: string;
  kind: TimelineKind;
  /** Who: router, watchdog, worker:<name>, you; null when the store does not say. */
  by: string | null;
  text: string;
  /** More lines under it (a change's fields, an alert's lines). */
  lines: string[];
}

/** An item related to the one shown: its parent path (top first), its children, the parts it depends on and those that depend on it. */
export interface RelatedItem {
  code: string;
  name: string;
  status: string;
  left: boolean;
  how: 'parent' | 'child' | 'depends on' | 'needed by';
}

/** history.item's value: the item as the store holds it now, its timeline (oldest first) and related items; found false with why when there is none. */
export interface HistoryItem {
  found: boolean;
  why: string | null;
  code: string;
  type: string;
  name: string;
  status: string;
  description: string[];
  badges: Array<{ text: string; tone: string }>;
  /** Its links when the item reads (each opens by its place through history.link); none when it does not. */
  links: LiveLink[];
  /** Its actions' labels, as text: nothing on History runs one. */
  actions: string[];
  /** Null when the app's item check reads it; else why not (it is then shown as plain text, never hidden). */
  unreadable: string | null;
  created: string | null;
  left: string | null;
  timeline: TimelineEntry[];
  related: RelatedItem[];
  /** For a reply-m<n> item: the message it answers, when the record keeps it. */
  message: OwnerMessage | null;
  /** The timeline was cut at its cap. */
  cut: boolean;
  /** The related items were cut at their cap, of a kind (review round 1, I2). */
  relatedCut: boolean;
  /** Why the app's record (his answers, presses, the message a reply answers) could not be read, or null (review round 1, I5). */
  problem: string | null;
}

// ---- The owner's commands (E-APPSIGN.W3) ----

/** What a run is: a sign-off (with its waiver step), a merge, a task's merge, a push, a rule-file commit; or a keel check, a run entry, a free line (E-APPRUN.W3). */
export type RunKind = 'sign' | 'waive' | 'waive-confirm' | 'accept' | 'merge' | 'push' | 'commit' | 'keel' | 'run' | 'line';

/** Where a run stands: running; ended by itself with exit 0 or not; stopped by the owner; never started; past its limit; lost to a crash (E-APPRUN.W3). */
export type RunState = 'running' | 'done' | 'failed' | 'stopped' | 'not-started' | 'timed-out' | 'lost';

/** One run, as the window draws it under its item. */
export interface Run {
  /** Its run terminal's id (E-APPRUN.W3): the number its view goes by. */
  id?: string;
  project: string;
  /** The item it was started from, as its id was then; its router item code or action id (E-APPRUN.W3); and its branch. */
  item: string;
  action?: string;
  branch: string | null;
  kind: RunKind;
  /** The output file under the main checkout's .router/out/ (E-APPRUN.W3). */
  outputPath?: string;
  /** The full line the owner confirmed, quoted as a shell would read it, and its folder. */
  line: string;
  folder: string;
  startedAt: string;
  endedAt: string | null;
  state: RunState;
  code: number | null;
  /** keel's or git's words, as they arrived: the last characters only (run.ts RUN_VIEW_CAP). */
  output: string;
  /** Earlier words were left out of `output`. */
  cut: boolean;
  /** What the run left, in one sentence: git mid-merge, a run that needs input and its line for a terminal; '' when nothing. */
  note: string;
  /** The run needed input a button's run cannot give: its same line is offered in a terminal (E-APPSIGN.W4). */
  needsInput: boolean;
  /** E-RUNFIX.W5: its run view is open (the panel draws a tab for it); absent means not dockable. */
  view?: boolean;
  /**
   * E-APPBUILD.W9: the router item's action it was pressed on, as codes (shared/run.ts itemRunCode and runCode), when
   * that is not its own item: a sign-off, merge or rule commit runs on the git item, and its button finds it by this.
   */
  from?: RunFrom;
}

/** A router item's action a run was pressed on, as the run's codes. */
export interface RunFrom {
  item: string;
  action: string;
}

/** run.get's value: the listed project's run (its newest), if any. */
export interface Runs {
  runs: Run[];
}

// ---- The bottom pane's terminals (E-APPBUILD.W7) ----

/**
 * One open terminal of the bottom pane that the main part holds: a shell or an Attach, its own view inside the
 * main window over its own pty. Its number is the tab's, and its view's contents id; the window never learns a
 * folder or a line (DEC-87).
 */
export interface Terminal {
  tab: number;
  kind: 'shell' | 'attach';
  /** Shell and the folder's last name (a second shell there numbered), or Attach and the worker. */
  label: string;
  /** Its program ended: its view keeps its last words until Close. */
  ended: boolean;
  /** When it opened (ISO 8601), for the tabs' order. */
  opened: string;
}

/** terminal.get's value: the open shells and Attach sessions, in the order they opened. */
export interface Terminals {
  terminals: Terminal[];
}

// ---- Screen 3, one work unit (E-APPSIGN.W2) ----

/** A gate check's verdict as keel's dod-checks/v1 gives it (K1). */
export type CheckVerdict = 'green' | 'red' | 'waived' | 'exempt';

/** One gate check, a badge on screen 3: keel's id and name, its verdict, each failure with keel's fix line, its waivers. */
export interface UnitCheck {
  id: string;
  name: string;
  verdict: CheckVerdict;
  failures: Array<{ what: string; fix: string }>;
  waivers: string[];
}

/** The gate on the unit's tip, as keel judged it (K1), or why it could not be read. */
export interface UnitGate {
  verdict: CheckVerdict | null;
  checks: UnitCheck[];
  /** Why keel's read gave no checks, or null. */
  problem: string | null;
}

/** One commit of the unit: its short id, committer time and subject. */
export interface UnitCommit {
  hash: string;
  at: string;
  subject: string;
}

/** A review round: the commits whose subject names that round. */
export interface UnitRound {
  n: number;
  commits: UnitCommit[];
}

/** One changed path: git's status letter (A, M, D, R, C, T) and the path (a rename: from -> to). */
export interface UnitFile {
  status: string;
  path: string;
}

/** unit.get's value for a result item. */
export interface Unit {
  item: Item;
  /** The full tip, its base (where it leaves its epic) and the epic branch. */
  tip: string;
  base: string;
  target: string;
  gate: UnitGate;
  /** The tip's review note, as the list read it; null with none. */
  review: Review | null;
  /** The unit's commits outside any review round, newest first. */
  history: UnitCommit[];
  /** Its review rounds, newest first, each folded on the screen. */
  rounds: UnitRound[];
  /** The changed docs (under docs/). */
  docs: UnitFile[];
  /** How many paths changed in all. */
  files: number;
}

/** unit.get's answer: the unit, or why not (an unknown or moved item, git unread). */
export type UnitAnswer = { found: true; unit: Unit } | { found: false; why: string };

// ---- The app's router (E-APPLIVE.W2) ----

/** A router started outside the app: its pid and start time as ps printed them. */
export interface OutsideRouter {
  pid: number;
  started: string;
}

/** router.status's value: the app's router as its run file and host say, and routers started outside the app. */
/**
 * problem (E-APPTALK.W1, A24): what claude wrote to its error output as it started - while it runs and has written
 * no output line yet, or when it ended by itself in its first 30 s; absent or null for none. inbox (E-APPTALK.W3):
 * with a router outside the app listed, whether its inbox watch listens (router/inbox.ts inboxArmed); absent: no.
 */
export type RouterInfo =
  | { state: 'not-running'; outside: OutsideRouter[]; inbox?: boolean }
  | { state: 'running'; since: string; session: string | null; outside: OutsideRouter[]; problem?: string | null }
  | { state: 'lost'; since: string; why: string; outside: OutsideRouter[] }
  | { state: 'stopped'; at: string; code: number | null; signal: string | null; outside: OutsideRouter[]; problem?: string | null; inbox?: boolean };

// ---- The owner's messages (E-APPTALK.W2, A28) ----

/**
 * One message the owner sent the router, as the main part keeps it (E-APPHIST.W2: the project's record,
 * <app folder>/router/<key>/app.db, every one; Items shows the last 50): its id (m and digits), when he sent it, his text; sent, the time the app's router took it, or null with
 * why (and, for a router started outside the app, the exact line to type there); answered, when the app first saw
 * the router's reply item reply-<id>, or null.
 */
export interface OwnerMessage {
  id: string;
  at: string;
  text: string;
  sent: string | null;
  why: string | null;
  /** A router started outside the app: the line to type in its terminal, "Owner (app): message <id>: <text>"; else null. */
  line: string | null;
  answered: string | null;
  /** E-APPTALK.W3: the file the app wrote into the inbox of a router started outside it, or null (absent in a file W2 wrote). */
  inbox?: string | null;
  /** E-APPTALK.W3: when that router's inbox watch took it (the file's move to read/), or null. */
  read?: string | null;
  /** E-APPTALK.W3: why that router's inbox check refused it, or null. */
  refused?: string | null;
}

/** E-APPTALK.W3: why a file no inbox watch took within its 30 minutes reads Not read (the wait would refuse it too). */
export const INBOX_UNREAD_WHY = 'no inbox watch read it within 30 minutes: send it again';
/** E-APPTALK.W3: why a file that left the inbox unread (trimmed, removed, or never there) reads Not read. */
export const INBOX_GONE_WHY = "it left your router's inbox unread: send it again";

/**
 * E-APPTALK.W3 (DEC-90): where a file the app wrote into a router's inbox stands: waiting for the router's watch,
 * read (at its move to read/), refused (with the wait's why, or because no watch took it within its 30 minutes),
 * or gone (trimmed, or never there). Every state but waiting is final; why is set for refused and gone.
 */
export interface InboxMark {
  file: string;
  state: 'waiting' | 'read' | 'refused' | 'gone';
  at: string | null;
  why: string | null;
}

/** live.message's value: the kept message (sent or not), or why nothing was kept (a bad text, no listed project). */
export type MessageAnswer = { ok: true; message: OwnerMessage } | { ok: false; why: string };
