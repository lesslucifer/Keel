// E-APPSIGN.W4, the app's terminal and its links at their boundary, with an injected pty (keel check
// installs nothing native; the real node-pty is proven by the epic test and the live check). The host's
// sender rule (only a terminal window's own main frame on the terminal page reaches its own shell; the
// main window never does), the folder rule (a real folder; an item's from git worktree list in a real
// repo), the hand-off line typed and never followed by Return, and the link rule on a real app folder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { TerminalHost, type PtyLike, type TermViewLike } from '../../src/main/terminal/host.ts';
import { openClicked, pageRoots } from '../../src/main/terminal/links.ts';
import { terminalFolder } from '../../src/main/run/run.ts';
import { TERM_EXIT, TERM_HIGH_WATER, TERM_LOW_WATER, TERM_OUTPUT } from '../../src/shared/terminal.ts';
import type { Item } from '../../src/shared/contract.ts';
import { mk, realGit, sh, tempDir } from '../support/fs.ts';

const PAGE = 'app://terminal/index.html';
const MAIN_PAGE = 'app://keel/index.html';
const MAIN_ID = 1;

class FakePty implements PtyLike {
  written: string[] = [];
  sizes: Array<[number, number]> = [];
  killed: string[] = [];
  pauses: string[] = [];
  private data: Array<(d: string) => void> = [];
  private exit: Array<(c: number | null) => void> = [];
  readonly file: string;
  readonly args: readonly string[];
  readonly cwd: string;
  constructor(file: string, args: readonly string[], cwd: string) {
    this.file = file;
    this.args = args;
    this.cwd = cwd;
  }
  onData(cb: (d: string) => void): void { this.data.push(cb); }
  onExit(cb: (c: number | null) => void): void { this.exit.push(cb); }
  write(d: string): void { this.written.push(d); }
  resize(c: number, r: number): void { this.sizes.push([c, r]); }
  kill(s?: string): void { this.killed.push(s ?? 'SIGTERM'); }
  pause(): void { this.pauses.push('pause'); }
  resume(): void { this.pauses.push('resume'); }
  say(d: string): void { for (const cb of this.data) cb(d); }
  end(code: number): void { for (const cb of this.exit) cb(code); }
}

function world() {
  const ptys: FakePty[] = [];
  const views: Array<{ id: number; sent: Array<[string, unknown]>; closed: () => void; destroyed: boolean; focused: number }> = [];
  let next = 10;
  const host = new TerminalHost({
    spawn: (file, args, o) => {
      const p = new FakePty(file, args, o.cwd);
      p.sizes.push([o.cols, o.rows]);
      ptys.push(p);
      return p;
    },
    shell: '/bin/zsh',
    env: { PATH: '/usr/bin:/bin', TERM: 'xterm-256color' },
    pages: [PAGE],
    makeView: (_title, closed): TermViewLike => {
      const v = { id: next++, sent: [] as Array<[string, unknown]>, closed, destroyed: false, focused: 0 };
      views.push(v);
      return {
        contentsId: v.id,
        isDestroyed: () => v.destroyed,
        send: (c, x) => void v.sent.push([c, x]),
        focus: () => void (v.focused += 1),
        destroy: () => {
          v.destroyed = true;
          v.closed();
        },
      };
    },
  });
  const from = (id: number, url = PAGE, parent: unknown = null) => ({ sender: { id }, senderFrame: { url, parent } });
  return { host, ptys, views, from };
}

