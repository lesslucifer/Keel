// E-APPLIVE.W3, a press on a router item at its real boundary (the sign-world pattern): a temp repository
// with the real keel and git (e2e/sign-world.ts), its store written by the real scripts/router-app.sh, read
// by the app's own view reader (git facts, today's list, the store, the floor), and live/act.ts's press with
// today's run path (run/run.ts) behind the predefined actions. The macOS dialogs, the terminal and the answer
// function are recorded fakes: nothing here opens a window, and a declined confirm runs nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ViewReader } from '../../src/main/reader/view.ts';
import { Runs, type Confirm, type RunParts } from '../../src/main/run/run.ts';
import { act, copyAnswer, NO_ROUTER, noRouter, routerAnswer, openLink, readWorktrees, type ActParts, type AnswerFn, type Review } from '../../src/main/live/act.ts';
import type { LiveLinkTarget } from '../../src/shared/contract.ts';
import { makeSignWorld, RULE_FILE, RULE_MESSAGE, SIGNER, TASK, UNIT, EPIC_BRANCH } from '../../e2e/sign-world.ts';
import { afterStart, bareItem as bare, fakeClaude, onPath, routerApp, routerItem } from '../support/router.ts';
import { RouterApp } from '../../src/main/router/app.ts';
import { pidAlive, psStart, type StartOf } from '../../src/main/router/run-file.ts';
import { fileURLToPath } from 'node:url';
import { REPO } from '../support/fs.ts';
import { realpathSync } from 'node:fs';
import { answerOfRow, closeRecords, pressOfRow, recordAt } from '../../src/main/history/record.ts';
import { PressRecorder, recordRun, recordTerminal } from '../../src/main/history/presses.ts';
import { routerFolder } from '../../src/main/router/args.ts';

const PROJECT = 'p0items01';

/** The sign world with router-app.sh in its main checkout, a started store, the reader, the run path and the recorded seams. */
function itemsWorld(t: { after: (fn: () => void) => void }) {
  const w = makeSignWorld('items-act');
  t.after(() => w.close());
  t.after(closeRecords);
  mkdirSync(path.join(w.project, 'scripts'), { recursive: true });
  copyFileSync(path.join(REPO, 'scripts', 'router-app.sh'), path.join(w.project, 'scripts', 'router-app.sh'));
  chmodSync(path.join(w.project, 'scripts', 'router-app.sh'), 0o755);
  // Untracked in the world's main checkout, as the router's own .router/ is: git status there stays clean.
  writeFileSync(path.join(w.root, 'ignore'), '.router/\nscripts/router-app.sh\n');
  w.gitIn(w.project, 'config', 'core.excludesFile', path.join(w.root, 'ignore'));
  routerApp(w.project, 'start', 'keel-w3');
  routerApp(w.project, 'sync', 'end');
  const runOptions = { path: [path.dirname(w.git), path.dirname(w.keel), '/usr/bin', '/bin'], source: { HOME: w.root, LANG: 'C' } };
  const reader = new ViewReader({ project: async () => ({ id: PROJECT, name: w.name, path: w.project }), git: async () => w.git, runOptions });
  const confirms: Confirm[] = [];
  const reviews: Review[] = [];
  const answers: Array<[string, string, unknown]> = [];
  const said = { confirm: false, review: false };
  const seen = { terminal: [] as Array<[string, string | null]>, opened: [] as LiveLinkTarget[] };
  const runs = new Runs(() => undefined);
  const runParts: RunParts = { appDir: w.appDir, project: { id: PROJECT, path: w.project }, git: w.git, keel: w.keel, runOptions, confirm: async (c) => (confirms.push(c), said.confirm), choose: async () => 0 };
  const recordedAnswer: AnswerFn = async (item, action, input) => (answers.push([item, action, input]), { done: true });
  const parts = (answer: AnswerFn = recordedAnswer): ActParts => ({
    view: () => reader.view(),
    main: async () => w.project,
    worktrees: (main) => readWorktrees(w.git, main, runOptions),
    run: (kind, item, view, typed) => runs.start(kind, item, view, typed, runParts),
    terminal: async (folder, line) => (seen.terminal.push([folder, line]), { done: true }),
    review: async (r) => (reviews.push(r), said.review),
    answer,
    open: async (target) => (seen.opened.push(target), { done: true }),
  });
  const put = async (item: Record<string, unknown>) => {
    routerItem(w.project, item);
    await reader.read();
  };
  /** E-APPHIST.W2: the project's record, as the app keeps it. */
  const record = () => recordAt(routerFolder(w.appDir, realpathSync(w.project)));
  return { w, reader, confirms, reviews, answers, said, seen, runs, runParts, parts, put, record };
}


