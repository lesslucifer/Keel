// The unpackaged run's trace (E-APPSIGN.W4, the owner's live check: a blank terminal and a Sign off… that did
// nothing, with nothing said). Every step of a request, a run's checks and dialogs, and the terminal's senders,
// shell starts and page messages, one line each on stdout, prefixed "[keel". Off in the packaged app unless
// KEEL_APP_LOG=1. Each line passes plain() (no control character) so a worker's text cannot forge a line.

import { plain } from './text.ts';

export type Log = (line: string) => void;

/** A log writing to `write` when on: unpackaged, or KEEL_APP_LOG=1; else a no-op. */
export function makeLog(packaged: boolean, env: Readonly<Record<string, string | undefined>>, write: (text: string) => void, now: () => Date = () => new Date()): Log {
  const on = !packaged || env.KEEL_APP_LOG === '1';
  if (!on) return () => undefined;
  return (line) => write(`[keel ${now().toISOString().slice(11, 23)}] ${plain(String(line), 2000).replace(/[\r\n]+/g, ' ')}\n`);
}

/**
 * A value as the trace prints it: JSON cut to `cap` characters, or "[unprintable: why]" when JSON.stringify throws (a
 * cycle, a BigInt) or gives nothing. Epic review round 1 nit (index.ts:505): an odd argument from the window threw in
 * the trace line, before the bridge could refuse the call.
 */
export function traceValue(v: unknown, cap = 500): string {
  try {
    const s = JSON.stringify(v);
    return s === undefined ? '[unprintable: no JSON form]' : s.slice(0, cap);
  } catch (e) {
    return `[unprintable: ${e instanceof Error ? e.name : 'error'}]`;
  }
}
