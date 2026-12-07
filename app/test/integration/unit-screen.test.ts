// Screen 3 and Code changes at their real boundary (E-APPSIGN.W2): a temp keel project with an epic and a
// work unit whose files and commits carry hostile text, real git through the fixed reads, the real keel
// (target/debug) for the gate's checks (K1), a temp app folder and a recording opener in place of the
// browser. The unit read gives the badges keel's own JSON gives; the code-changes page holds every changed
// file, shows a worker's markup, script, control and bidi characters as text, carries no script and is
// written only in the app's folder; an unknown, non-result or moved item is refused and nothing is written.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GitReader } from '../../src/main/reader/git.ts';
import { itemsOf } from '../../src/shared/items.ts';
import { readUnit, writeChanges, parseChecks, KEPT_PAGES } from '../../src/main/unit/unit.ts';
import { PAGE_CSP } from '../../src/main/unit/page.ts';
import { dispatcher } from '../../src/main/bridge.ts';
import { makeHandlers, type Parts } from '../../src/main/handlers.ts';
import { emptyView } from '../../src/main/reader/view.ts';
import type { GitFacts, Item, RouterView } from '../../src/shared/contract.ts';
import { realGit, sh, mk, snapshot, keel, copied } from '../support/fs.ts';
import { noRouter } from '../support/router.ts';

const GIT = realGit();
const rev = (dir: string, ref: string) => sh(GIT, dir, ['rev-parse', ref]).trim();
const heard = (values: Record<string, unknown>): RouterView => ({ run: 'keel-1c.20261129-080000.1', n: 3, values, heard: true, lastAt: new Date().toISOString(), problem: null });

/** A worker's hostile text: markup, a script, an event handler, ESC and BEL, a bidi override, a line separator. */
const HOSTILE = '<script>alert("x")</script><img src=x onerror=alert(1)>\u001b[31m\u0007 \u202eevil\u202c \u2028 & "q" \'s\'';
const HOSTILE_NAME = 'src/<i>x&"q".txt';

function build(root: string) {
  const dir = mk(path.join(root, 'proj'));
  mkdirSync(path.join(dir, '.keel'));
  writeFileSync(path.join(dir, '.keel', 'config.toml'), 'code_paths = ["src/"]\n[check]\nlint = "true"\ntest = "true"\n[branches]\nmain = "main"\n[docs]\nroot = "docs/"\n');
  mkdirSync(path.join(dir, 'src'));
  writeFileSync(path.join(dir, 'src', 'a.txt'), 'one\ntwo\n');
  sh(GIT, dir, ['init', '-q']);
  sh(GIT, dir, ['add', '.']);
  sh(GIT, dir, ['commit', '-q', '-m', 'init']);
  sh(GIT, dir, ['branch', '-M', 'main']);
  sh(GIT, dir, ['branch', 'epic/E-A']);
  sh(GIT, dir, ['switch', '-q', '-c', 'wu/E-A/w1-reader', 'epic/E-A']);
  writeFileSync(path.join(dir, 'src', 'a.txt'), `one\n${HOSTILE}\n`);
  writeFileSync(path.join(dir, HOSTILE_NAME), `${HOSTILE}\n`);
  sh(GIT, dir, ['add', '.']);
  sh(GIT, dir, ['commit', '-q', '-m', `feat(E-A.W1): the reader ${HOSTILE}`]);
  mkdirSync(path.join(dir, 'docs', 'work'), { recursive: true });
  writeFileSync(path.join(dir, 'docs', 'work', 'r.html'), '<p>The result.</p>\n');
  sh(GIT, dir, ['add', '.']);
  sh(GIT, dir, ['commit', '-q', '-m', 'docs(E-A.W1): the result']);
  writeFileSync(path.join(dir, 'src', 'b.txt'), 'fixed\n');
  sh(GIT, dir, ['add', '.']);
  sh(GIT, dir, ['commit', '-q', '-m', 'fix(E-A.W1 review round 1): the blocker']);
  sh(GIT, dir, ['notes', '--ref=cr', 'add', '-m', '{"schema":"cr/v1","verdict":"PASS","blockers":0,"importants":0}', 'wu/E-A/w1-reader']);
  sh(GIT, dir, ['switch', '-q', 'main']);
}

