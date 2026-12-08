// E-APPSIGN's epic test world (W5): a temp keel project the owner signs and merges from the app. Shared by
// the Playwright walk (appsign.e2e.spec.ts) and its keel-check twin (test/integration/sign-world.serial.ts),
// so a drift in keel, git or the main part's runs fails in keel check before the slow test runs.
// Imports only node: built-ins and the test support (keel check's node tests reach it).
//
// The project: main with a committed roster (keel mr setup --as vu) pushed to a bare upstream; epic/E-A in
// epic/; the work unit wu/E-A/w1-sign in w1/ (code, its result pair, its test and doc notes, a PASS review
// written by keel notes write cr: a fixture's review, as a reviewer writes it); a task
// wu/E-A/w1-sign_t1 in t1/ with one commit, merged into the unit from the app. Git config lives in the
// repository (user, no signing, an empty hooks folder): the app's runs read the repository's config only.

import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { sealedEnv } from './sealed-env.ts';
import { keel as builtKeel, realGit } from '../test/support/fs.ts';

export const SIGNER = 'vu';
/** The prompt the world's shells show (its startup files in HOME): the walk types once it is drawn. */
export const PROMPT = 'e2e-ready$ ';
export const EPIC = 'E-A';
export const EPIC_BRANCH = 'epic/E-A';
export const UNIT = { wu: 'E-A.W1', branch: 'wu/E-A/w1-sign', report: 'docs/work/2026-11-29-e-a-w1-result.html' } as const;
export const TASK = { branch: 'wu/E-A/w1-sign_t1', file: 'src/b.py' } as const;
export const EPIC_REPORT = 'docs/.archive/2026-11-29-e-a-epic-result.html';
/** The rule-bearing file staged in the unit's folder, committed from the app with a message the owner types. */
export const RULE_FILE = 'docs/rules.html';
export const RULE_MESSAGE = 'docs(E-A): a rule page';
/** An https address a run prints: the app shows it as a link; opened after its dialog. */
export const LINK = 'https://example.com/e-a?x=1';
/** An address of another scheme in the same words: it stays text, nothing opens. */
export const OTHER_SCHEME = 'ftp://example.com/e-a';

export interface SignWorld {
  root: string;
  /** The main checkout: the folder the app lists. */
  project: string;
  name: string;
  appDir: string;
  openSink: string;
  alertSink: string;
  upstream: string;
  folders: { epic: string; unit: string; task: string };
  git: string;
  keel: string;
  /** git in `dir` with the world's environment; its stdout. */
  gitIn(dir: string, ...args: string[]): string;
  tip(ref: string): string;
  /** Whether a note of `kind` is on `ref`'s tip. */
  hasNote(kind: string, ref: string): boolean;
  /** keel in `dir` with the world's environment; fails on a non-zero exit. */
  keelIn(dir: string, args: string[], input?: string): string;
  /** The test and doc notes and a PASS review (keel notes write) on the tip of the branch checked out in `dir`. */
  review(dir: string): void;
  /** The epic's close in its folder: the unit's T3 docs distilled and git rm'd, the epic result archived (untracked), the notes and a PASS review. */
  archiveEpicResult(): void;
  /**
   * The Keel folder the unpackaged app finds in the world's HOME (~/.keel/app, keel-folder.ts) with a fixture persona
   * file, as router-run.serial.ts makes one: Start router reads settings/agents.json there and hands it to the fake
   * claude. No bin/keel in it, so the app's keel stays the world's on its login PATH. Returns the folder.
   */
  keelFolder(): string;
  /**
   * A keel that waits `seconds` before a sign-off (keel mr confirm), then runs the world's keel with the same arguments,
   * put first on the app's login PATH: keel signs a fixture in a tenth of a second, too fast for a walk to see the run's
   * tab while it runs. Every other keel call (the checks before the run) goes straight through.
   */
  slowKeel(seconds: number): void;
  /** `dir` put first on the PATH the app reads from the world's login shell (a fake claude's folder). */
  loginPathFirst(dir: string): void;
  /** The rule file changed and staged in `dir` (Commit… commits it). */
  stageRuleFile(dir: string): void;
  /** The environment the app and its runs get: the world's HOME, a PATH with git and keel first, and the seams. */
  appEnv(base: Record<string, string | undefined>): Record<string, string>;
  /** Main's commit at the upstream, or null. */
  upstreamMain(): string | null;
  close(): void;
}

/** The persona file of the world's Keel folder: a fixture, never Keel's real router persona. */
export const FIXTURE_AGENTS = Object.freeze({ router: { description: 'The router', prompt: 'You route.' } });

