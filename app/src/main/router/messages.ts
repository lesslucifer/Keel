// The owner's messages (E-APPTALK.W2, backlog A28): what he sent the router from Items, kept per project in
// <app folder>/router/<key>/messages.jsonl (the host's 0700 folder), one JSON line per message, the last 50.
// Only the main part writes it, one write at a time per file (a queue), each a whole new file renamed in (0600).
// The next id is m<the highest kept number + 1>, and above any reply item reply-m<n> the store still holds (review
// round 1, I1: a lost file must not restart ids under an old reply), so an id is never given twice. A line that
// does not read is skipped and never counts; the file is read only to its cap, from its end.

import { mkdirSync, openSync, readSync, closeSync, fstatSync, renameSync, writeFileSync, chmodSync } from 'node:fs';
import path from 'node:path';
import { INBOX_FILE_SOURCE, type OwnerMessage } from '../../shared/contract.ts';
import { answerTextOk, MESSAGE_ID_SOURCE, replyAnswers } from '../../shared/live.ts';

/** How many messages are kept per project (the W2 plan, open point 2). */
export const MESSAGES_KEPT = 50;
/** The most bytes read from the file's end: 50 messages of 1,000 four-byte characters fit well inside. */
export const MESSAGES_READ_CAP = 1024 * 1024;
export const MESSAGES_FILE = 'messages.jsonl';

const ID = new RegExp(MESSAGE_ID_SOURCE);
const INBOX = new RegExp(INBOX_FILE_SOURCE);
const timeOrNull = (v: unknown): v is string | null => v === null || (typeof v === 'string' && v.length > 0 && v.length <= 40);
const textOrNull = (v: unknown, cap: number): v is string | null => v === null || (typeof v === 'string' && v.length <= cap);

/** One kept line as a message, or null when it does not read as one. */
export function readMessage(line: string): OwnerMessage | null {
  let v: unknown;
  try {
    v = JSON.parse(line);
  } catch {
    return null;
  }
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
  const m = v as Record<string, unknown>;
  if (typeof m.id !== 'string' || !ID.test(m.id)) return null;
  if (typeof m.at !== 'string' || m.at.length === 0 || m.at.length > 40) return null;
  if (!answerTextOk(m.text)) return null;
  if (!timeOrNull(m.sent) || !textOrNull(m.why, 2000) || !textOrNull(m.line ?? null, 5000) || !timeOrNull(m.answered ?? null)) return null;
  // E-APPTALK.W3: the inbox file a router outside the app was sent it by, when its watch took it, or why it refused it.
  const inbox = m.inbox ?? null;
  if (!(inbox === null || (typeof inbox === 'string' && INBOX.test(inbox))) || !timeOrNull(m.read ?? null) || !textOrNull(m.refused ?? null, 2000)) return null;
  return {
    id: m.id, at: m.at, text: m.text, sent: m.sent, why: m.why, line: (m.line ?? null) as string | null, answered: (m.answered ?? null) as string | null,
    inbox: inbox as string | null, read: (m.read ?? null) as string | null, refused: (m.refused ?? null) as string | null,
  };
}

/** The file's text as messages, oldest first: broken lines skipped, a repeated id kept once (its last line). */
export function parseMessages(text: string): OwnerMessage[] {
  const byId = new Map<string, OwnerMessage>();
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue;
    const m = readMessage(line);
    if (m === null) continue;
    byId.delete(m.id);
    byId.set(m.id, m);
  }
  return [...byId.values()];
}

const numberOf = (id: string): number => Number(id.slice(1));

/** The next id: m<the highest kept number, or `floor` (the highest reply the store holds), + 1>; m1 when neither. */
export function nextMessageId(list: readonly OwnerMessage[], floor = 0): string {
  const top = list.reduce((n, m) => Math.max(n, numberOf(m.id)), floor);
  return `m${top + 1}`;
}

/** The last MESSAGES_KEPT messages. */
export function keepLast(list: readonly OwnerMessage[]): OwnerMessage[] {
  return list.slice(-MESSAGES_KEPT);
}

