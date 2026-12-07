// The twelve requests' handlers: everything the shell does for the window except Electron itself. The
// shell hands in its parts (the app folder, the PATH it read at start, its two dialogs, its test
// alert and its push); the handlers read and write only the app folder, run git only through the
// fixed commands, and run their reads and writes one at a time, so two changes never interleave.
// Nothing slow holds that queue: neither an open dialog nor a project's git checks (state.get, a
// reload's, answers meanwhile). The reads before them and the checks and write after them each
// queue on their own, and the dialog flows take turns in a queue of their own. The dispatcher (bridge.ts) checks every call before a handler runs and passes
// every string in the answer through plain().

import { rm } from 'node:fs/promises';
import path from 'node:path';
import { TOOL_NAMES, type AlertOutcome, type HistoryItem, type HistoryKind, type HistoryList, type HistoryRange, type AppState, type Change, type InboxMark, type Item, type LoginPathState, type MessageAnswer, type OwnerMessage, type PushEvent, type RouterInfo, type RunKind, type Runs, type Terminals, type Tool, type UnitAnswer, type View } from '../shared/contract.ts';
import type { Handlers } from './bridge.ts';
import { loadSettings, chooseTool, resetTool } from './settings.ts';
import { loadProjects, saveProject, removeProject, fullWhy, MAX_PROJECTS } from './projects.ts';
import { hooksState, setupProject, NOT_GATED } from './setup.ts';
import type { Confirm } from './run/run.ts';
import { toolState, toolStates } from './tools.ts';
import type { ViewReaderParts } from './reader/view.ts';

/** What the Electron shell hands the handlers. */
/** Runs `f` in the Opens' queue (one copy or page write under the app folder at a time). */
export type InOpens = <T>(f: () => Promise<T>) => Promise<T>;

