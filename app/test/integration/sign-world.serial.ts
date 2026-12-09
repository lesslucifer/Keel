// E-APPSIGN's epic test twin (W5, DEC-82): the world of e2e/sign-world.ts walked through the main part as
// the shell wires it - the real git reader and item rules, screen 3's read and Code changes, and run/run.ts
// with the real keel and git - with a recorded confirm in place of the macOS dialog. Each step holds what the
// Playwright walk (e2e/appsign.e2e.spec.ts) looks for on screen: the task merged into its unit; a refused
// confirm runs nothing; screen 3's badges and the code-changes page; Commit… of a staged rule file with the
// message he typed; Sign off… landing the mr note (the path the owner saw do nothing at W4's live check);
// Merge…; the epic signed off on the archived result he chooses, merged into main and pushed; each item
// leaving on its own source; and a run's https address drawn as a link, another scheme as text.
// A serial test (E-APPLIVE close): about 9 s of real keel and git alone, it passed the parallel run's 20 s limit
// whenever keel check's rust stage and the parallel pool loaded the machine (the owner's push of e363826d), so it
// runs after the pool, one file at a time, under the serial run's 60 s.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Runs, type Confirm, type RunParts } from '../../src/main/run/run.ts';
import { GitReader } from '../../src/main/reader/git.ts';
import { emptyView } from '../../src/main/reader/view.ts';
import { readUnit, writeChanges, type UnitParts } from '../../src/main/unit/unit.ts';
import { openFileSink } from '../../src/main/alerter/seams.ts';
import { splitLinks } from '../../src/shared/link-text.ts';
import { itemsOf } from '../../src/shared/items.ts';
import type { GitFacts, Item, Run, RouterView, Unit, View } from '../../src/shared/contract.ts';
import { makeSignWorld, PROMPT, EPIC_BRANCH, EPIC_REPORT, LINK, OTHER_SCHEME, RULE_FILE, RULE_MESSAGE, SIGNER, TASK, UNIT } from '../../e2e/sign-world.ts';
import { sinkLines } from '../../e2e/world.ts';
import { within } from '../support/fs.ts';

const PROJECT = 'p0sign001';
const quiet: RouterView = { run: null, n: 0, values: {}, heard: false, lastAt: null, problem: null };

