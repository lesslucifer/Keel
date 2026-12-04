// A run's lines, its output file and its record (E-APPRUN.W3; docs/app-contract.html "A command's run",
// E-APPRUN.W2's confirmed rules). Pure: the start line, the end line and its tail, the output file's
// bounds and the record beside it are built here from plain values. The main part writes what these
// return, and nothing here touches a file or a process.
//
// The lines are the app's fact, never the owner's word: they start "App: run ", a tail line starts "| ",
// and a line of the output that would read as the owner's ("Owner (app):") is kept behind its "| ".
// scripts/router-app.sh's run_body is the one reader: an item and an action in shared/names.ts's grammar, at
// most eleven lines, a tail line at most 200 characters, the output under the main checkout's .router/out/.

import { clean, cleanChar } from '../../shared/live.ts';
import { ACTION_ID_SOURCE, NAME_SOURCE } from '../../shared/names.ts';

/** What a run's end says: its exit code, or a state the code cannot tell (a limit, a quit, a crash). */
export type EndState = 'done' | 'failed' | 'timed-out' | 'stopped' | 'not-started' | 'lost';

/** The most lines of output a run's end carries after its end line (router-app.sh: eleven lines in all). */
export const TAIL_LINES = 10;

/** The most characters of one tail line, its "| " included (router-app.sh run_body: length <= 200 on the whole line). */
export const TAIL_CHARS = 200;

/** The most characters of output one tail line carries: TAIL_CHARS less its "| ". */
export const TAIL_TEXT_CHARS = TAIL_CHARS - 2;

/** The most bytes of a run's output file kept: the last this many (W3 plan details.output). */
export const OUTPUT_CAP = 5 * 1024 * 1024;

/** How many output files a project keeps; the older ones go (W3 plan details.output). */
export const OUTPUT_KEEP = 100;

/** How long a run goes before its start line is sent (the owner's app rule, 2026-12-03). */
export const START_AFTER_MS = 5_000;

/** How long after its limit's Ctrl-C a run is killed. */
export const KILL_AFTER_MS = 10_000;

/** The default time limit, in whole minutes (W2's open question 2). */
export const DEFAULT_LIMIT_MIN = 30;

/** An item and an action in a line: scripts/router-app.sh inbox_line's run_body reads exactly these (shared/names.ts's grammar). */
export const RUN_ITEM = new RegExp(`^${NAME_SOURCE}$`);
export const RUN_ACTION = new RegExp(ACTION_ID_SOURCE);

/**
 * A terminal's output as the file keeps it: cursor, colour and screen escapes gone, a carriage return turned
 * into the line break it drew, and every character `clean` would refuse (a control, a format character, a
 * replacement character, a variation selector, a line separator…) drawn as a space. A line break stays; a tab
 * is a space too (clean refuses it). The rule is `cleanChar` itself, so a tail line can never hold a character
 * runBodyWhy refuses (E-APPRUN.W3 review round 1's blocker: a stuck end line retried forever).
 */
export function cleanOutput(text: string): string {
  // OSC (a title, a hyperlink) ends at BEL or ST; CSI and the simple two-byte escapes go too.
  const noEscapes = text
    .replace(/\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g, '')
    .replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\u001b[@-Z\\-_]/g, '')
    .replace(/\r\n?/g, '\n');
  let kept = '';
  // A tab is blanked too: clean() refuses it (a control), so a kept tab would make an end line the inbox refuses.
  for (const ch of noEscapes) kept += ch === '\n' || cleanChar(ch) ? ch : ' ';
  return kept;
}

/** One line cut to TAIL_TEXT_CHARS characters (code points), never split mid-character, so its tail line is TAIL_CHARS at most. */
export function cutLine(line: string): string {
  const points = [...line];
  return points.length <= TAIL_TEXT_CHARS ? line : points.slice(0, TAIL_TEXT_CHARS).join('');
}

/**
 * The output's last lines, as the run's end carries them: at most TAIL_LINES, each "| " and TAIL_TEXT_CHARS
 * characters, empty lines dropped. A line that reads as the owner's stays behind its "| " like every other.
 */
export function tailLines(output: string): string[] {
  const lines = cleanOutput(output).split('\n').map((l) => cutLine(l.replace(/\s+$/, '')));
  const nonEmpty = lines.filter((l) => l.trim() !== '');
  return nonEmpty.slice(-TAIL_LINES).map((l) => `| ${l}`);
}

/** The start line: after five seconds of a run still going. */
export function startLine(item: string, action: string, outputPath: string): string {
  if (!RUN_ITEM.test(item) || !RUN_ACTION.test(action)) throw new Error(`a run line names an item and an action, got ${JSON.stringify([item, action])}`);
  return `App: run ${item} ${action} started: output ${outputPath}`;
}

/** An end's values: the state, the exit code (null: none), the seconds it ran, the output and its tail. */
export interface RunEndText {
  item: string;
  action: string;
  state: EndState;
  code: number | null;
  seconds: number;
  outputPath: string;
  tail?: readonly string[];
}

