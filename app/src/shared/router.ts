// Screen 6's Router card (E-APPLIVE.W2): the router's state as the main part reads it, and the words and
// buttons each state shows. Pure, so the window and a node test read the same rules.

import type { OutsideRouter, RouterInfo } from './contract.ts';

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

/**
 * The card for `info` (null: not read yet), and `starting` while a start runs. A router started outside the
 * app comes first: no Start while one runs, only its Stop. Start is off while any router runs.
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
      return { badge: 'Running', tone: 'found', line: `Running since ${hm(info.since)}.`, buttons: ['stop'] };
    case 'lost':
      return { badge: 'Lost', tone: 'missing', line: 'Lost: the router is running but the app cannot reach it.', buttons: ['reconnect', 'stop'] };
    case 'stopped': {
      const how = info.code !== null ? `exit ${info.code}` : `ended by ${info.signal ?? 'a signal'}`;
      return { badge: 'Stopped', tone: 'set', line: `Stopped at ${hm(info.at)}, ${how}.`, buttons: ['start'] };
    }
    case 'not-running':
      return { badge: 'Not running', tone: 'set', line: 'Not running.', buttons: ['start'] };
  }
}