test('a predefined sign-off on a result branch at its tip reaches Sign off…\'s checks and dialog; merge, rule-commit and push resolve to their git items; a moved tip or nothing to sign runs nothing', async (t) => {
  const x = itemsWorld(t);
  const { w } = x;
  w.review(w.folders.unit);
  const tip = w.tip(UNIT.branch);
  const taskTip = w.tip(TASK.branch);
  await x.put(
    bare('w1-result', {
      'needs-user': true,
      actions: [
        { id: 'sign', label: 'Sign off', level: 'predefined', kind: 'sign-off', branch: UNIT.branch, tip },
        { id: 'merge', label: 'Merge', level: 'predefined', kind: 'merge', branch: UNIT.branch, tip },
        { id: 'task', label: 'Merge the task', level: 'predefined', kind: 'merge', branch: TASK.branch, tip: taskTip },
        { id: 'commit', label: 'Commit rule files', level: 'predefined', kind: 'rule-commit', branch: UNIT.branch },
        { id: 'push', label: 'Push main', level: 'predefined', kind: 'push' },
        { id: 'epic', label: 'Sign the epic', level: 'predefined', kind: 'sign-off', branch: EPIC_BRANCH, tip: w.tip(EPIC_BRANCH) },
      ],
    }),
  );
  const p = x.parts();
  // Sign off: today's checks, then today's dialog with the line E-APPSIGN builds; declined, nothing runs.
  assert.deepEqual(await act(p, { item: 'w1-result', action: 'sign' }), { done: false, why: 'cancelled: nothing ran' });
  const sign = x.confirms.at(-1) as Confirm;
  assert.equal(sign.title, 'Sign off the work unit');
  assert.match(sign.line, new RegExp(`keel mr confirm wu ${tip} --as vu --target ${EPIC_BRANCH} --report ${UNIT.report}`));
  assert.equal(w.hasNote('mr', UNIT.branch), false, 'a declined confirm signs nothing');
  // Merge: the unit is not signed, so git shows no merge item at that tip.
  assert.deepEqual(await act(p, { item: 'w1-result', action: 'merge' }), { done: false, why: 'nothing to merge at that tip: the list shows it as it is now' });
  // A task's merge resolves to its task item and today's Merge task… dialog.
  assert.deepEqual(await act(p, { item: 'w1-result', action: 'task' }), { done: false, why: 'cancelled: nothing ran' });
  assert.match((x.confirms.at(-1) as Confirm).line, new RegExp(`merge --no-ff .*${TASK.branch}$`));
  // Commit rule files: the message from the row's text box, as Commit… takes it.
  w.stageRuleFile(w.folders.unit);
  const bare_ = await act(p, { item: 'w1-result', action: 'commit' });
  assert.equal(bare_.done, false);
  assert.match((bare_ as { why: string }).why, /commit message is empty/);
  assert.deepEqual(await act(p, { item: 'w1-result', action: 'commit', text: RULE_MESSAGE }), { done: false, why: 'cancelled: nothing ran' });
  assert.match((x.confirms.at(-1) as Confirm).detail, new RegExp(`Rule-bearing: ${RULE_FILE.replace('.', '\\.')}`));
  // Push: main is not ahead of its upstream, so there is nothing to push.
  assert.deepEqual(await act(p, { item: 'w1-result', action: 'push' }), { done: false, why: 'nothing to push: the list shows main as it is now' });
  // The epic has no review: git shows nothing to sign there.
  const before = x.confirms.length;
  assert.deepEqual(await act(p, { item: 'w1-result', action: 'epic' }), { done: false, why: 'nothing to sign at that tip: the list shows it as it is now' });
  // The tip moves: the sign-off finds nothing at the tip the router named; no dialog opens.
  w.gitIn(w.folders.unit, 'commit', '-q', '--allow-empty', '-m', 'moved');
  await x.reader.read();
  assert.deepEqual(await act(p, { item: 'w1-result', action: 'sign' }), { done: false, why: 'nothing to sign at that tip: the list shows it as it is now' });
  assert.equal(x.confirms.length, before, 'no dialog for a refusal');
  assert.equal(x.runs.list().length, 0, 'nothing ran');
});