test('the main window, another window, a subframe or another page never reach a shell; a terminal window reaches its own shell only', async (t) => {
  const dir = tempDir(t, 'term-sender');
  const w = world();
  assert.deepEqual(await w.host.open(dir), { done: true, tab: 10 });
  assert.deepEqual(await w.host.open(dir), { done: true, tab: 11 });
  const [a, b] = w.views;
  assert.ok(a !== undefined && b !== undefined);
  // Before its size, no shell: input goes nowhere.
  assert.equal(w.host.input(w.from(a.id), 'ls\r'), false);
  assert.equal(w.host.size(w.from(a.id), { cols: 80, rows: 24 }), true);
  assert.equal(w.host.size(w.from(b.id), { cols: 100, rows: 30 }), true);
  const [pa, pb] = w.ptys;
  assert.ok(pa !== undefined && pb !== undefined);
  assert.deepEqual([pa.file, pa.args, pa.cwd], ['/bin/zsh', ['-l'], dir]);
  // The main window, on its own page, is never a terminal's sender: nothing written, no size, no link.
  assert.equal(w.host.input(w.from(MAIN_ID, MAIN_PAGE), 'rm -rf ~\r'), false);
  assert.equal(w.host.input(w.from(MAIN_ID, PAGE), 'rm -rf ~\r'), false);
  assert.equal(w.host.size(w.from(MAIN_ID, MAIN_PAGE), { cols: 10, rows: 10 }), false);
  assert.equal(w.host.allowed(w.from(MAIN_ID, MAIN_PAGE)), false);
  // A terminal window's subframe, or its frame on another page, is refused too.
  assert.equal(w.host.input(w.from(a.id, PAGE, {}), 'x'), false);
  assert.equal(w.host.input(w.from(a.id, 'https://evil.example/'), 'x'), false);
  assert.equal(w.host.input({ sender: { id: a.id }, senderFrame: null }, 'x'), false);
  // Values: a string within the cap only.
  assert.equal(w.host.input(w.from(a.id), { toString: () => 'x' }), false);
  assert.equal(w.host.input(w.from(a.id), ''), false);
  assert.equal(w.host.input(w.from(a.id), 'x'.repeat(65_537)), false);
  assert.deepEqual([pa.written, pb.written], [[], []]);
  // Each window's keystrokes reach its own shell, and no other.
  assert.equal(w.host.input(w.from(a.id), 'echo a\r'), true);
  assert.equal(w.host.input(w.from(b.id), 'echo b\r'), true);
  assert.deepEqual([pa.written, pb.written], [['echo a\r'], ['echo b\r']]);
  // Output goes to its own window only.
  pa.say('a-out');
  assert.deepEqual(a.sent, [[TERM_OUTPUT, 'a-out']]);
  assert.deepEqual(b.sent, []);
  // Size bounds; a later size resizes.
  assert.equal(w.host.size(w.from(a.id), { cols: 0, rows: 24 }), false);
  assert.equal(w.host.size(w.from(a.id), { cols: 80.5, rows: 24 }), false);
  assert.equal(w.host.size(w.from(a.id), { cols: 120, rows: 40 }), true);
  assert.deepEqual(pa.sizes, [[80, 24], [120, 40]]);
});

test("a button's hand-off line is typed once the shell first speaks, with no Return; it runs only on the owner's own Return", async (t) => {
  const dir = tempDir(t, 'term-handoff');
  const w = world();
  const line = `keel mr confirm wu 0123456789abcdef0123456789abcdef01234567 --as vuluu --target epic/E-X --report docs/work/x.html`;
  assert.deepEqual(await w.host.open(dir, line), { done: true, tab: 10 });
  const win = w.views[0];
  assert.ok(win !== undefined);
  w.host.size(w.from(win.id), { cols: 80, rows: 24 });
  const p = w.ptys[0];
  assert.ok(p !== undefined);
  assert.deepEqual(p.written, []);
  p.say('% ');
  p.say('more');
  assert.deepEqual(p.written, [line]);
  assert.ok(!p.written.join('').includes('\r') && !p.written.join('').includes('\n'));
  // His Return, from his window, runs it.
  assert.equal(w.host.input(w.from(win.id), '\r'), true);
  assert.deepEqual(p.written, [line, '\r']);
  // A line with a control character, empty or too long is never typed.
  for (const bad of ['echo a\recho b', 'x\n', '', 'x'.repeat(8001), 'a\u001b[200~b']) {
    const r = await w.host.open(dir, bad);
    assert.equal(r.done, false, JSON.stringify(bad));
  }
  assert.equal(w.views.length, 1);
});

test("a router item's command is typed and never followed by Return: not after a banner, an rc file's question or a prompt (the owner's ruling of 2026-11-30; round 1, host.ts:252)", async (t) => {
  const dir = tempDir(t, 'term-router-no-return');
  const w = world();
  const line = 'keel check';
  assert.deepEqual(await w.host.open(dir, line), { done: true, tab: 10 });
  const win = w.views[0];
  assert.ok(win !== undefined);
  w.host.size(w.from(win.id), { cols: 80, rows: 24 });
  const p = w.ptys[0];
  assert.ok(p !== undefined);
  p.say('Last login: today\r\n');
  assert.deepEqual(p.written, [line], 'typed once on the first output');
  // An rc file's question, then a long quiet (a shell blocked on read): still no Return.
  p.say('Update now? [y/N] ');
  await new Promise((r) => setTimeout(r, 600));
  p.say('% ');
  await new Promise((r) => setTimeout(r, 600));
  assert.deepEqual(p.written, [line]);
  assert.ok(!p.written.join('').includes('\r') && !p.written.join('').includes('\n'));
  // The open call has no way to ask for Return.
  assert.equal(w.host.open.length, 1);
});

