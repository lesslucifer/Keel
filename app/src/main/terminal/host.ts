// The app's terminal shells (E-APPSIGN.W4; E-APPBUILD.W7: each a view of its own inside the main window) - the
// owner's login shell on his login PATH in a folder the main part checked (an item's worktree from git worktree
// list, or the project's main folder). The pseudo-terminal is held here, behind an injected spawn (the real one is
// node-pty, terminal/pty.ts; keel check installs nothing native, so its tests inject one). Only a terminal view's
// main frame on the terminal page may send keystrokes, a size or a link, and only to its own shell: the main
// window, which draws workers' text, is never one of them. A button's line is typed into the shell, never followed
// by Return: it runs only when the owner presses it. Nothing here reads what the shell says.

import { stat, realpath } from 'node:fs/promises';
import path from 'node:path';
import type { Change, Terminal } from '../../shared/contract.ts';
import { TERM_COLS, TERM_EXIT, TERM_HIGH_WATER, TERM_INPUT_CAP, TERM_LOW_WATER, TERM_OUTPUT, TERM_ROWS } from '../../shared/terminal.ts';
import { senderRefusal, type EventLike } from '../bridge.ts';
import { childEnv } from '../env.ts';
import type { Log } from '../log.ts';
import { keelFirst } from '../router/args.ts';

/** The part of a pseudo-terminal the host uses (node-pty's IPty). */
export interface PtyLike {
  onData(cb: (data: string) => void): void;
  onExit(cb: (code: number | null) => void): void;
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(signal?: string): void;
  /** Stop reading the shell's output (node-pty's pause), so the shell blocks on a full pipe; resume reads again. */
  pause(): void;
  resume(): void;
}

export type SpawnPty = (file: string, args: readonly string[], options: { cwd: string; env: Record<string, string>; cols: number; rows: number }) => PtyLike;

/** A terminal view as the host sees it (Electron's WebContentsView behind it). */
export interface TermViewLike {
  readonly contentsId: number;
  isDestroyed(): boolean;
  send(channel: string, value: unknown): void;
  focus(): void;
  /** Remove it from the window and destroy it (Close, or quitting). */
  destroy(): void;
}

/** What kind of terminal a tab is: a shell the owner types in, or an Attach to a worker's claude session. */
export type TermKind = 'shell' | 'attach';

/** What `open` says: done with the tab, or why not. */
export type OpenAnswer = Change & { tab?: number; reused?: boolean };

export interface HostParts {
  spawn: SpawnPty;
  /** The owner's login shell (absolute). */
  shell: string;
  /** The shell's environment: his login PATH in it (shellEnv). */
  env: Record<string, string>;
  /** A new view inside the main window, loading the terminal page; `closed` is called when it goes away. */
  makeView(title: string, closed: () => void): TermViewLike;
  /** The page(s) a terminal view may send from. */
  pages: readonly string[];
  /** The view's terminal changed (opened, ended or closed): the window reads its tabs again. */
  changed?: () => void;
  /** The unpackaged run's trace (log.ts): refused sends, shell starts and their outcome. */
  log?: Log;
}

/** The hand-off line's longest form (it is typed, so a longer one is refused). */
export const TYPED_LINE_CAP = 8000;

const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

interface Session {
  view: TermViewLike;
  kind: TermKind;
  /** Attach and the worker, or Shell and the folder's last name (a second shell there numbered). */
  label: string;
  /** The worker an Attach is for, so a second Attach shows its tab and types nothing. */
  worker: string | null;
  folder: string;
  typed: string | null;
  pty: PtyLike | null;
  ended: boolean;
  opened: Date;
  /** Output sent to the page and not yet acknowledged as drawn. */
  unacked: number;
  paused: boolean;
}