test('epic review round 1, the owner\'s bug: a rule-commit on a work unit branch with no review yet, checked out in a linked worktree with rule files staged there, commits there with his Reviewed-By trailer', async (t) => {
  const x = itemsWorld(t);
  const { w } = x;
  // No review note on the tip: the list holds no result item for the branch (the rule commit comes before the review).
  const before = w.tip(UNIT.branch);
  await x.put(bare('w1-rules', { 'needs-user': true, actions: [{ id: 'commit', label: 'Commit the rule files', level: 'predefined', kind: 'rule-commit', branch: UNIT.branch }] }));
  assert.equal(x.reader.view().items.some((i) => i.branch === UNIT.branch && i.kind === 'result'), false);
  w.stageRuleFile(w.folders.unit);
  x.said.confirm = true;
  const p = x.parts();
  assert.deepEqual(await act(p, { item: 'w1-rules', action: 'commit', text: RULE_MESSAGE }), { done: true });
  const c = x.confirms.at(-1) as Confirm;
  assert.equal(c.title, 'Commit the rule files');
  assert.equal(c.folder, w.folders.unit, 'the folder git worktree list gives the branch, not the main checkout');
  assert.match(c.detail, new RegExp(`Rule-bearing: ${RULE_FILE.replace('.', '\\.')}`));
  const ok = await new Promise<boolean>((resolve) => {
    const end = Date.now() + 15_000;
    const poll = () => (x.runs.list().some((r) => r.state !== 'running') ? resolve(true) : Date.now() > end ? resolve(false) : setTimeout(poll, 50));
    poll();
  });
  assert.ok(ok, 'the run never ended');
  const run = x.runs.list()[0];
  assert.equal(run?.state, 'done', run?.output);
  assert.notEqual(w.tip(UNIT.branch), before, 'the branch tip moved');
  const body = w.gitIn(w.project, 'log', '-1', '--format=%B', UNIT.branch);
  assert.ok(body.startsWith(RULE_MESSAGE), body);
  assert.match(body, new RegExp(`Reviewed-By: username ${SIGNER}`));
  // A branch the list does not hold is refused, and nothing runs.
  await x.put(bare('w9-rules', { actions: [{ id: 'commit', label: 'Commit', level: 'predefined', kind: 'rule-commit', branch: 'wu/E-A/w9-none' }] }));
  assert.deepEqual(await act(p, { item: 'w9-rules', action: 'commit', text: RULE_MESSAGE }), { done: false, why: 'nothing to commit on that branch: the list shows it as it is now' });
  assert.equal(x.runs.list().length, 1);
});

