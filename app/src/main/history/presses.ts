// The owner's presses, recorded (E-APPHIST.W2): every press that runs or types something - a router item's action
// (live.act) or a screen's button on a git item (run.sign, run.merge, ...) - is kept in the project's record as it
// starts and filled with its end: a run's state and exit code when it ends, a refusal with why, or, for a line typed
// in a terminal for the owner's Return, typed (its end unknown to the app). Opens (a doc, a diff, a web link) are not
// presses. The seam E-APPRUN meets (the W2 plan's where_e_apprun_meets): start() and the handle's end(); a run that
// posts its own end calls end() with it. A record that cannot be written never stops a press: the press goes on and
// the failure is logged.

import { realpath } from 'node:fs/promises';
import type { Change, Item, Run, RunKind } from '../../shared/contract.ts';
import { routerFolder } from '../router/args.ts';
import { recordAt, recordWhy, runEnd, NO_STAMP, type NewPress, type PressEnd } from './record.ts';
import { stampOf } from './store-read.ts';

/** Which router item and action a press came from (live.act), as the store held them at the press. */
export interface PressFrom {
  code: string;
  action: string;
  /** The action's kind (sign-off, merge, terminal, attach, ...) or, for a normal or needs-review action, its level. */
  kind: string;
  level: string;
}

/** A screen's press that opens a terminal: the worker (or git item) the button names, and its action and kind (Workers' Attach). */
export interface ScreenPress {
  item: string;
  action: string;
  kind: string;
}

/** What a terminal press came from: a router item's action, or a screen's button. */
export type TerminalFrom = PressFrom | ScreenPress;

/** A press as it starts: everything but where it is kept and when. */
export type PressStart = Omit<NewPress, 'at' | 'store' | 'item_id' | 'item_seq'>;

/** A started press: its end() fills the row once (a second call is ignored). */
export interface PressHandle {
  end(end: PressEnd): void;
}

const NOOP: PressHandle = Object.freeze({ end: () => undefined });

/** What recordRun and recordTerminal need: a press kept as it starts (PressRecorder; a test's fake). */
export type PressStarter = Pick<PressRecorder, 'start'>;

export interface PressRecorderParts {
  appDir: string;
  now?: () => string;
  log?: (line: string) => void;
}

export class PressRecorder {
  readonly #p: PressRecorderParts;
  constructor(parts: PressRecorderParts) {
    this.#p = parts;
  }

  now(): string {
    return (this.#p.now ?? (() => new Date().toISOString()))();
  }

  /** Keep `p` as started in `checkout`'s record (a store item stamped by the store); a handle to fill its end. */
  async start(checkout: string, p: PressStart): Promise<PressHandle> {
    try {
      const real = await realpath(checkout);
      const record = recordAt(routerFolder(this.#p.appDir, real));
      const stamp = p.source === 'item' ? await stampOf(real, p.item) : NO_STAMP;
      const seq = record.addPress({ ...p, at: this.now(), ...stamp });
      let done = false;
      return {
        end: (end) => {
          if (done) return;
          done = true;
          try {
            record.endPress(seq, { ended: this.now(), ...end });
          } catch (e) {
            this.#p.log?.(`record: the end of press ${seq} was not kept: ${recordWhy(e)}`);
          }
        },
      };
    } catch (e) {
      this.#p.log?.(`record: a press on ${p.item} ${p.action} was not kept: ${recordWhy(e)}`);
      return NOOP;
    }
  }
}

/**
 * A run (run.ts Runs.start, passed as `start`) recorded: from a router item when `from` is given, else a screen's
 * button on the git item. Its end comes from the run's own end; a run its checks refused ends refused, with why.
 */
export async function recordRun(rec: PressStarter, checkout: string, kind: RunKind, item: Item, from: PressFrom | undefined, start: (onEnd: (run: Run) => void) => Promise<Change>): Promise<Change> {
  const h = await rec.start(checkout, {
    source: from === undefined ? 'screen' : 'item',
    item: from?.code ?? item.id,
    action: from?.action ?? kind,
    kind: from?.kind ?? kind,
    level: from?.level ?? null,
    branch: item.branch,
    tip: item.tip,
    folder: null,
    line: null,
  });
  let r: Change;
  try {
    r = await start((run) => h.end({ ...runEnd(run), folder: run.folder, line: run.line }));
  } catch (e) {
    h.end({ state: 'refused', why: e instanceof Error ? e.message : String(e) });
    throw e;
  }
  if (!r.done) h.end({ state: 'refused', why: r.why });
  return r;
}

/**
 * A terminal a router item's action or a screen's button opened (`line` typed for the owner's Return, or none),
 * recorded: typed or opened, or refused with why. A router item's press is source item, with its code and level; a
 * screen's is source screen, naming what its button names and no level (as a screen's run keeps it).
 */
export async function recordTerminal(rec: PressStarter, checkout: string, folder: string, line: string | null, from: TerminalFrom, open: () => Promise<Change>): Promise<Change> {
  const row = 'code' in from
    ? { source: 'item' as const, item: from.code, action: from.action, kind: from.kind, level: from.level }
    : { source: 'screen' as const, item: from.item, action: from.action, kind: from.kind, level: null };
  const h = await rec.start(checkout, { ...row, branch: null, tip: null, folder, line });
  let r: Change;
  try {
    r = await open();
  } catch (e) {
    h.end({ state: 'refused', why: e instanceof Error ? e.message : String(e) });
    throw e;
  }
  h.end(r.done ? { state: line === null ? 'opened' : 'typed' } : { state: 'refused', why: r.why });
  return r;
}
