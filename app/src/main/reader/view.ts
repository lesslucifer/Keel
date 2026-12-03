// The view waiting.get answers: the one listed project's git facts, the router's values, its alerts
// and where a click points the window. ViewReader rebuilds it on each read (the watcher's), from the
// project list, the git reader and the update log's reader, and says whether it changed; the view
// is read from memory, so waiting.get runs nothing. W6: the list, drawn from those facts by the item rules
// (src/shared/items.ts) with the owner's sent marks, on every read.

import type { Focus, LiveAlert, RouterAlert, View } from '../../shared/contract.ts';
import type { ProjectRunner, RunOptions } from '../commands.ts';
import { countsOf, itemsOf } from '../../shared/items.ts';
import { buildLive, emptyLive } from '../../shared/live.ts';
import { effectiveLevel } from '../live/floor.ts';
import { waiverUnit } from '../live/act.ts';
import { GitReader, noFacts } from './git.ts';
import { RouterLog, type StoredAlert } from './log.ts';
import { projectTargets, type WatchTarget } from '../watcher/watch.ts';

/** What waiting.get answers before anything is read: no project, no git, no router run, not heard. */
export function emptyView(): View {
  return {
    project: null,
    git: null,
    router: { run: null, n: 0, values: {}, heard: false, lastAt: null, problem: null },
    alerts: [],
    focus: null,
    scheme: null,
    readAt: null,
    changedAt: null,
    items: [],
    counts: { yours: 0, notYours: 0, sent: 0 },
    live: emptyLive(),
  };
}

export interface ListedProject {
  id: string;
  name: string;
  /** Its main checkout. */
  path: string;
}

export interface ViewReaderParts {
  /** The one listed project, or null (projects.json in the app's folder). */
  project(): Promise<ListedProject | null>;
  /** The git to read with (set in Keel, or found on the PATH), or null when none is usable. */
  git(): Promise<string | null>;
  runOptions: Omit<RunOptions, 'before245' | 'timeoutMs'>;
  now?: () => number;
  silenceMs?: number;
  /** Shows what is new among the run's alert lines; answers the numbers shown so far (alerter/alerts.ts). */
  alerter?: { take(run: string | null, alerts: readonly StoredAlert[], project?: { id: string; name: string } | null): Promise<Set<number>> };
  /** Where a click or a link points the window, as the listed project (or none) sees it. */
  focus?: (project: string | null) => Focus | null;
  /** The app macOS opens keel:// links with. */
  scheme?: () => string | null;
  /** W6: called when the listed project changes (another, or none), not at the first read: the shell clears the focus. */
  projectChanged?: () => void;
  /** E-APPHIST.W1: shows each alert read from an item's history once per alert key (alerter/alerts.ts LiveAlerts). */
  liveAlerts?: (alerts: readonly LiveAlert[], project: { id: string; name: string }) => Promise<void>;
  /** W6: the item ids the owner marked sent for this project (items/sent.ts); none when not given. */
  sent?: (project: string) => Promise<ReadonlySet<string>>;
}

/** A stored alert as the view shows it; whether it was shown is the alerter's to say. */
export function viewAlert(a: StoredAlert, shown: boolean): RouterAlert {
  return { n: a.n, at: a.at, headline: a.headline, lines: [...a.lines], wu: a.wu ?? null, link: a.link ?? null, shown };
}

/** The view without the times it was read and last changed: two reads that found the same are no change. */
function same(a: View, b: View): boolean {
  return JSON.stringify({ ...a, readAt: null, changedAt: null }) === JSON.stringify({ ...b, readAt: null, changedAt: null });
}

export class ViewReader {
  private current: View = emptyView();
  private root: string | null = null;
  private git: GitReader | null = null;
  private log: RouterLog | null = null;
  private readonly parts: ViewReaderParts;
  private readonly now: () => number;
  /** The project the last read listed: undefined before the first read. */
  private lastProject: string | null | undefined = undefined;

  constructor(parts: ViewReaderParts) {
    this.parts = parts;
    this.now = parts.now ?? Date.now;
  }

