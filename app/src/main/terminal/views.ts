// A run terminal (E-APPRUN.W3; DEC-87 amended): each command the app runs is a pseudo-terminal held here and
// shown inside the main window as a view of its own. The view draws the run's words and its header; it never
// reaches a shell - no key from any frame is written (input closed, rule 3), and only the view's own main frame
// may send a size, an acknowledgement or a link for its own run. The main part tees the run's output to a file
// under the main checkout's .router/out/ (the last 5 MB, the newest 100 files kept), writes a record beside it,
// posts a start line after five seconds and an end line always (run/end.ts), stops a run at its limit (Ctrl-C,
// then a kill after 10 s, timed-out) and closes a run's view by the close rule (its item gone, past the newest
// 10 ended per project, or the owner's close). One run per item; different items run side by side, even in one
// folder (E-RUNFIX.W5's owner feedback), and a finished run hangs its shell up so none outlives it.
// The pty is behind an injected spawn: keel check installs nothing native, so its tests inject one.

import { closeSync, existsSync, fstatSync, ftruncateSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, rmSync, statSync, writeFileSync, writeSync, chmodSync } from 'node:fs';
import path from 'node:path';
import type { Change, Run, RunFrom, RunKind, RunState } from '../../shared/contract.ts';
import { TERM_EXIT, TERM_HEAD, TERM_HIGH_WATER, TERM_INPUT_CAP, TERM_LOW_WATER, TERM_OUTPUT, TERM_COLS, TERM_ROWS } from '../../shared/terminal.ts';
import { senderRefusal, type EventLike } from '../bridge.ts';
import type { Log } from '../log.ts';
import type { PtyLike, SpawnPty } from './host.ts';
import {
  cleanOutput,
  DEFAULT_LIMIT_MIN,
  endLine,
  endRecord,
  OUTPUT_CAP,
  isLost,
  KILL_AFTER_MS,
  lostEnd,
  OUTPUT_KEEP,
  outputPath,
  parseRecord,
  recordPath,
  recordText,
  secondsBetween,
  startLine,
  startRecord,
  stateOfExit,
  TAIL_LINES,
  tailLines,
  type RunRecord,
  type EndState,
} from '../run/end.ts';
import { closedLineArgs, closedProgramArgv } from '../run/values.ts';

/** A run view as the host sees it (Electron's WebContentsView inside the main window). */
export interface RunViewLike {
  readonly contentsId: number;
  isDestroyed(): boolean;
  send(channel: string, value: unknown): void;
  focus(): void;
  /** Remove it from the window and destroy it (the owner's close, or the close rule). */
  destroy(): void;
}

/** What a run terminal needs from the app. */
export interface RunTerminalsParts {
  /** The node-pty spawn (the real one in the app, a fake in tests). */
  spawn: SpawnPty;
  /** The owner's login shell (a free line runs in it). */
  shell: string;
  /** The shell's environment: his login PATH in it. */
  env: Record<string, string>;
  /** A new view inside the main window, showing its header and words; `closed` is called when it closes. */
  makeView(title: string, closed: () => void): RunViewLike;
  /** The page(s) a run view may send from. */
  pages: readonly string[];
  /** Post a run's line (start or end, with its tail) for `checkout`: the app's router in app mode, the inbox outside it. A promise when the road is async (the poster): finishing and quitting wait for it. */
  post(text: string, checkout: string): void | Promise<unknown>;
  /** The window's runs changed: read them again. */
  changed?: () => void;
  /** The unpackaged run's trace. */
  log?: Log;
  now?: () => Date;
  /** Whether a process lives, for a record left by a crash (default: signal 0). */
  alive?: (pid: number) => boolean;
  /** Tests only: the 5 s before a start line, a limit minute, and the 10 s before a limit's kill. */
  startAfterMs?: number;
  minuteMs?: number;
  killAfterMs?: number;
}

