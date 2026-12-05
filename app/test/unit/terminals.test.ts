// E-APPRUN.W3's run terminals (terminal/views.ts), with an injected pty and view: the argv in the checked
// folder, the output teed to the file with its escapes gone, the exit code, the header, the start line after
// its delay and the end line always, the limit's Ctrl-C then kill (timed-out), no key from any frame, one run
// per folder, the close rule, and a lost run posted once at the next start.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { RunTerminals, type RunViewLike } from '../../src/main/terminal/views.ts';
import type { PtyLike, SpawnPty } from '../../src/main/terminal/host.ts';
import { TERM_EXIT, TERM_HEAD, TERM_OUTPUT } from '../../src/shared/terminal.ts';
import { OUTPUT_CAP, OUTPUT_KEEP, recordPath, startRecord, recordText } from '../../src/main/run/end.ts';
import type { Run } from '../../src/shared/contract.ts';
import { tempDir } from '../support/fs.ts';

const PAGE = 'app://terminal/index.html';
const MAIN_PAGE = 'app://keel/index.html';

class FakePty implements PtyLike {
  written: string[] = [];
  sizes: Array<[number, number]> = [];
  killed: string[] = [];
  readonly file: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env: Record<string, string>;
  private data: Array<(d: string) => void> = [];
  private exit: Array<(c: number | null) => void> = [];
  constructor(file: string, args: readonly string[], cwd: string, env: Record<string, string>) {
    this.file = file;
    this.args = args;
    this.cwd = cwd;
    this.env = env;
  }
  onData(cb: (d: string) => void): void { this.data.push(cb); }
  onExit(cb: (c: number | null) => void): void { this.exit.push(cb); }
  write(d: string): void { this.written.push(d); }
  resize(c: number, r: number): void { this.sizes.push([c, r]); }
  kill(s?: string): void { this.killed.push(s ?? 'SIGTERM'); }
  pause(): void {}
  resume(): void {}
  say(d: string): void { for (const cb of this.data) cb(d); }
  end(code: number): void { for (const cb of this.exit) cb(code); }
}

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
async function until(ok: () => boolean, ms = 3000): Promise<void> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (ok()) return;
    await wait(5);
  }
  assert.fail('timed out');
}

interface WorldOpts {
  post?: (text: string) => void | Promise<unknown>;
  spawn?: SpawnPty;
  now?: () => Date;
}

function world(t: { after: (fn: () => void) => void }, opts: WorldOpts = {}) {
  const dir = tempDir(t, 'runs');
  const main = path.join(dir, 'main');
  mkdirSync(path.join(main, '.router', 'out'), { recursive: true, mode: 0o700 });
  const work = path.join(dir, 'wt');
  mkdirSync(work, { recursive: true });
  const ptys: FakePty[] = [];
  const views: Array<{ id: number; sent: Array<[string, unknown]>; destroyed: boolean; closed: () => void }> = [];
  const posted: string[] = [];
  let next = 50;
  const terms = new RunTerminals({
    spawn: opts.spawn ?? ((file, args, o) => {
      const p = new FakePty(file, args, o.cwd, o.env);
      ptys.push(p);
      return p;
    }),
    shell: '/bin/zsh',
    env: { PATH: '/usr/bin:/bin' },
    pages: [PAGE],
    makeView: (_title, closed): RunViewLike => {
      const v = { id: next++, sent: [] as Array<[string, unknown]>, destroyed: false, closed };
      views.push(v);
      return { contentsId: v.id, isDestroyed: () => v.destroyed, send: (c, x) => void v.sent.push([c, x]), focus: () => undefined, destroy: () => void (v.destroyed = true) };
    },
    post: (text) => (opts.post === undefined ? void posted.push(text) : opts.post(text)),
    startAfterMs: 15,
    minuteMs: 20,
    killAfterMs: 20,
    ...(opts.now === undefined ? {} : { now: opts.now }),
  });
  const from = (id: number, url = PAGE) => ({ sender: { id }, senderFrame: { url, parent: null } });
  const start = (over: Record<string, unknown> = {}) => terms.start({ project: 'p00000001', main, item: 'item', action: 'act', kind: 'keel', label: 'Run keel check', folder: work, program: '/bin/echo', args: ['hi'], limitMin: 30, ...over });
  return { dir, main, work, ptys, views, posted, terms, from, start };
}

