// The run panel (E-RUNFIX.W5): a bar at the window's bottom with one tab per OPEN run (oldest left), Fold or
// Show, Stop… for the shown run, the hand-off when a run needed input, and a drag handle on its top edge; under
// it a stage the shown run's native view fills, its exact height reserved by an empty plain block (the tokens have
// no pixel scale; a canvas would reallocate a backing bitmap on every drag frame for nothing). The page sends the main part only run.dock {run, x, y, width, height} with whole numbers: on each
// change, once per animation frame during a drag and once on release, and on a window resize; a refusal is
// ignored. Folded, the panel is the bar alone (height 0 hides every view); the run's words are drawn by its own
// page inside its rectangle, never here.
//
// One state, not three (the owner's live check): the OPEN runs are the runs whose view is up, which is only a
// running run - a finished run's end destroys its view (main/terminal/views.ts finish). The bar draws a tab per
// open run; the shown run is the owner's chosen one while it is open, else the newest open one; and the stage
// is drawn for the shown run alone. So a finished run has no tab, a tab never shows a blank stage, and a run's
// end can never hide another running run's stage or fold the panel (only the owner's Fold and Show fold).
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { Run } from '../../shared/contract.ts';
import { visible } from '../../shared/hidden.ts';
import { useBridge } from '../bridge.ts';
import { DOCK_MAX, DOCK_MIN_PANEL, defaultDockHeight, dockRect } from '../dock.ts';
import { useRuns, type ActionView } from '../hooks.ts';
import { Button } from './Button.tsx';

/** An open run: its view is up. A finished run's view is destroyed at its end, so it is never open. */
const isOpen = (run: Run): boolean => run.view === true && run.state === 'running';

/** A run's tab label: its item (its kind when empty). */
function tabLabel(run: Run): string {
  return run.item === '' ? run.kind : run.item;
}

/** A run's tab title: the item and the command it runs, then the folder (a title tells runs apart, never the folder alone). */
function tabTitle(run: Run): string {
  const command = run.line === '' ? 'its command' : run.line;
  return `${tabLabel(run)} · ${command} in ${run.folder}`;
}

/** A hidden view's rectangle: height 0 hides every run view in the main part. */
const hideArgs = (run: string) => ({ run, x: '0', y: '0', width: '0', height: '0' });

/**
 * RunDock — the run panel: a bar with a tab per open run, Fold or Show, and the shown run's controls.
 * @tier T3 — a panel the window composes, over the native run views' rectangles
 * @use as the window's last band, under the build line
 * @avoid inside a screen or a card — use Button
 * @states no run · folded · one open run · several open runs · running
 * @madeof —
 */
