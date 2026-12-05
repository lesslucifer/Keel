// One mounted specimen per contracted part, and the made-of spy that proves a part renders its
// members. E-RUNFIX.W5 gives the run panel and its line their contracts, so they get their specimens too.
import type { Run } from '../../src/shared/contract.ts';
import type { ActionView } from '../../src/window/hooks.ts';
import { RunDock } from '../../src/window/ui/RunDock.tsx';
import { RunLine } from '../../src/window/ui/RunLine.tsx';
import type { Entry } from '../../design/contract.js';

const action: ActionView = { busy: false, note: '', subject: null, run: async () => null, marks: new Map() };

const running: Run = {
  id: '500',
  project: 'p0a1b2c3d',
  item: 'run-it',
  branch: null,
  kind: 'run',
  line: 'keel check',
  folder: '/Users/you/code/keel',
  startedAt: '2026-12-05T09:00:00Z',
  endedAt: null,
  state: 'running',
  code: null,
  output: '',
  cut: false,
  note: '',
  needsInput: false,
  view: true,
};

/** Each contracted part's specimen, by name. */
export const SPECIMENS: Record<string, () => unknown> = {
  RunDock: () => <RunDock action={action} />,
  RunLine: () => <RunLine run={running} />,
};

/** The @madeof members whose spy was never called while a part rendered. */
export function madeofMissing(entry: Entry, spies: Record<string, { mock: { calls: unknown[] } }>): string[] {
  return entry.madeof.filter((name) => (spies[name]?.mock.calls.length ?? 0) === 0);
}
