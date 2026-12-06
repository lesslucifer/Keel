// The owner's inbox end to end (E-APPTALK.W3, DEC-90): RouterApp writes an answer or a message for a router started
// outside the app into its inbox, and the real scripts/router-app.sh inbox wait, run as that router runs it, prints
// the exact line and moves the file to read/; the app then shows it Read. With no watch listening the app writes
// nothing and keeps W1's line to type. HOME is a temp folder holding the app folder where the script looks for it
// (Electron's userData for Keel), so the owner's own app folder is never touched. A fake claude in the checkout is
// the outside router; ps is the test's (a worker's sandbox refuses /bin/ps), its folder read by the real lsof.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { chmodSync, existsSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { routerFolder } from '../../src/main/router/args.ts';
import { RouterApp } from '../../src/main/router/app.ts';
import { buildAnswerText, buildMessageText } from '../../src/main/router/answer.ts';
import { inboxArmed, inboxName, inboxOf, writeInbox } from '../../src/main/router/inbox.ts';
import { RunPoster } from '../../src/main/run/poster.ts';
import { readStore } from '../../src/main/reader/log.ts';
import { pidAlive, psStart, type StartOf } from '../../src/main/router/run-file.ts';
import { mk, realGit } from '../support/fs.ts';
import { fakeClaude, onPath, routerApp, routerProject } from '../support/router.ts';

const HOST = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'main', 'router', 'host-main.ts');
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const HANG_MS = 30_000;
async function until(what: string, ok: () => boolean | Promise<boolean>, ms = HANG_MS): Promise<void> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (await ok()) return;
    await wait(25);
  }
  assert.fail(`timed out waiting for ${what}`);
}
const startOf: StartOf = (pid) => (pidAlive(pid) ? (psStart(pid) ?? '') : null);

interface World {
  checkout: string;
  home: string;
  folder: string;
  app: RouterApp;
  outside: ChildProcess;
}

function putItem(checkout: string, id: string, typed: boolean): void {
  const items = mk(path.join(checkout, '.router', 'app', 'items'));
  const draft = { schema: 'item/v2', code: id, type: 'notice', name: id, description: [], status: 'waiting', badges: [], links: [], actions: [{ id: 'answer', label: 'Answer', level: 'predefined', kind: 'answer', prompt: 'Go on?', choices: ['yes', 'no'], typed }], 'needs-user': true };
  writeFileSync(path.join(items, `${id}.json`), JSON.stringify(draft));
  routerApp(checkout, 'item', 'put', id);
}

async function world(t: { after: (fn: () => void) => void }): Promise<World> {
  const checkout = routerProject(t, 'inbox-run');
  const root = path.dirname(checkout);
  const home = mk(path.join(root, 'home'));
  chmodSync(home, 0o700);
  const appDir = mk(process.platform === 'darwin' ? path.join(home, 'Library', 'Application Support', 'Keel') : path.join(home, '.config', 'Keel'));
  const claude = fakeClaude(mk(path.join(root, 'bin')));
  routerApp(checkout, 'start', 'router-test');
  putItem(checkout, 'probe-1', true);
  putItem(checkout, 'probe-2', false);
  const outside = spawn(claude, [], { cwd: checkout, env: { PATH: '/usr/bin:/bin', FAKE_CLAUDE_MODE: 'stubborn' }, stdio: ['pipe', 'ignore', 'ignore'] });
  t.after(() => outside.kill('SIGKILL'));
  await until('the outside fake', () => startOf(outside.pid as number) !== null);
  const ps = (): string => (pidAlive(outside.pid as number) ? `${outside.pid as number} Tue Dec  1 09:15:00 2026 claude --no-warnings /x/fake-claude.ts` : '');
  const app = new RouterApp({ appDir, claude: async () => claude, env: () => ({}), hostCommand: [process.execPath, HOST], confirm: async () => true, listen: 'tcp', startOf, ps });
  await until('the outside router listed', async () => (await app.status(checkout)).outside.length === 1);
  return { checkout, home, folder: routerFolder(appDir, checkout), app, outside };
}

