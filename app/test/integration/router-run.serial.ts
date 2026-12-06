// The router's host at its real boundary (E-APPLIVE.W2): the real host module run as a detached child
// process with the fake claude (test/support/fake-claude.ts) in a temp main checkout holding the real
// scripts/router-app.sh. The host listens on loopback TCP here: a worker's sandbox refuses binding a
// unix socket, so the listener is the host's one injected part (the unix socket is the owner's probe's).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { routerArgs, routerFiles, routerFolder, APP_PROMPT } from '../../src/main/router/args.ts';
import { answerRouter, messageRouter, request, routerStatus, runRouter, startRouter, stopRouter, readExit, type StartOptions } from '../../src/main/router/client.ts';
import { findOutside, stopOutside } from '../../src/main/router/outside.ts';
import { RouterApp } from '../../src/main/router/app.ts';
import { pidAlive, psStart, psStartWith, readRunFile, writeRunFile, type StartOf } from '../../src/main/router/run-file.ts';
import { tempDir, mk, realGit } from '../support/fs.ts';
import { afterStart, fakeClaude, fakeRecord, onPath, routerApp, routerProject, storeItem, START_LINE } from '../support/router.ts';
import { handRecord } from '../support/record.ts';
import { closeRecords } from '../../src/main/history/record.ts';

const HOST = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'main', 'router', 'host-main.ts');

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
// Every wait here is on a condition; the bound only catches a hang. 30 s, not 8: the rust stage and other
// serial files load the machine in keel check, and a fake claude's node boot alone took seconds then (E-APPLIVE close).
const HANG_MS = 30_000;
async function until(what: string, ok: () => boolean | Promise<boolean>, ms = HANG_MS): Promise<void> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (await ok()) return;
    await wait(25);
  }
  assert.fail(`timed out waiting for ${what}`);
}
// A worker's sandbox refuses /bin/ps (operation not permitted), so these tests read a start time as
// the host wrote it (ps's, or '' where ps is refused) for a live pid; the real ps is the owner's probe's.
const startOf: StartOf = (pid) => (pidAlive(pid) ? (psStart(pid) ?? '') : null);
const gone = (pid: number, started: string): boolean => startOf(pid) !== started;

interface World {
  checkout: string;
  appDir: string;
  folder: string;
  record: string;
  claude: string;
  opts: (more?: Partial<StartOptions>) => StartOptions;
}

function world(t: { after: (fn: () => void) => void }, mode?: string, more: Record<string, string> = {}): World {
  t.after(closeRecords);
  const checkout = routerProject(t, 'router-run');
  const root = path.dirname(checkout);
  const appDir = mk(path.join(root, 'app'));
  const bin = mk(path.join(root, 'bin'));
  const claude = fakeClaude(bin);
  const record = path.join(root, 'record.jsonl');
  const folder = routerFolder(appDir, checkout);
  routerApp(checkout, 'start', 'router-test');
  const env: Record<string, string> = {
    PATH: [path.dirname(realGit()), path.dirname(onPath('jq')), '/usr/bin', '/bin'].join(':'),
    HOME: root, LANG: 'C', FAKE_CLAUDE_RECORD: record, ...(mode !== undefined ? { FAKE_CLAUDE_MODE: mode } : {}), ...more,
  };
  t.after(() => {
    // Never leave a host or a fake behind.
    const run = readRunFile(routerFiles(folder).run);
    for (const pid of [run?.claudePid, run?.pid]) if (pid !== undefined) try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ }
  });
  return {
    checkout, appDir, folder, record, claude,
    opts: (more = {}) => ({ folder, checkout, claudePath: claude, env, hostCommand: [process.execPath, HOST], listen: 'tcp', startOf, stopWaitMs: 400, killWaitMs: 300, ...more }),
  };
}

/** Start the host from a separate node process that exits at once; its printed result. */
function startFromChild(o: StartOptions): Promise<{ ok: boolean; run?: { pid: number; claudePid: number }; why?: string; parent: number }> {
  const code = `import { startRouter } from ${JSON.stringify(path.join(path.dirname(HOST), 'client.ts'))};
const r = await startRouter(JSON.parse(process.argv[1]));
console.log(JSON.stringify({ ...r, parent: process.pid }));`;
  return new Promise((resolve, reject) => {
    const c = spawn(process.execPath, ['--input-type=module', '-e', code, JSON.stringify(o)], { stdio: ['ignore', 'pipe', 'inherit'] });
    let out = '';
    c.stdout.on('data', (d: Buffer) => (out += d.toString()));
    c.on('exit', () => {
      try {
        resolve(JSON.parse(out));
      } catch (e) {
        reject(new Error(`the starter printed ${out}: ${(e as Error).message}`));
      }
    });
  });
}

