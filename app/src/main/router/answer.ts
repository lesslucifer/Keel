// The owner's answer as the router reads it (E-APPLIVE.W2): one stream-json user line, built by the host
// from checked fields only. The item id and the action id follow W1's grammar (scripts/router-app.sh);
// the item must be in the store with an answer action of that id; a choice must be one of its choices,
// a text is taken only when the action takes a typed answer and follows W1's character rules, at most
// 1,000 code points. Anything else is refused and nothing is built.
// E-APPTALK.W2 (A28): the owner's message, {id, text}, builds "Owner (app): message <id>: <text>" by the same text
// rule; the item id "message" is kept (shared/live.ts MESSAGE_ITEM_ID), so the line never reads as an answer.

import { ANSWER_CAP, ANSWER_WHY, answerTextOk, buildLive, clean, liveItem, MESSAGE_ID_SOURCE, MESSAGE_ITEM_ID, MESSAGE_WHY, OWNER_MARK } from '../../shared/live.ts';
import { ACTION_ID, NAME as ITEM_ID } from '../../shared/names.ts';

/** The answer rule's cap and refusal, the one copy (shared/live.ts): the window, the bridge and the host take the same text. */
export const TEXT_CAP = ANSWER_CAP;
export const TEXT_WHY = ANSWER_WHY;

/** W1's clean, the one copy (shared/live.ts): the window and the host take the same characters (review round 1, answer.ts:12). */
export { clean };

/** What marks a user line as the owner's word (the router reads it so: keel-router App mode): shared/live.ts OWNER_MARK, the one copy, and a space. */
export const OWNER_PREFIX = `${OWNER_MARK} `;

/** A visible text of 1..cap code points by W1's rules (shared/live.ts answerTextOk). */
export const textOk = answerTextOk;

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
 * The item's answer action `action`, from the store's items ({code: {n, at, item}}, reader/log.ts readStore: the items table),
 * read by the window's own rules (shared/live.ts buildLive: item/v2 checked whole, its parent chain too), or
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

/** The owner's line the router reads for an answer, the one copy (E-APPTALK.W1: the outside refusal and Copy show it). */
export function answerContent(item: string, action: string, answer: string): string {
  return `${OWNER_PREFIX}${item} ${action}: ${answer}`;
}

export type BuiltText = { ok: true; text: string } | { ok: false; why: string };

/** Check an answer request against the store's state and build its user line. */
export function buildAnswer(req: unknown, state: { items: Readonly<Record<string, unknown>> } | null): Built {
  const t = buildAnswerText(req, state);
  return t.ok ? { ok: true, line: userLine(t.text) } : t;
}

/** Check an answer request against the store's state and build the owner's line, by buildAnswer's checks. */
export function buildAnswerText(req: unknown, state: { items: Readonly<Record<string, unknown>> } | null): BuiltText {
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
  return { ok: true, text: answerContent(r.item, r.action, answer) };
}

/** A message id: m and 1-9 digits, the app's own count per project (messages.ts). */
export const MESSAGE_ID_RE = new RegExp(MESSAGE_ID_SOURCE);

/** The owner's line the router reads for a message, the one copy (E-APPTALK.W2, A28). */
export function messageContent(id: string, text: string): string {
  return `${OWNER_PREFIX}${MESSAGE_ITEM_ID} ${id}: ${text}`;
}

/** Check a message request ({op?, id, text}, nothing else) and build the owner's line; the text by the answer rule. */
export function buildMessageText(req: unknown): BuiltText {
  if (typeof req !== 'object' || req === null || Array.isArray(req)) return { ok: false, why: 'the message is not an object' };
  const r = req as Record<string, unknown>;
  const extra = Object.keys(r).filter((k) => !['op', 'id', 'text'].includes(k));
  if (extra.length > 0) return { ok: false, why: `unknown field: ${extra.join(', ')}` };
  if (typeof r.id !== 'string' || !MESSAGE_ID_RE.test(r.id)) return { ok: false, why: `the message id must be ${MESSAGE_ID_SOURCE}` };
  if (!textOk(r.text)) return { ok: false, why: MESSAGE_WHY };
  return { ok: true, text: messageContent(r.id, r.text) };
}

/** Check a message request and build its one stream-json user line. */
export function buildMessage(req: unknown): Built {
  const t = buildMessageText(req);
  return t.ok ? { ok: true, line: userLine(t.text) } : t;
}
