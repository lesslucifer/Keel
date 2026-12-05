// The run panel (E-RUNFIX.W5): a bar at the window's bottom with one tab per open run (oldest left), Fold or
// Show, Stop… and the hand-off for the selected run, and a drag handle on its top edge; under it a stage the
// selected run's native view fills, its exact height reserved by an empty canvas (the tokens have no pixel
// scale). The page sends the main part only run.dock {run, x, y, width, height} with whole numbers: on each
// change, once per animation frame during a drag and once on release, and on a window resize; a refusal is
// ignored. Folded, the panel is the bar alone (height 0 hides every view); the run's words are drawn by its
// own page inside its rectangle, never here.
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { Run } from '../../shared/contract.ts';
import { visible } from '../../shared/hidden.ts';
import { useBridge } from '../bridge.ts';
import { DOCK_MAX, DOCK_MIN_PANEL, defaultDockHeight, dockRect } from '../dock.ts';
import { useRuns, type ActionView } from '../hooks.ts';
import { Button } from './Button.tsx';

/** The tab's word for where a run stands. */
function stateWord(run: Run): string {
  switch (run.state) {
    case 'running':
      return 'running';
    case 'done':
      return 'done';
    case 'failed':
      return 'failed';
    case 'stopped':
      return 'stopped';
    case 'not-started':
      return 'not started';
    case 'timed-out':
      return 'timed out';
    case 'lost':
      return 'lost';
  }
}

/** A run's tab: its item (its kind when empty) and a state word. */
function tabLabel(run: Run): string {
  return run.item === '' ? run.kind : run.item;
}

/** A run's tab title: the item and the command it runs, then the folder (E-RUNFIX.W5: a title tells runs apart, never the folder alone). */
function tabTitle(run: Run): string {
  const command = run.line === '' ? 'its command' : run.line;
  return `${tabLabel(run)} · ${command} in ${run.folder}`;
}

/**
 * RunDock — the run panel: a bar with a tab per open run, Fold or Show, and the selected run's controls.
 * @tier T3 — a panel the window composes, over the native run views' rectangles
 * @use as the window's last band, under the build line
 * @avoid inside a screen or a card — use Button
 * @states no run · folded · one open run · several open runs · running · ended
 * @madeof —
 */