  /** The view as last read, a copy, with the focus as it stands now (a window made since the last read sees no old focus). */
  view(): View {
    const v = structuredClone(this.current);
    if (this.parts.focus !== undefined) v.focus = this.parts.focus(v.project?.id ?? null);
    return v;
  }

  /** What the watcher watches: the listed project's git folder and update log folder, or nothing. */
  targets(): WatchTarget[] {
    return this.root === null ? [] : projectTargets(this.root);
  }

  /** The git runner the reader reads `root` with, when `root` is the project it reads now; Open shares it, so an old git is found out once (W12 review round 1 nit, open.ts:132). */
  runnerFor(root: string): ProjectRunner | null {
    return this.git !== null && this.root === root ? this.git.runner : null;
  }

  /** The listed project's update log reader, or null (the alerter reads its alerts). */
  routerLog(): RouterLog | null {
    return this.log;
  }

  /** Read it all again; whether the view changed. */
  async read(): Promise<boolean> {
    const p = await this.parts.project();
    const id = p?.id ?? null;
    if (this.lastProject !== undefined && this.lastProject !== id) this.parts.projectChanged?.();
    this.lastProject = id;
    let next: View;
    if (p === null) {
      this.root = null;
      this.git = null;
      this.log = null;
      // No project: still the alerter's take, with no run, so the session's first take is spent here, not at a later Add.
      await this.parts.alerter?.take(null, []);
      next = { ...emptyView(), focus: this.parts.focus?.(null) ?? null, scheme: this.parts.scheme?.() ?? null, changedAt: this.current.changedAt };
    } else {
      if (p.path !== this.root || this.git === null || this.log === null) {
        this.root = p.path;
        this.git = new GitReader(p.path, this.parts.runOptions);
        this.log = new RouterLog({ root: p.path, now: this.now, ...(this.parts.silenceMs === undefined ? {} : { silenceMs: this.parts.silenceMs }) });
      }
      const git = await this.parts.git();
      const facts = git === null ? noFacts('git was not found: choose it in the settings') : await this.git.read(git);
      await this.log.update();
      const router = this.log.view();
      const stored = this.log.alerts();
      const shown = this.parts.alerter === undefined ? new Set<number>() : await this.parts.alerter.take(router.run, stored, { id: p.id, name: p.name });
      const sent = this.parts.sent === undefined ? new Set<string>() : await this.parts.sent(p.id);
      const items = itemsOf({ git: facts, router, sent });
      // E-APPLIVE.W3: the router's items, checked again and placed; each action's level after the floor, the
      // project's folders as git lists them now (the press checks them again).
      const folders = [p.path, ...facts.worktrees.map((w) => w.path)];
      const store = this.log.live();
      const live = buildLive(store.items, store.sync, (a) => effectiveLevel(a, folders), store.total);
      // A sign-off whose review is not a PASS opens its unit's screen 3, where the waiver steps are.
      const forUnit = { git: facts, items } as View;
      for (const row of live.rows) {
        for (const act of row.acts) {
          const a = row.item?.actions.find((x) => x.id === act.id);
          const unit = a === undefined ? null : waiverUnit(forUnit, a);
          if (unit !== null) act.unit = unit;
        }
      }
      await this.parts.liveAlerts?.(this.log.itemAlertRows(), { id: p.id, name: p.name });
      next = {
        project: { id: p.id, name: p.name },
        git: facts,
        router,
        alerts: stored.map((a) => viewAlert(a, shown.has(a.n))),
        focus: this.parts.focus?.(p.id) ?? null,
        scheme: this.parts.scheme?.() ?? null,
        readAt: new Date(this.now()).toISOString(),
        changedAt: this.current.changedAt,
        items,
        counts: countsOf(items),
        live,
      };
    }
    const changed = !same(next, this.current);
    // The last change: when a read found the view changed (the first read included), as the clock says.
    this.current = changed ? { ...next, changedAt: new Date(this.now()).toISOString() } : next;
    return changed;
  }
}
