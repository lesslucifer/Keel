// The owner's inbox (E-APPTALK.W3, DEC-90): the one way the app reaches a router started outside it. The main part
// writes each owner line it checked (an answer by buildAnswerText over the store, a message by buildMessageText) as
// one file in <app folder>/router/<key>/inbox/: <13-digit ms>-<a|m>-<8 hex>.line, 0600, the line and one newline,
// written as a dotfile and renamed in, so no reader meets half a file. scripts/router-app.sh inbox wait, which the
// router keeps running, checks each file, prints its line and moves it to read/ (or to refused/ with a .why). The
// app writes only while that wait listens: its .listening mark names a live pid, or says it ended under 10 minutes
// ago (the gap between a wake and the re-arm). Only the main part writes here; read/ and refused/ keep 200 each.

import { randomBytes } from 'node:crypto';
import { closeSync, fsyncSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, unlinkSync, writeSync, constants } from 'node:fs';
import path from 'node:path';
import { alive, type StartOf } from './run-file.ts';
import { clean } from '../../shared/live.ts';
import { runBodyWhy } from '../run/end.ts';
import { INBOX_FILE_SOURCE, INBOX_GONE_WHY, INBOX_UNREAD_WHY, type InboxMark } from '../../shared/contract.ts';

export const INBOX_DIR = 'inbox';
export const READ_DIR = 'read';
export const REFUSED_DIR = 'refused';
export const LISTENING = '.listening';
/** A file's name, as the app writes it and the wait takes it. */
export const INBOX_NAME = new RegExp(INBOX_FILE_SOURCE);
/** How many files read/ and refused/ keep each. */
export const INBOX_KEPT = 200;
/** How long after a wait ends the watch still counts as armed: the router re-arms after each wake. */
export const ARMED_GRACE_MS = 10 * 60_000;
/** The most of a .why or .listening file read. */
const SMALL_CAP = 512;

/** The project's inbox in its router folder. */
export const inboxOf = (routerFolder: string): string => path.join(routerFolder, INBOX_DIR);

/** Why the folder `p` cannot be on the inbox's way, or null; made 0700 when missing; `exact`: it must be 0700. */
function folderWhy(p: string, exact: boolean): string | null {
  let st;
  try {
    st = lstatSync(p);
  } catch {
    try {
      mkdirSync(p, { mode: 0o700 });
      st = lstatSync(p);
    } catch (e) {
      return `${p} cannot be made: ${(e as Error).message}`;
    }
  }
  if (st.isSymbolicLink()) return `${p} is a symlink`;
  if (!st.isDirectory()) return `${p} is not a folder`;
  if (typeof process.getuid === 'function' && st.uid !== process.getuid()) return `${p} is not yours`;
  if ((st.mode & 0o022) !== 0) return `${p} can be written by others`;
  if (exact && (st.mode & 0o777) !== 0o700) return `${p} is not 0700`;
  return null;
}

/** The router folder's parent (written by no one else), the router folder and the inbox (0700), the user's, no symlink. */
function readyInbox(routerFolder: string): string {
  for (const [p, exact] of [[path.dirname(routerFolder), false], [routerFolder, true], [inboxOf(routerFolder), true]] as const) {
    const why = folderWhy(p, exact);
    if (why !== null) throw new Error(why);
  }
  return inboxOf(routerFolder);
}

/** A file name for a line written now: its time in ms, a for an answer, m for a message or r for a run's lines, and 8 random hex. */
export type InboxKind = 'a' | 'm' | 'r';
export function inboxName(kind: InboxKind, nowMs = Date.now(), hex = randomBytes(4).toString('hex')): string {
  return `${String(Math.floor(nowMs)).padStart(13, '0')}-${kind}-${hex}.line`;
}

/**
 * Write `line` into the project's inbox; its file's name. An owner line is one clean line; a run's body (-r-) is
 * a start or end line and its 0-10 tail lines (runBodyWhy). Throws when the folder is not the user's own 0700
 * one, or the text is not one this inbox takes.
 */
