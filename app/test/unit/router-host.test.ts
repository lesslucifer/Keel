// The router host's pure parts (E-APPLIVE.W2): the fixed arguments and environment, the run file and its
// staleness (an injected ps), the answer line builder, the socket path cap, the outside-router parse.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { cappedLog, claudeEnv } from '../../src/main/router/host.ts';
import { stopRouter } from '../../src/main/router/client.ts';
import { spawn } from 'node:child_process';
import net from 'node:net';
import { readStore } from '../../src/main/reader/log.ts';
import path from 'node:path';
import { APP_PROMPT, START_TEXT, keelFirst, projectKey, routerArgs, routerName, routerEnv, routerFiles, routerFolder, socketPath, SOCKET_PATH_CAP } from '../../src/main/router/args.ts';
import { buildAnswer, clean, findAnswerAction, TEXT_CAP } from '../../src/main/router/answer.ts';
import { dropLock, liveRun, lstart, pidAlive, psStartAsyncWith, psStartWith, readRunFile, takeLock, writeRunFile, type RunFile } from '../../src/main/router/run-file.ts';
import { RouterApp } from '../../src/main/router/app.ts';
import { findOutside, isClaude, isRouterCommand, lsofArgs, lsofCwdWith, parseLsofCwd, parsePs, scanMemo, scanOutside, stopOutside } from '../../src/main/router/outside.ts';
import { tempDir } from '../support/fs.ts';
import { HandStore } from '../support/store-db.ts';
import { ROUTER_NAME } from '../../src/shared/names.ts';