test('a normal action is typed on one press in the app\'s terminal, never run (his Return runs it), in its folder; needs review asks first; the floor raises a push; a folder gone is refused', async (t) => {
  const x = itemsWorld(t);
  const { w } = x;
  const scratch = path.join(w.root, 'scratch');
  w.gitIn(w.project, 'worktree', 'add', '-q', '-b', 'wu/E-A/w9-scratch', scratch, 'main');
  await x.put(
    bare('cmds', {
      actions: [
        { id: 'test', label: 'Run the tests', level: 'normal', line: 'cargo test -q', folder: w.folders.unit, why: 'Check it once more.' },
        { id: 'clean', label: 'Remove the scratch', level: 'needs-review', line: 'git clean -fdx target', folder: w.project, why: 'It deletes files; read it first.' },
        { id: 'push', label: 'Push the branch', level: 'normal', line: `git push origin ${UNIT.branch}`, folder: w.folders.unit, why: 'Share it.' },
        { id: 'gone', label: 'In the scratch', level: 'normal', line: 'ls', folder: scratch, why: 'Look.' },
      ],
    }),
  );
  const p = x.parts();
  // The view draws the floor's raise and its reason.
  const row = x.reader.view().live.rows.find((r) => r.id === 'cmds');
  assert.deepEqual(row?.acts.map((a) => [a.id, a.level, a.raised]), [['test', 'normal', null], ['clean', 'needs-review', null], ['push', 'needs-review', 'it pushes'], ['gone', 'normal', null]]);
  // Normal: one press, the terminal gets the folder and the line, no Return.
  assert.deepEqual(await act(p, { item: 'cmds', action: 'test' }), { done: true });
  assert.deepEqual(x.seen.terminal, [[w.folders.unit, 'cargo test -q']]);
  assert.equal(x.reviews.length, 0);
  // Needs review: the dialog shows the line, the folder and why; declined, nothing runs.
  assert.deepEqual(await act(p, { item: 'cmds', action: 'clean' }), { done: false, why: 'cancelled: nothing ran' });
  assert.deepEqual(x.reviews.at(-1), { title: 'Remove the scratch', line: 'git clean -fdx target', folder: w.project, why: 'It deletes files; read it first.', raised: null });
  assert.equal(x.seen.terminal.length, 1);
  x.said.review = true;
  assert.deepEqual(await act(p, { item: 'cmds', action: 'clean' }), { done: true });
  assert.deepEqual(x.seen.terminal.at(-1), [w.project, 'git clean -fdx target']);
  // The floor: the router said normal, the line pushes, so it gets the dialog with the floor's reason.
  x.said.review = false;
  assert.deepEqual(await act(p, { item: 'cmds', action: 'push' }), { done: false, why: 'cancelled: nothing ran' });
  assert.equal(x.reviews.at(-1)?.raised, 'it pushes');
  // A folder git worktree list no longer shows: refused, nothing runs.
  w.gitIn(w.project, 'worktree', 'remove', '--force', scratch);
  const n = x.seen.terminal.length;
  assert.deepEqual(await act(p, { item: 'cmds', action: 'gone' }), { done: false, why: `${scratch} is no longer a folder of this project` });
  assert.equal(x.seen.terminal.length, n);
});

test('an answer reaches the answer function once, checked against the item\'s choices; with no router it is refused in W2\'s words and the item still waits', async (t) => {
  const x = itemsWorld(t);
  await x.put(
    bare('plan', {
      'needs-user': true,
      actions: [
        { id: 'answer', label: 'Approve or change', level: 'predefined', kind: 'answer', prompt: 'Approve the plan?', choices: ['Approve', 'Change'], typed: true },
        { id: 'pick', label: 'Pick', level: 'predefined', kind: 'answer', prompt: 'Which?', choices: ['A', 'B'], typed: false },
        { id: 'test', label: 'Test', level: 'normal', line: 'ls', folder: x.w.project, why: 'Look.' },
      ],
    }),
  );
  const p = x.parts();
  assert.deepEqual(await act(p, { item: 'plan', action: 'answer', choice: 'Approve' }), { done: true });
  assert.deepEqual(await act(p, { item: 'plan', action: 'answer', text: 'Change point two' }), { done: true });
  assert.deepEqual(x.answers, [['plan', 'answer', { choice: 'Approve' }], ['plan', 'answer', { text: 'Change point two' }]]);
  assert.deepEqual(await act(p, { item: 'plan', action: 'answer', choice: 'Ship it' }), { done: false, why: 'that is not one of its choices' });
  assert.deepEqual(await act(p, { item: 'plan', action: 'pick', text: 'C' }), { done: false, why: 'this question takes one of its choices, not a typed answer' });
  assert.deepEqual(await act(p, { item: 'plan', action: 'test', choice: 'A' }), { done: false, why: 'that action takes no answer' });
  assert.equal(x.answers.length, 2, 'the fake untouched by a refusal');
  // The shipped default: no router runs.
  const none = x.parts(noRouter);
  assert.deepEqual(await act(none, { item: 'plan', action: 'answer', choice: 'Approve' }), { done: false, why: NO_ROUTER });
  await x.reader.read();
  assert.equal(x.reader.view().live.rows.find((r) => r.id === 'plan')?.item?.['needs-user'], true, 'the item still waits');
});