test('a run starts the argv in its folder, tees its output to the file with escapes gone, and ends done with its exit code and end line', async (t) => {
  const w = world(t);
  const r = w.start();
  assert.equal(r.done, true);
  const p = w.ptys[0];
  assert.ok(p !== undefined);
  // Input is closed: a fixed sh wrapper re-execs the program with stdin from /dev/null (finding 5). The command
  // carries no output redirect and no tee: the app writes the log itself (E-RUNFIX.W5's owner feedback).
  assert.deepEqual([p.file, p.args, p.cwd], ['/bin/sh', ['-c', 'exec "$0" "$@" < /dev/null', '/bin/echo', 'hi'], w.work]);
  assert.ok(!/[>|]/.test(p.args.join(' ')), `the command redirects or tees: ${p.args.join(' ')}`);
  assert.equal(p.env.CI, '1');
  assert.equal(p.env.GIT_TERMINAL_PROMPT, '0');
  const view = w.views[0];
  assert.ok(view !== undefined);
  assert.deepEqual(view.sent[0], [TERM_HEAD, { label: '/bin/echo hi', folder: w.work, state: 'running' }]);
  p.say('\u001b[32mok\u001b[0m\r\n');
  const run = w.terms.list('p00000001')[0];
  assert.ok(run?.outputPath !== undefined && existsSync(run.outputPath));
  // An open run's view is up: run.get marks it dockable (E-RUNFIX.W5).
  assert.equal(run?.view, true);
  p.end(0);
  await until(() => w.posted.length > 0);
  assert.equal(readFileSync(run.outputPath, 'utf8'), 'ok\n');
  // A finished run leaves no shell running: the pty is hung up as its run ends (E-RUNFIX.W5's owner feedback).
  assert.ok(p.killed.includes('SIGHUP'), 'the run\'s shell outlived its run');
  // And no terminal is left to close: its view is destroyed, and the run leaves the open set (its tab goes with
  // the view; the item keeps its one line of end state).
  assert.equal(view.destroyed, true);
  assert.deepEqual(w.terms.list().map((x) => [x.item, x.state, x.view]), [['item', 'done', false]]);
  const [end] = w.posted;
  assert.ok(end !== undefined);
  assert.match(end, /^App: run item act ended: done exit 0 after \d+s; output .*\.router\/out\/item-act-.*\.log\n\| ok$/);
  // A run that ended within its delay sends its end only: no start line.
  assert.equal(w.posted.filter((l) => l.includes('started:')).length, 0);
  // The record beside the file has its end.
  const rec = JSON.parse(readFileSync(recordPath(run.outputPath), 'utf8')) as Record<string, unknown>;
  assert.deepEqual([rec.item, rec.action, rec.kind, rec.state, rec.code], ['item', 'act', 'keel', 'done', 0]);
  assert.deepEqual(w.terms.list().map((x) => x.state), ['done']);
});

test('a finished run leaves the open set: its view is destroyed and its run reports view false, while another item\'s run stays open', async (t) => {
  const w = world(t);
  assert.equal(w.start({ item: 'a' }).done, true);
  assert.equal(w.start({ item: 'b' }).done, true);
  const [pa, pb] = w.ptys;
  assert.ok(pa !== undefined && pb !== undefined);
  assert.deepEqual([...w.terms.list()].sort((x, y) => (x.item < y.item ? -1 : 1)).map((x) => [x.item, x.state, x.view]), [['a', 'running', true], ['b', 'running', true]]);
  const aView = w.views[0];
  const bView = w.views[1];
  assert.ok(aView !== undefined && bView !== undefined);
  pa.end(0);
  await until(() => w.terms.list().some((x) => x.item === 'a' && x.state === 'done'));
  assert.equal(aView.destroyed, true, 'the finished run\'s view stayed up');
  assert.equal(bView.destroyed, false, 'the other running run\'s view was closed with it');
  // The window's runs keep the finished run's end state (the item's one line) with no open view, and only the
  // running run is dockable.
  assert.deepEqual([...w.terms.list()].sort((x, y) => (x.item < y.item ? -1 : 1)).map((x) => [x.item, x.state, x.view]), [['a', 'done', false], ['b', 'running', true]]);
  pb.end(0);
  await until(() => w.terms.list().every((x) => x.state === 'done'));
});

