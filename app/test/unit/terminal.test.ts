// E-APPSIGN.W4 unit tests: the link rule's verdicts (and a property test: a link holding a hidden or
// control character never opens), the addresses a run's words show as links, the terminal preload's
// bridge, the terminal window's options and CSP, its page's assets, the shell's environment.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { judgeLink, SHOWN_CAP } from '../../src/main/terminal/links.ts';
import { loginShell, shellEnv } from '../../src/main/terminal/host.ts';
import { splitLinks } from '../../src/shared/link-text.ts';
import { makeTermBridge } from '../../src/preload/terminal-bridge.ts';
import { TERM_ACK, TERM_EXIT, TERM_INPUT, TERM_LINK, TERM_OUTPUT, TERM_SIZE } from '../../src/shared/terminal.ts';
import { CSP, TERMINAL_CSP, TERMINAL_PAGE, terminalCsp, terminalPages, terminalWindowOptions, withCsp } from '../../src/main/window-options.ts';
import { resolveAsset, TERMINAL_PREFIX } from '../../src/main/assets.ts';
import { HOSTILE, hostileString, seeded } from '../support/seeded.ts';

const ROOTS = ['/app/open', '/app/changes'];
const same = async (p: string) => p;

test('the link rule: http and https are web links shown in full; keel:// moves the focus; every other scheme stays text', async () => {
  assert.deepEqual(await judgeLink('https://example.com/x', ROOTS, same), { kind: 'web', url: 'https://example.com/x', site: 'example.com', written: null });
  assert.deepEqual(await judgeLink('http://EXAMPLE.com', ROOTS, same), { kind: 'web', url: 'http://example.com/', site: 'example.com', written: 'http://EXAMPLE.com' });
  assert.deepEqual(await judgeLink('keel://wu/E-X.W1', ROOTS, same), { kind: 'focus', url: 'keel://wu/E-X.W1' });
  for (const s of ['javascript:void(0)', 'data:,x', 'blob:https://a/b', 'about:blank', 'mailto:a@b', 'tel:1', 'ftp://a/b', 'chrome://settings', 'x-man-page://ls', 'itms-services://x']) {
    assert.equal((await judgeLink(s, ROOTS, same)).kind, 'text', s);
  }
  assert.equal((await judgeLink('https://a@b.example/', ROOTS, same)).kind, 'text');
  assert.equal((await judgeLink(`https://e.com/${'x'.repeat(2048)}`, ROOTS, same)).kind, 'text');
  assert.equal((await judgeLink(42, ROOTS, same)).kind, 'text');
  // Review round 1 (links.ts:44): an address the dialog cannot show in full stays text - as written, or once
  // percent-encoded past the cap (each space becomes %20) - so the browser never gets more than he saw.
  const at = `https://example.com/${'a'.repeat(SHOWN_CAP - 'https://example.com/'.length)}`;
  assert.equal(at.length, SHOWN_CAP);
  assert.equal((await judgeLink(at, ROOTS, same)).kind, 'web');
  assert.equal((await judgeLink(`${at}b`, ROOTS, same)).kind, 'text');
  const spaced = `https://example.com/${' x'.repeat(600)}`;
  assert.ok(spaced.length < SHOWN_CAP && new URL(spaced).href.length > SHOWN_CAP);
  assert.equal((await judgeLink(spaced, ROOTS, same)).kind, 'text');
  // The longest allowed link, its site and its written form fit the dialog's 4000-character detail in full.
  const v = await judgeLink(`https://${'b'.repeat(60)}.example/${'é'.repeat(150)}`, ROOTS, same);
  assert.equal(v.kind, 'web');
  if (v.kind === 'web') assert.ok(`Address:\n${v.url}\n\nSite:\n${v.site}\n\nAs written:\n${v.written}`.length < 4000);
  assert.ok(SHOWN_CAP * 2 + 253 + 40 < 4000);
});

