// The owner's answer as the router reads it (E-APPLIVE.W2): one stream-json user line, built by the host
// from checked fields only. The item id and the action id follow W1's grammar (scripts/router-app.sh);
// the item must be in the store with an answer action of that id; a choice must be one of its choices,
// a text is taken only when the action takes a typed answer and follows W1's character rules, at most
// 1,000 code points. Anything else is refused and nothing is built.

import { ACTION_ID, NAME as ITEM_ID } from '../../shared/names.ts';

export const TEXT_CAP = 1000;

/** W1's clean (router-app.sh): no format character, no control, none of the blanks that draw as nothing. */
export function clean(s: string): boolean {
  if (/\p{Cf}/u.test(s)) return false;
  for (const ch of s) {
    const c = ch.codePointAt(0) as number;
    if (c < 32 || (c >= 127 && c <= 159)) return false;
    if ((c >= 8203 && c <= 8207) || (c >= 8232 && c <= 8238) || (c >= 8288 && c <= 8303)) return false;
    if (c === 65279 || c === 65533 || c === 847 || c === 4447 || c === 4448 || c === 12644 || c === 65440) return false;
    if ((c >= 65024 && c <= 65039) || (c >= 917760 && c <= 917999)) return false;
  }
  return true;
}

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

/** The answer action as state.json holds it. */
interface AnswerAction {
  id: string;
  kind: 'answer';
  choices: string[];
  typed: boolean;
}

/** The item's answer action `action`, from the store's state (scripts/router-app.sh's state.json), or null. */
export function findAnswerAction(state: unknown, item: string, action: string): AnswerAction | null {
  const items = (state as { items?: unknown } | null)?.items;
  if (typeof items !== 'object' || items === null || !Object.hasOwn(items, item)) return null;
  const entry = (items as Record<string, { item?: { actions?: unknown } }>)[item];
  const actions = entry?.item?.actions;
  if (!Array.isArray(actions)) return null;
  for (const a of actions as Array<Record<string, unknown>>) {
    if (a?.id === action && a.kind === 'answer' && Array.isArray(a.choices) && a.choices.every((c) => typeof c === 'string') && typeof a.typed === 'boolean') {
      return { id: action, kind: 'answer', choices: a.choices as string[], typed: a.typed };
    }
  }
  return null;
}

export type Built = { ok: true; line: string } | { ok: false; why: string };

/** The one stream-json user line for `content`. */
export function userLine(content: string): string {
  return `${JSON.stringify({ type: 'user', message: { role: 'user', content } })}\n`;
}

/** Check an answer request against the store's state and build its user line. */
export function buildAnswer(req: unknown, state: unknown): Built {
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
    if (!textOk(r.text)) return { ok: false, why: `the text must be 1-${TEXT_CAP} visible characters, no control or format character` };
    answer = r.text;
  }
  return { ok: true, line: userLine(`Owner (app): ${r.item} ${r.action}: ${answer}`) };
}