function world(t: { after: (fn: () => void) => void }) {
  const { root } = copied(t, 'unit', build);
  const dir = path.join(root, 'proj');
  const appDir = path.join(root, 'Keel');
  const opened: string[] = [];
  const runOptions = { path: [path.dirname(GIT), '/usr/bin', '/bin'], source: { HOME: root, LANG: 'C' } };
  const parts = {
    appDir,
    project: { id: 'p0a1b2c3d', path: dir },
    git: GIT,
    keel: keel(),
    runOptions,
    openUrl: async (url: string) => {
      opened.push(url);
    },
  };
  const facts = async (): Promise<GitFacts> => new GitReader(dir, runOptions).read(GIT);
  const result = (f: GitFacts) => itemsOf({ git: f, router: heard({}), sent: new Set() }).find((i) => i.kind === 'result') as Item;
  return { root, dir, appDir, opened, parts, facts, result };
}

test('the unit read gives the badges keel\'s own dod-checks/v1 JSON gives, its history with the review round folded apart, its docs and its review', async (t) => {
  const w = world(t);
  const f = await w.facts();
  const item = w.result(f);
  assert.ok(item !== undefined, 'a result item is listed');
  const before = snapshot(w.dir);
  const a = await readUnit(item, f, w.parts);
  assert.equal(a.found, true, JSON.stringify(a));
  if (!a.found) return;
  const u = a.unit;
  const tip = rev(w.dir, 'wu/E-A/w1-reader');
  assert.equal(u.tip, tip);
  assert.equal(u.base, rev(w.dir, 'epic/E-A'));
  assert.equal(u.target, 'epic/E-A');
  // keel's own answer, run by hand in the project: the badges are exactly its checks.
  const k = spawnSync(keel(), ['verify-dod', 'wu', tip, '--target', 'epic/E-A', '--no-receipt', '--json'], { cwd: w.dir, encoding: 'utf8', env: { PATH: w.parts.runOptions.path.join(':'), HOME: w.root, LC_ALL: 'C' } });
  const doc = JSON.parse(k.stdout) as { verdict: string; checks: Array<{ id: string; verdict: string; failures: Array<{ what: string; fix: string }>; waivers: string[] }> };
  assert.equal(u.gate.problem, null);
  assert.equal(u.gate.verdict, doc.verdict);
  assert.deepEqual(
    u.gate.checks.map((c) => [c.id, c.verdict, c.failures, c.waivers]),
    doc.checks.map((c) => [c.id, c.verdict, c.failures.map((x) => ({ what: x.what, fix: x.fix })), c.waivers]),
  );
  assert.ok(u.gate.checks.length > 0);
  assert.deepEqual(u.history.map((c) => c.subject), ['docs(E-A.W1): the result', `feat(E-A.W1): the reader ${HOSTILE}`]);
  assert.deepEqual(u.rounds.map((r) => [r.n, r.commits.map((c) => c.subject)]), [[1, ['fix(E-A.W1 review round 1): the blocker']]]);
  assert.deepEqual(u.docs, [{ status: 'A', path: 'docs/work/r.html' }]);
  assert.equal(u.files, 4);
  assert.deepEqual(u.review, { verdict: 'PASS', blockers: 0, importants: 0 });
  assert.deepEqual(snapshot(w.dir), before, 'the read writes nothing into the project');
  assert.equal(sh(GIT, w.dir, ['notes', '--ref=dod', 'list']).trim(), '', 'keel wrote no receipt');
  assert.equal(existsSync(w.appDir), false, 'the read writes nothing in the app folder');
});