test('the epic walk\'s sign world through the main part: a task merged, a rule file committed, a unit signed and merged, the epic signed, merged into main and pushed', async (t) => {
  const w = makeSignWorld('sign-twin');
  t.after(() => w.close());
  const runOptions = { path: [path.dirname(w.git), path.dirname(w.keel), '/usr/bin', '/bin'], source: { HOME: w.root, LANG: 'C' } };
  const confirms: Confirm[] = [];
  const answer = { confirm: true, choose: 0 as number | null };
  const runs = new Runs(() => undefined);
  const parts: RunParts = {
    appDir: w.appDir,
    project: { id: PROJECT, path: w.project },
    git: w.git,
    keel: w.keel,
    runOptions,
    confirm: async (c) => (confirms.push(c), answer.confirm),
    choose: async () => answer.choose,
  };
  const unitParts: UnitParts = { appDir: w.appDir, project: { id: PROJECT, path: w.project }, git: w.git, keel: w.keel, runOptions, openUrl: async (url) => openFileSink(w.openSink)(url) };
  const facts = async (): Promise<GitFacts> => new GitReader(w.project, runOptions).read(w.git);
  const listed = async (): Promise<{ f: GitFacts; items: Item[]; view: View }> => {
    const f = await facts();
    const items = itemsOf({ git: f, router: quiet, sent: new Set() });
    return { f, items, view: { ...emptyView(), project: { id: PROJECT, name: w.name }, git: f, items } };
  };
  const titles = async () => (await listed()).items.filter((i) => i.group === 'yours').map((i) => i.title);
  const find = async (title: string) => {
    const l = await listed();
    const it = l.items.find((i) => i.title === title);
    assert.ok(it !== undefined, `no ${title} in ${JSON.stringify(l.items.map((i) => i.title))}`);
    return { ...l, it };
  };
  let ran = 0;
  /** Start `kind` on the item titled `title` and wait for its end; the run's record. */
  const run = async (kind: Parameters<Runs['start']>[0], title: string, typed: Record<string, string> = {}, p: RunParts = parts): Promise<Run> => {
    const { it, view } = await find(title);
    const a = await runs.start(kind, it, view, typed, p);
    assert.deepEqual(a, { done: true }, `${kind} on ${title}`);
    ran++;
    assert.ok(await within(60_000, () => runs.list().filter((r) => r.state !== 'running').length >= 1 && runs.list().every((r) => r.state !== 'running')), `${kind} never ended`);
    await new Promise((r) => setTimeout(r, 300));
    return runs.list()[0] as Run;
  };

  // The terminal's shells start with a startup file and the walk's prompt in HOME (no zsh new-user menu); E-APPBUILD.W9:
  // the same file puts the world's git and keel first on the login-shell PATH the app reads.
  for (const f of ['.zshrc', '.bashrc', '.bash_profile']) assert.equal(readFileSync(path.join(w.root, f), 'utf8'), `PS1='${PROMPT}'\nexport PATH='${path.dirname(w.git)}':'${path.dirname(w.keel)}':"$PATH"\n`, f);

  // The app's environment points zsh at the world's startup files, whatever ZDOTDIR the caller has (the owner's run).
  const env = w.appEnv({ ZDOTDIR: '/Users/someone', HOME: '/Users/someone', PATH: '/usr/bin' });
  assert.deepEqual([env.HOME, env.ZDOTDIR], [w.root, w.root]);
  // Nor the caller's git config or shell hooks (W5 fix-PASS nits): XDG_CONFIG_HOME is the world's, the system
  // gitconfig is off, and BASH_ENV, ENV and SSH_AUTH_SOCK never reach the app or its shell.
  const leaky = w.appEnv({ XDG_CONFIG_HOME: '/Users/someone/.config', GIT_CONFIG_NOSYSTEM: '0', BASH_ENV: '/x', ENV: '/x', SSH_AUTH_SOCK: '/x.sock', PATH: '/usr/bin' });
  assert.deepEqual([leaky.XDG_CONFIG_HOME, leaky.GIT_CONFIG_NOSYSTEM], [w.root, '1']);
  for (const k of ['BASH_ENV', 'ENV', 'SSH_AUTH_SOCK']) assert.equal(leaky[k], undefined, k);

  // 1. The task, listed as Task into its work unit; a refused confirm runs nothing; Merge task… merges it in the unit's folder; it leaves.
  assert.deepEqual(await titles(), ['Task into its work unit']);
  answer.confirm = false;
  {
    const { it, view } = await find('Task into its work unit');
    assert.deepEqual(await runs.start('merge', it, view, {}, parts), { done: false, why: 'cancelled: nothing ran' });
  }
  assert.equal((confirms[0] as Confirm).folder, w.folders.unit);
  assert.deepEqual(runs.list(), [], 'a refused confirm runs nothing');
  const unitBefore = w.tip(UNIT.branch);
  answer.confirm = true;
  const task = await run('merge', 'Task into its work unit');
  assert.equal(task.state, 'done', task.output);
  assert.match((confirms.at(-1) as Confirm).line, new RegExp(`merge --no-ff .*${TASK.branch}$`));
  assert.notEqual(w.tip(UNIT.branch), unitBefore);
  assert.ok(existsSync(path.join(w.folders.unit, TASK.file)));
  // The merge's words (the world's post-merge hook) carry an https address, drawn as a link; another scheme stays text.
  assert.ok(task.output.includes(LINK), task.output);
  assert.deepEqual(splitLinks(task.output).filter((p) => p.link).map((p) => p.text), [LINK]);
  assert.ok(task.output.includes(OTHER_SCHEME));
  assert.deepEqual(await titles(), []);

  // 2. The unit reviewed (a PASS review note on its tip): Result to sign. Screen 3 reads it; Code changes opens one page under the app folder.
  w.review(w.folders.unit);
  assert.deepEqual(await titles(), ['Result to sign']);
  {
    const { it, f } = await find('Result to sign');
    const u = await readUnit(it, f, unitParts);
    assert.equal(u.found, true, JSON.stringify(u));
    const unit = (u as { found: true; unit: Unit }).unit;
    assert.equal(unit.files, 4);
    assert.deepEqual(unit.docs.map((x) => x.path).sort(), [UNIT.report, UNIT.report.replace(/\.html$/, '.yaml')]);
    assert.equal(unit.review?.verdict, 'PASS');
    assert.equal(unit.target, EPIC_BRANCH);
    // keel's own gate read (K1): the review green, the sign-off missing.
    const check = (id: string) => unit.gate.checks.find((x) => x.id === id);
    assert.equal(check('3·review')?.verdict, 'green');
    assert.equal(check('8·manual-review')?.verdict, 'red');
    assert.match(check('8·manual-review')?.failures[0]?.what ?? '', /no mr\/v1 note/);
    assert.deepEqual(await writeChanges(it, f, unitParts), { done: true });
    const opened = sinkLines(w.openSink);
    assert.equal(opened.length, 1);
    const page = fileURLToPath(opened[0]?.url as string);
    assert.ok(page.startsWith(w.appDir + path.sep), page);
    assert.match(readFileSync(page, 'utf8'), /src\/b\.py/);
  }

  // 3. A rule file staged in the unit's folder; Commit… with the message he typed commits it with his Reviewed-By trailer.
  //    The tip moved: the review is on the old tip, so the item leaves until the unit is reviewed again.
  w.stageRuleFile(w.folders.unit);
  const committed = await run('commit', 'Result to sign', { message: RULE_MESSAGE });
  assert.equal(committed.state, 'done', committed.output);
  assert.match((confirms.at(-1) as Confirm).detail, new RegExp(`Rule-bearing: ${RULE_FILE.replace('.', '\\.')}`));
  const body = w.gitIn(w.project, 'log', '-1', '--format=%B', UNIT.branch);
  assert.ok(body.startsWith(RULE_MESSAGE), body);
  assert.match(body, new RegExp(`Reviewed-By: username ${SIGNER}`));
  assert.deepEqual(await titles(), []);
  w.review(w.folders.unit);
  assert.deepEqual(await titles(), ['Result to sign']);

  // 4. Sign off…: the confirm shows the epic's folder and keel's full line; the run lands the mr note; Result to merge.
  const tip = w.tip(UNIT.branch);
  const signed = await run('sign', 'Result to sign');
  const c = confirms.at(-1) as Confirm;
  assert.equal(c.folder, w.folders.epic);
  assert.equal(c.line, `${w.keel} mr confirm wu ${tip} --as ${SIGNER} --target ${EPIC_BRANCH} --report ${UNIT.report}`);
  assert.equal(signed.state, 'done', signed.output);
  assert.equal(w.hasNote('mr', UNIT.branch), true, 'the sign-off landed');
  assert.deepEqual(await titles(), ['Result to merge']);

  // 5. Merge…: the unit merged into the epic in the epic's folder; it leaves.
  const merged = await run('merge', 'Result to merge');
  assert.equal(merged.state, 'done', merged.output);
  assert.equal(w.gitIn(w.project, 'merge-base', '--is-ancestor', UNIT.branch, EPIC_BRANCH), '');
  assert.deepEqual(await titles(), []);

  // 6. The epic's result archived and reviewed: Epic result to sign. Sign off the epic… on that report.
  w.archiveEpicResult();
  assert.deepEqual(await titles(), ['Epic result to sign']);
  const epicTip = w.tip(EPIC_BRANCH);
  const epicSigned = await run('sign', 'Epic result to sign');
  assert.equal((confirms.at(-1) as Confirm).line, `${w.keel} mr confirm epic ${epicTip} --as ${SIGNER} --report ${EPIC_REPORT}`);
  assert.equal(epicSigned.state, 'done', epicSigned.output);
  assert.deepEqual(await titles(), ['Epic result to merge']);

  // 7. Merge into main…, then Push…: main reaches the bare upstream and Main not pushed leaves.
  const intoMain = await run('merge', 'Epic result to merge');
  assert.equal(intoMain.state, 'done', intoMain.output);
  assert.equal((confirms.at(-1) as Confirm).folder, w.project);
  assert.deepEqual(await titles(), ['Main not pushed']);
  const pushed = await run('push', 'Main not pushed');
  assert.equal(pushed.state, 'done', pushed.output);
  assert.equal(w.upstreamMain(), w.tip('main'));
  assert.deepEqual(await titles(), []);
  assert.equal(ran, 7);
});
