/**
 * Tile — one item drawn in the graph, with everything it has and nothing cut: its kind, status, badges, waits, name, whole description, dependencies, workers, links and actions.
 * @tier T2 — owns how an item reads in the graph: which facts, in which order, in which words
 * @use one item drawn in the graph: everything it has, nothing cut
 * @avoid one root item in the left pane — use RootCard · an item's status alone — use StatusPill
 * @states picked · not picked · waits on you · with badges · with workers · no worker · with links · no links · with actions · no actions · running · ended · depends on · with a problem · off · long value wraps
 * @madeof Card · Section · StatusPill · Pill · ProblemLine · Link · ActionRow
 */
import type { ActionEntry } from '../acts.ts';
import type { BadgeEntry } from '../board.ts';
import type { Dependency } from '../graph.ts';
import { ActionRow } from './ActionRow.tsx';
import { Card } from './Card.tsx';
import { Link } from './Link.tsx';
import { Pill } from './Pill.tsx';
import { ProblemLine } from './ProblemLine.tsx';
import { Section } from './Section.tsx';
import { StatusPill, pillTone } from './StatusPill.tsx';

export interface TileProps {
  /** Epic, Work unit, Step, or Item for a row that could not be read, from graph.ts. */
  kind: string;
  /** The accessible name only: the code is not drawn beside the kind. */
  code: string;
  /** The item's status; null for a row that could not be read. */
  status: string | null;
  /** The item's name; the row's id when it could not be read. */
  name: string;
  badges: readonly BadgeEntry[];
  /** The item needs the owner or is to sign. */
  waits: boolean;
  /** Every line of the item's description. */
  description: readonly string[];
  /** Each dependency by its name, and whether it is outside the graph. */
  dependsOn: readonly Dependency[];
  /** Each worker tied to the item, with its name and state word. */
  workers: readonly { name: string; word: string }[];
  /** The label of each link, in the item's order. */
  links: readonly string[];
  /** Each action as the action path draws it: its words, care, whether a press opens the popup, and its run. */
  actions: readonly ActionEntry[];
  /** Why the row could not be read, or null. */
  problem: string | null;
  picked: boolean;
  onPick: () => void;
  /** A link pressed, by its index in the item's links. */
  onOpenLink: (index: number) => void;
  /** An action's button pressed; the Board runs it or opens the popup at its step. */
  onPressAction: (id: string) => void;
  /** The clock a running action counts from. */
  now: Date;
  /** A build mismatch: the links are words, not buttons; the press still picks. */
  off?: boolean;
}

const dependsText = (dependsOn: readonly Dependency[]): string => dependsOn.map((d) => (d.outside ? `${d.name} (outside this graph)` : d.name)).join(' · ');

export function Tile({ kind, code, status, name, badges, waits, description, dependsOn, workers, links, actions, problem, picked, onPick, onOpenLink, onPressAction, now, off = false }: TileProps) {
  const foot = (
    <>
      <Section>
        {links.length === 0 ? (
          <p className="m-0 break-words text-legal text-ink-secondary">No links</p>
        ) : (
          <div className="flex flex-col items-start gap-half">
            {links.map((label, at) =>
              off ? (
                <span key={`${at}-${label}`} className="break-words text-ui-sm text-ink-secondary underline opacity-disabled">
                  {label}
                </span>
              ) : (
                <Link key={`${at}-${label}`} label={label} onOpen={() => onOpenLink(at)} />
              ),
            )}
          </div>
        )}
      </Section>
      <Section>
        {actions.length === 0 ? <p className="m-0 break-words text-legal text-ink-secondary">No actions</p> : <ActionRow actions={actions} now={now} onPress={onPressAction} off={off} />}
      </Section>
    </>
  );
  return (
    <Card label={name === code ? `${kind} ${code}` : `${kind} ${code}: ${name}`} onPress={onPick} picked={picked} foot={foot}>
      <Section>
        <div className="flex flex-wrap items-center gap-xs">
          <span className="font-medium text-ui text-ink">{kind}</span>
          {status === null ? null : <StatusPill status={status} compact />}
          {badges.map((badge, at) => (
            <Pill key={`${at}-${badge.text}`} text={badge.text} tone={pillTone(badge.tone)} compact />
          ))}
          {waits ? <Pill text="Waits on you" tone="warn" compact /> : null}
        </div>
        <ProblemLine text={problem} />
      </Section>
      <Section>
        <p className="m-0 break-words font-ui text-ui-sm text-ink">{name}</p>
        {description.map((line, at) => (
          <p key={`${at}-${line}`} className="m-0 break-words text-ui-sm text-ink">
            {line}
          </p>
        ))}
      </Section>
      {dependsOn.length === 0 ? null : (
        <Section label="Depends on">
          <p className="m-0 break-words text-ui-sm text-ink">{dependsText(dependsOn)}</p>
        </Section>
      )}
      <Section>
        {workers.length === 0 ? (
          <p className="m-0 break-words text-legal text-ink-secondary">No worker</p>
        ) : (
          workers.map((w) => (
            <p key={w.name} className="m-0 break-words text-legal text-ink-secondary">
              {`${w.name} · ${w.word}`}
            </p>
          ))
        )}
      </Section>
      <Section>
        <p className="m-0 break-words text-legal text-ink-secondary">Checks –</p>
      </Section>
    </Card>
  );
}