/** The environment a terminal's shell gets: the app's own, his login PATH, the app's keel folder first, a terminal's TERM; Electron's own variables left out. */
export function shellEnv(base: Readonly<Record<string, string | undefined>>, loginPath: readonly string[], keelDir?: string): Record<string, string> {
  const env = childEnv(base);
  if (loginPath.length > 0) env.PATH = loginPath.join(':');
  // E-APPBUNDLE.W5: the app's keel leads, so `keel claude` and `keel router session` typed here are the app's own.
  if (keelDir !== undefined) env.PATH = keelFirst(keelDir, env.PATH);
  env.TERM = 'xterm-256color';
  env.COLORTERM = 'truecolor';
  env.TERM_PROGRAM = 'Keel';
  if (env.LANG === undefined || env.LANG === '') env.LANG = 'en_US.UTF-8';
  return env;
}

/** The owner's login shell: the account's shell when it is an absolute path to a program, else /bin/zsh. */
export function loginShell(accountShell: string | null | undefined): string {
  return typeof accountShell === 'string' && path.isAbsolute(accountShell) && !CONTROL.test(accountShell) ? accountShell : '/bin/zsh';
}

/** Why `folder` is not one a terminal opens in, or null: absolute, its own real path, a folder. */
export async function folderRefusal(folder: string): Promise<string | null> {
  if (typeof folder !== 'string' || !path.isAbsolute(folder) || CONTROL.test(folder)) return 'the folder has a name the app does not open a terminal in';
  try {
    const st = await stat(folder);
    if (!st.isDirectory()) return `${folder} is not a folder`;
    await realpath(folder);
  } catch {
    return `${folder} is not there`;
  }
  return null;
}

function inBounds(n: unknown, b: { min: number; max: number }): n is number {
  return typeof n === 'number' && Number.isInteger(n) && n >= b.min && n <= b.max;
}

export interface OpenOptions {
  kind?: TermKind;
  /** The worker an Attach is for. */
  worker?: string;
}

export class TerminalHost {
  private readonly parts: HostParts & { env: Record<string, string> };
  private readonly sessions = new Map<number, Session>();

  constructor(parts: HostParts) {
    this.parts = parts;
  }

  /** The shell's environment, once the login PATH is read (index.ts start). */
  setEnv(env: Record<string, string>): void {
    this.parts.env = env;
  }

  /** How many terminal views are open. */
  count(): number {
    return this.sessions.size;
  }

  /** The open shells and Attach sessions, in the order they opened. */
  list(): Terminal[] {
    return [...this.sessions.values()]
      .sort((a, b) => a.opened.getTime() - b.opened.getTime() || a.view.contentsId - b.view.contentsId)
      .map((s) => ({ tab: s.view.contentsId, kind: s.kind, label: s.label, ended: s.ended, opened: s.opened.toISOString() }));
  }

  /** The label a shell gets in its folder: Shell and the folder's last name, a second shell there numbered. */
  private shellLabel(folder: string): string {
    const base = `Shell ${path.basename(folder) || folder}`;
    const same = [...this.sessions.values()].filter((s) => s.kind === 'shell' && s.folder === folder).length;
    return same === 0 ? base : `${base} ${String(same + 1)}`;
  }

  /**
   * Open a terminal view in `folder` (checked here again). `typed`: a button's checked line, typed into the shell
   * once it first speaks, never followed by Return (a router item's command too, E-APPLIVE.W3 and the owner's
   * ruling of 2026-11-30): it runs when he presses Return. The shell starts on the page's first size. An Attach
   * for a worker that already has a tab shows that tab and types nothing.
   */
  async open(folder: string, typed: string | null = null, opts: OpenOptions = {}): Promise<OpenAnswer> {
    const kind: TermKind = opts.kind ?? 'shell';
    const worker = kind === 'attach' ? opts.worker ?? null : null;
    if (worker !== null) {
      const had = [...this.sessions.values()].find((s) => s.kind === 'attach' && s.worker === worker);
      if (had !== undefined) {
        this.log(`terminal ${had.view.contentsId}: ${worker} already has an Attach tab; showing it and typing nothing`);
        return { done: true, tab: had.view.contentsId, reused: true };
      }
    }
    const why = await folderRefusal(folder);
    if (why !== null) return { done: false, why };
    if (typed !== null && (typed === '' || typed.length > TYPED_LINE_CAP || CONTROL.test(typed))) return { done: false, why: 'that line cannot be typed into a terminal (empty, too long, or a control character in it)' };
    const label = kind === 'attach' ? `Attach${worker === null ? '' : ` ${worker}`}` : this.shellLabel(folder);
    let id = -1;
    let view: TermViewLike;
    try {
      view = this.parts.makeView(`Terminal — ${folder}`, () => this.closed(id));
    } catch (e) {
      return { done: false, why: `a terminal view could not be made: ${(e as Error).message}` };
    }
    id = view.contentsId;
    this.sessions.set(id, { view, kind, label, worker, folder, typed, pty: null, ended: false, opened: new Date(), unacked: 0, paused: false });
    this.log(`terminal ${id}: ${kind} view opened in ${folder}${typed === null ? '' : ', a line to type'}; the shell starts on the page's first size`);
    this.parts.changed?.();
    return { done: true, tab: id };
  }

