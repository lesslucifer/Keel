// E-APPSIGN.W3's value checks and line builder (run/values.ts), pure: each value check, each line's exact
// argv, and property tests over hostile branch names, messages, reasons and codes drawn by a seeded
// generator: a value a check refuses never reaches a line, and a line keeps each value one argument.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { codeOk, commitLine, mergeLine, neededInput, readRoster, identities, pushLine, shown, signLine, signsWithKey, typedWhy, FULL_TIP } from '../../src/main/run/values.ts';
import { parseStaged } from '../../src/main/run/run.ts';
import { keelBranch } from '../../src/shared/names.ts';
import { HOSTILE, hostileString, seeded } from '../support/seeded.ts';

const TIP = 'a'.repeat(40);

test('a typed text: one line, 1-500 characters, no hidden character, never starting with -', () => {
  for (const ok of ['chore: the roster', 'owner ruling: docs only', 'é 漢 😀', 'a-b', 'x'.repeat(500), ' leading space']) assert.equal(typedWhy(ok, 'message'), null, ok);
  for (const bad of ['', '   ', '-m', ' --amend', 'two\nlines', 'tab\there', 'bidi ‮', 'zw​sp', 'x'.repeat(501), '\ud800', 'del\u007f', 'c1\u0085']) assert.notEqual(typedWhy(bad, 'message'), null, JSON.stringify(bad));
});

test('a code is keel\'s 12 lowercase hex digits and nothing else', () => {
  assert.equal(codeOk('0123456789ab'), true);
  for (const bad of ['0123456789AB', '0123456789a', '0123456789abc', ' 0123456789ab', '--accept', '', 7]) assert.equal(codeOk(bad), false, String(bad));
  assert.equal(FULL_TIP.test(TIP), true);
  assert.equal(FULL_TIP.test('A'.repeat(40)), false);
});

test('epic review round 2: who may sign is keel\'s roster/v1 answer, read as data; anything else is no answer', () => {
  const r = readRoster(JSON.stringify({ schema: 'roster/v1', source: 'main:.keel/mr-allowed', signers: [{ identity: 'a@b.c', tier: 'email', key: false }, { identity: 'vu', tier: 'key', key: true }] }));
  assert.ok(r !== null);
  assert.equal(r.source, 'main:.keel/mr-allowed');
  assert.deepEqual(identities(r.entries), ['a@b.c', 'vu']);
  assert.equal(signsWithKey(r.entries, 'vu'), true);
  assert.equal(signsWithKey(r.entries, 'a@b.c'), false);
  for (const bad of ['', 'not json', '{"schema":"roster/v2","source":"x","signers":[]}', '{"schema":"roster/v1","signers":[]}', '{"schema":"roster/v1","source":"x","signers":[{"identity":"vu","tier":"key"}]}', 'null']) assert.equal(readRoster(bad), null, bad);
  // an identity that would read as an option, or that keel's class refuses, is never offered
  assert.deepEqual(identities([{ identity: '--as', tier: 'username', key: false }, { identity: 'v u', tier: 'username', key: false }, { identity: 'ok', tier: 'username', key: false }]), ['ok']);
});