/** The file's text for `list`: one compact line each, keys in a fixed order. */
export function messagesText(list: readonly OwnerMessage[]): string {
  return list.map((m) => `${JSON.stringify({ id: m.id, at: m.at, text: m.text, sent: m.sent, why: m.why, line: m.line, answered: m.answered, inbox: m.inbox ?? null, read: m.read ?? null, refused: m.refused ?? null })}\n`).join('');
}

/** The file's last `cap` bytes as text, a cut first line dropped; '' when there is no file. */
export function readTail(file: string, cap = MESSAGES_READ_CAP): string {
  let fd: number;
  try {
    fd = openSync(file, 'r');
  } catch {
    return '';
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) return '';
    const size = st.size;
    const from = Math.max(0, size - cap);
    const buf = Buffer.alloc(size - from);
    let got = 0;
    while (got < buf.length) {
      const n = readSync(fd, buf, got, buf.length - got, from + got);
      if (n === 0) break;
      got += n;
    }
    const text = buf.subarray(0, got).toString('utf8');
    return from === 0 ? text : text.slice(text.indexOf('\n') + 1);
  } finally {
    closeSync(fd);
  }
}

/** A queue per file: each job starts once the one before it has settled. */
const queues = new Map<string, Promise<unknown>>();
function inQueue<T>(file: string, job: () => T): Promise<T> {
  const tail = queues.get(file) ?? Promise.resolve();
  const next = tail.then(job, job);
  const settled = next.catch(() => undefined);
  queues.set(file, settled);
  void settled.then(() => {
    if (queues.get(file) === settled) queues.delete(file);
  });
  return next;
}

/** One project's messages, in its router folder. */
export class MessageStore {
  readonly #folder: string;
  readonly #file: string;
  constructor(folder: string) {
    this.#folder = folder;
    this.#file = path.join(folder, MESSAGES_FILE);
  }

  /** The kept messages, oldest first. */
  list(): OwnerMessage[] {
    return keepLast(parseMessages(readTail(this.#file)));
  }

  #write(list: readonly OwnerMessage[]): void {
    mkdirSync(this.#folder, { recursive: true, mode: 0o700 });
    chmodSync(this.#folder, 0o700);
    const tmp = path.join(this.#folder, `.${MESSAGES_FILE}.${process.pid}.tmp`);
    writeFileSync(tmp, messagesText(keepLast(list)), { mode: 0o600 });
    renameSync(tmp, this.#file);
  }

  /** Keep a new message with the next id (above `floor`, the highest reply the store holds), not yet sent. */
  add(text: string, at: string, floor = 0): Promise<OwnerMessage> {
    return inQueue(this.#file, () => {
      const list = this.list();
      const m: OwnerMessage = { id: nextMessageId(list, floor), at, text, sent: null, why: null, line: null, answered: null, inbox: null, read: null, refused: null };
      this.#write([...list, m]);
      return m;
    });
  }

  /** Change the kept message `id` by `patch`; null when it is no longer kept. */
  update(id: string, patch: Partial<Pick<OwnerMessage, 'sent' | 'why' | 'line' | 'answered' | 'inbox' | 'read' | 'refused'>>): Promise<OwnerMessage | null> {
    return inQueue(this.#file, () => {
      const list = this.list();
      const at = list.findIndex((m) => m.id === id);
      const old = list[at];
      if (old === undefined) return null;
      const m: OwnerMessage = { ...old, ...patch };
      list[at] = m;
      this.#write(list);
      return m;
    });
  }

  /**
   * Mark answered each message whose reply the store holds now ({id: at}), only a reply put at or after the message
   * (replyAnswers: an older reply-<id> answered another message of that id); the list as it then stands.
   */
  answer(replies: ReadonlyMap<string, string> | ((id: string) => string | null)): Promise<OwnerMessage[]> {
    // Epic review round 1 (nit): a function is asked per kept message inside the one read, so a caller lists nothing first.
    const replyOf = typeof replies === 'function' ? replies : (id: string) => replies.get(id) ?? null;
    return inQueue(this.#file, () => {
      const list = this.list();
      let changed = false;
      const next = list.map((m) => {
        const at = m.answered === null ? replyOf(m.id) : null;
        if (m.answered !== null || at === null || !replyAnswers(m.at, at)) return m;
        changed = true;
        return { ...m, answered: at };
      });
      if (changed) this.#write(next);
      return next;
    });
  }
}