export function RunDock({ action }: { action: ActionView }) {
  const bridge = useBridge();
  const runs = useRuns();
  // A tab exists only for a run whose view is open (index.ts marks run terminals view:true, closed ones false).
  // run.get is newest first; the bar draws them oldest left, and the newest is the selected default.
  // A tab for every run the dock knows: one whose view is open (running) and one that ended (its view closed
  // itself) - the bar never vanishes while a run is there to show (E-RUNFIX.W5's owner feedback). Only a run
  // with a view draws a stage; an ended one keeps its tab and its end state alone.
  const dockable = useMemo(() => runs.filter((r) => r.view === true || r.state !== 'running'), [runs]);
  const tabs = useMemo(() => [...dockable].reverse(), [dockable]);
  const [height, setHeight] = useState(() => defaultDockHeight(window.innerHeight));
  const [folded, setFolded] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  // A window resize is a reason to send the rectangle again.
  const [tick, setTick] = useState(0);
  const seen = useRef<Set<string>>(new Set());
  const drag = useRef<{ y: number; height: number } | null>(null);
  const frame = useRef<number | null>(null);
  const pending = useRef<number | null>(null);
  /** The last run whose view the page showed: when it leaves, the page still asks height 0 to hide it. */
  const lastShown = useRef<string | null>(null);

  // A new run's view selects its tab and opens the panel; the owner's Fold stays his to press.
  useEffect(() => {
    let fresh: Run | undefined;
    for (const run of dockable) {
      if (run.id === undefined) continue;
      if (!seen.current.has(run.id)) {
        seen.current.add(run.id);
        fresh ??= run;
      }
    }
    if (fresh !== undefined && fresh.id !== undefined) {
      setSelected(fresh.id);
      setFolded(false);
    }
  }, [dockable]);

  // A selected tab whose run is gone (the close rule closed its view) drops: the newest remaining shows, or the bar.
  useEffect(() => {
    if (selected === null || dockable.some((r) => r.id === selected)) return;
    const next = dockable[0]?.id ?? null;
    setSelected(next);
    if (next === null) setFolded(true);
  }, [dockable, selected]);

  useEffect(() => {
    const onResize = () => setTick((n) => n + 1);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const current = selected === null ? undefined : dockable.find((r) => r.id === selected);
  // An ended run's view closed itself when it ended: its tab keeps the end state, and no stage is reserved
  // (E-RUNFIX.W5's owner feedback: no terminal left behind). Height 0 hides every view.
  const stageOpen = current !== undefined && current.state === 'running';

  // One send per change of the selected run, the height, the fold, the run's state, and per window resize.
  // With no tab left, the last shown run is asked for height 0, so no view stays up after its tab goes.
  useEffect(() => {
    const shown = selected ?? lastShown.current;
    if (shown === null) return;
    if (selected !== null) lastShown.current = selected;
    const rect = selected !== null && stageOpen ? dockRect(window.innerWidth, window.innerHeight, height, folded) : null;
    const args = rect === null
      ? { run: shown, x: '0', y: '0', width: '0', height: '0' }
      : { run: shown, x: String(rect.x), y: String(rect.y), width: String(rect.width), height: String(rect.height) };
    void bridge.ask('run.dock', args).catch(() => undefined);
  }, [bridge, selected, folded, height, tick, stageOpen]);

  const clampHeight = useCallback((h: number) => Math.round(Math.min(Math.max(h, DOCK_MIN_PANEL), DOCK_MAX * window.innerHeight)), []);
  const cancelFrame = useCallback(() => {
    if (frame.current !== null) {
      cancelAnimationFrame(frame.current);
      frame.current = null;
    }
    pending.current = null;
  }, []);
  // One height per animation frame: many pointer moves in a frame are one render and one run.dock.
  const scheduleHeight = useCallback((h: number) => {
    pending.current = h;
    if (frame.current !== null) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = null;
      const next = pending.current;
      pending.current = null;
      if (next !== null) setHeight(next);
    });
  }, []);
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    drag.current = { y: e.clientY, height };
    if (e.currentTarget.setPointerCapture !== undefined) e.currentTarget.setPointerCapture(e.pointerId);
    e.preventDefault();
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (d === null) return;
    scheduleHeight(clampHeight(d.height + (d.y - e.clientY)));
    if (folded) setFolded(false);
  };
  // The drag ends on release or cancel: a cancel keeps the last height, a release takes the final one, and
  // either way one send follows (a release just after a frame still sends the final rectangle).
  const endDrag = (e: ReactPointerEvent<HTMLDivElement>, apply: boolean) => {
    const d = drag.current;
    drag.current = null;
    cancelFrame();
    if (e.currentTarget.releasePointerCapture !== undefined) e.currentTarget.releasePointerCapture(e.pointerId);
    if (d !== null && apply) setHeight(clampHeight(d.height + (d.y - e.clientY)));
    setTick((n) => n + 1);
  };
  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => endDrag(e, true);
  const onPointerCancel = (e: ReactPointerEvent<HTMLDivElement>) => endDrag(e, false);
  const onLostPointerCapture = () => {
    drag.current = null;
    cancelFrame();
  };

  const rect = dockRect(window.innerWidth, window.innerHeight, height, false);
  return (
    <div className="relative flex shrink-0 flex-col">
      {dockable.length === 0 ? null : (
        <div
          role="separator"
          aria-label="Resize the run panel"
          aria-orientation="horizontal"
          className="absolute h-half w-full cursor-pointer"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerCancel}
          onLostPointerCapture={onLostPointerCapture}
        />
      )}
      <div role="region" aria-label="Run panel" className="flex h-bar shrink-0 items-center gap-xs border-t border-edge bg-card px-md">
        <div className="flex min-w-0 flex-1 items-center gap-xs overflow-hidden">
          {dockable.length === 0 ? (
            <span className="text-ui-sm text-ink-secondary">No run</span>
          ) : (
            tabs.map((run) => (
              <button
                key={run.id}
                type="button"
                aria-pressed={run.id === selected}
                title={visible(tabTitle(run))}
                className={`shrink-0 cursor-pointer truncate text-ui-sm underline ${run.id === selected ? 'text-ink' : 'text-ink-secondary'}`}
                onClick={() => {
                  setSelected(run.id ?? null);
                  setFolded(false);
                }}
              >
                {visible(`${tabLabel(run)} · ${stateWord(run)}`)}
              </button>
            ))
          )}
          {folded && dockable.length > 0 ? <span className="text-ui-sm text-ink-secondary">Show to see the run.</span> : null}
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-xs">
          {current === undefined || current.state !== 'running' ? null : (
            <Button disabled={action.busy} onClick={() => action.run({ name: 'run.stop', args: { project: current.project, ...(current.id === undefined ? {} : { run: current.id }) } })}>
              Stop…
            </Button>
          )}
          {current === undefined || !current.needsInput || current.state === 'running' ? null : (
            <Button disabled={action.busy} onClick={() => void action.run({ name: 'terminal.handoff', args: { project: current.project } })}>
              Run it in Keel&apos;s terminal…
            </Button>
          )}
          {dockable.length === 0 ? null : (
            <button type="button" aria-expanded={!folded} className="cursor-pointer text-ui-sm text-ink underline" onClick={() => setFolded((f) => !f)}>
              {folded ? 'Show' : 'Fold'}
            </button>
          )}
        </div>
      </div>
      {folded || !stageOpen || rect === null ? null : (
        <div>
          <canvas aria-hidden="true" width={window.innerWidth} height={Math.max(0, rect.height)} className="block" />
        </div>
      )}
    </div>
  );
}