test('E-APPBUNDLE.W5: start with the Keel folder passes its plugin, settings and persona to claude, and the folder of its keel leads claude\'s PATH', async (t) => {
  const w = world(t);
  const keelDir = mk(path.join(path.dirname(w.checkout), 'keel-folder', 'bin'));
  const folder = path.dirname(keelDir);
  const agents = '{"router":{"description":"The router","prompt":"You route."}}';
  const keel = { folder, bin: path.join(keelDir, 'keel'), agents, home: folder };
  const started = await startRouter(w.opts({ keel }));
  assert.equal(started.ok, true, started.ok ? '' : started.why);
  await until('the fake\'s record', () => fakeRecord(w.record).length > 0);
  const first = fakeRecord(w.record)[0] as { argv: string[]; path: string; keelHome: string | null };
  assert.deepEqual(first.argv, routerArgs(undefined, keel));
  assert.equal(first.argv[first.argv.indexOf('--plugin-dir') + 1], path.join(folder, 'plugin'));
  assert.equal(first.argv[first.argv.indexOf('--settings') + 1], path.join(folder, 'settings', 'router.json'));
  assert.equal(first.argv[first.argv.indexOf('--agents') + 1], agents);
  assert.deepEqual(first.argv.slice(first.argv.indexOf('--agent'), first.argv.indexOf('--agent') + 2), ['--agent', 'router']);
  assert.equal(first.path.split(':')[0], keelDir, 'claude\'s PATH starts with the folder of the app\'s keel');
  assert.equal(first.keelHome, folder);
  assert.equal((await stopRouter(w.folder, HANG_MS, startOf)).ok, true);
});

test('start: the fixed args, the main checkout and the marker; the run file; host and claude outlive the starter (1), and a second process reconnects (2)', async (t) => {
  const w = world(t);
  // The app gives the host ELECTRON_RUN_AS_NODE=1 (index.ts); the host must not pass it on to claude.
  const started = await startFromChild(w.opts({ hostEnv: { ELECTRON_RUN_AS_NODE: '1' } }));
  assert.equal(started.ok, true, started.why);
  const run = readRunFile(routerFiles(w.folder).run);
  assert.ok(run);
  assert.equal(startOf(started.parent), null, 'the starting process has exited');
  assert.notEqual(startOf(run.pid), null, 'the host lives on');
  await until('the fake\'s record', () => fakeRecord(w.record).length > 0);
  const first = fakeRecord(w.record)[0] as { argv: string[]; cwd: string; mode: string; electron: string | null };
  assert.deepEqual(first.argv, routerArgs());
  assert.equal(first.electron, null, 'ELECTRON_RUN_AS_NODE reached claude');
  assert.ok(first.argv.includes(APP_PROMPT));
  assert.equal(first.cwd, w.checkout);
  assert.equal(first.mode, 'app');
  assert.notEqual(startOf(run.claudePid), null, 'claude lives on');
  // The app's start signal is claude's first input, written by the host at once (W4 review I1).
  await until('the start signal', () => fakeRecord(w.record).some((r) => typeof r.line === 'string'));
  assert.equal(fakeRecord(w.record).find((r) => typeof r.line === 'string')?.line, START_LINE);
  // The folder is the owner's only.
  assert.equal(statSync(w.folder).mode & 0o777, 0o700);
  assert.equal(statSync(routerFiles(w.folder).run).mode & 0o777, 0o600);
  await until('the session id', () => readRunFile(routerFiles(w.folder).run)?.session !== null);
  const s1 = await routerStatus(w.folder, startOf);
  assert.equal(s1.state, 'running');
  // A second process (here, this one) finds the same host and session.
  const again = await routerStatus(w.folder, startOf);
  assert.ok(s1.state === 'running' && again.state === 'running');
  assert.equal(again.reply.pid, run.pid);
  assert.equal(again.reply.session, s1.reply.session);
  assert.equal((await stopRouter(w.folder, HANG_MS, startOf)).ok, true);
});

test('a second start is refused while one lives (3), and taken when the run file is stale', async (t) => {
  const w = world(t);
  const a = await startRouter(w.opts());
  assert.equal(a.ok, true);
  const b = await startRouter(w.opts());
  assert.deepEqual(b, { ok: false, why: 'a router is already running for this project' });
  assert.equal((await stopRouter(w.folder, HANG_MS, startOf)).ok, true);
  // A stale run file: a dead pid, then a live pid of another start time (this test's own pid).
  const files = routerFiles(w.folder);
  const stale = { pid: 999_999, started: 'Mon Jan  1 00:00:00 2024', claudePid: 1, claudeStarted: '', session: null, checkout: w.checkout, claudePath: w.claude, endpoint: { port: 1 }, at: '' };
  writeRunFile(files.run, stale);
  assert.equal((await routerStatus(w.folder, startOf)).state, 'stopped');
  writeRunFile(files.run, { ...stale, pid: process.pid });
  assert.notEqual((await routerStatus(w.folder, startOf)).state, 'running');
  const c = await startRouter(w.opts());
  assert.equal(c.ok, true, c.ok ? '' : c.why);
  assert.equal((await stopRouter(w.folder, HANG_MS, startOf)).ok, true);
});

test('an answer reaches claude as exactly one stream-json user line, and the fake\'s item put lands (4)', async (t) => {
  const w = world(t);
  assert.equal((await startRouter(w.opts())).ok, true);
  const run = readRunFile(routerFiles(w.folder).run);
  assert.ok(run);
  // E-APPTALK.W2: there is no say op; the probe's say is a message (router-probe.serial.ts).
  assert.deepEqual(await request(run.endpoint, { op: 'say', text: 'PUT probe-1' }), { op: 'refused', why: 'unknown op' });
  // The fake puts an item when told so; an item needs an answer action for an answer to reach claude.
  routerAppPut(w.checkout, 'probe-1');
  const lines = (): string[] => afterStart(w.record);
  const r = await answerRouter(w.folder, { item: 'probe-1', action: 'answer', text: 'go on: PUT probe-2' }, startOf);
  assert.deepEqual(r, { ok: true });
  await until('the item put by the fake', () => storeItem(w.checkout, 'probe-2') !== undefined);
  assert.deepEqual(lines(), [JSON.stringify({ type: 'user', message: { role: 'user', content: 'Owner (app): probe-1 answer: go on: PUT probe-2' } })]);
  assert.equal((await stopRouter(w.folder, HANG_MS, startOf)).ok, true);
});

