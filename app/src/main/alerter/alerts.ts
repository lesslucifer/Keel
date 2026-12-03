// The Alerter (local-app.html 'The stack'): one macOS alert per alert line the router writes, never
// the same line twice, across an app restart too. What was shown is recorded in the app's own folder
// (alerts.json, written atomically by store.ts) before it is shown. One model: per run, the numbers
// shown and the app session that last looked at it, the 16 runs last looked at kept. At this session's
// first look at a run (its entry lacks this session's id: a known run too, or one the record let go),
// the lines not yet shown make one summary alert (the owner's answer of 2026-11-22), each recorded
// shown; a single such line is shown as itself. The summary says Keel was closed only on the session's
// first take (a take with no run counts); otherwise it says how many are new. After that each new line
// is its own alert. A click points the
// window at the line's work unit, or at the list when it names none. The shell hands in the sink
// (Electron's Notification, or the file sink W9's test uses) and what a click does.

import path from 'node:path';
import { randomBytes } from 'node:crypto';
import type { Focus as FocusPoint, LiveAlert } from '../../shared/contract.ts';
import { LIVE_CAPS, alertKey } from '../../shared/live.ts';
import type { StoredAlert } from '../reader/log.ts';
import { load, writeAtomic } from '../store.ts';
import { plain } from '../text.ts';

export const RECORD_FILE = 'alerts.json';
/** The most numbers kept per run: the router's state keeps 20 alerts, so older numbers never come back. */
export const RECORD_CAP = 64;
/** The most runs the record keeps, the least recently looked at let go first. It is the alerter's one bound. */
export const RUNS_KEPT = 16;

/**
 * The alerter's one model: per run (least recently looked at first), the numbers shown and the app
 * session that last looked at it. "This session has looked at the run" is exactly "its entry carries
 * this session's id", so letting a run go and having looked at it can never disagree.
 */
export interface AlertRecord {
  version: 2;
  runs: Array<{ run: string; shown: number[]; session?: string }>;
}

/** One app session as decide() sees it: its id, and whether this take is its first (a take with no run included). */
export interface Session {
  id: string;
  first: boolean;
}

/** One alert as the sink shows it: a title, the project (W6, screen 1: macOS shows the time), a body, and the work unit a click opens (null: the list). */
export interface ShownAlert {
  title: string;
  /** The listed project's name; absent when none was given. */
  subtitle?: string;
  body: string;
  wu: string | null;
}

/** The subtitle field: the project's name, made plain, when there is one. */
const subtitleOf = (project: string): { subtitle?: string } => (project === '' ? {} : { subtitle: plain(project, 120) });

export interface AlertSink {
  show(alert: ShownAlert, onClick: () => void): void;
}

export function emptyRecord(): AlertRecord {
  return { version: 2, runs: [] };
}

const whole = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 1;

/** The record, or null for any shape the app does not know, version 1's included (store.ts sets it aside). */
export function parseRecord(v: unknown): AlertRecord | null {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
  const r = v as Record<string, unknown>;
  if (r.version !== 2 || !Array.isArray(r.runs)) return null;
  const runs: AlertRecord['runs'] = [];
  for (const x of r.runs as unknown[]) {
    if (typeof x !== 'object' || x === null) return null;
    const { run, shown, session } = x as Record<string, unknown>;
    if (typeof run !== 'string' || !Array.isArray(shown) || !shown.every(whole)) return null;
    if (session !== undefined && typeof session !== 'string') return null;
    runs.push({ run, shown: [...(shown as number[])], ...(session === undefined ? {} : { session }) });
  }
  return { version: 2, runs };
}

/** An alert line as an alert: its headline over its lines, the project as its subtitle, every string made plain. */
export function alertOf(a: StoredAlert, project = ''): ShownAlert {
  return { title: plain(a.headline, 200), ...subtitleOf(project), body: a.lines.map((l) => plain(l, 400)).join('\n'), wu: a.wu ?? null };
}

/**
 * Why a take is a first look at its run in this app session: 'start', on the session's first take
 * (the lines were written while Keel was closed); 'look', a run first looked at later (a project
 * switched in, a router restart, a run the record had let go); null, a run this session has looked at.
 */
export type Look = 'start' | 'look' | null;

/** The one alert for `k` lines already there at a first look; its click opens the list. Only at the start was Keel closed. */
export function summaryOf(k: number, look: 'start' | 'look', project = ''): ShownAlert {
  return { title: look === 'start' ? `${k} alerts while Keel was closed` : `${k} new alerts`, ...subtitleOf(project), body: 'The list shows each one.', wu: null };
}

/**
 * For the run's alert lines: the record after them, and what to show. A run whose entry does not
 * carry this session's id is at its first look in the session: the lines not yet shown make one
 * summary when there are two or more (owner answer 1a), titled by why (Look); after that each new
 * line is its own alert. Every take stamps the entry with the session and moves it to the newest end
 * (unchanged only when it is already there and nothing is new), so runs are let go least recently looked at.
 */