test('a run past five seconds sends its start line first; a run past its limit is Ctrl-C\'d, then killed, and ends timed-out', async (t) => {
  const w = world(t);
  const r = w.start({ item: 'slow', limitMin: 1 });
  assert.equal(r.done, true);
  const p = w.ptys[0];
  assert.ok(p !== undefined);
  await until(() => w.posted.some((l) => l.endsWith('started: output ' + (w.terms.list()[0]?.outputPath ?? ''))));
  assert.ok(w.posted[0]?.startsWith('App: run slow act started: output '));
  // Ignore the Ctrl-C: the kill comes 20 ms later (a real run gets 10 s).
  await until(() => p.killed.includes('SIGINT'), 2000);
  assert.ok(!p.killed.includes('SIGKILL'), 'killed before the grace');
  await until(() => p.killed.includes('SIGKILL'), 2000);
  p.end(130);
  await until(() => w.posted.some((l) => l.includes('ended: timed-out')));
  const end = w.posted.find((l) => l.includes('ended: timed-out'));
  assert.ok(end !== undefined && end.includes('exit 130'), end);
});

test('a run terminal takes no keys from any frame; its size goes to its own pty; the main window is refused', (t) => {
  const w = world(t);
  assert.equal(w.start().done, true);
  const v = w.views[0];
  assert.ok(v !== undefined);
  const p = w.ptys[0];
  assert.ok(p !== undefined);
  assert.equal(w.terms.input(w.from(v.id), 'rm -rf ~\r'), false);
  assert.equal(w.terms.input(w.from(1, MAIN_PAGE), 'x'), false);
  assert.equal(w.terms.size(w.from(v.id), { cols: 100, rows: 30 }), true);
  assert.deepEqual(p.sizes, [[100, 30]]);
  assert.equal(w.terms.size(w.from(1, MAIN_PAGE), { cols: 100, rows: 30 }), false);
  assert.equal(w.terms.size(w.from(v.id), { cols: 0, rows: 30 }), false);
  assert.deepEqual(p.written, []);
});

test('one run per item: a second press on it shows the running one, while another item runs beside it in the same folder', (t) => {
  const w = world(t);
  assert.equal(w.start().done, true);
  const again = w.start();
  assert.equal(again.done, false);
  assert.match(again.done === false ? again.why : '', /a run from this item is going: \/bin\/echo hi/);
  // E-RUNFIX.W5's owner feedback: the lock is per item, never per folder.
  assert.equal(w.start({ item: 'other' }).done, true);
  assert.equal(w.ptys.length, 2);
  assert.equal(w.terms.runningOn('p00000001', 'item')?.state, 'running');
  assert.ok(w.terms.runningIn(w.work) !== null);
});

test('the close rule: a run whose item left the store, or past the newest ten ended in its project, loses its view; the file stays', async (t) => {
  const w = world(t);
  const codes: string[] = [];
  // Twelve ended runs in twelve folders (side by side), each kept open: past ten, the oldest two go.
  for (let i = 0; i < 12; i++) {
    const folder = path.join(w.dir, `f${i}`);
    mkdirSync(folder);
    assert.equal(w.start({ item: `i${i}`, action: `a${i}`, folder }).done, true);
    w.ptys.at(-1)?.end(0);
    codes.push(`i${i}`);
    await until(() => w.terms.list().filter((r) => r.state === 'done').length === i + 1);
  }
  assert.equal(w.terms.count(), 12);
  w.terms.prune(codes);
  assert.equal(w.terms.count(), 10);
  // The newest ten survived; the two oldest are gone.
  const left = w.terms.list().map((r) => r.item);
  assert.deepEqual(left.sort(), codes.slice(2).sort());
  // A run whose item left the store goes too.
  w.terms.prune([]);
  assert.equal(w.terms.count(), 0);
  // Their output files stay: every run wrote one.
  const out = path.join(w.main, '.router', 'out');
  assert.equal(readdirSync(out).filter((n) => n.endsWith('.log')).length, 12);
  assert.ok(readdirSync(out).some((n) => n.startsWith('i11-a11-')));
});