test('open goes through Open, terminal opens its folder\'s terminal, attach types claude attach (no Return) with the worker\'s short id; an unknown item or action is refused', async (t) => {
  const x = itemsWorld(t);
  const { w } = x;
  const doc = { kind: 'doc', path: UNIT.report, tip: w.tip(UNIT.branch) };
  await x.put(
    bare('w1', {
      links: [{ label: 'Result', ...doc }, { label: 'Changes', kind: 'diff', branch: UNIT.branch }, { label: 'Issue', kind: 'web', url: 'https://example.com/i' }],
      actions: [
        { id: 'open', label: 'Open the result', level: 'predefined', kind: 'open', link: doc },
        { id: 'term', label: 'Terminal', level: 'predefined', kind: 'terminal', folder: w.folders.unit },
        { id: 'attach', label: 'Attach', level: 'predefined', kind: 'attach', worker: 'e-a-w1' },
      ],
    }),
  );
  const p = x.parts();
  assert.deepEqual(await act(p, { item: 'w1', action: 'open' }), { done: true });
  assert.deepEqual(x.seen.opened, [doc]);
  for (const i of ['0', '1', '2']) assert.deepEqual(await openLink(p, { item: 'w1', index: i }), { done: true });
  assert.deepEqual(x.seen.opened.slice(1).map((o) => o.kind), ['doc', 'diff', 'web']);
  assert.deepEqual(await openLink(p, { item: 'w1', index: '3' }), { done: false, why: 'that item has no such link' });
  assert.deepEqual(await act(p, { item: 'w1', action: 'term' }), { done: true });
  assert.deepEqual(x.seen.terminal.at(-1), [w.folders.unit, null]);
  // No session in the router's values yet: refused.
  assert.deepEqual(await act(p, { item: 'w1', action: 'attach' }), { done: false, why: 'the router names no session claude attach takes for e-a-w1' });
  routerApp(w.project, 'set', 'worker/e-a-w1', '{"state":"waiting","session":"d4b28810-1c2d-4e5f-8a9b-0c1d2e3f4a5b"}');
  await x.reader.read();
  assert.deepEqual(await act(p, { item: 'w1', action: 'attach' }), { done: true });
  assert.deepEqual(x.seen.terminal.at(-1), [w.project, 'claude attach d4b28810']);
  assert.deepEqual(await act(p, { item: 'nope', action: 'open' }), { done: false, why: "that item is not in the router's store now: the screen shows it as it is" });
  assert.deepEqual(await act(p, { item: 'w1', action: 'nope' }), { done: false, why: 'that action is not on w1 now' });
});