export function decide(record: AlertRecord, run: string | null, alerts: readonly StoredAlert[], session: Session, project = ''): { record: AlertRecord; show: ShownAlert[] } {
  if (run === null) return { record, show: [] };
  const entry = record.runs.find((r) => r.run === run);
  const looked = entry?.session === session.id;
  const look: Look = looked ? null : session.first ? 'start' : 'look';
  const shown = entry?.shown ?? [];
  const unseen = alerts.filter((a) => !shown.includes(a.n)).sort((a, b) => a.n - b.n);
  // Nothing new on a run this session looked at: unchanged only when it is already the newest; else it moves there,
  // so the record lets go the run least recently looked at, as RUNS_KEPT says.
  if (unseen.length === 0 && looked && record.runs.at(-1)?.run === run) return { record, show: [] };
  const next = [...new Set([...shown, ...unseen.map((a) => a.n)])].sort((a, b) => a - b).slice(-RECORD_CAP);
  const runs = [...record.runs.filter((r) => r.run !== run), { run, shown: next, session: session.id }].slice(-RUNS_KEPT);
  const show = look !== null && unseen.length > 1 ? [summaryOf(unseen.length, look, project)] : unseen.map((a) => alertOf(a, project));
  return { record: { version: 2, runs }, show };
}

/** Where a click points the window; seq grows on each point, so the window sees a second click on the same unit. */
export class Focus {
  private current: FocusPoint | null = null;
  /** The project the point was made for (an alert's), or null for any (a keel:// link names none). */
  private project: string | null = null;
  /** Every point counts on, across a clear too, so the window always sees a new click as new. */
  private seq = 0;
  /** The newest count waiting.get handed a window's page (review round 3, alerts.ts:152). */
  private seen = 0;

  point(wu: string | null, project: string | null = null, item: string | null = null): void {
    this.seq += 1;
    this.current = item === null ? { wu, seq: this.seq } : { wu, seq: this.seq, item };
    this.project = project;
  }

  /** waiting.get handed the focus counted `seq` to a window's page, which acts on it. */
  read(seq: number): void {
    if (seq > this.seen) this.seen = seq;
  }

  /** Whether a page has read the focus as it stands: only that one is dropped for a new window or a reload. */
  private delivered(): boolean {
    return this.current !== null && this.current.seq <= this.seen;
  }

  /**
   * The shell made a new window (`made`) or brought one forward (review round 1, App.tsx:24). A new window
   * starts with no focus a page has read already (the Dock, after a close); a click no page has read yet
   * is the new window's.
   */
  opened(made: boolean): void {
    if (made && this.delivered()) this.current = null;
  }

  /**
   * The window's page loaded: its first load (`first`), or a reload of the same window (View > Reload, or
   * after a crash; round 2). A reload starts with no focus a page has read already; a click made during
   * the reload, read by no page yet, stays (round 3, alerts.ts:152).
   */
  loaded(first: boolean): void {
    if (!first && this.delivered()) this.current = null;
  }

  /** The focus as `project` sees it: none when it was pointed for another project (review round 1, index.ts:191). */
  get(project?: string | null): FocusPoint | null {
    if (this.current === null) return null;
    if (this.project !== null && project !== undefined && project !== this.project) return null;
    return { ...this.current };
  }

  /** No focus (W6: the listed project changed, so a focus never names another project's work unit). */
  clear(): void {
    this.current = null;
  }
}

export interface AlerterOptions {
  /** The app's own folder (Electron's userData). */
  appDir: string;
  sink: AlertSink;
  /** What a click does: point the focus at `wu` (null: the list) for `project` (the one the alert was shown for), and open the window. */
  onClick(wu: string | null, project: string | null): void;
  /** This app session's id; a fresh random one when not given. */
  session?: string;
}

export class Alerter {
  private record: AlertRecord | null = null;
  /** This app session's id, stamped on each run it looks at (the record holds the rest). */
  private readonly session: string;
  /** Whether this session has taken once (a take with no run counts: only the first take is the start). */
  private took = false;
  private readonly opts: AlerterOptions;

  constructor(opts: AlerterOptions) {
    this.opts = opts;
    this.session = opts.session ?? `${Date.now().toString(36)}-${randomBytes(6).toString('hex')}`;
  }

  /** Show what is new among the run's alert lines, recorded first, each naming `project` and carrying it to its click; the numbers shown so far in this run. */
  async take(run: string | null, alerts: readonly StoredAlert[], project: { id: string; name: string } | null = null): Promise<Set<number>> {
    const file = path.join(this.opts.appDir, RECORD_FILE);
    if (this.record === null) this.record = (await load(file, parseRecord, emptyRecord)).value;
    const first = !this.took;
    this.took = true;
    const { record, show } = decide(this.record, run, alerts, { id: this.session, first }, project?.name ?? '');
    if (record !== this.record) {
      try {
        await writeAtomic(file, record);
      } catch {
        // Not recorded: still shown (a missed alert costs more than one shown again after a restart).
      }
      this.record = record;
    }
    for (const a of show) {
      try {
        this.opts.sink.show(a, () => this.opts.onClick(a.wu, project?.id ?? null));
      } catch {
        // A sink that fails shows nothing; the line stays in the list.
      }
    }
    return new Set(record.runs.find((r) => r.run === run)?.shown ?? []);
  }
}