/** One run terminal starts: its item and action (the line's words), the folder, and the program (or the free line). */
export interface RunStart {
  project: string;
  /** The main checkout: the output file and the record go under its .router/out/. */
  main: string;
  /** The item's code as the line names it (live item code, or the git item's id). */
  item: string;
  action: string;
  kind: RunKind;
  /** Its label in the view's header, and in "a run is going here: …". */
  label: string;
  folder: string;
  /** A program run with no shell (keel, git, an entry's argv). */
  program?: string;
  args?: readonly string[];
  /** A free line, run in the owner's login shell with its input closed: -l -c "exec 0</dev/null" <line>. */
  line?: string;
  /** The limit in whole minutes; null: none (a sign-off waits on a key's touch). */
  limitMin: number | null;
  /** The window names the branch it is about, or null. */
  branch?: string | null;
  /** E-APPBUILD.W9: the router item's action it was pressed on, when that is not `item` (a git item's run). */
  from?: RunFrom;
  /** Called once when the run ends: the run as the window draws it. */
  onEnd?: (run: Run) => void;
}

/** What one terminal no longer keeps: its item leaves the store, or it is past the ended ones kept per project. */
export const ENDED_KEPT = 10;

/** The most words of a run kept for the window and its tail. */
export const WORDS_CAP = 200_000;

const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

/** A run's output file is kept under this many bytes while it writes; past it, it is cut to OUTPUT_CAP at once (E-APPRUN.W3 review round 1, finding 6). */
const TRIM_AT = 2 * 5 * 1024 * 1024;

interface Session {
  id: number;
  view: RunViewLike;
  run: Run;
  pty: PtyLike | null;
  startedAt: Date;
  endedAt: Date | null;
  outputPath: string;
  checkout: string;
  record: RunRecord;
  fd: number | null;
  /** The cleaned words so far, the last WORDS_CAP characters. */
  words: string;
  ended: boolean;
  stopped: boolean;
  timedOut: boolean;
  startTimer: NodeJS.Timeout | null;
  limitTimer: NodeJS.Timeout | null;
  killTimer: NodeJS.Timeout | null;
  unacked: number;
  paused: boolean;
  /** The bytes written to the output file so far (the run's bound is kept while it writes). */
  bytes: number;
  /** Output bytes left out of the file by its cuts so far (the cut line's count). */
  left: number;
  /** The bytes of the cut line at the file's head (0: no cut yet). */
  head: number;
  /** The run ended and closed its own view (E-RUNFIX.W5): its tab goes with the view, no terminal is left. */
  viewGone: boolean;
}

/** The state a run's end shows in its view's header. */
function headState(s: Session): string {
  if (!s.ended) return 'running';
  const code = s.run.code;
  return `${s.run.state}, exit ${code === null ? 'none' : String(code)}`;
}

export class RunTerminals {
  private readonly parts: RunTerminalsParts;
  private readonly sessions = new Map<number, Session>();
  /** Runs whose view the owner closed while they still go: they count as running until their pty ends. */
  private readonly closing = new Map<number, Session>();
  /** The lines being posted: a quit waits for them (E-APPRUN.W3 review round 1, finding 2). */
  private readonly pending = new Set<Promise<unknown>>();

  constructor(parts: RunTerminalsParts) {
    this.parts = parts;
  }

  private now(): Date {
    return this.parts.now?.() ?? new Date();
  }

  private log(line: string): void {
    this.parts.log?.(line);
  }