/** The join (the W3 plan's beside-w2.at-the-join 1): live.act's answer through routerAnswer, W2's RouterApp, the real host and the fake claude over loopback TCP. */
test('the join: an answer pressed on an item reaches the app\'s router as exactly one stream-json user line; refused in W2\'s words while none runs, and for a project not listed', async (t) => {
  const x = itemsWorld(t);
  const { w } = x;
  await x.put(bare('plan', { 'needs-user': true, actions: [{ id: 'answer', label: 'Approve or change', level: 'predefined', kind: 'answer', prompt: 'Approve the plan?', choices: ['Approve', 'Change'], typed: true }] }));
  mkdirSync(path.join(w.root, 'fake-bin'));
  const claude = fakeClaude(path.join(w.root, 'fake-bin'));
  const record = path.join(w.root, 'record.jsonl');
  const startOf: StartOf = (pid) => (pidAlive(pid) ? (psStart(pid) ?? '') : null);
  const router = new RouterApp({
    appDir: w.appDir,
    claude: async () => claude,
    env: () => ({ PATH: [path.dirname(w.git), path.dirname(onPath('jq')), '/usr/bin', '/bin'].join(':'), HOME: w.root, LANG: 'C', FAKE_CLAUDE_RECORD: record }),
    hostCommand: [process.execPath, path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'main', 'router', 'host-main.ts')],
    confirm: async () => true,
    listen: 'tcp', startOf, ps: () => '', cwdOf: () => w.project, stopWaitMs: 400, killWaitMs: 300,
  });
  const p = x.parts(routerAnswer(async () => w.project, (c, a) => router.answer(c, a)));
  assert.deepEqual(await act(p, { item: 'plan', action: 'answer', choice: 'Approve' }), { done: false, why: NO_ROUTER });
  assert.deepEqual(await router.start(w.project), { done: true });
  assert.deepEqual(await act(p, { item: 'plan', action: 'answer', choice: 'Approve' }), { done: true });
  assert.deepEqual(await act(p, { item: 'plan', action: 'answer', text: 'Change point two' }), { done: true });
  assert.deepEqual(await act(p, { item: 'plan', action: 'answer', choice: 'Ship it' }), { done: false, why: 'that is not one of its choices' });
  const lines = (): string[] => afterStart(record);
  // Until both lines are recorded, bounded generously: the fake boots slower on a loaded machine.
  for (const deadline = Date.now() + 15_000; Date.now() < deadline && lines().length < 2; ) await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(lines().map((l) => (JSON.parse(l) as { type: string; message: { content: string } }).message.content), ['Owner (app): plan answer: Approve', 'Owner (app): plan answer: Change point two']);
  // The epic review (B4, I5): choices the real script puts ("-1", "--force", one with a Default_Ignorable
  // character) and a typed text with a leading - reach the router: the app and the store take one rule.
  await x.put(bare('odd', { 'needs-user': true, actions: [{ id: 'answer', label: 'Pick', level: 'predefined', kind: 'answer', prompt: 'Which?', choices: ['-1', '--force', 'a\u17b4b'], typed: true }] }));
  for (const choice of ['-1', '--force', 'a\u17b4b']) assert.deepEqual(await act(p, { item: 'odd', action: 'answer', choice }), { done: true }, choice);
  assert.deepEqual(await act(p, { item: 'odd', action: 'answer', text: '- no, run W2 first' }), { done: true });
  for (const deadline = Date.now() + 30_000; Date.now() < deadline && lines().length < 6; ) await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(lines().slice(2).map((l) => (JSON.parse(l) as { message: { content: string } }).message.content), ['Owner (app): odd answer: -1', 'Owner (app): odd answer: --force', 'Owner (app): odd answer: a\u17b4b', 'Owner (app): odd answer: - no, run W2 first']);
  const unlisted = x.parts(routerAnswer(async () => ({ why: 'No project is listed.' }), (c, a) => router.answer(c, a)));
  assert.deepEqual(await act(unlisted, { item: 'plan', action: 'answer', choice: 'Approve' }), { done: false, why: 'No project is listed.' });
  assert.equal(lines().length, 6, 'a refusal writes nothing');
  // Stopped before the world goes (its folder is the router's checkout).
  assert.deepEqual(await router.stop(w.project), { done: true });
  assert.deepEqual(await act(p, { item: 'plan', action: 'answer', choice: 'Approve' }), { done: false, why: NO_ROUTER });
  // E-APPHIST.W2: every answer that reached the router's door is kept in the project's record, with where it went
  // and how; one the item's own checks refused (Ship it) never got there, and one for a project not listed neither.
  const kept = x.record().rows('SELECT * FROM answers ORDER BY seq', [], answerOfRow);
  assert.deepEqual(kept.map((a) => [a.item, a.action, a.choice, a.text, a.route, a.sent !== null, a.why]), [
    ['plan', 'answer', 'Approve', null, null, false, NO_ROUTER],
    ['plan', 'answer', 'Approve', null, 'host', true, null],
    ['plan', 'answer', null, 'Change point two', 'host', true, null],
    ['odd', 'answer', '-1', null, 'host', true, null],
    ['odd', 'answer', '--force', null, 'host', true, null],
    ['odd', 'answer', 'a\u17b4b', null, 'host', true, null],
    ['odd', 'answer', null, '- no, run W2 first', 'host', true, null],
    ['plan', 'answer', 'Approve', null, null, false, NO_ROUTER],
  ]);
  assert.ok(kept.every((a) => a.store !== '' && typeof a.item_id === 'number' && typeof a.item_seq === 'number'), 'each stamped with the store, the item and the change that last wrote it');
});