test('each line, exactly: R1 with each waiver step, R3, R2/R4 and the task\'s merge, the push, R5', () => {
  const base = { tip: TIP, id: 'vu', report: 'docs/work/r.html', folder: '/f' };
  assert.deepEqual(signLine({ ...base, level: 'wu', target: 'epic/E-A', waiver: { mode: 'none' } }).args, ['mr', 'confirm', 'wu', TIP, '--as', 'vu', '--target', 'epic/E-A', '--report', 'docs/work/r.html']);
  assert.deepEqual(signLine({ ...base, level: 'wu', target: 'epic/E-A', waiver: { mode: 'waive', reason: 'why', code: null } }).args.slice(-2), ['--waive-review', 'why']);
  assert.deepEqual(signLine({ ...base, level: 'wu', target: 'epic/E-A', waiver: { mode: 'waive', reason: 'why', code: '0123456789ab' } }).args.slice(-4), ['--waive-review', 'why', '--confirm-waiver', '0123456789ab']);
  assert.deepEqual(signLine({ ...base, level: 'epic', target: null, report: 'docs/.archive/e.html', waiver: { mode: 'accept', code: '0123456789ab' } }).args, ['mr', 'confirm', 'epic', TIP, '--as', 'vu', '--report', 'docs/.archive/e.html', '--accept-waiver', '0123456789ab']);
  assert.deepEqual(mergeLine('wu/E-A/w1-x', '/f'), { program: 'git', args: ['merge', '--no-ff', '--no-edit', 'wu/E-A/w1-x'], folder: '/f' });
  assert.deepEqual(mergeLine('wu/E-A/w1-x_probe', '/f').args.at(-1), 'wu/E-A/w1-x_probe');
  assert.deepEqual(mergeLine('epic/E-A', '/f').args.at(-1), 'epic/E-A');
  assert.deepEqual(pushLine('origin', '/f'), { program: 'git', args: ['push', '--no-follow-tags', 'origin', 'main'], folder: '/f' });
  assert.deepEqual(commitLine('msg', 'vu', '/f'), { program: 'keel', args: ['mr', 'commit', '-m', 'msg', '--as', 'vu'], folder: '/f' });
  assert.equal(shown(commitLine("it's $(x)", 'vu', '/f'), '/opt/keel'), "/opt/keel mr commit -m 'it'\\''s $(x)' --as vu");
});

test('the builder refuses what the checks refuse: a short tip, a main merge, a bad report, a remote that is an option, a wrong target', () => {
  const base = { id: 'vu', report: 'docs/r.html', folder: '/f', waiver: { mode: 'none' } as const };
  assert.throws(() => signLine({ ...base, level: 'wu', tip: 'abc1234', target: 'epic/E-A' }));
  assert.throws(() => signLine({ ...base, level: 'wu', tip: TIP, target: null }));
  assert.throws(() => signLine({ ...base, level: 'wu', tip: TIP, target: 'main' }));
  assert.throws(() => signLine({ ...base, level: 'epic', tip: TIP, target: 'epic/E-A' }));
  for (const report of ['/etc/passwd.html', '../x.html', 'docs/../../x.html', '-x.html', 'docs/r.yaml', 'docs//r.html']) assert.throws(() => signLine({ ...base, level: 'wu', tip: TIP, target: 'epic/E-A', report }), report);
  assert.throws(() => signLine({ ...base, level: 'wu', tip: TIP, target: 'epic/E-A', id: '--as' }));
  assert.throws(() => signLine({ ...base, level: 'wu', tip: TIP, target: 'epic/E-A', folder: 'relative' }));
  for (const b of ['main', '-x', 'wu/E-A/--upload-pack=x', 'feature/x', 'wu/E-A/w1..x', 'wu/E-A/w1.lock']) assert.throws(() => mergeLine(b, '/f'), b);
  for (const r of ['', '.', '-o', '--upload-pack=x', 'a b', 'x\n']) assert.throws(() => pushLine(r, '/f'), JSON.stringify(r));
});

test('property: any hostile branch name the builder takes is one keel names, and stays the one last argument', () => {
  const rng = seeded(0x3a3a);
  const alphabet = [...HOSTILE, '/', 'wu/', 'epic/', 'E-A/', '_', '-', '..', '.lock'];
  let taken = 0;
  for (let i = 0; i < 4000; i++) {
    const b = (i % 3 === 0 ? 'wu/E-A/' : i % 3 === 1 ? 'epic/' : '') + hostileString(rng, 16, alphabet);
    let args: string[] | null = null;
    try {
      args = mergeLine(b, '/f').args;
    } catch {
      continue;
    }
    taken++;
    assert.equal(keelBranch(b), true, b);
    assert.equal(args.length, 4);
    assert.equal(args[3], b);
    assert.equal(b.startsWith('-'), false);
  }
  assert.ok(taken > 50, `only ${taken} names taken`);
});

