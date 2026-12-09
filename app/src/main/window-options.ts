// The window's options and policies, pinned here so a unit test holds each one (Electron's security
// checklist): no Node in the window, isolation and the sandbox on, a strict CSP, the app's own page
// only, every navigation, new window, webview and permission refused - and the app keeps running
// when its window closes (DEC-77: alerts still come).

import path from 'node:path';

/** The app's own page, served by the app:// scheme (never file://). */
export const APP_PAGE = 'app://keel/index.html';

/** The packaged CSP: the app's own script, style and images; nothing else (no font-src: the system font, DEC-72). */
export const CSP = ["default-src 'none'", "script-src 'self'", "style-src 'self'", "img-src 'self'", "base-uri 'none'", "form-action 'none'"].join('; ');

/** E-APPSIGN.W4: the terminal window's page, served by the same scheme from its own folder. */
export const TERMINAL_PAGE = 'app://terminal/index.html';

/**
 * The terminal page's CSP: the packaged one, but styles may be inline - xterm.js themes its rows with a
 * style element. Still no script but the page's own, no fetch, no frame.
 */
export const TERMINAL_CSP = ["default-src 'none'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self'", "base-uri 'none'", "form-action 'none'"].join('; ');

/** Vite's dev server under electron-forge start: http on localhost, a port, the root path. */
const DEV_SERVER = /^http:\/\/localhost:(\d{1,5})\/$/;

export interface Where {
  /** app.isPackaged */
  packaged: boolean;
  /** Forge's MAIN_WINDOW_VITE_DEV_SERVER_URL, set only under electron-forge start. */
  devServer?: string;
}

function devPort(devServer: string): string {
  const m = DEV_SERVER.exec(devServer);
  if (m === null) throw new Error(`refused dev server: ${JSON.stringify(devServer)}`);
  return m[1] as string;
}

/**
 * The CSP for where the app runs. Packaged, or with no dev server: the packaged one. Unpackaged
 * under Vite's dev server only: React's refresh preamble is an inline script, Vite injects styles
 * as <style> elements, and its live reload talks over a localhost websocket - those three and no more.
 */
