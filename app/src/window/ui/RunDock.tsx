// The run panel (E-RUNFIX.W5): a bar at the window's bottom with one tab per open run, Fold or Show, Stop…
// and the hand-off for the selected run, and a drag handle on its top edge; under it a stage the selected
// run's native view fills. The page sends the main part only run.dock {run, x, y, width, height} with whole
// numbers, on each change, during a drag and on a window resize; a refusal is ignored. The run's words are
// drawn by its own page inside its rectangle, never here.
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { Run } from '../../shared/contract.ts';
import { visible } from '../../shared/hidden.ts';
import { useBridge } from '../bridge.ts';
import { DOCK_BAR, DOCK_MAX, DOCK_MIN_PANEL, defaultDockHeight, dockRect } from '../dock.ts';
import { runStateText, useRuns, type ActionView } from '../hooks.ts';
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

/** A run's tab: its item (its kind when empty) and a state word; its title names the line and folder. */
function tabLabel(run: Run): string {
  return run.item === '' ? run.kind : run.item;
}

function tabTitle(run: Run): string {
  return run.line === '' ? run.folder : `${run.line} in ${run.folder}`;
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
  const dockable = useMemo(() => runs.filter((r) => r.view === true), [runs]);
  const [height, setHeight] = useState(() => defaultDockHeight(window.innerHeight));
  const [folded, setFolded] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  // A window resize is a reason to send the rectangle again.
  const [tick, setTick] = useState(0);
  const seen = useRef<Set<string>>(new Set());
  const drag = useRef<{ y: number; height: number } | null>(null);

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

  // One send per change of the selected run, the height or the fold, and per window resize.
  useEffect(() => {
    if (selected === null) return;
    const rect = dockRect(window.innerWidth, window.innerHeight, height, folded);
    const args = rect === null
      ? { run: selected, x: '0', y: '0', width: '0', height: '0' }
      : { run: selected, x: String(rect.x), y: String(rect.y), width: String(rect.width), height: String(rect.height) };
    void bridge.ask('run.dock', args).catch(() => undefined);
  }, [bridge, selected, folded, height, tick]);

  const clampHeight = useCallback((h: number) => Math.round(Math.min(Math.max(h, DOCK_MIN_PANEL), DOCK_MAX * window.innerHeight)), []);
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    drag.current = { y: e.clientY, height };
    if (e.currentTarget.setPointerCapture !== undefined) e.currentTarget.setPointerCapture(e.pointerId);
    e.preventDefault();
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (d === null) return;
    setHeight(clampHeight(d.height + (d.y - e.clientY)));
    if (folded) setFolded(false);
  };
  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    drag.current = null;
    if (e.currentTarget.releasePointerCapture !== undefined) e.currentTarget.releasePointerCapture(e.pointerId);
    if (d !== null) setHeight(clampHeight(d.height + (d.y - e.clientY)));
  };

  const current = selected === null ? undefined : dockable.find((r) => r.id === selected);
  // The stage's height is the panel height less the bar; the empty canvas reserves it in the page without a
  // style (the tokens have no pixel scale), and the run's native view is drawn over it. With no run open the
  // panel is the bar alone.
  const stage = Math.max(0, height - DOCK_BAR);
  return (
    <div className="relative flex shrink-0 flex-col">
      {dockable.length === 0 ? null : (
        <div role="separator" aria-label="Resize the run panel" aria-orientation="horizontal" className="absolute h-half w-full cursor-pointer" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} />
      )}
      <div role="region" aria-label="Run panel" className="flex h-bar shrink-0 items-center gap-xs border-t border-edge bg-card px-md">
        <div className="flex min-w-0 flex-1 items-center gap-xs overflow-hidden">
          {dockable.length === 0 ? (
            <span className="text-ui-sm text-ink-secondary">No run</span>
          ) : (
            dockable.map((run) => (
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
      {dockable.length === 0 ? null : (
        <div className="relative">
          {folded ? <span className="absolute px-md py-xs text-ui-sm text-ink-secondary">Show to see the run.</span> : null}
          <canvas aria-hidden="true" width={window.innerWidth} height={stage} className="block" />
        </div>
      )}
    </div>
  );
}
