// Screen 2 while the router publishes items (E-APPLIVE.W3; the W3 design): Items, in place of Waits on you.
// The banner while the store catches up; then one card per top item with the items under it indented inside,
// in the order the main part drew them (shared/live.ts buildLive: anything waiting on you first). A broken
// item is one red line, its children still under it. A click on an item's alert scrolls to that item.
import { useEffect, useRef } from 'react';
import type { LiveRow as Row, RouterInfo, View } from '../../shared/contract.ts';
import { useRouter, useRuns, type ActionView } from '../hooks.ts';
import { Button } from '../ui/Button.tsx';
import { LiveRow } from '../ui/LiveRow.tsx';

/** A time in the banner: the hour and minute, local. */
export function clockOf(iso: string): string {
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? iso : at.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

/**
 * The app's router above the list (the W3 plan's beside-w2.at-the-join 2): running since a time, or not
 * running with where to start it; nothing until the first status answers.
 */
export function routerLine(info: RouterInfo | null): string | null {
  if (info === null) return null;
  if (info.state === 'running') return `The router is running since ${clockOf(info.since)}.`;
  return 'The router is not running: start it on Projects.';
}

/** Each row's indent under its top item: three levels at most (W1). */
const DEPTH = ['', 'border-l border-edge pl-md', 'border-l border-edge pl-xxl'];

export function Items({ view, error, action, focus, onUnit }: { view: View | null; error: string; action: ActionView; focus: { seq: number; item?: string } | null; onUnit?: (id: string) => void }) {
  const runs = useRuns();
  const router = useRouter(view?.project?.id ?? null);
  const focused = useRef<HTMLDivElement | null>(null);
  const target = focus?.item ?? null;
  useEffect(() => {
    if (target !== null) focused.current?.scrollIntoView?.({ block: 'nearest' });
  }, [focus, target]);

  if (view === null) {
    return error === '' ? (
      <p className="m-0 text-ink-secondary">Loading…</p>
    ) : (
      <p role="alert" className="m-0 font-medium text-problem">
        {`Keel could not read the list. ${error}`}
      </p>
    );
  }
  if (view.project === null) return <p className="m-0 text-ink-secondary">No project is listed. Add one on the Projects screen.</p>;
  const live = view.live;
  const cards: Row[][] = [];
  for (const r of live.rows) {
    const last = cards.at(-1);
    if (last !== undefined && last[0]?.top === r.top) last.push(r);
    else cards.push([r]);
  }
  const projectId = view.project.id;
  const mine = runs.filter((r) => r.project === projectId);
  return (
    <div className="flex flex-col gap-xxl">
      <div className="flex">
        <Button disabled={action.busy} onClick={() => void action.run({ name: 'terminal.project', args: { project: projectId } })}>
          Terminal in the main folder
        </Button>
      </div>
      {routerLine(router.info) === null ? null : (
        <p role="status" className="m-0 text-ink-secondary">
          {routerLine(router.info)}
        </p>
      )}
      {live.catchingUp === null ? null : (
        <p role="status" className="m-0 font-medium text-ink">
          {`The router is catching up since ${clockOf(live.catchingUp)}: commands wait; sign-offs and links work.`}
        </p>
      )}
      {cards.length === 0 ? <p className="m-0 text-ink-secondary">The router has published no item yet.</p> : null}
      {cards.map((card) => (
        <section key={card[0]?.top} aria-label={card[0]?.item?.title ?? card[0]?.id} className="flex flex-col divide-y divide-line rounded-card border border-edge bg-card px-xl py-half">
          {card.map((r) => (
            <div key={r.id} ref={r.id === target ? focused : undefined} className={DEPTH[Math.min(r.depth, 2)]}>
              <LiveRow row={r} action={action} catchingUp={live.catchingUp !== null} onUnit={onUnit} runs={mine} />
            </div>
          ))}
        </section>
      ))}
      <div className="flex flex-col gap-half px-half">
        {action.note === '' || live.rows.some((r) => r.id === action.subject) ? null : (
          <p role="status" className="m-0 text-ink">
            {action.note}
          </p>
        )}
        {error === '' ? null : (
          <p role="alert" className="m-0 font-medium text-problem">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