  /** The session `event` may act on: a terminal view's own main frame on the terminal page; else null. */
  private sessionOf(event: EventLike, what: string): Session | null {
    const s = this.sessions.get(event.sender.id);
    const frame = event.senderFrame === null || event.senderFrame === undefined ? 'none' : `${String(event.senderFrame.url)}${event.senderFrame.parent === null ? '' : ' (a subframe)'}`;
    if (s === undefined || s.view.isDestroyed()) {
      this.log(`terminal: refused ${what} from contents ${event.sender.id}, frame ${frame}: not an open terminal view`);
      return null;
    }
    const why = senderRefusal(event, { contentsId: s.view.contentsId, pages: this.parts.pages });
    if (why !== null) this.log(`terminal: refused ${what} from contents ${event.sender.id}, frame ${frame}: ${why} (expected ${this.parts.pages.join(' or ')})`);
    return why === null ? s : null;
  }

  private log(line: string): void {
    this.parts.log?.(line);
  }

  /** Keystrokes from a terminal page, to its own shell only; false (nothing written) for any other sender or value. */
  input(event: EventLike, data: unknown): boolean {
    const s = this.sessionOf(event, 'input');
    if (s === null || s.pty === null || s.ended) return false;
    if (typeof data !== 'string' || data === '' || data.length > TERM_INPUT_CAP) return false;
    s.pty.write(data);
    return true;
  }

  /** The page's size: the first one starts the shell, the next ones resize it. False for any other sender or value. */
  size(event: EventLike, value: unknown): boolean {
    const s = this.sessionOf(event, 'size');
    if (s === null || s.ended) return false;
    if (typeof value !== 'object' || value === null) return false;
    const { cols, rows } = value as { cols?: unknown; rows?: unknown };
    if (!inBounds(cols, TERM_COLS) || !inBounds(rows, TERM_ROWS)) {
      this.log(`terminal ${s.view.contentsId}: refused size ${JSON.stringify(value)}`);
      return false;
    }
    if (s.pty !== null) {
      s.pty.resize(cols, rows);
      return true;
    }
    this.startShell(s, cols, rows);
    return true;
  }

  /**
   * The page drew `count` characters of output (xterm.js's write callback). Flow control (review round 1,
   * host.ts:178): the shell is paused while more than TERM_HIGH_WATER characters wait to be drawn and resumed
   * below TERM_LOW_WATER, so a flood (yes, a large cat) never grows the main part's memory or the IPC queue
   * without bound. False for any other sender or value.
   */
  ack(event: EventLike, count: unknown): boolean {
    const s = this.sessionOf(event, 'ack');
    if (s === null || typeof count !== 'number' || !Number.isInteger(count) || count < 0) return false;
    s.unacked = Math.max(0, s.unacked - count);
    if (s.paused && s.unacked < TERM_LOW_WATER && s.pty !== null && !s.ended) {
      s.paused = false;
      s.pty.resume();
      this.log(`terminal ${s.view.contentsId}: resumed the shell`);
    }
    return true;
  }

