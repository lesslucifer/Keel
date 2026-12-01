// The owner's probe helper (app/probe/router-probe.ts) with the fake claude over loopback TCP
// (E-APPLIVE.W2): start, status, say, find, stop-outside and stop each record one evidence line.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pidAlive } from '../../src/main/router/run-file.ts';
import { mk, realGit, sh } from '../support/fs.ts';
import { afterStart, fakeClaude, fakeRecord, onPath, routerApp, routerProject } from '../support/router.ts';

const PROBE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'probe', 'router-probe.ts');
// Waits are on conditions; 30 s only catches a hang. A loaded keel check (the rust stage beside it) made a fake
// claude's boot take seconds, past the old 2 and 5 s loops and the probe's 10 s timeouts (E-APPLIVE close).
const HANG_MS = 30_000;
async function until(what: string, ok: () => boolean): Promise<void> {
  const deadline = Date.now() + HANG_MS;
  while (Date.now() < deadline) {
    if (ok()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  assert.fail(`timed out waiting for ${what}`);
}

test('the probe helper records each step, and its say reaches claude as one user line, the owner\'s message m0', async (t) => {
  const checkout = routerProject(t, 'probe');
  const root = path.dirname(checkout);
  const appDir = path.join(root, 'app');
  const claude = fakeClaude(mk(path.join(root, 'bin')));
  const record = path.join(root, 'record.jsonl');
  routerApp(checkout, 'start', 'probe-router');
  const env = { PATH: [path.dirname(realGit()), path.dirname(onPath('jq')), '/usr/bin', '/bin'].join(':'), HOME: root, LANG: 'C', FAKE_CLAUDE_RECORD: record, KEEL_PROBE_PS: 'refused' };
  const probe = (step: string, ...args: string[]): { code: number; out: string } => {
    try {
      return { code: 0, out: execFileSync(process.execPath, [PROBE, ...args, '--checkout', checkout, '--app-dir', appDir, '--step', step, '--tcp'], { encoding: 'utf8', env, timeout: HANG_MS + 15_000 }) };
    } catch (e) {
      const err = e as { status: number; stdout: string };
      return { code: err.status, out: err.stdout };
    }
  };
  t.after(() => probe('cleanup', 'stop'));
  assert.equal(probe('P1', 'start', '--claude', claude, '--name', 'probe-router').code, 0);
  await until('the fake\'s record', () => fakeRecord(record).length > 0);
  const argv = (fakeRecord(record)[0] as { argv: string[] }).argv;
  assert.deepEqual(argv.slice(-2), ['-n', 'probe-router']);
  assert.equal(probe('P2', 'say', 'Run the plan: PUT probe-1', '--wait-item', 'probe-1', '--timeout', '30').code, 0);
  assert.equal(probe('P3', 'say', 'nothing', '--wait-item', 'probe-9', '--timeout', '1').code, 1, 'an item that never lands fails at the timeout');
  assert.equal(probe('P6', 'say', 'DENY', '--expect-deny', '--timeout', '30').code, 0);
  const none = probe('P6', 'say', 'nothing', '--expect-deny', '--timeout', '1');
  assert.equal(none.code, 1, 'no new denial');
  assert.match(none.out, /"denied":false,"denial":null/, 'an earlier denial is not shown as this one');
  assert.equal(probe('P6', 'tools', '--none', 'telegram').code, 0);
  assert.equal(probe('P6', 'tools', '--none', 'sendmessage').code, 1);
  const said = afterStart(record);
  // E-APPTALK.W2: the probe's say is the owner's message m0, through the host's message op, the app's own path.
  assert.deepEqual(said.slice(0, 1), [JSON.stringify({ type: 'user', message: { role: 'user', content: 'Owner (app): message m0: Run the plan: PUT probe-1' } })]);
  const status = probe('P5', 'status');
  assert.equal(status.code, 0);
  assert.match(status.out, /"items":\["probe-1"\]/);
  assert.match(status.out, /"session":"[0-9a-f-]{36}"/);
  assert.equal(probe('P2', 'say', 'bad\u0007text').code, 1, 'a control character is refused');
  // An outside router: found, then stopped after y on the terminal.
  const outside = spawn(claude, [], { cwd: checkout, env: { PATH: '/usr/bin:/bin' }, stdio: ['pipe', 'ignore', 'ignore'] });
  t.after(() => outside.kill('SIGKILL'));
  await until('the outside fake', () => pidAlive(outside.pid as number));
  // Async, so this process reaps the fake it started once the probe ends it.
  const yes = await new Promise<string>((resolve) => {
    const c = spawn(process.execPath, [PROBE, 'stop-outside', String(outside.pid), '--checkout', checkout, '--app-dir', appDir, '--step', 'P8'], { env, stdio: ['pipe', 'pipe', 'inherit'] });
    let out = '';
    c.stdout.on('data', (d: Buffer) => (out += d.toString()));
    c.on('exit', () => resolve(out));
    c.stdin.end('y\n');
  });
  assert.match(yes, /\tPASS\t/);
  assert.equal(probe('P9', 'stop').code, 0);
  assert.notEqual(probe('P9', 'status').code, 0, 'stopped');
  const lines = readFileSync(path.join(appDir, 'probe-evidence.txt'), 'utf8').trim().split('\n');
  assert.deepEqual(lines.map((l) => l.split('\t').slice(1, 2).concat(l.split('\t')[3] as string).join(' ')), ['P1 PASS', 'P2 PASS', 'P3 FAIL', 'P6 PASS', 'P6 FAIL', 'P6 PASS', 'P6 FAIL', 'P5 PASS', 'P2 FAIL', 'P8 PASS', 'P9 PASS', 'P9 FAIL']);
});

test('setup clones the checkout with an origin no push can reach, and refuses an existing folder', (t) => {
  const from = routerProject(t, 'probe-from');
  sh(realGit(), from, ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'one']);
  const root = path.dirname(from);
  const clone = path.join(root, 'probe', 'clone');
  const run = (): number => {
    try {
      execFileSync(process.execPath, [PROBE, 'setup', '--from', from, '--checkout', clone, '--app-dir', path.join(root, 'probe', 'app'), '--step', 'P0'], { encoding: 'utf8', env: { PATH: [path.dirname(realGit()), '/usr/bin', '/bin'].join(':'), HOME: root }, timeout: 30_000 });
      return 0;
    } catch (e) {
      return (e as { status: number }).status;
    }
  };
  assert.equal(run(), 0);
  const remotes = execFileSync(realGit(), ['-C', clone, 'remote', '-v'], { encoding: 'utf8' });
  assert.doesNotMatch(remotes, new RegExp(from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s'));
  assert.match(remotes, /no-such-origin\.git \(push\)/);
  assert.equal(run(), 1, 'an existing checkout is refused');
});
