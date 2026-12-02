// E-APPWORK epic review round 1: the worker-state rule has two readers, the watchdog's facts block
// (scripts/router-worker.sh state_jq, a jq definition) and the app's Workers tab (shared/workers.ts stateOf, with
// QUIET_LIMIT_MIN). This test reads both sides as written: it takes state_jq out of the script, runs it with the real
// jq over every state, waiting text and quiet time around the limit, and checks the app's word for the same value
// (as the watchdog stores it) is the one the rule names: DONE is Idle, busy is Busy, STUCK (quiet N m) is
// "Stuck? quiet N m", and any other STUCK is "Waits on you" for a waiting state and "Stuck" for the rest. A change to
// either side alone, the 15-minute limit included, turns this red.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { QUIET_LIMIT_MIN, workerRows, type WorkerRow } from '../../src/shared/workers.ts';

const SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'scripts', 'router-worker.sh');
const NOW = new Date('2026-12-02T10:00:00Z');

function stateJq(): string {
  const m = /^state_jq='([^']*)'$/m.exec(readFileSync(SCRIPT, 'utf8'));
  assert.ok(m !== null, 'scripts/router-worker.sh defines state_jq as one single-quoted value');
  return m[1] as string;
}

interface Case { s: string; wf: string; q: string }

test('the watchdog\'s state rule and the app\'s state word agree on every state, waiting text and quiet time', () => {
  const states = ['busy', 'idle', 'waiting', 'blocked', ''];
  const waits = ['', 'permission prompt'];
  const quiets = ['', '0', '1', String(QUIET_LIMIT_MIN - 1), String(QUIET_LIMIT_MIN), String(QUIET_LIMIT_MIN + 1), '42', '600'];
  const cases: Case[] = states.flatMap((s) => waits.flatMap((wf) => quiets.map((q) => ({ s, wf, q }))));
  const out = execFileSync('jq', ['-r', `${stateJq()} .[] | state_word(.s; .wf; .q)`], { input: JSON.stringify(cases), encoding: 'utf8' });
  const words = out.trimEnd().split('\n');
  assert.equal(words.length, cases.length, 'one word per case');
  cases.forEach((c, i) => {
    const word = words[i] as string;
    // The value as the watchdog stores it: an empty state is "unknown"; waiting only when it has a text; active from the quiet minutes.
    const value: Record<string, unknown> = { state: c.s === '' ? 'unknown' : c.s };
    if (c.wf !== '') value.waiting = c.wf;
    if (c.q !== '') value.active = new Date(NOW.getTime() - Number(c.q) * 60000).toISOString().replace(/\.\d+Z$/, 'Z');
    const row = workerRows({ 'worker/w': value }, NOW)[0] as WorkerRow;
    const quiet = /^STUCK \(quiet (\d+)m\)$/.exec(word);
    const expected = word === 'DONE' ? ['idle', 'Idle']
      : word === 'busy' ? ['busy', 'Busy']
        : quiet !== null ? ['stuck', `Stuck? quiet ${quiet[1]}m`]
          : c.s === 'waiting' ? ['waits', 'Waits on you']
            : ['stuck', `Stuck: ${c.s === '' ? 'unknown' : c.s}`];
    assert.ok(word === 'DONE' || word === 'busy' || word.startsWith('STUCK ('), `a word the block uses: ${word}`);
    assert.deepEqual([row.state, row.word], expected, `${JSON.stringify(c)}: the watchdog says "${word}"`);
  });
  // The limit itself, from both sides: the minute before it is busy and the minute at it is stuck.
  assert.ok(words.includes(`STUCK (quiet ${QUIET_LIMIT_MIN}m)`) && words.includes('busy'), 'the limit cases were run');
});
