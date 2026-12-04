// Fitting run views to the main window (E-APPRUN.W3): every run view is drawn over the whole content area, so
// one 'resize' listener per window fits them all. Before this, each run view added its own listener and past ten
// runs Node warned MaxListenersExceeded, its closures keeping dead views reachable (review round 1, finding 10).
// Pure enough to test: a window is anything with `on` and `getContentBounds`, a view anything with `webContents`
// and `setBounds`.

/** A rectangle as Electron's setBounds takes it. */
export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The window's part this needs. */
export interface FitWindow {
  on(event: 'resize', listener: () => void): void;
  getContentBounds(): { x: number; y: number; width: number; height: number };
}

/** A run view's part this needs. */
export interface FitView {
  readonly webContents: { isDestroyed(): boolean };
  setBounds(bounds: Bounds): void;
}

/** Fits the view map's views to each window once, from one listener per window. */
export class ViewFitter {
  private readonly fitted = new WeakSet<object>();
  private readonly views: Map<number, FitView>;
  private readonly log: (line: string) => void;

  constructor(views: Map<number, FitView>, log?: (line: string) => void) {
    this.views = views;
    this.log = log ?? (() => undefined);
  }

  /** Fit every live view to `win`'s content bounds (a gone view or window is skipped). */
  fit(win: FitWindow): void {
    let b;
    try {
      b = win.getContentBounds();
    } catch {
      return;
    }
    for (const view of this.views.values()) {
      try {
        if (!view.webContents.isDestroyed()) view.setBounds({ x: 0, y: 0, width: b.width, height: b.height });
      } catch {
        // its window is gone
      }
    }
  }

  /** Add the one resize listener a window gets; a second call for the same window adds none. */
  bind(win: FitWindow): void {
    if (this.fitted.has(win)) return;
    this.fitted.add(win);
    win.on('resize', () => this.fit(win));
    this.log('run views: one resize listener bound to the window');
  }
}
