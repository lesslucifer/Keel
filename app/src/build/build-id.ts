// E-APPSIGN.W5, the owner's live check of W4: an older Keel kept running (the single-instance lock quit his
// new launch) and nothing in the window said which build ran. Vite writes this id into the main part at
// build time (vite.main.config.ts's define), and the window's footer shows it: the branch and the commit,
// with "+ changes" when the working tree differed from the commit (an untracked file too: review round 1). Imports only node: built-ins.

import { execFileSync } from 'node:child_process';

/** Runs git in `cwd` and answers its trimmed stdout; throws when git fails. */
export type GitRead = (args: string[], cwd: string) => string;

const realGit: GitRead = (args, cwd) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10_000 }).trim();

/** The build id: "<branch> @ <commit's first 8 hex>" (+ " + changes" for a dirty tree; "detached" for no branch), or 'unknown' when git cannot say. */
export function buildId(cwd: string, git: GitRead = realGit): string {
  try {
    const commit = git(['rev-parse', '--short=8', 'HEAD'], cwd);
    if (!/^[0-9a-f]{8}$/.test(commit)) return 'unknown';
    let branch = 'detached';
    try {
      branch = git(['symbolic-ref', '--short', '-q', 'HEAD'], cwd) || 'detached';
    } catch {
      branch = 'detached';
    }
    const dirty = git(['status', '--porcelain', '--untracked-files=normal'], cwd) !== '';
    return `${branch.replace(/[^\w./-]/g, '?')} @ ${commit}${dirty ? ' + changes' : ''}`;
  } catch {
    return 'unknown';
  }
}