test('the fixed argument list, and -n only for a name of the item grammar', () => {
  assert.deepEqual(routerArgs(), ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--setting-sources', 'project,local', '--strict-mcp-config', '--append-system-prompt', APP_PROMPT]);
  assert.deepEqual(routerArgs('probe-router').slice(-2), ['-n', 'probe-router']);
  assert.throws(() => routerArgs('--model'));
  assert.throws(() => routerArgs('a b'));
  // The epic review's nit: the name takes what router-app.sh start and the guard take, at most 32 characters.
  assert.deepEqual(routerArgs(`r${'x'.repeat(31)}`).slice(-1), [`r${'x'.repeat(31)}`]);
  assert.throws(() => routerArgs(`r${'x'.repeat(32)}`), /\{0,31\}/);
});

test('E-APPBUNDLE.W5: with the Keel folder the router loads its plugin, settings and persona from there, and the prompt flag still follows', () => {
  const keel = { folder: '/Applications/Keel.app/Contents/Resources/keel', bin: '/Applications/Keel.app/Contents/Resources/keel/bin/keel', agents: '{"router":{"description":"d","prompt":"p"}}' };
  const args = routerArgs('router-0123456789ab', keel);
  assert.deepEqual(args, [
    '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--setting-sources', 'project,local', '--strict-mcp-config',
    '--plugin-dir', `${keel.folder}/plugin`, '--settings', `${keel.folder}/settings/router.json`, '--agents', keel.agents, '--agent', 'router',
    '--append-system-prompt', APP_PROMPT, '-n', 'router-0123456789ab',
  ]);
  // --plugin-dir takes several values: a flag follows it at once, so it never swallows the prompt or the name.
  assert.ok((args[args.indexOf('--plugin-dir') + 2] as string).startsWith('--'));
  assert.deepEqual(routerArgs(undefined, keel).filter((a) => a === '--agent'), ['--agent']);
  assert.equal(routerArgs().includes('--plugin-dir'), false, 'no Keel folder, no Keel flags');
});

test('E-APPBUNDLE.W5: the router\'s PATH starts with the folder of the keel the app runs, KEEL_HOME always names the Keel folder, and nothing else changes', () => {
  const base = { PATH: '/usr/bin:/opt/keel/bin:/bin', HOME: '/h', KEEL_HOME: '/some/other/folder' };
  const env = routerEnv(base, { bin: '/opt/keel/bin/keel', folder: '/opt/keel' });
  assert.deepEqual(env, { PATH: '/opt/keel/bin:/usr/bin:/bin', HOME: '/h', KEEL_ROUTER_MODE: 'app', KEEL_HOME: '/opt/keel' }, 'a KEEL_HOME of the app\'s own environment never beats the folder the flags came from');
  assert.equal(routerEnv({ HOME: '/h' }, { bin: '/k/bin/keel', folder: '/k' }).PATH, '/k/bin');
  assert.deepEqual(routerEnv(base), { PATH: base.PATH, HOME: '/h', KEEL_ROUTER_MODE: 'app', KEEL_HOME: '/some/other/folder' });
  assert.equal(keelFirst('/k', '/a:/k:/b'), '/k:/a:/b');
});

test('E-APPBUNDLE.W5: index.ts hands the router its Keel folder and every keel the app runs comes from keelOf with the app\'s own keel first', () => {
  const index = readFileSync(path.join(import.meta.dirname, '..', '..', 'src', 'main', 'index.ts'), 'utf8');
  assert.match(index, /new RouterApp\(\{[\s\S]*?keel: async \(\): Promise<KeelParts \| \{ why: string \}> =>/);
  assert.equal(index.match(/keelOf\(\{ appDir, loginPath \}\)/g), null, 'no keelOf without the candidates');
  assert.match(index, /terminals\.setEnv\(shellEnv\(process\.env, loginPath\.entries, keelDir\)\)/);
  // review M1: the router's Start waits for the startup link, so the folder and ~/.keel are one version before it reads them
  assert.match(index, /const linked = linkKeel\(folderFacts\)/);
  assert.match(index, /keel: async \(\): Promise<KeelParts \| \{ why: string \}> => \{\n\s+await linked;/);
});

test('E-APPLIVE.W4: the app\'s router is named router-<12-hex project key>, inside ROUTER_NAME, and app.ts passes it to every start', () => {
  const name = routerName('/Users/o/proj');
  assert.equal(name, `router-${projectKey('/Users/o/proj')}`);
  assert.match(name, /^router-[0-9a-f]{12}$/);
  assert.match(name, ROUTER_NAME);
  assert.notEqual(routerName('/a'), routerName('/b'));
  assert.deepEqual(routerArgs(name).slice(-2), ['-n', name]);
  // The one start call in app.ts names the router from the real checkout.
  const app = readFileSync(path.join(import.meta.dirname, '..', '..', 'src', 'main', 'router', 'app.ts'), 'utf8');
  assert.equal(app.match(/startRouter\(/g)?.length, 1);
  assert.match(app, /startRouter\(\{[^}]*name: routerName\(real\)/);
});

test('E-APPLIVE.W4 review I1: the app\'s start signal is fixed, a valid answer text, and never the owner\'s word', () => {
  assert.ok(START_TEXT.startsWith('App: '));
  assert.ok(!START_TEXT.includes('Owner (app):'));
  assert.ok(clean(START_TEXT) && START_TEXT.length <= TEXT_CAP);
  // The host writes it once, right after it starts claude.
  const host = readFileSync(path.join(import.meta.dirname, '..', '..', 'src', 'main', 'router', 'host.ts'), 'utf8');
  assert.equal(host.match(/userLine\(START_TEXT\)/g)?.length, 1);
  assert.ok(host.indexOf('userLine(START_TEXT)') > host.indexOf('const child: ChildProcess = spawn('));
  // The contract page states the same line (docs/app-contract.html, data-c="start-line").
  const page = readFileSync(path.join(import.meta.dirname, '..', '..', '..', 'docs', 'app-contract.html'), 'utf8');
  const m = /<pre data-c="start-line">([^<]*)<\/pre>/.exec(page);
  assert.ok(m, 'the contract page states the start line');
  assert.deepEqual(JSON.parse(m[1] as string), { type: 'user', message: { role: 'user', content: START_TEXT } });
});

test('the environment: the app\'s own, Electron\'s and npm\'s left out, the app-mode marker added', () => {
  const env = routerEnv({ PATH: '/bin', HOME: '/h', ELECTRON_RUN_AS_NODE: '1', NODE_OPTIONS: '--x', npm_config_x: 'y', KEEL_ROUTER_MODE: 'other', GONE: undefined });
  assert.deepEqual(env, { PATH: '/bin', HOME: '/h', KEEL_ROUTER_MODE: 'app' });
});

test('claude\'s spawn environment: the host\'s own ELECTRON_RUN_AS_NODE (the app runs the host as Electron) and what routerEnv drops never reach claude', () => {
  const host = { PATH: '/bin', HOME: '/h', KEEL_ROUTER_MODE: 'app', ELECTRON_RUN_AS_NODE: '1', ELECTRON_NO_ATTACH_CONSOLE: '1', NODE_OPTIONS: '--x', npm_lifecycle_event: 'e2e' };
  const env = claudeEnv(host);
  assert.deepEqual(env, { PATH: '/bin', HOME: '/h', KEEL_ROUTER_MODE: 'app' });
  assert.deepEqual(env, routerEnv(host), 'exactly the environment the app gave the host, as the contract says');
  assert.equal(host.ELECTRON_RUN_AS_NODE, '1', 'the host\'s own environment is not changed');
});

test('the project key and folder; the socket path cap is 103 bytes', () => {
  assert.match(projectKey('/Users/o/proj'), /^[0-9a-f]{12}$/);
  assert.notEqual(projectKey('/a'), projectKey('/b'));
  assert.equal(routerFolder('/app', '/a'), path.join('/app', 'router', projectKey('/a')));
  const fits = `/${'x'.repeat(SOCKET_PATH_CAP - '/r.sock'.length - 1)}`;
  assert.equal(Buffer.byteLength(socketPath(fits)), SOCKET_PATH_CAP);
  assert.throws(() => socketPath(`${fits}x`), /over 103/);
  assert.throws(() => socketPath(`/${'é'.repeat(50)}`), /over 103/);
});

const RUN: RunFile = { pid: process.pid, started: 'Mon Nov 30 10:00:00 2026', claudePid: 43, claudeStarted: 'Mon Nov 30 10:00:01 2026', session: null, checkout: '/c', claudePath: '/bin/claude', endpoint: { socket: '/s' }, at: '2026-11-30T10:00:00Z' };

test('the run file reads as live only for its pid at its start time', async (t) => {
  const dir = tempDir(t, 'runfile');
  const file = path.join(dir, 'run.json');
  assert.equal(readRunFile(file), null);
  writeRunFile(file, RUN);
  assert.deepEqual(readRunFile(file), RUN);
  assert.deepEqual(await liveRun(file, (p) => (p === process.pid ? RUN.started : null)), RUN);
  assert.equal(await liveRun(file, () => null), null, 'a dead pid');
  const gone = { ...RUN, pid: 999_999 };
  writeRunFile(file, gone);
  assert.equal(await liveRun(file, () => RUN.started), null, 'a pid signal 0 finds dead is not asked of ps');
  writeRunFile(file, RUN);
  assert.equal(await liveRun(file, () => 'Tue Dec  1 09:00:00 2026'), null, 'a reused pid');
  writeFileSync(file, '{"pid": "42"}');
  assert.equal(readRunFile(file), null, 'a bad shape');
  writeFileSync(file, 'not json');
  assert.equal(readRunFile(file), null);
});

test('the start lock: taken once, refused while its holder lives, taken over from a dead one', (t) => {
  const lock = path.join(tempDir(t, 'lock'), 'start.lock');
  assert.equal(takeLock(lock), true);
  assert.equal(takeLock(lock, () => true), false);
  assert.equal(takeLock(lock, () => false), true);
  dropLock(lock);
  assert.equal(takeLock(lock), true);
  dropLock(lock);
});

test('A16: of two takers over one dead holder exactly one holds the lock, wherever the second slips in', (t) => {
  const dir = tempDir(t, 'lock2');
  const lock = path.join(dir, 'start.lock');
  const DEAD = 999_999;
  const dead = (pid: number): boolean => pid !== DEAD;
  for (const step of ['beforeMove', 'afterMove'] as const) {
    rmSync(lock, { force: true });
    writeFileSync(lock, String(DEAD));
    let b: boolean | null = null;
    const a = takeLock(lock, dead, Date.now, { pid: 1001, [step]: () => { if (b === null) b = takeLock(lock, dead, Date.now, { pid: 1002 }); } });
    assert.equal(Number(a) + Number(b), 1, `${step}: exactly one taker holds it (a ${a}, b ${b})`);
    assert.equal(readFileSync(lock, 'utf8'), a ? '1001' : '1002', `${step}: the lock names the one that holds it`);
    assert.deepEqual(readdirSync(dir).sort(), ['start.lock'], `${step}: no temp or moved file is left`);
  }
  // The second slips in on the second's own steps too: it moves the first's live lock aside, puts it back, refuses.
  rmSync(lock, { force: true });
  writeFileSync(lock, String(DEAD));
  let a: boolean | null = null;
  const b = takeLock(lock, dead, Date.now, { pid: 1002, beforeMove: () => { if (a === null) a = takeLock(lock, dead, Date.now, { pid: 1001 }); } });
  assert.deepEqual([a, b, readFileSync(lock, 'utf8')], [true, false, '1001']);
  // A lock another taker moved away between the read and the move: this one links its own.
  rmSync(lock, { force: true });
  writeFileSync(lock, String(DEAD));
  assert.equal(takeLock(lock, dead, Date.now, { pid: 1003, beforeMove: () => rmSync(lock) }), true);
  assert.equal(readFileSync(lock, 'utf8'), '1003');
});

/** A whole item/v2 item, as put checks it (the host reads it by the window's rules: review round 1, answer.ts:47). */
const ITEM = { schema: 'item/v2', code: 'plan-1', type: 'notice', name: 'Plan', description: [], status: 'waiting', badges: [], links: [], 'needs-user': true, actions: [
  { id: 'answer', kind: 'answer', label: 'A', level: 'predefined', prompt: 'Go?', choices: ['approve', 'change'], typed: true },
  { id: 'pick', kind: 'answer', label: 'P', level: 'predefined', prompt: 'Which?', choices: ['a'], typed: false },
  { id: 'push', kind: 'push', label: 'Push', level: 'predefined' },
] };
const STATE = { items: { 'plan-1': { n: 1, at: '2026-11-30T09:00:00Z', item: ITEM } } };

const line = (content: string): string => `${JSON.stringify({ type: 'user', message: { role: 'user', content } })}\n`;

test('an answer becomes one user line from checked fields only', () => {
  assert.deepEqual(buildAnswer({ op: 'answer', item: 'plan-1', action: 'answer', choice: 'approve' }, STATE), { ok: true, line: line('Owner (app): plan-1 answer: approve') });
  const typed = buildAnswer({ item: 'plan-1', action: 'answer', text: 'add a test\nfor X' }, STATE);
  assert.equal(typed.ok, false, 'a newline is a control character');
  const ok = buildAnswer({ item: 'plan-1', action: 'answer', text: 'add "a" test' }, STATE);
  assert.ok(ok.ok);
  assert.equal(ok.line.split('\n').length, 2, 'one line');
  assert.ok(buildAnswer({ item: 'plan-1', action: 'answer', text: 'é'.repeat(TEXT_CAP) }, STATE).ok);
  for (const [why, req] of [
    ['over the cap', { item: 'plan-1', action: 'answer', text: 'é'.repeat(TEXT_CAP + 1) }],
    ['not a choice', { item: 'plan-1', action: 'answer', choice: 'yes' }],
    ['both', { item: 'plan-1', action: 'answer', choice: 'approve', text: 'x' }],
    ['neither', { item: 'plan-1', action: 'answer' }],
    ['untyped', { item: 'plan-1', action: 'pick', text: 'b' }],
    ['not an answer action', { item: 'plan-1', action: 'push', choice: 'approve' }],
    ['no such item', { item: 'plan-2', action: 'answer', choice: 'approve' }],
    ['inherited key', { item: 'constructor', action: 'answer', choice: 'approve' }],
    ['bad item id', { item: '-plan', action: 'answer', choice: 'approve' }],
    ['bad action id', { item: 'plan-1', action: 'Answer', choice: 'approve' }],
    ['extra field', { item: 'plan-1', action: 'answer', choice: 'approve', line: 'rm -rf /' }],
    ['blank', { item: 'plan-1', action: 'answer', text: '   ' }],
    ['bidi', { item: 'plan-1', action: 'answer', text: 'ok‮' }],
    ['zero width', { item: 'plan-1', action: 'answer', text: 'o​k' }],
    ['not an object', 'approve'],
  ] as const) {
    assert.equal(buildAnswer(req, STATE).ok, false, why);
  }
  assert.equal(buildAnswer({ item: 'plan-1', action: 'answer', choice: 'approve' }, null).ok, false, 'no store');
});

test('W1\'s clean: controls, format characters and invisible blanks refused', () => {
  assert.equal(clean('plain words, ünïcode 好'), true);
  for (const c of ['\t', '\u007f', '\u0085', '­', '‍', ' ', '⁦', '﻿', '�', '͏', 'ㅤ', '️', '\u{e0100}']) assert.equal(clean(`a${c}b`), false, JSON.stringify(c));
});

const PS = [
  '  101 Mon Nov 30 10:00:00 2026 /Users/o/.local/bin/claude -n keel-bb',
  '  102 Mon Nov 30 10:00:01 2026 claude -p --input-format stream-json',
  '  103 Mon Nov 30 10:00:02 2026 node /usr/local/bin/claude',
  '  104 Mon Nov 30 10:00:03 2026 /bin/zsh -c claude',
  '  105 Mon Nov  2 09:00:00 2026 claude',
  '  106 Mon Nov 30 10:00:04 2026 /usr/bin/vim claude',
].join('\n');

test('the outside finder: claude processes in the checkout or below, the app\'s own left out', async () => {
  assert.deepEqual(parsePs(PS).map((r) => r.pid), [101, 102, 103, 104, 105, 106]);
  assert.equal(parsePs(PS)[4]?.started, 'Mon Nov 2 09:00:00 2026');
  assert.deepEqual(parsePs(PS).filter((r) => isClaude(r.command)).map((r) => r.pid), [101, 102, 103, 105]);
  const cwd: Record<number, string> = { 101: '/c', 102: '/c', 103: '/c/sub', 105: '/c-other' };
  assert.deepEqual((await findOutside('/c', [102], () => PS, (p) => cwd[p] ?? null)).map((r) => r.pid), [101, 103]);
  assert.equal(parseLsofCwd('p101\nfcwd\nn/Users/o/proj\n'), '/Users/o/proj');
  assert.equal(parseLsofCwd(''), null);
});

// The epic review, B3: the app's own attach action types `claude attach <session>` in the main checkout, and a
// worker or a reviewer is another agent; neither is a router started outside the app, so neither blocks Start or
// is offered to Stop. A claude session, named or not, with the router agent or none, is.
test('the epic review B3: only a router counts - claude attach, a claude subcommand and another agent in the checkout are not routers', async () => {
  const ps = [
    '  201 Mon Nov 30 10:00:00 2026 claude',
    '  202 Mon Nov 30 10:00:01 2026 /Users/o/.local/bin/claude attach 0f3c2a1e-1111-2222-3333-444455556666',
    '  203 Mon Nov 30 10:00:02 2026 node /usr/local/bin/claude attach abc',
    '  204 Mon Nov 30 10:00:03 2026 claude --agent worker',
    '  205 Mon Nov 30 10:00:04 2026 claude --agent=reviewer -n x',
    '  206 Mon Nov 30 10:00:05 2026 claude --agent router',
    '  207 Mon Nov 30 10:00:06 2026 claude -n router-0123456789ab',
    '  208 Mon Nov 30 10:00:07 2026 claude mcp serve',
    '  209 Mon Nov 30 10:00:08 2026 claude --resume abc',
    '  210 Mon Nov 30 10:00:09 2026 node /usr/local/bin/claude --agent=router',
  ].join('\n');
  assert.deepEqual((await findOutside('/c', [], () => ps, () => '/c')).map((r) => r.pid), [201, 206, 207, 209, 210]);
});

// The epic review, I3: the app's main process never blocks on ps - its start-time reader runs ps asynchronously
// and reads the same form as the host's (sync) one.
test('the epic review I3: the app reads a start time without blocking: a promise, in the sync reader\'s form', async () => {
  const raw = 'Mon Nov  2 09:00:00 2026\n';
  const sync = psStartWith((pid) => (pid === 4242 ? raw : ''));
  const reader = psStartAsyncWith(async (pid) => (pid === 4242 ? raw : ''));
  const p = reader(4242);
  assert.ok(p instanceof Promise);
  assert.equal(await p, sync(4242));
  assert.equal(await reader(4243), null, 'no such process');
  assert.equal(await reader(0), null, 'no pid');
  assert.equal(await psStartAsyncWith(async () => { throw new Error('ps refused'); })(4242), null, 'ps refused');
});

// The epic review, I4: every 10 s status ran ps -axo and one lsof per claude, even while the app's own router ran.
test('the epic review I4: status skips the outside scan while the app\'s own router lives; otherwise one ps a poll and one lsof per new claude; Start reads every folder afresh', async (t) => {
  const appDir = tempDir(t, 'scan-app');
  const checkout = realpathSync(tempDir(t, 'scan-checkout'));
  let scans = 0;
  const lsofs: number[] = [];
  let listing = '  4242 Tue Dec  1 08:00:00 2026 claude\n';
  const ps = (): string => (scans++, listing);
  const cwdOf = (pid: number): string => (lsofs.push(pid), '/elsewhere');
  const parts = { appDir, claude: async () => ({ why: 'no claude here' }), env: () => ({}), hostCommand: ['/bin/false'], confirm: async () => false, listen: 'tcp' as const, ps, cwdOf };
  const started = lstart('Tue Dec  1 09:00:00 2026');
  let ours = false;
  const app = new RouterApp({ ...parts, startOf: (pid) => (ours && pid === process.pid ? started : null) });
  assert.equal((await app.status(checkout)).state, 'not-running');
  assert.equal((await app.status(checkout)).state, 'not-running');
  assert.deepEqual([scans, lsofs], [2, [4242]], 'two polls: two ps, one lsof for the one claude');
  listing += '  4343 Tue Dec  1 08:30:00 2026 claude\n';
  await app.status(checkout);
  assert.deepEqual([scans, lsofs], [3, [4242, 4343]], 'a new claude: its lsof only');
  assert.deepEqual(await app.start(checkout), { done: false, why: 'no claude here' });
  assert.deepEqual([scans, lsofs.length], [4, 4], 'Start: ps and every folder afresh');
  // Round 2's nit (app.ts:84): what Start read is the poll's cache, not thrown away.
  await app.status(checkout);
  assert.deepEqual([scans, lsofs.length], [5, 4], 'the poll after Start: its ps, no lsof again');
  // The app's own router lives (a run file for this process at its start time); its host does not answer: lost.
  ours = true;
  const folder = routerFolder(appDir, checkout);
  mkdirSync(folder, { recursive: true });
  writeRunFile(routerFiles(folder).run, { pid: process.pid, started, claudePid: process.pid, claudeStarted: '', session: null, checkout, claudePath: '/x', endpoint: { port: 1 }, at: '' });
  for (let i = 0; i < 3; i++) assert.equal((await app.status(checkout)).state, 'lost');
  assert.deepEqual([scans, lsofs.length], [5, 4], 'no scan while the app\'s own router lives');
});

test('the Router card\'s states: words, badge and buttons; a router outside the app comes first and blocks Start', async () => {
  const { routerCard } = await import('../../src/shared/router.ts');
  const out = [{ pid: 7, started: 'Mon Nov 30 08:00:00 2026' }];
  assert.deepEqual(routerCard(null, false), { badge: 'Not read', tone: 'set', line: 'Reading the router…', buttons: [] });
  assert.deepEqual(routerCard({ state: 'not-running', outside: [] }, true).buttons, [], 'starting: no button');
  assert.deepEqual(routerCard({ state: 'not-running', outside: [] }, false), { badge: 'Not running', tone: 'set', line: 'Not running.', buttons: ['start'] });
  assert.deepEqual(routerCard({ state: 'running', since: '2026-11-30T09:05:00Z', session: null, outside: [] }, false).buttons, ['stop']);
  assert.deepEqual(routerCard({ state: 'lost', since: '', why: 'x', outside: [] }, false).buttons, ['reconnect', 'stop']);
  const stopped = routerCard({ state: 'stopped', at: '2026-11-30T10:00:00Z', code: null, signal: 'SIGKILL', outside: [] }, false);
  assert.match(stopped.line, /^Stopped at \d\d:\d\d, ended by SIGKILL\.$/);
  assert.deepEqual(stopped.buttons, ['start']);
  for (const state of [{ state: 'not-running', outside: out }, { state: 'stopped', at: '', code: 0, signal: null, outside: out }] as const) {
    const c = routerCard(state, false);
    assert.deepEqual([c.badge, c.buttons], ['Outside the app', ['stop-outside']]);
    assert.equal(c.line, 'A router started outside the app is running, since Mon Nov 30 08:00:00 2026, pid 7.');
  }
  assert.match(routerCard({ state: 'not-running', outside: [...out, { pid: 8, started: 'x' }] }, false).line, /\(and 1 more\)/);
});

// W2 review round 1 (outside.ts:52, app.ts:126): ps pads a day of 1-9 with a second blank ("Mon Nov  2");
// the start time the finder lists and the one the real psStart reads must be the same string, or Stop the
// outside router never matches. Both go through the production parsers here, psStart through its ps runner.
test('review round 1: a day-padded lstart reads the same through parsePs and the real psStart, and stopOutside takes it', async () => {
  const raw = 'Mon Nov  2 09:00:00 2026';
  const listed = parsePs(`  4242 ${raw} claude -n outside\n`)[0]?.started as string;
  const startOf = psStartWith((pid) => (pid === 4242 ? `${raw}\n` : ''));
  assert.equal(startOf(4242), listed);
  // Its start time matches, so the confirm is asked (refused here: nothing is signalled).
  let asked = 0;
  const r = await stopOutside(4242, listed, async () => (asked++, false), 10, startOf);
  assert.deepEqual([r, asked], [{ ok: false, why: 'not confirmed' }, 1]);
});

// W2 review round 1 (run-file.ts:105): a lock read in the window between its create and its pid write is
// empty; that is a live start, never a stale lock to delete.
test('review round 1: an empty start lock (its holder between create and write) is refused and kept', (t) => {
  const lock = path.join(tempDir(t, 'lock-window'), 'start.lock');
  writeFileSync(lock, '');
  assert.equal(takeLock(lock, () => false), false);
  assert.equal(readFileSync(lock, 'utf8'), '', 'the live start\'s lock is still there');
});

// W2 review round 1 (answer.ts:12, answer.ts:47): the host takes W1's characters and item/v2 exactly as the
// window does (shared/live.ts): a lone surrogate is refused, and an item the window would not draw is not answered.
test('the epic review I2: a log write that throws (its folder gone, a full disk) never throws out of the log, so the host lives on', (t) => {
  const dir = tempDir(t, 'capped-throw');
  const folder = path.join(dir, 'router');
  mkdirSync(folder);
  const file = path.join(folder, 'out.jsonl');
  const log = cappedLog(file, `${file}.1`, 10);
  log(Buffer.from('12345'));
  rmSync(folder, { recursive: true });
  assert.doesNotThrow(() => log(Buffer.from('abc')), 'the append into a gone folder');
  assert.doesNotThrow(() => log(Buffer.from('0123456789')), 'the rotation of a gone file');
  mkdirSync(folder);
  log(Buffer.from('back'));
  assert.equal(readFileSync(file, 'utf8'), 'back', 'it writes again once it can');
});

test('review round 1: a lone surrogate is no answer text; an item the window refuses is not answered', () => {
  assert.equal(buildAnswer({ item: 'plan-1', action: 'answer', text: 'ok\ud800' }, STATE).ok, false, 'a lone surrogate');
  assert.equal(clean('ok\udc00'), false);
  const { name: _n, ...unnamed } = ITEM;
  assert.equal(buildAnswer({ item: 'plan-1', action: 'answer', choice: 'approve' }, { items: { 'plan-1': { n: 1, at: '', item: unnamed } } }).ok, false, 'no name: item/v2 refuses it');
  assert.equal(buildAnswer({ item: 'plan-1', action: 'answer', choice: 'approve' }, { items: { 'plan-1': { n: 1, at: '', item: { ...ITEM, status: 'ready' } } } }).ok, false, 'a status off the list: refused');
  assert.equal(buildAnswer({ item: 'plan-1', action: 'answer', choice: 'approve' }, STATE).ok, true);
});

// W2 review round 1 (host.ts:120): claude's stderr has the same cap and one rotation as its stdout.
test('review round 1: a capped log rotates once at its cap and keeps the end of a chunk', (t) => {
  const dir = tempDir(t, 'capped');
  const file = path.join(dir, 'host.log');
  const log = cappedLog(file, `${file}.1`, 10);
  log(Buffer.from('12345678'));
  log(Buffer.from('abcd'));
  assert.deepEqual([readFileSync(`${file}.1`, 'utf8'), readFileSync(file, 'utf8')], ['12345678', 'abcd']);
  log(Buffer.from('0123456789XYZ'));
  assert.equal(readFileSync(file, 'utf8'), '3456789XYZ');
  assert.equal(readFileSync(`${file}.1`, 'utf8'), 'abcd');
});

// W2 review round 1 (host.ts:139): the host reads the store as the reader does: a link is not read.
test('review round 1: readStore reads the writer\'s store.db, and nothing through a link or of another shape', async (t) => {
  const root = tempDir(t, 'store');
  const s = new HandStore(root);
  t.after(() => s.close());
  s.start('keel-w2.20261130-090000.1');
  s.put(ITEM as unknown as Record<string, unknown>);
  assert.deepEqual(Object.keys((await readStore(root))?.items ?? {}), ['plan-1']);
  const found = findAnswerAction(await readStore(root), 'plan-1', 'answer');
  assert.deepEqual(found, { id: 'answer', kind: 'answer', choices: ['approve', 'change'], typed: true });
  assert.equal(findAnswerAction(await readStore(root), 'plan-1', 'push'), null, 'no answer action by that id');
  assert.equal(findAnswerAction(await readStore(root), 'nope', 'answer'), null);
  s.db.exec("UPDATE meta SET value = '2'");
  assert.equal(await readStore(root), null, 'another schema');
  const other = tempDir(t, 'store-link');
  mkdirSync(path.join(other, '.router'));
  symlinkSync(path.join(root, '.router', 'app'), path.join(other, '.router', 'app'));
  assert.equal(await readStore(other), null, '.router/app is a link');
  const third = tempDir(t, 'store-file-link');
  mkdirSync(path.join(third, '.router', 'app'), { recursive: true });
  symlinkSync(path.join(root, '.router', 'app', 'store.db'), path.join(third, '.router', 'app', 'store.db'));
  assert.equal(await readStore(third), null, 'store.db is a link');
  s.db.exec("UPDATE meta SET value = '1'; UPDATE items SET status = 'bogus'");
  assert.equal(findAnswerAction(await readStore(root), 'plan-1', 'answer'), null, 'an item the window refuses is not answered');
});

// W2 review round 1 (app.ts:65): ps and lsof are asked asynchronously; the finder awaits both.
test('review round 1: the outside finder takes an asynchronous ps and lsof', async () => {
  const ps = async () => '  7 Tue Nov  3 12:00:00 2026 claude -n x\n  8 Tue Nov  3 12:00:00 2026 claude -n y\n';
  const found = await findOutside('/c', [], ps, async (p) => (p === 7 ? '/c/sub' : '/elsewhere'));
  assert.deepEqual(found, [{ pid: 7, started: 'Tue Nov 3 12:00:00 2026', command: 'claude -n x' }]);
});

// W2 review round 1 (app.ts:104): a host that lives but does not answer (lost) is client.ts's to end: TERM,
// then the wait polls its pid by signal 0 (client.ts:173).
test('review round 1: stopRouter ends a lost host by TERM and sees it gone', async (t) => {
  const folder = tempDir(t, 'lost');
  const host = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
  t.after(() => host.kill('SIGKILL'));
  const pid = host.pid as number;
  const startOf = (p: number) => (pidAlive(p) ? 'S' : null);
  // A port nothing listens on: the stop request is refused, so the host is lost.
  const free = net.createServer();
  await new Promise<void>((r) => free.listen(0, '127.0.0.1', r));
  const port = (free.address() as net.AddressInfo).port;
  await new Promise((r) => free.close(r));
  writeRunFile(path.join(folder, 'run.json'), { pid, started: 'S', claudePid: 0, claudeStarted: '', session: null, checkout: folder, claudePath: '/x/claude', endpoint: { port }, at: '2026-11-30T09:00:00Z' });
  const exited = new Promise((r) => host.on('exit', (_c, sig) => r(sig)));
  assert.deepEqual(await stopRouter(folder, 3000, startOf), { ok: true });
  assert.equal(await exited, 'SIGTERM');
});

// Epic review round 2, C4 (outside.ts:95): lsof's timeout or a spawn refusal (EAGAIN, EMFILE) read as "no folder"
// and was kept for the process's life, so the poll never showed that router while Start's fresh read refused.
// A run of lsof that did not finish is no answer: it rejects, and only an answer is kept.
test('epic review round 2, C4: lsof that did not finish rejects; lsof that ran answers its folder or none', async () => {
  const exits = (e: object) => lsofCwdWith(async () => { throw Object.assign(new Error('lsof'), e); });
  await assert.rejects(Promise.resolve(exits({ code: 'EAGAIN' })(7)), /lsof did not answer for pid 7/);
  await assert.rejects(Promise.resolve(exits({ code: 'EMFILE' })(7)), /lsof did not answer/);
  await assert.rejects(Promise.resolve(exits({ code: null, killed: true, signal: 'SIGTERM' })(7)), /lsof did not answer/, 'the 10 s timeout');
  await assert.rejects(Promise.resolve(exits({ code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER', stdout: '' })(7)), /lsof did not answer/);
  assert.equal(await exits({ code: 1, stdout: '', stderr: '' })(7), null, 'lsof ran: no such process or not the user\'s');
  assert.equal(await exits({ code: 1, stdout: 'p7\nfcwd\nn/c/sub\n' })(7), '/c/sub', 'a non-zero exit with a folder listed');
  assert.equal(await lsofCwdWith(async () => ({ stdout: 'p7\nfcwd\nn/c\n' }))(7), '/c');
});

test('epic review round 2, C4: a failed lsof is never kept - the next poll reads it again and shows the router; Start refuses while a folder is unread', async (t) => {
  const appDir = tempDir(t, 'c4-app');
  const checkout = realpathSync(tempDir(t, 'c4-checkout'));
  const listing = '  4242 Tue Dec  1 08:00:00 2026 claude\n  4343 Tue Dec  1 08:30:00 2026 claude -n x\n';
  const lsofs: number[] = [];
  let failing = true;
  const cwdOf = async (pid: number): Promise<string | null> => {
    lsofs.push(pid);
    if (pid === 4242 && failing) throw new Error('lsof did not answer for pid 4242: spawn EAGAIN');
    return checkout;
  };
  // No backoff here: each poll tries the failed read again (round 3's backoff has its own test below).
  const app = new RouterApp({ appDir, claude: async () => ({ why: 'no claude here' }), env: () => ({}), hostCommand: ['/bin/false'], confirm: async () => false, listen: 'tcp', startOf: () => null, ps: () => listing, cwdOf, scanTimes: { backoffMs: 0 } });
  const pids = async () => (await app.status(checkout)).outside.map((o) => o.pid);
  assert.deepEqual(await pids(), [4343], 'the poll shows the router it could read');
  assert.deepEqual(await pids(), [4343]);
  assert.deepEqual(lsofs, [4242, 4343, 4242], 'the failed read is tried again; the answered one is kept');
  assert.deepEqual(await app.start(checkout), { done: false, why: 'a router started outside the app is running: stop it first' });
  const fresh = new RouterApp({ appDir, claude: async () => ({ why: 'no claude here' }), env: () => ({}), hostCommand: ['/bin/false'], confirm: async () => false, listen: 'tcp', startOf: () => null, ps: () => '  4242 Tue Dec  1 08:00:00 2026 claude\n', cwdOf });
  assert.deepEqual(await fresh.start(checkout), { done: false, why: 'could not tell whether a router started outside the app is running (lsof did not answer for pid 4242: spawn EAGAIN): try again' });
  failing = false;
  assert.deepEqual(await pids(), [4242, 4343], 'once lsof answers, the poll shows it');
  const n = lsofs.length;
  assert.deepEqual(await pids(), [4242, 4343]);
  assert.equal(lsofs.length, n, 'and keeps it');
  const psDown = new RouterApp({ appDir, claude: async () => ({ why: 'no claude here' }), env: () => ({}), hostCommand: ['/bin/false'], confirm: async () => false, listen: 'tcp', startOf: () => null, ps: () => { throw new Error('ps refused'); }, cwdOf });
  assert.deepEqual(await psDown.start(checkout), { done: false, why: 'could not tell whether a router started outside the app is running (ps refused): try again' });
  assert.deepEqual((await psDown.status(checkout)).outside, [], 'a poll with no ps shows none');
});

// Epic review round 2, C2 (outside.ts:52): a hand-copied list of claude's subcommands drifts with each release
// (it missed stop, rm and daemon), so `claude stop <id>` counted as a router and Stop the outside router could TERM
// it. A router here is an interactive session started with options only (.claude/settings.json makes a plain
// claude the router): any first argument that is not an option is a subcommand (or a prompt), never a router.
test('epic review round 2, C2: a router is claude with options only, never another agent - no subcommand list to drift', () => {
  const cases: Array<[string, boolean]> = [
    ['claude', true],
    ['/Users/o/.local/bin/claude', true],
    ['claude --resume 0f3c2a1e-1111-2222-3333-444455556666', true],
    ['claude -n keel-07', true],
    ['claude --agent router', true],
    ['node /usr/local/bin/claude --agent=router', true],
    ['claude --no-warnings /x/fake-claude.ts', true],
    ['claude --agent worker', false],
    ['claude --agent=reviewer -n x', false],
    ['claude stop 0f3c', false],
    ['claude rm 0f3c', false],
    ['/Users/o/.local/bin/claude daemon run --origin transient', false],
    ['claude attach 0f3c2a1e-1111-2222-3333-444455556666', false],
    ['node /usr/local/bin/claude attach abc', false],
    ['claude mcp serve', false],
    ['claude auth status', false],
    ['claude remote-control', false],
    ['claude some-future-subcommand --flag', false],
    ['claude /x/fake-claude.ts', false],
    ['/bin/zsh -c claude', false],
  ];
  for (const [line, router] of cases) assert.equal(isRouterCommand(line), router, line);
});

// Epic review round 3 (outside.ts:126): while lsof kept hitting its 10 s timeout (a hung mount), every status read
// waited on it, longer than the window's 10 s re-read, so the Router card froze. lsof now runs with -b; a scan waits
// at most a short time for a folder, the read running on (one per process); a read with no answer is kept as unread
// for a backoff, never as "no router" (C4): the poll shows what it knows, and Start refuses with "try again".
test('epic review round 3 and A27: lsof runs with -b, never blocking on a mount, and -w, no warnings in its answer', () => {
  assert.deepEqual(lsofArgs(7), ['-w', '-b', '-a', '-p', '7', '-d', 'cwd', '-Fn']);
});

test('A27: a CwdOf that throws synchronously is a failed read with its backoff, never a running entry left behind', async () => {
  const memo = scanMemo();
  const one = '  7 Tue Nov  3 12:00:00 2026 claude\n';
  let calls = 0;
  let clock = 1_000;
  const cwdOf = (): string => {
    calls += 1;
    if (calls === 1) throw new Error('lsof did not answer for pid 7: spawn EMFILE');
    return '/c';
  };
  const times = { waitMs: 50, backoffMs: 30_000, now: () => clock };
  const first = await scanOutside('/c', [], () => one, cwdOf, memo, times);
  assert.deepEqual(first, { found: [], unread: [{ pid: 7, why: 'lsof did not answer for pid 7: spawn EMFILE' }] });
  assert.equal(memo.running.size, 0, 'no running entry stays');
  assert.deepEqual([...memo.failed.keys()], ['7 Tue Nov 3 12:00:00 2026']);
  await scanOutside('/c', [], () => one, cwdOf, memo, times);
  assert.equal(calls, 1, 'not read again during its backoff');
  clock += 30_001;
  const again = await scanOutside('/c', [], () => one, cwdOf, memo, times);
  assert.equal(calls, 2, 'read again once the backoff ends');
  assert.deepEqual(again.found.map((r) => r.pid), [7]);
});

test('A27: a fresh scan reads every folder again into the shared memo, never clearing what the poll knows; it shows only what it read now', async () => {
  const memo = scanMemo();
  const one = '  7 Tue Nov  3 12:00:00 2026 claude\n';
  let hang = false;
  let calls = 0;
  const cwdOf = (): Promise<string> => {
    calls += 1;
    return hang ? new Promise(() => {}) : Promise.resolve('/c');
  };
  const times = { waitMs: 20 };
  assert.deepEqual((await scanOutside('/c', [], () => one, cwdOf, memo, times)).found.map((r) => r.pid), [7]);
  assert.deepEqual((await scanOutside('/c', [], () => one, cwdOf, memo, times, true)).found.map((r) => r.pid), [7], 'a fresh read that answers');
  assert.equal(calls, 2, 'the fresh scan read the folder again');
  hang = true;
  const fresh = await scanOutside('/c', [], () => one, cwdOf, memo, times, true);
  assert.deepEqual(fresh, { found: [], unread: [{ pid: 7, why: 'lsof has not answered for pid 7 yet' }] }, 'a fresh read with no answer is unread, not the older answer');
  assert.equal(memo.seen.get('7 Tue Nov 3 12:00:00 2026'), '/c', 'the poll\'s answer stays');
  assert.deepEqual((await scanOutside('/c', [], () => one, cwdOf, memo, times)).found.map((r) => r.pid), [7], 'the poll still shows it, with no new lsof');
  assert.equal(calls, 3);
});

test('epic review round 3: a hanging lsof never holds a status read; Start refuses; one lsof per process; a failed read waits out its backoff', async (t) => {
  const appDir = tempDir(t, 'r3-app');
  const checkout = realpathSync(tempDir(t, 'r3-checkout'));
  const listing = '  4242 Tue Dec  1 08:00:00 2026 claude\n  4343 Tue Dec  1 08:30:00 2026 claude -n x\n';
  const lsofs: number[] = [];
  const pending: Array<(e: Error) => void> = [];
  let answers = false;
  const cwdOf = (pid: number): Promise<string | null> => {
    lsofs.push(pid);
    if (pid === 4343) return Promise.resolve('/elsewhere');
    return answers ? Promise.resolve(checkout) : new Promise((_, reject) => pending.push(reject));
  };
  let clock = 1_000_000;
  const app = new RouterApp({ appDir, claude: async () => ({ why: 'no claude here' }), env: () => ({}), hostCommand: ['/bin/false'], confirm: async () => false, listen: 'tcp', startOf: () => null, ps: () => listing, cwdOf, scanTimes: { waitMs: 50, backoffMs: 30_000, now: () => clock } });
  const reads = (pid: number): number => lsofs.filter((p) => p === pid).length;
  const t0 = Date.now();
  assert.deepEqual(await app.status(checkout), { state: 'not-running', outside: [] }, 'the poll answers with what it knows');
  assert.deepEqual(await app.status(checkout), { state: 'not-running', outside: [] });
  assert.deepEqual(await app.start(checkout), { done: false, why: 'could not tell whether a router started outside the app is running (lsof has not answered for pid 4242 yet): try again' });
  assert.ok(Date.now() - t0 < 5_000, `three reads beside a hanging lsof took ${Date.now() - t0} ms`);
  assert.equal(reads(4242), 1, 'the hanging read is waited on, never started again');
  assert.equal(pending.length, 1);
  pending[0]?.(new Error('lsof did not answer for pid 4242: timed out'));
  await new Promise((r) => setImmediate(r));
  assert.deepEqual((await app.status(checkout)).outside, [], 'the failure is no router');
  assert.deepEqual(await app.start(checkout), { done: false, why: 'could not tell whether a router started outside the app is running (lsof did not answer for pid 4242: timed out): try again' });
  assert.equal(reads(4242), 1, 'no lsof again during the backoff, Start included');
  clock += 30_001;
  answers = true;
  assert.deepEqual((await app.status(checkout)).outside.map((o) => o.pid), [4242], 'read again once the backoff ends, and shown once lsof answers');
  assert.equal(reads(4242), 2);
  assert.deepEqual(await app.start(checkout), { done: false, why: 'a router started outside the app is running: stop it first' });
});

test('epic review round 3: what a scan keeps for a process, answered or failed, goes when the process leaves ps', async () => {
  const memo = scanMemo();
  const both = '  7 Tue Nov  3 12:00:00 2026 claude\n  8 Tue Nov  3 12:00:00 2026 claude\n';
  const cwdOf = async (pid: number): Promise<string> => {
    if (pid === 8) throw new Error('lsof did not answer for pid 8: spawn EAGAIN');
    return '/c';
  };
  const scan = await scanOutside('/c', [], () => both, cwdOf, memo);
  assert.deepEqual([scan.found.map((r) => r.pid), scan.unread], [[7], [{ pid: 8, why: 'lsof did not answer for pid 8: spawn EAGAIN' }]]);
  assert.deepEqual([[...memo.seen.keys()], [...memo.failed.keys()], memo.running.size], [['7 Tue Nov 3 12:00:00 2026'], ['8 Tue Nov 3 12:00:00 2026'], 0]);
  await scanOutside('/c', [], () => '', cwdOf, memo);
  assert.deepEqual([memo.seen.size, memo.failed.size], [0, 0]);
});

// ---- E-APPTALK.W1 (A24, A22): what claude says as it starts, and the Items line ----

test('A24: the early keeper keeps error lines from the first window only, at most 5 of 300 code points, escapes and invisible characters dropped', async () => {
  const { EarlyLines, keptLine, problemOf, EARLY_LINE_CAP, EARLY_LINES } = await import('../../src/main/router/early.ts');
  let clock = 0;
  const e = new EarlyLines(0, () => clock, 30_000);
  e.feed('\u001b[31mError: not trusted\u001b[0m\r\nsecond\u200b line\n');
  e.feed(Buffer.from('par'));
  e.feed('tial');
  assert.deepEqual(e.lines(), ['Error: not trusted', 'second line', 'partial'], 'a last line with no end counts');
  e.feed('\n\n   \n');
  assert.deepEqual(e.lines().length, 3, 'blank lines are not kept');
  for (let i = 0; i < 10; i++) e.feed(`more ${i}\n`);
  assert.equal(e.lines().length, EARLY_LINES);
  assert.equal(e.early(), true);
  clock = 30_000;
  assert.equal(e.early(), false);
  const late = new EarlyLines(0, () => 31_000, 30_000);
  late.feed('too late\n');
  assert.deepEqual(late.lines(), [], 'nothing kept after the window');
  assert.equal(Array.from(keptLine('é'.repeat(400))).length, EARLY_LINE_CAP);
  assert.equal(keptLine('a\tb\u0007c\u202ed'), 'a bcd');
  assert.equal(problemOf([]), null);
  assert.equal(problemOf(['one', 'two']), 'one two');
  assert.equal(Array.from(problemOf(['x'.repeat(250), 'y'.repeat(250)]) ?? '').length, EARLY_LINE_CAP);
});

test('A24: exit.json read with and without early and said; Start\'s refusal and the stopped state name what claude said', async () => {
  const { parseExit, exitedWhy } = await import('../../src/main/router/client.ts');
  const { earlyProblem } = await import('../../src/main/router/app.ts');
  const old = parseExit('{"code":3,"signal":null,"at":"2026-12-01T10:00:00Z"}');
  assert.deepEqual(old, { code: 3, signal: null, at: '2026-12-01T10:00:00Z' }, 'an older host\'s file: no early, no said');
  assert.equal(earlyProblem(old as NonNullable<typeof old>), null);
  const said = parseExit('{"code":1,"signal":null,"at":"t","early":true,"said":["not trusted","run it once"]}');
  assert.deepEqual(said, { code: 1, signal: null, at: 't', early: true, said: ['not trusted', 'run it once'] });
  assert.equal(exitedWhy(said as NonNullable<typeof said>), 'the router exited at once (exit 1): claude said: not trusted');
  assert.equal(earlyProblem(said as NonNullable<typeof said>), 'not trusted run it once');
  assert.equal(earlyProblem({ code: 0, signal: null, at: 't', early: true, said: [] }), 'claude ended as it started and wrote nothing to its error output');
  assert.equal(exitedWhy({ code: null, signal: 'SIGKILL', at: 't' }), 'the router exited at once (exit SIGKILL)');
  assert.deepEqual(parseExit('{"code":1,"signal":null,"at":"t","early":"yes","said":[1]}'), { code: 1, signal: null, at: 't' }, 'ill-formed early and said are dropped');
  for (const bad of ['', 'null', '{"code":1}', '[1]']) assert.equal(parseExit(bad), null, bad);
});

test('A24: the Router card shows what claude said and the trust hint, for an early stop and for a running claude', async () => {
  const { routerCard, TRUST_HINT } = await import('../../src/shared/router.ts');
  const stopped = routerCard({ state: 'stopped', at: '2026-12-01T10:00:00Z', code: 1, signal: null, outside: [], problem: 'not trusted.' }, false);
  assert.equal(stopped.badge, 'Could not start');
  assert.equal(stopped.tone, 'missing');
  assert.deepEqual(stopped.buttons, ['start']);
  assert.match(stopped.line, /^The router stopped as it started, at \d\d:\d\d \(exit 1\)\. claude said: not trusted\. /);
  assert.ok(stopped.line.includes(TRUST_HINT));
  const running = routerCard({ state: 'running', since: '2026-12-01T10:00:00Z', session: null, outside: [], problem: 'not trusted' }, false);
  assert.deepEqual([running.badge, running.tone, running.buttons], ['Running, with a problem', 'missing', ['stop']]);
  assert.match(running.line, /^Running since \d\d:\d\d, but claude said: not trusted\. If claude has not run/);
  assert.equal(routerCard({ state: 'running', since: '2026-12-01T10:00:00Z', session: null, outside: [], problem: null }, false).badge, 'Running');
  assert.equal(routerCard({ state: 'stopped', at: '2026-12-01T10:00:00Z', code: 0, signal: null, outside: [], problem: null }, false).badge, 'Stopped');
});

test('A22: the Items line for each state, never "not running" while a router outside the app is listed', async () => {
  const { routerLine, clockOf } = await import('../../src/shared/router.ts');
  const at = '2026-12-01T09:15:00Z';
  const one = [{ pid: 4242, started: 'Tue Dec  1 09:15:00 2026' }];
  const two = [...one, { pid: 4343, started: 'Tue Dec  1 09:20:00 2026' }];
  const notRunning = 'The router is not running: start it on Projects.';
  assert.equal(routerLine(null), null, 'nothing before the first status');
  assert.equal(routerLine({ state: 'not-running', outside: [] }), notRunning);
  assert.equal(routerLine({ state: 'stopped', at, code: 0, signal: null, outside: [] }), notRunning);
  assert.equal(routerLine({ state: 'running', since: at, session: null, outside: [] }), `The router is running since ${clockOf(at)}.`);
  assert.equal(routerLine({ state: 'running', since: at, session: null, outside: [], problem: 'not trusted.' }), `The router is running since ${clockOf(at)}, but claude said: not trusted. See the Router card on Projects.`);
  assert.equal(routerLine({ state: 'lost', since: at, why: 'x', outside: [] }), 'The app cannot reach the router: Reconnect on Projects.');
  assert.equal(routerLine({ state: 'stopped', at, code: 1, signal: null, outside: [], problem: 'not trusted' }), 'The router stopped as it started. claude said: not trusted. See the Router card on Projects.');
  const outside = `Your router runs outside the app (pid 4242, since ${clockOf('Tue Dec  1 09:15:00 2026')}). Its inbox watch is not armed: an answer or a message shows the line to type in its terminal.`;
  assert.equal(routerLine({ state: 'not-running', outside: one }), outside);
  assert.equal(routerLine({ state: 'not-running', outside: one, inbox: false }), outside);
  // E-APPTALK.W3: while its inbox watch listens, answers and messages reach it.
  const armed = `Your router runs outside the app (pid 4242, since ${clockOf('Tue Dec  1 09:15:00 2026')}). Its inbox watch is on: your answers and messages reach it there.`;
  assert.equal(routerLine({ state: 'not-running', outside: one, inbox: true }), armed);
  assert.equal(routerLine({ state: 'stopped', at, code: 0, signal: null, outside: one, inbox: true }), armed);
  assert.equal(routerLine({ state: 'stopped', at, code: 0, signal: null, outside: one, problem: 'x' }), outside, 'a running outside router comes before an old stop');
  assert.match(routerLine({ state: 'not-running', outside: two }) ?? '', /\(pid 4242, since .+, and 1 more\)/);
  for (const outsideList of [[], one, two]) {
    for (const info of [{ state: 'not-running' as const, outside: outsideList }, { state: 'stopped' as const, at, code: 0, signal: null, outside: outsideList }]) {
      const line = routerLine(info) ?? '';
      assert.equal(line === notRunning, outsideList.length === 0, `${JSON.stringify(info)}: ${line}`);
    }
  }
});

test('A23: an answer\'s state in words - sending, sent at a time, not sent with no router, to a router outside the app, and any other refusal', async () => {
  const { deliveryText, clockOf, NOT_SENT_NO_ROUTER } = await import('../../src/shared/router.ts');
  const { outsideWhy } = await import('../../src/main/router/app.ts');
  const { NO_ROUTER } = await import('../../src/shared/live.ts');
  const args = { item: 'plan', action: 'answer', choice: 'Approve' };
  const at = '2026-12-01T14:02:00Z';
  assert.equal(deliveryText({ state: 'sending', answer: 'Approve', args }, NO_ROUTER), 'Sending: Approve…');
  assert.equal(deliveryText({ state: 'sent', at, answer: 'Approve', args }, NO_ROUTER), `Sent at ${clockOf(at)}: Approve.`);
  assert.equal(deliveryText({ state: 'sent', at, answer: 'Change it!', args }, NO_ROUTER), `Sent at ${clockOf(at)}: Change it!`, 'one end mark');
  assert.equal(deliveryText({ state: 'not-sent', answer: 'Approve', args, why: NO_ROUTER, line: null }, NO_ROUTER), NOT_SENT_NO_ROUTER);
  assert.equal(NOT_SENT_NO_ROUTER, 'Not sent: the router is not running. Start it on Projects, then answer again.');
  assert.equal(deliveryText({ state: 'not-sent', answer: 'Approve', args, why: outsideWhy(4242), line: 'Owner (app): plan answer: Approve' }, NO_ROUTER), 'Not sent: your router runs outside the app (pid 4242). Type this line in its terminal:');
  assert.equal(outsideWhy(4242, 3), 'your router runs outside the app (pid 4242, and 2 more)');
  assert.equal(deliveryText({ state: 'not-sent', answer: 'x', args, why: 'that is not one of its choices', line: null }, NO_ROUTER), 'Not sent: that is not one of its choices.');
  // E-APPTALK.W3: through the inbox of a router outside the app: sent there, read by its watch, or refused by it.
  const { notArmedWhy } = await import('../../src/main/router/app.ts');
  assert.equal(deliveryText({ state: 'sent', at, answer: 'Approve', args, inbox: '1764666000000-a-0123abcd.line' }, NO_ROUTER), `Sent at ${clockOf(at)} to your router's inbox: Approve.`);
  assert.equal(deliveryText({ state: 'read', at, answer: 'Approve', args }, NO_ROUTER), `Read by your router at ${clockOf(at)}: Approve.`);
  assert.equal(deliveryText({ state: 'refused', answer: 'Approve', args, why: 'it was written more than 30 minutes ago: send it again' }, NO_ROUTER), "Not read: your router's inbox refused it (it was written more than 30 minutes ago: send it again). Answer again.");
  assert.equal(deliveryText({ state: 'not-sent', answer: 'Approve', args, why: notArmedWhy(4242), line: 'Owner (app): plan answer: Approve' }, NO_ROUTER), 'Not sent: your router runs outside the app (pid 4242) and its inbox watch is not armed. Type this line in its terminal:');
});

// ---- E-APPTALK.W2 (A28): the message builder and the kept messages ----

test('W2: buildMessage gives the one stream-json line "Owner (app): message <id>: <text>"; anything else is refused', async () => {
  const { buildMessage, buildMessageText, messageContent } = await import('../../src/main/router/answer.ts');
  assert.deepEqual(buildMessage({ op: 'message', id: 'm12', text: 'Also look at the slow test run' }), {
    ok: true,
    line: `${JSON.stringify({ type: 'user', message: { role: 'user', content: 'Owner (app): message m12: Also look at the slow test run' } })}\n`,
  });
  assert.equal(messageContent('m1', '-n x'), 'Owner (app): message m1: -n x');
  assert.deepEqual(buildMessageText({ id: 'm1', text: 'é 漢 😀 Owner (app): mine' }), { ok: true, text: 'Owner (app): message m1: é 漢 😀 Owner (app): mine' });
  assert.ok(buildMessageText({ id: 'm1', text: 'x'.repeat(1000) }).ok, '1,000 code points');
  assert.ok(buildMessageText({ id: 'm1', text: '😀'.repeat(1000) }).ok, '1,000 code points, not UTF-16 units');
  const why = 'the message must be 1-1000 visible characters, no control or format character';
  for (const text of ['', '   ', 'x'.repeat(1001), 'two\nlines', 'tab\there', 'bell\u0007', 'c1\u0085', 'bidi‮', 'zw​', '\ud800', 42, null]) {
    assert.deepEqual(buildMessageText({ id: 'm1', text }), { ok: false, why }, JSON.stringify(text));
  }
  for (const id of ['m', 'm0x', 'M1', 'm1234567890', 'x1', '', 1, null]) {
    assert.deepEqual(buildMessageText({ id, text: 'hi' }), { ok: false, why: 'the message id must be ^m[0-9]{1,9}$' }, JSON.stringify(id));
  }
  assert.deepEqual(buildMessageText({ id: 'm1', text: 'hi', item: 'ready' }), { ok: false, why: 'unknown field: item' });
  assert.deepEqual(buildMessageText(null), { ok: false, why: 'the message is not an object' });
  assert.deepEqual(buildMessageText(['m1', 'hi']), { ok: false, why: 'the message is not an object' });
});

test('W2: the kept messages: the next id, the last 50 shown; E-APPHIST.W2: every one kept in the record', async (t) => {
  const { keepLast, MessageStore, nextMessageId, MESSAGES_KEPT } = await import('../../src/main/router/messages.ts');
  const { closeRecords, recordAt } = await import('../../src/main/history/record.ts');
  const { replyMessageIds } = await import('../../src/shared/live.ts');
  t.after(closeRecords);
  const m = (n: number, more: Record<string, unknown> = {}) => ({ id: `m${n}`, at: '2026-12-01T14:00:00Z', text: `t${n}`, sent: null, why: 'x', line: null, answered: null, inbox: null, read: null, refused: null, ...more });
  assert.equal(nextMessageId([]), 'm1');
  assert.equal(nextMessageId([m(3), m(12), m(7)]), 'm13', 'the highest kept, never a reused one');
  assert.equal(MESSAGES_KEPT, 50);
  const many = Array.from({ length: 60 }, (_, i) => m(i + 1));
  assert.deepEqual(keepLast(many).map((x) => x.id), many.slice(10).map((x) => x.id));
  assert.equal(nextMessageId(keepLast(many)), 'm61', 'after a trim the count goes on');
  const dir = tempDir(t, 'messages');
  // The store: add gives the next id, update changes one, answer marks the replied ones once; 0600 in 0700.
  const folder = path.join(dir, 'router', 'abc');
  const store = new MessageStore(folder);
  const [a, b] = await Promise.all([store.add('one', 'T1'), store.add('two', 'T2')]);
  assert.deepEqual([a.id, b.id], ['m1', 'm2'], 'two adds at once never share an id');
  assert.deepEqual(await store.update('m2', { sent: 'T3' }), { ...b, sent: 'T3' });
  assert.equal(await store.update('m9', { sent: 'T3' }), null);
  // The store's times are real ones: a reply answers only at or after its message (review round 1, I1).
  await store.answer(new Map([['m2', 'not a time']]));
  assert.equal(store.list()[1]?.answered, null, 'a time that does not read answers nothing');
  const s2 = new MessageStore(path.join(dir, 'router', 'timed'));
  const [x1, x2] = [await s2.add('one', '2026-12-01T07:00:00.250Z'), await s2.add('two', '2026-12-01T07:10:00Z')];
  const answered = await s2.answer(new Map([[x1.id, '2026-12-01T14:00:00+07:00'], [x2.id, '2026-12-01T14:05:00+07:00'], ['m7', '2026-12-01T14:05:00+07:00']]));
  assert.deepEqual(answered.map((x) => [x.id, x.answered]), [['m1', '2026-12-01T14:00:00+07:00'], ['m2', null]], 'm2\'s reply is older than m2: another message\'s');
  assert.equal((await s2.answer(new Map([['m1', '2026-12-01T14:09:00+07:00']])))[0]?.answered, '2026-12-01T14:00:00+07:00', 'answered once, at its first time');
  // Epic review round 1 (nit): answer takes a lookup asked per kept message inside its one read, under the same rules.
  const s3 = new MessageStore(path.join(dir, 'router', 'lookup'));
  const [y1, y2] = [await s3.add('one', '2026-12-01T07:00:00Z'), await s3.add('two', '2026-12-01T07:10:00Z')];
  const asked: string[] = [];
  const byLookup = await s3.answer((id) => {
    asked.push(id);
    return id === y1.id ? '2026-12-01T14:01:00+07:00' : id === y2.id ? '2026-12-01T14:05:00+07:00' : null;
  });
  assert.deepEqual(byLookup.map((x) => [x.id, x.answered]), [['m1', '2026-12-01T14:01:00+07:00'], ['m2', null]]);
  assert.deepEqual(asked, ['m1', 'm2']);
  asked.length = 0;
  await s3.answer((id) => (asked.push(id), null));
  assert.deepEqual(asked, ['m2'], 'an answered message is never asked again');
  // The next id is above the highest reply the store holds: a lost file never restarts ids under it.
  assert.equal(nextMessageId([], 12), 'm13');
  assert.equal(nextMessageId([m(20)], 12), 'm21');
  assert.equal((await s2.add('three', 'T', 40)).id, 'm41');
  const { statSync } = await import('node:fs');
  assert.equal(statSync(folder).mode & 0o777, 0o700);
  assert.equal(statSync(path.join(folder, 'app.db')).mode & 0o777, 0o600);
  for (let i = 0; i < 55; i++) await store.add(`n${i}`, 'T');
  assert.equal(store.list().length, 50, 'Items shows the last 50');
  assert.equal(store.list().at(-1)?.id, 'm57');
  // Review round 1, I1: a message past the newest 50 whose reply the store holds is marked answered too.
  await store.add('late', '2026-12-01T07:00:00Z');
  for (let i = 0; i < 50; i++) await store.add(`p${i}`, 'T');
  assert.equal(store.list().some((x) => x.id === 'm58'), false, 'm58 is past the shown 50');
  await store.answer((id) => (id === 'm58' ? '2026-12-01T14:05:00+07:00' : null), replyMessageIds(['reply-m58', 'probe-1']));
  assert.equal(recordAt(folder).message('m58')?.answered, '2026-12-01T14:05:00+07:00', 'answered beyond the newest 50');
  assert.deepEqual(replyMessageIds(['reply-m3', 'x', 'reply-mx', 'reply-m12']), ['m3', 'm12']);
  assert.equal(recordAt(folder).messages(1000).length, 108, 'the record keeps every one');
  assert.equal(existsSync(path.join(folder, 'messages.jsonl')), false, 'no messages.jsonl is written');
});