test('E-APPBUILD.W7: a tab per shell and Attach in the order they opened; Close hangs up and destroys its view; a second Attach shows its tab and types nothing; focus moves into a view', async (t) => {
  const dir = tempDir(t, 'term-tabs');
  const w = world();
  assert.deepEqual(await w.host.open(dir), { done: true, tab: 10 });
  assert.deepEqual(await w.host.open(dir), { done: true, tab: 11 });
  assert.deepEqual(await w.host.open(dir, 'claude attach d4b28810', { kind: 'attach', worker: 'e-appwork-w2' }), { done: true, tab: 12 });
  const list = w.host.list();
  assert.deepEqual(list.map((x) => [x.tab, x.kind, x.ended]), [[10, 'shell', false], [11, 'shell', false], [12, 'attach', false]]);
  assert.match(list[0]?.label ?? '', /^Shell keel-app-term-tabs-/);
  assert.equal(list[1]?.label, `${list[0]?.label as string} 2`, 'a second shell in the same folder is numbered');
  assert.equal(list[2]?.label, 'Attach e-appwork-w2');
  // Attach on the same worker again shows that tab and types nothing: no view, no line.
  assert.deepEqual(await w.host.open(dir, 'claude attach d4b28810', { kind: 'attach', worker: 'e-appwork-w2' }), { done: true, tab: 12, reused: true });
  assert.equal(w.views.length, 3);
  // Focus moves into the tab's view; a gone tab has none.
  assert.equal(w.host.focus(12), true);
  assert.equal(w.views[2]?.focused, 1);
  assert.equal(w.host.focus(99), false);
  // A shell's Close hangs up its shell and destroys its view; the other tabs stay.
  w.host.size(w.from(10), { cols: 80, rows: 24 });
  const p = w.ptys[0] as FakePty;
  assert.deepEqual(w.host.close(10), { done: true });
  assert.deepEqual(p.killed, ['SIGHUP']);
  assert.equal(w.views[0]?.destroyed, true);
  assert.deepEqual(w.host.list().map((x) => x.tab), [11, 12]);
  assert.deepEqual(w.host.close(99), { done: false, why: 'that terminal is not open' });
});

test('a terminal opens only in a real folder; its shell ends with its view, and the view says when the shell ended', async (t) => {
  const dir = tempDir(t, 'term-folder');
  const file = path.join(dir, 'f');
  writeFileSync(file, '');
  const w = world();
  for (const bad of ['relative/x', path.join(dir, 'missing'), file, `${dir}/\u0007`]) {
    const r = await w.host.open(bad);
    assert.equal(r.done, false, bad);
  }
  assert.equal(w.views.length, 0);
  await w.host.open(dir);
  await w.host.open(dir);
  const [a, b] = w.views;
  assert.ok(a !== undefined && b !== undefined);
  w.host.size(w.from(a.id), { cols: 80, rows: 24 });
  w.host.size(w.from(b.id), { cols: 80, rows: 24 });
  const [pa, pb] = w.ptys;
  assert.ok(pa !== undefined && pb !== undefined);
  pb.end(3);
  assert.deepEqual(b.sent, [[TERM_EXIT, 3]]);
  assert.equal(w.host.input(w.from(b.id), 'x'), false);
  a.closed();
  assert.deepEqual(pa.killed, ['SIGHUP']);
  assert.equal(w.host.input(w.from(a.id), 'x'), false);
  assert.equal(w.host.count(), 1);
  w.host.closeAll();
  assert.deepEqual(pb.killed, []);
  assert.equal(w.host.count(), 0);
});

