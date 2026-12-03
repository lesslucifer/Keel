// E-APPWORK.W2 (docs/local-app.html 'Workers'; DEC-95; UC-APP-11): the router's live workers, one row each - its
// state pill by the watchdog's rule, its name, work unit, branch, tip and uncommitted files, how long it has been
// quiet, and (E-APPWORK.W1's facts, when the watchdog writes them) its task, context and last report - with Attach
// when the router names its session. Under them, the router's own line. When the router has not been heard for 15
// minutes the rows stay and a note says the facts are as of its last line. Every worker string is React text through
// visible(): never markup, a link, a button's action or a typed line. Attach names the project and the worker only.
import type { View } from '../../shared/contract.ts';
import { visible } from '../../shared/hidden.ts';
import { clockOf } from '../../shared/router.ts';
import { contextText, quietText, workersView, type WorkerRow } from '../../shared/workers.ts';
import type { ActionView } from '../hooks.ts';
import { Pill } from '../ui/Pill.tsx';
import { Row } from '../ui/Row.tsx';
import { Section } from '../ui/Section.tsx';
import { AttachButton } from '../ui/WorkerLine.tsx';

/** A row's facts in one line: work unit, branch, tip, uncommitted files, quiet time. */
function where(r: WorkerRow): string {
  const parts = [r.unit, r.branch, r.tip === null ? null : `tip ${r.tip}`, r.dirty === null ? null : r.dirty === 0 ? 'clean' : `${r.dirty} uncommitted`, quietText(r.quiet)];
  return parts.filter((p): p is string => p !== null && p !== '').join(' · ');
}

function WorkerCard({ row, project, action }: { row: WorkerRow; project: string; action: ActionView }) {
  const facts = where(row);
  return (
    <Row label={visible(row.name)} actions={row.attachable ? <AttachButton name={row.name} project={project} action={action} /> : undefined}>
      <div className="flex flex-wrap items-center gap-xs">
        <Pill tone={row.tone}>{visible(row.word)}</Pill>
        {row.waiting === null ? null : <span className="text-ink">{visible(`On ${row.waiting}`)}</span>}
      </div>
      {facts === '' ? null : <span className="text-ui-sm text-ink-secondary">{visible(facts)}</span>}
      {row.task === null ? null : <span className="text-ink">{visible(`Task: ${row.task}`)}</span>}
      {row.context === null ? null : <span className="text-ui-sm text-ink-secondary">{`Context: ${contextText(row.context)}`}</span>}
      {row.report === null ? null : (
        <span className="text-ink">{visible(`Last report, ${clockOf(row.report.at)}${row.report.to === null ? '' : ` to ${row.report.to}`}: ${row.report.text}`)}</span>
      )}
      {row.attachable ? null : <span className="text-ui-sm text-ink-secondary">The router names no session for it: no Attach.</span>}
    </Row>
  );
}

export function Workers({ view, error, action, now }: { view: View | null; error: string; action: ActionView; now?: Date }) {
  if (view === null) {
    return error === '' ? (
      <p className="m-0 text-ink-secondary">Loading…</p>
    ) : (
      <p role="alert" className="m-0 font-medium text-problem">
        {`Keel could not read the workers. ${error}`}
      </p>
    );
  }
  if (view.project === null) return <p className="m-0 text-ink-secondary">No project is listed. Add one on the Projects screen.</p>;
  const project = view.project.id;
  const w = workersView(view.router, now ?? new Date());
  if (!w.run) return <p className="m-0 text-ink-secondary">No router runs for this project: start one on Projects to see its workers.</p>;
  const beat = w.beat;
  return (
    <div className="flex flex-col gap-xxl">
      <p className="m-0 text-ink-secondary">The router's watchdog writes these facts every 5 minutes. Attach opens Keel's terminal with the attach line typed; it runs when you press Return there, and what you type there goes to the worker.</p>
      {w.heard ? null : (
        <p role="status" className="m-0 font-medium text-problem">
          {`The router was last heard ${w.lastAt === null ? 'at an unknown time' : `at ${clockOf(w.lastAt)}`}: these facts are as of then and may be old.`}
        </p>
      )}
      <Section title={`Workers (${w.rows.length})`}>
        {w.rows.length === 0 ? (
          <Row>
            <span className="text-ink-secondary">No live worker: the router's watchdog lists none.</span>
          </Row>
        ) : (
          w.rows.map((r) => <WorkerCard key={r.name} row={r} project={project} action={action} />)
        )}
      </Section>
      {beat === null ? null : (
        <p className="m-0 text-ui-sm text-ink-secondary">
          {visible(`Router ${beat.name ?? 'unnamed'}: ${beat.state ?? 'state unknown'}${beat.workers === null ? '' : `, ${beat.workers} worker${beat.workers === 1 ? '' : 's'}`}${w.lastAt === null ? '' : `, last heard at ${clockOf(w.lastAt)}`}.`)}
        </p>
      )}
      <div className="flex flex-col gap-half px-half">
        {action.note === '' ? null : (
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
