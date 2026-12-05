// The owner's commands at their real boundary (E-APPSIGN.W3): temp keel projects with a committed roster,
// an epic and a work unit each in a folder of its own (git worktree), the real keel (target/debug) and real
// git, through run/run.ts as the shell wires it, with a recorded confirm in place of the macOS dialog. Each
// button's run writes what the typed line writes (the mr note, the merge, the commit, the push); a refused
// dialog, a moved tip, a dirty folder, a target with no roster or a second run in the project runs nothing
// and says why; a run's words arrive while it runs; Stop… interrupts a hanging run and the item says what it
// left; a run that would prompt fails at once and keeps its line for the terminal; a waiver runs only with
// the reason and the code he typed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { Runs, type Confirm, type RunParts } from '../../src/main/run/run.ts';
import { GitReader } from '../../src/main/reader/git.ts';
import { itemsOf } from '../../src/shared/items.ts';
import { emptyView } from '../../src/main/reader/view.ts';
import type { GitFacts, Item, Run, RouterView, View } from '../../src/shared/contract.ts';
import { keel, mk, realGit, sh, snapshot, tempDir, within } from '../support/fs.ts';

const GIT = realGit();
const KEEL = keel();
const PROJECT = 'p0a1b2c3d';
const heard: RouterView = { run: null, n: 0, values: {}, heard: false, lastAt: null, problem: null };
const WU = 'wu/E-A/w1-run';

/** Git as keel and the runs see it: the repository's own config only. */
const gitEnv = (home: string) => ({ PATH: `${path.dirname(GIT)}:/usr/bin:/bin`, HOME: home, GIT_CONFIG_NOSYSTEM: '1', LANG: 'C' });
const rev = (dir: string, ref: string) => sh(GIT, dir, ['rev-parse', ref]).trim();
const keelIn = (dir: string, home: string, args: string[], input = '') => {
  const r = spawnSync(KEEL, args, { cwd: dir, input, encoding: 'utf8', env: gitEnv(home) });
  assert.equal(r.status, 0, `keel ${args.join(' ')}: ${r.stdout}${r.stderr}`);
  return r.stdout;
};
const hasNote = (dir: string, kind: string, ref: string) => spawnSync(GIT, ['notes', `--ref=${kind}`, 'show', ref], { cwd: dir, env: gitEnv(dir) }).status === 0;

/**
 * A project: main in proj/ (its roster, from keel mr setup --as vu), epic/E-A in epic/, the work unit in w1/
 * with code, its result page and data file, and its test and doc notes, so only the review stands between it
 * and a sign-off (the owner waives it). Real git config in the repository: user, no hooks, no signing.
 */
