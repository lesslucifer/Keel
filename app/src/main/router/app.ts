// The app's router (E-APPLIVE.W2): what the five router requests do for the listed project. Status reads
// the run file and, when the host lives, asks it (the app reconnects by itself this way at launch); it
// also lists routers started outside the app. Start is refused while any router runs, ours or one
// outside the app; every start carries the router's fixed name (W4). Stop and Stop the outside router ask the owner first. An answer goes only to a host
// that runs; nothing is queued.

import { realpath } from 'node:fs/promises';
import { routerFolder, routerName, type KeelParts } from './args.ts';
import { answerRouter, messageRouter, routerStatus, startRouter, stopRouter } from './client.ts';
import { KILL_WAIT_MS, STOP_WAIT_MS } from './host.ts';
import { scanMemo, scanOutside, stopOutside, lsofCwd, psList, type CwdOf, type PsList, type Scan, type ScanMemo, type ScanTimes } from './outside.ts';
import { liveRun, psStartAsync, readRunFile, type StartOf } from './run-file.ts';
import { routerFiles } from './args.ts';
import { problemOf } from './early.ts';
import { buildAnswerText, buildMessageText, messageContent } from './answer.ts';
import { MessageStore } from './messages.ts';
import { inboxArmed, inboxMark, writeInbox } from './inbox.ts';
import { readStore } from '../reader/log.ts';
import { recordAt, recordWhy, type AnswerEnd } from '../history/record.ts';
import { stampOf } from '../history/store-read.ts';
import { answerTextOk, highestReply, MESSAGE_WHY, NO_ROUTER, NO_ROUTER_MESSAGE, replyEntryAt, replyMessageIds } from '../../shared/live.ts';
import type { ExitFile } from './client.ts';
import { INBOX_GONE_WHY, type Change, type InboxMark, type MessageAnswer, type OwnerMessage } from '../../shared/contract.ts';
import type { RouterInfo } from '../../shared/contract.ts';

export interface RouterAppParts {
  appDir: string;
  /** The usable claude, or why not. */
  claude(): Promise<string | { why: string }>;
  /** E-APPBUNDLE.W5: the Keel folder, its keel and its persona text, read at each Start, or why there is none. */
  keel?(): Promise<KeelParts | { why: string }>;
  /** The router's environment before the marker (the owner's login-shell environment). */
  env(): Record<string, string | undefined>;
  /** How to run the host, read at each Start: a node and the built router-host.cjs (host-program.ts), or why none. */
  hostCommand: readonly string[] | (() => readonly string[] | { why: string });
  hostEnv?: Record<string, string>;
  /** A yes/no dialog: true on yes. */
  confirm(message: string, detail: string): Promise<boolean>;
  /** Tests only: loopback TCP, a start-time reader, ps and lsof, and short waits. */
  listen?: 'unix' | 'tcp';
  startOf?: StartOf;
  ps?: PsList;
  cwdOf?: CwdOf;
  /** Tests only: the outside scan's wait for a folder and backoff after a read with no answer (outside.ts). */
  scanTimes?: ScanTimes;
  stopWaitMs?: number;
  killWaitMs?: number;
  /** E-APPTALK.W2: put a message's line on the clipboard (Electron's; a test's own). */
  copy?: (text: string) => void | Promise<void>;
  /** Tests only: the clock a message is stamped by. */
  now?: () => string;
}

const DONE: Change = Object.freeze({ done: true });

/** Why an answer is not sent to a router started outside the app (A23): its pid, and how many more. */
export function outsideWhy(pid: number, count = 1): string {
  return `your router runs outside the app (pid ${pid}${count > 1 ? `, and ${count - 1} more` : ''})`;
}

/** E-APPTALK.W3: why a line for a router outside the app is not written into its inbox: no watch listens there. */
export function notArmedWhy(pid: number, count = 1): string {
  return `${outsideWhy(pid, count)} and its inbox watch is not armed`;
}

