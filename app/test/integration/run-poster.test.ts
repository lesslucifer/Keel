// E-APPRUN.W3's poster (run/poster.ts) at its boundary: the app folder's queue file, a fake router that is down
// then up. A line posted after a queued one drains the queue first, so the router sees the start before the end
// (review round 1, finding 7); the queue survives a new poster.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OUTBOX, OUTBOX_KEEP, RunPoster } from '../../src/main/run/poster.ts';
import { tempDir } from '../support/fs.ts';

const START = 'App: run item act started: output /co/.router/out/item-act-20261204T090000Z.log';
const END = 'App: run item act ended: done exit 0 after 7s; output /co/.router/out/item-act-20261204T090000Z.log\n| green';

test('a new line never overtakes a queued one: post drains the queue first, in order', async (t) => {
  const appDir = tempDir(t, 'poster');
  const sent: string[] = [];
  let up = false;
  const poster = new RunPoster({
    appDir,
    send: async (_checkout, text) => {
      if (!up) return false;
      sent.push(text);
      return true;
    },
    armed: async () => false,
    writeInbox: () => {
      throw new Error('no inbox here');
    },
  });
  // No router: the start line is kept.
  assert.equal(await poster.post('/co', START), false);
  assert.equal(poster.pending().length, 1);
  // A router appears; the end line's post drains the start line first, then sends itself.
  up = true;
  assert.equal(await poster.post('/co', END), true);
  assert.deepEqual(sent, [START, END]);
  assert.equal(poster.pending().length, 0);
});

test('a queued line lives in the app folder: a new poster reads it and keeps the newest kept', async (t) => {
  const appDir = tempDir(t, 'poster');
  const down = new RunPoster({ appDir, send: async () => false, armed: async () => false, writeInbox: () => undefined });
  for (let i = 0; i < OUTBOX_KEEP + 3; i++) await down.post('/co', `line ${String(i)}`);
  assert.equal(down.pending().length, OUTBOX_KEEP);
  const again = new RunPoster({ appDir, send: async () => false, armed: async () => false, writeInbox: () => undefined });
  assert.equal(again.pending().length, OUTBOX_KEEP);
  assert.equal(again.pending().at(-1)?.text, `line ${String(OUTBOX_KEEP + 2)}`);
  assert.ok(OUTBOX.endsWith('.json'));
});
