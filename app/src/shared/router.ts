// Screen 6's Router card (E-APPLIVE.W2): the router's state as the main part reads it, and the words and
// buttons each state shows, and the Items line (E-APPTALK.W1). Pure, so the window and a node test read the same rules.

import type { OwnerMessage, OutsideRouter, RouterInfo } from './contract.ts';

export type { OutsideRouter, RouterInfo };

/** The card's buttons. */
export type RouterButton = 'start' | 'reconnect' | 'stop' | 'stop-outside';

export type RouterTone = 'set' | 'found' | 'missing';

export interface RouterCard {
  badge: string;
  tone: RouterTone;
  line: string;
  buttons: RouterButton[];
}

/** HH:MM of an ISO time, in the window's own zone. */
const hm = (iso: string): string => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

/** The hint beside a problem claude wrote as it started (A24): its usual cause, an untrusted folder. */
export const TRUST_HINT = 'If claude has not run in this folder before, open it once there in a terminal and trust the folder';

/** A time in the Items line: the hour and minute, local (the Items screen's banner uses the same). */
export function clockOf(iso: string): string {
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? iso : at.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

/** "pid 4242, since 09:15", and how many more, for routers started outside the app. */
function outsideWords(outside: readonly OutsideRouter[], when: (s: string) => string): string {
  const o = outside[0] as OutsideRouter;
  const more = outside.length > 1 ? `, and ${outside.length - 1} more` : '';
  return `pid ${o.pid}, since ${when(o.started)}${more}`;
}

/**
 * The card for `info` (null: not read yet), and `starting` while a start runs. A router started outside the
 * app comes first: no Start while one runs, only its Stop. Start is off while any router runs. A claude that
 * wrote to its error output as it started shows what it said and the trust hint (A24).
 */
export function routerCard(info: RouterInfo | null, starting: boolean): RouterCard {
  if (starting) return { badge: 'Starting', tone: 'set', line: 'Starting the router…', buttons: [] };
  if (info === null) return { badge: 'Not read', tone: 'set', line: 'Reading the router…', buttons: [] };
  if (info.outside.length > 0 && info.state !== 'running' && info.state !== 'lost') {
    const o = info.outside[0] as OutsideRouter;
    const more = info.outside.length > 1 ? ` (and ${info.outside.length - 1} more)` : '';
    return { badge: 'Outside the app', tone: 'missing', line: `A router started outside the app is running, since ${o.started}, pid ${o.pid}${more}.`, buttons: ['stop-outside'] };
  }
  switch (info.state) {
    case 'running':
      if (typeof info.problem === 'string' && info.problem !== '') {
        return { badge: 'Running, with a problem', tone: 'missing', line: `Running since ${hm(info.since)}, but claude said: ${info.problem.replace(/[.!?]$/, '')}. ${TRUST_HINT}, then stop and start the router again.`, buttons: ['stop'] };
      }
      return { badge: 'Running', tone: 'found', line: `Running since ${hm(info.since)}.`, buttons: ['stop'] };
    case 'lost':
      return { badge: 'Lost', tone: 'missing', line: 'Lost: the router is running but the app cannot reach it.', buttons: ['reconnect', 'stop'] };
    case 'stopped': {
      const how = info.code !== null ? `exit ${info.code}` : `ended by ${info.signal ?? 'a signal'}`;
      if (typeof info.problem === 'string' && info.problem !== '') {
        return { badge: 'Could not start', tone: 'missing', line: `The router stopped as it started, at ${hm(info.at)} (${how}). claude said: ${info.problem.replace(/[.!?]$/, '')}. ${TRUST_HINT}, then start the router again.`, buttons: ['start'] };
      }
      return { badge: 'Stopped', tone: 'set', line: `Stopped at ${hm(info.at)}, ${how}.`, buttons: ['start'] };
    }
    case 'not-running':
      return { badge: 'Not running', tone: 'set', line: 'Not running.', buttons: ['start'] };
  }
}

/** The Items line's words for a router no one can reach from the app (A22): the owner's terminal router. */
export const OUTSIDE_LINE_TAIL = 'Its inbox watch is not armed: an answer or a message shows the line to type in its terminal.';
/** E-APPTALK.W3: the same line while that router's inbox watch listens. */
export const OUTSIDE_LINE_ARMED = 'Its inbox watch is on: your answers and messages reach it there.';

/**
 * The router above the Items list (E-APPTALK.W1, A22): what runs, in words; nothing until the first status
 * answers. Never "not running" while a router started outside the app is listed: it is named with its pid. A
 * claude that wrote to its error output as it started says so, and where to look (A24).
 */
export function routerLine(info: RouterInfo | null): string | null {
  if (info === null) return null;
  const problem = 'problem' in info && typeof info.problem === 'string' && info.problem !== '' ? info.problem.replace(/[.!?]$/, '') : null;
  if (info.state === 'running') {
    return problem === null ? `The router is running since ${clockOf(info.since)}.` : `The router is running since ${clockOf(info.since)}, but claude said: ${problem}. See the Router card on Projects.`;
  }
  if (info.state === 'lost') return 'The app cannot reach the router: Reconnect on Projects.';
  if (info.outside.length > 0) return `Your router runs outside the app (${outsideWords(info.outside, clockOf)}). ${'inbox' in info && info.inbox === true ? OUTSIDE_LINE_ARMED : OUTSIDE_LINE_TAIL}`;
  if (problem !== null) return `The router stopped as it started. claude said: ${problem}. See the Router card on Projects.`;
  return 'The router is not running: start it on Projects.';
}

/** E-APPTALK.W1, A23: one answer as the owner pressed it, for its item. */
export interface AnswerArgs {
  item: string;
  action: string;
  choice?: string;
  text?: string;
}

/**
 * An answer's state under its item (A23): sending; sent at a time; or not sent, with why and, for a router
 * started outside the app, the line to type in its terminal. Kept in the window until the app quits (W1's open
 * point 2); Answered is W2's. E-APPTALK.W3: one written into the inbox of a router outside the app carries its
 * file (inbox), then reads Read once that router's watch took it, or Refused with the watch's why.
 */
export type Delivery =
  | { state: 'sending'; answer: string; args: AnswerArgs }
  | { state: 'sent'; at: string; answer: string; args: AnswerArgs; inbox?: string }
  | { state: 'read'; at: string; answer: string; args: AnswerArgs }
  | { state: 'refused'; answer: string; args: AnswerArgs; why: string }
  | { state: 'not-sent'; answer: string; args: AnswerArgs; why: string; line: string | null };

/** The words for an answer refused while no router runs (shared/live.ts NO_ROUTER), with what to do. */
export const NOT_SENT_NO_ROUTER = 'Not sent: the router is not running. Start it on Projects, then answer again.';

const stop = (text: string): string => (/[.!?]$/.test(text) ? text : `${text}.`);

/** An answer's state in words, under its item (A23). The line itself, and Copy, are drawn below these words. */
export function deliveryText(d: Delivery, noRouter: string): string {
  switch (d.state) {
    case 'sending':
      return `Sending: ${d.answer}…`;
    case 'sent':
      return d.inbox === undefined ? stop(`Sent at ${clockOf(d.at)}: ${d.answer}`) : stop(`Sent at ${clockOf(d.at)} to your router's inbox: ${d.answer}`);
    case 'read':
      return stop(`Read by your router at ${clockOf(d.at)}: ${d.answer}`);
    case 'refused':
      return `Not read: your router's inbox refused it (${d.why.replace(/[.!?]$/, '')}). Answer again.`;
    case 'not-sent':
      if (d.line !== null) return `Not sent: ${d.why.replace(/[.!?]$/, '')}. Type this line in its terminal:`;
      if (d.why === noRouter || d.why === `Not done: ${noRouter}`) return NOT_SENT_NO_ROUTER;
      return stop(`Not sent: ${d.why.replace(/^Not done: /, '')}`);
  }
}

/** E-APPTALK.W2: a message while no router runs, with what to do (shared/live.ts NO_ROUTER_MESSAGE's place). */
export const MESSAGE_NOT_SENT_NO_ROUTER = 'Not sent: the router is not running. Start it on Projects, then send it again.';

/**
 * A kept message's state in words (A28): Sending while the request runs (the window's own); Sent at a time, and
 * Answered at a time once the router's reply item showed; Not sent with why and what to do; for a router started
 * outside the app, the line to type (drawn below these words, with Copy); a message the app never heard back on
 * (it quit mid-send) says so.
 */
/** A message still waiting on the owner to deliver it: the app never sent it and no reply answered it (B1). */
export function messageUnsent(m: OwnerMessage): boolean {
  return m.sent === null && m.answered === null;
}

export function messageText(m: OwnerMessage, noRouter: string): string {
  // E-APPTALK.W3: one written into the inbox of a router outside the app: Read once its watch took it, or refused.
  if (m.sent !== null && typeof m.refused === 'string') return `Sent at ${clockOf(m.sent)}. Not read: your router's inbox refused it (${m.refused.replace(/[.!?]$/, '')}). Send it again.`;
  const read = typeof m.read === 'string' ? ` Read at ${clockOf(m.read)}.` : '';
  if (m.sent !== null && typeof m.inbox === 'string' && read === '' && m.answered === null) return `Sent at ${clockOf(m.sent)} to your router's inbox.`;
  if (m.sent !== null) return m.answered === null ? `${stop(`Sent at ${clockOf(m.sent)}`)}${read}` : `Sent at ${clockOf(m.sent)}.${read} Answered at ${clockOf(m.answered)}.`;
  // Epic review round 1, B1: the store answers a message the app never sent (MessageStore.answer marks every kept
  // message whose reply-<id> shows): the owner typed its line in the outside router's terminal. Its reply ends it.
  if (m.answered !== null) return `Answered at ${clockOf(m.answered)}.`;
  if (m.why === null) return 'Not sent: Keel did not hear back from the router. Send it again.';
  if (m.line !== null) return `Not sent: ${m.why.replace(/[.!?]$/, '')}. Type this line in its terminal:`;
  if (m.why === noRouter) return MESSAGE_NOT_SENT_NO_ROUTER;
  return stop(`Not sent: ${m.why}`);
}