test('E-APPHIST.W2: each press that runs or types something is kept in the project\'s record with its end; a screen button too; a refusal with why', async (t) => {
  const x = itemsWorld(t);
  const { w } = x;
  w.review(w.folders.unit);
  const rec = new PressRecorder({ appDir: w.appDir });
  const seen: Array<[string, string | null]> = [];
  const p: ActParts = {
    ...x.parts(),
    run: (kind, item, view, typed, from) => recordRun(rec, w.project, kind, item, from, (onEnd) => x.runs.start(kind, item, view, typed, x.runParts, onEnd)),
    terminal: (folder, line, from) => (from === undefined ? Promise.resolve({ done: true as const }) : recordTerminal(rec, w.project, folder, line, from, async () => (seen.push([folder, line]), { done: true }))),
  };
  await x.put(
    bare('w1-rules', {
      'needs-user': true,
      actions: [
        { id: 'commit', label: 'Commit the rule files', level: 'predefined', kind: 'rule-commit', branch: UNIT.branch },
        { id: 'test', label: 'Run the tests', level: 'normal', line: 'cargo test -q', folder: w.folders.unit, why: 'Check it.' },
        { id: 'shell', label: 'A terminal', level: 'predefined', kind: 'terminal', folder: w.folders.unit },
      ],
    }),
  );
  // A screen's button on the git item (Waits on you, screen 3): kept as a screen press, by the item's id; declined, refused.
  const result = x.reader.view().items.find((i) => i.kind === 'result');
  assert.ok(result !== undefined);
  assert.deepEqual(await recordRun(rec, w.project, 'sign', result, undefined, (onEnd) => x.runs.start('sign', result, x.reader.view(), {}, x.runParts, onEnd)), { done: false, why: 'cancelled: nothing ran' });
  // A rule commit, confirmed: it runs, and its end (done, exit 0, its folder and line) fills the row.
  w.stageRuleFile(w.folders.unit);
  x.said.confirm = true;
  assert.deepEqual(await act(p, { item: 'w1-rules', action: 'commit', text: RULE_MESSAGE }), { done: true });
  for (const end = Date.now() + 15_000; Date.now() < end && x.record().rows("SELECT * FROM presses WHERE state = 'started'", [], pressOfRow).length > 0; ) await new Promise((r) => setTimeout(r, 50));
  // A normal action typed for his Return; a terminal opened; a second commit with nothing staged refused by its checks.
  assert.deepEqual(await act(p, { item: 'w1-rules', action: 'test' }), { done: true });
  assert.deepEqual(await act(p, { item: 'w1-rules', action: 'shell' }), { done: true });
  const refused = await act(p, { item: 'w1-rules', action: 'commit', text: RULE_MESSAGE });
  assert.equal(refused.done, false);
  const rows = x.record().rows('SELECT * FROM presses ORDER BY seq', [], pressOfRow);
  assert.deepEqual(rows.map((r) => [r.source, r.item, r.action, r.kind, r.level, r.state, r.exit, r.line, r.folder]), [
    ['screen', result.id, 'sign', 'sign', null, 'refused', null, null, null],
    ['item', 'w1-rules', 'commit', 'rule-commit', 'predefined', 'done', 0, rows[1]?.line ?? 'none', w.folders.unit],
    ['item', 'w1-rules', 'test', 'normal', 'normal', 'typed', null, 'cargo test -q', w.folders.unit],
    ['item', 'w1-rules', 'shell', 'terminal', 'predefined', 'opened', null, null, w.folders.unit],
    ['item', 'w1-rules', 'commit', 'rule-commit', 'predefined', 'refused', null, null, null],
  ]);
  assert.match(rows[1]?.line ?? '', /keel mr commit -m/, 'the run\'s own line');
  assert.ok(rows.every((r) => r.ended !== null), 'every one ended');
  assert.equal(rows[0]?.why, 'cancelled: nothing ran');
  assert.equal(rows[4]?.why, (refused as { why: string }).why);
  assert.ok(rows.slice(1).every((r) => r.store !== '' && r.item_seq !== null), 'an item press stamped by the store');
  assert.deepEqual([rows[0]?.store, rows[0]?.item_seq], ['', null], 'a screen press names no store item');
  assert.deepEqual(seen, [[w.folders.unit, 'cargo test -q'], [w.folders.unit, null]]);
});

