// A router item's open and the Opens' queue (E-APPLIVE.W3; the epic review, I1, and round 2's nit at
// index.ts:607): a doc or a diff opens inside the queue, a web link outside it, so its address dialog never holds
// the queue.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { queuedOpen } from '../../src/main/live/act.ts';
import type { LiveLinkTarget, View } from '../../src/shared/contract.ts';

test('epic review round 2 nit: a web link opens outside the Opens\' queue; a doc and a diff inside it', async () => {
  const events: string[] = [];
  const inOpens = async <T>(f: () => Promise<T>): Promise<T> => {
    events.push('queue in');
    const r = await f();
    events.push('queue out');
    return r;
  };
  const open = queuedOpen(async (target) => (events.push(`open ${target.kind}`), { done: true }), inOpens);
  const view = {} as View;
  const cases: Array<[LiveLinkTarget, string[]]> = [
    [{ kind: 'web', url: 'https://example.com/' }, ['open web']],
    [{ kind: 'doc', path: 'docs/a.html', tip: 'a'.repeat(40) }, ['queue in', 'open doc', 'queue out']],
    [{ kind: 'diff', branch: 'wu/E-X/one' }, ['queue in', 'open diff', 'queue out']],
  ];
  for (const [target, expected] of cases) {
    events.length = 0;
    assert.deepEqual(await open(target, view), { done: true });
    assert.deepEqual(events, expected, target.kind);
  }
});
