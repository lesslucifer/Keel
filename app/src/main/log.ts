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