test('a record with no end whose pid is gone posts its lost line once at the next start; the output kept is its tail', (t) => {
  const w = world(t);
  const out = path.join(w.main, '.router', 'out', 'old-act-20261204T090000Z.log');
  writeFileSync(out, 'kept words\n', { mode: 0o600 });
  const rec = startRecord({ item: 'old', action: 'act', kind: 'keel', folder: w.work, started: new Date('2026-12-04T09:00:00Z'), pid: 999_999 });
  writeFileSync(recordPath(out), recordText(rec), { mode: 0o600 });
  assert.equal(w.terms.recoverLost(w.main), 1);
  assert.equal(w.terms.recoverLost(w.main), 0, 'never twice');
  const line = w.posted.find((l) => l.includes('ended: lost'));
  assert.ok(line !== undefined);
  assert.match(line, /ended: lost exit none after \d+s; output .*old-act-.*\.log\n\| kept words$/);
  assert.equal((JSON.parse(readFileSync(recordPath(out), 'utf8')) as Record<string, unknown>).lostSent, true);
  assert.equal(TERM_EXIT, 'keel:term-exit');
  assert.equal(TERM_OUTPUT, 'keel:term-out');
});

test('closing a live run\'s view still ends it: SIGHUP, the end line posts, onEnd hears it, the record is not left running', async (t) => {
  const w = world(t);
  const ended: Run[] = [];
  const r = w.start({ item: 'closer', onEnd: (x: Run) => ended.push(x) });
  assert.equal(r.done, true);
  const out = r.run?.outputPath as string;
  const p = w.ptys[0] as FakePty;
  const v = w.views[0] as { id: number };
  w.terms.close(v.id);
  assert.deepEqual(p.killed, ['SIGHUP']);
  assert.equal(w.terms.list().length, 0, 'its view is gone');
  // Its run holds its item until the pty ends: no second run starts from it (finding 4; E-RUNFIX.W5's per-item lock).
  assert.ok(w.terms.runningIn(w.work) !== null);
  assert.equal(w.start({ item: 'closer' }).done, false);
  p.say('half done\n');
  p.end(0);
  await until(() => ended.length === 1);
  // The owner closed it, so its end is stopped (the state closed wins over the exit code).
  assert.equal(ended[0]?.state, 'stopped');
  const end = w.posted.find((l) => l.includes('ended: stopped'));
  assert.ok(end !== undefined && end.includes('| half done'), end);
  const rec = JSON.parse(readFileSync(recordPath(out), 'utf8')) as Record<string, unknown>;
  assert.deepEqual([rec.state, rec.code], ['stopped', 0]);
  assert.equal(w.terms.runningIn(w.work), null);
});

test('a closed run whose pty ignores SIGHUP and SIGKILL still ends (stopped) rather than staying running for ever', async (t) => {
  const w = world(t);
  const ended: Run[] = [];
  const r = w.start({ item: 'stubborn', onEnd: (x: Run) => ended.push(x) });
  const p = w.ptys[0] as FakePty;
  w.terms.close(w.views[0]?.id ?? -1);
  await until(() => p.killed.includes('SIGKILL'));
  // No exit event ever comes from this pty; the fallback completes the record.
  await until(() => ended.length === 1);
  assert.equal(ended[0]?.state, 'stopped');
  assert.ok(w.posted.some((l) => l.includes('ended: stopped')));
  assert.equal(w.terms.running(), false);
  assert.equal(w.terms.runningIn(w.work), null);
  assert.ok(r.done);
});

