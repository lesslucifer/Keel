// E-APPLIVE.W3 round 1 (alerts.ts:230), moved to E-APPHIST.W1: the alert keys LiveAlerts keeps follow the items
// cap, LIVE_CAPS.items, not a hand-copied number. An alert is an event from an item's history, named by its item
// code and the number of the change that wrote it: a full store whose every item alerted twice, each alert read
// again later (the reader holds the newest ones), shows nothing again, at today's cap and at a raised one.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LIVE_KEYS_KEPT, LiveAlerts, liveKeysKept } from '../../src/main/alerter/alerts.ts';
import { LIVE_CAPS } from '../../src/shared/live.ts';
import type { LiveAlert } from '../../src/shared/contract.ts';
import { tempDir } from '../support/fs.ts';

/** `count` alerts, one per item, from the changes after `from`. */
const alerts = (count: number, round: number, from: number): LiveAlert[] => Array.from({ length: count }, (_, i) => ({ store: 'r.20261202-100000.1', seq: from + i + 1, at: '', code: `i${i}`, headline: `round ${round}`, lines: ['x'] }));

test('the alert keys kept are derived from LIVE_CAPS.items: every item\'s alert and the one after it stay known (round 1, alerts.ts:230)', async (t) => {
  assert.equal(LIVE_KEYS_KEPT, liveKeysKept(LIVE_CAPS.items));
  for (const cap of [LIVE_CAPS.items, LIVE_CAPS.items * 3]) {
    const shown: string[] = [];
    const taker = new LiveAlerts({ appDir: tempDir(t, `live-alerts-${cap}`), sink: { show: (a: { title: string }) => void shown.push(a.title) } as never, onClick: () => undefined, kept: liveKeysKept(cap) });
    const p = { id: 'p', name: 'P' };
    const one = alerts(cap, 1, 0);
    const two = alerts(cap, 2, cap);
    await taker.take(one, p);
    await taker.take(two, p);
    assert.equal(shown.length, cap * 2, `cap ${cap}`);
    await taker.take(one, p);
    await taker.take(two, p);
    assert.equal(shown.length, cap * 2, `cap ${cap}: an alert read again does not show again`);
  }
});

test('an alert shows once (its click names the item); a second take, or an app reopen on the same folder, shows none; the same item\'s next alert shows', async (t) => {
  const dir = tempDir(t, 'live-alerts-once');
  const shown: Array<{ title: string; body: string }> = [];
  const clicked: string[] = [];
  const make = () => new LiveAlerts({ appDir: dir, sink: { show: (a: { title: string; body: string }, click: () => void) => (shown.push(a), click()) } as never, onClick: (item) => void clicked.push(item) });
  const p = { id: 'p', name: 'P' };
  const first: LiveAlert = { store: 'r.20261202-100000.1', seq: 7, at: '', code: 'plan', headline: 'A plan to read', lines: ['one', 'two'] };
  const taker = make();
  await taker.take([first], p);
  await taker.take([first], p);
  assert.deepEqual(shown.map((a) => [a.title, a.body]), [['A plan to read', 'one\ntwo']]);
  assert.deepEqual(clicked, ['plan']);
  await make().take([first], p);
  assert.equal(shown.length, 1, 'recorded in the app folder');
  await make().take([first, { ...first, seq: 12 }], p);
  assert.equal(shown.length, 2, 'a new alert on the same item is a new event');
});

test('one alert is one key per project and store (review round 1, I2): the same code and seq in another project, or in a store made again, shows; read again in the same store, none', async (t) => {
  const shown: string[] = [];
  const taker = new LiveAlerts({ appDir: tempDir(t, 'live-alerts-keys'), sink: { show: (a: { title: string }) => void shown.push(a.title) } as never, onClick: () => undefined });
  const a: LiveAlert = { store: 'r.20261202-100000.1', seq: 3, at: '', code: 'plan', headline: 'h', lines: ['x'] };
  await taker.take([a], { id: 'p', name: 'P' });
  await taker.take([a], { id: 'q', name: 'Q' });
  await taker.take([{ ...a, store: 'r.20261203-090000.2' }], { id: 'p', name: 'P' });
  await taker.take([a], { id: 'p', name: 'P' });
  assert.equal(shown.length, 3);
});