// The epic review, B2: the app polls status every 10 s beside its answers, each its own connection; a status
// that landed while an answer awaited the store cut the answer's connection off, so the app reported "the router
// closed the connection" for an answer claude got, and a retry sent it twice. Each answer beside a status call is
// reported delivered, and reaches claude exactly once.
test('answers beside status polls: every answer is reported delivered and reaches claude once (B2)', async (t) => {
  const w = world(t);
  assert.equal((await startRouter(w.opts())).ok, true);
  routerAppPut(w.checkout, 'probe-1');
  const run = readRunFile(routerFiles(w.folder).run);
  assert.ok(run);
  await until('the fake\'s start signal', () => fakeRecord(w.record).some((r) => r.line === START_LINE));
  const N = 20;
  for (let i = 0; i < N; i++) {
    const answering = answerRouter(w.folder, { item: 'probe-1', action: 'answer', text: `answer ${i}` }, startOf);
    const polling = request(run.endpoint, { op: 'status' });
    const answered = await answering;
    const polled = await polling;
    assert.deepEqual(answered, { ok: true }, `answer ${i}`);
    assert.equal(polled.op, 'status', `status ${i}`);
  }
  await until('every answer', () => afterStart(w.record).length >= N);
  const got = afterStart(w.record).map((l) => (JSON.parse(l) as { message: { content: string } }).message.content);
  assert.deepEqual(got, Array.from({ length: N }, (_, i) => `Owner (app): probe-1 answer: answer ${i}`));
  assert.equal((await stopRouter(w.folder, HANG_MS, startOf)).ok, true);
});

/** Put item `id` (an answer action) as the router would. */
function routerAppPut(checkout: string, id: string): void {
  const items = mk(path.join(checkout, '.router', 'app', 'items'));
  const draft = { schema: 'item/v2', code: id, type: 'notice', name: id, description: [], status: 'waiting', badges: [], links: [], actions: [{ id: 'answer', label: 'Answer', level: 'predefined', kind: 'answer', prompt: 'Go on?', choices: ['yes', 'no'], typed: true }], 'needs-user': true };
  writeFileSync(path.join(items, `${id}.json`), JSON.stringify(draft));
  routerApp(checkout, 'item', 'put', id);
}

test('a malformed answer, a line over the cap are refused, a second client replaces the first, nothing written (5)', async (t) => {
  const w = world(t);
  assert.equal((await startRouter(w.opts())).ok, true);
  routerAppPut(w.checkout, 'probe-1');
  const run = readRunFile(routerFiles(w.folder).run);
  assert.ok(run);
  // The host writes its run file before claude has started: the fake's own start line (its argv) may land
  // later, so wait for it, and count only input lines - what reached claude (W4: the owner's run, 2026-12-01).
  await until('the fake\'s start signal', () => fakeRecord(w.record).some((r) => r.line === START_LINE));
  const inputs = (): number => fakeRecord(w.record).filter((r) => 'line' in r).length;
  const before = inputs();
  for (const bad of [
    { item: 'probe-1', action: 'answer', choice: 'maybe' },
    { item: 'probe-1', action: 'answer', text: 'a‮b' },
    { item: 'probe-1', action: 'answer', text: 'x'.repeat(1001) },
    { item: 'probe-1', action: 'answer', choice: 'yes', text: 'both' },
    { item: 'Probe-1', action: 'answer', choice: 'yes' },
    { item: 'probe-9', action: 'answer', choice: 'yes' },
  ]) {
    const r = await answerRouter(w.folder, bad, startOf);
    assert.equal(r.ok, false, JSON.stringify(bad));
  }
  const extra = await request(run.endpoint, { op: 'answer', item: 'probe-1', action: 'answer', choice: 'yes', line: 'x' });
  assert.equal(extra.op, 'refused');
  // A second client replaces the first, which is closed: one client at a time.
  const net = await import('node:net');
  const port = (run.endpoint as { port: number }).port;
  const first = net.connect(port, '127.0.0.1');
  const firstClosed = new Promise((r) => first.on('close', r));
  first.on('error', () => {});
  const firstAnswered = new Promise<string>((r) => first.once('data', (d: Buffer) => r(d.toString())));
  await new Promise((r) => first.on('connect', r));
  // The host holds the first client once it has answered it; then the second comes.
  first.write(`${JSON.stringify({ op: 'status' })}\n`);
  assert.match(await firstAnswered, /"op":"status"/);
  const second = await request(run.endpoint, { op: 'status' });
  assert.equal(second.op, 'status');
  await firstClosed;
  // A line over the cap.
  const big = await request(run.endpoint, { op: 'status', pad: 'x'.repeat(9000) });
  assert.equal(big.op, 'refused');
  // A good answer last, as a marker: once it reaches claude, every refused one before it would have too.
  assert.deepEqual(await answerRouter(w.folder, { item: 'probe-1', action: 'answer', choice: 'yes' }, startOf), { ok: true });
  await until('the marker answer', () => inputs() > before);
  const reached = fakeRecord(w.record).filter((r) => 'line' in r).slice(before).map((r) => r.line);
  assert.deepEqual(reached, [JSON.stringify({ type: 'user', message: { role: 'user', content: 'Owner (app): probe-1 answer: yes' } })], 'nothing but the marker reached claude');
  assert.equal((await stopRouter(w.folder, HANG_MS, startOf)).ok, true);
});