test('an end line\'s post is awaited: whenIdle waits for it, and the record says sent once it lands', async (t) => {
  let release!: () => void;
  const gate = new Promise<boolean>((res) => (release = () => res(true)));
  const w = world(t, { post: () => gate });
  const r = w.start({ item: 'awaited' });
  const out = r.run?.outputPath as string;
  w.ptys[0]?.end(0);
  await wait(10);
  let settled = false;
  const idle = w.terms.whenIdle(1_000).then(() => {
    settled = true;
  });
  await wait(40);
  assert.equal(settled, false, 'whenIdle waits for the post to settle');
  release();
  await idle;
  await wait(10);
  assert.equal(settled, true);
  const rec = JSON.parse(readFileSync(recordPath(out), 'utf8')) as Record<string, unknown>;
  assert.deepEqual([rec.state, rec.sent], ['done', true]);
});

test('the output file is kept to its bound while the run writes, not only at its end', (t) => {
  const w = world(t);
  const r = w.start();
  const out = r.run?.outputPath as string;
  assert.ok(existsSync(out));
  // One chunk past 2× the cap: onData writes it, then cuts the file at once.
  (w.ptys[0] as FakePty).say('x'.repeat(2 * OUTPUT_CAP + 4_096));
  const size = statSync(out).size;
  assert.ok(size <= OUTPUT_CAP + 200, `the file grew to ${String(size)} bytes`);
  assert.ok(readFileSync(out, 'utf8').startsWith('[... '));
});

test('two runs in one second never share an output file: the second takes a suffix', async (t) => {
  const at = new Date('2026-12-04T09:08:07Z');
  const w = world(t, { now: () => at });
  const a = path.join(w.dir, 'a');
  const b = path.join(w.dir, 'b');
  mkdirSync(a);
  mkdirSync(b);
  const r1 = w.start({ folder: a });
  // One run per item: the same item's second run starts once the first ended, in the same second.
  (w.ptys[0] as FakePty).end(0);
  await until(() => w.terms.list()[0]?.state === 'done');
  const r2 = w.start({ folder: b });
  const p1 = r1.run?.outputPath as string;
  const p2 = r2.run?.outputPath as string;
  assert.notEqual(p1, p2);
  assert.ok(existsSync(p1) && existsSync(p2));
  assert.equal(p2, p1.replace(/\.log$/, '-2.log'));
});

test('a run whose pty does not start ends not-started, posts it and reaches its onEnd', async (t) => {
  const w = world(t, {
    spawn: () => {
      throw new Error('no pty here');
    },
  });
  const ended: Run[] = [];
  const r = w.start({ item: 'nostart', onEnd: (x: Run) => ended.push(x) });
  assert.equal(r.done, true);
  await until(() => ended.length === 1);
  assert.equal(ended[0]?.state, 'not-started');
  assert.ok(w.posted.some((l) => l.includes('ended: not-started')));
});

test('recoverLostEvery posts the lost line of every project, not the first alone', (t) => {
  const w = world(t);
  const second = path.join(w.dir, 'main2');
  mkdirSync(path.join(second, '.router', 'out'), { recursive: true, mode: 0o700 });
  for (const [main, item] of [[w.main, 'one'], [second, 'two']] as const) {
    const out = path.join(main, '.router', 'out', `${item}-act-20261204T090000Z.log`);
    writeFileSync(out, 'kept\n', { mode: 0o600 });
    const rec = startRecord({ item, action: 'act', kind: 'keel', folder: w.work, started: new Date('2026-12-04T09:00:00Z'), pid: 999_999 });
    writeFileSync(recordPath(out), recordText(rec), { mode: 0o600 });
  }
  assert.equal(w.terms.recoverLostEvery([w.main, second]), 2);
  assert.deepEqual(w.posted.filter((l) => l.includes('ended: lost')).map((l) => l.split(' ')[2]).sort(), ['one', 'two']);
});

