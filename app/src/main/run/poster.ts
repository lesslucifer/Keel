// Where a run's lines go (E-APPRUN.W3): the app's router in app mode (one user line, client.ts runRouter),
// else the inbox of a router started outside the app while its wait listens (router/inbox.ts, an -r- file),
// else kept in the app folder (the newest 20) and sent once a router takes them. Nothing is lost while no
// router listens; the owner needs no press.

import { chmodSync, closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeSync } from 'node:fs';
import path from 'node:path';

/** The queue's file under the app folder: what no router has been told yet. */
export const OUTBOX = 'run-outbox.json';

/** How many lines the queue keeps; the older ones go. */
export const OUTBOX_KEEP = 20;

/** The most text one line may carry (a run's end and its tail; the inbox reads at most 8192 bytes). */
export const LINE_CAP = 8_000;

/** One unawnsered line: the project's main checkout and the text. */
export interface Queued {
  checkout: string;
  text: string;
  at: string;
}

/** What the poster needs from the app. */
export interface PosterParts {
  appDir: string;
  /** The app's router takes `text` as one user line: true when a host took it. */
  send(checkout: string, text: string): Promise<boolean>;
  /** Whether a router started outside the app listens on its inbox now. */
  armed(checkout: string): Promise<boolean>;
  /** Write a run's body into the project's inbox (writeInbox, router/inbox.ts). */
  writeInbox(checkout: string, text: string): void;
  now?: () => Date;
}

/** A queue file read as data: the lines it holds, well formed, newest last. */
export function readOutbox(text: string): Queued[] {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return [];
  }
  if (!Array.isArray(v)) return [];
  const out: Queued[] = [];
  for (const q of v) {
    if (typeof q !== 'object' || q === null) continue;
    const o = q as Record<string, unknown>;
    if (typeof o.checkout === 'string' && typeof o.text === 'string' && typeof o.at === 'string' && o.text.length <= LINE_CAP) out.push({ checkout: o.checkout, text: o.text, at: o.at });
  }
  return out.slice(-OUTBOX_KEEP);
}

export class RunPoster {
  private readonly parts: PosterParts;
  private readonly file: string;
  private queue: Queued[] = [];
  private tail: Promise<unknown> = Promise.resolve();

  constructor(parts: PosterParts) {
    this.parts = parts;
    this.file = path.join(parts.appDir, OUTBOX);
    try {
      this.queue = readOutbox(readFileSync(this.file, 'utf8'));
    } catch {
      this.queue = [];
    }
  }

  /** The lines no router has taken yet (a test's read; the window may show their count). */
  pending(): readonly Queued[] {
    return this.queue;
  }

  /**
   * Post `text` for `checkout`: the app's router, else the outside router's inbox, else the queue. Lines are
   * posted in the order they were made: a new line never overtakes one still queued, so any queued line is
   * tried (and drained, oldest first) before this one (E-APPRUN.W3 review round 1, finding 7). A failure keeps
   * the line for the next try.
   */
  post(checkout: string, text: string): Promise<boolean> {
    const run = async (): Promise<boolean> => {
      if (text.length > LINE_CAP) return false;
      if (this.queue.length > 0) await this.drain();
      if (await this.trySend(checkout, text)) return true;
      if (await this.tryInbox(checkout, text)) return true;
      this.enqueue({ checkout, text, at: (this.parts.now?.() ?? new Date()).toISOString() });
      return false;
    };
    const next = this.tail.then(run, run);
    this.tail = next.catch(() => undefined);
    return next;
  }

  /** Try every queued line again, oldest first (after a router starts, or the wait listens). */
  flush(checkout?: string): Promise<number> {
    const run = async (): Promise<number> => this.drain(checkout);
    const next = this.tail.then(run, run);
    this.tail = next.catch(() => 0);
    return next;
  }

  /** The queue drained in order, without joining the tail (the caller already holds it). */
  private async drain(checkout?: string): Promise<number> {
    let sent = 0;
    const left: Queued[] = [];
    for (const q of this.queue) {
      if (checkout === undefined || q.checkout === checkout) {
        if (await this.trySend(q.checkout, q.text)) {
          sent++;
          continue;
        }
        if (await this.tryInbox(q.checkout, q.text)) {
          sent++;
          continue;
        }
      }
      left.push(q);
    }
    this.queue = left.slice(-OUTBOX_KEEP);
    this.persist();
    return sent;
  }

  private async trySend(checkout: string, text: string): Promise<boolean> {
    try {
      return await this.parts.send(checkout, text);
    } catch {
      return false;
    }
  }

  private async tryInbox(checkout: string, text: string): Promise<boolean> {
    try {
      if (!(await this.parts.armed(checkout))) return false;
      this.parts.writeInbox(checkout, text);
      return true;
    } catch {
      return false;
    }
  }

  private enqueue(q: Queued): void {
    this.queue.push(q);
    this.queue = this.queue.slice(-OUTBOX_KEEP);
    this.persist();
  }

  private persist(): void {
    try {
      mkdirSync(this.parts.appDir, { recursive: true, mode: 0o700 });
      const tmp = `${this.file}.${process.pid}.tmp`;
      rmSync(tmp, { force: true });
      const fd = openSync(tmp, 'w', 0o600);
      try {
        writeSync(fd, JSON.stringify(this.queue));
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      chmodSync(tmp, 0o600);
      renameSync(tmp, this.file);
    } catch {
      // The queue lives in memory this run; the next try holds it, and nothing else may fail a run.
    }
  }
}