test('the link rule: a file link opens only an .html page inside the app folder\'s page folders, by its real path', async () => {
  assert.deepEqual(await judgeLink('file:///app/changes/p1/x.html', ROOTS, same), { kind: 'page', url: 'file:///app/changes/p1/x.html' });
  assert.equal((await judgeLink('file:///app/changes/p1/x.sh', ROOTS, same)).kind, 'text');
  assert.equal((await judgeLink('file:///app/changes', ROOTS, same)).kind, 'text');
  assert.equal((await judgeLink('file:///app/settings.html', ROOTS, same)).kind, 'text');
  assert.equal((await judgeLink('file:///app/changes/../settings.html', ROOTS, same)).kind, 'text');
  // Inside by its name, outside by its real path (a link): text.
  assert.equal((await judgeLink('file:///app/changes/p1/x.html', ROOTS, async (p) => (p.endsWith('x.html') ? '/etc/x.html' : p))).kind, 'text');
  // Not there: text.
  assert.equal((await judgeLink('file:///app/open/p1/y.html', ROOTS, async () => { throw new Error('ENOENT'); })).kind, 'text');
});

test('property: a link holding any hidden or control character never opens, never reaches a dialog', async () => {
  const rng = seeded(0x5e4);
  const hidden = HOSTILE.filter((c) => /[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\p{Bidi_Control}\p{Zl}\p{Zp}]/u.test(c));
  for (let i = 0; i < 400; i++) {
    const at = Math.floor(rng() * 20);
    const base = `https://example.com/${hostileString(rng, 20, ['a', 'b', '/', '.', '-'])}`;
    const c = hidden[Math.floor(rng() * hidden.length)] as string;
    const link = base.slice(0, Math.min(at + 8, base.length)) + c + base.slice(Math.min(at + 8, base.length));
    assert.equal((await judgeLink(link, ROOTS, same)).kind, 'text', JSON.stringify(link));
  }
});

test('a run\'s words: each http(s) address is a link part, a stop or bracket after it left out; other schemes stay text', () => {
  assert.deepEqual(splitLinks('see https://example.com/a. Then'), [
    { text: 'see ', link: false },
    { text: 'https://example.com/a', link: true },
    { text: '. Then', link: false },
  ]);
  assert.deepEqual(splitLinks('(http://x.io/y) javascript:alert(1) file:///etc/passwd'), [
    { text: '(', link: false },
    { text: 'http://x.io/y', link: true },
    { text: ') javascript:alert(1) file:///etc/passwd', link: false },
  ]);
  assert.deepEqual(splitLinks('no links'), [{ text: 'no links', link: false }]);
  assert.deepEqual(splitLinks('https://'), [{ text: 'https://', link: false }]);
  assert.equal(splitLinks('a https://b.c d https://e.f').filter((p) => p.link).length, 2);
});

test('the terminal preload bridge sends on its own channels only, and hands callbacks the value alone', async () => {
  const sent: Array<[string, unknown]> = [];
  const listeners = new Map<string, (e: unknown, v: unknown) => void>();
  const bridge = makeTermBridge({
    send: (c, v) => void sent.push([c, v]),
    invoke: async (c, v) => [c, v],
    on: (c, l) => void listeners.set(c, l),
  });
  assert.ok(Object.isFrozen(bridge));
  bridge.input('ls\r');
  bridge.input('');
  bridge.size(80, 24);
  bridge.ack(4096);
  assert.deepEqual(sent, [[TERM_INPUT, 'ls\r'], [TERM_SIZE, { cols: 80, rows: 24 }], [TERM_ACK, 4096]]);
  assert.deepEqual(await bridge.link('https://x'), [TERM_LINK, 'https://x']);
  const out: string[] = [];
  const exits: Array<number | null> = [];
  bridge.onOutput((d) => out.push(d));
  bridge.onExit((c) => exits.push(c));
  const ipcEvent = { sender: { send: () => undefined } };
  listeners.get(TERM_OUTPUT)?.(ipcEvent, 'hi');
  listeners.get(TERM_OUTPUT)?.(ipcEvent, { not: 'text' });
  listeners.get(TERM_EXIT)?.(ipcEvent, 2);
  listeners.get(TERM_EXIT)?.(ipcEvent, 'x');
  assert.deepEqual(out, ['hi']);
  assert.deepEqual(exits, [2, null]);
});

