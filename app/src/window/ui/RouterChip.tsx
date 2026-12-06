/**
 * RouterChip — the project's router: its state as a word and a line, and the button that starts or stops it.
 * @tier T2 — owns how the router's state reads and which buttons it offers, through the app's routerCard
 * @use the router of the project the window shows, in the left pane
 * @avoid an item's status — use StatusPill · a label with no act — use Pill
 * @states not read · running · running with a problem · not heard · starting · not running · stopped · could not start · lost · outside · off
 * @madeof Pill · Button
 */
import type { RouterInfo } from '../../shared/contract.ts';
import type { RouterButton } from '../../shared/router.ts';
import { routerChipOf, type Heard } from '../board.ts';
import { Button } from './Button.tsx';
import { Pill } from './Pill.tsx';

export interface RouterChipProps {
  /** router.status's answer; null before the first one. */
  info: RouterInfo | null;
  /** The log's heard and last line; null when no run is read. */
  heard: Heard | null;
  /** True while the caller's router.start runs. */
  starting: boolean;
  /** A build mismatch: every button is off, the words stay. */
  off?: boolean;
  /** Another act is running: the buttons are busy, not off. */
  busy?: boolean;
  /** One of the four buttons was pressed, by routerCard's name for it. */
  onAct: (button: RouterButton) => void;
}

/** The words on each button; an ellipsis says the main part asks before it acts. */
const LABEL: Record<RouterButton, string> = {
  start: 'Start router',
  stop: 'Stop router…',
  reconnect: 'Reconnect',
  'stop-outside': 'Stop the outside router…',
};

export function RouterChip({ info, heard, starting, off = false, busy = false, onAct }: RouterChipProps) {
  const chip = routerChipOf(info, heard, starting);
  return (
    <div className="flex flex-col gap-xs">
      <div className="flex flex-wrap items-center gap-xs">
        <span className="text-legal text-ink-secondary">Router</span>
        <Pill text={chip.badge} tone={chip.tone} bold />
      </div>
      <p className="m-0 break-words text-ui-sm text-ink-secondary">{chip.line}</p>
      {chip.buttons.length === 0 ? null : (
        <div className="flex flex-wrap gap-xs">
          {chip.buttons.map((button) => (
            <Button key={button} label={LABEL[button]} onPress={() => onAct(button)} off={off} busy={busy} solid={button === 'start'} small />
          ))}
        </div>
      )}
    </div>
  );
}