export function RunDock({ action, blocked = false }: { action: ActionView; blocked?: boolean }) {
  const bridge = useBridge();
  const runs = useRuns();
  // A tab exists only for an open run: running, with its view up (index.ts marks a run terminal's run view by
  // whether it runs; a finished run's view is destroyed). run.get is newest first; the bar draws oldest left.
  const open = useMemo(() => runs.filter(isOpen), [runs]);
  const tabs = useMemo(() => [...open].reverse(), [open]);
  const [height, setHeight] = useState(() => defaultDockHeight(window.innerHeight));
  const [folded, setFolded] = useState(false);
  // The owner's chosen run; a choice that is no longer open is ignored (the newest open run shows instead).
  const [selected, setSelected] = useState<string | null>(null);
  // A window resize is a reason to send the rectangle again.
  const [tick, setTick] = useState(0);
  const seen = useRef<Set<string>>(new Set());
  const drag = useRef<{ y: number; height: number } | null>(null);
  const frame = useRef<number | null>(null);
  const pending = useRef<number | null>(null);
  /** The last run whose view the page showed: when the last run leaves, the page still asks height 0 to hide it. */
  const lastShown = useRef<string | null>(null);

  // A new open run's view selects its tab and opens the panel; the owner's Fold stays his to press.
  useEffect(() => {
    let fresh: string | null = null;
    for (const run of open) {
      if (run.id === undefined) continue;
      if (!seen.current.has(run.id)) {
        seen.current.add(run.id);
        fresh ??= run.id;
      }
    }
    if (fresh !== null) {
      setSelected(fresh);
      setFolded(false);
    }
  }, [open]);

  // The shown run: the owner's chosen one while it is open, else the newest open one. Never a finished run, so
  // a tab always has a live stage and a run's end moves the stage to a running run without folding the panel.
  const shownRun = selected === null ? open[0] : (open.find((r) => r.id === selected) ?? open[0]);
  const shown = shownRun?.id ?? null;
  // The hand-off is not a tab: E-APPSIGN.W4 offers the newest finished run's line that needed input, by project.
  const handoff = useMemo(() => runs.find((r) => r.needsInput && r.state !== 'running'), [runs]);

  useEffect(() => {
    const onResize = () => setTick((n) => n + 1);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // One send per change of the shown run, the fold, the height and a window resize. With no open run, the last
  // shown run is asked for height 0, so no view stays up after the last tab goes. A blocked window (E-RUNFIX.W6)
  // sends nothing: run.dock is a write the older main part may not take (epic review round 1, finding 2).
  useEffect(() => {
    if (blocked) return;
    if (shown === null) {
      const gone = lastShown.current;
      if (gone === null) return;
      lastShown.current = null;
      void bridge.ask('run.dock', hideArgs(gone)).catch(() => undefined);
      return;
    }
    lastShown.current = shown;
    const rect = folded ? null : dockRect(window.innerWidth, window.innerHeight, height, false);
    const args = rect === null
      ? hideArgs(shown)
      : { run: shown, x: String(rect.x), y: String(rect.y), width: String(rect.width), height: String(rect.height) };
    void bridge.ask('run.dock', args).catch(() => undefined);
  }, [bridge, shown, folded, height, tick, blocked]);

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
    if (blocked) return;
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

  // The stage's placeholder: the shown (live) run's rectangle, or none when folded or with no open run.
  const stageRect = shown === null || folded ? null : dockRect(window.innerWidth, window.innerHeight, height, false);
  return (
    <div className="relative flex shrink-0 flex-col">
      {open.length === 0 ? null : (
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
          {open.length === 0 ? (
            <span className="text-ui-sm text-ink-secondary">No run</span>
          ) : (
            tabs.map((run) => (
              <button
                key={run.id}
                type="button"
                disabled={blocked}
                aria-pressed={run.id === shown}
                title={visible(tabTitle(run))}
                className={`shrink-0 cursor-pointer truncate text-ui-sm underline ${run.id === shown ? 'text-ink' : 'text-ink-secondary'}`}
                onClick={() => {
                  setSelected(run.id ?? null);
                  setFolded(false);
                }}
              >
                {visible(`${tabLabel(run)} · running`)}
              </button>
            ))
          )}
          {folded && open.length > 0 ? <span className="text-ui-sm text-ink-secondary">Show to see the run.</span> : null}
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-xs">
          {shownRun === undefined ? null : (
            <Button disabled={action.busy} onClick={() => action.run({ name: 'run.stop', args: { project: shownRun.project, ...(shownRun.id === undefined ? {} : { run: shownRun.id }) } })}>
              Stop…
            </Button>
          )}
          {handoff === undefined ? null : (
            <Button disabled={action.busy} onClick={() => void action.run({ name: 'terminal.handoff', args: { project: handoff.project } })}>
              Run it in Keel&apos;s terminal…
            </Button>
          )}
          {open.length === 0 ? null : (
            <button type="button" disabled={blocked} aria-expanded={!folded} className="cursor-pointer text-ui-sm text-ink underline" onClick={() => setFolded((f) => !f)}>
              {folded ? 'Show' : 'Fold'}
            </button>
          )}
        </div>
      </div>
      {stageRect === null ? null : (
        // An empty SVG reserves the stage's exact height from its layout attributes; a canvas would reallocate a
        // multi-MB backing bitmap on every drag frame while drawing nothing (epic review round 1, finding 7).
        // Not a div: a div's height needs an inline style, which the packaged content policy blocks.
        <svg data-stage="run" aria-hidden="true" width="100%" height={Math.max(0, stageRect.height)} className="block" />
      )}
    </div>
  );
}