test('property: any hostile message or reason is either refused by the check or carried whole as one argument; never a leading -', () => {
  const rng = seeded(0x5eed);
  let taken = 0;
  for (let i = 0; i < 4000; i++) {
    const m = hostileString(rng, 24);
    const why = typedWhy(m, 'message');
    if (why !== null) {
      assert.throws(() => commitLine(m, 'vu', '/f'));
      assert.throws(() => signLine({ level: 'wu', tip: TIP, id: 'vu', target: 'epic/E-A', report: 'docs/r.html', folder: '/f', waiver: { mode: 'waive', reason: m, code: null } }));
      continue;
    }
    taken++;
    const c = commitLine(m, 'vu', '/f').args;
    assert.equal(c[3], m);
    assert.equal(c.length, 6);
    assert.equal(m.trimStart().startsWith('-'), false);
    assert.equal(/[\u0000-\u001f\u007f-\u009f]/.test(m), false);
  }
  assert.ok(taken > 50, `only ${taken} messages taken`);
});

test('a run\'s words that say it needed input: a passphrase, a password, a PIN, git\'s disabled prompt', () => {
  for (const t of ["Enter passphrase for key '/Users/vu/.ssh/id_ed25519':", 'fatal: could not read Username for \'https://x\': terminal prompts disabled', 'Enter PIN for ECDSA-SK key', 'git@github.com: Permission denied (publickey).']) assert.equal(neededInput(t), true, t);
  for (const t of ['mr/v1 on abc - username vu attests r.html', 'Merge made by the \'ort\' strategy.']) assert.equal(neededInput(t), false, t);
});

test('K5\'s answer is read only as rule-files/v1', () => {
  assert.deepEqual(parseStaged('{"schema":"rule-files/v1","staged":["a",".keel/mr-allowed"],"rule_bearing":[".keel/mr-allowed"]}'), { staged: ['a', '.keel/mr-allowed'], ruleBearing: ['.keel/mr-allowed'] });
  for (const bad of ['', 'x', '{}', '{"schema":"rule-files/v2","staged":[],"rule_bearing":[]}', '{"schema":"rule-files/v1","staged":[1],"rule_bearing":[]}']) assert.equal(parseStaged(bad), null, bad);
});

test('a run\'s environment: the login PATH, LC_ALL=C, the account variables and the agent socket only, with git\'s and ssh\'s prompts off', async () => {
  const { runEnv } = await import('../../src/main/run/runner.ts');
  const env = runEnv(['/a', '/b'], { HOME: '/h', USER: 'vu', SSH_AUTH_SOCK: '/s', GIT_DIR: '/evil', GIT_SSH_COMMAND: 'evil', DISPLAY: ':0', SSH_ASKPASS: '/x' });
  assert.deepEqual(env, { PATH: '/a:/b', LC_ALL: 'C', HOME: '/h', USER: 'vu', SSH_AUTH_SOCK: '/s', GIT_TERMINAL_PROMPT: '0', SSH_ASKPASS_REQUIRE: 'never', GIT_EDITOR: 'true' });
});

test('review round 1 nit: a run\'s words are kept as chunks, cut from the front past the cap, joined only when read', async () => {
  const { Words, RUN_OUTPUT_CAP } = await import('../../src/main/run/run.ts');
  const w = new Words();
  for (let i = 0; i < 300; i++) w.add(`${String(i).padStart(4, '0')}${'x'.repeat(996)}`);
  const t = w.text();
  assert.equal(t.length, RUN_OUTPUT_CAP);
  assert.ok(t.endsWith('x') && t.includes('0299'));
  const big = new Words();
  big.add('a'.repeat(RUN_OUTPUT_CAP + 5) + 'END');
  assert.equal(big.text().length, RUN_OUTPUT_CAP);
  assert.ok(big.text().endsWith('END'));
});

test('epic review round 1 (run.ts:393): a read near the cap, then more words, keeps the last RUN_OUTPUT_CAP characters, not only the latest chunk', async () => {
  const { Words, RUN_OUTPUT_CAP } = await import('../../src/main/run/run.ts');
  const w = new Words();
  for (let i = 0; i < 199; i++) w.add('y'.repeat(1000));
  assert.equal(w.text().length, 199_000);
  w.add('z'.repeat(5000));
  const t = w.text();
  assert.equal(t.length, RUN_OUTPUT_CAP);
  assert.ok(t.endsWith('z'.repeat(5000)) && t.startsWith('y'));
  // and every later read and add keeps the window whole
  w.add('END');
  assert.equal(w.text().length, RUN_OUTPUT_CAP);
  assert.ok(w.text().endsWith('END'));
});

