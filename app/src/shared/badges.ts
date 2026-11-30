// Screen 3's badges (E-APPSIGN.W2): each gate check keel judged (K1, dod-checks/v1) as a badge, its
// state always in words - the colour only repeats them (the Badge's tones: found green, missing red,
// set blue). Pure: the window draws it, the main part's tests check it.
import type { CheckVerdict, UnitCheck } from './contract.ts';

export type BadgeTone = 'found' | 'missing' | 'set';

const TONE: Record<CheckVerdict, BadgeTone> = { green: 'found', red: 'missing', waived: 'set', exempt: 'set' };
const WORD: Record<CheckVerdict, string> = { green: 'passes', red: 'fails', waived: 'waived', exempt: 'not needed' };

/** A check's badge: its tone and its words ("review fails", "tests passes" reads as keel names it: "3·review fails"). */
export function badgeOf(check: Pick<UnitCheck, 'id' | 'verdict'>): { tone: BadgeTone; words: string } {
  return { tone: TONE[check.verdict], words: `${check.id} ${WORD[check.verdict]}` };
}

/** The gate's verdict in one sentence, or why it could not be read. */
export function gateWords(verdict: CheckVerdict | null, problem: string | null): string {
  if (problem !== null) return `Keel's checks could not be read: ${problem}`;
  switch (verdict) {
    case 'green':
      return 'Keel\'s gate passes on this tip.';
    case 'red':
      return 'Keel\'s gate fails on this tip: the red checks say why and how to fix it.';
    case 'waived':
      return 'Keel\'s gate passes with a waiver.';
    case 'exempt':
      return 'This change needs no evidence: keel finds no code path in it.';
    default:
      return 'Keel gave no verdict.';
  }
}
