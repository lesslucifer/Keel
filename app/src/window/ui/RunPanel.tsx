// A run under its item (E-APPSIGN.W3): the full line the owner confirmed and its folder, keel's or git's
// words as they arrive, the time it has run, where it stands in one sentence, what it left (git mid-merge,
// a run that needs input and its line for a terminal), and Stop… while it runs (the main part asks once).
// E-APPSIGN.W4: its http(s) addresses are links (Linked); a run that needed input offers its line in the
// app's terminal, typed there, run only when he presses Return.
// Every value is React text, and every string from a run passes visible(): its words keep their lines.
import { useEffect, useMemo, useState } from 'react';
import type { Run } from '../../shared/contract.ts';
import { visible } from '../../shared/hidden.ts';
import { runStateText, type ActionView } from '../hooks.ts';
import { Button } from './Button.tsx';
import { Path } from './Path.tsx';
import { Linked } from './Linked.tsx';

export function RunPanel({ run, action }: { run: Run; action: ActionView }) {
  const [now, setNow] = useState(() => new Date());
  // Marked once per change of its words, not on every tick of the clock (review round 1 nit, RunPanel.tsx:25).
  const words = useMemo(() => visible(run.output, true), [run.output]);
  useEffect(() => {
    if (run.state !== 'running') return;
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, [run.state]);
  return (
    <section aria-label="The run" className="flex flex-col gap-half">
      <span className="text-ui-sm text-ink-secondary">{visible(`In ${run.folder}`)}</span>
      <Path path={visible(run.line)} />
      {run.output === '' ? null : (
        <pre aria-label="Its words" className="m-0 whitespace-pre-wrap break-all font-mono text-ui-sm text-ink">
          {run.cut ? '… (earlier words left out)\n' : null}
          <Linked text={words} action={action} />
        </pre>
      )}
      <p role="status" className="m-0 text-ink">
        {runStateText(run, now)}
      </p>
      {run.note === '' ? null : <p className="m-0 font-medium text-problem">{visible(run.note)}</p>}
      {run.needsInput && run.state !== 'running' ? (
        <div className="flex">
          <Button disabled={action.busy} onClick={() => void action.run({ name: 'terminal.handoff', args: { project: run.project } })}>
            Run it in Keel's terminal…
          </Button>
        </div>
      ) : null}
      {run.state === 'running' ? (
        <div className="flex">
          <Button disabled={action.busy} onClick={() => void action.run({ name: 'run.stop', args: { project: run.project } })}>
            Stop…
          </Button>
        </div>
      ) : null}
    </section>
  );
}