  /**
   * The runs the window draws, this project's (newest first) or the listed one's when `project` is given.
   * `view` says whether the run's view is open: a finished run destroyed its own view (finish), so only a
   * running run is dockable; an ended run stays here for its item's one line of end state (E-RUNFIX.W5).
   */
  list(project?: string | null): Run[] {
    return [...this.sessions.values()]
      .filter((s) => project === undefined || s.run.project === project)
      .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())
      .map((s) => ({ ...s.run, output: s.words.length > 16_000 ? s.words.slice(-16_000) : s.words, cut: s.words.length > 16_000, view: !s.ended }));
  }

  /** Whether any run is going (quitting asks first), a closed view's run until its pty ends. */
  running(): boolean {
    return [...this.sessions.values()].some((s) => !s.ended) || this.closing.size > 0;
  }

  /** The run of `project`'s item `item` still going, for the per-item lock: one run at a time from an item, whatever its folder. */
  runningOn(project: string, item: string): Run | null {
    for (const s of [...this.sessions.values(), ...this.closing.values()]) if (!s.ended && s.run.project === project && s.run.item === item) return s.run;
    return null;
  }

  /** The run whose folder is `folder` and still goes, for "a run is going here: …"; or null. A closed view's run still holds its folder until it ends. */
  runningIn(folder: string): Run | null {
    for (const s of [...this.sessions.values(), ...this.closing.values()]) if (!s.ended && s.run.folder === folder) return s.run;
    return null;
  }

  /**
   * Start one run in its folder. Refused in the words the window shows when the run's item has one going
   * (E-RUNFIX.W5: the lock is per item, so different items run side by side even in one folder), or the folder
   * is not one a run opens in.
   */
  start(req: RunStart): Change & { run?: Run } {
    const busy = this.runningOn(req.project, req.item);
    if (busy !== null) return { done: false, why: `a run from this item is going: ${busy.line === '' ? busy.folder : busy.line}` };
    const folderWhy = this.folderWhy(req.folder);
    if (folderWhy !== null) return { done: false, why: folderWhy };
    const started = this.now();
    let out: string;
    try {
      out = outputPath(req.main, req.item, req.action, started);
    } catch (e) {
      return { done: false, why: (e as Error).message };
    }
    try {
      this.readyOut(req.main);
      this.pruneFiles(req.main);
    } catch (e) {
      return { done: false, why: `the output folder cannot be made: ${(e as Error).message}` };
    }
    let id = -1;
    let view: RunViewLike;
    try {
      view = this.parts.makeView(`${req.label} — ${req.folder}`, () => this.close(id));
    } catch (e) {
      return { done: false, why: `a run view could not be made: ${(e as Error).message}` };
    }
    id = view.contentsId;
    let fd: number | null = null;
    try {
      // 'wx+': a run started in the same second as another never truncates its file (review round 1's nit); read
      // too, so a cut reads back only the bytes it keeps (epic review round 1, views.ts:474).
      try {
        fd = openSync(out, 'wx+', 0o600);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
        const base = out.replace(/\.log$/, '');
        for (let n = 2; n <= 100; n++) {
          out = `${base}-${String(n)}.log`;
          if (!existsSync(out)) {
            fd = openSync(out, 'wx+', 0o600);
            break;
          }
        }
        if (fd === null) throw e;
      }
      chmodSync(out, 0o600);
    } catch (e) {
      this.destroyQuietly(view);
      return { done: false, why: `the output file cannot be written: ${(e as Error).message}` };
    }
    const record = startRecord({ item: req.item, action: req.action, kind: req.kind, folder: req.folder, started, pid: process.pid });
    this.writeRecord(out, record);
    const line = req.line !== undefined ? req.line : [req.program ?? '', ...(req.args ?? [])].join(' ');
    const run: Run = {
      id: String(id),
      project: req.project,
      item: req.item,
      action: req.action,
      branch: req.branch ?? null,
      kind: req.kind,
      line,
      folder: req.folder,
      outputPath: out,
      startedAt: started.toISOString(),
      endedAt: null,
      state: 'running',
      code: null,
      output: '',
      cut: false,
      note: '',
      needsInput: false,
      ...(req.from === undefined ? {} : { from: req.from }),
    };
    const s: Session = { id, view, run, pty: null, startedAt: started, endedAt: null, outputPath: out, checkout: req.main, record, fd, words: '', ended: false, stopped: false, timedOut: false, startTimer: null, limitTimer: null, killTimer: null, unacked: 0, paused: false, bytes: 0, left: 0, head: 0, viewGone: false };
    this.sessions.set(id, s);
    if (req.onEnd !== undefined) this.onEndOf.set(id, req.onEnd);
    try {
      const cols = TERM_COLS.min + 78;
      const rows = 30;
      const env = { ...this.parts.env, CI: '1', GIT_TERMINAL_PROMPT: '0' };
      // Input closed (rule 3): node-pty hands the child its tty as stdin, so a fixed wrapper re-execs the
      // program (or runs the line) with stdin from /dev/null; a command that asks fails at once.
      const spawn = req.line !== undefined ? { program: this.parts.shell, args: closedLineArgs(req.line) } : closedProgramArgv(req.program as string, req.args ?? []);
      const pty = this.parts.spawn(spawn.program, spawn.args, { cwd: req.folder, env, cols, rows });
      s.pty = pty;
      this.header(s);
      pty.onData((d) => this.onData(s, d));
      pty.onExit((code) => this.finish(s, code, null));
    } catch (e) {
      // A run that never started still ends (its end line and its record); after the app has set its own
      // record, so its end note reaches run.ts (review round 1's nit).
      queueMicrotask(() => this.finish(s, null, (e as Error).message));
    }
    const limit = req.limitMin ?? (req.kind === 'sign' || req.kind === 'waive' || req.kind === 'waive-confirm' || req.kind === 'accept' ? null : DEFAULT_LIMIT_MIN);
    s.startTimer = setTimeout(() => {
      s.startTimer = null;
      if (s.ended) return;
      void this.postLine(s, `${startLine(req.item, req.action, out)}`);
    }, this.parts.startAfterMs ?? 5_000);
    s.startTimer.unref?.();
    if (limit !== null) {
      s.limitTimer = setTimeout(() => {
        s.limitTimer = null;
        if (s.ended) return;
        s.timedOut = true;
        this.log(`run ${id}: past its ${String(limit)} minute limit; Ctrl-C, then a kill after 10 s`);
        try {
          s.pty?.kill('SIGINT');
        } catch {
          // gone
        }
        // The kill after the grace, with the same fallback finish (a pty that reports no exit is not left running).
        this.escalate(s);
      }, limit * (this.parts.minuteMs ?? 60_000));
      s.limitTimer.unref?.();
    }
    this.log(`run ${id}: ${req.kind} started in ${req.folder}; output ${out}`);
    this.parts.changed?.();
    return { done: true, run: { ...s.run } };
  }

  private folderWhy(folder: string): string | null {
    if (typeof folder !== 'string' || !path.isAbsolute(folder) || CONTROL.test(folder)) return 'the folder has a name the app does not run in';
    try {
      if (!statSync(folder).isDirectory()) return `${folder} is not a folder`;
    } catch {
      return `${folder} is not there`;
    }
    return null;
  }

  /** The output folder, made 0700 when missing, and the record's folder too (the same). */
  private readyOut(main: string): void {
    const dir = path.join(main, '.router', 'out');
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    chmodSync(dir, 0o700);
  }

  /**
   * The newest OUTPUT_KEEP output files kept (with the one about to start); the oldest by time go first, with
   * their records. Never a live run's file, nor one whose record has no end yet (a run in another app, or a run
   * lost to a crash whose lost line is not posted): epic review round 1, views.ts:327 - by name, a run whose
   * item sorts first lost its file while it ran.
   */
  private pruneFiles(main: string): void {
    const dir = path.join(main, '.router', 'out');
    let names: string[];
    try {
      names = readdirSync(dir).filter((n) => n.endsWith('.log'));
    } catch {
      return;
    }
    const over = names.length - (OUTPUT_KEEP - 1);
    if (over <= 0) return;
    const live = new Set([...this.sessions.values(), ...this.closing.values()].filter((s) => !s.ended).map((s) => path.basename(s.outputPath)));
    const gone: Array<{ name: string; at: number }> = [];
    for (const name of names) {
      if (live.has(name)) continue;
      const rec = path.join(dir, name.replace(/\.log$/, '.json'));
      try {
        const r = parseRecord(readFileSync(rec, 'utf8'));
        if (r !== null && r.ended === undefined) continue;
      } catch {
        // no record: the file alone goes
      }
      let at = 0;
      try {
        at = statSync(path.join(dir, name)).mtimeMs;
      } catch {
        continue;
      }
      gone.push({ name, at });
    }
    gone.sort((a, b) => a.at - b.at || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const { name } of gone.slice(0, over)) {
      for (const f of [name, name.replace(/\.log$/, '.json')]) {
        try {
          rmSync(path.join(dir, f));
        } catch {
          // gone
        }
      }
    }
  }

  private writeRecord(out: string, r: RunRecord): void {
    try {
      writeFileSync(recordPath(out), recordText(r), { mode: 0o600 });
    } catch (e) {
      this.log(`run record ${recordPath(out)} could not be written: ${(e as Error).message}`);
    }
  }

  private onData(s: Session, data: string): void {
    if (s.ended) return;
    const clean = cleanOutput(data);
    if (clean !== '') {
      s.words += clean;
      if (s.words.length > WORDS_CAP) s.words = s.words.slice(s.words.length - WORDS_CAP);
      if (s.fd !== null) {
        try {
          // Every write names its position: a cut leaves the file and the count in step.
          writeSync(s.fd, clean, s.bytes, 'utf8');
          s.bytes += Buffer.byteLength(clean, 'utf8');
          if (s.bytes > TRIM_AT) this.boundWhileRunning(s);
        } catch (e) {
          this.log(`run ${s.id}: its output file could not be written: ${(e as Error).message}`);
        }
      }
    }
    this.send(s, TERM_OUTPUT, data);
    s.unacked += data.length;
    if (!s.paused && s.unacked > TERM_HIGH_WATER && s.pty !== null) {
      s.paused = true;
      try {
        s.pty.pause();
      } catch {
        // gone
      }
    }
  }

  private header(s: Session): void {
    this.send(s, TERM_HEAD, { label: s.run.line === '' ? s.run.folder : s.run.line, folder: s.run.folder, state: headState(s) });
  }

  /** A run ended (by itself, by a stop or a limit) or never started: its state, its record, its end line. */
  private finish(s: Session, code: number | null, startError: string | null): void {
    if (s.ended) return;
    s.ended = true;
    s.endedAt = this.now();
    if (s.startTimer !== null) clearTimeout(s.startTimer);
    if (s.limitTimer !== null) clearTimeout(s.limitTimer);
    if (s.killTimer !== null) clearTimeout(s.killTimer);
    s.startTimer = s.limitTimer = s.killTimer = null;
    const state: EndState = startError !== null ? 'not-started' : stateOfExit(code, s.stopped, s.timedOut);
    const seconds = secondsBetween(s.startedAt, s.endedAt);
    s.run = {
      ...s.run,
      endedAt: s.endedAt.toISOString(),
      state: state as RunState,
      code,
      // The words reach the window's own record (run.ts notes reads them: a run that needed input offers its line).
      output: s.words.length > 16_000 ? s.words.slice(-16_000) : s.words,
      cut: s.words.length > 16_000,
      note: startError !== null ? `It could not start (${startError}).` : s.timedOut ? 'Past its time limit: it was stopped.' : s.stopped ? 'You stopped it.' : '',
    };
    this.trimOutput(s);
    if (s.fd !== null) {
      try {
        closeSync(s.fd);
      } catch {
        // gone
      }
      s.fd = null;
    }
    // The record says sent once the post itself settles (a quit waits for it: whenIdle); until then false.
    const rec = endRecord(s.record, { state, code, seconds, ended: s.endedAt, sent: false });
    s.record = rec;
    this.writeRecord(s.outputPath, rec);
    this.header(s);
    this.send(s, TERM_EXIT, code);
    const tail = tailLines(s.words).slice(-TAIL_LINES);
    void this.postLine(s, endLine({ item: s.run.item, action: s.run.action ?? 'run', state, code, seconds, outputPath: s.outputPath, tail })).then((sent) => {
      if (s.record === rec) {
        s.record = { ...rec, sent };
        this.writeRecord(s.outputPath, s.record);
      }
    });
    this.log(`run ${s.id}: ended ${state}, exit ${code === null ? 'none' : String(code)}`);
    // The window's own record hears of the end even when the view was closed first (review round 1's blocker):
    // onEnd runs here, on the pty's exit, never in close().
    this.onEndOf.get(s.id)?.(s.run);
    this.onEndOf.delete(s.id);
    this.closing.delete(s.id);
    // E-RUNFIX.W5: a finished run closes its own terminal view, so its tab goes with it (the dock shows open runs);
    // the view's closed callback sees viewGone and leaves the session only for its item's line of end state.
    s.viewGone = true;
    if (!s.view.isDestroyed()) this.destroyQuietly(s.view);
    this.parts.changed?.();
    // A finished run leaves no shell running (E-RUNFIX.W5): a pty that reported no exit (the kill's fallback,
    // a start that failed after a spawn) is hung up here, so the shell never outlives the run.
    if (s.pty !== null) {
      try {
        s.pty.kill('SIGHUP');
      } catch {
        // gone
      }
    }
    s.pty = null;
  }

  /** Each run's own onEnd, kept apart from the Run the window draws. */
  private readonly onEndOf = new Map<number, (run: Run) => void>();

  /** At the end, the output file kept to its last 5 MB, the cut said on its first line; a file under the cap is never read (epic review round 1, views.ts:409). */
  private trimOutput(s: Session): void {
    if (s.fd === null) return;
    try {
      const size = fstatSync(s.fd).size;
      if (size - s.head <= OUTPUT_CAP) return;
      s.bytes = size;
      this.cutToCap(s);
    } catch (e) {
      this.log(`run ${s.id}: its output file could not be kept to its bound: ${(e as Error).message}`);
    }
  }

  /** Post one of a run's lines, tracked so a quit can wait for it; never throws into the run. True: delivered or kept. */
  private postLine(s: Session, text: string): Promise<boolean> {
    let p: Promise<boolean>;
    try {
      p = Promise.resolve(this.parts.post(text, s.checkout)).then((v) => v !== false, (e: unknown) => {
        this.log(`run ${s.id}: its line could not be posted: ${(e as Error).message}`);
        return false;
      });
    } catch (e) {
      this.log(`run ${s.id}: its line could not be posted: ${(e as Error).message}`);
      p = Promise.resolve(false);
    }
    this.pending.add(p);
    void p.finally(() => this.pending.delete(p));
    return p;
  }

  /** The output file cut to its bound while the run goes (the file never grows past TRIM_AT). */
  private boundWhileRunning(s: Session): void {
    try {
      this.cutToCap(s);
    } catch (e) {
      this.log(`run ${s.id}: its output file could not be kept to its bound: ${(e as Error).message}`);
    }
  }

  /**
   * The file cut to its last OUTPUT_CAP bytes of output, by bytes as written (the output was cleaned on its way
   * in): only the kept bytes are read back, off a UTF-8 continuation byte so no character is cut in two, behind
   * one cut line counting every byte left out so far. Epic review round 1 (views.ts:474): the whole file was
   * read, cleaned again and rewritten on the main thread.
   */
  private cutToCap(s: Session): void {
    if (s.fd === null) return;
    const content = s.bytes - s.head;
    if (content <= OUTPUT_CAP) return;
    const from = s.bytes - OUTPUT_CAP;
    const buf = Buffer.alloc(OUTPUT_CAP);
    const got = readSync(s.fd, buf, 0, OUTPUT_CAP, from);
    let skip = 0;
    while (skip < got && ((buf[skip] as number) & 0xc0) === 0x80) skip++;
    const kept = buf.subarray(skip, got);
    s.left += content - kept.length;
    const head = Buffer.from(`[... ${String(s.left)} earlier bytes left out]\n`, 'utf8');
    ftruncateSync(s.fd, 0);
    writeSync(s.fd, head, 0, head.length, 0);
    writeSync(s.fd, kept, 0, kept.length, head.length);
    s.head = head.length;
    s.bytes = head.length + kept.length;
  }

  private send(s: Session, channel: string, value: unknown): void {
    if (!s.view.isDestroyed()) s.view.send(channel, value);
  }

  private destroyQuietly(view: RunViewLike): void {
    try {
      view.destroy();
    } catch {
      // gone
    }
  }

  /** The session `event` may act on: a run view's own main frame on the terminal page; else null. */
  private sessionOf(event: EventLike, what: string): Session | null {
    const s = this.sessions.get(event.sender.id);
    const frame = event.senderFrame === null || event.senderFrame === undefined ? 'none' : `${String(event.senderFrame.url)}${event.senderFrame.parent === null ? '' : ' (a subframe)'}`;
    if (s === undefined || s.view.isDestroyed()) {
      this.log(`run terminal: refused ${what} from contents ${event.sender.id}, frame ${frame}: not a run view`);
      return null;
    }
    const why = senderRefusal(event, { contentsId: s.view.contentsId, pages: this.parts.pages });
    if (why !== null) this.log(`run terminal: refused ${what} from contents ${event.sender.id}, frame ${frame}: ${why}`);
    return why === null ? s : null;
  }

  /** A run view takes no keys: input closed, whatever the sender (rule 3). */
  input(event: EventLike, data: unknown): boolean {
    const s = this.sessionOf(event, 'input');
    if (s === null) return false;
    if (typeof data !== 'string' || data === '' || data.length > TERM_INPUT_CAP) return false;
    return false;
  }

  /** The view's size: the pty's cells. False for any other sender or value. */
  size(event: EventLike, value: unknown): boolean {
    const s = this.sessionOf(event, 'size');
    if (s === null || s.ended) return false;
    if (typeof value !== 'object' || value === null) return false;
    const { cols, rows } = value as { cols?: unknown; rows?: unknown };
    if (typeof cols !== 'number' || !Number.isInteger(cols) || cols < TERM_COLS.min || cols > TERM_COLS.max) return false;
    if (typeof rows !== 'number' || !Number.isInteger(rows) || rows < TERM_ROWS.min || rows > TERM_ROWS.max) return false;
    try {
      s.pty?.resize(cols, rows);
    } catch {
      // gone
    }
    return true;
  }

  /** The view drew `count` characters: flow control, as a terminal window's (host.ts). */
  ack(event: EventLike, count: unknown): boolean {
    const s = this.sessionOf(event, 'ack');
    if (s === null || typeof count !== 'number' || !Number.isInteger(count) || count < 0) return false;
    s.unacked = Math.max(0, s.unacked - count);
    if (s.paused && s.unacked < TERM_LOW_WATER && s.pty !== null && !s.ended) {
      s.paused = false;
      try {
        s.pty.resume();
      } catch {
        // gone
      }
    }
    return true;
  }

  /** Whether `event` is a run view allowed to ask (its link clicks). */
  allowed(event: EventLike): boolean {
    return this.sessionOf(event, 'link') !== null;
  }

  /** The window's page loaded again: output in flight is never acknowledged; the count starts over. */
  pageLoaded(id: number): void {
    const s = this.sessions.get(id);
    if (s === undefined) return;
    s.unacked = 0;
    if (s.paused && s.pty !== null && !s.ended) {
      s.paused = false;
      try {
        s.pty.resume();
      } catch {
        // gone
      }
    }
  }

  /** Stop the run in `folder` (Stop… asked first): Ctrl-C, as a terminal's; it ends stopped. */
  stop(id: string): Run | null {
    const s = this.sessions.get(Number(id));
    if (s === undefined || s.ended) return null;
    s.stopped = true;
    try {
      s.pty?.kill('SIGINT');
    } catch {
      // gone
    }
    return s.run;
  }

  /** A quit: every run stopped, and told so (stopped), before the app exits. */
  stopAll(): void {
    for (const s of this.sessions.values()) {
      if (s.ended) continue;
      s.stopped = true;
      try {
        s.pty?.kill('SIGINT');
      } catch {
        // gone
      }
      // A shell that does not end on SIGINT is killed after the same 10 s; quitting waits for no view.
      this.escalate(s);
    }
  }

  /**
   * Past its grace, SIGKILL; if the pty still reports no exit, the run ends (stopped) so the record is never
   * left 'running' and a quit is never held (E-APPRUN.W3 review round 1, findings 2 and 4).
   */
  private escalate(s: Session): void {
    if (s.killTimer !== null) return;
    const grace = this.parts.killAfterMs ?? KILL_AFTER_MS;
    s.killTimer = setTimeout(() => {
      s.killTimer = null;
      if (s.ended) return;
      try {
        s.pty?.kill('SIGKILL');
      } catch {
        // gone
      }
      s.killTimer = setTimeout(() => {
        s.killTimer = null;
        if (!s.ended) this.finish(s, null, null);
      }, grace);
      s.killTimer.unref?.();
    }, grace);
    s.killTimer.unref?.();
  }

  /** Wait until no run goes and every line is posted (or `ms` passes): quitting lets the stopped lines out first. */
  whenIdle(ms = 3_000): Promise<void> {
    const done = Date.now() + ms;
    return new Promise((resolve) => {
      const check = (): void => {
        if ((!this.running() && this.pending.size === 0) || Date.now() >= done) {
          clearInterval(t);
          resolve();
        }
      };
      const t = setInterval(check, 10);
      t.unref?.();
      check();
    });
  }

  /** Close every run's view (quitting, or closing the main window): a live run is interrupted first. */
  closeAll(): void {
    for (const id of [...this.sessions.keys()]) this.close(id);
  }

  /**
   * The owner's close (or the close rule): a live run is hung up (SIGHUP, then a kill) but still ends through
   * finish() — its end line posts and the window's record hears of it (review round 1's blocker). The view is
   * destroyed, the file kept.
   */
  close(id: number): void {
    const s = this.sessions.get(id);
    if (s === undefined) return;
    // The run closed its own view when it ended: nothing is left to close.
    if (s.viewGone) return;
    this.sessions.delete(id);
    if (!s.ended) {
      s.stopped = true;
      this.closing.set(id, s);
      try {
        s.pty?.kill('SIGHUP');
      } catch {
        // gone
      }
      this.escalate(s);
    }
    if (s.fd !== null) {
      try {
        closeSync(s.fd);
      } catch {
        // gone
      }
      s.fd = null;
    }
    if (s.startTimer !== null) clearTimeout(s.startTimer);
    if (s.limitTimer !== null) clearTimeout(s.limitTimer);
    s.startTimer = s.limitTimer = null;
    // s.killTimer stays: the hang-up's escalation owns it, and finish cancels it.
    this.destroyQuietly(s.view);
    this.log(`run ${id}: view closed`);
    this.parts.changed?.();
  }

  /**
   * The close rule: a run whose item is not among `liveCodes`, or past the newest ENDED_KEPT ended ones of its
   * project, loses its view. The file and the record stay.
   */
  prune(liveCodes: Iterable<string>): void {
    const live = new Set(liveCodes);
    const ended = [...this.sessions.values()].filter((s) => s.ended).sort((a, b) => (b.endedAt?.getTime() ?? 0) - (a.endedAt?.getTime() ?? 0) || b.id - a.id);
    const keep = new Map<string, number>();
    for (const s of ended) {
      const n = (keep.get(s.run.project) ?? 0) + 1;
      keep.set(s.run.project, n);
      if (!live.has(s.run.item) || n > ENDED_KEPT) {
        s.viewGone = true;
        this.sessions.delete(s.id);
      }
    }
  }

  /**
   * At the app's next start: each record with no end whose pid is gone is a run lost to a crash; post its lost
   * line once and complete the record. `main` is the project's main checkout.
   */
  recoverLost(main: string): number {
    const dir = path.join(main, '.router', 'out');
    let names: string[];
    try {
      names = readdirSync(dir).filter((n) => n.endsWith('.json'));
    } catch {
      return 0;
    }
    const alive = this.parts.alive ?? ((pid: number) => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    });
    let lost = 0;
    for (const n of names) {
      const p = path.join(dir, n);
      let text: string;
      try {
        text = readFileSync(p, 'utf8');
      } catch {
        continue;
      }
      const r = parseRecord(text);
      if (r === null || !isLost(r, process.pid, alive)) continue;
      const out = p.replace(/\.json$/, '.log');
      let words = '';
      try {
        words = readFileSync(out, 'utf8');
      } catch {
        // no output kept
      }
      const end = this.now();
      const made = lostEnd(r, out, end, tailLines(words));
      try {
        writeFileSync(p, recordText(made.record), { mode: 0o600 });
      } catch {
        continue;
      }
      try {
        this.parts.post(made.text, main);
      } catch (e) {
        this.log(`lost run ${r.item} ${r.action}: its line could not be posted: ${(e as Error).message}`);
      }
      lost++;
    }
    return lost;
  }

  /**
   * At the app's next start, for every listed project (not only the first): each record with no end whose pid
   * is gone posts its lost line once (E-APPRUN.W3 review round 1, finding 8).
   */
  recoverLostEvery(mains: Iterable<string>): number {
    let lost = 0;
    for (const main of mains) lost += this.recoverLost(main);
    return lost;
  }

  /** How many views are open (a test's read). */
  count(): number {
    return this.sessions.size;
  }
}
