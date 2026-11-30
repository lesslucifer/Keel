// The app's terminal windows (E-APPSIGN.W4; the owner's ruling of 2026-11-29, decisions 7 and 8): each a
// window of its own holding one shell - the owner's login shell on his login PATH - in a folder the main
// part checked (an item's worktree from git worktree list, or the project's main folder). The pseudo-
// terminal is held here, behind an injected spawn (the real one is node-pty, terminal/pty.ts; keel check
// installs nothing native, so its tests inject one). Only a terminal window's main frame on the terminal
// page may send keystrokes, a size or a link, and only to its own shell: the main window, which draws
// workers' text, is never one of them. A button's hand-off line is typed into the shell, never followed
// by Return: it runs only when the owner presses it. Nothing here reads what the shell says.

import { stat, realpath } from 'node:fs/promises';
import path from 'node:path';
import type { Change } from '../../shared/contract.ts';
import { TERM_COLS, TERM_EXIT, TERM_HIGH_WATER, TERM_INPUT_CAP, TERM_LOW_WATER, TERM_OUTPUT, TERM_ROWS } from '../../shared/terminal.ts';
import { senderRefusal, type EventLike } from '../bridge.ts';
import type { Log } from '../log.ts';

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

/** A terminal window as the host sees it (Electron's BrowserWindow behind it). */
export interface TermWindowLike {
  readonly contentsId: number;
  isDestroyed(): boolean;
  send(channel: string, value: unknown): void;
  focus(): void;
}

export interface HostParts {
  spawn: SpawnPty;
  /** The owner's login shell (absolute). */
  shell: string;
  /** The shell's environment: his login PATH in it (shellEnv). */
  env: Record<string, string>;
  /** A new terminal window, loading the terminal page; `closed` is called when it closes. */
  makeWindow(title: string, closed: () => void): TermWindowLike;
  /** The page(s) a terminal window may send from. */
  pages: readonly string[];
  /** The unpackaged run's trace (log.ts): refused sends, shell starts and their outcome. */
  log?: Log;
  /** How long the shell's output must stay quiet before a pressed command is typed with Return (ms; RUN_SETTLE_MS when left out). */
  settleMs?: number;
}

/** A router command's line and Return wait until the shell has said nothing for this long, so a banner or an rc file's question does not take them. */
export const RUN_SETTLE_MS = 400;

/** The hand-off line's longest form (it is typed, so a longer one is refused). */
export const TYPED_LINE_CAP = 8000;

const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

interface Session {
  win: TermWindowLike;
  folder: string;
  typed: string | null;
  /** E-APPLIVE.W3: Return follows the typed line (a router item's command the owner pressed). */
  run: boolean;
  pty: PtyLike | null;
  ended: boolean;
  /** Output sent to the page and not yet acknowledged as drawn. */
  unacked: number;
  paused: boolean;
  /** A pending typing of a run line, waiting for the shell to go quiet. */
  settle: ReturnType<typeof setTimeout> | null;
}