/** The end line and its tail, as one text (the inbox file's body). */
export function endLine(e: RunEndText): string {
  if (!RUN_ITEM.test(e.item) || !RUN_ACTION.test(e.action)) throw new Error(`a run line names an item and an action, got ${JSON.stringify([e.item, e.action])}`);
  if (!(e.state in END_STATES)) throw new Error(`a run's end state is one of ${Object.keys(END_STATES).join('|')}`);
  if (e.code !== null && !(Number.isInteger(e.code) && e.code >= 0 && e.code <= 255)) throw new Error('a run\'s exit code is 0-255 or none');
  if (!Number.isInteger(e.seconds) || e.seconds < 0) throw new Error('a run\'s seconds are a whole number, 0 or more');
  const first = `App: run ${e.item} ${e.action} ended: ${e.state} exit ${e.code === null ? 'none' : String(e.code)} after ${String(e.seconds)}s; output ${e.outputPath}`;
  const tail = [...(e.tail ?? [])].slice(-TAIL_LINES);
  return [first, ...tail].join('\n');
}

/**
 * Why `body` is not a run's body for an inbox file (-r-), or null: scripts/router-app.sh inbox_take's run_body,
 * as the app writes it. One start or end line first, then at most ten "| " tail lines of 200 characters.
 */
export function runBodyWhy(body: string): string | null {
  const lines = body.split('\n');
  if (lines.length > TAIL_LINES + 1) return 'it holds more than eleven lines';
  for (const line of lines) if (!clean(line)) return 'it holds a control or format character';
  const first = lines[0] ?? '';
  if (first.startsWith('Owner (app): ')) return 'an owner line in a file named for a run';
  if (!first.startsWith('App: run ')) return 'it is not a run line';
  const m = new RegExp(`^App: run (${NAME_SOURCE}) (${ACTION_ID_SOURCE.slice(1, -1)}) (?<rest>.*)$`).exec(first);
  if (m === null) return 'it is not a start or end line';
  const rest = m.groups?.rest ?? '';
  if (rest.startsWith('started: output ')) {
    const out = rest.slice('started: output '.length);
    if (out === '' || !out.includes('/.router/out/') || out.endsWith('/')) return 'its output is not under the main checkout\'s .router/out/';
  } else if (rest.startsWith('ended: ')) {
    const m2 = /^(?:done|failed|timed-out|stopped|not-started|lost) exit (?:none|[0-9]{1,3}) after [0-9]{1,9}s; output (.+)$/.exec(rest.slice('ended: '.length));
    if (m2 === null) return 'it is not an end line';
    const out = m2[1] as string;
    if (!out.includes('/.router/out/') || out.endsWith('/')) return 'its output is not under the main checkout\'s .router/out/';
  } else return 'it is not a start or end line';
  for (const line of lines.slice(1)) {
    if (!line.startsWith('| ')) return 'a tail line is not "| " and at most 200 characters';
    if ([...line].length > TAIL_CHARS) return 'a tail line is not "| " and at most 200 characters';
  }
  return null;
}

/** The six end states, as one table (a check that a state is one of them). */const END_STATES: Readonly<Record<EndState, true>> = Object.freeze({
  done: true,
  failed: true,
  'timed-out': true,
  stopped: true,
  'not-started': true,
  lost: true,
});

/** Whether `v` is one of the six end states. */
export const isEndState = (v: unknown): v is EndState => typeof v === 'string' && Object.prototype.hasOwnProperty.call(END_STATES, v);

/** The whole seconds between two times, never negative. */
export function secondsBetween(started: Date | number, ended: Date | number): number {
  const s = started instanceof Date ? started.getTime() : started;
  const e = ended instanceof Date ? ended.getTime() : ended;
  return Math.max(0, Math.floor((e - s) / 1000));
}

/** The state a run's exit leaves: 0 done, any other code failed; a signal with no code is failed. */
export function stateOfExit(code: number | null, stopped: boolean, timedOut: boolean): EndState {
  if (stopped) return 'stopped';
  if (timedOut) return 'timed-out';
  return code === 0 ? 'done' : 'failed';
}