// ---- E-APPLIVE.W3: a router item's alert ----

export const LIVE_RECORD_FILE = 'live-alerts.json';
/**
 * The most alert keys kept for a store of at most `items` items (round 1, alerts.ts:230): each item's current
 * alert and the one it replaced, so a catch-up re-put of either does not alert again.
 */
export const liveKeysKept = (items: number): number => items * 2;
/** The keys kept, read from the store's cap (LIVE_CAPS.items), never copied by hand. */
export const LIVE_KEYS_KEPT = liveKeysKept(LIVE_CAPS.items);

export interface LiveRecord {
  version: 1;
  keys: string[];
}

export function parseLiveRecord(v: unknown): LiveRecord | null {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
  const r = v as Record<string, unknown>;
  if (r.version !== 1 || !Array.isArray(r.keys) || !r.keys.every((k) => typeof k === 'string')) return null;
  return { version: 1, keys: [...(r.keys as string[])] };
}

/**
 * One desk alert per alert in an item's history (E-APPHIST.W1, details.item_v2.alerts): the alert is an event, not
 * part of the item. The reader holds the newest alert rows it read; the project, the store, an item code and the number
 * of the change that wrote the alert make its key (shared/live.ts alertKey); the keys shown are kept in the app's folder, recorded
 * before the alert shows, so a second read or an app reopen does not alert again. A click points the window at the item.
 */
export class LiveAlerts {
  private record: LiveRecord | null = null;
  private readonly opts: { appDir: string; sink: AlertSink; onClick(item: string, project: string): void; kept?: number };

  /** `kept`: the keys kept (LIVE_KEYS_KEPT when left out). */
  constructor(opts: { appDir: string; sink: AlertSink; onClick(item: string, project: string): void; kept?: number }) {
    this.opts = opts;
  }

  /** Show each of `alerts` not shown before; the keys shown so far. */
  async take(alerts: readonly LiveAlert[], project: { id: string; name: string }): Promise<Set<string>> {
    const file = path.join(this.opts.appDir, LIVE_RECORD_FILE);
    if (this.record === null) this.record = (await load(file, parseLiveRecord, () => ({ version: 1 as const, keys: [] }))).value;
    const fresh: Array<{ key: string; alert: LiveAlert }> = [];
    for (const alert of alerts) {
      const key = alertKey(alert, project.id);
      if (this.record.keys.includes(key) || fresh.some((f) => f.key === key)) continue;
      fresh.push({ key, alert });
    }
    if (fresh.length > 0) {
      const record: LiveRecord = { version: 1, keys: [...this.record.keys, ...fresh.map((f) => f.key)].slice(-(this.opts.kept ?? LIVE_KEYS_KEPT)) };
      try {
        await writeAtomic(file, record);
      } catch {
        // Not recorded: still shown.
      }
      this.record = record;
    }
    for (const f of fresh) {
      try {
        this.opts.sink.show({ title: plain(f.alert.headline, 200), ...subtitleOf(project.name), body: f.alert.lines.map((l) => plain(l, 400)).join('\n'), wu: null }, () => this.opts.onClick(f.alert.code, project.id));
      } catch {
        // A sink that fails shows nothing; the alert stays in the item's history.
      }
    }
    return new Set(this.record.keys);
  }
}

/** The part of Electron's Notification the sink uses. */
export interface Clickable {
  on(event: 'click' | 'close' | 'failed', listener: () => void): unknown;
  show(): void;
}

/** The most notifications the sink holds at once. */
export const HELD_CAP = 20;

/**
 * A sink over notifications `make` builds (the shell's Electron Notification): each is held until it
 * is clicked, closed or fails, since one that is collected before its click loses the click; past
 * HELD_CAP the oldest is let go. A make or show that throws shows nothing.
 */
export function heldSink(make: (alert: ShownAlert) => Clickable): AlertSink & { held(): number } {
  const held = new Set<Clickable>();
  return {
    show(alert, onClick) {
      try {
        const n = make(alert);
        held.add(n);
        if (held.size > HELD_CAP) held.delete(held.values().next().value as Clickable);
        n.on('click', () => {
          held.delete(n);
          onClick();
        });
        n.on('close', () => held.delete(n));
        n.on('failed', () => held.delete(n));
        n.show();
      } catch {
        // Shown nothing; the line stays in the list.
      }
    },
    held: () => held.size,
  };
}
