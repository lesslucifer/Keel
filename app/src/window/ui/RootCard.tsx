/**
 * RootCard — one root item in the left pane (an epic, a work unit or a step with no parent): its kind, code, status, name, parts, waits and workers; pressed to pick it.
 * @tier T2 — owns how a root item reads in the left pane: which facts, in which order, in which words
 * @use one root item in the left pane: an epic, a work unit or a step with no parent
 * @avoid an item drawn in the graph — use Card · an item's status alone — use StatusPill
 * @states picked · not picked · nothing waits · N wait · workers · no workers · with badges · with a problem · no parts · long value wraps
 * @madeof Card · Section · StatusPill · Pill · ProblemLine
 */
import type { BadgeEntry, PartEntry } from '../board.ts';
import { Card } from './Card.tsx';
import { Pill } from './Pill.tsx';
import { ProblemLine } from './ProblemLine.tsx';
import { Section } from './Section.tsx';
import { StatusPill, pillTone } from './StatusPill.tsx';

export interface RootCardProps {
  /** Epic, Work unit or Step, from the item's type. */
  kind: string;
  code: string;
  /** The item's status; null when its row could not be read. */
  status: string | null;
  name: string;
  badges: readonly BadgeEntry[];
  /** The parts, each a short code and a word, computed by the board. */
  parts: readonly PartEntry[];
  /** How many of the item and its parts wait on the owner. */
  waits: number;
  /** How many workers are tied to the item or its parts. */
  workers: number;
  /** Why the item's row could not be read, or null. */
  problem: string | null;
  picked: boolean;
  onPick: () => void;
}

const partsText = (parts: readonly PartEntry[]): string => (parts.length === 0 ? 'No parts yet' : parts.map((p) => `${p.code} ${p.word}`).join(' · '));
const workersText = (workers: number): string => (workers === 0 ? 'No workers' : workers === 1 ? '1 worker' : `${workers} workers`);

export function RootCard({ kind, code, status, name, badges, parts, waits, workers, problem, picked, onPick }: RootCardProps) {
  return (
    <Card label={name === '' ? `${kind} ${code}` : `${kind} ${code}: ${name}`} onPress={onPick} picked={picked}>
      <Section>
        <div className="flex flex-wrap items-center gap-xs">
          <span className="text-legal text-ink-secondary">{kind}</span>
          <span className="break-words font-ui text-legal text-ink">{code}</span>
          {status === null ? null : <StatusPill status={status} />}
          {badges.map((badge, at) => (
            <Pill key={`${at}-${badge.text}`} text={badge.text} tone={pillTone(badge.tone)} />
          ))}
        </div>
        <ProblemLine text={problem} />
      </Section>
      <Section>
        <p className="m-0 break-words font-ui text-ui-sm text-ink">{name}</p>
      </Section>
      <Section>
        <p className="m-0 break-words text-legal text-ink-secondary">{partsText(parts)}</p>
      </Section>
      <Section>
        <div className="flex flex-wrap items-center gap-xs">
          {waits > 0 ? <Pill text={`${waits} wait`} tone="warn" /> : <span className="text-legal text-ink-secondary">Nothing waits</span>}
          <span className="text-legal text-ink-secondary">{workersText(workers)}</span>
        </div>
      </Section>
    </Card>
  );
}