function world(t: { after: (fn: () => void) => void }, opts: { roster?: boolean } = {}) {
  const root = tempDir(t, 'run');
  const proj = mk(path.join(root, 'proj'));
  const epic = path.join(root, 'epic');
  const w1 = path.join(root, 'w1');
  sh(GIT, proj, ['init', '-q', '-b', 'main']);
  for (const [k, v] of [['user.name', 'vu'], ['user.email', 'vu@example.invalid'], ['commit.gpgsign', 'false'], ['core.hooksPath', path.join(root, 'hooks')]]) sh(GIT, proj, ['config', k as string, v as string]);
  mkdirSync(path.join(root, 'hooks'));
  mkdirSync(path.join(proj, '.keel'));
  writeFileSync(path.join(proj, '.keel', 'config.toml'), 'code_paths = ["src/"]\n[check]\nlint = "true"\ntest = "true"\n[branches]\nmain = "main"\n[docs]\nroot = "docs/"\n');
  if (opts.roster !== false) keelIn(proj, root, ['mr', 'setup', '--as', 'vu']);
  writeFileSync(path.join(proj, 'README'), 'x\n');
  sh(GIT, proj, ['add', '-A']);
  sh(GIT, proj, ['commit', '-q', '-m', 'base']);
  sh(GIT, proj, ['branch', 'epic/E-A']);
  sh(GIT, proj, ['worktree', 'add', '-q', epic, 'epic/E-A']);
  sh(GIT, proj, ['worktree', 'add', '-q', '-b', WU, w1, 'epic/E-A']);
  mkdirSync(path.join(w1, 'src'));
  mkdirSync(path.join(w1, 'docs', 'work'), { recursive: true });
  writeFileSync(path.join(w1, 'src', 'a.py'), 'a = 1\n');
  writeFileSync(path.join(w1, 'docs', 'work', 'w1-result.html'), '<!doctype html>\n<title>W1 result</title>\n<p>The result.</p>\n');
  writeFileSync(path.join(w1, 'docs', 'work', 'w1-result.yaml'), 'artifact: wu-result\nstatus: ready\nid: E-A.W1\nepic: E-A\npage: w1-result.html\n');
  sh(GIT, w1, ['add', '-A']);
  sh(GIT, w1, ['commit', '-q', '-m', 'feat(E-A.W1): a']);
  keelIn(w1, root, ['notes', 'write', 'test'], '{"integration":{"waived":"no harness in the fixture"}}');
  keelIn(w1, root, ['notes', 'write', 'doc']);
  const runOptions = { path: [path.dirname(GIT), '/usr/bin', '/bin'], source: { HOME: root, LANG: 'C' } };
  const confirms: Confirm[] = [];
  const answer = { confirm: true, choose: 0 as number | null };
  let pushes = 0;
  const runs = new Runs(() => {
    pushes++;
  });
  const parts: RunParts = {
    appDir: path.join(root, 'Keel'),
    project: { id: PROJECT, path: proj },
    git: GIT,
    keel: KEEL,
    runOptions,
    confirm: async (c) => {
      confirms.push(c);
      return answer.confirm;
    },
    choose: async () => answer.choose,
  };
  const facts = async (): Promise<GitFacts> => new GitReader(proj, runOptions).read(GIT);
  /** An item as the list draws it; a result to sign is drawn as the list would, once a review note is on its tip. */
  const unitItem = async (title = 'Result to sign'): Promise<Item> => {
    const f = await facts();
    const b = f.branches.find((x) => x.name === WU) as { tip: string };
    return { id: `result/E-A.W1-x@${b.tip.slice(0, 12)}`, kind: 'result', group: 'yours', wu: 'E-A.W1', epic: 'E-A', title, branch: WU, tip: b.tip.slice(0, 7), since: null, why: '', open: 'page', markable: false, worker: null, line: null, text: [] };
  };
  const view = (items: Item[]): View => ({ ...emptyView(), project: { id: PROJECT, name: 'proj' }, items });
  const ended = async (): Promise<Run> => {
    assert.ok(await within(15_000, () => runs.list().some((r) => r.state !== 'running')), 'the run never ended');
    // The end is drawn after the mid-merge read.
    await new Promise((r) => setTimeout(r, 300));
    return runs.list()[0] as Run;
  };
  return { root, proj, epic, w1, runs, parts, confirms, answer, facts, unitItem, view, ended, pushes: () => pushes };
}

test('Sign off… with the owner\'s waiver: the reason he typed shows keel\'s waiver and code and writes nothing; the code he typed writes the cr and mr notes the typed line writes', async (t) => {
  const w = world(t);
  const item = await w.unitItem();
  const tip = rev(w.proj, WU);
  const reason = 'owner ruling: a fixture with no review';
  const a = await w.runs.start('waive', item, w.view([item]), { reason }, w.parts);
  assert.deepEqual(a, { done: true });
  const c = w.confirms[0] as Confirm;
  // The confirm shows the folder (the epic's) and the full line, built from git's values.
  assert.equal(c.folder, w.epic);
  assert.equal(c.line, `${KEEL} mr confirm wu ${tip} --as vu --target epic/E-A --report docs/work/w1-result.html --waive-review 'owner ruling: a fixture with no review'`);
  const preview = await w.ended();
  assert.equal(preview.state, 'failed');
  assert.match(preview.output, /a preview: nothing is written/);
  assert.equal(hasNote(w.proj, 'mr', WU), false);
  assert.equal(hasNote(w.proj, 'cr', WU), false);
  // He reads the code in keel's words and types it; the app never reads it out of the output itself.
  const code = /--confirm-waiver ([0-9a-f]{12})/.exec(preview.output)?.[1] as string;
  const b = await w.runs.start('waive-confirm', item, w.view([item]), { reason, code }, w.parts);
  assert.deepEqual(b, { done: true });
  assert.ok((w.confirms[1] as Confirm).line.endsWith(`--confirm-waiver ${code}`));
  const signed = await w.ended();
  assert.equal(signed.state, 'done', signed.output);
  assert.match(signed.output, /mr\/v1 on [0-9a-f]+ - username vu attests docs\/work\/w1-result\.html and accepts the review waiver/);
  assert.equal(hasNote(w.proj, 'mr', WU), true);
  assert.equal(hasNote(w.proj, 'cr', WU), true);
  assert.ok(w.pushes() >= 4, 'each start and end reached the window');
  // A wrong code writes nothing more: keel refuses it.
  void tip;
});

