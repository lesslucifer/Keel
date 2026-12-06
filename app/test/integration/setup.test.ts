// E-APPBUNDLE.W5: Add project sets the clone up. Real git in temp checkouts, a fake keel that records every line it is run
// with and its folder, and recorded dialogs. The app runs keel only after the owner confirms the line, never with -f or
// --force, shows keel's refusals as printed, and adds nothing a step wrote into until its commit is made.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { setupProject, hooksState, NOT_GATED, type SetupParts } from '../../src/main/setup.ts';
import type { Confirm } from '../../src/main/run/run.ts';
import { mk, program, realGit, sh, snapshot, tempDir } from '../support/fs.ts';

const GIT = realGit();
const PIN_LINE = 'keel: refused - this project needs Keel 0.9 or newer ([keel] requires = "0.9" in .keel/config.toml at HEAD); this keel is 0.2.0, so it ran nothing\n  upgrade: install the newer Keel.app (the new app carries the new keel)';

interface World {
  dir: string;
  keel: string;
  log: string;
  confirms: Confirm[];
  informs: Array<[string, string]>;
  answer: { confirm: boolean };
  parts: (keel?: string | null) => SetupParts;
  /** A fresh checkout: `policy` 'committed' | 'tree' | 'none'. */
  repo: (name: string, policy: 'committed' | 'tree' | 'none') => string;
  /** Flags the fake keel reads: refuse-hooks, pin. */
  flag: (name: 'refuse-hooks' | 'pin') => void;
  ran: () => string[];
}

function world(t: { after: (fn: () => void) => void }): World {
  const dir = tempDir(t, 'setup');
  const bin = mk(path.join(dir, 'bin'));
  const log = path.join(dir, 'keel.log');
  const flags = mk(path.join(dir, 'flags'));
  // The fake: records "<folder> <argv>"; mr roster commit refuses when the pin flag is set; init writes the policy into the tree;
  // hooks install refuses when refuse-hooks is set, else sets core.hooksPath to <git dir>/keel-hooks like the real one.
  const keel = program(
    path.join(bin, 'keel'),
    `#!/bin/sh
echo "$PWD $*" >> ${log}
case "$1 $2" in
  "mr roster") if [ -e ${flags}/pin ]; then cat ${flags}/pin >&2; exit 1; fi; exit 0;;
  "hooks install") if [ -e ${flags}/refuse-hooks ]; then echo "keel hooks: core.hooksPath is another tool's (.husky/_): not replaced; keel hooks install --force replaces it" >&2; exit 1; fi
    mkdir -p .git/keel-hooks && git config core.hooksPath "$(cd .git/keel-hooks && pwd -P)"; echo "hooks installed"; exit 0;;
esac
case "$1" in
  init) mkdir -p .keel && echo 'code_paths = ["src/"]' > .keel/config.toml; echo "wrote .keel/config.toml"; echo "next: git add .keel && git commit; keel mr setup"; exit 0;;
esac
exit 0
`,
  );
  const confirms: Confirm[] = [];
  const informs: Array<[string, string]> = [];
  const answer = { confirm: true };
  const env = { HOME: mk(path.join(dir, 'home')), LANG: 'C' };
  return {
    dir, keel, log, confirms, informs, answer,
    parts: (k = keel) => ({
      git: GIT,
      keel: k,
      opts: { path: [bin, path.dirname(GIT), '/usr/bin', '/bin'], source: env },
      confirm: async (c) => (confirms.push(c), answer.confirm),
      inform: async (title, text) => void informs.push([title, text]),
    }),
    repo: (name, policy) => {
      const root = mk(path.join(dir, name));
      sh(GIT, root, ['init', '-q']);
      writeFileSync(path.join(root, 'README'), 'x\n');
      if (policy !== 'none') {
        mkdirSync(path.join(root, '.keel'));
        writeFileSync(path.join(root, '.keel', 'config.toml'), 'code_paths = ["src/"]\n');
      }
      sh(GIT, root, ['add', policy === 'tree' ? 'README' : '.']);
      sh(GIT, root, ['commit', '-q', '-m', 'init']);
      return realpathSync(root);
    },
    flag: (name) => writeFileSync(path.join(flags, name), name === 'pin' ? `${PIN_LINE}\n` : ''),
    ran: () => (existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter((l) => l !== '') : []),
  };
}

