/**
 * ProjectSwitch — the project the window shows, by name, and Add project when there is none.
 * @tier T2 — owns how the window's project reads and when adding one is offered
 * @use the top of the left pane: the open project
 * @avoid the router's state — use RouterChip · any other act — use Button
 * @states one project · no project · adding · add refused · long value wraps
 * @madeof Button
 */
import { Button } from './Button.tsx';

export interface ProjectSwitchProps {
  /** The open project's name; null when there is none. */
  project: string | null;
  /** Add project was pressed. */
  onAdd: () => void;
  /** The add is running (the folder picker is open): the button is busy, not off. */
  busy?: boolean;
  /** A build mismatch: Add project is off, the words stay. */
  off?: boolean;
  /** The last add's answer in words; empty for none. */
  note?: string;
}

export function ProjectSwitch({ project, onAdd, busy = false, off = false, note = '' }: ProjectSwitchProps) {
  return (
    <div className="flex flex-col gap-xs">
      <h2 className="m-0 break-words font-serif text-section font-regular text-ink">{project ?? 'No project'}</h2>
      {project === null ? (
        <div className="flex flex-wrap">
          <Button label="Add project" onPress={onAdd} busy={busy} off={off} solid small />
        </div>
      ) : null}
      {note === '' ? null : <p className="m-0 break-words text-ui-sm text-ink-secondary">{note}</p>}
    </div>
  );
}
