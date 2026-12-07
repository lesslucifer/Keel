/**
 * TerminalTabs — the bottom pane: one tab per open terminal (a shell, an Attach, a run), the room the shown one draws in, New terminal, Pin and Fold.
 * @tier T3 — a panel the Board composes at its bottom: it draws tabs and holds an empty room; the terminal is a view the main part draws
 * @use the bottom pane: every open terminal as a tab, one shown
 * @avoid a region of the page's own content the owner folds away — use Fold · the edge that sizes the pane — use Splitter
 * @states tabs · no terminal · shown tab · running with Stop · ended · folded · pinned · covered · browser mode · problem · off · long value wraps
 * @madeof Button · Pill · ProblemLine
 */
import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { shownTabOf, stageRect, type StageBox, type Tab } from '../terminals.ts';
import { Button } from './Button.tsx';
import { Pill } from './Pill.tsx';
import { ProblemLine } from './ProblemLine.tsx';

export interface TerminalTabsProps {
  /** One per open terminal, oldest first, from terminals.ts tabsOf. */
  tabs: readonly Tab[];
  /** The shown tab's number, or null with no tab. */
  shown: number | null;
  onShow: (tab: number) => void;
  /** Close on a shell or Attach tab (never a run's). */
  onClose: (tab: number) => void;
  /** Stop… on the shown running run. */
  onStop: () => void;
  onNew: () => void;
  folded: boolean;
  onFold: () => void;
  pinned: boolean;
  onPin: () => void;
  /** The pane's height in px from W3's Splitter: the room takes what the bar leaves. */
  height: number;
  /** The room's rectangle in whole window px, or null when there is none (folded, covered, no tab). */
  onStage: (rect: StageBox | null) => void;
  /** The Board draws over the pane (its popup, W6): every view hides. */
  covered: boolean;
  /** A native view draws in the room; false in browser mode, where the room says so. */
  drawn: boolean;
  /** The answer of the pane's last refused act, in words, or null. */
  problem: string | null;
  /** New terminal waiting on its answer. */
  busy: boolean;
  /** A build mismatch: New terminal, Close and Stop… off; a tab still shows. */
  off: boolean;
}

const CLOSE = (
  <svg viewBox="0 0 12 12" className="h-sm w-sm" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
    <path d="M3 3l6 6M9 3l-6 6" />
  </svg>
);

export function TerminalTabs({ tabs, shown, onShow, onClose, onStop, onNew, folded, onFold, pinned, onPin, height, onStage, covered, drawn, problem, busy, off }: TerminalTabsProps) {
  const room = useRef<HTMLDivElement | null>(null);
  const stage = useRef(onStage);
  stage.current = onStage;
  const shownTab = shownTabOf(tabs, shown);

  const report = useCallback(() => {
    const el = room.current;
    const box = el === null || shown === null ? null : (() => {
      const box = el.getBoundingClientRect();
      return { x: box.x, y: box.y, width: box.width, height: box.height };
    })();
    stage.current(stageRect(box, folded, covered));
  }, [shown, folded, covered]);

  useLayoutEffect(() => {
    report();
  }, [report, height, tabs.length]);

  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', report);
      return () => window.removeEventListener('resize', report);
    }
    const el = room.current;
    if (el === null) return undefined;
    const observer = new ResizeObserver(report);
    observer.observe(el);
    return () => observer.disconnect();
  }, [report]);

  const stop = shownTab !== undefined && shownTab.kind === 'run' && shownTab.mark === 'Running';

  return (
    <div className="flex h-full min-h-0 flex-col bg-canvas">
      <div role="group" aria-label="Terminal tabs" className="flex shrink-0 flex-wrap items-center gap-xs border-b border-edge px-md py-half">
        {tabs.length === 0 ? <span className="break-words text-ui-sm text-ink-secondary">No terminal open.</span> : null}
        {tabs.map((tab) => (
          <span key={tab.tab} className="inline-flex max-w-full items-center gap-half">
            <Button small wrap label={tab.label} pressed={tab.tab === shown} onPress={() => onShow(tab.tab)} />
            {tab.mark === null ? null : <Pill text={tab.mark} tone={tab.mark === 'Running' ? 'set' : 'outline'} compact />}
            {tab.kind === 'run' ? null : (
              <Button small iconOnly icon={CLOSE} label={`Close ${tab.label}`} onPress={() => onClose(tab.tab)} off={off} />
            )}
          </span>
        ))}
        <Button small label="New terminal" onPress={onNew} busy={busy} off={off} />
        {stop ? <Button small label="Stop…" onPress={onStop} off={off} /> : null}
        <Button small label="Pin" onPress={onPin} pressed={pinned} />
        <Button small label={folded ? 'Show' : 'Fold'} onPress={onFold} expanded={!folded} />
        {problem === null ? null : <ProblemLine text={problem} />}
      </div>
      {folded ? null : (
        <div ref={room} className="relative min-h-0 flex-1 overflow-hidden px-md py-half">
          {drawn ? null : (
            <p className="m-0 break-words text-ui-sm text-ink-secondary">
              {'Browser mode: the app draws this terminal here.'}
              {shownTab === undefined ? '' : ` (${shownTab.label})`}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
