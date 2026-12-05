// A run's one line under its item (E-RUNFIX.W5): its line or folder and where it stands, in small grey type.
// The words themselves, Stop… and the hand-off live in the run panel's bar; an item keeps no run words.
import { useEffect, useState } from 'react';
import type { Run } from '../../shared/contract.ts';
import { visible } from '../../shared/hidden.ts';
import { runStateText } from '../hooks.ts';

/**
 * RunLine — one run's line under its item: its line or folder and where it stands.
 * @tier T2 — owns how a run's state reads in one line
 * @use under an item or a closed run, where the run's words are the panel's
 * @avoid the panel's bar — use RunDock
 * @states running · done · failed · stopped · not started · timed out · lost
 * @madeof —
 */
export function RunLine({ run }: { run: Run }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    if (run.state !== 'running') return;
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, [run.state]);
  const what = run.line === '' ? run.folder : run.line;
  return <span className="text-ui-sm text-ink-secondary">{visible(`${what} · ${runStateText(run, now)}`)}</span>;
}