test("a spawn that throws (no native build) says so in its window and starts nothing", async (t) => {
  const dir = tempDir(t, 'term-throw');
  const sent: Array<[string, unknown]> = [];
  const host = new TerminalHost({
    spawn: () => { throw new Error('posix_spawnp failed.'); },
    shell: '/bin/zsh', env: {}, pages: [PAGE],
    makeView: () => ({ contentsId: 5, isDestroyed: () => false, send: (c, v) => void sent.push([c, v]), focus: () => undefined, destroy: () => undefined }),
  });
  await host.open(dir);
  assert.equal(host.size({ sender: { id: 5 }, senderFrame: { url: PAGE, parent: null } }, { cols: 80, rows: 24 }), true);
  assert.match(String(sent[0]?.[1]), /could not start \/bin\/zsh: posix_spawnp failed/);
  assert.deepEqual(sent[1], [TERM_EXIT, null]);
  assert.equal(host.input({ sender: { id: 5 }, senderFrame: { url: PAGE, parent: null } }, 'x'), false);
});

test("an item's terminal opens in its branch's folder as git worktree list gives it now (uncommitted changes allowed); an item with no folder says why", async (t) => {
  const GIT = realGit();
  const root = tempDir(t, 'term-git');
  const main = mk(path.join(root, 'main'));
  const git = (cwd: string, ...args: string[]) => sh(GIT, cwd, args);
  git(main, 'init', '-q', '-b', 'main');
  git(main, '-c', 'user.name=t', '-c', 'user.email=t@x', 'commit', '-q', '--allow-empty', '-m', 'one');
  git(main, 'branch', 'epic/E-X');
  git(main, 'branch', 'wu/E-X/w1-a');
  const wt = path.join(root, 'w1');
  git(main, 'worktree', 'add', '-q', wt, 'wu/E-X/w1-a');
  writeFileSync(path.join(wt, 'dirty.txt'), 'x');
  const parts = { project: { id: 'p0a1b2c3d', path: main }, git: GIT, runOptions: { path: [path.dirname(GIT), '/usr/bin', '/bin'], source: { HOME: root, LANG: 'C' } } };
  const item = (branch: string | null): Item => ({ id: 'result/E-X.W1@0f1e2d3', kind: 'result', group: 'yours', wu: 'E-X.W1', epic: 'E-X', title: 'Result to sign', branch, tip: '0f1e2d3', since: null, why: '', open: 'page', markable: false, worker: null, line: null, text: [] });
  const real = (p: string) => realpathSync(p);
  const got = await terminalFolder(item('wu/E-X/w1-a'), parts);
  assert.equal(typeof got, 'string');
  assert.equal(real(got as string), real(wt));
  const mainGot = await terminalFolder(item('main'), parts);
  assert.equal(real(mainGot as string), real(main));
  assert.match((await terminalFolder(item('epic/E-X'), parts) as { why: string }).why, /has no folder here/);
  assert.match((await terminalFolder(item(null), parts) as { why: string }).why, /names no branch/);
  assert.match((await terminalFolder(item('../../etc'), parts) as { why: string }).why, /not a branch name keel gives/);
});