test('with no usable keel the unit still reads and its badges say why; keel\'s refusal is a problem, never a guess', async (t) => {
  const w = world(t);
  const f = await w.facts();
  const a = await readUnit(w.result(f), f, { ...w.parts, keel: null });
  assert.equal(a.found, true);
  if (a.found) assert.deepEqual(a.unit.gate, { verdict: null, checks: [], problem: 'keel was not found: choose it in the settings' });
  const g = parseChecks({ code: 2, stdout: '', stderr: "keel: verify-dod refused - unknown argument '--json'\nusage...", timedOut: false, startError: null, cut: false }, 'a'.repeat(40));
  assert.deepEqual(g, { verdict: null, checks: [], problem: "keel gave no checks (exit 2): keel: verify-dod refused - unknown argument '--json'" });
});

test('Code changes writes one escaped, script-free page with every changed file in the app folder only, and opens it', async (t) => {
  const w = world(t);
  const f = await w.facts();
  const before = snapshot(w.dir);
  assert.deepEqual(await writeChanges(w.result(f), f, w.parts), { done: true });
  assert.equal(w.opened.length, 1);
  const file = fileURLToPath(w.opened[0] as string);
  const tip = rev(w.dir, 'wu/E-A/w1-reader');
  assert.equal(file, path.join(w.appDir, 'changes', 'p0a1b2c3d', `${tip}.html`));
  const html = readFileSync(file, 'utf8');
  assert.ok(html.includes(`<meta http-equiv="Content-Security-Policy" content="${PAGE_CSP.replace(/'/g, '&#39;')}">`), 'the CSP allows no script');
  assert.equal(/<script/i.test(html), false, 'no script element');
  assert.equal(/<img/i.test(html), false, 'a worker\'s markup is not markup');
  assert.equal(/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2028\u2029]/.test(html), false, 'no control, bidi or separator character survives');
  assert.ok(html.includes('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;'), 'the script shows as text');
  assert.ok(html.includes('<span class="mark">\\u{1b}</span>'), 'ESC shows as a mark');
  assert.ok(html.includes('<span class="mark">\\u{202e}</span>'), 'the bidi override shows as a mark');
  for (const p of ['src/a.txt', 'src/b.txt', 'docs/work/r.html']) assert.ok(html.includes(p), `names ${p}`);
  assert.ok(html.includes('src/&lt;i&gt;x&amp;&quot;q&quot;.txt'), 'a hostile file name is text');
  assert.deepEqual(snapshot(w.dir), before, 'nothing written into the project');
  assert.deepEqual(readdirSync(w.appDir), ['changes'], 'only changes/ in the app folder');
});

test('Code changes keeps the last pages only', async (t) => {
  const w = world(t);
  for (let i = 0; i <= KEPT_PAGES; i++) {
    sh(GIT, w.dir, ['switch', '-q', 'wu/E-A/w1-reader']);
    sh(GIT, w.dir, ['commit', '-q', '--allow-empty', '-m', `more ${i}`]);
    sh(GIT, w.dir, ['notes', '--ref=cr', 'add', '-f', '-m', '{"schema":"cr/v1","verdict":"PASS","blockers":0,"importants":0}', 'wu/E-A/w1-reader']);
    sh(GIT, w.dir, ['switch', '-q', 'main']);
    const f = await w.facts();
    assert.deepEqual(await writeChanges(w.result(f), f, w.parts), { done: true });
  }
  assert.equal(readdirSync(path.join(w.appDir, 'changes', 'p0a1b2c3d')).length, KEPT_PAGES);
});