/** A claude that ended by itself in its first 30 s: what it said, or that it said nothing (A24); else null. */
export function earlyProblem(exit: ExitFile): string | null {
  if (exit.early !== true) return null;
  return problemOf(exit.said ?? []) ?? 'claude ended as it started and wrote nothing to its error output';
}
const notDone = (why: string): Change => ({ done: false, why });

export class RouterApp {
  readonly #p: RouterAppParts;
  /** Per checkout: each claude process's folder as lsof read it, its failed and running reads (I4; round 3). */
  readonly #cwds = new Map<string, ScanMemo>();
  constructor(parts: RouterAppParts) {
    this.#p = parts;
  }

  #startOf(): StartOf {
    return this.#p.startOf ?? psStartAsync;
  }

  async #where(checkout: string): Promise<{ real: string; folder: string }> {
    const real = await realpath(checkout);
    return { real, folder: routerFolder(this.#p.appDir, real) };
  }

  async #scan(real: string, folder: string, fresh: boolean): Promise<Scan> {
    let memo = this.#cwds.get(real);
    if (memo === undefined) this.#cwds.set(real, (memo = scanMemo()));
    const own = readRunFile(routerFiles(folder).run);
    return scanOutside(real, own === null ? [] : [own.claudePid], this.#p.ps ?? psList, this.#p.cwdOf ?? lsofCwd, memo, this.#p.scanTimes, fresh);
  }

  /** The waits the host and the outside Stop use, in the words the confirms show (review round 1, app.ts:98). */
  #waits(): { stop: string; kill: string } {
    const s = (ms: number) => `${Math.round(ms / 100) / 10} s`;
    return { stop: s(this.#p.stopWaitMs ?? STOP_WAIT_MS), kill: s(this.#p.killWaitMs ?? KILL_WAIT_MS) };
  }

  /**
   * The outside scan for the 10 s status poll (the epic review, I4): none while the app's own router lives; else one
   * ps, and lsof only for a claude process not seen before (a process keeps its folder by its pid and start time).
   * A folder lsof gave no answer for is read again once its backoff ends (round 2, C4; round 3), and the poll
   * shows what it knows meanwhile, never waiting long on lsof; a failed ps shows none.
   */
  async #outsideCached(real: string, folder: string): Promise<Array<{ pid: number; started: string }>> {
    try {
      return (await this.#scan(real, folder, false)).found.map((o) => ({ pid: o.pid, started: o.started }));
    } catch {
      return [];
    }
  }

  /**
   * Start and Stop the outside router read every folder afresh, into the poll's memo (round 2's nit, app.ts:84),
   * which keeps what it knows meanwhile (A27: no clear); a read still running or in its backoff stays unread
   * (round 3). Rejects when ps fails.
   */
  async #outsideFresh(real: string, folder: string): Promise<Scan> {
    return this.#scan(real, folder, true);
  }

  /** Why Start cannot tell whether a router outside the app runs: ps failed, or lsof gave no answer for a claude. */
  static #unsure(why: string): Change {
    return notDone(`could not tell whether a router started outside the app is running (${why}): try again`);
  }

  async status(checkout: string): Promise<RouterInfo> {
    const { real, folder } = await this.#where(checkout);
    const s = await routerStatus(folder, this.#startOf());
    switch (s.state) {
      case 'running':
        return { state: 'running', since: s.reply.since, session: s.reply.session, outside: [], problem: typeof s.reply.problem === 'string' ? s.reply.problem : null };
      case 'lost':
        return { state: 'lost', since: s.run.at, why: s.why, outside: [] };
      case 'stopped': {
        const outside = await this.#outsideCached(real, folder);
        return { state: 'stopped', at: s.exit.at, code: s.exit.code, signal: s.exit.signal, outside, problem: earlyProblem(s.exit), ...(await this.#armed(folder, outside.length)) };
      }
      default: {
        const outside = await this.#outsideCached(real, folder);
        return { state: 'not-running', outside, ...(await this.#armed(folder, outside.length)) };
      }
    }
  }

  /** E-APPTALK.W3: with a router outside the app listed, whether its inbox watch listens; nothing when none is listed. */
  async #armed(folder: string, outside: number): Promise<{ inbox?: boolean }> {
    return outside > 0 ? { inbox: await inboxArmed(folder, this.#startOf()) } : {};
  }

  /**
   * E-APPTALK.W3 (DEC-90): a checked owner line for a router started outside the app: written into its inbox while
   * its watch listens (the file's name back), else refused with the line to type in its terminal (W1's path).
   */
  async #toInbox(folder: string, kind: 'a' | 'm', line: string, outside: ReadonlyArray<{ pid: number }>): Promise<{ file: string } | { why: string; line: string }> {
    const first = outside[0] as { pid: number };
    // The wall clock, never a test's: the wait refuses a file whose name's time is over 30 minutes old.
    if (!(await inboxArmed(folder, this.#startOf()))) return { why: notArmedWhy(first.pid, outside.length), line };
    try {
      return { file: writeInbox(folder, kind, line) };
    } catch (e) {
      return { why: `${outsideWhy(first.pid, outside.length)} and its inbox could not be written (${(e as Error).message})`, line };
    }
  }

  /** E-APPTALK.W3: where the file `file` the app wrote into the project's inbox stands. */
  async inboxMark(checkout: string, file: string): Promise<InboxMark> {
    const { folder } = await this.#where(checkout);
    return inboxMark(folder, file);
  }

  async start(checkout: string): Promise<Change> {
    const { real, folder } = await this.#where(checkout);
    // Never both in one checkout: Start refuses while an outside router runs, and while it cannot tell (round 2, C4).
    let scan: Scan;
    try {
      scan = await this.#outsideFresh(real, folder);
    } catch (e) {
      return RouterApp.#unsure((e as Error).message);
    }
    if (scan.found.length > 0) return notDone('a router started outside the app is running: stop it first');
    const unread = scan.unread[0];
    if (unread !== undefined) return RouterApp.#unsure(unread.why);
    const claude = await this.#p.claude();
    if (typeof claude !== 'string') return notDone(claude.why);
    const keel = this.#p.keel === undefined ? undefined : await this.#p.keel();
    if (keel !== undefined && 'why' in keel) return notDone(keel.why);
    const hostCommand = typeof this.#p.hostCommand === 'function' ? this.#p.hostCommand() : this.#p.hostCommand;
    if (!Array.isArray(hostCommand)) return notDone((hostCommand as { why: string }).why);
    const r = await startRouter({
      folder, checkout: real, name: routerName(real), claudePath: claude, env: this.#p.env(), ...(keel === undefined ? {} : { keel }), hostCommand: hostCommand as readonly string[],
      ...(this.#p.hostEnv !== undefined ? { hostEnv: this.#p.hostEnv } : {}),
      listen: this.#p.listen ?? 'unix', startOf: this.#startOf(),
      ...(this.#p.stopWaitMs !== undefined ? { stopWaitMs: this.#p.stopWaitMs } : {}),
      ...(this.#p.killWaitMs !== undefined ? { killWaitMs: this.#p.killWaitMs } : {}),
    });
    return r.ok ? DONE : notDone(r.why);
  }

  async stop(checkout: string): Promise<Change> {
    const { folder } = await this.#where(checkout);
    const run = await liveRun(routerFiles(folder).run, this.#startOf());
    if (run === null) return notDone('the router is not running');
    const w = this.#waits();
    if (!(await this.#p.confirm('Stop the router?', `Its input is closed; it is ended after ${w.stop} if it has not stopped, and killed ${w.kill} later. Items it put stay.`))) return notDone('cancelled');
    const r = await stopRouter(folder, (this.#p.stopWaitMs ?? STOP_WAIT_MS) + (this.#p.killWaitMs ?? KILL_WAIT_MS) + 1000, this.#startOf());
    return r.ok ? DONE : notDone(r.why ?? 'the router did not stop');
  }

  async stopOutside(checkout: string): Promise<Change> {
    const { real, folder } = await this.#where(checkout);
    let scan: Scan;
    try {
      scan = await this.#outsideFresh(real, folder);
    } catch (e) {
      return notDone(`could not list the processes (${(e as Error).message}): try again`);
    }
    // Only a router whose folder was read is stopped; one lsof gave no answer for is never signalled (round 2, C4).
    const found = scan.found;
    if (found.length === 0) return notDone(scan.unread.length > 0 ? `could not read a claude's folder (${scan.unread[0]?.why}): try again` : 'no router started outside the app is running');
    const names = found.map((o) => `pid ${o.pid}, started ${o.started}`).join('; ');
    let asked = false;
    const confirm = async (): Promise<boolean> => {
      if (asked) return true;
      asked = true;
      return this.#p.confirm(`Stop the router started outside the app?`, `${names}. It is ended by TERM, and killed ${this.#waits().kill} later if it is still running. Its terminal session ends.`);
    };
    for (const o of found) {
      const r = await stopOutside(o.pid, o.started, confirm, this.#p.killWaitMs ?? KILL_WAIT_MS, this.#startOf());
      if (!r.ok) return notDone(r.why ?? 'it did not stop');
    }
    return DONE;
  }

  /**
   * The owner's answer, to the app's router only. With none running and a router started outside the app found
   * (the poll's cached scan), it is refused naming that router's pid, with the exact line to type in its terminal,
   * checked and built by the host's own checks over the store (E-APPTALK.W1, A23); a bad answer is refused with no line.
   */
  async answer(checkout: string, a: { item: string; action: string; kind: string; value: string }): Promise<Change> {
    const { real, folder } = await this.#where(checkout);
    const ans = a.kind === 'choice' ? { item: a.item, action: a.action, choice: a.value } : { item: a.item, action: a.action, text: a.value };
    const now = this.#p.now ?? (() => new Date().toISOString());
    // E-APPHIST.W2: the answer is kept in the project's record before it goes, and its end after; a record that
    // cannot be written refuses it (the plan's open point 3: nothing he sends goes unkept).
    let end: (e: AnswerEnd) => void;
    try {
      const record = recordAt(folder);
      const seq = record.addAnswer({ at: now(), ...(await stampOf(real, a.item)), item: a.item, action: a.action, choice: a.kind === 'choice' ? a.value : null, text: a.kind === 'choice' ? null : a.value });
      end = (e) => {
        try {
          record.endAnswer(seq, e);
        } catch {
          // Its start is kept; its end is lost with the record.
        }
      };
    } catch (e) {
      return notDone(recordWhy(e));
    }
    const refused = (why: string, line?: string): Change => {
      end(line === undefined ? { why } : { why, line });
      return line === undefined ? notDone(why) : { done: false, why, line };
    };
    const r = await answerRouter(folder, ans, this.#startOf());
    if (r.ok) {
      end({ route: 'host', sent: now() });
      return DONE;
    }
    if (r.why !== NO_ROUTER) return refused(r.why);
    const outside = await this.#outsideCached(real, folder);
    const first = outside[0];
    if (first === undefined) return refused(r.why);
    let built;
    try {
      built = buildAnswerText(ans, await readStore(real));
    } catch {
      return refused('the store could not be read');
    }
    if (!built.ok) return refused(built.why);
    const w = await this.#toInbox(folder, 'a', built.text, outside);
    if (!('file' in w)) return refused(w.why, w.line);
    end({ route: 'inbox', inbox: w.file, sent: now() });
    return { done: true, inbox: w.file };
  }

  /**
   * E-APPTALK.W2 (A28): the project's kept messages, oldest first, each marked answered the first time the store
   * holds its reply item reply-<id> (at that entry's time) and that item passes the item reader (W3, W2's review point
   * (a)); a store that does not read marks nothing.
   */
  async messages(checkout: string): Promise<OwnerMessage[]> {
    const { real, folder } = await this.#where(checkout);
    const store = new MessageStore(folder);
    let fold = null;
    try {
      fold = await readStore(real);
    } catch {
      fold = null;
    }
    const items = fold?.items ?? null;
    // One read of messages.jsonl (epic review round 1, nit): the reply of each kept message is looked up inside it.
    // Review round 1, I1: every message a reply item in the store answers is asked, not only the shown 50.
    const list = await store.answer((id) => (items === null ? null : replyEntryAt(items, id)), items === null ? [] : replyMessageIds(Object.keys(items)));
    // E-APPTALK.W3: a message written into a router's inbox reads Read once its watch took it, or Not read with why.
    const marked: OwnerMessage[] = [];
    for (const m of list) {
      const file = m.inbox ?? null;
      if (file === null || (m.read ?? null) !== null || (m.refused ?? null) !== null) {
        marked.push(m);
        continue;
      }
      const mark = inboxMark(folder, file);
      // Read, or Not read with why: refused by the watch, unread past its 30 minutes, or gone from the inbox unread
      // (review round 1, I4: a mark that never ends kept the window asking forever).
      const patch = mark.state === 'read' ? { read: mark.at } : mark.state === 'waiting' ? null : { refused: mark.why ?? INBOX_GONE_WHY };
      if (patch === null) {
        marked.push(m);
        continue;
      }
      let saved: OwnerMessage | null = null;
      try {
        saved = await store.update(m.id, patch);
      } catch {
        saved = null;
      }
      marked.push(saved ?? { ...m, ...patch });
    }
    return marked;
  }

  /**
   * E-APPTALK.W2 (A28): the owner's message, kept with the next id before it goes, then sent to the app's router as
   * one checked line. Nothing is queued: with no router it is kept as not sent; with a router started outside the
   * app, as not sent naming its pid, with the exact line to type there (W1's answer path). A text the answer rule
   * refuses is not kept.
   */
  async message(checkout: string, text: string): Promise<MessageAnswer> {
    if (!answerTextOk(text)) return { ok: false, why: MESSAGE_WHY };
    const { real, folder } = await this.#where(checkout);
    const store = new MessageStore(folder);
    const now = this.#p.now ?? (() => new Date().toISOString());
    // The next id is above any reply the store holds (review round 1, I1): a lost messages.jsonl never restarts the
    // count under an old reply-m<n>, which would read as this message's answer.
    let floor = 0;
    try {
      const fold = await readStore(real);
      if (fold !== null) floor = highestReply(Object.keys(fold.items));
    } catch {
      floor = 0;
    }
    let m: OwnerMessage;
    try {
      m = await store.add(text, now(), floor);
    } catch (e) {
      return { ok: false, why: `the message could not be kept: ${(e as Error).message}` };
    }
    const r = await messageRouter(folder, { id: m.id, text }, this.#startOf());
    let patch: Partial<Pick<OwnerMessage, 'sent' | 'why' | 'line' | 'inbox'>>;
    if (r.ok) patch = { sent: now() };
    else if (r.why !== NO_ROUTER) patch = { why: r.why };
    else {
      const outside = await this.#outsideCached(real, folder);
      const first = outside[0];
      if (first === undefined) patch = { why: NO_ROUTER_MESSAGE };
      else {
        const w = await this.#toInbox(folder, 'm', messageContent(m.id, text), outside);
        patch = 'file' in w ? { sent: now(), inbox: w.file } : { why: w.why, line: w.line };
      }
    }
    let saved: OwnerMessage | null = null;
    try {
      saved = await store.update(m.id, patch);
    } catch {
      saved = null;
    }
    return { ok: true, message: saved ?? { ...m, ...patch } };
  }

  /** E-APPTALK.W2: a kept message's line on the clipboard, rebuilt from the kept record by the host's checks. */
  async copyMessage(checkout: string, id: string): Promise<Change> {
    const { folder } = await this.#where(checkout);
    const m = new MessageStore(folder).list().find((x) => x.id === id);
    if (m === undefined) return notDone(`no message ${id} is kept`);
    const built = buildMessageText({ id: m.id, text: m.text });
    if (!built.ok) return notDone(built.why);
    if (this.#p.copy === undefined) return notDone('the clipboard is not available');
    await this.#p.copy(built.text);
    return DONE;
  }
}
