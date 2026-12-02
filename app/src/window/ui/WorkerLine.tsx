// E-APPWORK.W2 (DEC-95): one line per worker tied to an item - its state pill, its name and how long it has been
// quiet, and Attach when the router names its session - at most LINE_CAP, then how many more are on Workers. Attach
// names the listed project and the worker only (workers.attach); the main part reads the session and types the line.
// Every worker string is React text through visible(): never a link, a button's action or a typed line.
import type { ActionView } from '../hooks.ts';
import { visible } from '../../shared/hidden.ts';
import { LINE_CAP, quietText, type WorkerRow } from '../../shared/workers.ts';
import { Button } from './Button.tsx';
import { Pill } from './Pill.tsx';

/** Attach on a worker: the one request, its name and the project only. */
export function AttachButton({ name, project, action }: { name: string; project: string; action: ActionView }) {
  return (
    <Button disabled={action.busy || project === ''} onClick={() => void action.run({ name: 'workers.attach', args: { project, name } })}>
      Attach
    </Button>
  );
}

export function WorkerLine({ row, project, action }: { row: WorkerRow; project: string; action: ActionView }) {
  const quiet = quietText(row.quiet);
  return (
    <div className="flex flex-wrap items-center gap-xs">
      <Pill tone={row.tone}>{visible(row.word)}</Pill>
      <span className="text-ui-sm text-ink-secondary">{visible(`Worker ${row.name}${quiet === '' ? '' : ` · ${quiet}`}`)}</span>
      {row.attachable ? <AttachButton name={row.name} project={project} action={action} /> : null}
    </div>
  );
}

/** The lines for an item's workers: the first LINE_CAP, then how many more are on the Workers screen. */
export function WorkerLines({ rows, project, action }: { rows: readonly WorkerRow[]; project: string; action: ActionView }) {
  if (rows.length === 0) return null;
  const more = rows.length - LINE_CAP;
  return (
    <div className="flex flex-col gap-half">
      {rows.slice(0, LINE_CAP).map((r) => (
        <WorkerLine key={r.name} row={r} project={project} action={action} />
      ))}
      {more > 0 ? <span className="text-ui-sm text-ink-secondary">{`and ${more} more on Workers`}</span> : null}
    </div>
  );
}