test('claude exits 3: stopped with exit 3, run file cleared, the listener closed (6)', async (t) => {
  const w = world(t);
  assert.equal((await startRouter(w.opts())).ok, true);
  const run = readRunFile(routerFiles(w.folder).run);
  assert.ok(run);
  const said = await request(run.endpoint, { op: 'message', id: 'm1', text: 'EXIT 3' });
  assert.equal(said.op, 'status', `the message was refused: ${JSON.stringify(said)}`);
  await until('the exit file', () => readExit(w.folder) !== null);
  await until('the host gone', () => gone(run.pid, run.started));
  assert.equal(readExit(w.folder)?.code, 3);
  assert.equal(existsSync(routerFiles(w.folder).run), false);
  const s = await routerStatus(w.folder, startOf);
  assert.equal(s.state, 'stopped');
  await assert.rejects(request(run.endpoint, { op: 'status' }, 1000));
  const r = await answerRouter(w.folder, { item: 'probe-1', action: 'answer', choice: 'yes' }, startOf);
  assert.deepEqual(r, { ok: false, why: 'The router is not running: start it to answer.' });
});

test('stop: input closed and claude gone within the wait (7)', async (t) => {
  const w = world(t);
  assert.equal((await startRouter(w.opts({ stopWaitMs: 10_000 }))).ok, true);
  const run = readRunFile(routerFiles(w.folder).run);
  assert.ok(run);
  await until('the fake\'s record', () => fakeRecord(w.record).length > 0);
  assert.deepEqual(await stopRouter(w.folder, HANG_MS, startOf), { ok: true });
  assert.ok(gone(run.claudePid, run.claudeStarted));
  assert.ok(fakeRecord(w.record).some((r) => r.closed === true));
  // Ended by its input closing, before TERM: exit 0 and no signal (a TERM would show as the signal).
  assert.deepEqual([readExit(w.folder)?.code, readExit(w.folder)?.signal], [0, null]);
});

test('stop: a stubborn claude ends by TERM, then KILL (7)', async (t) => {
  const w = world(t, 'stubborn');
  assert.equal((await startRouter(w.opts())).ok, true);
  const run = readRunFile(routerFiles(w.folder).run);
  assert.ok(run);
  await until('the fake\'s record', () => fakeRecord(w.record).length > 0);
  assert.deepEqual(await stopRouter(w.folder, HANG_MS, startOf), { ok: true });
  assert.ok(fakeRecord(w.record).some((r) => r.term === true), 'TERM came first');
  assert.equal(readExit(w.folder)?.signal, 'SIGKILL');
});

test('out.jsonl is kept under its cap by one rotation (8)', async (t) => {
  const w = world(t);
  assert.equal((await startRouter(w.opts({ outCap: 20_000 }))).ok, true);
  const run = readRunFile(routerFiles(w.folder).run);
  assert.ok(run);
  const files = routerFiles(w.folder);
  const say = async (i: number): Promise<void> => {
    const said = await request(run.endpoint, { op: 'message', id: `m${i}`, text: 'SPAM 15000' });
    assert.equal(said.op, 'status', `message ${i} of 3 was refused: ${JSON.stringify(said)}`);
  };
  const landed = (): number => [files.out, files.outOld].reduce((n, f) => n + (existsSync(f) ? statSync(f).size : 0), 0);
  // One spam at a time until the rotation: under load the three could reach the host as one read, and a chunk at
  // or over the cap is kept by its end with no rotation (cappedLog, by design); the second on a written first rotates.
  await say(1);
  await until('the first spam written', () => landed() >= 15_000);
  await say(2);
  await until('a rotation', () => existsSync(files.outOld));
  await say(3);
  await until('the fake took all three', () => fakeRecord(w.record).filter((r) => typeof r.line === 'string' && r.line.includes('SPAM 15000')).length === 3);
  // Stopped, the host has written all of claude's output: each file is under its cap, after one rotation.
  assert.equal((await stopRouter(w.folder, HANG_MS, startOf)).ok, true);
  assert.ok(statSync(files.out).size <= 20_000);
  assert.ok(statSync(files.outOld).size <= 20_000);
  assert.deepEqual(readdirSync(w.folder).filter((f) => f.startsWith('out')).sort(), ['out.1.jsonl', 'out.jsonl']);
  assert.ok(readFileSync(files.out, 'utf8').length > 0);
});