  /**
   * The view's page loaded again (a reload, View > Reload): output in flight to the old page is never
   * acknowledged, so the count starts again and a paused shell resumes (fix review's nit, host.ts:213).
   */
  pageLoaded(id: number): void {
    const s = this.sessions.get(id);
    if (s === undefined) return;
    s.unacked = 0;
    if (s.paused && s.pty !== null && !s.ended) {
      s.paused = false;
      s.pty.resume();
      this.log(`terminal ${id}: its page loaded again; resumed the shell`);
    }
  }

  /** Whether `event` is a terminal page allowed to ask (its link clicks). */
  allowed(event: EventLike): boolean {
    return this.sessionOf(event, 'link') !== null;
  }

  private startShell(s: Session, cols: number, rows: number): void {
    let pty: PtyLike;
    this.log(`terminal ${s.view.contentsId}: first size ${cols}x${rows}; starting ${this.parts.shell} -l in ${s.folder}`);
    try {
      pty = this.parts.spawn(this.parts.shell, ['-l'], { cwd: s.folder, env: this.parts.env, cols, rows });
    } catch (e) {
      this.log(`terminal ${s.view.contentsId}: the shell did not start: ${e instanceof Error ? e.message : String(e)}`);
      s.ended = true;
      this.send(s, TERM_OUTPUT, `\r\nKeel could not start ${this.parts.shell}: ${e instanceof Error ? e.message : String(e)}\r\n`);
      this.send(s, TERM_EXIT, null);
      this.parts.changed?.();
      return;
    }
    s.pty = pty;
    this.log(`terminal ${s.view.contentsId}: the shell started`);
    let first = true;
    pty.onData((data) => {
      this.send(s, TERM_OUTPUT, data);
      s.unacked += data.length;
      if (!s.paused && s.unacked > TERM_HIGH_WATER) {
        s.paused = true;
        pty.pause();
        this.log(`terminal ${s.view.contentsId}: paused the shell, ${s.unacked} characters not yet drawn`);
      }
      if (first) {
        first = false;
        this.log(`terminal ${s.view.contentsId}: the shell's first output (${data.length} characters)${s.typed === null ? '' : '; typing the line, no Return'}`);
        // Typed once the shell first speaks, so its line editor has it. Never Return, a router item's command
        // too (the owner's ruling of 2026-11-30, round 1 host.ts:252): the owner reads it and presses Return.
        if (s.typed !== null && !s.ended) pty.write(s.typed);
      }
    });
    pty.onExit((code) => {
      this.log(`terminal ${s.view.contentsId}: the shell ended, exit ${String(code)}`);
      s.ended = true;
      this.send(s, TERM_EXIT, typeof code === 'number' ? code : null);
      this.parts.changed?.();
    });
  }

  private send(s: Session, channel: string, value: unknown): void {
    if (!s.view.isDestroyed()) s.view.send(channel, value);
  }

  /** A view moved the keyboard focus into its tab's contents; false when it has no live view. */
  focus(tab: number): boolean {
    const s = this.sessions.get(tab);
    if (s === undefined || s.view.isDestroyed()) return false;
    try {
      s.view.focus();
      return true;
    } catch {
      return false;
    }
  }

  /** The owner's Close: its shell is hung up and its view destroyed. False when that tab is not open. */
  close(tab: number): Change {
    const existed = this.closed(tab);
    if (!existed) return { done: false, why: 'that terminal is not open' };
    this.parts.changed?.();
    return { done: true };
  }

  /** A terminal view went away: its shell is hung up. True when it was open here. */
  private closed(id: number): boolean {
    const s = this.sessions.get(id);
    if (s === undefined) return false;
    this.sessions.delete(id);
    this.log(`terminal ${id}: view closed${s.pty !== null && !s.ended ? '; hanging up its shell' : ''}`);
    if (s.pty !== null && !s.ended) {
      try {
        s.pty.kill('SIGHUP');
      } catch {
        // Already gone.
      }
    }
    try {
      if (!s.view.isDestroyed()) s.view.destroy();
    } catch {
      // gone
    }
    return true;
  }

  /** Quitting: every shell hung up. */
  closeAll(): void {
    for (const id of [...this.sessions.keys()]) this.closed(id);
  }
}