export function writeInbox(routerFolder: string, kind: InboxKind, line: string, nowMs = Date.now()): string {
  if (kind === 'r') {
    const why = runBodyWhy(line);
    if (why !== null) throw new Error(`the run's body is not one the inbox takes: ${why}`);
  } else if (!clean(line) || line.length === 0) throw new Error('the line is not one clean line');
  const inbox = readyInbox(routerFolder);
  const name = inboxName(kind, nowMs);
  const tmp = path.join(inbox, `.new-${randomBytes(4).toString('hex')}`);
  const fd = openSync(tmp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  try {
    writeSync(fd, `${line}\n`);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(tmp, path.join(inbox, name));
  trimInbox(routerFolder);
  return name;
}

/** read/ and refused/ cut to the newest `keep` files each (a refused file's .why goes with it). */
export function trimInbox(routerFolder: string, keep = INBOX_KEPT): void {
  for (const sub of [READ_DIR, REFUSED_DIR]) {
    const dir = path.join(inboxOf(routerFolder), sub);
    let names: string[];
    try {
      if (!lstatSync(dir).isDirectory()) continue;
      names = readdirSync(dir).filter((n) => INBOX_NAME.test(n)).sort();
    } catch {
      continue;
    }
    for (const n of names.slice(0, Math.max(0, names.length - keep))) {
      for (const f of [n, `${n}.why`]) {
        try {
          unlinkSync(path.join(dir, f));
        } catch {
          /* gone */
        }
      }
    }
  }
}

/** A small regular file of the user's, 0600, not a symlink: its text, or null. */
function smallFile(p: string): string | null {
  try {
    const st = lstatSync(p);
    if (!st.isFile() || st.size > SMALL_CAP || (st.mode & 0o777) !== 0o600) return null;
    if (typeof process.getuid === 'function' && st.uid !== process.getuid()) return null;
    return readFileSync(p, 'utf8');
  } catch {
    return null;
  }
}

/** How old a line may be when the wait takes it (the script refuses an older one); a minute more for its last poll. */
export const INBOX_MAX_AGE_MS = 30 * 60_000;
const UNREAD_AFTER_MS = INBOX_MAX_AGE_MS + 60_000;

/**
 * Where the file `name` stands: waiting in the inbox, read (at its move), refused (with the wait's why), or gone.
 * Every mark but waiting is final, and waiting ends (review round 1, I4 and I5): a file no watch took within its 30
 * minutes reads refused, as the wait would refuse it, so a window asking until a final mark stops asking. The
 * inbox is looked at first, then read/, then refused/: the wait's moves are renames, so a file on its way is
 * never seen nowhere.
 */
export function inboxMark(routerFolder: string, name: string, nowMs = Date.now()): InboxMark {
  if (!INBOX_NAME.test(name)) return { file: name, state: 'gone', at: null, why: INBOX_GONE_WHY };
  const inbox = inboxOf(routerFolder);
  const at = (p: string): string | null => {
    try {
      const st = lstatSync(p);
      return st.isFile() ? st.ctime.toISOString() : null;
    } catch {
      return null;
    }
  };
  if (at(path.join(inbox, name)) !== null) {
    const written = Number(name.slice(0, 13));
    return nowMs - written > UNREAD_AFTER_MS ? { file: name, state: 'refused', at: null, why: INBOX_UNREAD_WHY } : { file: name, state: 'waiting', at: null, why: null };
  }
  const read = at(path.join(inbox, READ_DIR, name));
  if (read !== null) return { file: name, state: 'read', at: read, why: null };
  const refused = at(path.join(inbox, REFUSED_DIR, name));
  if (refused !== null) {
    const text = (smallFile(path.join(inbox, REFUSED_DIR, `${name}.why`)) ?? '').split('\n')[0] ?? '';
    return { file: name, state: 'refused', at: refused, why: clean(text) && text !== '' ? text : 'the router\'s check refused it' };
  }
  return { file: name, state: 'gone', at: null, why: INBOX_GONE_WHY };
}

/**
 * Whether the router's inbox watch listens: .listening is a small 0600 file of the user's naming a live pid with its
 * start time, or one that ended under ARMED_GRACE_MS ago. Anything else is not armed.
 */
export async function inboxArmed(routerFolder: string, startOf: StartOf, nowMs = Date.now()): Promise<boolean> {
  const text = smallFile(path.join(inboxOf(routerFolder), LISTENING));
  if (text === null) return false;
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return false;
  }
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
  const m = v as Record<string, unknown>;
  if (!Number.isInteger(m.pid) || (m.pid as number) <= 0) return false;
  if (typeof m.ended === 'number') return Number.isFinite(m.ended) && nowMs - m.ended * 1000 < ARMED_GRACE_MS && nowMs - m.ended * 1000 > -60_000;
  if (typeof m.started !== 'string') return false;
  return alive(startOf, m.pid as number, m.started);
}