test('an outside router is found by ps and lsof and stopped only through the confirm (9)', async (t) => {
  const w = world(t);
  assert.equal((await startRouter(w.opts())).ok, true);
  const run = readRunFile(routerFiles(w.folder).run);
  assert.ok(run);
  const outside = spawn(w.claude, [], { cwd: path.join(w.checkout, 'scripts'), env: { PATH: '/usr/bin:/bin', FAKE_CLAUDE_MODE: 'stubborn' }, stdio: ['pipe', 'ignore', 'ignore'] });
  t.after(() => outside.kill('SIGKILL'));
  // The epic review, B3: the owner's `claude attach <session>`, typed by the app's attach action in the main
  // checkout, is no router: it is never found, never blocks Start, never offered to Stop.
  const attach = spawn(w.claude, ['attach', '0f3c2a1e-1111-2222-3333-444455556666'], { cwd: w.checkout, env: { PATH: '/usr/bin:/bin' }, stdio: ['pipe', 'ignore', 'ignore'] });
  t.after(() => attach.kill('SIGKILL'));
  await until('the outside fake', () => startOf(outside.pid as number) !== null);
  await until('the attach fake', () => pidAlive(attach.pid as number));
  // ps's own text, day-padded as it prints days 1-9, through the production parsers (review round 1).
  const STARTED = 'Tue Nov  3 12:00:00 2026';
  const outsideStart: StartOf = psStartWith((pid) => (pidAlive(pid) ? `${STARTED}\n` : ''));
  // The ps listing as ps would print it for the processes this test knows (ps is refused here); lsof is real.
  const ps = (): string => [run.claudePid, outside.pid as number, process.pid]
    .filter((p) => pidAlive(p)).map((p) => `${p} ${STARTED} claude --no-warnings /x/fake-claude.ts`)
    .concat(pidAlive(attach.pid as number) ? [`${attach.pid as number} ${STARTED} claude attach 0f3c2a1e-1111-2222-3333-444455556666`] : []).join('\n');
  let found: Awaited<ReturnType<typeof findOutside>> = [];
  await until('the outside router found', async () => (found = await findOutside(w.checkout, [run.claudePid], ps)).length > 0);
  assert.deepEqual(found.map((f) => f.pid), [outside.pid]);
  const f = found[0];
  assert.ok(f);
  assert.deepEqual(await stopOutside(f.pid, f.started, async () => false, 300, outsideStart), { ok: false, why: 'not confirmed' });
  assert.notEqual(startOf(f.pid), null, 'still running without the confirm');
  assert.deepEqual(await stopOutside(f.pid, f.started, async () => true, 300, outsideStart), { ok: true });
  assert.deepEqual(await findOutside(w.checkout, [run.claudePid], ps), []);
  assert.equal((await stopRouter(w.folder, HANG_MS, startOf)).ok, true);
});

// E-APPTALK.W1 (A24): what claude writes to its error output as it starts reaches the Router card's state.
const UNTRUSTED = 'Error: this folder is not trusted. Run claude here once and accept.';

test('A24: a claude that writes to its error output and exits at once reads as stopped with that line as its problem', async (t) => {
  const w = world(t, 'die', { FAKE_CLAUDE_STDERR: `\u001b[31m${UNTRUSTED}\u001b[0m` });
  const r = await startRouter(w.opts());
  // The host is ready before or after claude ends (a race of the two processes): Start's refusal names the
  // line when claude ended first; either way the exit file and the status say it.
  if (!r.ok) assert.equal(r.why, `the router exited at once (exit 1): claude said: ${UNTRUSTED}`);
  await until('the exit file', () => readExit(w.folder) !== null);
  const exit = readExit(w.folder);
  assert.deepEqual([exit?.code, exit?.early, exit?.said], [1, true, [UNTRUSTED]]);
  const app = new RouterApp({ appDir: w.appDir, claude: async () => w.claude, env: () => ({}), hostCommand: [process.execPath, HOST], confirm: async () => true, listen: 'tcp', startOf, ps: () => '' });
  const info = await app.status(w.checkout);
  assert.equal(info.state, 'stopped');
  assert.equal(info.state === 'stopped' ? info.problem : null, UNTRUSTED);
});

test('A24: a claude that writes to its error output and runs on silent reads as running with that problem, cleared by its first output line', async (t) => {
  const w = world(t, 'mute', { FAKE_CLAUDE_STDERR: UNTRUSTED });
  assert.equal((await startRouter(w.opts())).ok, true);
  const app = new RouterApp({ appDir: w.appDir, claude: async () => w.claude, env: () => ({}), hostCommand: [process.execPath, HOST], confirm: async () => true, listen: 'tcp', startOf, ps: () => '' });
  let info = await app.status(w.checkout);
  await until('the problem in the status', async () => (info = await app.status(w.checkout)).state === 'running' && info.problem === UNTRUSTED);
  const run = readRunFile(routerFiles(w.folder).run);
  assert.ok(run);
  assert.equal((await request(run.endpoint, { op: 'message', id: 'm1', text: 'SPEAK' })).op, 'status');
  await until('the problem cleared', async () => (info = await app.status(w.checkout)).state === 'running' && info.problem === null);
  // A Stop is no early end: the exit file says not early, so the card never shows "Could not start" for it.
  assert.equal((await stopRouter(w.folder, HANG_MS, startOf)).ok, true);
  await until('the exit file', () => readExit(w.folder) !== null);
  assert.equal(readExit(w.folder)?.early, undefined);
  info = await app.status(w.checkout);
  assert.deepEqual([info.state, info.state === 'stopped' ? info.problem : 'x'], ['stopped', null]);
});