test('Merge… merges the signed unit into its epic in the epic\'s folder, as git merge --no-ff --no-edit does; a refused dialog runs nothing', async (t) => {
  const w = world(t);
  const item = await w.unitItem('Result to merge');
  const tip = rev(w.proj, WU);
  const before = snapshot(w.root);
  w.answer.confirm = false;
  assert.deepEqual(await w.runs.start('merge', item, w.view([item]), {}, w.parts), { done: false, why: 'cancelled: nothing ran' });
  assert.deepEqual(snapshot(w.root), before, 'a refused dialog wrote nothing');
  assert.deepEqual(w.runs.list(), []);
  w.answer.confirm = true;
  assert.deepEqual(await w.runs.start('merge', item, w.view([item]), {}, w.parts), { done: true });
  assert.equal((w.confirms[1] as Confirm).line, `${GIT} merge --no-ff --no-edit ${WU}`);
  assert.equal((w.confirms[1] as Confirm).folder, w.epic);
  const r = await w.ended();
  assert.equal(r.state, 'done', r.output);
  assert.equal(spawnSync(GIT, ['merge-base', '--is-ancestor', tip, 'epic/E-A'], { cwd: w.proj }).status, 0);
  assert.equal(rev(w.proj, 'epic/E-A^2'), tip, 'a merge commit, never a fast-forward');
});

test('a moved tip, a dirty folder, a target with no roster and a second run from the same item each run nothing and say why', async (t) => {
  const w = world(t);
  const item = await w.unitItem();
  // A moved tip: a commit after the list was drawn.
  writeFileSync(path.join(w.w1, 'src', 'b.py'), 'b = 2\n');
  sh(GIT, w.w1, ['add', '-A']);
  sh(GIT, w.w1, ['commit', '-q', '-m', 'more']);
  const moved = await w.runs.start('waive', item, w.view([item]), { reason: 'ok' }, w.parts);
  assert.equal(moved.done, false);
  assert.match((moved as { why: string }).why, /tip moved/);
  assert.equal(w.confirms.length, 0, 'nothing was even shown');
  // The tip moving between the confirm and the run: the check after the confirm runs nothing.
  const fresh = await w.unitItem();
  const racing: RunParts = {
    ...w.parts,
    confirm: async () => {
      writeFileSync(path.join(w.w1, 'src', 'c.py'), 'c = 3\n');
      sh(GIT, w.w1, ['add', '-A']);
      sh(GIT, w.w1, ['commit', '-q', '-m', 'during the dialog']);
      return true;
    },
  };
  const raced = await w.runs.start('merge', { ...fresh, title: 'Result to merge' }, w.view([fresh]), {}, racing);
  assert.match((raced as { why: string }).why, /tip moved/);
  assert.deepEqual(w.runs.list(), []);
  // A dirty folder: the epic's folder holds an uncommitted change.
  const now = await w.unitItem('Result to merge');
  writeFileSync(path.join(w.epic, 'README'), 'changed\n');
  const dirty = await w.runs.start('merge', now, w.view([now]), {}, w.parts);
  assert.match((dirty as { why: string }).why, /uncommitted changes/);
  sh(GIT, w.epic, ['checkout', '--', 'README']);
  // A second run from the same item while the first is being confirmed (E-RUNFIX.W5's per-item lock).
  let release!: (v: boolean) => void;
  const slow: RunParts = { ...w.parts, confirm: () => new Promise<boolean>((r) => (release = r)) };
  const first = w.runs.start('merge', now, w.view([now]), {}, slow);
  await within(5_000, () => release !== undefined);
  const second = await w.runs.start('merge', now, w.view([now]), {}, w.parts);
  assert.match((second as { why: string }).why, /a run from this item is going/);
  release(false);
  await first;
});

