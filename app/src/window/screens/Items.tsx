// Screen 2 while the router publishes items (E-APPLIVE.W3, item/v2 since E-APPHIST.W1; the W3 design): Items, in place of Waits on you.
// The banner while the store catches up; then one card per top item with the items under it indented inside,
// in the order the main part drew them (shared/live.ts buildLive: anything waiting on you first). A broken
// item is one red line, its children still under it. A click on an item's alert scrolls to that item.
// E-APPTALK.W2 (A28): the owner's messages to the router at the top, under the router line; the router's reply to
// a kept message (its item reply-<id>) is drawn under that message, not in the list.
import { useEffect, useRef } from 'react';
import type { LiveRow as Row, View } from '../../shared/contract.ts';
import { useMessages, useRouter, useRuns, type ActionView } from '../hooks.ts';
import { Button } from '../ui/Button.tsx';
import { LiveRow } from '../ui/LiveRow.tsx';
import { Messages } from '../ui/Messages.tsx';
import { pairReplies } from '../../shared/live.ts';
import { clockOf, routerLine } from '../../shared/router.ts';
import { tiedTo, workerRows } from '../../shared/workers.ts';

/** The banner's time and the router's line come from shared/router.ts (E-APPTALK.W1, A22). */
export { clockOf, routerLine };

/** Each row's indent under its top item: three levels at most (W1). */
const DEPTH = ['', 'border-l border-edge pl-md', 'border-l border-edge pl-xxl'];

export function Items({ view, error, action, focus, onUnit, onHistory }: { view: View | null; error: string; action: ActionView; focus: { seq: number; item?: string } | null; onUnit?: (id: string) => void; onHistory?: (code: string) => void }) {
  const runs = useRuns();
  const router = useRouter(view?.project?.id ?? null);
  // The reply items the store holds now: a new one asks the main part to mark its message answered.
  const replyIds = (view?.live.rows ?? []).filter((r) => r.depth === 0 && r.id.startsWith('reply-m')).map((r) => r.id).join(' ');
  const messages = useMessages(view?.project?.id ?? null, replyIds);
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
  const { rest, replies } = pairReplies(live.rows, messages.list);
  const cards: Row[][] = [];
  for (const r of rest) {
    const last = cards.at(-1);
    if (last !== undefined && last[0]?.top === r.top) last.push(r);
    else cards.push([r]);
  }
  const projectId = view.project.id;
  const mine = runs.filter((r) => r.project === projectId);
  // E-APPWORK.W2: each item's workers, while the router is heard (the Workers screen shows older facts, with their time).
  const workers = view.router.heard ? workerRows(view.router.values, new Date()) : [];
  const worktrees = view.git?.worktrees ?? [];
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
      <Messages project={projectId} messages={messages} replies={replies} action={action} catchingUp={live.catchingUp !== null} runs={mine} onUnit={onUnit} />
      {live.catchingUp === null ? null : (
        <p role="status" className="m-0 font-medium text-ink">
          {`The router is catching up since ${clockOf(live.catchingUp)}: commands wait; sign-offs and links work.`}
        </p>
      )}
      {cards.length === 0 ? <p className="m-0 text-ink-secondary">{live.rows.length === 0 ? 'The router has published no item yet.' : 'Nothing else from the router: its replies are under your messages.'}</p> : null}
      {cards.map((card) => (
        <section key={card[0]?.top} aria-label={card[0]?.item?.name ?? card[0]?.id} className="flex flex-col divide-y divide-line rounded-card border border-edge bg-card px-xl py-half">
          {card.map((r) => (
            <div key={r.id} ref={r.id === target ? focused : undefined} className={DEPTH[Math.min(r.depth, 2)]}>
              <LiveRow row={r} action={action} catchingUp={live.catchingUp !== null} onUnit={onUnit} runs={mine} project={projectId} onHistory={onHistory} workers={r.item === null ? [] : tiedTo(r.item, workers, worktrees)} />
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