test('epic review round 1 nit (run.ts:176): the run path and the list share one set of result titles', async () => {
  const { applies } = await import('../../src/main/run/run.ts');
  const { RESULT_TITLE } = await import('../../src/shared/items.ts');
  const it = (title: string, kind = 'result') => ({ title, kind }) as Parameters<typeof applies>[1];
  assert.equal(applies('sign', it(RESULT_TITLE.sign)), null);
  assert.equal(applies('sign', it(RESULT_TITLE.epicSign, 'epic-result')), null);
  assert.equal(applies('merge', it(RESULT_TITLE.merge)), null);
  assert.equal(applies('merge', it(RESULT_TITLE.epicMerge, 'epic-result')), null);
  assert.notEqual(applies('sign', it(RESULT_TITLE.merge)), null);
  assert.notEqual(applies('merge', it(RESULT_TITLE.sign)), null);
  // E-APPBUILD.W9: a failed review is waived from its unit's waiver step; it is never signed off or accepted as it is.
  for (const kind of ['result', 'epic-result']) {
    assert.equal(applies('waive', it(RESULT_TITLE.failed, kind)), null, kind);
    assert.equal(applies('waive-confirm', it(RESULT_TITLE.failed, kind)), null, kind);
    assert.notEqual(applies('sign', it(RESULT_TITLE.failed, kind)), null, kind);
    assert.notEqual(applies('accept', it(RESULT_TITLE.failed, kind)), null, kind);
  }
  assert.equal(applies('waive', it(RESULT_TITLE.sign)), null);
  assert.notEqual(applies('waive', it(RESULT_TITLE.merge)), null);
  assert.notEqual(applies('waive', it(RESULT_TITLE.failed, 'motion')), null);
  // The owner's bug of 2026-12-02: a rule commit needs a work unit's branch, not a reviewed result.
  const on = (branch: string | null, kind = 'motion') => ({ title: 'Rule files to commit', kind, branch }) as Parameters<typeof applies>[1];
  assert.equal(applies('commit', on('wu/E-A/w1-sign')), null);
  assert.equal(applies('commit', on('wu/E-A/w1-sign', 'result')), null);
  assert.notEqual(applies('commit', on('epic/E-A')), null);
  assert.notEqual(applies('commit', on(null)), null);
});

test('epic review round 1 nit (values.ts:80): a report path with a hidden character is refused', () => {
  const base = { tip: TIP, id: 'vu', folder: '/f', level: 'wu' as const, target: 'epic/E-A', waiver: { mode: 'none' as const } };
  for (const c of ['​', '‮', '­', ' ']) assert.throws(() => signLine({ ...base, report: `docs/work/r${c}.html` }), /relative \.html path/, `${c.codePointAt(0)}`);
  assert.doesNotThrow(() => signLine({ ...base, report: 'docs/work/r.html' }));
});

test('epic review round 1 nit (run.ts:374): the commit dialog marks a zero-width or bidi character in a staged name', async () => {
  const { commitDetail } = await import('../../src/main/run/run.ts');
  const d = commitDetail(['docs/a​.html', 'docs/b.html'], ['docs/‮a.html']);
  assert.ok(d.includes('docs/a\\u{200b}.html') && d.includes('docs/\\u{202e}a.html') && d.includes('docs/b.html'), d);
  assert.ok(!/[​‮]/.test(d));
});

// ---- E-APPRUN.W3: the keel and run kinds' argv, and a list entry's ----
import { closedLineArgs, closedProgramArgv, entryLine, findRun, keelLine, limitMinutes, readRunsList, runEntryWhy, type RunEntry } from '../../src/main/run/values.ts';