test('links: https opens only after the dialog, with the address the dialog showed; a hostile link stays text or shows its real address', async (t) => {
  const appDir = tempDir(t, 'term-links');
  const page = path.join(appDir, 'changes', 'p0a1b2c3d', 'diff.html');
  mkdirSync(path.dirname(page), { recursive: true });
  writeFileSync(page, '<p>x</p>');
  const outside = path.join(appDir, 'secret.html');
  writeFileSync(outside, 'x');
  symlinkSync(outside, path.join(appDir, 'changes', 'p0a1b2c3d', 'leak.html'));
  const opened: string[] = [];
  const asked: Array<{ address: string; site: string; written: string | null }> = [];
  const focused: string[] = [];
  let answer = true;
  const parts = {
    roots: pageRoots(appDir),
    confirm: async (c: { address: string; site: string; written: string | null }) => { asked.push(c); return answer; },
    openExternal: async (u: string) => void opened.push(u),
    focus: (u: string) => { focused.push(u); return u.startsWith('keel://wu/'); },
  };
  assert.deepEqual(await openClicked('https://example.com/a?b=1', parts), { done: true });
  assert.deepEqual(asked.at(-1), { address: 'https://example.com/a?b=1', site: 'example.com', written: null });
  // A lookalike letter (Cyrillic а): the dialog shows the site as the browser reads it, xn--, and the address as written.
  assert.deepEqual(await openClicked('https://аpple.com/login', parts), { done: true });
  assert.equal(asked.at(-1)?.site, 'xn--pple-43d.com');
  assert.equal(asked.at(-1)?.address, 'https://xn--pple-43d.com/login');
  assert.equal(asked.at(-1)?.written, 'https://аpple.com/login');
  assert.equal(opened.at(-1), 'https://xn--pple-43d.com/login');
  // Cancelled: nothing opens.
  answer = false;
  const n = opened.length;
  assert.deepEqual(await openClicked('https://example.com/', parts), { done: false, why: 'cancelled: nothing opened' });
  assert.equal(opened.length, n);
  answer = true;
  const asks = asked.length;
  // Each of these stays text: no dialog, nothing opened.
  for (const bad of [
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'vbscript:x',
    'ssh://host/x',
    'x-apple.systempreferences:com.apple.preference.security',
    'vscode://file/etc/passwd',
    'smb://evil/share',
    'file:///etc/passwd',
    pathToFileURL(outside).href,
    pathToFileURL(path.join(appDir, 'changes', 'p0a1b2c3d', 'leak.html')).href,
    pathToFileURL(path.join(appDir, 'changes', 'p0a1b2c3d', '..', '..', 'secret.html')).href.replace('/secret.html', '/changes/../secret.html'),
    'file://evil.example/x.html',
    'https://exam​ple.com/',
    'https://example.com/‮exe.txt',
    'https://good.example@evil.example/',
    'https://user:pw@evil.example/',
    'not a link',
    '',
  ]) {
    const r = await openClicked(bad, parts);
    assert.equal(r.done, false, bad);
  }
  assert.equal(asked.length, asks);
  assert.equal(opened.length, n);
  // The app's own page opens without a dialog; keel:// only moves the focus.
  assert.deepEqual(await openClicked(pathToFileURL(page).href, parts), { done: true });
  assert.match(opened.at(-1) ?? '', /^file:\/\/.*\/changes\/p0a1b2c3d\/diff\.html$/);
  assert.deepEqual(await openClicked('keel://wu/E-X.W1', parts), { done: true });
  assert.equal((await openClicked('keel://rm', parts)).done, false);
  assert.deepEqual(focused, ['keel://wu/E-X.W1', 'keel://rm']);
  assert.equal(asked.length, asks);
});

test('review round 1 (host.ts:178): a flooding shell is paused while more than the high water waits to be drawn, and resumed below the low water by the page\'s acks; only its own page acks', async (t) => {
  const dir = tempDir(t, 'term-flood');
  const w = world();
  await w.host.open(dir);
  await w.host.open(dir);
  const [a, b] = w.views;
  assert.ok(a !== undefined && b !== undefined);
  w.host.size(w.from(a.id), { cols: 80, rows: 24 });
  const p = w.ptys[0];
  assert.ok(p !== undefined);
  const chunk = 'y\n'.repeat(8192);
  let sent = 0;
  // A flood (yes): it pauses once, past the high water, and the output in flight stays bounded.
  while (p.pauses.length === 0 && sent < TERM_HIGH_WATER * 4) { p.say(chunk); sent += chunk.length; }
  assert.deepEqual(p.pauses, ['pause']);
  assert.ok(sent <= TERM_HIGH_WATER + chunk.length, String(sent));
  p.say(chunk);
  assert.deepEqual(p.pauses, ['pause']);
  sent += chunk.length;
  // Another window, the main window, or a bad count acks nothing.
  assert.equal(w.host.ack(w.from(b.id), sent), true);
  assert.equal(w.host.ack(w.from(MAIN_ID, MAIN_PAGE), sent), false);
  assert.equal(w.host.ack(w.from(a.id), -1), false);
  assert.equal(w.host.ack(w.from(a.id), 1.5), false);
  assert.deepEqual(p.pauses, ['pause']);
  // Acks down to just above the low water: still paused; below it: resumed once.
  assert.equal(w.host.ack(w.from(a.id), sent - TERM_LOW_WATER), true);
  assert.deepEqual(p.pauses, ['pause']);
  assert.equal(w.host.ack(w.from(a.id), 1), true);
  assert.deepEqual(p.pauses, ['pause', 'resume']);
  assert.equal(w.host.ack(w.from(a.id), 10 ** 9), true);
  assert.deepEqual(p.pauses, ['pause', 'resume']);
});

