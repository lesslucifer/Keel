// The bottom pane's native side (E-RUNFIX.W5, one Dock for every view in E-APPBUILD.W7): each terminal view (a
// run's, a shell's, an Attach's) is a child of the main window, shown only inside the rectangle the window's page
// asks for. The page sends only a tab and {x, y, width, height}; the main part clamps that rectangle to the
// window's content area, keeps a stage at least DOCK_MIN_HEIGHT high, shows that tab's view and hides the rest,
// and hides them all for a folded pane (height 0). One resize listener per window re-clamps the last rectangle,
// so a view never draws outside the window. Pure enough to test: a window is anything with `on` and
// `getContentBounds`, a view anything with `webContents`, `setBounds` and `setVisible`.

import { STAGE_MIN_HEIGHT } from '../../shared/dock.ts';

/** A rectangle as Electron's setBounds takes it. */
export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The least height the pane's stage keeps (W5): the window's panel geometry reads the same shared number. */
export const DOCK_MIN_HEIGHT = STAGE_MIN_HEIGHT;

/** The window's part this needs. */
export interface DockWindow {
  on(event: 'resize', listener: () => void): void;
  getContentBounds(): { x: number; y: number; width: number; height: number };
}

/** A terminal view's part this needs. */
export interface DockView {
  readonly webContents: { isDestroyed(): boolean; focus?(): void };
  setBounds(bounds: Bounds): void;
  setVisible(visible: boolean): void;
}

/**
 * The rectangle `rect` clamped to `content`: at least 1 px wide and visible, the height at least
 * DOCK_MIN_HEIGHT (a visible stage is never 0) and no taller than the content, and its left and top
 * inside the content's area.
 */
export function clampDock(content: { x: number; y: number; width: number; height: number }, rect: Bounds): Bounds {
  const width = Math.min(Math.max(1, rect.width), Math.max(1, content.width));
  const height = Math.min(Math.max(rect.height, DOCK_MIN_HEIGHT), Math.max(1, content.height));
  const x = Math.min(Math.max(0, rect.x), Math.max(1, content.width) - width);
  const y = Math.min(Math.max(0, rect.y), Math.max(1, content.height) - height);
  return { x, y, width, height };
}

/** The terminal views of the main window, and which one the pane shows. */
export class Dock {
  private readonly views = new Map<number, DockView>();
  /** Each window's last rectangle and tab, for a resize. */
  private readonly last = new WeakMap<object, { id: number; rect: Bounds }>();
  /** The windows with their one resize listener. */
  private readonly bound = new WeakSet<object>();
  private readonly log: (line: string) => void;

  constructor(log?: (line: string) => void) {
    this.log = log ?? (() => undefined);
  }

  /** A new view, hidden until the pane asks for it (a new view must never appear at the full window). */
  add(id: number, view: DockView): void {
    this.views.set(id, view);
    try {
      view.setVisible(false);
    } catch {
      // gone
    }
  }

  /** The tab's view went away: nothing is left to show. */
  remove(id: number): void {
    this.views.delete(id);
  }

  /** Whether the tab has a live view this Dock shows. */
  has(id: number): boolean {
    const view = this.views.get(id);
    if (view === undefined) return false;
    try {
      return !view.webContents.isDestroyed();
    } catch {
      return false;
    }
  }

  /**
   * Show `id`'s view at `rect` (clamped), hide every other, and keep the rectangle for a resize. A rectangle
   * with height 0 is a folded pane: every view is hidden and no rectangle is kept. False when the tab has no
   * live view; every call is wrapped so a gone view or window never throws.
   */
  show(win: DockWindow, id: number, rect: Bounds): boolean {
    // A folded pane (height 0) hides every view, named tab or not: the tab the page last showed may have ended
    // and taken its view with it, and no other view may stay up (E-RUNFIX.W5).
    if (rect.height === 0) {
      this.hide();
      this.last.delete(win);
      return true;
    }
    const view = this.views.get(id);
    if (view === undefined) return false;
    try {
      if (view.webContents.isDestroyed()) return false;
    } catch {
      return false;
    }
    let bounds: Bounds;
    try {
      bounds = clampDock(win.getContentBounds(), rect);
    } catch {
      return false;
    }
    for (const [vid, v] of this.views) {
      try {
        if (v.webContents.isDestroyed()) continue;
        v.setVisible(vid === id);
        if (vid === id) v.setBounds(bounds);
      } catch {
        // its window is gone
      }
    }
    this.last.set(win, { id, rect });
    return true;
  }

  /** Move the keyboard focus into the tab's live view; false when it has none. */
  focus(id: number): boolean {
    const view = this.views.get(id);
    if (view === undefined) return false;
    try {
      if (view.webContents.isDestroyed()) return false;
      view.webContents.focus?.();
      return true;
    } catch {
      return false;
    }
  }

  /** Hide every view (a folded pane). */
  hide(): void {
    for (const view of this.views.values()) {
      try {
        if (!view.webContents.isDestroyed()) view.setVisible(false);
      } catch {
        // gone
      }
    }
  }

  /** A resize: re-clamp the last rectangle, when the tab it showed still has a live view. */
  fit(win: DockWindow): void {
    const kept = this.last.get(win);
    if (kept === undefined) return;
    const view = this.views.get(kept.id);
    if (view === undefined) return;
    try {
      if (view.webContents.isDestroyed()) return;
      view.setBounds(clampDock(win.getContentBounds(), kept.rect));
    } catch {
      // its window is gone
    }
  }

  /** Add the one resize listener a window gets; a second call for the same window adds none. */
  bind(win: DockWindow): void {
    if (this.bound.has(win)) return;
    this.bound.add(win);
    win.on('resize', () => this.fit(win));
    this.log('terminal dock: one resize listener bound to the window');
  }
}
