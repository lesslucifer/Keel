// A status pill by its tone (the E-APPLIVE.W3 design's tone map): an outline for neutral, the badge fills for the
// rest. A router item's status and badges, and (E-APPWORK.W2) a worker's state, draw with it. Its words are React text.
import type { LiveTone } from '../../shared/contract.ts';

const TONE: Record<LiveTone, string> = {
  neutral: 'border border-edge text-ink-secondary',
  info: 'bg-set text-on-set',
  good: 'bg-found text-on-found',
  bad: 'bg-missing text-on-missing',
  warn: 'bg-warn text-on-warn',
};

export function Pill({ tone, children }: { tone: LiveTone; children: string }) {
  return <span className={`inline-flex h-badge shrink-0 items-center rounded-pill px-xs font-ui text-ui-sm ${TONE[tone]}`}>{children}</span>;
}