test("the owner's live check: the host logs each refused send (sender, frame, the page it expected), the window's opening, each shell start and its outcome; a reloaded page resumes a paused shell", async (t) => {
  const dir = tempDir(t, 'term-log');
  const lines: string[] = [];
  const ptys: FakePty[] = [];
  let fail = false;
  const host = new TerminalHost({
    spawn: (file, args, o) => {
      if (fail) throw new Error('posix_spawnp failed.');
      const p = new FakePty(file, args, o.cwd);
      ptys.push(p);
      return p;
    },
    shell: '/bin/zsh', env: {}, pages: [PAGE], log: (l) => lines.push(l),
    makeView: () => ({ contentsId: 7, isDestroyed: () => false, send: () => undefined, focus: () => undefined, destroy: () => undefined }),
  });
  await host.open(dir);
  const id = 7 + 0;
  const ev = (sid: number, url: string) => ({ sender: { id: sid }, senderFrame: { url, parent: null } });
  host.size(ev(MAIN_ID, MAIN_PAGE), { cols: 80, rows: 24 });
  host.size(ev(id, 'http://localhost:5174/'), { cols: 80, rows: 24 });
  host.size(ev(id, PAGE), { cols: 80, rows: 24 });
  const p = ptys[0];
  assert.ok(p !== undefined);
  p.say('%');
  p.say('y'.repeat(TERM_HIGH_WATER + 1));
  host.pageLoaded(id);
  p.end(0);
  const text = lines.join('\n');
  assert.match(text, new RegExp(`terminal ${id}: shell view opened in ${dir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
  assert.match(text, /refused size from contents 1, frame app:\/\/keel\/index\.html: not an open terminal view/);
  assert.match(text, /refused size from contents 7, frame http:\/\/localhost:5174\/: other-page \(expected app:\/\/terminal\/index\.html\)/);
  assert.match(text, /first size 80x24; starting \/bin\/zsh -l in/);
  assert.match(text, /the shell started/);
  assert.match(text, /the shell's first output \(1 characters\)/);
  assert.match(text, /paused the shell/);
  assert.match(text, /its page loaded again; resumed the shell/);
  assert.deepEqual(p.pauses, ['pause', 'resume']);
  assert.match(text, /the shell ended, exit 0/);
  // A shell that does not start says so in the trace too.
  fail = true;
  lines.length = 0;
  await host.open(dir);
  host.size(ev(7, PAGE), { cols: 80, rows: 24 });
  assert.match(lines.join('\n'), /the shell did not start: posix_spawnp failed/);
});

test("the owner's live check: Sign off… logs each step - received with its item, each check, and why it did not run", async () => {
  const { Runs } = await import('../../src/main/run/run.ts');
  const lines: string[] = [];
  const runs = new Runs(() => undefined);
  const item = (branch: string | null): Item => ({ id: 'result/E-X.W1@0f1e2d3', kind: 'result', group: 'yours', wu: 'E-X.W1', epic: 'E-X', title: 'Result to sign', branch, tip: '0f1e2d3', since: null, why: '', open: 'page', markable: false, worker: null, line: null, text: [] });
  const view = { project: { id: 'p0a1b2c3d', name: 'proj' } } as unknown as Parameters<typeof runs.start>[2];
  const parts = { appDir: '/nonexistent', project: { id: 'p0a1b2c3d', path: '/nonexistent' }, git: '/usr/bin/false', keel: null, runOptions: { path: ['/usr/bin', '/bin'] }, confirm: async () => true, choose: async () => null, log: (l: string) => lines.push(l) };
  const r = await runs.start('sign', item(null), view, {}, parts);
  assert.equal(r.done, false);
  assert.deepEqual(lines, ['run sign result/E-X.W1@0f1e2d3: received (project p0a1b2c3d, branch none, tip 0f1e2d3, title "Result to sign")', 'run sign result/E-X.W1@0f1e2d3: not run: this item names no branch']);
  lines.length = 0;
  const other = await runs.start('sign', item('wu/E-X/w1-a'), { project: { id: 'p11111111', name: 'x' } } as unknown as Parameters<typeof runs.start>[2], {}, parts);
  assert.equal(other.done, false);
  assert.match(lines.at(-1) ?? '', /not run: the list is of a project no longer listed/);
});