test('A23: with no app router and a router started outside the app, an answer is refused naming its pid with the exact line the host would write; a bad answer has no line', async (t) => {
  const w = world(t);
  routerAppPut(w.checkout, 'probe-1');
  const outside = spawn(w.claude, [], { cwd: w.checkout, env: { PATH: '/usr/bin:/bin', FAKE_CLAUDE_MODE: 'stubborn' }, stdio: ['pipe', 'ignore', 'ignore'] });
  t.after(() => outside.kill('SIGKILL'));
  await until('the outside fake', () => startOf(outside.pid as number) !== null);
  // ps as it would list the fake (ps is refused here); its folder is read by the real lsof.
  const ps = (): string => (pidAlive(outside.pid as number) ? `${outside.pid as number} Tue Dec  1 09:15:00 2026 claude --no-warnings /x/fake-claude.ts` : '');
  const app = new RouterApp({ appDir: w.appDir, claude: async () => w.claude, env: () => ({}), hostCommand: [process.execPath, HOST], confirm: async () => true, listen: 'tcp', startOf, ps });
  await until('the outside router listed', async () => (await app.status(w.checkout)).outside.length === 1);
  // No inbox watch listens (E-APPTALK.W3): W1's path, the line to type, with why.
  const why = `your router runs outside the app (pid ${outside.pid as number}) and its inbox watch is not armed`;
  assert.deepEqual(await app.answer(w.checkout, { item: 'probe-1', action: 'answer', kind: 'choice', value: 'yes' }), { done: false, why, line: 'Owner (app): probe-1 answer: yes' });
  assert.deepEqual(await app.answer(w.checkout, { item: 'probe-1', action: 'answer', kind: 'text', value: 'go on with W2' }), { done: false, why, line: 'Owner (app): probe-1 answer: go on with W2' });
  assert.deepEqual(await app.answer(w.checkout, { item: 'probe-1', action: 'answer', kind: 'choice', value: 'maybe' }), { done: false, why: 'the choice is not one of the item\'s choices' });
  assert.deepEqual(await app.answer(w.checkout, { item: 'gone', action: 'answer', kind: 'choice', value: 'yes' }), { done: false, why: 'no answer action answer on item gone' });
  outside.kill('SIGKILL');
  await until('the outside fake gone', () => !pidAlive(outside.pid as number));
  assert.deepEqual(await app.answer(w.checkout, { item: 'probe-1', action: 'answer', kind: 'choice', value: 'yes' }), { done: false, why: 'The router is not running: start it to answer.' }, 'with none outside: W2\'s words, no line');
});

// ---- E-APPTALK.W2 (A28): the owner's message ----

const userContent = (l: string): string => (JSON.parse(l) as { message: { content: string } }).message.content;

test('W2: a message reaches claude as exactly one line "Owner (app): message <id>: <text>"; beside status polls each is delivered once', async (t) => {
  const w = world(t);
  assert.equal((await startRouter(w.opts())).ok, true);
  const run = readRunFile(routerFiles(w.folder).run);
  assert.ok(run);
  await until('the fake\'s start signal', () => fakeRecord(w.record).some((r) => r.line === START_LINE));
  assert.deepEqual(await messageRouter(w.folder, { id: 'm1', text: 'Also look at the slow test run' }, startOf), { ok: true });
  await until('the message', () => afterStart(w.record).length >= 1);
  assert.deepEqual(afterStart(w.record), [JSON.stringify({ type: 'user', message: { role: 'user', content: 'Owner (app): message m1: Also look at the slow test run' } })]);
  // A text that starts with - or names the prefix is the owner's own words: one line, never an argument.
  const N = 10;
  for (let i = 0; i < N; i++) {
    const sending = messageRouter(w.folder, { id: `m${i + 2}`, text: `-n note ${i}` }, startOf);
    const polling = request(run.endpoint, { op: 'status' });
    assert.deepEqual(await sending, { ok: true }, `message ${i}`);
    assert.equal((await polling).op, 'status', `status ${i}`);
  }
  await until('every message', () => afterStart(w.record).length >= N + 1);
  assert.deepEqual(afterStart(w.record).slice(1).map(userContent), Array.from({ length: N }, (_, i) => `Owner (app): message m${i + 2}: -n note ${i}`));
  assert.equal((await stopRouter(w.folder, HANG_MS, startOf)).ok, true);
});

test('W2: a message over the cap, empty, with a control, newline or format character, a bad id or an extra field is refused, and nothing reaches claude', async (t) => {
  const w = world(t);
  assert.equal((await startRouter(w.opts())).ok, true);
  const run = readRunFile(routerFiles(w.folder).run);
  assert.ok(run);
  await until('the fake\'s start signal', () => fakeRecord(w.record).some((r) => r.line === START_LINE));
  const inputs = (): number => fakeRecord(w.record).filter((r) => 'line' in r).length;
  const before = inputs();
  for (const bad of [
    { op: 'message', id: 'm1', text: 'x'.repeat(1001) },
    { op: 'message', id: 'm1', text: '' },
    { op: 'message', id: 'm1', text: '   ' },
    { op: 'message', id: 'm1', text: 'two\nlines' },
    { op: 'message', id: 'm1', text: 'bell\u0007' },
    { op: 'message', id: 'm1', text: 'a‮b' },
    { op: 'message', id: 'M1', text: 'hi' },
    { op: 'message', id: 'm', text: 'hi' },
    { op: 'message', id: 'm1234567890', text: 'hi' },
    { op: 'message', id: 'm1', text: 'hi', item: 'ready' },
    { op: 'message', text: 'hi' },
  ]) {
    const r = await request(run.endpoint, bad);
    assert.equal(r.op, 'refused', JSON.stringify(bad));
  }
  assert.deepEqual(await messageRouter(w.folder, { id: 'm7', text: 'marker' }, startOf), { ok: true });
  await until('the marker', () => inputs() > before);
  const reached = fakeRecord(w.record).filter((r) => 'line' in r).slice(before).map((r) => userContent(r.line as string));
  assert.deepEqual(reached, ['Owner (app): message m7: marker'], 'nothing but the marker reached claude');
  assert.equal((await stopRouter(w.folder, HANG_MS, startOf)).ok, true);
});