test('the terminal window: its own page and preload, the same locked webPreferences, a CSP with inline styles only beyond the main one', () => {
  const o = terminalWindowOptions('/abs/terminal_preload.cjs', 'Terminal — /x');
  assert.equal(o.webPreferences.preload, '/abs/terminal_preload.cjs');
  assert.equal(o.webPreferences.nodeIntegration, false);
  assert.equal(o.webPreferences.contextIsolation, true);
  assert.equal(o.webPreferences.sandbox, true);
  assert.throws(() => terminalWindowOptions('rel.cjs', 't'));
  assert.equal(TERMINAL_PAGE, 'app://terminal/index.html');
  assert.equal(TERMINAL_CSP, CSP.replace("style-src 'self'", "style-src 'self' 'unsafe-inline'"));
  assert.match(TERMINAL_CSP, /script-src 'self';/);
  assert.equal(terminalCsp({ packaged: true }), TERMINAL_CSP);
  assert.match(terminalCsp({ packaged: false, devServer: 'http://localhost:5174/' }), /connect-src 'self' ws:\/\/localhost:5174/);
  assert.doesNotMatch(terminalCsp({ packaged: false, devServer: 'http://localhost:5174/' }), /script-src[^;]*unsafe/);
  assert.deepEqual(terminalPages({ packaged: true }), [TERMINAL_PAGE]);
  assert.deepEqual(terminalPages({ packaged: false, devServer: 'http://localhost:5174/' }), ['http://localhost:5174/']);
  // The page ships with the packaged terminal CSP.
  const html = readFileSync(path.join(import.meta.dirname, '..', '..', 'src', 'terminal', 'index.html'), 'utf8');
  assert.equal(withCsp(html, TERMINAL_CSP), html);
});

test('the terminal page\'s assets come from its own folder under app://terminal/, by the same refusals', () => {
  const root = '/r/terminal_window';
  assert.deepEqual(resolveAsset('app://terminal/index.html', root, TERMINAL_PREFIX), { file: path.join(root, 'index.html'), type: 'text/html; charset=utf-8' });
  assert.equal(resolveAsset('app://keel/index.html', root, TERMINAL_PREFIX), null);
  assert.equal(resolveAsset('app://terminal/index.html', '/r/main_window'), null);
  assert.equal(resolveAsset('app://terminal/../main_window/index.html', root, TERMINAL_PREFIX), null);
  assert.throws(() => resolveAsset('app://x/index.html', root, 'app://x/'));
});

test('the shell: his login shell (an absolute path, else /bin/zsh) on his login PATH, Electron\'s own variables left out', () => {
  assert.equal(loginShell('/opt/homebrew/bin/fish'), '/opt/homebrew/bin/fish');
  for (const bad of [null, undefined, '', 'zsh', '/bin/zsh\n-c']) assert.equal(loginShell(bad), '/bin/zsh');
  const env = shellEnv({ HOME: '/h', PATH: '/usr/bin', ELECTRON_RUN_AS_NODE: '1', NODE_OPTIONS: '--require x', npm_config_x: '1', LANG: '' }, ['/opt/homebrew/bin', '/usr/bin']);
  assert.deepEqual(env, { HOME: '/h', PATH: '/opt/homebrew/bin:/usr/bin', LANG: 'en_US.UTF-8', TERM: 'xterm-256color', COLORTERM: 'truecolor', TERM_PROGRAM: 'Keel' });
  assert.equal(shellEnv({ PATH: '/usr/bin' }, []).PATH, '/usr/bin');
  // E-APPBUNDLE.W5: the app's keel folder leads the PATH (once), so `keel claude` typed in a terminal is the app's keel.
  assert.equal(shellEnv({ PATH: '/usr/bin' }, ['/opt/homebrew/bin', '/k/bin', '/usr/bin'], '/k/bin').PATH, '/k/bin:/opt/homebrew/bin:/usr/bin');
  assert.equal(shellEnv({ PATH: '/usr/bin' }, [], '/k/bin').PATH, '/k/bin:/usr/bin');
});
