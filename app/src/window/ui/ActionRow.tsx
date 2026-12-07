/**
 * ActionRow — an item's buttons, one per action, each with its care in words; a running one shows a spinner and its time; a press runs the action or opens the popup at its step, as its holder decides.
 * @tier T2 — owns how an action reads: its words, the ellipsis, its care, which button leads, and how a running and an ended run show
 * @use the buttons of one item: on a tile, on an alert card, in the popup
 * @avoid an answer's choices — use Button · a link to a doc — use Link
 * @states no action · one action · many actions · care: none · care: types the line · care: asks first · opens the popup · lead · running · ended · off · long value wraps
 * @madeof Button · ProblemLine
 */
import { failedRun, runLine, runningWords, type ActionEntry } from '../acts.ts';
import { Button } from './Button.tsx';
import { ProblemLine } from './ProblemLine.tsx';

export interface ActionRowProps {
  /** The item's actions as the action path made them: their words, care, whether a press opens the popup, and their run. */
  actions: readonly ActionEntry[];
  /** The clock a running time counts from; the holder ticks it each second while a run runs. */
  now: Date;
  /** The first button is solid (the popup); never on a tile or a card. */
  lead?: boolean;
  /** A button pressed, with the action's id. */
  onPress: (id: string) => void;
  /** A build mismatch, a busy request or the item's lock: every button off, the words kept. */
  off?: boolean;
}

/** The running spinner: the one declared turn, held still while the Mac asks for less motion. */
function Spinner() {
  return (
    <svg viewBox="0 0 12 12" className="h-sm w-sm animate-spin motion-reduce:animate-none" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
      <path d="M6 1.5A4.5 4.5 0 1 1 1.5 6" />
    </svg>
  );
}

export function ActionRow({ actions, now, lead = false, onPress, off = false }: ActionRowProps) {
  if (actions.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-sm gap-y-xs">
      {actions.map((action, at) => {
        const running = action.running && action.run !== null;
        const ended = action.run !== null && !running ? action.run : null;
        return (
          <div key={action.id} className="flex min-w-0 flex-wrap items-center gap-half">
            <Button
              small
              label={running && action.run !== null ? runningWords(action.words, action.run, now) : action.words}
              onPress={() => onPress(action.id)}
              off={off || (action.off && !running)}
              busy={running}
              solid={lead && at === 0}
              icon={running ? <Spinner /> : undefined}
            />
            {action.care === 'none' ? null : <span className="break-words text-legal text-ink-secondary">{action.care}</span>}
            {ended === null ? null : failedRun(ended) ? <ProblemLine text={runLine(ended, now)} /> : <span className="break-words text-legal text-ink-secondary">{runLine(ended, now)}</span>}
          </div>
        );
      })}
    </div>
  );
}