test('a target that commits no roster: nobody may sign there, and nothing runs', async (t) => {
  const w = world(t, { roster: false });
  const item = await w.unitItem();
  const r = await w.runs.start('waive', item, w.view([item]), { reason: 'ok' }, w.parts);
  assert.match((r as { why: string }).why, /keel refuses: nobody is listed - neither epic\/E-A nor the change commits \.keel\/mr-allowed/);
  assert.equal(w.confirms.length, 0);
});

test('epic review round 1 (values.ts:35, mr.rs:91-98): a target with no roster falls back to the roster the change carries, as keel does', async (t) => {
  const w = world(t, { roster: false });
  mkdirSync(path.join(w.w1, '.keel'), { recursive: true });
  writeFileSync(path.join(w.w1, '.keel', 'mr-allowed'), 'username: vu\n');
  sh(GIT, w.w1, ['add', '-A']);
  sh(GIT, w.w1, ['commit', '-q', '-m', 'roster: the bootstrap']);
  const item = await w.unitItem();
  w.answer.confirm = false;
  assert.deepEqual(await w.runs.start('waive', item, w.view([item]), { reason: 'ok' }, w.parts), { done: false, why: 'cancelled: nothing ran' });
  assert.equal(w.confirms.length, 1, 'the signer from the carried roster was offered and the line shown');
  assert.match((w.confirms[0] as Confirm).line, /--as vu/);
});

test('epic review round 1 (values.ts:35): a bad line in the target\'s roster refuses it whole, naming the line, and nothing runs', async (t) => {
  const w = world(t);
  writeFileSync(path.join(w.epic, '.keel', 'mr-allowed'), 'username: vu\ngithub: 5499546 lesslucifer\n');
  sh(GIT, w.epic, ['commit', '-q', '-am', 'roster: a broken line']);
  const item = await w.unitItem();
  const r = await w.runs.start('waive', item, w.view([item]), { reason: 'ok' }, w.parts);
  assert.match((r as { why: string }).why, /keel refuses: keel: epic\/E-A:\.keel\/mr-allowed line 2/);
  assert.equal(w.confirms.length, 0);
});

test('epic review round 2 (values.ts:79): a roster line keel refuses for a byte-order mark before its tier is refused, not offered', async (t) => {
  const w = world(t);
  writeFileSync(path.join(w.epic, '.keel', 'mr-allowed'), '\ufeffusername: vu\n');
  sh(GIT, w.epic, ['commit', '-q', '-am', 'roster: a BOM']);
  const item = await w.unitItem();
  const r = await w.runs.start('waive', item, w.view([item]), { reason: 'ok' }, w.parts);
  assert.match((r as { why: string }).why, /keel refuses: keel: epic\/E-A:\.keel\/mr-allowed line 1/);
  assert.equal(w.confirms.length, 0);
});

test('epic review round 2 (values.ts:44): mr.tiers written as a dotted key is the policy keel reads: a username-only roster offers nobody', async (t) => {
  const w = world(t);
  const cfg = path.join(w.epic, '.keel', 'config.toml');
  writeFileSync(cfg, readFileSync(cfg, 'utf8').replace('[check]', 'mr.tiers = ["key"]\n[check]'));
  sh(GIT, w.epic, ['commit', '-q', '-am', 'policy: keys only, dotted']);
  const item = await w.unitItem();
  const r = await w.runs.start('waive', item, w.view([item]), { reason: 'ok' }, w.parts);
  assert.match((r as { why: string }).why, /lists nobody keel accepts/);
  assert.equal(w.confirms.length, 0);
});

test('epic review round 2 (run.ts:156): Commit… offers exactly the signers keel mr roster commit gives in that folder, with its config uncommitted there', async (t) => {
  const w = world(t);
  // The unit's folder: a widened tiers line in the working copy only, and a staged rule file.
  const cfg = path.join(w.w1, '.keel', 'config.toml');
  writeFileSync(cfg, readFileSync(cfg, 'utf8') + '[mr]\ntiers = ["key"]\n');
  mkdirSync(path.join(w.w1, '.keel'), { recursive: true });
  writeFileSync(path.join(w.w1, '.keel', 'mr-allowed'), 'username: vu\nusername: second\n');
  sh(GIT, w.w1, ['add', '.keel/mr-allowed']);
  const item = await w.unitItem();
  const keelSays = JSON.parse(execFileSync(w.parts.keel as string, ['mr', 'roster', 'commit'], { cwd: w.w1, encoding: 'utf8', env: { PATH: `${path.dirname(GIT)}:/usr/bin:/bin`, HOME: w.root, LANG: 'C' } })) as { signers: { identity: string }[] };
  const offered: string[][] = [];
  w.answer.confirm = false;
  const parts: RunParts = { ...w.parts, choose: async (_t, _m, options) => (offered.push([...options]), 0) };
  await w.runs.start('commit', item, w.view([item]), { message: 'docs: roster' }, parts);
  const ids = keelSays.signers.map((s) => s.identity).sort();
  if (ids.length > 1) assert.deepEqual(offered[0], ids);
  else assert.match((w.confirms[0] as Confirm).line, new RegExp(`--as ${ids[0]}`));
});

