// The owner's answer as the router reads it (E-APPLIVE.W2): one stream-json user line, built by the host
// from checked fields only. The item id and the action id follow W1's grammar (scripts/router-app.sh);
// the item must be in the store with an answer action of that id; a choice must be one of its choices,
// a text is taken only when the action takes a typed answer and follows W1's character rules, at most
// 1,000 code points. Anything else is refused and nothing is built.

import { buildLive, clean, liveItem } from '../../shared/live.ts';
import { ACTION_ID, NAME as ITEM_ID } from '../../shared/names.ts';

export const TEXT_CAP = 1000;
/** The refusal for a text off W1's rules, built from TEXT_CAP (the host's say takes the same: review round 1, host.ts:190). */
export const TEXT_WHY = `the text must be 1-${TEXT_CAP} visible characters, no control or format character`;

/** W1's clean, the one copy (shared/live.ts): the window and the host take the same characters (review round 1, answer.ts:12). */
export { clean };

const points = (s: string): number => [...s].length;

/** A visible text of 1..cap code points by W1's rules. */
export function textOk(s: unknown, cap = TEXT_CAP): s is string {
  return typeof s === 'string' && clean(s) && points(s) >= 1 && points(s) <= cap && s.trim() !== '';
}

export interface AnswerRequest {
  item: string;
  action: string;
  choice?: string;
  text?: string;
}

/** The answer action as the window reads it. */
interface AnswerAction {
  id: string;
  kind: 'answer';
  choices: string[];
  typed: boolean;
}

/**
 * The item's answer action `action`, from the store's items ({id: {n, at, item}}, reader/log.ts readStore),
 * read by the window's own rules (shared/live.ts buildLive: item/v1 checked whole, its parent chain too), or
 * null: an item the window refuses is not answered (review round 1, answer.ts:47).
 */
export function findAnswerAction(state: { items: Readonly<Record<string, unknown>> } | null, item: string, action: string): AnswerAction | null {
  if (state === null) return null;
  const it = liveItem(buildLive(state.items, null), item);
  const a = it?.actions.find((x) => x.id === action);
  if (a === undefined || a.level !== 'predefined' || a.kind !== 'answer') return null;
  return { id: a.id, kind: 'answer', choices: [...a.choices], typed: a.typed };
}

export type Built = { ok: true; line: string } | { ok: false; why: string };

/** The one stream-json user line for `content`. */
export function userLine(content: string): string {
  return `${JSON.stringify({ type: 'user', message: { role: 'user', content } })}\n`;
}

/** Check an answer request against the store's state and build its user line. */
export function buildAnswer(req: unknown, state: { items: Readonly<Record<string, unknown>> } | null): Built {
  if (typeof req !== 'object' || req === null) return { ok: false, why: 'the answer is not an object' };
  const r = req as Record<string, unknown>;
  const extra = Object.keys(r).filter((k) => !['op', 'item', 'action', 'choice', 'text'].includes(k));
  if (extra.length > 0) return { ok: false, why: `unknown field: ${extra.join(', ')}` };
  if (typeof r.item !== 'string' || !ITEM_ID.test(r.item)) return { ok: false, why: `the item id must be ${ITEM_ID.source}` };
  if (typeof r.action !== 'string' || !ACTION_ID.test(r.action)) return { ok: false, why: `the action id must be ${ACTION_ID.source}` };
  const hasChoice = r.choice !== undefined;
  const hasText = r.text !== undefined;
  if (hasChoice === hasText) return { ok: false, why: 'an answer holds a choice or a text, one of the two' };
  const action = findAnswerAction(state, r.item, r.action);
  if (action === null) return { ok: false, why: `no answer action ${r.action} on item ${r.item}` };
  let answer: string;
  if (hasChoice) {
    if (typeof r.choice !== 'string' || !action.choices.includes(r.choice)) return { ok: false, why: 'the choice is not one of the item\'s choices' };
    answer = r.choice;
  } else {
    if (!action.typed) return { ok: false, why: 'this action takes no typed answer' };
    if (!textOk(r.text)) return { ok: false, why: TEXT_WHY };
    answer = r.text;
  }
  return { ok: true, line: userLine(`Owner (app): ${r.item} ${r.action}: ${answer}`) };
}