export interface Parts {
  /** The app's own folder (Electron's userData). */
  appDir: string;
  version: string;
  /** W5: the build id (branch @ commit) Vite wrote into the main part. */
  build: string;
  /** W5: when a second launch last quit in favour of this one (HH:MM), or null. */
  secondLaunch: () => string | null;
  /** Whether the app is packaged (Electron's app.isPackaged): state.get passes it on to the window. */
  packaged: boolean;
  /** The PATH read once at start: git runs with it and unset tools are looked up on it. */
  loginPath: LoginPathState;
  /** E-APPBUNDLE.W5: the keels tried before the login PATH's when none is set in Keel (keel-folder.ts keelCandidates). */
  keelFirst?: readonly string[];
  /** Where git takes HOME, USER, LOGNAME, LANG and TMPDIR from; the app's own environment when unset. */
  env?: Record<string, string | undefined>;
  /** The main part's folder dialog: an absolute path, or null when cancelled. */
  chooseFolder(): Promise<string | null>;
  /** E-APPBUNDLE.W5: the native confirm that shows a folder and the whole line before keel runs in a project (index.ts confirmRun). */
  confirm(c: Confirm): Promise<boolean>;
  /** E-APPBUNDLE.W5: a native message carrying keel's own words, one OK button. */
  inform(title: string, text: string): Promise<void>;
  /** E-APPBUNDLE.W5: open the app's terminal in the listed project's folder with `keel hooks install` typed (`--force` added when another tool's hooks are in the way), never run. */
  terminalHooks(project: string, force: boolean): Promise<Change>;
  /** The main part's file dialog for `tool`: an absolute path, or null when cancelled. */
  chooseFile(tool: Tool): Promise<string | null>;
  /** One test notification, and what became of it. */
  testAlert(): Promise<AlertOutcome>;
  /** Push an event to the app's window (bridge.ts's pusher). */
  push(event: PushEvent): void;
  /** The reader's view as it stands (reader/view.ts); reading it runs nothing. */
  view(): View;
  /** W6: open an item's page or epic result in the owner's browser (open/open.ts); the item is one `view` lists, and `view` is the one to open it by. */
  open(item: Item, view: View, diff?: boolean): Promise<Change>;
  /** E-APPSIGN.W2: read one work unit for screen 3 (unit/unit.ts readUnit), as `view` lists the item. */
  unit(item: Item, view: View): Promise<UnitAnswer>;
  /** W2: write and open the unit's code-changes page (unit/unit.ts writeChanges). */
  changes(item: Item, view: View): Promise<Change>;
  /** W6: the focus count waiting.get handed the window's page (alerts.ts Focus.read). */
  seen?(seq: number): void;
  /** W6: mark a markable item sent, or not (items/sent.ts): the write only, run in the queue. */
  mark(item: Item, sent: boolean): Promise<Change>;
  /** Read the view again now (the watcher's kick), after a mark: slow (git), so never run in the queue (epic review round 1, index.ts:266). */
  reread?(): Promise<void>;
  /** E-APPSIGN.W3: check, confirm and start one of the owner's commands on an item `view` lists (run/run.ts Runs.start). */
  run(kind: RunKind, item: Item, view: View, typed: { reason?: string; code?: string; message?: string }): Promise<Change>;
  /** W3: Stop… the run's terminal after one confirm (the named run, else the project's newest). */
  stop(project: string, run?: string): Promise<Change>;
  /** W3: the runs as they stand. */
  runs(): Runs;
  /** E-APPBUILD.W7: the bottom pane's open shells and Attach sessions (terminal.get). */
  terminals(): Terminals;
  /** W7: show one tab's view in the pane's whole-px rectangle; height 0 hides every view. */
  terminalDock(tab: number, rect: { x: number; y: number; width: number; height: number }): Change | Promise<Change>;
  /** W7: Close on a shell or Attach tab; a run's tab is refused. */
  terminalClose(tab: number): Change | Promise<Change>;
  /** W7: move the keyboard focus into that tab's view. */
  terminalFocus(tab: number): Change | Promise<Change>;
  /** E-APPSIGN.W4: open the app's terminal window in the item's folder (an item `view` lists). */
  terminal(item: Item, view: View): Promise<Change>;
  /** W4: open the app's terminal window in the listed project's main folder. */
  terminalProject(project: string): Promise<Change>;
  /** W4: open the app's terminal window in the folder of the project's run that needed input, its checked line typed. */
  handoff(project: string): Promise<Change>;
  /** W4: a link the owner clicked in the app's text, by the link rule (terminal/links.ts), after its dialog. */
  link(link: string): Promise<Change>;
  /** E-APPLIVE.W2: the app's router for a project's main checkout (router/app.ts RouterApp). */
  router: RouterParts;
  /** E-APPTALK.W1, A25: arm the watcher's folders again (watch.ts rearm), called while a router runs. */
  rearm?: () => void;
  /**
   * E-APPLIVE.W3: a press on a router item's action (live/act.ts act): read from the store and git at the press.
   * `inOpens` runs a doc or diff open in the Opens' queue (the epic review, I1): it copies and writes under the
   * app folder as Open does, so it never races item.open, unit.changes or a project's removal.
   */
  liveAct(args: { item: string; action: string; choice?: string; text?: string; hash?: string }, inOpens: InOpens): Promise<Change>;
  /** W3: a press on a router item's link (live/act.ts openLink), its open in the Opens' queue (I1). */
  liveLink(args: { item: string; index: string }, inOpens: InOpens): Promise<Change>;
  /** E-APPTALK.W1, A23: an answer's line on the clipboard (live/act.ts copyAnswer), checked as live.act checks it. */
  liveCopy(args: { item: string; action: string; choice?: string; text?: string }): Promise<Change>;
  /** E-APPHIST.W2: History's reads (history/read.ts), each given the listed project's main checkout; absent: none. */
  history?: HistoryParts;
  /** E-APPWORK.W2 (DEC-95): Attach on a worker of the listed project (live/act.ts attachWorker), its session read now. */
  attachWorker(name: string): Promise<Change>;
}

/** What History's requests need (E-APPHIST.W2): reads only, but for a link's open. */
export interface HistoryParts {
  list(checkout: string, f: { range: HistoryRange; kind: HistoryKind; text: string | null; limit: number }): Promise<HistoryList>;
  item(checkout: string, code: string): Promise<HistoryItem>;
  /** An item's open-only link, read from the store now and opened as on Items; a doc or a diff in the Opens' queue. */
  link(checkout: string, code: string, index: number, inOpens: InOpens): Promise<Change>;
}

