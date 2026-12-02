// Screen 2, Waits on you (docs/local-app.html 'The screens'; E-APPLIST.W6): the one listed project's
// items in three groups - yours, not yours (a worker acts), sent (waiting for a sign) - as the main part
// draws them (src/shared/items.ts). When the router is not heard, a line says so and that its items are
// hidden. A click on an alert points the list at a work unit: its items carry a badge and the first is
// brought into view; with none, a line says nothing of it waits on you. Every value is React text.
import { useEffect, useRef } from 'react';
import type { Item, ItemGroup, View } from '../../shared/contract.ts';
import { useRuns, type ActionView } from '../hooks.ts';
import { ItemRow, runOf } from '../ui/ItemRow.tsx';
import { RunPanel } from '../ui/RunPanel.tsx';
import { Row } from '../ui/Row.tsx';
import { Section } from '../ui/Section.tsx';
import { Button } from '../ui/Button.tsx';
import { gitTied, workerRows } from '../../shared/workers.ts';

const GROUPS: Array<{ group: ItemGroup; title: string; empty: string }> = [
  { group: 'yours', title: 'Yours', empty: 'Nothing waits on you.' },
  { group: 'not-yours', title: 'Not yours: a worker acts', empty: 'No work in motion.' },
  { group: 'sent', title: 'Sent, waiting for a sign', empty: 'Nothing marked sent.' },
];

/** The router's standing in words, when the list cannot show its items; null while it is heard. */
function routerLine(view: View): string | null {
  if (view.project === null || view.router.heard) return null;
  if (view.router.run === null) return 'The router has not started here: plans to read, questions, workers waiting and work in motion are hidden. What git shows is listed.';
  return 'The router is not heard: plans to read, questions, workers waiting and work in motion are hidden until it is. What git shows is listed.';
}

export function Waits({ view, error, action, focus, onRead }: { view: View | null; error: string; action: ActionView; focus: { wu: string | null; seq: number } | null; onRead?: (id: string) => void }) {
  // E-APPSIGN.W3: the owner's runs, live under their items.
  const runs = useRuns();
  const first = useRef<HTMLDivElement | null>(null);
  const focusedWu = focus?.wu ?? null;
  const firstFocused = view?.items.find((i) => focusedWu !== null && i.wu === focusedWu)?.id ?? null;

  useEffect(() => {
    if (focus !== null) first.current?.scrollIntoView?.({ block: 'nearest' });
  }, [focus, firstFocused]);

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

  const line = routerLine(view);
  // E-APPWORK.W2: each item's workers, while the router is heard (as the list's own worker items).
  const workers = view.router.heard ? workerRows(view.router.values, new Date()) : [];
  const projectOf = view.project.id;
  const row = (item: Item) => {
    const focused = focusedWu !== null && item.wu === focusedWu;
    return (
      <div key={item.id} ref={item.id === firstFocused ? first : undefined}>
        <ItemRow item={item} action={action} focused={focused} onRead={onRead} runs={runs} workers={gitTied(item, workers)} project={projectOf} />
      </div>
    );
  };
  // A run whose item has left the list (a merge moved it on) shows on its own, so its words stay readable.
  const mine = view.project === null ? [] : runs.filter((r) => r.project === view.project?.id);
  const loose = mine.filter((r) => !view.items.some((i) => runOf(i, [r]) !== null));
  const projectId = view.project.id;
  return (
    <div className="flex flex-col gap-xxl">
      <div className="flex">
        <Button disabled={action.busy} onClick={() => void action.run({ name: 'terminal.project', args: { project: projectId } })}>
          Terminal in the main folder
        </Button>
      </div>
      {loose.length === 0 ? null : (
        <Section title="Your last run">
          {loose.map((r) => (
            <Row key={r.startedAt}>
              <RunPanel run={r} action={action} />
            </Row>
          ))}
        </Section>
      )}
      {line === null ? null : (
        <p role="status" className="m-0 font-medium text-problem">
          {line}
        </p>
      )}
      {view.git?.problem == null ? null : (
        <p role="alert" className="m-0 font-medium text-problem">
          {`Git: ${view.git.problem}`}
        </p>
      )}
      {focusedWu !== null && firstFocused === null ? <p className="m-0 text-ink">{`Nothing of ${focusedWu} waits on you.`}</p> : null}
      {GROUPS.map(({ group, title, empty }) => {
        const items = view.items.filter((i) => i.group === group);
        return (
          <Section key={group} title={`${title} (${items.length})`}>
            {items.length === 0 ? (
              <Row>
                <span className="text-ink-secondary">{empty}</span>
              </Row>
            ) : (
              items.map(row)
            )}
          </Section>
        );
      })}
      <div className="flex flex-col gap-half px-half">
        {action.note === '' || view.items.some((i) => i.id === action.subject) ? null : (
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
