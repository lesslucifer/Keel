// E-APPLIVE.W3 round 1 (alerts.ts:230): the alert keys LiveAlerts keeps follow the items cap, LIVE_CAPS.items,
// not a hand-copied number: a full store whose every alert changed once, then re-put as it was (a catch-up),
// shows nothing again, at today's cap and at a raised one.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LIVE_KEYS_KEPT, LiveAlerts, liveKeysKept } from '../../src/main/alerter/alerts.ts';
import { LIVE_CAPS } from '../../src/shared/live.ts';
import type { LiveView } from '../../src/shared/contract.ts';
import { tempDir } from '../support/fs.ts';

const view = (count: number, round: number): LiveView =>
  ({
    present: true,
    catchingUp: null,
    problems: [],
    waiting: 0,
    rows: Array.from({ length: count }, (_, i) => ({ id: `i${i}`, depth: 0, top: `i${i}`, n: i, at: '', problem: null, acts: [], waits: false, item: { id: `i${i}`, alert: { headline: `round ${round}`, lines: ['x'] } } })),
  }) as unknown as LiveView;

test('the alert keys kept are derived from LIVE_CAPS.items: every item\'s alert and the one it replaced stay known (round 1, alerts.ts:230)', async (t) => {
  assert.equal(LIVE_KEYS_KEPT, liveKeysKept(LIVE_CAPS.items));
  for (const cap of [LIVE_CAPS.items, LIVE_CAPS.items * 3]) {
    const shown: string[] = [];
    const alerts = new LiveAlerts({ appDir: tempDir(t, `live-alerts-${cap}`), sink: { show: (a: { title: string }) => void shown.push(a.title) } as never, onClick: () => undefined, kept: liveKeysKept(cap) });
    const p = { id: 'p', name: 'P' };
    await alerts.take(view(cap, 1), p);
    await alerts.take(view(cap, 2), p);
    assert.equal(shown.length, cap * 2, `cap ${cap}`);
    await alerts.take(view(cap, 1), p);
    await alerts.take(view(cap, 2), p);
    assert.equal(shown.length, cap * 2, `cap ${cap}: a re-put does not alert again`);
  }
});