/** The environment a terminal's shell gets: the app's own, his login PATH, a terminal's TERM; Electron's own variables left out. */
export function shellEnv(base: Readonly<Record<string, string | undefined>>, loginPath: readonly string[]): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(base)) {
    if (v === undefined || k.startsWith('ELECTRON_') || k === 'NODE_OPTIONS' || k.startsWith('npm_')) continue;
    env[k] = v;
  }
  if (loginPath.length > 0) env.PATH = loginPath.join(':');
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

  /** How many terminal windows are open. */
  count(): number {
    return this.sessions.size;
  }

  /**
   * Open a terminal window in `folder` (checked here again). `typed`: a button's checked line, typed into
   * the shell once it first speaks, followed by Return only with `run` (E-APPLIVE.W3: a router item's command
   * the owner pressed; he watches it there and can stop it). The shell starts when the page sends its size.
   */
  async open(folder: string, typed: string | null = null, run = false): Promise<Change> {
    const why = await folderRefusal(folder);
    if (why !== null) return { done: false, why };
    if (typed !== null && (typed === '' || typed.length > TYPED_LINE_CAP || CONTROL.test(typed))) return { done: false, why: 'that line cannot be typed into a terminal (empty, too long, or a control character in it)' };
    let id = -1;
    const win = this.parts.makeWindow(`Terminal — ${folder}`, () => this.closed(id));
    id = win.contentsId;
    this.sessions.set(id, { win, folder, typed, run: typed !== null && run, pty: null, ended: false, unacked: 0, paused: false, settle: null });
    this.log(`terminal ${id}: window opened in ${folder}${typed === null ? '' : run ? ', a line to type and run' : ', a line to type'}; the shell starts on the page's first size`);
    return { done: true };
  }

  /** The session `event` may act on: a terminal window's own main frame on the terminal page; else null. */
  private sessionOf(event: EventLike, what: string): Session | null {
    const s = this.sessions.get(event.sender.id);
    const frame = event.senderFrame === null || event.senderFrame === undefined ? 'none' : `${String(event.senderFrame.url)}${event.senderFrame.parent === null ? '' : ' (a subframe)'}`;
    if (s === undefined || s.win.isDestroyed()) {
      this.log(`terminal: refused ${what} from contents ${event.sender.id}, frame ${frame}: not an open terminal window`);
      return null;
    }
    const why = senderRefusal(event, { contentsId: s.win.contentsId, pages: this.parts.pages });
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
      this.log(`terminal ${s.win.contentsId}: refused size ${JSON.stringify(value)}`);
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
      this.log(`terminal ${s.win.contentsId}: resumed the shell`);
    }
    return true;
  }

  /**
   * The window's page loaded again (a reload, View > Reload): output in flight to the old page is never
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
    this.log(`terminal ${s.win.contentsId}: first size ${cols}x${rows}; starting ${this.parts.shell} -l in ${s.folder}`);
    try {
      pty = this.parts.spawn(this.parts.shell, ['-l'], { cwd: s.folder, env: this.parts.env, cols, rows });
    } catch (e) {
      this.log(`terminal ${s.win.contentsId}: the shell did not start: ${e instanceof Error ? e.message : String(e)}`);
      s.ended = true;
      this.send(s, TERM_OUTPUT, `\r\nKeel could not start ${this.parts.shell}: ${e instanceof Error ? e.message : String(e)}\r\n`);
      this.send(s, TERM_EXIT, null);
      return;
    }
    s.pty = pty;
    this.log(`terminal ${s.win.contentsId}: the shell started`);
    let first = true;
    pty.onData((data) => {
      this.send(s, TERM_OUTPUT, data);
      s.unacked += data.length;
      if (!s.paused && s.unacked > TERM_HIGH_WATER) {
        s.paused = true;
        pty.pause();
        this.log(`terminal ${s.win.contentsId}: paused the shell, ${s.unacked} characters not yet drawn`);
      }
      if (first) {
        first = false;
        this.log(`terminal ${s.win.contentsId}: the shell's first output (${data.length} characters)${s.typed === null ? '' : s.run ? '; the line and Return wait for the shell to go quiet' : '; typing the line, no Return'}`);
        // Typed once the shell first speaks, so its line editor has it (no Return: the owner runs it).
        if (s.typed !== null && !s.run && !s.ended) pty.write(s.typed);
      }
      // A pressed router command: its line and Return only once the shell has gone quiet (its prompt drawn,
      // a banner or an rc file's output done), each output starting the wait again; typed once.
      if (s.run && s.typed !== null && !s.ended) {
        if (s.settle !== null) clearTimeout(s.settle);
        const typed = s.typed;
        s.settle = setTimeout(() => {
          s.settle = null;
          if (s.ended || s.typed === null) return;
          s.typed = null;
          this.log(`terminal ${s.win.contentsId}: the shell went quiet; typing the line and Return`);
          pty.write(`${typed}\r`);
        }, this.parts.settleMs ?? RUN_SETTLE_MS);
      }
    });
    pty.onExit((code) => {
      this.log(`terminal ${s.win.contentsId}: the shell ended, exit ${String(code)}`);
      s.ended = true;
      if (s.settle !== null) clearTimeout(s.settle);
      s.settle = null;
      this.send(s, TERM_EXIT, typeof code === 'number' ? code : null);
    });
  }

  private send(s: Session, channel: string, value: unknown): void {
    if (!s.win.isDestroyed()) s.win.send(channel, value);
  }

  /** A terminal window closed: its shell is hung up. */
  closed(id: number): void {
    const s = this.sessions.get(id);
    if (s === undefined) return;
    this.sessions.delete(id);
    if (s.settle !== null) clearTimeout(s.settle);
    s.settle = null;
    this.log(`terminal ${id}: window closed${s.pty !== null && !s.ended ? '; hanging up its shell' : ''}`);
    if (s.pty !== null && !s.ended) {
      try {
        s.pty.kill('SIGHUP');
      } catch {
        // Already gone.
      }
    }
  }

  /** Quitting: every shell hung up. */
  closeAll(): void {
    for (const id of [...this.sessions.keys()]) this.closed(id);
  }
}