export function csp(where: Where): string {
  if (where.packaged || where.devServer === undefined) return CSP;
  const port = devPort(where.devServer);
  return [
    "default-src 'none'",
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self'",
    `connect-src 'self' ws://localhost:${port}`,
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
}

/**
 * Forge's MAIN_WINDOW_VITE_DEV_SERVER_URL as the page URL the window reports (root slash added), and
 * only when not packaged; undefined in a build. Anything but http on localhost with a port throws.
 */
export function devServerOf(packaged: boolean, raw: string | undefined): string | undefined {
  if (packaged || raw === undefined) return undefined;
  let href: string;
  try {
    href = new URL(raw).href;
  } catch {
    throw new Error(`refused dev server: ${JSON.stringify(raw)}`);
  }
  devPort(href);
  return href;
}

/** The terminal page's CSP for where the app runs; under Vite's dev server, its websocket too. */
export function terminalCsp(where: Where): string {
  if (where.packaged || where.devServer === undefined) return TERMINAL_CSP;
  const port = devPort(where.devServer);
  return [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self'",
    `connect-src 'self' ws://localhost:${port}`,
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
}

/** The pages a terminal window may show and send from: the terminal page; unpackaged under Vite, its dev server's page. */
export function terminalPages(where: Where): string[] {
  if (where.packaged || where.devServer === undefined) return [TERMINAL_PAGE];
  devPort(where.devServer);
  return [where.devServer];
}

/** A terminal window's options: its own preload (window.keelTerm only), the same locked webPreferences. */
export function terminalWindowOptions(preload: string, title: string) {
  return { width: 820, height: 520, minWidth: 360, minHeight: 200, title, show: true, backgroundColor: '#1e1e1e', webPreferences: webPreferences(preload) };
}

const CSP_META = /(<meta\s+http-equiv="Content-Security-Policy"\s+content=")([^"]*)("\s*\/?>)/gi;

/**
 * `html` with its one CSP meta tag's content set to `policy`. The page ships with the packaged CSP;
 * the renderer's Vite config swaps in the dev one only while serving under electron-forge start.
 */
export function withCsp(html: string, policy: string): string {
  if (/["<>&\u0000-\u001f\u007f]/.test(policy)) throw new Error('refused policy: it holds a double quote, a bracket, an ampersand or a control character');
  const found = html.match(CSP_META)?.length ?? 0;
  if (found !== 1) throw new Error(`the page must hold one CSP meta tag; it holds ${found}`);
  return html.replace(CSP_META, (_m, open: string, _old: string, close: string) => `${open}${policy}${close}`);
}

/** The pages the window may show and ask from: the app page; unpackaged under Vite, the dev server's page instead. */
export function pages(where: Where): string[] {
  if (where.packaged || where.devServer === undefined) return [APP_PAGE];
  devPort(where.devServer);
  return [where.devServer];
}

export interface WebPrefs {
  preload: string;
  nodeIntegration: false;
  nodeIntegrationInWorker: false;
  nodeIntegrationInSubFrames: false;
  contextIsolation: true;
  sandbox: true;
  webSecurity: true;
  allowRunningInsecureContent: false;
  experimentalFeatures: false;
  webviewTag: false;
  navigateOnDragDrop: false;
  spellcheck: false;
  safeDialogs: true;
}

/** The window's webPreferences; `preload` must be the absolute path of the built preload script. */
export function webPreferences(preload: string): WebPrefs {
  if (typeof preload !== 'string' || !path.isAbsolute(preload)) throw new Error('the preload must be an absolute path');
  return {
    preload,
    nodeIntegration: false,
    nodeIntegrationInWorker: false,
    nodeIntegrationInSubFrames: false,
    contextIsolation: true,
    sandbox: true,
    webSecurity: true,
    allowRunningInsecureContent: false,
    experimentalFeatures: false,
    webviewTag: false,
    navigateOnDragDrop: false,
    spellcheck: false,
    safeDialogs: true,
  };
}

/**
 * The webPreferences of a page built under the e2e's hidden seam (KEEL_APP_HIDDEN, never packaged): the builder's
 * pinned prefs, and backgroundThrottling off, for a page never shown must still run timers, animation frames and
 * its visibility state as a shown one. Not hidden: the same prefs, nothing added. One function for the main
 * BrowserWindow and a terminal WebContentsView (E-APPBUILD.W9 review round 1, finding 2).
 */
export function hiddenPreferences<P extends object>(prefs: P, hidden: boolean): P & { backgroundThrottling?: false } {
  return hidden ? { ...prefs, backgroundThrottling: false } : prefs;
}

/** The BrowserWindow options: hidden until ready to show, the pinned webPreferences under the hidden seam's rule. */
export function windowOptions(preload: string, hidden = false) {
  return { width: 760, height: 560, minWidth: 520, minHeight: 400, title: 'Keel', show: false, webPreferences: hiddenPreferences(webPreferences(preload), hidden) };
}

/**
 * A terminal view's pinned webPreferences (E-APPBUILD.W7): its own preload, and the security floor a page in the
 * app holds. The hidden seam's rule comes from `hiddenPreferences`, the same one the main window takes.
 */
export function terminalWebPreferences(preload: string, hidden = false) {
  return hiddenPreferences({ preload, sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false }, hidden);
}

/** Whether the app shows and focuses its window: never under the e2e's hidden seam. */
export function mayShow(seams: { hidden: boolean }): boolean {
  return !seams.hidden;
}

/** will-navigate and will-frame-navigate: the window never leaves its page. */
export function mayNavigate(_url: string): boolean {
  return false;
}

/** setWindowOpenHandler: no new windows. */
export function openWindow(_url: string): { action: 'deny' } {
  return { action: 'deny' };
}

/** will-attach-webview: no webviews. */
export function mayAttachWebview(): boolean {
  return false;
}

/** The session's permission request handler: every permission denied. */
export function permissionRequest(_permission: string): boolean {
  return false;
}

/** The session's permission check handler: every permission denied. */
export function permissionCheck(_permission: string): boolean {
  return false;
}

/** window-all-closed: the app does not quit with its last window (DEC-77); alerts still come. */
export function quitWhenAllClosed(): boolean {
  return false;
}

/**
 * activate (the Dock icon clicked) or a second launch: open the window when none is open; replace a
 * window whose renderer is gone (crashed, killed, or never started), painted or not, for it can
 * never show the page; leave a live window that has not painted yet to its own first paint
 * (ready-to-show shows it, with no blank flash); else bring it forward.
 */
export function onActivate(state: { windowOpen: boolean; painted: boolean; rendererGone: boolean }): 'open' | 'show' | 'wait' | 'replace' {
  if (!state.windowOpen) return 'open';
  if (state.rendererGone) return 'replace';
  return state.painted ? 'show' : 'wait';
}

/** A window as onMainClosed needs it (Electron's BrowserWindow has on). */
export interface ClosingWindow {
  on(event: 'closed', listener: () => void): void;
}

/** What a main window's going away releases (E-APPBUILD.W7 fix round 1). */
export interface MainCloseParts {
  /** Whether this window is still the app's main window: false for the crashed one a replacement destroyed. */
  current(): boolean;
  /** The app's main window slot empties. */
  clearMain(): void;
  /** Its terminal views go with it and their shells hang up, so none stays listed with no view. */
  terminalsGone(): void;
}

/**
 * Bind a main window's one teardown (index.ts:227): the owner's Close and a crash's replacement both destroy it, and
 * `closed` follows either way, so the terminal views it held go then; the app's slot empties only for the window it
 * still held (the replace path cleared it before destroying).
 */
export function onMainClosed(win: ClosingWindow, parts: MainCloseParts): void {
  win.on('closed', () => {
    if (parts.current()) parts.clearMain();
    parts.terminalsGone();
  });
}

/**
 * One window's life, as onActivate reads it: painted once its first frame is ready (ready-to-show);
 * its renderer gone on render-process-gone, and alive again once a new renderer has a page (dom-ready,
 * as after Reload from the View menu), so a recovered window is shown, never replaced.
 */
export function windowLife(): { painted(): void; gone(): void; loaded(): void; state(): { painted: boolean; rendererGone: boolean } } {
  let painted = false;
  let rendererGone = false;
  return {
    painted: () => {
      painted = true;
    },
    gone: () => {
      rendererGone = true;
    },
    loaded: () => {
      rendererGone = false;
    },
    state: () => ({ painted, rendererGone }),
  };
}