test('an item that is not a result, or whose tip moved, is refused: nothing read into a page, nothing written, nothing opened', async (t) => {
  const w = world(t);
  const f = await w.facts();
  const item = w.result(f);
  const plan: Item = { ...item, kind: 'plan', id: item.id.replace('result/', 'plan/') };
  assert.deepEqual(await readUnit(plan, f, w.parts), { found: false, why: 'only a work unit result has a work unit screen' });
  assert.deepEqual(await writeChanges(plan, f, w.parts), { done: false, why: 'only a work unit result has a work unit screen' });
  sh(GIT, w.dir, ['switch', '-q', 'wu/E-A/w1-reader']);
  sh(GIT, w.dir, ['commit', '-q', '--allow-empty', '-m', 'moved']);
  const moved = await w.facts();
  const why = 'its tip moved since the list was drawn: the list shows it as it is now';
  assert.deepEqual(await readUnit(item, moved, w.parts), { found: false, why });
  assert.deepEqual(await writeChanges(item, moved, w.parts), { done: false, why });
  assert.equal(w.opened.length, 0);
  assert.equal(existsSync(w.appDir), false);
});

test('through the bridge: an unknown item id is refused by the handlers and nothing is written; a listed result reaches the reads', async (t) => {
  const w = world(t);
  const f = await w.facts();
  const item = w.result(f);
  const view = { ...emptyView(), project: { id: 'p0a1b2c3d', name: 'proj' }, git: f, items: [item] };
  const stub = async () => {
    throw new Error('not used');
  };
  const parts: Parts = {
    router: noRouter,
    appDir: w.appDir,
    version: '0.1.0',
    build: 'main @ 0123abcd',
    secondLaunch: () => null,
    packaged: false,
    loginPath: { entries: w.parts.runOptions.path, source: 'login-shell', reason: null },
    chooseFolder: stub,
    chooseFile: stub,
    testAlert: stub,
    push: () => undefined,
    view: () => view,
    open: stub,
    mark: stub,
    unit: (i, v) => readUnit(i, v.git, w.parts),
    changes: (i, v) => writeChanges(i, v.git, w.parts),
    run: stub,
    stop: stub,
    terminals: () => ({ terminals: [] }),
    terminalDock: stub,
    terminalClose: stub,
    terminalFocus: stub,
    runs: () => ({ runs: [] }),
    terminal: stub,
    terminalProject: stub,
    terminalHooks: stub,
    confirm: async () => false,
    inform: async () => undefined,
    handoff: stub,
    link: stub,
    liveAct: stub,
    liveLink: stub,
    liveCopy: stub,
    attachWorker: stub,
  };
  const handle = dispatcher(() => ({ contentsId: 1, pages: ['app://page'] }), makeHandlers(parts));
  const own = { sender: { id: 1 }, senderFrame: { url: 'app://page', parent: null } };
  const ask = (name: string, args: Record<string, string>) => handle(own, { name, args });
  const gone = 'that item has left the list or moved on: the list shows it as it is now';
  assert.deepEqual(await ask('unit.get', { item: 'result/E-A.W9@0000000' }), { ok: true, value: { found: false, why: gone } });
  assert.deepEqual(await ask('unit.changes', { item: 'result/E-A.W9@0000000' }), { ok: true, value: { done: false, why: gone } });
  assert.deepEqual(await ask('unit.changes', { item: 'x/../../etc' }), { ok: false, refused: 'bad-slot:item' });
  assert.equal(existsSync(w.appDir), false);
  const got = (await ask('unit.get', { item: item.id })) as { ok: true; value: { found: boolean } };
  assert.equal(got.value.found, true);
  assert.deepEqual(await ask('unit.changes', { item: item.id }), { ok: true, value: { done: true } });
  assert.equal(w.opened.length, 1);
});

test('review round 1 nit: a page whose rename fails leaves no temp file behind', async (t) => {
  const w = world(t);
  const f = await w.facts();
  const tip = rev(w.dir, 'wu/E-A/w1-reader');
  const dir = path.join(w.appDir, 'changes', 'p0a1b2c3d');
  mkdirSync(path.join(dir, `${tip}.html`, 'blocker'), { recursive: true });
  await assert.rejects(writeChanges(w.result(f), f, w.parts));
  assert.deepEqual(readdirSync(dir), [`${tip}.html`]);
  assert.equal(w.opened.length, 0);
});