test('epic review round 1 (values.ts:61, mr.rs:67): [mr] tiers committed in the folder leaves a tier out: its signers are not offered', async (t) => {
  const w = world(t);
  const cfg = path.join(w.epic, '.keel', 'config.toml');
  writeFileSync(cfg, readFileSync(cfg, 'utf8') + '[mr]\ntiers = ["key"]\n');
  sh(GIT, w.epic, ['commit', '-q', '-am', 'policy: keys only']);
  const item = await w.unitItem();
  const r = await w.runs.start('waive', item, w.view([item]), { reason: 'ok' }, w.parts);
  assert.match((r as { why: string }).why, /lists nobody keel accepts/);
  assert.equal(w.confirms.length, 0);
});

test('a run\'s words arrive while it runs; Stop… asks once, interrupts it as Ctrl-C would, and the item says git is left mid-merge', async (t) => {
  const w = world(t);
  const item = await w.unitItem('Result to merge');
  // The merge's own hook speaks, then hangs: a run with no timeout waits for it.
  writeFileSync(path.join(w.root, 'hooks', 'pre-merge-commit'), '#!/bin/sh\necho the hook started\nexec /bin/sleep 300\n');
  chmodSync(path.join(w.root, 'hooks', 'pre-merge-commit'), 0o755);
  assert.deepEqual(await w.runs.start('merge', item, w.view([item]), {}, w.parts), { done: true });
  assert.ok(await within(10_000, () => (w.runs.list()[0]?.output ?? '').includes('the hook started')), 'the words never arrived while it ran');
  assert.equal(w.runs.list()[0]?.state, 'running');
  assert.equal(w.runs.running(), true);
  const asked: Confirm[] = [];
  assert.deepEqual(await w.runs.stop(PROJECT, async (c) => (asked.push(c), false)), { done: false, why: 'cancelled: it still runs' });
  assert.equal(w.runs.list()[0]?.state, 'running');
  assert.deepEqual(await w.runs.stop(PROJECT, async () => true), { done: true });
  const r = await w.ended();
  assert.equal(r.state, 'stopped');
  const mid = spawnSync(GIT, ['rev-parse', '-q', '--verify', 'MERGE_HEAD'], { cwd: w.epic }).status === 0;
  assert.equal(r.note.includes('mid-merge'), mid, r.note);
  assert.match(r.note, /You stopped it/);
  assert.equal(asked[0]?.line, r.line);
});