test('W2: RouterApp.message keeps each message with the next id, sends it, and a new app over the folder reads it back; the reply item marks it answered', async (t) => {
  const w = world(t);
  assert.equal((await startRouter(w.opts())).ok, true);
  await until('the fake\'s start signal', () => fakeRecord(w.record).some((r) => r.line === START_LINE));
  // A clock an hour back, a minute a tick: the router's reply is stamped by the real clock, after every message.
  let clock = 0;
  const base = Math.floor(Date.now() / 60_000) * 60_000 - 3_600_000;
  const tick = (n: number): string => new Date(base + n * 60_000).toISOString();
  const parts = { appDir: w.appDir, claude: async () => w.claude, env: () => ({}), hostCommand: [process.execPath, HOST], confirm: async () => true, listen: 'tcp' as const, startOf, ps: () => '', now: () => tick(clock++) };
  const app = new RouterApp(parts);
  const first = await app.message(w.checkout, 'Also look at the slow test run');
  assert.ok(first.ok);
  assert.deepEqual(first.message, { id: 'm1', at: tick(0), text: 'Also look at the slow test run', sent: tick(1), why: null, line: null, answered: null, inbox: null, read: null, refused: null });
  const second = await app.message(w.checkout, 'and REPLY please');
  assert.ok(second.ok && second.message.id === 'm2' && second.message.sent !== null);
  // E-APPHIST.W2: kept in the record, app.db, 0600; no messages.jsonl.
  assert.equal(statSync(path.join(w.folder, 'app.db')).mode & 0o777, 0o600);
  assert.equal(existsSync(path.join(w.folder, 'messages.jsonl')), false);
  // A text the answer rule refuses is not kept and not sent.
  assert.deepEqual(await app.message(w.checkout, 'bad\u0007'), { ok: false, why: 'the message must be 1-1000 visible characters, no control or format character' });
  await until('the fake\'s reply item', () => storeItem(w.checkout, 'reply-m2') !== undefined);
  const again = new RouterApp(parts);
  const list = await again.messages(w.checkout);
  assert.deepEqual(list.map((m) => [m.id, m.sent !== null, m.answered !== null]), [['m1', true, false], ['m2', true, true]]);
  const replyAt = (storeItem(w.checkout, 'reply-m2') as { updated_at: string }).updated_at;
  assert.equal(list[1]?.answered, replyAt, 'answered at the reply entry\'s time');
  // Answered stays once the reply comes down (the router keeps its last ten).
  routerApp(w.checkout, 'item', 'del', 'reply-m2');
  assert.equal((await again.messages(w.checkout))[1]?.answered, replyAt);
  assert.deepEqual(afterStart(w.record).map(userContent), ['Owner (app): message m1: Also look at the slow test run', 'Owner (app): message m2: and REPLY please']);
  assert.equal((await stopRouter(w.folder, HANG_MS, startOf)).ok, true);
  // No router now: kept as not sent, with what to do; nothing queued.
  const none = await again.message(w.checkout, 'are you there?');
  assert.ok(none.ok);
  assert.deepEqual([none.message.id, none.message.sent, none.message.why, none.message.line], ['m3', null, 'the router is not running: start it on Projects, then send again', null]);
  assert.equal(afterStart(w.record).length, 2, 'nothing reached claude');
});

test('W2: with no app router and a router started outside the app, a message is kept as not sent naming its pid with the exact line, and Copy puts that line on the clipboard', async (t) => {
  const w = world(t);
  const outside = spawn(w.claude, [], { cwd: w.checkout, env: { PATH: '/usr/bin:/bin', FAKE_CLAUDE_MODE: 'stubborn' }, stdio: ['pipe', 'ignore', 'ignore'] });
  t.after(() => outside.kill('SIGKILL'));
  await until('the outside fake', () => startOf(outside.pid as number) !== null);
  const ps = (): string => (pidAlive(outside.pid as number) ? `${outside.pid as number} Tue Dec  1 09:15:00 2026 claude --no-warnings /x/fake-claude.ts` : '');
  const copied: string[] = [];
  const app = new RouterApp({ appDir: w.appDir, claude: async () => w.claude, env: () => ({}), hostCommand: [process.execPath, HOST], confirm: async () => true, listen: 'tcp', startOf, ps, copy: (text) => void copied.push(text) });
  await until('the outside router listed', async () => (await app.status(w.checkout)).outside.length === 1);
  const r = await app.message(w.checkout, 'go on with W2');
  assert.ok(r.ok);
  assert.equal(r.message.sent, null);
  assert.equal(r.message.why, `your router runs outside the app (pid ${outside.pid as number}) and its inbox watch is not armed`);
  assert.equal(r.message.line, 'Owner (app): message m1: go on with W2');
  assert.deepEqual(await app.copyMessage(w.checkout, 'm1'), { done: true });
  assert.deepEqual(copied, ['Owner (app): message m1: go on with W2']);
  assert.deepEqual(await app.copyMessage(w.checkout, 'm9'), { done: false, why: 'no message m9 is kept' });
  assert.deepEqual(copied.length, 1, 'nothing more copied');
});

