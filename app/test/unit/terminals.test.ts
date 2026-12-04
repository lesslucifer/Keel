// E-APPRUN.W3's run terminals (terminal/views.ts), with an injected pty and view: the argv in the checked
// folder, the output teed to the file with its escapes gone, the exit code, the header, the start line after
// its delay and the end line always, the limit's Ctrl-C then kill (timed-out), no key from any frame, one run
// per folder, the close rule, and a lost run posted once at the next start.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { RunTerminals, type RunViewLike } from '../../src/main/terminal/views.ts';
import type { PtyLike } from '../../src/main/terminal/host.ts';
import { TERM_EXIT, TERM_HEAD, TERM_OUTPUT } from '../../src/shared/terminal.ts';
import { recordPath, startRecord, recordText } from '../../src/main/run/end.ts';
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

function world(t: { after: (fn: () => void) => void }) {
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
    spawn: (file, args, o) => {
      const p = new FakePty(file, args, o.cwd, o.env);
      ptys.push(p);
      return p;
    },
    shell: '/bin/zsh',
    env: { PATH: '/usr/bin:/bin' },
    pages: [PAGE],
    makeView: (_title, closed): RunViewLike => {
      const v = { id: next++, sent: [] as Array<[string, unknown]>, destroyed: false, closed };
      views.push(v);
      return { contentsId: v.id, isDestroyed: () => v.destroyed, send: (c, x) => void v.sent.push([c, x]), focus: () => undefined, destroy: () => void (v.destroyed = true) };
    },
    post: (text) => void posted.push(text),
    startAfterMs: 15,
    minuteMs: 20,
    killAfterMs: 20,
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
  assert.deepEqual([p.file, p.args, p.cwd], ['/bin/echo', ['hi'], w.work]);
  assert.equal(p.env.CI, '1');
  assert.equal(p.env.GIT_TERMINAL_PROMPT, '0');
  const view = w.views[0];
  assert.ok(view !== undefined);
  assert.deepEqual(view.sent[0], [TERM_HEAD, { label: '/bin/echo hi', folder: w.work, state: 'running' }]);
  p.say('\u001b[32mok\u001b[0m\r\n');
  const run = w.terms.list('p00000001')[0];
  assert.ok(run?.outputPath !== undefined && existsSync(run.outputPath));
  p.end(0);
  await until(() => w.posted.length > 0);
  assert.equal(readFileSync(run.outputPath, 'utf8'), 'ok\n');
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

test('one run per folder: a second press there shows the running one; another folder runs beside it', (t) => {
  const w = world(t);
  assert.equal(w.start().done, true);
  const again = w.start();
  assert.equal(again.done, false);
  assert.match(again.done === false ? again.why : '', /a run is going here: \/bin\/echo hi/);
  const other = path.join(w.dir, 'wt2');
  mkdirSync(other);
  assert.equal(w.start({ folder: other, item: 'other' }).done, true);
  assert.equal(w.ptys.length, 2);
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