/** What the router requests need (router/app.ts RouterApp), each given the listed project's main checkout. */
export interface RouterParts {
  status(checkout: string): Promise<RouterInfo>;
  start(checkout: string): Promise<Change>;
  stop(checkout: string): Promise<Change>;
  stopOutside(checkout: string): Promise<Change>;
  /** E-APPTALK.W2 (A28): the kept messages, a new one sent, a kept one's line on the clipboard (router/app.ts). */
  messages(checkout: string): Promise<OwnerMessage[]>;
  message(checkout: string, text: string): Promise<MessageAnswer>;
  copyMessage(checkout: string, id: string): Promise<Change>;
  /** E-APPTALK.W3 (DEC-90): where a file the app wrote into a router's inbox stands (router/inbox.ts). */
  inboxMark(checkout: string, file: string): Promise<InboxMark>;
}

/** A queue: each job starts once the one before it has settled, passed or failed. */
export function serial(): <T>(job: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(job: () => Promise<T>): Promise<T> => {
    const next = tail.then(job, job);
    tail = next.catch(() => undefined);
    return next;
  };
}

const DONE: Change = Object.freeze({ done: true });
const notDone = (why: string): Change => ({ done: false, why });

/** Why an item id the window sent is not one it may act on now, or the item. A moved tip is a new id, so an old click finds nothing. */
export function listed(view: View, id: string): Item | string {
  return view.items.find((i) => i.id === id) ?? 'that item has left the list or moved on: the list shows it as it is now';
}

/** The set tools' folders: what the PATH's fallback adds to the system PATH. */
function toolDirs(tools: Partial<Record<Tool, string>>): string[] {
  return TOOL_NAMES.map((t) => tools[t]).filter((x): x is string => x !== undefined).map((x) => path.dirname(x));
}

/** At start: load the settings, then read the PATH, handing it the set tools' folders for its fallback. */
export async function prepare(appDir: string, readPath: (toolDirs: readonly string[]) => Promise<LoginPathState>): Promise<LoginPathState> {
  const s = await loadSettings(appDir);
  return readPath(toolDirs(s.value.tools));
}

/** What the view reader needs from the app's folder: the listed project, the usable git, and git's run options. */
export function readerParts(p: Pick<Parts, 'appDir' | 'loginPath' | 'env'>): ViewReaderParts {
  return {
    project: async () => (await loadProjects(p.appDir)).value.projects[0] ?? null,
    git: async () => {
      const settings = (await loadSettings(p.appDir)).value;
      const projects = (await loadProjects(p.appDir)).value.projects;
      const git = await toolState('git', settings, p.loginPath.entries, projects.map((x) => x.path));
      return git.problem === null ? git.path : null;
    },
    runOptions: { path: p.loginPath.entries, ...(p.env === undefined ? {} : { source: p.env }) },
  };
}

/** The usable keel (set in Keel, or found on the PATH), or null: Open asks it each data file's roles (keel doc-roles; W12 review round 1, owner ruling 2026-11-23). */
export function keelOf(p: Pick<Parts, 'appDir' | 'loginPath' | 'keelFirst'>): () => Promise<string | null> {
  return async () => {
    const settings = (await loadSettings(p.appDir)).value;
    const projects = (await loadProjects(p.appDir)).value.projects;
    const keel = await toolState('keel', settings, p.loginPath.entries, projects.map((x) => x.path), p.keelFirst ?? []);
    return keel.problem === null ? keel.path : null;
  };
}