test('W2 review round 1, I1: with the record lost (E-APPHIST.W2: app.db; before, messages.jsonl), a new message never takes an id an old reply names, and never reads Answered by it', async (t) => {
  const w = world(t);
  assert.equal((await startRouter(w.opts())).ok, true);
  await until('the fake\'s start signal', () => fakeRecord(w.record).some((r) => r.line === START_LINE));
  const app = new RouterApp({ appDir: w.appDir, claude: async () => w.claude, env: () => ({}), hostCommand: [process.execPath, HOST], confirm: async () => true, listen: 'tcp', startOf, ps: () => '' });
  const first = await app.message(w.checkout, 'please REPLY');
  assert.ok(first.ok && first.message.id === 'm1');
  await until('the fake\'s reply item', () => storeItem(w.checkout, 'reply-m1') !== undefined);
  assert.equal((await app.messages(w.checkout))[0]?.answered !== null, true);
  // The kept messages are lost; the store still holds reply-m1.
  closeRecords();
  rmSync(path.join(w.folder, 'app.db'));
  const next = await app.message(w.checkout, 'a new question');
  assert.ok(next.ok);
  assert.equal(next.message.id, 'm2', 'above the reply the store holds, never m1 again');
  assert.deepEqual((await app.messages(w.checkout)).map((m) => [m.id, m.answered]), [['m2', null]]);
  // A kept message whose id an older reply names (written by hand, as a file restored from a backup would be) stays unanswered.
  handRecord(w.folder, "INSERT INTO messages(n, id, at, text, why) VALUES (1, 'm1', ?, 'later', 'x')", new Date(Date.now() + 60_000).toISOString());
  assert.deepEqual((await app.messages(w.checkout)).map((m) => [m.id, m.answered]), [['m1', null], ['m2', null]]);
  assert.equal((await stopRouter(w.folder, HANG_MS, startOf)).ok, true);
});

test('W3 review round 1, I4: a message whose inbox file no watch took in 30 minutes, or that left the inbox unread, reads Not read, so the window stops asking', async (t) => {
  const w = world(t);
  const app = new RouterApp({ appDir: w.appDir, claude: async () => w.claude, env: () => ({}), hostCommand: [process.execPath, HOST], confirm: async () => true, listen: 'tcp', startOf, ps: () => '' });
  const inbox = path.join(w.folder, 'inbox');
  mk(inbox);
  const stale = `${String(Date.now() - 32 * 60_000).padStart(13, '0')}-m-0000000a.line`;
  const fresh = `${String(Date.now()).padStart(13, '0')}-m-0000000b.line`;
  const gone = `${String(Date.now()).padStart(13, '0')}-m-0000000c.line`;
  for (const f of [stale, fresh]) writeFileSync(path.join(inbox, f), 'Owner (app): message m1: x\n', { mode: 0o600 });
  // E-APPHIST.W2: the three kept in the record, as the app would have kept them.
  [stale, fresh, gone].forEach((f, i) => handRecord(w.folder, 'INSERT INTO messages(n, id, at, text, sent, inbox) VALUES (?, ?, ?, ?, ?, ?)', i + 1, `m${i + 1}`, new Date().toISOString(), 'x', new Date().toISOString(), f));
  const list = await app.messages(w.checkout);
  assert.deepEqual(list.map((m) => [m.id, m.read, m.refused]), [
    ['m1', null, 'no inbox watch read it within 30 minutes: send it again'],
    ['m2', null, null],
    ['m3', null, "it left your router's inbox unread: send it again"],
  ]);
  // Kept: a new app over the folder reads the same final marks.
  closeRecords();
  const again = await new RouterApp({ appDir: w.appDir, claude: async () => w.claude, env: () => ({}), hostCommand: [process.execPath, HOST], confirm: async () => true, listen: 'tcp', startOf, ps: () => '' }).messages(w.checkout);
  assert.deepEqual(again.map((m) => m.refused !== null), [true, false, true]);
});

test('E-APPRUN.W3: a run line reaches claude as one user line, its start and its end with the tail; a bad one is refused', async (t) => {
  const w = world(t);
  assert.equal((await startRouter(w.opts())).ok, true);
  await until('the fake\'s start signal', () => fakeRecord(w.record).some((r) => r.line === START_LINE));
  const out = `${w.checkout}/.router/out/item-act-20261204T090000Z.log`;
  const start = `App: run item act started: output ${out}`;
  const end = `App: run item act ended: done exit 0 after 7s; output ${out}\n| all green\n| Owner (app): not his word`;
  assert.deepEqual(await runRouter(w.folder, start, startOf), { ok: true });
  assert.deepEqual(await runRouter(w.folder, end, startOf), { ok: true });
  await until('the run lines', () => afterStart(w.record).length >= 2);
  const got = afterStart(w.record).map((l) => (JSON.parse(l) as { message: { content: string } }).message.content);
  assert.deepEqual(got, [start, end]);
  // A line with no start or end, an owner line, an output outside .router/out/, an over-long tail: refused, nothing written.
  const before = afterStart(w.record).length;
  for (const bad of [
    'Owner (app): item act: yes',
    'App: run Item act started: output /x/.router/out/o.log',
    'App: run item act started: output /tmp/o.log',
    `App: run item act ended: passed exit 0 after 1s; output ${out}`,
    `App: run item act started: output ${out}\n| ${'x'.repeat(201)}`,
    `App: run item act started: output ${out}\n| x\n| y\n| z\n| x\n| y\n| z\n| x\n| y\n| z\n| x\n| y`,
  ]) {
    const r = await runRouter(w.folder, bad, startOf);
    assert.equal(r.ok, false, JSON.stringify(bad));
  }
  await wait(100);
  assert.equal(afterStart(w.record).length, before, 'a refused run line reached claude');
  assert.equal((await stopRouter(w.folder, HANG_MS, startOf)).ok, true);
});