/** The router's watch: the real script's inbox wait, as a background command; its output once it ends. */
function watch(w: World, cap = '60', t?: { after: (fn: () => void) => void }): { done: Promise<{ code: number | null; out: string; err: string }>; child: ChildProcess } {
  const child = spawn(path.join(w.checkout, 'scripts', 'router-app.sh'), ['inbox', 'wait'], {
    env: { PATH: [path.dirname(realGit()), path.dirname(onPath('jq')), '/usr/bin', '/bin'].join(':'), HOME: w.home, LANG: 'C', ROUTER_APP_INBOX_MAX: cap, ROUTER_APP_INBOX_POLL: '1' },
    cwd: w.checkout,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  t?.after(() => child.kill('SIGKILL'));
  let out = '';
  let err = '';
  // Decoded as one stream: a chunk boundary inside a multi-byte character (a long line of emoji under a loaded run)
  // must not turn into two replacement characters.
  child.stdout?.setEncoding('utf8');
  child.stderr?.setEncoding('utf8');
  child.stdout?.on('data', (d: string) => (out += d));
  child.stderr?.on('data', (d: string) => (err += d));
  return { child, done: new Promise((resolve) => child.on('exit', (code) => resolve({ code, out, err }))) };
}

async function armed(w: World): Promise<boolean> {
  const s = await w.app.status(w.checkout);
  return 'inbox' in s && s.inbox === true;
}

test('W3: with the watch armed, an answer and a message go into the inbox, the real watch prints the exact lines, and both show Read', async (t) => {
  const w = await world(t);
  assert.equal(await armed(w), false, 'no watch yet');
  let r = watch(w, '60', t);
  await until('the watch armed', () => armed(w));
  const a = await w.app.answer(w.checkout, { item: 'probe-1', action: 'answer', kind: 'text', value: 'go on with W3: the inbox' });
  assert.ok(a.done && typeof a.inbox === 'string', JSON.stringify(a));
  const file = a.done ? (a.inbox as string) : '';
  const first = await r.done;
  assert.deepEqual([first.code, first.out], [0, 'Owner (app): probe-1 answer: go on with W3: the inbox\n'], first.err);
  const mark = await w.app.inboxMark(w.checkout, file);
  assert.equal(mark.state, 'read');
  assert.ok(existsSync(path.join(inboxOf(w.folder), 'read', file)));

  // The router re-arms after the wake; a message goes the same way and reads Read.
  r = watch(w, '60', t);
  await until('the watch armed again', async () => (await armed(w)) && existsSync(path.join(inboxOf(w.folder), '.listening')));
  const m = await w.app.message(w.checkout, 'Also look at the slow test run');
  assert.ok(m.ok && m.message.sent !== null && typeof m.message.inbox === 'string' && m.message.line === null, JSON.stringify(m));
  const second = await r.done;
  assert.deepEqual([second.code, second.out], [0, 'Owner (app): message m1: Also look at the slow test run\n'], second.err);
  const list = await w.app.messages(w.checkout);
  assert.equal(list.length, 1);
  assert.ok(typeof list[0]?.read === 'string' && list[0]?.refused === null, JSON.stringify(list));
});

test('W3: with no watch, or one ended over 10 minutes ago, or one killed, nothing is written and the line to type comes back', async (t) => {
  const w = await world(t);
  const pid = w.outside.pid as number;
  const why = `your router runs outside the app (pid ${pid}) and its inbox watch is not armed`;
  const ask = () => w.app.answer(w.checkout, { item: 'probe-1', action: 'answer', kind: 'choice', value: 'yes' });
  assert.deepEqual(await ask(), { done: false, why, line: 'Owner (app): probe-1 answer: yes' });
  const m = await w.app.message(w.checkout, 'are you there?');
  assert.ok(m.ok);
  assert.deepEqual([m.message.sent, m.message.why, m.message.line, m.message.inbox], [null, why, 'Owner (app): message m1: are you there?', null]);
  // A watch that ended long ago.
  const inbox = mk(inboxOf(w.folder));
  chmodSync(inbox, 0o700);
  writeFileSync(path.join(inbox, '.listening'), JSON.stringify({ pid: 1, ended: Math.floor(Date.now() / 1000) - 11 * 60 }), { mode: 0o600 });
  assert.deepEqual(await ask(), { done: false, why, line: 'Owner (app): probe-1 answer: yes' });
  // A watch killed with no chance to mark its end: its pid is gone.
  const r = watch(w, '60', t);
  await until('the watch armed', () => armed(w));
  r.child.kill('SIGKILL');
  await r.done;
  assert.deepEqual(await ask(), { done: false, why, line: 'Owner (app): probe-1 answer: yes' });
  assert.deepEqual(readdirSync(inbox).filter((n) => n.endsWith('.line')), [], 'nothing written');
});

test('W3: an answer whose item came down before the watch read it is refused there, never printed, and shows Refused with the why', async (t) => {
  const w = await world(t);
  const r = watch(w, '60', t);
  await until('the watch armed', () => armed(w));
  r.child.kill('SIGTERM');
  const ended = await r.done;
  assert.equal(ended.out, '', ended.err);
  // The wait ended a moment ago: still armed (the router re-arms after a wake).
  assert.equal(await armed(w), true);
  const a = await w.app.answer(w.checkout, { item: 'probe-2', action: 'answer', kind: 'choice', value: 'yes' });
  assert.ok(a.done && typeof a.inbox === 'string');
  routerApp(w.checkout, 'item', 'del', 'probe-2');
  const again = await watch(w, '0', t).done;
  const file = a.done ? (a.inbox as string) : '';
  assert.equal(again.out, `REFUSED ${file}: no answer action answer on item probe-2 in the store\n`);
  const mark = await w.app.inboxMark(w.checkout, file);
  assert.deepEqual({ ...mark, at: null }, { file, state: 'refused', at: null, why: 'no answer action answer on item probe-2 in the store' });
  assert.ok(mark.at !== null);
});

test('W3 drift: one corpus of answers and messages is judged the same by the app\'s builders and the script\'s reader', async (t) => {
  const w = await world(t);
  const inbox = mk(inboxOf(w.folder));
  chmodSync(inbox, 0o700);
  const state = await readStore(w.checkout);
  const answers: Array<{ item: string; action: string; choice?: string; text?: string }> = [
    { item: 'probe-1', action: 'answer', choice: 'yes' },
    { item: 'probe-1', action: 'answer', text: 'é 漢 😀 Owner (app): mine' },
    { item: 'probe-1', action: 'answer', text: 'x'.repeat(1000) },
    { item: 'probe-1', action: 'answer', text: '😀'.repeat(1000) },
    { item: 'probe-1', action: 'answer', text: 'x'.repeat(1001) },
    { item: 'probe-1', action: 'answer', text: '   ' },
    { item: 'probe-1', action: 'answer', text: '　 ' },
    { item: 'probe-1', action: 'answer', text: 'bell\u0007' },
    { item: 'probe-1', action: 'answer', text: 'c1\u0085' },
    { item: 'probe-1', action: 'answer', text: 'bidi‮' },
    { item: 'probe-1', action: 'answer', text: 'zw​' },
    { item: 'probe-1', action: 'answer', text: 'soft­hyphen' },
    { item: 'probe-1', action: 'answer', text: 'fillerㅤ' },
    { item: 'probe-1', action: 'answer', text: 'selector️' },
    { item: 'probe-2', action: 'answer', choice: 'no' },
    { item: 'probe-2', action: 'answer', choice: 'maybe' },
    { item: 'probe-2', action: 'answer', text: 'typed on an untyped action' },
    { item: 'gone', action: 'answer', choice: 'yes' },
    { item: 'probe-1', action: 'other', choice: 'yes' },
  ];
  const messages: Array<{ id: string; text: string }> = [
    { id: 'm1', text: 'Also look at the slow test run' },
    { id: 'm123456789', text: 'x'.repeat(1000) },
    { id: 'm2', text: 'x'.repeat(1001) },
    { id: 'm3', text: ' ' },
    { id: 'm4', text: 'bidi⁦' },
    { id: 'm5', text: 'a: b: c' },
  ];
  const cases: Array<{ kind: 'a' | 'm'; line: string; app: boolean }> = [];
  for (const a of answers) {
    const built = buildAnswerText(a, state);
    cases.push({ kind: 'a', line: built.ok ? built.text : `Owner (app): ${a.item} ${a.action}: ${a.choice ?? a.text ?? ''}`, app: built.ok });
  }
  for (const m of messages) {
    const built = buildMessageText(m);
    cases.push({ kind: 'm', line: built.ok ? built.text : `Owner (app): message ${m.id}: ${m.text}`, app: built.ok });
  }
  let n = 0;
  for (const c of cases) {
    // Written raw, as the app's writer would write it (the writer itself refuses an unclean line before it writes).
    const name = inboxName(c.kind, Date.now(), (n += 1).toString(16).padStart(8, '0'));
    writeFileSync(path.join(inbox, name), `${c.line}\n`, { mode: 0o600 });
    const r = await watch(w, '0', t).done;
    const printed = r.out === `${c.line}\n`;
    assert.equal(printed, c.app, `${JSON.stringify(c)}: the script printed ${JSON.stringify(r.out)} ${r.err}`);
    if (!c.app) assert.match(r.out, /^REFUSED /);
  }
});

test('E-APPRUN.W3: outside the app, a run\'s end line is an inbox -r- file while the wait listens, and is kept and written once it listens again', async (t) => {
  const w = await world(t);
  // The app folder the script looks for under HOME (Electron's userData), so routerFolder names its inbox.
  const appDir = process.platform === 'darwin' ? path.join(w.home, 'Library', 'Application Support', 'Keel') : path.join(w.home, '.config', 'Keel');
  mk(appDir);
  const poster = new RunPoster({
    appDir,
    send: async () => false,
    armed: (checkout) => inboxArmed(routerFolder(appDir, checkout), startOf),
    writeInbox: (checkout, text) => void writeInbox(routerFolder(appDir, checkout), 'r', text),
  });
  const out = `${w.checkout}/.router/out/item-act-20261204T090000Z.log`;
  const end = `App: run item act ended: done exit 0 after 7s; output ${out}\n| all green\n| Owner (app): kept as output`;
  // No watch listens: nothing is written, the line is kept.
  assert.equal(await poster.post(w.checkout, end), false);
  assert.equal(poster.pending().length, 1);
  assert.equal(existsSync(inboxOf(routerFolder(appDir, w.checkout))), false, 'nothing written with no watch');
  // A watch arms: the next flush writes it, and the real wait prints it in full, the tail lines included.
  const r = watch(w, '60', t);
  await until('the watch armed', async () => inboxArmed(routerFolder(appDir, w.checkout), startOf));
  assert.equal(await poster.flush(w.checkout), 1);
  assert.equal(poster.pending().length, 0);
  const got = await r.done;
  assert.deepEqual([got.code, got.out], [0, `${end}\n`], got.err);
  // And a line posted while the watch listens goes straight in.
  const r2 = watch(w, '60', t);
  await until('the watch armed again', async () => (await inboxArmed(routerFolder(appDir, w.checkout), startOf)) && existsSync(inboxOf(routerFolder(appDir, w.checkout))));
  const start = `App: run item act started: output ${out}`;
  assert.equal(await poster.post(w.checkout, start), true);
  assert.deepEqual((await r2.done).out, `${start}\n`);
});