test('a checkout with no policy: asks "Set up Keel here?" with the folder and the whole line, runs keel init once, shows keel\'s output, and adds nothing', async (t) => {
  const w = world(t);
  const repo = w.repo('fresh', 'none');
  const r = await setupProject(repo, w.parts());
  assert.equal(r.ok, false);
  assert.match((r as { why: string }).why, /commit what it wrote.*Add a project again/);
  assert.equal(w.confirms.length, 1);
  assert.deepEqual([w.confirms[0]?.title, w.confirms[0]?.folder, w.confirms[0]?.line], ['Set up Keel here', repo, 'keel init']);
  assert.deepEqual(w.ran(), [`${repo} init`]);
  assert.equal(w.informs.length, 1);
  assert.match(w.informs[0]?.[1] ?? '', /wrote \.keel\/config\.toml[\s\S]*next: git add \.keel/);
  assert.equal(existsSync(path.join(repo, '.keel', 'config.toml')), true, 'keel init wrote the policy into the tree');
  // The next press: the policy is in the tree but not committed.
  const again = await setupProject(repo, w.parts());
  assert.deepEqual(again, { ok: false, why: 'commit .keel/config.toml first: the folder has one that its HEAD does not hold' });
  assert.equal(w.ran().length, 1, 'nothing more ran');
  // After the owner commits it, keel's hooks being absent are the next step.
  sh(GIT, repo, ['add', '.keel']);
  sh(GIT, repo, ['commit', '-q', '-m', 'policy']);
  const third = await setupProject(repo, w.parts());
  assert.deepEqual(third, { ok: true, path: repo });
  assert.deepEqual(w.ran().map((l) => l.replace(repo, '<r>')), ['<r> init', '<r> mr roster commit', '<r> hooks install']);
});

test('declining the dialog runs nothing and adds nothing; no keel means no offer to set up', async (t) => {
  const w = world(t);
  const repo = w.repo('fresh', 'none');
  const before = snapshot(repo);
  w.answer.confirm = false;
  assert.deepEqual(await setupProject(repo, w.parts()), { ok: false, why: 'cancelled' });
  assert.deepEqual(w.ran(), []);
  assert.deepEqual(snapshot(repo), before);
  assert.deepEqual(await setupProject(repo, w.parts(null)), { ok: false, why: 'keel was not found: choose it in the settings first' });
  assert.equal(w.confirms.length, 1, 'only the first press asked');
});

test('a policy in the tree that HEAD does not hold says to commit it and runs nothing', async (t) => {
  const w = world(t);
  const repo = w.repo('uncommitted', 'tree');
  writeFileSync(path.join(repo, '.keel', 'config.toml'), 'code_paths = ["src/"]\n');
  mkdirSync(path.join(repo, '.keel'), { recursive: true });
  assert.deepEqual(await setupProject(repo, w.parts()), { ok: false, why: 'commit .keel/config.toml first: the folder has one that its HEAD does not hold' });
  assert.deepEqual([w.ran(), w.confirms.length, w.informs.length], [[], 0, 0]);
});

test('a project pinning a newer Keel shows both versions and the upgrade line as keel printed them, runs nothing else and adds nothing', async (t) => {
  const w = world(t);
  const repo = w.repo('pinned', 'committed');
  w.flag('pin');
  const r = await setupProject(repo, w.parts());
  assert.equal(r.ok, false);
  assert.equal(w.informs.length, 1);
  assert.equal(w.informs[0]?.[0], 'Update Keel');
  assert.equal(w.informs[0]?.[1], PIN_LINE);
  assert.match(w.informs[0]?.[1] ?? '', /needs Keel 0\.9 or newer[\s\S]*this keel is 0\.2\.0[\s\S]*upgrade:/);
  assert.deepEqual(w.ran(), [`${repo} mr roster commit`]);
  assert.equal(w.confirms.length, 0);
});

test('a clone whose git does not run Keel\'s hooks: asks, runs keel hooks install, and adds the project; the line is never --force', async (t) => {
  const w = world(t);
  const repo = w.repo('nohooks', 'committed');
  assert.equal(await hooksState(repo, GIT, w.parts().opts), 'unset', 'no core.hooksPath at all: nothing installed, nobody else\'s in the way');
  assert.deepEqual(await setupProject(repo, w.parts()), { ok: true, path: repo });
  assert.deepEqual([w.confirms[0]?.title, w.confirms[0]?.folder, w.confirms[0]?.line], ['Install Keel hooks', repo, 'keel hooks install']);
  assert.deepEqual(w.ran().map((l) => l.replace(repo, '<r>')), ['<r> mr roster commit', '<r> hooks install']);
  assert.equal(await hooksState(repo, GIT, w.parts().opts), 'keel');
  assert.deepEqual(w.informs, []);
  // Set up already: nothing is asked and nothing but the read runs.
  w.confirms.length = 0;
  assert.deepEqual(await setupProject(repo, w.parts()), { ok: true, path: repo });
  assert.equal(w.confirms.length, 0);
  assert.equal(w.ran().length, 3);
  for (const line of w.ran()) assert.doesNotMatch(line, /--force| -f\b/);
});

