// The Electron shell: the only main-part file that imports electron. It wires Electron to the pure
// modules and holds no logic of its own worth a test: one instance; the app:// scheme, privileged and
// served by the asset resolver (never file://); one window built from window-options; every
// navigation, new window, webview and permission refused; the request channel through the bridge's
// dispatcher, and the push channel to the app's window only; the two dialogs and the Notification
// handed to the handlers. W5: the view reader, its watcher and the alerter on the listed project; the
// keel:// link (claimed only when packaged). The app keeps running with no window (DEC-77), so alerts
// still come. E-APPSIGN.W4: the terminal windows (terminal/host.ts over node-pty, terminal/pty.ts), each
// with its own preload and page (app://terminal/), their channels answered only for their own frame; a
// clicked link by the link rule (terminal/links.ts) after a dialog. Checked live on the owner's Mac.

import { app, BrowserWindow, clipboard, dialog, ipcMain, Notification, protocol, session, shell, WebContentsView, type OpenDialogOptions, type WebContents } from 'electron';
import { accessSync, constants, mkdirSync, realpathSync, statSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { ASK_CHANNEL, type Item, type RunKind, type Tool, type View } from '../shared/contract.ts';
import { dispatcher, pusher, type Expected } from './bridge.ts';
import { resolveAsset, TERMINAL_PREFIX } from './assets.ts';
import { APP_PAGE, CSP, devServerOf, windowLife, mayAttachWebview, mayShow, mayNavigate, onActivate, onMainClosed, openWindow, pages, permissionCheck, permissionRequest, quitWhenAllClosed, windowOptions, TERMINAL_CSP, TERMINAL_PAGE, terminalPages } from './window-options.ts';
import { readLoginPath } from './login-path.ts';
import { keelOf, makeHandlers, prepare, readerParts, type HistoryParts } from './handlers.ts';
import { routerFolder, type KeelParts } from './router/args.ts';
import { keelCandidates, keelFolder, linkKeel, type FolderFacts } from './keel-folder.ts';
import { keelPath } from './keel-layout.ts';
import { ALERT_BODY, ALERT_TITLE, testAlert } from './alert.ts';
import { plain } from './text.ts';
import { ViewReader } from './reader/view.ts';
import { Watcher } from './watcher/watch.ts';
import { Alerter, Focus, heldSink, LiveAlerts, type AlertSink } from './alerter/alerts.ts';
import { act, attachWorker, copyAnswer, routerAnswer, openLink as openLiveLink, queuedOpen, readWorktrees, type ActParts, type TerminalRunAsk } from './live/act.ts';
import { linkTarget } from '../shared/live.ts';
import { openLink, schemeText } from './alerter/link.ts';
import { fileSink, openFileSink, seamsOf } from './alerter/seams.ts';
import { openDocAt, openListed } from './open/open.ts';
import { readUnit, writeBranchChanges, writeChanges, type UnitParts } from './unit/unit.ts';
import { SentMarks } from './items/sent.ts';
import { closeRecords } from './history/record.ts';
import { PressRecorder, recordRun, recordTerminal, type PressFrom } from './history/presses.ts';
import { historyItem, historyLink, historyList } from './history/read.ts';
import { secondLaunch } from './instance.ts';
import { loadProjects } from './projects.ts';
import { loadSettings } from './settings.ts';
import { toolState } from './tools.ts';
import { RouterApp } from './router/app.ts';
import { hostProgram, hostScript } from './router/host-program.ts';
import { Runs, folderOfBranch, headOfFolder, runsOfMain, terminalFolder, type CommandStart, type CommandStarter, type Confirm, type RunParts } from './run/run.ts';
import { RunTerminals } from './terminal/views.ts';
import { Dock } from './terminal/dock.ts';
import { RunPoster } from './run/poster.ts';
import { actionRunCode, itemRunCode, runCode } from '../shared/run.ts';
import { runRouter } from './router/client.ts';
import { psStartAsync } from './router/run-file.ts';
import { inboxArmed, writeInbox } from './router/inbox.ts';
import { loginShell, shellEnv, TerminalHost, type SpawnPty, type TermViewLike } from './terminal/host.ts';
import { realSpawn } from './terminal/pty.ts';
import { openClicked, pageRoots } from './terminal/links.ts';
import { makeLog, traceValue } from './log.ts';
import { TERM_ACK, TERM_CLOSE, TERM_INPUT, TERM_LINK, TERM_SIZE } from '../shared/terminal.ts';

/** Whether `file` is a regular file this user may run (the router host's node, B1). */
function isExecutable(file: string): boolean {
  try {
    accessSync(file, constants.X_OK);
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

// Set by Forge's Vite plugin: the dev server's URL under electron-forge start (undefined in a
// build), and the renderer's name, which names its build folder.
declare const MAIN_WINDOW_VITE_DEV_SERVER_URL: string | undefined;
declare const MAIN_WINDOW_VITE_NAME: string;
// E-APPSIGN.W5: the build id vite.main.config.ts writes in (src/build/build-id.ts).
declare const __KEEL_BUILD__: string | undefined;
const BUILD = typeof __KEEL_BUILD__ === 'string' ? __KEEL_BUILD__ : 'unknown';
// E-APPSIGN.W4: the terminal window's renderer, likewise.
declare const TERMINAL_WINDOW_VITE_DEV_SERVER_URL: string | undefined;
declare const TERMINAL_WINDOW_VITE_NAME: string;

const SCHEME = 'app';

// Before ready: the app's own scheme, standard (an origin, relative URLs) and secure. It serves
// only the files under the renderer's build folder.
protocol.registerSchemesAsPrivileged([{ scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

const devServer = devServerOf(app.isPackaged, typeof MAIN_WINDOW_VITE_DEV_SERVER_URL === 'string' ? MAIN_WINDOW_VITE_DEV_SERVER_URL : undefined);
const where = { packaged: app.isPackaged, ...(devServer === undefined ? {} : { devServer }) };
const allowedPages = pages(where);
const rendererRoot = path.join(__dirname, '..', 'renderer', MAIN_WINDOW_VITE_NAME);
const termDevServer = devServerOf(app.isPackaged, typeof TERMINAL_WINDOW_VITE_DEV_SERVER_URL === 'string' ? TERMINAL_WINDOW_VITE_DEV_SERVER_URL : undefined);
const termPages = terminalPages({ packaged: app.isPackaged, ...(termDevServer === undefined ? {} : { devServer: termDevServer }) });
const terminalRoot = path.join(__dirname, '..', 'renderer', TERMINAL_WINDOW_VITE_NAME);

/** Where a click on an alert or a keel:// link points the window; set before start, too (a link that launched the app). */
const focus = new Focus();
/** The reader's watcher, once started; a project or setting change and a click make it read now. */
let watcher: Watcher | null = null;
// W9's seams (alerter/seams.ts): read only when not packaged.
const seams = seamsOf(process.env, app.isPackaged);
// The epic test's own app folder (KEEL_APP_DIR), set before ready and before the single-instance lock,
// which lives in it: the test never touches the owner's folder nor meets a running Keel's lock.
if (seams.appDir !== null) {
  mkdirSync(seams.appDir, { recursive: true, mode: 0o700 });
  app.setPath('userData', seams.appDir);
}
// E-APPBUILD.W9: under the e2e's hidden seam the app takes no Dock icon, so it is never brought forward.
if (seams.hidden) app.dock?.hide();

/** The unpackaged run's trace on stdout (log.ts); the owner's live check found two silent paths. */
const log = makeLog(app.isPackaged, process.env, (text) => process.stdout.write(text));

let mainWindow: BrowserWindow | null = null;

/** The run terminals (terminal/views.ts) and where their lines go (run/poster.ts). */
let runTerms: RunTerminals | null = null;
let runPoster: RunPoster | null = null;
/** E-APPBUILD.W7: every terminal view (a run's, a shell's, an Attach's) shown only inside the bottom pane's rectangle. */
const viewDock = new Dock(log);
/** When the queued run lines were last tried (at most every 15 s: no connect storm while no router runs). */
let lastFlush = 0;

/** Where a project's lines post: the checkout's real path names its router folder. */
function projectReal(checkout: string): string {
  try {
    return realpathSync(checkout);
  } catch {
    return checkout;
  }
}
/** mainWindow's life: painted (until then it is not shown, so no blank window flashes), and whether its renderer is gone. */
let mainLife = windowLife();
let started = false;
/** W5: when a second launch last quit in favour of this Keel (HH:MM), shown in the window. */
let secondLaunchAt: string | null = null;

function liveWindow(): BrowserWindow | null {
  return mainWindow !== null && !mainWindow.isDestroyed() ? mainWindow : null;
}

/** Who may ask: the app window's webContents on the app's page; nobody while no window is open. */
function expected(): Expected | null {
  const w = liveWindow();
  return w === null ? null : { contentsId: w.webContents.id, pages: allowedPages };
}

const push = pusher(liveWindow);

function serveApp(): void {
  protocol.handle(SCHEME, async (request) => {
    if (request.method !== 'GET') return new Response(null, { status: 405 });
    const terminal = request.url.startsWith(TERMINAL_PREFIX);
    const hit = terminal ? resolveAsset(request.url, terminalRoot, TERMINAL_PREFIX) : resolveAsset(request.url, rendererRoot);
    if (hit === null) return new Response(null, { status: 404 });
    try {
      const body = await readFile(hit.file);
      return new Response(body, { status: 200, headers: { 'content-type': hit.type, 'content-security-policy': terminal ? TERMINAL_CSP : CSP, 'x-content-type-options': 'nosniff' } });
    } catch {
      return new Response(null, { status: 404 });
    }
  });
}

/** Every webContents the app ever makes: no navigation, no redirect, no new window, no webview. */
function lockDown(contents: WebContents): void {
  contents.on('will-navigate', (event, url) => {
    if (!mayNavigate(url)) event.preventDefault();
  });
  contents.on('will-frame-navigate', (event) => {
    if (!mayNavigate(event.url)) event.preventDefault();
  });
  contents.on('will-redirect', (event, url) => {
    if (!mayNavigate(url)) event.preventDefault();
  });
  contents.on('will-attach-webview', (event) => {
    if (!mayAttachWebview()) event.preventDefault();
  });
  contents.setWindowOpenHandler(({ url }) => openWindow(url));
}

function refusePermissions(): void {
  const s = session.defaultSession;
  s.setPermissionRequestHandler((_contents, permission, callback) => callback(permissionRequest(permission)));
  s.setPermissionCheckHandler((_contents, permission) => permissionCheck(permission));
  s.setDevicePermissionHandler(() => false);
}

/** The window restored, shown and focused; under the e2e's hidden seam it stays unshown and takes no focus. */
function bringForward(w: BrowserWindow): void {
  if (!mayShow(seams)) return;
  if (w.isMinimized()) w.restore();
  w.show();
  w.focus();
}

function openMain(): void {
  const open = liveWindow();
  const now = mainLife.state();
  const gone = open !== null && (now.rendererGone || open.webContents.isCrashed());
  const action = onActivate({ windowOpen: open !== null, painted: now.painted, rendererGone: gone });
  if (open !== null) {
    // Not painted yet: ready-to-show shows it.
    if (action === 'wait') {
      focus.opened(false);
      return;
    }
    if (action === 'show') {
      focus.opened(false);
      bringForward(open);
      return;
    }
    // 'replace': its renderer is gone, so it would stay hidden or blank for ever; a new window takes its place.
    mainWindow = null;
    open.destroy();
  }
  // A new window keeps the focus only when a click or a link opened it (alerts.ts Focus.opened).
  focus.opened(true);
  const win = new BrowserWindow(windowOptions(path.join(__dirname, 'preload.cjs'), seams.hidden));
  const life = windowLife();
  mainWindow = win;
  mainLife = life;
  win.once('ready-to-show', () => {
    life.painted();
    if (mayShow(seams)) win.show();
  });
  win.webContents.on('render-process-gone', () => life.gone());
  // A new renderer has the page again (Reload from the View menu after a crash): the window is alive. A
  // reload (any load after the first) starts with no focus already delivered (alerts.ts Focus.loaded).
  let loads = 0;
  win.webContents.on('dom-ready', () => {
    life.loaded();
    focus.loaded(loads === 0);
    loads += 1;
  });
  // E-APPBUILD.W7 fix round 1: whether the owner closes it or a crash's replacement destroys it, the terminal views
  // it held go and their shells hang up; none stays listed by terminal.get with no view.
  onMainClosed(win, {
    current: () => mainWindow === win,
    clearMain: () => {
      mainWindow = null;
    },
    terminalsGone: () => terminals.closeAll(),
  });
  // An aborted load (a reload or a navigation replacing it) is no failure; any other is shown, not left unhandled.
  win.loadURL(devServer ?? APP_PAGE).catch((e: unknown) => {
    const code = (e as { code?: unknown }).code;
    if (code === 'ERR_ABORTED' || win.isDestroyed()) return;
    dialog.showErrorBox('Keel could not load its window', plain(e instanceof Error ? e.message : String(e), 500));
  });
}

async function showOpen(options: OpenDialogOptions): Promise<string | null> {
  const w = liveWindow();
  const r = w !== null ? await dialog.showOpenDialog(w, options) : await dialog.showOpenDialog(options);
  const file = r.filePaths[0];
  return r.canceled || r.filePaths.length !== 1 || file === undefined || !path.isAbsolute(file) ? null : file;
}

function chooseFolder(): Promise<string | null> {
  return showOpen({ title: 'Add a Keel project', message: "Choose a Keel project's main checkout", buttonLabel: 'Add', properties: ['openDirectory'] });
}

function chooseFile(tool: Tool): Promise<string | null> {
  // noResolveAliases: a link is taken as the owner chose it, so claude's versioned target still checks.
  return showOpen({ title: `Choose ${tool}`, message: `Choose the ${tool} program`, buttonLabel: 'Choose', properties: ['openFile', 'showHiddenFiles', 'noResolveAliases'] });
}

/** E-APPSIGN.W3's confirm: a macOS dialog from the main part showing what runs, its folder and the full line; true only on the owner's click of the action. */
async function confirmRun(c: Confirm): Promise<boolean> {
  const w = liveWindow();
  const options = {
    type: 'warning' as const,
    buttons: ['Cancel', c.title],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
    title: c.title,
    message: `${c.title}?`,
    detail: plain(`Folder:\n${c.folder}\n\nLine:\n${c.line}${c.detail === '' ? '' : `\n\n${c.detail}`}`, 4000),
  };
  // The sheet hangs on the main window: brought forward first, so it is never behind a terminal window.
  if (w !== null) bringForward(w);
  log(`dialog: "${c.title}" opened ${w !== null ? 'as a sheet on the main window' : 'on its own (no main window)'}; folder ${c.folder}; line ${c.line}`);
  const r = w !== null ? await dialog.showMessageBox(w, options) : await dialog.showMessageBox(options);
  log(`dialog: "${c.title}" answered ${r.response === 1 ? c.title : 'Cancel'}`);
  return r.response === 1;
}

/** E-APPBUNDLE.W5: keel's own words in a native message with one OK (a refusal, its next steps); capped and cleaned like the other dialogs. */
async function inform(title: string, text: string): Promise<void> {
  const w = liveWindow();
  const options = { type: 'info' as const, buttons: ['OK'], defaultId: 0, noLink: true, title, message: plain(title, 200), detail: plain(text, 4000) };
  if (w !== null) bringForward(w);
  log(`dialog: message "${title}" opened`);
  if (w !== null) await dialog.showMessageBox(w, options);
  else await dialog.showMessageBox(options);
}

/** W3: a choice among a few values (a signer, an archived result), each a button; null when cancelled. */
async function chooseOne(title: string, message: string, choices: readonly string[]): Promise<number | null> {
  const w = liveWindow();
  const options = { type: 'question' as const, buttons: ['Cancel', ...choices.map((x) => plain(x, 200))], defaultId: 0, cancelId: 0, noLink: true, title, message: plain(message, 500) };
  if (w !== null) bringForward(w);
  log(`dialog: choice "${title}" opened with ${choices.length} options`);
  const r = w !== null ? await dialog.showMessageBox(w, options) : await dialog.showMessageBox(options);
  log(`dialog: choice "${title}" answered ${r.response === 0 ? 'Cancel' : `option ${r.response}`}`);
  return r.response === 0 ? null : r.response - 1;
}

/** The owner's runs (E-APPSIGN.W3), one per project; their changes reach the window as run.changed. */
const runs = new Runs(() => {
  push('run.changed');
  void watcher?.kick();
});

/** W4: a link's dialog - the full address the browser will get, its site, and the address as written when it differs. */
async function confirmLink(c: { address: string; site: string; written: string | null }): Promise<boolean> {
  const w = BrowserWindow.getFocusedWindow() ?? liveWindow();
  const options = {
    type: 'question' as const,
    buttons: ['Cancel', 'Open in browser'],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
    title: 'Open a link',
    message: 'Open this address in your browser?',
    detail: plain(`Address:\n${c.address}\n\nSite:\n${c.site}${c.written === null ? '' : `\n\nAs written:\n${c.written}`}`, 4000),
  };
  const r = w !== null ? await dialog.showMessageBox(w, options) : await dialog.showMessageBox(options);
  return r.response === 1;
}

/** W4: the real pty, loaded on the first terminal (a missing native build says so in that view). */
let spawner: SpawnPty | null = null;

/**
 * E-APPBUILD.W7: a terminal view inside the main window (a run's, a shell's or an Attach's) on the terminal page,
 * added hidden to the one dock; Cmd-J inside it moves the keyboard focus back to the board (DEC-101).
 */
function makeTerminalView(tag: string, title: string, closed: () => void, loaded: (id: number) => void): TermViewLike {
  const view = new WebContentsView({
    webPreferences: {
      preload: path.join(__dirname, 'terminal_preload.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false,
      ...(seams.hidden ? { backgroundThrottling: false } : {}),
    },
  });
  const win = liveWindow();
  if (win === null) throw new Error('the main window is not open');
  win.contentView.addChildView(view);
  viewDock.add(view.webContents.id, view);
  viewDock.bind(win);
  const contents = view.webContents;
  // E-APPBUILD.W7: inside a terminal every key goes to its shell, so the way back to the board is a key the main
  // part catches before the view (the design's keys row).
  contents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || input.key.toLowerCase() !== 'j' || !input.meta || input.control || input.alt || input.shift) return;
    event.preventDefault();
    liveWindow()?.webContents.focus();
  });
  contents.on('did-finish-load', () => {
    log(`${tag} ${contents.id}: page loaded (${contents.getURL()})`);
    loaded(contents.id);
  });
  contents.on('did-fail-load', (_e, code, description, url) => log(`${tag} ${contents.id}: page failed to load ${url}: ${code} ${description}`));
  contents.on('preload-error', (_e, preload, error) => log(`${tag} ${contents.id}: preload ${preload} failed: ${error.message}`));
  contents.on('render-process-gone', (_e, details) => log(`${tag} ${contents.id}: its renderer is gone (${details.reason})`));
  contents.loadURL(termDevServer ?? TERMINAL_PAGE).catch((e: unknown) => {
    if (!contents.isDestroyed()) log(`${tag} ${contents.id}: its page could not load: ${e instanceof Error ? e.message : String(e)}`);
  });
  log(`${tag} ${contents.id}: opened (${title})`);
  return {
    contentsId: contents.id,
    isDestroyed: () => contents.isDestroyed(),
    send: (channel, value) => contents.send(channel, value),
    focus: () => contents.focus(),
    destroy: () => {
      viewDock.remove(contents.id);
      try {
        win.contentView.removeChildView(view);
      } catch {
        // gone
      }
      if (!contents.isDestroyed()) contents.close();
      log(`${tag} ${contents.id}: closed`);
      closed();
    },
  };
}

const terminals = new TerminalHost({
  spawn: (file, args, o) => (spawner ??= realSpawn())(file, args, o),
  shell: loginShell((() => {
    try {
      return userInfo().shell;
    } catch {
      return null;
    }
  })()),
  env: {},
  pages: termPages,
  log,
  changed: () => {
    push('terminal.changed');
    void watcher?.kick();
  },
  makeView: (title, closed) => makeTerminalView('terminal', title, closed, (id) => terminals.pageLoaded(id)),
});

function notify() {
  return testAlert(Notification.isSupported(), () => new Notification({ title: ALERT_TITLE, body: ALERT_BODY }));
}

/** A click (an alert's, or a keel:// link's): the window opens and the reader reads now, so the window gets the focus. */
function pointed(): void {
  if (started) openMain();
  void watcher?.kick();
}

function alertSink(): AlertSink {
  if (seams.alertSink !== null) return fileSink(seams.alertSink);
  if (!Notification.isSupported()) return { show: () => undefined };
  return heldSink((a) => new Notification({ title: a.title, ...(a.subtitle === undefined ? {} : { subtitle: a.subtitle }), body: a.body }));
}

async function start(): Promise<void> {
  serveApp();
  refusePermissions();
  // Only the packaged app claims keel://, so a dev run never makes Electron.app the scheme's owner.
  if (app.isPackaged) app.setAsDefaultProtocolClient('keel');
  const appDir = app.getPath('userData');
  const loginPath = await prepare(appDir, (toolDirs) => readLoginPath({ toolDirs }));
  // E-APPBUNDLE.W5: the Keel folder the app carries (Resources/keel packaged; KEEL_HOME, else ~/.keel/app unpackaged) and
  // the keels tried before the login PATH's. Packaged, the folder's own keel links ~/.keel to it once, now.
  const folderFacts: FolderFacts = { packaged: app.isPackaged, resourcesPath: process.resourcesPath, env: process.env, home: homedir() };
  const folder = keelFolder(folderFacts);
  const keelFirst = keelCandidates(folder, folderFacts.home);
  // The router's Start waits for it (keel below): the links and the folder are one version before a router reads them.
  const linked = linkKeel(folderFacts).then((r) => {
    if (r.ran && !r.ok) {
      log(`keel link failed: ${r.why}`);
      void dialog.showMessageBox({ type: 'warning', buttons: ['OK'], title: 'Keel', message: "Keel could not link its tools into ~/.keel", detail: plain(`${r.why}\n\nGit hooks and sessions started by hand read ~/.keel; the app itself is not affected.`, 1000) });
    } else if (r.ran) log('keel link: done');
  });
  // The terminal's shell: his login PATH, the app's keel first, the app's environment otherwise (Electron's own variables left out).
  const keelBin = await keelOf({ appDir, loginPath, keelFirst })();
  const keelDir = keelBin === null ? undefined : path.dirname(keelBin);
  terminals.setEnv(shellEnv(process.env, loginPath.entries, keelDir));
  // E-APPRUN.W3: every run's lines go to the app's router, else the outside router's inbox, else a queue (run/poster.ts).
  runPoster = new RunPoster({
    appDir,
    send: async (checkout, text) => (await runRouter(routerFolder(appDir, projectReal(checkout)), text)).ok,
    armed: (checkout) => inboxArmed(routerFolder(appDir, projectReal(checkout)), psStartAsync),
    writeInbox: (checkout, text) => void writeInbox(routerFolder(appDir, projectReal(checkout)), 'r', text),
  });
  // E-APPRUN.W3: the run terminals, each a view inside the main window over a real pty; input closed.
  runTerms = new RunTerminals({
    spawn: (file, args, o) => (spawner ??= realSpawn())(file, args, o),
    shell: loginShell((() => {
      try {
        return userInfo().shell;
      } catch {
        return null;
      }
    })()),
    env: shellEnv(process.env, loginPath.entries, keelDir),
    pages: termPages,
    log,
    // The poster posts in order and keeps what no router takes; it never throws into the run. Its promise is
    // handed back so a finish (and a quit) can wait for the line to land or be queued (finding 2).
    post: (text, checkout) => runPoster?.post(checkout, text).catch(() => false),
    changed: () => {
      push('run.changed');
      void watcher?.kick();
    },
    makeView: (title, closed) => makeTerminalView('run view', title, closed, (id) => runTerms?.pageLoaded(id)),
  });
  // E-APPRUN.W3: a record left with no end whose pid is gone is a run lost to the crash; post it once, now,
  // for every listed project (finding 8: not the first alone).
  try {
    const projects = (await loadProjects(appDir)).value.projects;
    if (projects.length > 0) runTerms.recoverLostEvery(projects.map((p) => p.path));
  } catch {
    // no project yet
  }
  const alerter = new Alerter({
    appDir,
    sink: alertSink(),
    // The alert's project goes with its click: a click made after a switch points nothing there.
    onClick: (wu, project) => {
      focus.point(wu, project);
      pointed();
    },
  });
  const parts = readerParts({ appDir, loginPath });
  const marks = new SentMarks(appDir);
  // E-APPHIST.W1: an alert from an item's history, once per alert; a click points the Items screen at the item.
  const liveAlerts = new LiveAlerts({
    appDir,
    sink: alertSink(),
    onClick: (item, project) => {
      focus.point(null, project, item);
      pointed();
    },
  });
  const reader = new ViewReader({
    ...parts,
    sent: (project) => marks.get(project),
    ...(seams.silenceMs === null ? {} : { silenceMs: seams.silenceMs }),
    alerter,
    liveAlerts: async (alerts, project) => {
      await liveAlerts.take(alerts, project);
    },
    focus: (project) => focus.get(project),
    projectChanged: () => focus.clear(),
    scheme: () => schemeText(app.getApplicationNameForProtocol('keel://')),
  });
  watcher = new Watcher({
    targets: () => reader.targets(),
    read: async () => {
      if (await reader.read()) push('waiting.changed');
    },
  });
  // W4: a clicked link, from the app's text or a terminal, by the link rule; the dialog shows the address first.
  const clicked = (link: unknown) =>
    openClicked(link, {
      roots: pageRoots(appDir),
      confirm: confirmLink,
      openExternal: async (url) => {
        const sink = seams.openSink === null ? null : openFileSink(seams.openSink);
        await (sink === null ? shell.openExternal(url) : sink(url));
      },
      focus: (url) => {
        if (!openLink(url, focus)) return false;
        pointed();
        return true;
      },
    });
  // W2: what screen 3's reads need, for the project `view` lists; a string is why not.
  const unitParts = async (view: View): Promise<UnitParts | string> => {
    if (view.project === null) return 'no project is listed';
    const id = view.project.id;
    const project = (await loadProjects(appDir)).value.projects.find((p) => p.id === id);
    if (project === undefined) return 'the list is of a project no longer listed: it shows the listed one at its next read';
    const git = await parts.git();
    if (git === null) return 'git was not found: choose it in the settings';
    const keel = await keelOf({ appDir, loginPath, keelFirst })();
    const sink = seams.openSink === null ? null : openFileSink(seams.openSink);
    const runner = reader.runnerFor(project.path);
    return {
      appDir,
      project: { id, path: project.path },
      git,
      keel,
      runOptions: parts.runOptions,
      ...(runner === null ? {} : { runner }),
      openUrl: async (url) => (sink === null ? shell.openExternal(url) : sink(url)),
    };
  };
  // E-APPLIVE.W2: the app's router. Its host runs detached on the built router-host.cjs, so it outlives Keel -
  // packaged, on the Node Keel ships (Resources/node); unpackaged, on KEEL_APP_NODE or the PATH's node; never on
  // this binary, whose RunAsNode fuse is off (B1, router/host-program.ts). claude is the one Keel uses.
  const router = new RouterApp({
    appDir,
    claude: async () => {
      const settings = (await loadSettings(appDir)).value;
      const projects = (await loadProjects(appDir)).value.projects;
      const c = await toolState('claude', settings, loginPath.entries, projects.map((p) => p.path));
      return c.path !== null && c.problem === null ? c.path : { why: c.problem ?? 'claude was not found: choose it in the settings' };
    },
    env: () => shellEnv(process.env, loginPath.entries),
    // E-APPBUNDLE.W5: the router loads the Keel folder's plugin, settings and persona, with its keel first on the PATH.
    keel: async (): Promise<KeelParts | { why: string }> => {
      await linked;
      const bin = await keelOf({ appDir, loginPath, keelFirst })();
      if (bin === null) return { why: 'keel was not found: open the Keel app from its install, or choose keel in the settings' };
      try {
        const agents = await readFile(keelPath(folder, 'agents'), 'utf8');
        return { folder, bin, agents };
      } catch {
        return { why: `the Keel folder ${folder} has no settings/agents.json: reinstall Keel, or run keel bundle write` };
      }
    },
    hostCommand: () => {
      const program = hostProgram({ packaged: app.isPackaged, resourcesPath: process.resourcesPath, env: process.env, pathEntries: loginPath.entries, executable: isExecutable });
      return typeof program === 'string' ? [program, hostScript(__dirname, app.isPackaged)] : program;
    },
    confirm: async (message, detail) => (await chooseOne(message.replace(/\?$/, ''), plain(`${message}\n\n${detail}`, 1000), ['Stop'])) === 0,
    // E-APPTALK.W2: a message's line for a router started outside the app, on the clipboard.
    copy: (text) => clipboard.writeText(text),
  });
  // E-APPSIGN.W3: the owner's commands on the listed project, each checked, confirmed and run by run/run.ts.
  // E-APPHIST.W2: each press that runs or types something is kept in the project's record, with its end.
  const presses = new PressRecorder({ appDir, log });
  const runCommand = async (kind: RunKind, item: Item, view: View, typed: { reason?: string; code?: string; message?: string }, from?: PressFrom) => {
    const u = await unitParts(view);
    if (typeof u === 'string') return { done: false, why: u };
    const runParts: RunParts = { appDir, project: u.project, git: u.git, keel: u.keel, runOptions: parts.runOptions, ...(u.runner === undefined ? {} : { runner: u.runner }), confirm: confirmRun, choose: chooseOne, log, command: commandStarter, main: u.project.path, ...(from === undefined ? {} : { pressed: { item: itemRunCode(from.code), action: actionRunCode(from.action) } }) };
    return recordRun(presses, u.project.path, kind, item, from, (onEnd) => runs.start(kind, item, view, typed, runParts, onEnd));
  };
  // E-APPRUN.W3: every run in a run terminal: the line's words are checked, then the view, output file and lines.
  const commandStarter: CommandStarter = {
    start: (req: CommandStart) => {
      if (runTerms === null) return { done: false, why: 'run terminals are not available' };
      return runTerms.start({ project: req.project, main: req.main, item: req.item, action: req.action, kind: req.kind, label: req.label, folder: req.folder, program: req.program, args: req.args, limitMin: req.limitMin, branch: req.branch, ...(req.from === undefined ? {} : { from: req.from }), ...(req.onEnd === undefined ? {} : { onEnd: req.onEnd }) });
    },
    stop: (id) => void runTerms?.stop(id),
    stopAll: () => runTerms?.stopAll(),
    running: (project) => runTerms?.list(project).some((r) => r.state === 'running') ?? false,
  };
  // E-APPLIVE.W3: what a press on a router item needs; the answer goes to the app's router (W2), refused while none runs.
  const actParts: ActParts = {
    view: () => reader.view(),
    main: async (view) => {
      const u = await unitParts(view);
      return typeof u === 'string' ? { why: u } : u.project.path;
    },
    worktrees: async (main) => {
      const git = await parts.git();
      if (git === null) return { why: 'git was not found: choose it in the settings' };
      return readWorktrees(git, main, parts.runOptions, reader.runnerFor(main) ?? undefined);
    },
    run: runCommand,
    terminal: async (folder, line, from, worker) => {
      // E-APPBUILD.W7 fix round 1: an Attach carries its worker, so a second Attach shows its tab, types nothing,
      // and two items whose actions share an id each name their own worker.
      const opts = worker === undefined ? {} : { kind: 'attach' as const, worker };
      const open = () => terminals.open(folder, line, opts);
      if (from === undefined) return open();
      const u = await unitParts(reader.view());
      return typeof u === 'string' ? open() : recordTerminal(presses, u.project.path, folder, line, from, open);
    },
    command: async (req: TerminalRunAsk) => {
      if (runTerms === null) return { done: false, why: 'run terminals are not available' };
      return runTerms.start({ project: req.project, main: req.main, item: req.item, action: req.action, kind: req.kind, label: req.label, folder: req.folder, ...(req.line === undefined ? {} : { line: req.line }), ...(req.program === undefined ? {} : { program: req.program }), ...(req.args === undefined ? {} : { args: req.args }), limitMin: req.limitMin, branch: req.branch });
    },
    folderOf: async (branch) => {
      const u = await unitParts(reader.view());
      return typeof u === 'string' ? { why: u } : folderOfBranch({ project: u.project, git: u.git, runOptions: parts.runOptions, ...(u.runner === undefined ? {} : { runner: u.runner }) }, branch);
    },
    headOf: async (folder) => {
      const u = await unitParts(reader.view());
      return typeof u === 'string' ? { why: u } : headOfFolder({ project: u.project, git: u.git, runOptions: parts.runOptions, ...(u.runner === undefined ? {} : { runner: u.runner }) }, folder);
    },
    runsOf: async (main) => {
      const u = await unitParts(reader.view());
      return typeof u === 'string' ? { why: u } : runsOfMain({ project: u.project, git: u.git, runOptions: parts.runOptions, ...(u.runner === undefined ? {} : { runner: u.runner }) }, main);
    },
    // A keel press runs the configured keel path, as a sign-off does (review round 1's nit).
    program: async (name) => (name === 'keel' ? ((await keelOf({ appDir, loginPath, keelFirst })()) ?? name) : name),
    answer: routerAnswer(async () => {
      const u = await unitParts(reader.view());
      return typeof u === 'string' ? { why: u } : u.project.path;
    }, (checkout, a) => router.answer(checkout, a)),
    // E-APPTALK.W1, A23: the line for a router started outside the app, on the clipboard.
    copy: (text) => clipboard.writeText(text),
    open: async (target, view) => {
      const u = await unitParts(view);
      if (typeof u === 'string') return { done: false, why: u };
      const to = linkTarget(target);
      if (to.open === 'web') return clicked(to.url);
      if (to.open === 'diff') return writeBranchChanges(to.branch, to.base, view.git, u);
      if (u.keel === null) return { done: false, why: 'keel was not found: choose it in the settings' };
      const sink = seams.openSink === null ? null : openFileSink(seams.openSink);
      return openDocAt({ appDir, project: u.project, git: u.git, keel: u.keel, runOptions: parts.runOptions, ...(u.runner === undefined ? {} : { runner: u.runner }), openUrl: async (url) => (sink === null ? shell.openExternal(url) : sink(url)) }, to.tip, to.path);
    },
    log,
  };
  // E-APPHIST.W2, History: the store read-only and the project's record, by the listed project's real path.
  const where = async (checkout: string) => {
    const real = await realpath(checkout);
    return { real, folder: routerFolder(appDir, real) };
  };
  const history: HistoryParts = {
    list: async (checkout, f) => {
      const w = await where(checkout);
      return historyList(w.real, w.folder, f);
    },
    item: async (checkout, code) => {
      const w = await where(checkout);
      return historyItem(w.real, w.folder, code);
    },
    link: async (checkout, code, index, inOpens) => {
      const t = await historyLink((await where(checkout)).real, code, index);
      if ('why' in t) return { done: false, why: t.why };
      return queuedOpen(actParts.open, inOpens)(t, reader.view());
    },
  };
  const handlers = makeHandlers({
    history,
    router,
    rearm: () => void watcher?.rearm(),
    appDir,
    version: app.getVersion(),
    build: BUILD,
    secondLaunch: () => secondLaunchAt,
    packaged: app.isPackaged,
    loginPath,
    keelFirst,
    chooseFolder,
    confirm: confirmRun,
    inform,
    chooseFile,
    testAlert: notify,
    push: (event) => {
      push(event);
      // A project added or removed, or git chosen: what the reader reads may have changed.
      if (event === 'state.changed') void watcher?.kick();
    },
    view: () => reader.view(),
    seen: (seq) => focus.read(seq),
    // Open: a copy of the committed docs (or an epic result in place) to the browser; W9's sink in its place when set.
    // The project, the item and the facts from one view (open.ts openListed).
    open: async (item, view, diff) => {
      const git = await parts.git();
      if (git === null) return { done: false, why: 'git was not found: choose it in the settings' };
      // Open reads each data file's roles through keel doc-roles (W12 review round 1, owner ruling 2026-11-23).
      const keel = await keelOf({ appDir, loginPath, keelFirst })();
      if (keel === null) return { done: false, why: 'keel was not found: choose it in the settings' };
      const sink = seams.openSink === null ? null : openFileSink(seams.openSink);
      return openListed(item, view, (await loadProjects(appDir)).value.projects, {
        appDir,
        git,
        keel,
        runOptions: parts.runOptions,
        // The reader's runner for the project, so an old git it knows costs Open nothing (W12 review round 1 nit, open.ts:132).
        runnerFor: (root) => reader.runnerFor(root),
        openUrl: async (url) => (sink === null ? shell.openExternal(url) : sink(url)),
      }, diff === true);
    },
    // E-APPSIGN.W2, screen 3 and Code changes: the listed project, from the same view as the item.
    unit: async (item, view) => {
      const u = await unitParts(view);
      return typeof u === 'string' ? { found: false, why: u } : readUnit(item, view.git, u);
    },
    changes: async (item, view) => {
      const u = await unitParts(view);
      return typeof u === 'string' ? { done: false, why: u } : writeChanges(item, view.git, u);
    },
    // Mark sent: the mark in the app folder (in the handlers' queue); then the handler asks for a read now,
    // outside the queue, so the window gets waiting.changed (epic review round 1, index.ts:266).
    mark: async (item, sent) => {
      const view = reader.view();
      if (view.project === null) return { done: false, why: 'no project is listed' };
      await marks.set(view.project.id, item.id, sent, new Set(view.items.filter((i) => i.markable).map((i) => i.id)));
      return { done: true };
    },
    reread: async () => {
      await watcher?.kick();
    },
    // E-APPSIGN.W3: the owner's commands on the listed project, each checked, confirmed and run by run/run.ts.
    run: runCommand,
    stop: async (project, run) => {
      // E-APPRUN.W3: the project's live run terminal first (a keel check, a run entry, a free line), else today's.
      // E-RUNFIX.W5: a named run must be going; without one, today's path (the project's newest).
      const live = run === undefined ? runTerms?.list(project).find((r) => r.state === 'running') : runTerms?.list(project).find((r) => r.id === run && r.state === 'running');
      if (run !== undefined && live === undefined) return { done: false, why: 'that run is not going' };
      if (live?.id !== undefined && runTerms !== null) {
        const yes = await confirmRun({ title: 'Stop the run', folder: live.folder, line: live.line, detail: 'Stop interrupts it as Ctrl-C would. A merge stopped half-way leaves git mid-merge.' });
        if (!yes) return { done: false, why: 'cancelled: it still runs' };
        runTerms.stop(live.id);
        return { done: true };
      }
      return runs.stop(project, confirmRun);
    },
    // E-APPBUILD.W7: the bottom pane's terminals - its tabs, the one view shown in the pane's rectangle, Close on a
    // shell or Attach tab (a run's tab is refused), and the keyboard focus into a tab's view. One Dock for every view.
    terminals: () => ({ terminals: terminals.list() }),
    terminalDock: (tab, rect) => {
      const win = liveWindow();
      return win !== null && viewDock.show(win, tab, rect) ? { done: true } : { done: false, why: "that tab's view is not open" };
    },
    terminalClose: (tab) => {
      // A run's tab is its running run's: Stop… interrupts it, and its own view's Close stays as today.
      if (runTerms?.list().some((r) => r.id === String(tab) && r.view === true)) return { done: false, why: "a run's tab closes with its run: Stop… interrupts it, and its own view has Close" };
      return terminals.close(tab);
    },
    terminalFocus: (tab) => (viewDock.focus(tab) ? { done: true } : { done: false, why: "that tab's view is not open" }),
    // E-APPRUN.W3: the run terminals and today's runs, each once (a sign-off started there is in both).
    runs: () => {
      const view = reader.view();
      // E-APPRUN.W3: the close rule - an ended run whose item left the list, or past the newest ten, loses its view.
      runTerms?.prune(view.live.rows.map((r) => r.item?.code).filter((c): c is string => c !== undefined));
      // A run's line no router took yet is tried again when the window next reads its runs (E-APPRUN.W3).
      if ((runPoster?.pending().length ?? 0) > 0 && Date.now() - lastFlush > 15_000) {
        lastFlush = Date.now();
        void runPoster?.flush();
      }
      const project = view.project?.id ?? null;
      // E-RUNFIX.W5: a run terminal's run says whether its view is open (a running one is); the panel draws a
      // tab for an open run alone, so a finished run's tab goes with its view. A Runs record never has a view
      // (the item keeps its one line); runTerms' entries come first, so a run in both keeps the terminal's flag.
      const all = [
        ...(runTerms?.list(project) ?? []),
        ...runs.list(project).map((r) => ({ ...r, view: false })),
      ];
      const seen = new Set<string>();
      const merged = all.filter((r) => {
        const key = r.id ?? `${r.project}/${r.item}/${r.kind}/${r.startedAt}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      merged.sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
      return { runs: merged };
    },
    // E-APPSIGN.W4: the app's terminal, in a folder the main part found; the window named an item or a project.
    terminal: async (item, view) => {
      const u = await unitParts(view);
      if (typeof u === 'string') return { done: false, why: u };
      const folder = await terminalFolder(item, u);
      return typeof folder === 'string' ? terminals.open(folder) : { done: false, why: folder.why };
    },
    terminalProject: async (id) => {
      if (reader.view().project?.id !== id) return { done: false, why: 'that project is not the listed one' };
      const project = (await loadProjects(appDir)).value.projects.find((p) => p.id === id);
      return project === undefined ? { done: false, why: 'that project is no longer listed' } : terminals.open(project.path);
    },
    terminalHooks: async (id, force) => {
      if (reader.view().project?.id !== id) return { done: false, why: 'that project is not the listed one' };
      const project = (await loadProjects(appDir)).value.projects.find((p) => p.id === id);
      return project === undefined ? { done: false, why: 'that project is no longer listed' } : terminals.open(project.path, force ? 'keel hooks install --force' : 'keel hooks install');
    },
    handoff: async (id) => {
      // Review round 1 nit (handlers.ts:288): only the listed project, as terminalProject.
      if (reader.view().project?.id !== id) return { done: false, why: 'that project is not the listed one' };
      const h = runs.handoff(id);
      return h === null ? { done: false, why: 'no run of this project needs its line typed in a terminal' } : terminals.open(h.folder, h.line);
    },
    link: (link) => clicked(link),
    // E-APPLIVE.W3: a press on a router item, by its level after the floor (live/act.ts).
    // The epic review, I1: a doc or diff a router item opens is written in the Opens' queue, as Open's is; a web
    // link's address dialog is not held in it (round 2's nit).
    liveAct: (args, inOpens) => act({ ...actParts, open: queuedOpen(actParts.open, inOpens) }, args),
    liveLink: (args, inOpens) => openLiveLink({ ...actParts, open: queuedOpen(actParts.open, inOpens) }, args),
    liveCopy: (args) => copyAnswer(actParts, args),
    attachWorker: (name) => attachWorker(actParts, actParts.view(), name, { item: name, action: 'attach', kind: 'attach' }),
  });
  // The terminal windows' channels: each answered only for a terminal window's own frame (terminals checks the sender).
  // A terminal window's frame reaches its own shell; a run view's own frame reaches its run terminal (E-APPRUN.W3).
  ipcMain.on(TERM_INPUT, (event, data) => {
    if (!terminals.input(event, data)) runTerms?.input(event, data);
  });
  ipcMain.on(TERM_SIZE, (event, value) => {
    if (!terminals.size(event, value)) runTerms?.size(event, value);
  });
  ipcMain.on(TERM_ACK, (event, count) => {
    if (!terminals.ack(event, count)) runTerms?.ack(event, count);
  });
  ipcMain.on(TERM_CLOSE, (event) => {
    if (runTerms?.allowed(event) === true) runTerms.close(event.sender.id);
  });
  ipcMain.handle(TERM_LINK, async (event, url) => (terminals.allowed(event) || runTerms?.allowed(event) === true ? clicked(url) : { done: false, why: 'refused' }));
  // Every request and its answer in the trace, but for the three the window polls (unless refused or failed).
  const answer = dispatcher(expected, handlers);
  const QUIET = new Set(['state.get', 'waiting.get', 'run.get', 'terminal.get', 'terminal.dock']);
  ipcMain.handle(ASK_CHANNEL, async (event, call) => {
    const name = typeof (call as { name?: unknown } | null)?.name === 'string' ? (call as { name: string }).name : '?';
    const loud = !QUIET.has(name);
    if (loud) log(`request ${name} ${traceValue((call as { args?: unknown } | null)?.args ?? null)} from contents ${event.sender.id}`);
    const a = await answer(event, call);
    if ('refused' in a) log(`request ${name}: refused by the bridge (${a.refused}): nothing ran`);
    else if ('failed' in a) log(`request ${name}: failed: ${a.failed}`);
    else if (loud) log(`request ${name}: answered ${traceValue(a.value)}`);
    return a;
  });
  started = true;
  log(`Keel ${app.getVersion()}, build ${BUILD}`);
  openMain();
  await watcher.start();
}

if (!app.requestSingleInstanceLock()) {
  secondLaunch((text) => process.stderr.write(text));
  app.quit();
} else {
  app.on('web-contents-created', (_event, contents) => lockDown(contents));
  app.on('second-instance', () => {
    // W5, the owner's live check: the window says a newer launch quit and this build stays, not only stdout.
    const at = new Date();
    secondLaunchAt = `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
    log(`second launch at ${secondLaunchAt}: it quit; this Keel (${BUILD}) stays`);
    push('state.changed');
    if (started) openMain();
  });
  // The Dock icon clicked: the window comes back, or comes forward.
  app.on('activate', () => {
    if (started) openMain();
  });
  // The app stays running with no window, so alerts still come (DEC-77); Cmd-Q quits it.
  // W3: quitting while a run goes asks first; on Quit anyway the run goes on, the owner's (no group kill).
  let quitAsked = false;
  app.on('before-quit', (event) => {
    if (quitAsked || !(runs.running() || (runTerms?.running() ?? false))) return;
    event.preventDefault();
    const choice = dialog.showMessageBoxSync({ type: 'warning', buttons: ['Keep Keel open', 'Stop it and quit'], defaultId: 0, cancelId: 0, noLink: true, message: 'A command still runs. Stop it and quit Keel?', detail: 'It is interrupted as Ctrl-C would. A merge stopped half-way leaves git mid-merge in its folder.' });
    if (choice === 1) {
      quitAsked = true;
      runs.stopAll();
      runTerms?.stopAll();
      // Let every stopped run's end line out before the app goes (E-APPRUN.W3: a quit posts stopped).
      void runTerms?.whenIdle().then(() => app.quit());
      if (runTerms === null) app.quit();
    }
  });
  // W4: quitting hangs up every terminal's shell, as closing its window does.
  app.on('will-quit', () => {
    terminals.closeAll();
    runTerms?.closeAll();
    // E-APPHIST.W2: the records' connections, each closed once.
    closeRecords();
  });
  app.on('window-all-closed', () => {
    if (quitWhenAllClosed()) app.quit();
  });
  // keel://wu/<id> only (alerter/link.ts): it points the window at that work unit; any other link opens nothing.
  app.on('open-url', (event, url) => {
    event.preventDefault();
    if (openLink(url, focus)) pointed();
  });
  app
    .whenReady()
    .then(start)
    .catch((e: unknown) => {
      dialog.showErrorBox('Keel could not start', plain(e instanceof Error ? e.message : String(e), 500));
      app.quit();
    });
}