/** A UTC stamp the output file's name carries: yyyymmddThhmmssZ. */
export function utcStamp(at: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${String(at.getUTCFullYear()).padStart(4, '0')}${p(at.getUTCMonth() + 1)}${p(at.getUTCDate())}T${p(at.getUTCHours())}${p(at.getUTCMinutes())}${p(at.getUTCSeconds())}Z`;
}

/** `text` as a run code: lowercase, a letter or digit first, the other characters a dash, at most `cap`. */
export function runCode(text: string, cap: number): string {
  const slug = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return (slug === '' ? 'run' : slug).slice(0, cap);
}

/** The output file's name: <item>-<action>-<UTC yyyymmddThhmmssZ>.log, both codes inside their grammar. */
export function outputName(item: string, action: string, at: Date): string {
  const i = runCode(item, 41);
  const a = runCode(action, 25);
  if (!RUN_ITEM.test(i) || !RUN_ACTION.test(a)) throw new Error('the item or action cannot be a run code');
  return `${i}-${a}-${utcStamp(at)}.log`;
}

/** The output file's path under the main checkout's .router/out/. */
export function outputPath(main: string, item: string, action: string, at: Date): string {
  return `${main.replace(/\/+$/, '')}/.router/out/${outputName(item, action, at)}`;
}

/** The output's last OUTPUT_CAP bytes (never cut across a character), and whether anything was left out. */
export function boundOutput(text: string, cap = OUTPUT_CAP): { text: string; left: number } {
  const buf = Buffer.from(text, 'utf8');
  if (buf.length <= cap) return { text, left: 0 };
  let start = buf.length - cap;
  // Move forward off a UTF-8 continuation byte, so no character is cut in two.
  while (start < buf.length && (((buf[start] as number) & 0xc0) === 0x80)) start++;
  return { text: buf.subarray(start).toString('utf8'), left: start };
}

/**
 * The text the output file holds for `output`: the last OUTPUT_CAP bytes, and, when something was left out,
 * a first line saying how many bytes. The file is never cut mid-character.
 */
export function fileText(output: string, cap = OUTPUT_CAP): string {
  const b = boundOutput(cleanOutput(output), cap);
  return b.left === 0 ? b.text : `[... ${String(b.left)} earlier bytes left out]\n${b.text}`;
}

/** A run's record beside its output file: what the app knows at its start, and what its end completes. */
export interface RunRecord {
  item: string;
  action: string;
  kind: string;
  folder: string;
  started: string;
  /** The app's process id: a record whose pid is gone at the next start is a lost run. */
  pid: number;
  ended?: string;
  state?: EndState;
  code?: number | null;
  seconds?: number;
  sent?: boolean;
  /** The lost line was posted for this record (at most once). */
  lostSent?: boolean;
}

const RECORD_FIELDS = ['item', 'action', 'kind', 'folder', 'started', 'pid', 'ended', 'state', 'code', 'seconds', 'sent', 'lostSent'] as const;

/** The record's path: its output file's name with .json in place of .log. */
export const recordPath = (outputPath_: string): string => outputPath_.replace(/\.log$/, '.json');

/** The record at a start. */
export function startRecord(v: { item: string; action: string; kind: string; folder: string; started: Date; pid: number }): RunRecord {
  return { item: v.item, action: v.action, kind: v.kind, folder: v.folder, started: v.started.toISOString(), pid: v.pid };
}

/** The record completed at an end. */
export function endRecord(r: RunRecord, e: { state: EndState; code: number | null; seconds: number; ended: Date; sent: boolean }): RunRecord {
  return { ...r, state: e.state, code: e.code, seconds: e.seconds, ended: e.ended.toISOString(), sent: e.sent };
}

/** A record's text as it is written (one JSON object, no newline needed). */
export const recordText = (r: RunRecord): string => JSON.stringify(r);

/** A record read from a file: an object of the known fields only, or null. */
export function parseRecord(text: string): RunRecord | null {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  if (!Object.keys(o).every((k) => (RECORD_FIELDS as readonly string[]).includes(k))) return null;
  const str = (x: unknown): x is string => typeof x === 'string' && x !== '';
  if (!str(o.item) || !str(o.action) || !str(o.kind) || !str(o.folder) || !str(o.started) || !Number.isInteger(o.pid)) return null;
  const r: RunRecord = { item: o.item, action: o.action, kind: o.kind, folder: o.folder, started: o.started, pid: o.pid as number };
  if (o.ended !== undefined) {
    if (!str(o.ended)) return null;
    r.ended = o.ended;
  }
  if (o.state !== undefined) {
    if (!isEndState(o.state)) return null;
    r.state = o.state;
  }
  if (o.code !== undefined) {
    if (!(o.code === null || (typeof o.code === 'number' && Number.isInteger(o.code) && o.code >= 0 && o.code <= 255))) return null;
    r.code = o.code as number | null;
  }
  if (o.seconds !== undefined) {
    if (!(typeof o.seconds === 'number' && Number.isInteger(o.seconds) && o.seconds >= 0)) return null;
    r.seconds = o.seconds;
  }
  if (o.sent !== undefined) {
    if (typeof o.sent !== 'boolean') return null;
    r.sent = o.sent;
  }
  if (o.lostSent !== undefined) {
    if (o.lostSent !== true) return null;
    r.lostSent = true;
  }
  return r;
}

/** Whether a record is a run lost to a crash: no end, another process's pid, and that pid gone now. */
export function isLost(r: RunRecord, nowPid: number, alive: (pid: number) => boolean): boolean {
  return r.ended === undefined && r.lostSent !== true && r.pid !== nowPid && !alive(r.pid);
}

/** The lost end line (its state and the output kept so far), and its record marked sent. */
export function lostEnd(r: RunRecord, outputPath_: string, ended: Date, tail: readonly string[]): { text: string; record: RunRecord } {
  const seconds = secondsBetween(Date.parse(r.started), ended);
  const state: EndState = 'lost';
  return {
    text: endLine({ item: r.item, action: r.action, state, code: null, seconds, outputPath: outputPath_, tail }),
    record: { ...r, ended: ended.toISOString(), state, code: null, seconds, sent: true, lostSent: true },
  };
}