test('a push that would prompt for a password fails at once, never waits, and keeps its checked line for the terminal', async (t) => {
  const w = world(t);
  // An http remote that asks for credentials: with git's prompts off, git fails instead of asking.
  const server = http.createServer((_req, res) => {
    res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="x"' });
    res.end();
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  t.after(() => server.close());
  const port = (server.address() as AddressInfo).port;
  sh(GIT, w.proj, ['remote', 'add', 'origin', `http://127.0.0.1:${port}/x.git`]);
  sh(GIT, w.proj, ['config', 'branch.main.remote', 'origin']);
  sh(GIT, w.proj, ['config', 'branch.main.merge', 'refs/heads/main']);
  const f = await w.facts();
  const main = f.branches.find((b) => b.name === 'main') as { tip: string };
  const item: Item = { id: `push/main@${main.tip.slice(0, 12)}`, kind: 'push', group: 'yours', wu: null, epic: null, title: 'Main not pushed', branch: 'main', tip: main.tip.slice(0, 7), since: null, why: '', open: 'none', markable: false, worker: null, line: 'git push origin main', text: [] };
  const started = Date.now();
  assert.deepEqual(await w.runs.start('push', item, w.view([item]), {}, w.parts), { done: true });
  assert.equal((w.confirms[0] as Confirm).line, `${GIT} push --no-follow-tags origin main`);
  const r = await w.ended();
  assert.ok(Date.now() - started < 10_000, 'it waited');
  assert.equal(r.state, 'failed');
  assert.equal(r.needsInput, true, r.output);
  assert.match(r.note, /run its line in a terminal/);
  assert.deepEqual(w.runs.handoff(PROJECT), { program: GIT, args: ['push', '--no-follow-tags', 'origin', 'main'], folder: w.proj, line: r.line });
});

test('Push… sends main to its upstream, a local bare remote here', async (t) => {
  const w = world(t);
  const bare = path.join(w.root, 'remote.git');
  sh(GIT, w.root, ['init', '-q', '--bare', bare]);
  sh(GIT, w.proj, ['remote', 'add', 'origin', bare]);
  sh(GIT, w.proj, ['config', 'branch.main.remote', 'origin']);
  sh(GIT, w.proj, ['config', 'branch.main.merge', 'refs/heads/main']);
  const f = await w.facts();
  const main = f.branches.find((b) => b.name === 'main') as { tip: string };
  const item: Item = { id: `push/main@${main.tip.slice(0, 12)}`, kind: 'push', group: 'yours', wu: null, epic: null, title: 'Main not pushed', branch: 'main', tip: main.tip.slice(0, 7), since: null, why: '', open: 'none', markable: false, worker: null, line: 'git push origin main', text: [] };
  assert.deepEqual(await w.runs.start('push', item, w.view([item]), {}, w.parts), { done: true });
  const r = await w.ended();
  assert.equal(r.state, 'done', r.output);
  assert.equal(execFileSync(GIT, ['rev-parse', 'main'], { cwd: bare, encoding: 'utf8' }).trim(), main.tip);
});

test('Commit… commits the staged rule files with the message he typed and his Reviewed-By trailer; with no rule file staged nothing runs; a hostile message stays one argument', async (t) => {
  const w = world(t);
  const item = await w.unitItem();
  const none = await w.runs.start('commit', item, w.view([item]), { message: 'roster' }, w.parts);
  assert.match((none as { why: string }).why, /no rule-bearing file is staged/);
  // A roster change staged in the unit's folder (rule-bearing whatever the policy lists).
  writeFileSync(path.join(w.w1, '.keel', 'mr-allowed'), 'username: vu\nusername: second\n');
  sh(GIT, w.w1, ['add', '.keel/mr-allowed']);
  const message = "chore: add a second signer; $(touch /tmp/pwned) `id` 'q' \"d\" --amend";
  assert.deepEqual(await w.runs.start('commit', item, w.view([item]), { message }, w.parts), { done: true });
  const c = w.confirms[0] as Confirm;
  assert.equal(c.folder, w.w1);
  assert.match(c.detail, /Rule-bearing: \.keel\/mr-allowed/);
  const r = await w.ended();
  assert.equal(r.state, 'done', r.output);
  const body = execFileSync(GIT, ['log', '-1', '--format=%B', WU], { cwd: w.proj, encoding: 'utf8' });
  assert.ok(body.startsWith(message), body);
  assert.match(body, /Reviewed-By: username vu/);
  assert.equal(existsSync('/tmp/pwned'), false);
});

test('a message or a reason he did not type acceptably runs nothing: empty, starting with -, two lines, a hidden character', async (t) => {
  const w = world(t);
  const item = await w.unitItem();
  for (const reason of ['', '  ', '--confirm-waiver x', 'two\nlines', 'bidi ‮', 'x'.repeat(501)]) {
    const r = await w.runs.start('waive', item, w.view([item]), { reason }, w.parts);
    assert.equal(r.done, false, JSON.stringify(reason));
  }
  const bad = await w.runs.start('waive-confirm', item, w.view([item]), { reason: 'ok', code: 'ABCDEF012345' }, w.parts);
  assert.equal(bad.done, false);
  assert.deepEqual(w.runs.list(), []);
});

test('an item a kind does not apply to runs nothing: a plan cannot be signed, a result to sign cannot be merged', async (t) => {
  const w = world(t);
  const item = await w.unitItem();
  assert.deepEqual(await w.runs.start('merge', item, w.view([item]), {}, w.parts), { done: false, why: 'only a signed result or a task is merged' });
  const plan: Item = { ...item, kind: 'plan', title: 'Plan to read' };
  assert.deepEqual(await w.runs.start('sign', plan, w.view([plan]), {}, w.parts), { done: false, why: 'only a result to sign is signed off' });
  assert.equal(w.confirms.length, 0);
});

test('the list draws the merge item the runs act on: a signed unit is Result to merge, by the real reader', async (t) => {
  const w = world(t);
  const tip = rev(w.proj, WU);
  sh(GIT, w.proj, ['notes', '--ref=cr', 'add', '-m', '{"schema":"cr/v1","verdict":"PASS","blockers":0,"importants":0}', tip]);
  sh(GIT, w.proj, ['notes', '--ref=mr', 'add', '-m', '{}', tip]);
  const f = await w.facts();
  const items = itemsOf({ git: f, router: heard, sent: new Set() });
  const it = items.find((i) => i.kind === 'result') as Item;
  assert.equal(it.title, 'Result to merge');
  assert.deepEqual(await w.runs.start('merge', it, w.view(items), {}, w.parts), { done: true });
  assert.equal((await w.ended()).state, 'done');
});

test('Sign off the epic…: with several archived results he chooses the one he read (cancel runs nothing); a key signer is told to touch the key; the line names that report', async (t) => {
  const w = world(t);
  // The roster on main lists vu with a key: keel signs with it, and the confirm says to touch it.
  writeFileSync(path.join(w.proj, '.keel', 'mr-allowed'), 'key: vu sk-ssh-ed25519@openssh.com AAAAGnNrLXNzaC1lZDI1NTE5QG9wZW5zc2guY29t vu@mac\n');
  sh(GIT, w.proj, ['add', '-A']);
  sh(GIT, w.proj, ['commit', '-q', '-m', 'roster: a key']);
  const archive = mk(path.join(w.epic, 'docs', '.archive'));
  for (const d of ['2026-11-20', '2026-11-29']) {
    writeFileSync(path.join(archive, `${d}-e-a-epic-result.html`), `<!doctype html>\n<title>E-A ${d}</title>\n`);
    writeFileSync(path.join(archive, `${d}-e-a-epic-result.yaml`), `artifact: epic-result\nstatus: ready\nid: E-A\npage: ${d}-e-a-epic-result.html\n`);
  }
  const tip = rev(w.proj, 'epic/E-A');
  const item: Item = { id: `epic-result/E-A@${tip.slice(0, 12)}`, kind: 'epic-result', group: 'yours', wu: null, epic: 'E-A', title: 'Epic result to sign', branch: 'epic/E-A', tip: tip.slice(0, 7), since: null, why: '', open: 'archive', markable: false, worker: null, line: null, text: [] };
  const offered: string[][] = [];
  w.answer.choose = null;
  const parts: RunParts = { ...w.parts, choose: async (_t, _m, options) => (offered.push([...options]), w.answer.choose) };
  assert.deepEqual(await w.runs.start('sign', item, w.view([item]), {}, parts), { done: false, why: 'cancelled: nothing ran' });
  assert.deepEqual(offered[0], ['docs/.archive/2026-11-20-e-a-epic-result.html', 'docs/.archive/2026-11-29-e-a-epic-result.html']);
  assert.equal(w.confirms.length, 0);
  w.answer.choose = 1;
  w.answer.confirm = false;
  assert.deepEqual(await w.runs.start('sign', item, w.view([item]), {}, parts), { done: false, why: 'cancelled: nothing ran' });
  const c = w.confirms[0] as Confirm;
  assert.equal(c.folder, w.epic);
  assert.equal(c.line, `${KEEL} mr confirm epic ${tip} --as vu --report docs/.archive/2026-11-29-e-a-epic-result.html`);
  assert.match(c.detail, /signs with a key: touch it/);
  assert.deepEqual(w.runs.list(), []);
});

test('review round 1: Commit… binds the staged content he confirmed - a re-stage of other content under the same path after the confirm runs nothing', async (t) => {
  const w = world(t);
  const item = await w.unitItem();
  writeFileSync(path.join(w.w1, '.keel', 'mr-allowed'), 'username: vu\nusername: second\n');
  sh(GIT, w.w1, ['add', '.keel/mr-allowed']);
  const tip = rev(w.proj, WU);
  const restage: RunParts = {
    ...w.parts,
    confirm: async () => {
      writeFileSync(path.join(w.w1, '.keel', 'mr-allowed'), 'username: vu\nusername: intruder\n');
      sh(GIT, w.w1, ['add', '.keel/mr-allowed']);
      return true;
    },
  };
  const r = await w.runs.start('commit', item, w.view([item]), { message: 'chore: a second signer' }, restage);
  assert.deepEqual(r, { done: false, why: 'the staged content changed since the check: nothing ran' });
  assert.equal(rev(w.proj, WU), tip, 'nothing was committed');
  assert.deepEqual(w.runs.list(), []);
});

test('review round 1: Push… never sends a tag along (push.followTags on), and a remote changed during the dialog runs nothing', async (t) => {
  const w = world(t);
  const bare = path.join(w.root, 'remote.git');
  const other = path.join(w.root, 'other.git');
  sh(GIT, w.root, ['init', '-q', '--bare', bare]);
  sh(GIT, w.root, ['init', '-q', '--bare', other]);
  sh(GIT, w.proj, ['remote', 'add', 'origin', bare]);
  sh(GIT, w.proj, ['remote', 'add', 'other', other]);
  sh(GIT, w.proj, ['config', 'branch.main.remote', 'origin']);
  sh(GIT, w.proj, ['config', 'branch.main.merge', 'refs/heads/main']);
  sh(GIT, w.proj, ['config', 'push.followTags', 'true']);
  sh(GIT, w.proj, ['tag', '-a', '-m', 'a release', 'v9.9.9', 'main']);
  const f = await w.facts();
  const main = f.branches.find((b) => b.name === 'main') as { tip: string };
  const item: Item = { id: `push/main@${main.tip.slice(0, 12)}`, kind: 'push', group: 'yours', wu: null, epic: null, title: 'Main not pushed', branch: 'main', tip: main.tip.slice(0, 7), since: null, why: '', open: 'none', markable: false, worker: null, line: 'git push origin main', text: [] };
  const switching: RunParts = {
    ...w.parts,
    confirm: async () => {
      sh(GIT, w.proj, ['config', 'branch.main.remote', 'other']);
      return true;
    },
  };
  assert.deepEqual(await w.runs.start('push', item, w.view([item]), {}, switching), { done: false, why: "main's remote changed since the check: nothing ran" });
  sh(GIT, w.proj, ['config', 'branch.main.remote', 'origin']);
  assert.deepEqual(await w.runs.start('push', item, w.view([item]), {}, w.parts), { done: true });
  assert.equal((w.confirms[0] as Confirm).line, `${GIT} push --no-follow-tags origin main`);
  const r = await w.ended();
  assert.equal(r.state, 'done', r.output);
  assert.equal(execFileSync(GIT, ['rev-parse', 'main'], { cwd: bare, encoding: 'utf8' }).trim(), main.tip);
  assert.equal(execFileSync(GIT, ['tag', '--list'], { cwd: bare, encoding: 'utf8' }), '', 'no tag reached the remote');
  assert.equal(execFileSync(GIT, ['for-each-ref', 'refs/heads/'], { cwd: other, encoding: 'utf8' }), '');
});

test('review round 1: run.get sends only the listed project\'s run and only its last words; a stopped sign-off says to check whether it landed', async (t) => {
  const w = world(t);
  const item = await w.unitItem('Result to merge');
  writeFileSync(path.join(w.root, 'hooks', 'pre-merge-commit'), `#!/bin/sh\n/usr/bin/yes 0123456789 | /usr/bin/head -c 300000\nexec /bin/sleep 300\n`);
  chmodSync(path.join(w.root, 'hooks', 'pre-merge-commit'), 0o755);
  assert.deepEqual(await w.runs.start('merge', item, w.view([item]), {}, w.parts), { done: true });
  assert.ok(await within(10_000, () => (w.runs.list(PROJECT)[0]?.cut ?? false)), 'the words were never cut for the window');
  const seen = w.runs.list(PROJECT)[0] as Run;
  assert.equal(seen.output.length, 16_000);
  assert.deepEqual(w.runs.list('p00000000'), []);
  await w.runs.stop(PROJECT, async () => true);
  await w.ended();
});