test('keel\'s refusal of the hooks is shown word for word, the project is still added, and its hooks read as not Keel\'s (the row says not gated)', async (t) => {
  const w = world(t);
  const repo = w.repo('husky', 'committed');
  sh(GIT, repo, ['config', 'core.hooksPath', '.husky/_']);
  w.flag('refuse-hooks');
  assert.deepEqual(await setupProject(repo, w.parts()), { ok: true, path: repo });
  assert.equal(w.informs.length, 1);
  assert.equal(w.informs[0]?.[0], 'Keel hooks were not installed');
  assert.equal(w.informs[0]?.[1], "keel hooks: core.hooksPath is another tool's (.husky/_): not replaced; keel hooks install --force replaces it");
  assert.equal(await hooksState(repo, GIT, w.parts().opts), 'other');
  assert.equal(NOT_GATED, 'not gated: hooks not installed');
});

test('declining the hooks dialog adds nothing; with no keel the project is added as it is, to show its warning', async (t) => {
  const w = world(t);
  const repo = w.repo('nohooks', 'committed');
  w.answer.confirm = false;
  assert.deepEqual(await setupProject(repo, w.parts()), { ok: false, why: 'cancelled' });
  assert.equal(w.ran().length, 1, 'only the read ran');
  w.confirms.length = 0;
  assert.deepEqual(await setupProject(repo, w.parts(null)), { ok: true, path: repo });
  assert.equal(w.confirms.length, 0);
});

test('the checks that stood still refuse a folder that is not a main checkout, before any dialog or keel run', async (t) => {
  const w = world(t);
  const plain = mk(path.join(w.dir, 'plain'));
  assert.deepEqual(await setupProject(plain, w.parts()), { ok: false, why: 'not a git checkout' });
  assert.deepEqual(await setupProject(path.join(w.dir, 'nowhere'), w.parts()), { ok: false, why: 'not found' });
  assert.deepEqual([w.ran(), w.confirms.length], [[], 0]);
});

test('hooksState follows keel\'s rule: core.hooksPath equals <real git dir>/keel-hooks component by component, read as written, never resolved', async (t) => {
  const w = world(t);
  const repo = w.repo('rule', 'committed');
  const opts = w.parts().opts;
  const wanted = path.join(repo, '.git', 'keel-hooks');
  const state = async (value: string | null) => {
    if (value === null) spawnSync(GIT, ['-C', repo, 'config', '--unset-all', 'core.hooksPath']);
    else sh(GIT, repo, ['config', 'core.hooksPath', value]);
    return hooksState(repo, GIT, opts);
  };
  assert.equal(await state(null), 'unset');
  // keel's own value, with no keel-hooks folder on disk (keel compares the string, not the folder)
  assert.equal(await state(wanted), 'keel');
  assert.equal(await state(`${wanted}/`), 'keel', 'a trailing slash');
  assert.equal(await state(`${repo}/.git/./keel-hooks`), 'keel', 'a ./ segment');
  assert.equal(await state(`${repo}//.git/keel-hooks`), 'keel', 'a doubled slash');
  // not keel's, whatever the disk says
  assert.equal(await state(`${repo}/.git/../.git/keel-hooks`), 'other', 'a .. segment is not resolved');
  assert.equal(await state('.git/keel-hooks'), 'other', 'a relative value is read as written, never against the app\'s own folder');
  assert.equal(await state('/somewhere/.husky/_'), 'other');
  assert.equal(await state(''), 'other', 'set but empty');
  // a symlink to the very folder resolves to it on disk, but keel reads the string and refuses it (guard D)
  mkdirSync(wanted, { recursive: true });
  symlinkSync(wanted, path.join(w.dir, 'hooks-link'));
  assert.equal(await state(path.join(w.dir, 'hooks-link')), 'other', 'a symlinked path is not keel\'s string');
  assert.equal(await state(wanted), 'keel');
});

test('hooksState says unknown, not other, when git cannot answer', async (t) => {
  const w = world(t);
  const repo = w.repo('lost', 'committed');
  assert.equal(await hooksState(repo, path.join(w.dir, 'no-such-git'), w.parts().opts), 'unknown');
});