test('A23: Copy puts on the clipboard exactly the line the host would write, after the answer\'s own checks; a bad answer, another action or no clipboard copies nothing', async (t) => {
  const x = itemsWorld(t);
  await x.put(
    bare('plan', {
      'needs-user': true,
      actions: [
        { id: 'answer', label: 'Approve or change', level: 'predefined', kind: 'answer', prompt: 'Approve the plan?', choices: ['Approve', 'Change'], typed: true },
        { id: 'test', label: 'Test', level: 'normal', line: 'ls', folder: x.w.project, why: 'Look.' },
      ],
    }),
  );
  const copied: string[] = [];
  const p: ActParts = { ...x.parts(), copy: (text) => void copied.push(text) };
  assert.deepEqual(await copyAnswer(p, { item: 'plan', action: 'answer', choice: 'Approve' }), { done: true });
  assert.deepEqual(await copyAnswer(p, { item: 'plan', action: 'answer', text: 'Change point two' }), { done: true });
  assert.deepEqual(copied, ['Owner (app): plan answer: Approve', 'Owner (app): plan answer: Change point two']);
  assert.deepEqual(await copyAnswer(p, { item: 'plan', action: 'answer', choice: 'Ship it' }), { done: false, why: 'that is not one of its choices' });
  assert.deepEqual(await copyAnswer(p, { item: 'plan', action: 'test' }), { done: false, why: 'no answer action test on plan now' });
  assert.deepEqual(await copyAnswer(p, { item: 'gone', action: 'answer', choice: 'Approve' }), { done: false, why: "that item is not in the router's store now: the screen shows it as it is" });
  assert.deepEqual(await copyAnswer(x.parts(), { item: 'plan', action: 'answer', choice: 'Approve' }), { done: false, why: 'the clipboard is not available' });
  assert.equal(copied.length, 2, 'nothing copied on a refusal');
  assert.equal(x.answers.length, 0, 'Copy sends nothing to the router');
});

/** E-APPTALK.W2 (A26): a command's end answer, put by the real script beside its command, is today's answer: Done reaches the app's router. */
test('W2: a command\'s -end answer, put beside its command by the real script, reaches the app\'s router as "Owner (app): <item> <command>-end: Done"; Failed with a text too', async (t) => {
  const x = itemsWorld(t);
  const { w } = x;
  await x.put(bare('run-tests', {
    'needs-user': true,
    actions: [
      { id: 'test', label: 'Run the tests', level: 'normal', line: 'cargo test -q', folder: w.project, why: 'Check W2.' },
      { id: 'test-end', label: 'How did it go?', level: 'predefined', kind: 'answer', prompt: 'How did it go?', choices: ['Done', 'Failed'], typed: true },
    ],
  }));
  mkdirSync(path.join(w.root, 'fake-bin'));
  const claude = fakeClaude(path.join(w.root, 'fake-bin'));
  const record = path.join(w.root, 'record.jsonl');
  const startOf: StartOf = (pid) => (pidAlive(pid) ? (psStart(pid) ?? '') : null);
  const router = new RouterApp({
    appDir: w.appDir,
    claude: async () => claude,
    env: () => ({ PATH: [path.dirname(w.git), path.dirname(onPath('jq')), '/usr/bin', '/bin'].join(':'), HOME: w.root, LANG: 'C', FAKE_CLAUDE_RECORD: record }),
    hostCommand: [process.execPath, path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'main', 'router', 'host-main.ts')],
    confirm: async () => true,
    listen: 'tcp', startOf, ps: () => '', cwdOf: () => w.project, stopWaitMs: 400, killWaitMs: 300,
  });
  const p = x.parts(routerAnswer(async () => w.project, (c, a) => router.answer(c, a)));
  assert.deepEqual(await router.start(w.project), { done: true });
  // Awaited, its failure caught: the world's folder may be gone by then (a stop left running rejected after the test ended).
  t.after(async () => {
    await router.stop(w.project).catch(() => undefined);
  });
  assert.deepEqual(await act(p, { item: 'run-tests', action: 'test-end', choice: 'Done' }), { done: true });
  assert.deepEqual(await act(p, { item: 'run-tests', action: 'test-end', choice: 'Failed' }), { done: true });
  assert.deepEqual(await act(p, { item: 'run-tests', action: 'test-end', text: 'two tests time out' }), { done: true });
  const lines = (): string[] => afterStart(record);
  for (const deadline = Date.now() + 15_000; Date.now() < deadline && lines().length < 3; ) await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(lines().map((l) => (JSON.parse(l) as { message: { content: string } }).message.content), ['Owner (app): run-tests test-end: Done', 'Owner (app): run-tests test-end: Failed', 'Owner (app): run-tests test-end: two tests time out']);
  assert.deepEqual(await router.stop(w.project), { done: true });
});