test('the output files kept: the oldest by time go first, never a live run\'s file or a record with no end yet (epic review round 1, views.ts:327)', (t) => {
  const w = world(t);
  const out = path.join(w.main, '.router', 'out');
  // A live run whose name sorts first.
  const live = w.start({ item: 'aaa' });
  const liveOut = live.run?.outputPath as string;
  // A record with no end (a run lost to a crash, not yet posted), its name sorting early and its file the oldest.
  const lost = path.join(out, 'aab-act-20200101T000000Z.log');
  writeFileSync(lost, 'lost words\n');
  writeFileSync(recordPath(lost), recordText(startRecord({ item: 'aab', action: 'act', kind: 'keel', folder: w.work, started: new Date('2020-01-01T00:00:00Z'), pid: 999_999 })));
  utimesSync(lost, new Date('2020-01-01T00:00:00Z'), new Date('2020-01-01T00:00:00Z'));
  // Ended, posted runs, oldest first by time while their names sort the other way.
  const ended = (n: number) => path.join(out, `zz${String(200 - n).padStart(3, '0')}-act-20261204T000000Z.log`);
  for (let n = 0; n < OUTPUT_KEEP + 10; n++) {
    const f = ended(n);
    writeFileSync(f, `run ${String(n)}\n`);
    const r = startRecord({ item: 'zz', action: 'act', kind: 'keel', folder: w.work, started: new Date('2026-12-04T00:00:00Z'), pid: 999_999 });
    writeFileSync(recordPath(f), recordText({ ...r, ended: '2026-12-04T00:00:01.000Z', state: 'done', code: 0, seconds: 1, sent: true }));
    const at = new Date(Date.parse('2026-12-01T00:00:00Z') + n * 60_000);
    utimesSync(f, at, at);
  }
  const other = path.join(w.dir, 'other');
  mkdirSync(other);
  assert.equal(w.start({ folder: other, item: 'bbb' }).done, true);
  const logs = readdirSync(out).filter((n) => n.endsWith('.log'));
  assert.ok(existsSync(liveOut) && existsSync(recordPath(liveOut)), 'the live run keeps its file and record');
  assert.ok(existsSync(lost) && existsSync(recordPath(lost)), 'the record with no end keeps its file');
  assert.equal(logs.length, OUTPUT_KEEP);
  // 112 files before the new one: the 13 oldest ended ones went, with their records; the 14th stays.
  for (let n = 0; n < 13; n++) assert.ok(!existsSync(ended(n)) && !existsSync(recordPath(ended(n))), `ended ${String(n)} went`);
  assert.ok(existsSync(ended(13)));
});

test('the bound cuts by bytes as written: the cut line counts every byte left out across cuts, and an end past the cap cuts once more (epic review round 1, views.ts:474 and :409)', async (t) => {
  const w = world(t);
  const out = w.start().run?.outputPath as string;
  const p = w.ptys[0] as FakePty;
  // First cut: past 2× the cap, the file keeps its last OUTPUT_CAP bytes.
  p.say('a'.repeat(2 * OUTPUT_CAP + 4_096));
  // Second cut: the earlier cut line is not output, and the count goes on from the first cut's.
  p.say('b'.repeat(OUTPUT_CAP + 10));
  const [first, ...rest] = readFileSync(out, 'utf8').split('\n');
  assert.equal(first, `[... ${String(2 * OUTPUT_CAP + 4_106)} earlier bytes left out]`);
  assert.equal(rest.join('\n'), 'b'.repeat(OUTPUT_CAP));
  // An end past the cap but under the running bound: cut at the end, the count still whole.
  p.say('c'.repeat(100));
  p.end(0);
  await until(() => w.posted.length > 0);
  const [head, ...body] = readFileSync(out, 'utf8').split('\n');
  assert.equal(head, `[... ${String(2 * OUTPUT_CAP + 4_206)} earlier bytes left out]`);
  assert.equal(body.join('\n'), `${'b'.repeat(OUTPUT_CAP - 100)}${'c'.repeat(100)}`);
});
