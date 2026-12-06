/**
 * StatusPill — an item's status as a word and a tone, from the twelve statuses of the router.
 * @tier T2 — owns the mapping of an item's status to its word and its tone
 * @use an item's status in a card, a row or a popup
 * @avoid a label that is not an item's status — use Pill
 * @states planning · to read · approved · building · in review · to sign · merged · waiting · blocked · failed · done · closed · unknown
 * @madeof Pill
 */
import type { LiveStatus, LiveTone } from '../../shared/contract.ts';
import { LIVE_STATUS_TONES } from '../../shared/live.ts';
import { Pill, type PillTone } from './Pill.tsx';

/** An item's tone, as the colour of its pill. */
const PILL_TONE: Record<LiveTone, PillTone> = { neutral: 'outline', info: 'set', good: 'found', warn: 'warn', bad: 'missing' };

/** The pill tone of a tone an item carries (a badge's, a status's): the one map every part that draws item tones shares. */
export function pillTone(tone: LiveTone): PillTone {
  return PILL_TONE[tone];
}

const isKnown = (status: string): status is LiveStatus => Object.hasOwn(LIVE_STATUS_TONES, status);

/** The words of a status: a known one with its hyphens as spaces and its first letter in capitals ('To read'), an unknown one as it came. */
export function statusWord(status: string): string {
  if (!isKnown(status)) return status;
  const words = status.replaceAll('-', ' ');
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
}

/** The pill tone of a status: from the app's LIVE_STATUS_TONES, outline for one it does not know. */
export function statusTone(status: string): PillTone {
  return isKnown(status) ? pillTone(LIVE_STATUS_TONES[status]) : 'outline';
}

export function StatusPill({ status, compact = false }: { status: LiveStatus | string; compact?: boolean }) {
  return <Pill text={statusWord(status)} tone={statusTone(status)} bold compact={compact} />;
}