/** The handlers the dispatcher runs once a call has passed its checks. */
export function makeHandlers(parts: Parts): Handlers {
  const { appDir } = parts;
  const queue = serial();
  // One dialog flow at a time, outside `queue`: a dialog may stay open as long as the owner likes.
  const dialogs = serial();
  // One Open at a time (review round 1, handlers.ts:167): a copy of a tip is made once, never by two at once; outside `queue`, so a copy holds up no setting.
  const opens = serial();
  const changed = () => parts.push('state.changed');
  const runOpts = () => ({ path: parts.loginPath.entries, ...(parts.env === undefined ? {} : { source: parts.env }) });

  function runOn(kind: RunKind, args: Record<string, string>): Promise<Change> {
    return dialogs(async (): Promise<Change> => {
      const view = parts.view();
      const item = listed(view, args.item as string);
      if (typeof item === 'string') return notDone(item);
      const typed: { reason?: string; code?: string; message?: string } = {};
      if (args.reason !== undefined) typed.reason = args.reason;
      if (args.code !== undefined) typed.code = args.code;
      if (args.message !== undefined) typed.message = args.message;
      return parts.run(kind, item, view, typed);
    });
  }

  /** The listed project's main checkout, or why not. */
  async function checkoutOf(project: string): Promise<string | Change> {
    const p = (await loadProjects(appDir)).value.projects.find((x) => x.id === project);
    return p === undefined ? notDone('that project is not the listed one') : p.path;
  }
  /** A router change on the listed project, in the dialogs' queue (Stop asks first; one at a time). */
  function onRouter(project: string, act: (checkout: string) => Promise<Change>): Promise<Change> {
    return dialogs(async (): Promise<Change> => {
      const c = await checkoutOf(project);
      if (typeof c !== 'string') return c;
      const r = await act(c);
      changed();
      return r;
    });
  }

  async function read() {
    const settings = (await loadSettings(appDir)).value;
    const projects = (await loadProjects(appDir)).value.projects;
    const tools = await toolStates(settings, parts.loginPath.entries, projects.map((p) => p.path), parts.keelFirst ?? []);
    return { projects, tools };
  }

  /** The usable git of a read, or null. */
  const gitOf = (tools: Awaited<ReturnType<typeof read>>['tools']): string | null => (tools.git.problem === null ? tools.git.path : null);

  /**
   * E-APPBUNDLE.W5: a project whose git does not run Keel's hooks is shown as not gated, read at each state.get so installing them
   * clears the mark. Outside `queue`: each read spawns git (up to its timeout), and nothing slow may hold the queue.
   */
  async function markNotGated(projects: AppState['projects'], git: string | null): Promise<AppState['projects']> {
    if (git === null) return projects;
    return Promise.all(
      projects.map(async (p) => {
        const state = await hooksState(p.path, git, runOpts());
        return state === 'other' || state === 'unset' ? { ...p, warning: NOT_GATED } : p;
      }),
    );
  }

  return {
    'state.get': async (): Promise<AppState> => {
      const { projects, tools } = await queue(read);
      const listed = await markNotGated(projects, gitOf(tools));
      return { version: parts.version, build: parts.build, secondLaunch: parts.secondLaunch(), packaged: parts.packaged, path: parts.loginPath, tools, projects: listed };
    },

    // Refused before the dialog when the list is full or git is unusable: the owner picks nothing for nothing.
    // After the dialog, git is read again (a setting may have changed while it was open); the folder's git
    // checks run outside the queue (each may take up to git's timeout); saveProject checks the list again.
    'projects.add': () =>
      dialogs(async (): Promise<Change> => {
        const usableGit = async (): Promise<Change | string> => {
          const settings = (await loadSettings(appDir)).value;
          const projects = (await loadProjects(appDir)).value.projects;
          if (projects.length >= MAX_PROJECTS) return notDone(fullWhy({ version: 1, projects }));
          const git = await toolState('git', settings, parts.loginPath.entries, projects.map((p) => p.path));
          return git.path === null || git.problem !== null ? notDone('git was not found: choose it in the settings first') : git.path;
        };
        const before = await queue(usableGit);
        if (typeof before !== 'string') return before;
        const folder = await parts.chooseFolder();
        if (folder === null) return notDone('cancelled');
        const git = await queue(usableGit);
        if (typeof git !== 'string') return git;
        // E-APPBUNDLE.W5: one setup step (keel init, keel hooks install) after the owner's confirm, then the same checks as before.
        const keel = await keelOf({ appDir, loginPath: parts.loginPath, ...(parts.keelFirst === undefined ? {} : { keelFirst: parts.keelFirst }) })();
        const c = await setupProject(folder, { git, keel, opts: runOpts(), confirm: parts.confirm, inform: parts.inform });
        if (!c.ok) return notDone(c.why);
        return queue(async (): Promise<Change> => {
          const r = await saveProject(appDir, c.path, changed);
          return r.ok ? DONE : notDone(r.why);
        });
      }),

    'projects.remove': async (args): Promise<Change> => {
      const r = await queue(() => removeProject(appDir, args.project as string, changed));
      if (!r.ok) return notDone(r.why);
      // W6 (review round 1, open.ts:78): its copies of committed docs go with it, through the Opens' queue so an
      // Open in flight finishes first (round 2, handlers.ts:143), and outside `queue`, which nothing slow may hold
      // (round 3, handlers.ts:144). The id passed the project-id slot.
      await opens(async () => {
        await rm(path.join(appDir, 'open', args.project as string), { recursive: true, force: true });
        // E-APPSIGN.W2: its code-changes pages go with it.
        await rm(path.join(appDir, 'changes', args.project as string), { recursive: true, force: true });
      });
      return DONE;
    },

    'settings.choose': (args) =>
      dialogs(async (): Promise<Change> => {
        const tool = args.tool as Tool;
        const file = await parts.chooseFile(tool);
        if (file === null) return notDone('cancelled');
        return queue(async (): Promise<Change> => {
          // Only the listed projects' paths are needed: the tool check refuses a tool inside one.
          const projects = (await loadProjects(appDir)).value.projects;
          const r = await chooseTool(appDir, tool, file, projects.map((p) => p.path), changed);
          return r.ok ? DONE : notDone(r.why);
        });
      }),

    'settings.reset': (args) =>
      queue(async (): Promise<Change> => {
        await resetTool(appDir, args.tool as Tool, changed);
        return DONE;
      }),

    // Not queued: it touches no file, and a change need not wait 5 s behind an unseen alert.
    'alert.test': () => parts.testAlert(),

    // Not queued: the reader holds the view in memory; asking for it reads no file and runs no git.
    'waiting.get': () => {
      const view = parts.view();
      // The page acts on the focus it is handed: a reload or a new window later drops only that one (round 3, alerts.ts:152).
      if (view.focus !== null) parts.seen?.(view.focus.seq);
      return view;
    },

    // W6. In its own queue: it reads git and writes only under the app folder's open/, apart from the files `queue` guards.
    'item.open': (args) =>
      opens(async (): Promise<Change> => {
        const view = parts.view();
        const item = listed(view, args.item as string);
        if (typeof item === 'string') return notDone(item);
        if (item.open === 'text') return notDone('a question shows its text in the list itself');
        if (item.open === 'none') return notDone('this item has nothing to open');
        return parts.open(item, view);
      }),

    // E-APPSIGN.W2, What changed: Open with htmldoc's ?diff=latest, in the Opens' queue.
    'item.changed': (args) =>
      opens(async (): Promise<Change> => {
        const view = parts.view();
        const item = listed(view, args.item as string);
        if (typeof item === 'string') return notDone(item);
        if (item.open !== 'page' && item.open !== 'archive') return notDone('this item has no page to show the changes of');
        return parts.open(item, view, true);
      }),

    // W2, screen 3: a read only (git and keel's K1, which writes nothing); not queued, it touches no app file.
    'unit.get': async (args): Promise<UnitAnswer> => {
      const view = parts.view();
      const item = listed(view, args.item as string);
      if (typeof item === 'string') return { found: false, why: item };
      return parts.unit(item, view);
    },

    // W2, Code changes: writes only under the app folder's changes/, in the Opens' queue so two never write at once.
    'unit.changes': (args) =>
      opens(async (): Promise<Change> => {
        const view = parts.view();
        const item = listed(view, args.item as string);
        if (typeof item === 'string') return notDone(item);
        return parts.changes(item, view);
      }),

    // E-APPSIGN.W3, the owner's commands: each in the dialogs' queue (one confirm at a time), outside `queue`
    // (a run's checks read git; the run itself goes on after the answer). The item must be listed now.
    'run.sign': (args) => runOn('sign', args),
    'run.waive': (args) => runOn('waive', args),
    'run.waive-confirm': (args) => runOn('waive-confirm', args),
    'run.accept': (args) => runOn('accept', args),
    'run.merge': (args) => runOn('merge', args),
    'run.push': (args) => runOn('push', args),
    'run.commit': (args) => runOn('commit', args),
    'run.stop': (args) => dialogs(() => parts.stop(args.project as string, args.run)),
    // Not queued: the runs are held in memory.
    'run.get': () => parts.runs(),

    // E-APPBUILD.W7, the bottom pane's terminals: the tabs in memory, the dock's one view, a close and a focus.
    'terminal.get': () => parts.terminals(),
    'terminal.dock': (args) => parts.terminalDock(Number(args.tab), { x: Number(args.x), y: Number(args.y), width: Number(args.width), height: Number(args.height) }),
    'terminal.close': (args) => parts.terminalClose(Number(args.tab)),
    'terminal.focus': (args) => parts.terminalFocus(Number(args.tab)),

    // E-APPSIGN.W4, the app's terminal and links: the window names an item or a project; the main part finds the folder.
    'terminal.open': async (args): Promise<Change> => {
      const view = parts.view();
      const item = listed(view, args.item as string);
      if (typeof item === 'string') return notDone(item);
      return parts.terminal(item, view);
    },
    'terminal.project': (args) => parts.terminalProject(args.project as string),
    // The line is the state's, read now: --force only where another tool's hooks are in the way (a plain install refuses those).
    'terminal.hooks': async (args): Promise<Change> => {
      const { projects, tools } = await queue(read);
      const project = projects.find((p) => p.id === args.project);
      const git = gitOf(tools);
      if (project === undefined) return notDone('that project is not the listed one');
      if (git === null) return notDone('git was not found: choose it in the settings first');
      const state = await hooksState(project.path, git, runOpts());
      if (state === 'keel') return notDone('Keel\'s hooks are already installed here');
      if (state === 'unknown') return notDone('git did not say whose hooks run here');
      return parts.terminalHooks(project.id, state === 'other');
    },
    // Review round 1 nit (handlers.ts:288): only the listed project's hand-off, as terminal.project in index.ts.
    'terminal.handoff': async (args): Promise<Change> => (parts.view().project?.id === args.project ? parts.handoff(args.project as string) : notDone('that project is not the listed one')),
    // In the dialogs' queue: one dialog at a time.
    'link.open': (args) => dialogs(() => parts.link(args.link as string)),
    // E-APPLIVE.W3: a press on a router item, in the dialogs' queue (a confirm, the review dialog or a link's may
    // open); a predefined action calls today's run path from inside it, never through runOn's queue again.
    'live.act': (args) =>
      dialogs(() => {
        const a: { item: string; action: string; choice?: string; text?: string; hash?: string } = { item: args.item as string, action: args.action as string };
        if (args.choice !== undefined) a.choice = args.choice;
        if (args.text !== undefined) a.text = args.text;
        if (args.hash !== undefined) a.hash = args.hash;
        return parts.liveAct(a, opens);
      }),
    'live.link': (args) => dialogs(() => parts.liveLink({ item: args.item as string, index: args.index as string }, opens)),
    // E-APPTALK.W1, A23: the line for a router started outside the app, built here and put on the clipboard; no dialog.
    'live.copy': (args) => {
      const a: { item: string; action: string; choice?: string; text?: string } = { item: args.item as string, action: args.action as string };
      if (args.choice !== undefined) a.choice = args.choice;
      if (args.text !== undefined) a.text = args.text;
      return parts.liveCopy(a);
    },

    // E-APPLIVE.W2, the app's router: not queued for a status (a read of the run file, a ps and an ask of
    // the host); each change in the dialogs' queue, so a confirm is one at a time and two starts never race.
    'router.status': async (args): Promise<RouterInfo> => {
      const c = await checkoutOf(args.project as string);
      if (typeof c !== 'string') return { state: 'not-running', outside: [] };
      const info = await parts.router.status(c);
      // A25: a router runs (the app's, or one outside it): its .router/app may have just been made, so the watcher
      // arms it now, at the 10 s poll, not at its next minute's read.
      if (info.state === 'running' || info.outside.length > 0) parts.rearm?.();
      return info;
    },
    // E-APPTALK.W2 (A28): the owner's messages. Not in the dialogs' queue: no dialog opens; the main part keeps one
    // write at a time per project (router/messages.ts) and the host takes each message as one line.
    'router.messages': async (args): Promise<OwnerMessage[]> => {
      const c = await checkoutOf(args.project as string);
      return typeof c === 'string' ? parts.router.messages(c) : [];
    },
    'live.message': async (args): Promise<MessageAnswer> => {
      const c = await checkoutOf(args.project as string);
      return typeof c === 'string' ? parts.router.message(c, args.text as string) : { ok: false, why: c.done ? 'that project is not the listed one' : c.why };
    },
    'live.copy-message': async (args): Promise<Change> => {
      const c = await checkoutOf(args.project as string);
      return typeof c === 'string' ? parts.router.copyMessage(c, args.message as string) : c;
    },
    'router.inbox': async (args): Promise<InboxMark> => {
      const c = await checkoutOf(args.project as string);
      return typeof c === 'string' ? parts.router.inboxMark(c, args.file as string) : { file: args.file as string, state: 'gone', at: null, why: null };
    },
    // E-APPHIST.W2, History: reads, not queued (each a read transaction on the store and the record); a link's open
    // in the dialogs' queue, as live.link's.
    'history.list': async (args): Promise<HistoryList> => {
      const c = await checkoutOf(args.project as string);
      if (typeof c !== 'string') return { rows: [], more: false, problem: c.done ? 'that project is not the listed one' : c.why };
      if (parts.history === undefined) return { rows: [], more: false, problem: 'History is not available' };
      return parts.history.list(c, { range: args.range as HistoryRange, kind: args.kind as HistoryKind, text: args.text ?? null, limit: Number(args.limit) });
    },
    'history.item': async (args): Promise<HistoryItem> => {
      const c = await checkoutOf(args.project as string);
      const why = typeof c !== 'string' ? (c.done ? 'that project is not the listed one' : c.why) : parts.history === undefined ? 'History is not available' : null;
      if (why !== null || typeof c !== 'string' || parts.history === undefined) {
        return { found: false, why: why ?? 'History is not available', code: args.item as string, type: '', name: '', status: '', description: [], badges: [], links: [], actions: [], unreadable: null, created: null, left: null, timeline: [], related: [], message: null, cut: false, relatedCut: false, problem: null };
      }
      return parts.history.item(c, args.item as string);
    },
    'history.link': (args) =>
      dialogs(async (): Promise<Change> => {
        const c = await checkoutOf(args.project as string);
        if (typeof c !== 'string') return c;
        if (parts.history === undefined) return notDone('History is not available');
        return parts.history.link(c, args.item as string, Number(args.index), opens);
      }),
    // E-APPWORK.W2 (DEC-95): Attach on a worker. Only the listed project; the main part reads the session and types
    // the line, never Return. Not in the dialogs' queue: no dialog opens.
    'workers.attach': async (args): Promise<Change> => {
      const c = await checkoutOf(args.project as string);
      return typeof c === 'string' ? parts.attachWorker(args.name as string) : c;
    },
    'router.start': (args) => onRouter(args.project as string, (c) => parts.router.start(c)),
    'router.stop': (args) => onRouter(args.project as string, (c) => parts.router.stop(c)),
    'router.stop-outside': (args) => onRouter(args.project as string, (c) => parts.router.stopOutside(c)),

    // The mark is written in the queue; the read again after it waits outside the queue, which nothing slow
    // may hold (epic review round 1, index.ts:266), and the answer comes after it, with the list redrawn.
    'item.mark': async (args): Promise<Change> => {
      const r = await queue(async (): Promise<Change> => {
        const item = listed(parts.view(), args.item as string);
        if (typeof item === 'string') return notDone(item);
        if (!item.markable) return notDone('only a plan to read or a question can be marked sent');
        return parts.mark(item, args.sent === 'yes');
      });
      if (r.done) await parts.reread?.();
      return r;
    },
  };
}