/** The world's shell startup files in `root` (its HOME): the walk's prompt, and `dirs` first on the login shell's PATH. */
export function writeStartupFiles(root: string, dirs: readonly string[]): void {
  const first = dirs.map((d) => `'${d}'`).join(':');
  for (const f of ['.zshrc', '.bashrc', '.bash_profile']) writeFileSync(path.join(root, f), `PS1='${PROMPT}'\nexport PATH=${first}:"$PATH"\n`);
}

export function makeSignWorld(tag = 'sign'): SignWorld {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), `keel-app-${tag}-`)));
  try {
    return build(root);
  } catch (e) {
    rmSync(root, { recursive: true, force: true });
    throw e;
  }
}

function build(root: string): SignWorld {
  const git = realGit();
  const keel = builtKeel();
  const name = 'sign-proj';
  const project = path.join(root, name);
  const hooks = path.join(root, 'hooks');
  const upstream = path.join(root, 'up.git');
  const folders = { epic: path.join(root, `${name}-epic`), unit: path.join(root, `${name}-w1-sign`), task: path.join(root, `${name}-w1-sign_t1`) };
  const env = { PATH: `${path.dirname(git)}:${path.dirname(keel)}:/usr/bin:/bin`, HOME: root, GIT_CONFIG_NOSYSTEM: '1', LANG: 'C' };
  const gitIn = (dir: string, ...args: string[]): string => execFileSync(git, args, { cwd: dir, encoding: 'utf8', env, maxBuffer: 1 << 26 });
  const keelIn = (dir: string, args: string[], input = ''): string => {
    const r = spawnSync(keel, args, { cwd: dir, input, encoding: 'utf8', env, timeout: 120_000 });
    if (r.status !== 0) throw new Error(`keel ${args.join(' ')} in ${dir} exited ${r.status}: ${r.stdout}${r.stderr}`);
    return r.stdout;
  };
  const write = (file: string, body: string) => {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, body);
  };

  mkdirSync(project);
  mkdirSync(hooks);
  // The terminal's login shell runs with HOME = root. With no startup file there, macOS's zsh opens its new-user
  // menu, which takes the typed line as menu keys (the owner's run of 2026-11-29: step 5's pwd never ran). Each
  // shell gets a startup file and a prompt the walk waits for before it types.
  // E-APPBUILD.W9: the app reads its PATH from that login shell (login-path.ts), never from its environment, so the
  // same files put the world's git and keel first on it: the app runs the world's tools, never the owner's.
  const loginDirs = [path.dirname(git), path.dirname(keel)];
  const startupFiles = () => writeStartupFiles(root, loginDirs);
  startupFiles();
  // A merge's words carry an https address (a link the window draws) and one of another scheme (text only).
  writeFileSync(path.join(hooks, 'post-merge'), `#!/bin/sh\necho "merged; its log: ${LINK} and ${OTHER_SCHEME}"\n`, { mode: 0o755 });
  gitIn(project, 'init', '-q', '-b', 'main');
  for (const [k, v] of [['user.name', SIGNER], ['user.email', 'vu@example.invalid'], ['commit.gpgsign', 'false'], ['tag.gpgsign', 'false'], ['core.hooksPath', hooks]] as const) gitIn(project, 'config', k, v);
  write(path.join(project, '.keel', 'config.toml'), 'code_paths = ["src/"]\nrule_bearing = [".keel/", "docs/rules.html"]\n[check]\nlint = "true"\ntest = "true"\n[branches]\nmain = "main"\n[docs]\nroot = "docs/"\n');
  keelIn(project, ['mr', 'setup', '--as', SIGNER]);
  write(path.join(project, 'README'), 'sign-proj\n');
  write(path.join(project, '.gitignore'), 'docs/.archive/\n');
  gitIn(project, 'add', '-A');
  gitIn(project, 'commit', '-q', '-m', 'base');
  gitIn(root, 'init', '-q', '--bare', upstream);
  gitIn(project, 'remote', 'add', 'origin', upstream);
  gitIn(project, 'push', '-q', '-u', 'origin', 'main');
  gitIn(project, 'branch', EPIC_BRANCH);
  gitIn(project, 'worktree', 'add', '-q', folders.epic, EPIC_BRANCH);
  gitIn(project, 'worktree', 'add', '-q', '-b', UNIT.branch, folders.unit, EPIC_BRANCH);
  write(path.join(folders.unit, 'src', 'a.py'), 'a = 1\n');
  write(path.join(folders.unit, UNIT.report), `<!doctype html>\n<title>${UNIT.wu} result</title>\n<p>The result. Its run log: ${LINK}</p>\n`);
  write(path.join(folders.unit, UNIT.report.replace(/\.html$/, '.yaml')), `artifact: wu-result\nstatus: ready\nid: ${UNIT.wu}\nepic: ${EPIC}\npage: ${path.basename(UNIT.report)}\n`);
  gitIn(folders.unit, 'add', '-A');
  gitIn(folders.unit, 'commit', '-q', '-m', `feat(${UNIT.wu}): a`);
  gitIn(project, 'worktree', 'add', '-q', '-b', TASK.branch, folders.task, UNIT.branch);
  write(path.join(folders.task, TASK.file), 'b = 2\n');
  gitIn(folders.task, 'add', '-A');
  gitIn(folders.task, 'commit', '-q', '-m', `feat(${UNIT.wu}): b, a task`);

  const world: SignWorld = {
    root,
    project,
    name,
    appDir: path.join(root, 'Keel'),
    openSink: path.join(root, 'opened.jsonl'),
    alertSink: path.join(root, 'alerts.jsonl'),
    upstream,
    folders,
    git,
    keel,
    gitIn,
    tip: (ref) => gitIn(project, 'rev-parse', ref).trim(),
    hasNote: (kind, ref) => spawnSync(git, ['notes', `--ref=${kind}`, 'show', ref], { cwd: project, env }).status === 0,
    keelIn,
    review(dir) {
      keelIn(dir, ['notes', 'write', 'test'], '{"integration":{"waived":"a fixture with no harness"},"e2e":{"waived":"a fixture with no harness"}}');
      keelIn(dir, ['notes', 'write', 'doc']);
      keelIn(dir, ['notes', 'write', 'cr', '--verdict', 'PASS', '--blockers', '0', '--importants', '0', '--findings', '[]', '--refuted', '[]', '--nits', '[]']);
    },
    archiveEpicResult() {
      // The close as keel-distill does it: the unit's result absorbed into a T1 page, its T3 files git rm'd,
      // the epic's result pair kept in docs/.archive/ (gitignored) where Sign off the epic… finds it.
      const t1 = 'docs/e-a.html';
      write(path.join(folders.epic, t1), `<!doctype html>\n<title>${EPIC}</title>\n<p>What ${EPIC} built.</p>\n`);
      write(path.join(folders.epic, EPIC_REPORT), `<!doctype html>\n<title>${EPIC} epic result</title>\n<p>The epic.</p>\n`);
      write(path.join(folders.epic, EPIC_REPORT.replace(/\.html$/, '.yaml')), `artifact: epic-result\nstatus: ready\nid: ${EPIC}\npage: ${path.basename(EPIC_REPORT)}\n`);
      const t3 = [UNIT.report, UNIT.report.replace(/\.html$/, '.yaml')];
      gitIn(folders.epic, 'rm', '-q', ...t3);
      gitIn(folders.epic, 'add', t1);
      gitIn(folders.epic, 'commit', '-q', '-m', `docs(${EPIC}): the close - distilled into ${t1}`);
      keelIn(folders.epic, ['notes', 'write', 'test'], '{"integration":{"waived":"a fixture with no harness"},"e2e":{"waived":"a fixture with no harness"}}');
      keelIn(folders.epic, ['notes', 'write', 'doc', ...t3.flatMap((f) => ['--distill', `${f}=${t1}`])]);
      keelIn(folders.epic, ['notes', 'write', 'cr', '--verdict', 'PASS', '--blockers', '0', '--importants', '0', '--findings', '[]', '--refuted', '[]', '--nits', '[]']);
    },
    keelFolder() {
      const folder = path.join(root, '.keel', 'app');
      write(path.join(folder, 'settings', 'agents.json'), `${JSON.stringify(FIXTURE_AGENTS)}\n`);
      return folder;
    },
    slowKeel(seconds) {
      const dir = path.join(root, 'slow-keel');
      write(path.join(dir, 'keel'), `#!/bin/sh\n[ "$1 $2" = 'mr confirm' ] && sleep ${seconds}\nexec '${keel}' "$@"\n`);
      chmodSync(path.join(dir, 'keel'), 0o755);
      world.loginPathFirst(dir);
    },
    loginPathFirst(dir) {
      loginDirs.unshift(dir);
      startupFiles();
    },
    stageRuleFile(dir) {
      write(path.join(dir, RULE_FILE), '<!doctype html>\n<title>Rules</title>\n<p>A rule the owner commits.</p>\n');
      gitIn(dir, 'add', RULE_FILE);
    },
    appEnv(base) {
      return { ...sealedEnv(base, root, () => `${env.PATH}`), KEEL_APP_DIR: world.appDir, KEEL_APP_OPEN_SINK: world.openSink, KEEL_APP_ALERT_SINK: world.alertSink, KEEL_APP_LOG: '1' };
    },
    upstreamMain() {
      const r = spawnSync(git, ['rev-parse', '--verify', '-q', 'refs/heads/main'], { cwd: upstream, encoding: 'utf8', env });
      return r.status === 0 ? r.stdout.trim() : null;
    },
    close() {
      rmSync(root, { recursive: true, force: true });
    },
  };
  return world;
}