test('a keel action: check in the branch\'s folder; preflight and verify-dod measure a work unit or an epic, with --target for a work unit', () => {
  assert.deepEqual(keelLine('check', 'main', TIP, '/f'), { program: 'keel', args: ['check'], folder: '/f' });
  assert.deepEqual(keelLine('preflight', 'epic/E-A', TIP, '/f').args, ['preflight', 'epic', TIP]);
  assert.deepEqual(keelLine('preflight', 'wu/E-A/w1-x', TIP, '/f').args, ['preflight', 'wu', TIP, '--target', 'epic/E-A']);
  assert.deepEqual(keelLine('verify-dod', 'wu/E-A/w1-x_probe', TIP, '/f').args, ['verify-dod', 'wu', TIP, '--target', 'epic/E-A']);
  assert.deepEqual(keelLine('verify-dod', 'epic/E-A', TIP, '/f').args, ['verify-dod', 'epic', TIP]);
  assert.throws(() => keelLine('preflight', 'main', TIP, '/f'), /work unit or an epic/);
  assert.throws(() => keelLine('check', 'main', 'abc', '/f'));
  assert.throws(() => keelLine('build' as never, 'main', TIP, '/f'));
  assert.throws(() => keelLine('check', 'main', TIP, 'relative'));
});

test('a list entry: the app\'s committed runs list reads as data; a bad entry is refused in router-app.sh\'s words', () => {
  const good: RunEntry = { id: 'app-e2e', label: 'Run the app\'s e2e', argv: ['pnpm', 'e2e'], dir: 'app', worktrees: 'app', why: 'The owner\'s own end-to-end command.', limit: 30 };
  assert.deepEqual(readRunsList(JSON.stringify([good])), [good]);
  assert.equal(findRun([good], 'app-e2e'), good);
  assert.equal(findRun([good], 'nope'), null);
  assert.deepEqual(entryLine(good, '/co/wt'), { program: 'pnpm', args: ['e2e'], folder: '/co/wt/app' });
  for (const bad of [{}, { ...good, id: 'App' }, { ...good, argv: [] }, { ...good, argv: ['x;y'] }, { ...good, dir: '../x' }, { ...good, dir: '/abs' }, { ...good, worktrees: 'all' }, { ...good, why: '' }, { ...good, limit: 0 }, { ...good, extra: 1 }]) {
    assert.notEqual(runEntryWhy(bad), null, JSON.stringify(bad));
  }
  for (const bad of ['not json', '{}', JSON.stringify([good, {}])]) assert.equal(readRunsList(bad), null, bad);
  assert.throws(() => entryLine({ ...good, argv: [] }, '/f'));
  assert.equal(limitMinutes(undefined), 30);
  assert.equal(limitMinutes(5), 5);
  assert.throws(() => limitMinutes(0));
});

test('a run entry\'s worktrees kind is enforced: an app entry runs only where the worktree carries the app', () => {
  const app: RunEntry = { id: 'app-e2e', label: 'Run the app\'s e2e', argv: ['pnpm', 'e2e'], dir: 'app', worktrees: 'app', why: 'Its e2e.' };
  assert.deepEqual(entryLine(app, '/co/wt', true), { program: 'pnpm', args: ['e2e'], folder: '/co/wt/app' });
  assert.throws(() => entryLine(app, '/co/wt', false), /carries the app/);
  // An any entry runs where the app is not checked out too.
  assert.deepEqual(entryLine({ ...app, worktrees: 'any' }, '/co/wt', false), { program: 'pnpm', args: ['e2e'], folder: '/co/wt/app' });
});

test('a run\'s input is closed: a fixed sh re-execs the program (or the line) with stdin from /dev/null, and neither expands an argument', () => {
  assert.deepEqual(closedProgramArgv('/bin/echo', ['a b', '$HOME', ';', 'rm']), { program: '/bin/sh', args: ['-c', 'exec "$0" "$@" < /dev/null', '/bin/echo', 'a b', '$HOME', ';', 'rm'] });
  assert.deepEqual(closedLineArgs('pnpm e2e'), ['-l', '-c', 'exec 0</dev/null\npnpm e2e']);
});
