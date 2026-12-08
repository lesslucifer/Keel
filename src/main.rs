mod bundle;
mod check;
mod claude;
mod gate;
mod help;
mod init;
mod migrate;
mod mr;
mod notes;
mod notes_docs;
mod notes_read;
mod notes_shapes;
mod one_part;
mod pin;
mod review;
mod router;
mod verify_doc;
mod verify_doc_data;
mod verify_doc_page;
mod verify_doc_pair;

use serde::Deserialize;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

#[derive(Deserialize)]
struct Config {
    #[serde(default)]
    code_paths: Vec<String>,
    #[serde(default)]
    rule_bearing: Vec<String>,
    /// UC-GATE-5 exemption scope, as globs (`*` within a segment, `**` across, `?` one char;
    /// same matcher as `docs.tiers`). A range is exempt from checks 1-6 when every changed path
    /// is exempt infra. Unset (default): infra = every path outside `code_paths`. Set: a path is
    /// exempt only if it matches one of these globs AND is outside `code_paths` - this narrows
    /// the exemption, so e.g. `["docs/**", "*.md"]` gates a changed `Makefile` that the default
    /// would have let through. It can never widen it: a code path is never exempt.
    infra_paths: Option<Vec<String>>,
    check: Check,
    branches: Branches,
    docs: Docs,
    #[serde(default)]
    tests: TestsCfg,
    #[serde(default)]
    mr: MrCfg,
    #[serde(default)]
    #[allow(dead_code)]
    keel: pin::KeelCfg,
}
/// Signer tiers this project accepts from .keel/mr-allowed (Q10: configurable, Trawler's three by default),
/// and whether a WU/epic sign-off must attest a result report.
#[derive(Deserialize)]
struct MrCfg {
    #[serde(default = "known_tiers")]
    tiers: Vec<String>,
    #[serde(default)]
    report: ReportPolicy,
}
/// The default policy, which mr owns: every known tier.
fn known_tiers() -> Vec<String> {
    mr::default_tiers()
}
impl Default for MrCfg {
    fn default() -> Self {
        MrCfg { tiers: known_tiers(), report: ReportPolicy::default() }
    }
}
#[derive(Deserialize, Default, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "lowercase")]
enum ReportPolicy {
    #[default]
    Required,
    Optional,
    None,
}
#[derive(Deserialize, Default)]
struct TestsCfg {
    adapter: Option<String>,
    pattern: Option<String>,
}
use check::Check;
#[derive(Deserialize)]
struct Branches {
    main: String,
    /// Epic branches (`<epic_prefix><slug>`): a merge into one is a WU merge.
    #[serde(default = "epic_prefix")]
    epic_prefix: String,
    /// WU branches (`<wu_prefix><epic-slug>/<slug>`), measured against `<epic_prefix><epic-slug>`.
    #[serde(default = "wu_prefix")]
    wu_prefix: String,
}
fn epic_prefix() -> String {
    "epic/".into()
}
fn wu_prefix() -> String {
    "wu/".into()
}
#[derive(Deserialize)]
struct Docs {
    root: String,
    /// Glob lists per tier; None = Trawler's layout under `root` (notes::tier_of).
    tiers: Option<Tiers>,
    /// `[docs.caps]`: a ready page's word cap by its repo path, glob -> words (the `docs.tiers`
    /// matcher; a page several globs match takes the smallest cap). A plan or result is capped by
    /// its data file's role instead (DEC-69, E-DOCSPLIT.W2). Unset: no page is capped by path.
    #[serde(default)]
    caps: std::collections::BTreeMap<String, usize>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Tiers {
    #[serde(rename = "T0", default)]
    t0: Vec<String>,
    #[serde(rename = "T1", default)]
    t1: Vec<String>,
    #[serde(rename = "T2", default)]
    t2: Vec<String>,
    #[serde(rename = "T3", default)]
    t3: Vec<String>,
}

fn load_config(repo: &Path) -> Result<Config, String> {
    let path = repo.join(".keel/config.toml");
    let text = std::fs::read_to_string(&path).map_err(|_| format!("keel: no .keel/config.toml in {}\n  run `keel init` to create one", repo.display()))?;
    pin::check(&text, "in the folder")?;
    toml::from_str(&text).map_err(|e| format!("keel: bad .keel/config.toml: {e}"))
}

/// The merge gate's policy: `.keel/config.toml` as committed at HEAD, never the working tree.
/// pre-merge-commit runs with the merge already in the tree and index but before the merge commit
/// exists, so HEAD is still the target's tip - the incoming branch cannot rewrite the policy that
/// judges its own merge (e.g. rename `branches.main` to no-op the gate, or drop `key` from `mr.tiers`).
fn load_config_at_head(repo: &Path) -> Result<Config, String> {
    let text = git(repo, &["show", "HEAD:.keel/config.toml"], &[]).map_err(|_| {
        "keel: merge refused - the target (HEAD) has no committed .keel/config.toml, so there is no policy to judge this merge\n  fix -> land .keel/config.toml on the target first, outside the gated merge".to_string()
    })?;
    pin::check(&text, "at HEAD")?;
    toml::from_str(&text).map_err(|e| format!("keel: bad .keel/config.toml at HEAD: {e}"))
}

/// The commit level's policy text: HEAD's committed `.keel/config.toml` when it has one (a differing
/// staged file is never read then), else - bootstrap, `true` - the staged one, else a refusal. Never
/// the working tree: an uncommitted edit must not pick the rules its own commit is judged by (DEC-24).
fn committed_config(head: Option<String>, staged: Option<String>) -> Result<(String, bool), String> {
    match (head, staged) {
        (Some(text), _) => Ok((text, false)),
        (None, Some(text)) => Ok((text, true)),
        (None, None) => Err("keel: commit refused - neither HEAD nor the index holds .keel/config.toml, so no committed rules judge this commit\n  fix -> git add .keel/config.toml if it is in the folder; if a commit deleted it, restore it: git checkout HEAD~1 -- .keel/config.toml (or run keel init to create one)".into()),
    }
}

/// The policy of `hook pre-commit`, `hook commit-msg` and `keel mr commit`: HEAD's committed file,
/// else the staged one with a bootstrap line (as the roster's), else a refusal. The index read is the
/// one git is committing (a temporary one for `git commit -a`): `git` keeps `GIT_INDEX_FILE`.
fn load_config_committed(repo: &Path) -> Result<Config, String> {
    let head = git(repo, &["show", "HEAD:.keel/config.toml"], &[]).ok();
    let staged = if head.is_none() { git(repo, &["show", ":.keel/config.toml"], &[]).ok() } else { None };
    let (text, bootstrap) = committed_config(head, staged)?;
    if bootstrap {
        eprintln!("keel: HEAD commits no .keel/config.toml - bootstrap: the staged .keel/config.toml judges this commit");
    }
    pin::check(&text, if bootstrap { "staged" } else { "at HEAD" })?;
    toml::from_str(&text).map_err(|e| {
        if bootstrap {
            format!("keel: bad .keel/config.toml staged: {e}\n  fix -> correct .keel/config.toml, git add it, then commit again")
        } else {
            format!("keel: bad .keel/config.toml at HEAD: {e}\n  fix -> {HEAD_CONFIG_FIX}")
        }
    })
}

/// How to get past a committed rules file keel cannot judge by (it does not parse, or `validate`
/// refuses it): nothing at the commit level can judge a commit by it, the repair included.
pub(crate) const HEAD_CONFIG_FIX: &str = "undo the commit that broke it - git reset --soft HEAD~1 while it is unpublished, else git revert <commit> - then correct .keel/config.toml and commit again; if a hook refuses that too, the owner lands the repaired file by hand outside the hooks (the recovery DEC-47 describes)";

/// What a policy must hold beyond its syntax, the one check its readers share (`mr::roster` runs it
/// before reading a roster): every `[mr] tiers` entry is a known tier. Returns the reason only.
pub(crate) fn validate(cfg: &Config) -> Result<(), String> {
    match cfg.mr.tiers.iter().find(|t| !mr::KNOWN_TIERS.contains(&t.as_str())) {
        Some(t) => Err(format!("unknown mr tier '{t}' in .keel/config.toml (known: {})", mr::KNOWN_TIERS.join(", "))),
        None => Ok(()),
    }
}

/// A commit must not land a rules file keel cannot judge by - one that does not parse, that
/// `validate` refuses, or whose review schedule `review::policy_in` refuses at either level (UC-GATE-1): every later
/// commit, or review, would be judged by it. `staged` is the index's `.keel/config.toml` when this
/// commit changes it (None: unchanged or deleted). Run by pre-commit and `keel mr commit` only:
/// cherry-pick, rebase, revert, a fast-forward and `--no-verify` run no pre-commit hook, so a bad file
/// can still arrive through them (HEAD_CONFIG_FIX then applies; a bad schedule on a target is red
/// 0·review-cap at preflight and refused by the cr writer).
/// `raising`: `keel mr commit` raises a pin below what the keys need, so that refusal is left to it.
fn staged_config_refusal(staged: Option<&str>, raising: bool) -> Option<String> {
    let text = staged?;
    if let Some(refusal) = pin::staged_refusal(text, raising) {
        return Some(refusal);
    }
    let why = match toml::from_str::<Config>(text) {
        Err(e) => format!("does not parse: {e}"),
        Ok(cfg) => format!("is refused: {}", validate(&cfg).and_then(|()| review::policy_in(text).map(drop)).err()?),
    };
    Some(format!(
        "keel: commit refused - the staged .keel/config.toml {}\n  every later commit, or review, would be judged by it\n  fix -> correct .keel/config.toml, git add it, then commit again",
        why.trim_end()
    ))
}

/// The policy file every loader reads, relative to the repository.
pub(crate) const POLICY: &str = ".keel/config.toml";

/// The policy as staged, when the index changes it; None when it does not, or git cannot show it. The one reading of
/// the staged policy: the commit checks, `keel mr commit`'s pin raise and the migration take it from here.
pub(crate) fn staged_policy(repo: &Path) -> Result<Option<String>, String> {
    if git(repo, &["diff", "--cached", "--name-only", "--no-renames", "-z", "--", POLICY], &[])?.is_empty() {
        return Ok(None);
    }
    let show = ["show", &format!(":{POLICY}")];
    Ok(git_raw(repo, &show, None).ok().and_then(|o| ok_bytes(&show, o).ok()).map(|b| String::from_utf8_lossy(&b).into_owned()))
}

/// `staged_config_refusal` for the commit being made, read from the index git is committing.
fn check_staged_config(repo: &Path, raising: bool) -> Result<(), String> {
    staged_config_refusal(staged_policy(repo)?.as_deref(), raising).map_or(Ok(()), Err)
}

/// The policy of a commit being made (`hook pre-commit`, `keel mr commit`): HEAD's committed rules
/// (`load_config_committed`), and a staged rules file that keel could not judge by is refused.
/// `hook commit-msg` takes `load_config_committed` alone: pre-commit has run the check before it.
fn load_config_for_commit(repo: &Path) -> Result<Config, String> {
    let cfg = load_config_committed(repo)?;
    check_staged_config(repo, false)?;
    Ok(cfg)
}

/// `load_config_for_commit` for `keel mr commit`, which raises a staged pin that is below what its keys need.
fn load_config_for_mr_commit(repo: &Path) -> Result<Config, String> {
    let cfg = load_config_committed(repo)?;
    check_staged_config(repo, true)?;
    Ok(cfg)
}

/// `git rev-parse --local-env-vars`: what git exports to its hooks to pin a repository (absolute
/// from a linked worktree). Keel finds the repo from its working directory alone (DEC-41).
const GIT_LOCAL_ENV: [&str; 15] = [
    "GIT_ALTERNATE_OBJECT_DIRECTORIES",
    "GIT_CONFIG",
    "GIT_CONFIG_PARAMETERS",
    "GIT_CONFIG_COUNT",
    "GIT_OBJECT_DIRECTORY",
    "GIT_DIR",
    "GIT_WORK_TREE",
    "GIT_IMPLICIT_WORK_TREE",
    "GIT_GRAFT_FILE",
    "GIT_INDEX_FILE",
    "GIT_NO_REPLACE_OBJECTS",
    "GIT_REPLACE_REF_BASE",
    "GIT_PREFIX",
    "GIT_SHALLOW_FILE",
    "GIT_COMMON_DIR",
];

/// What git exports to its hooks about the command running them (E-SEED2.W15). The pre-merge-commit
/// gate reads GIT_REFLOG_ACTION to name the merge source; a check command's own fixtures must never
/// inherit it (a fixture's `git merge` keeps it, and its keel would judge the outer merge's branch).
const GIT_HOOK_ENV: [&str; 8] = [
    "GIT_REFLOG_ACTION",
    "GIT_EDITOR",
    "GIT_AUTHOR_NAME",
    "GIT_AUTHOR_EMAIL",
    "GIT_AUTHOR_DATE",
    "GIT_COMMITTER_NAME",
    "GIT_COMMITTER_EMAIL",
    "GIT_COMMITTER_DATE",
];

/// `keep_index`: git's commit hooks get the index being committed (a temp one for `commit -a` or a
/// pathspec commit); keel's own `git diff --cached` must read it, a child command never. A child
/// (`keep_index` false) also loses the hook's GIT_HOOK_ENV.
fn no_git_env(mut c: Command, keep_index: bool) -> Command {
    for k in GIT_LOCAL_ENV {
        if !(keep_index && k == "GIT_INDEX_FILE") {
            c.env_remove(k);
        }
    }
    if !keep_index {
        for k in GIT_HOOK_ENV {
            c.env_remove(k);
        }
    }
    c
}

/// A commit as the messages name it: its first 10 characters.
pub(crate) fn short(sha: &str) -> &str {
    sha.get(..10).unwrap_or(sha)
}

fn git(repo: &Path, args: &[&str], envs: &[(&str, &Path)]) -> Result<String, String> {
    let mut c = no_git_env(Command::new("git"), true);
    c.args(args).current_dir(repo);
    for (k, v) in envs {
        c.env(k, v);
    }
    let o = c.output().map_err(|e| format!("keel: cannot run git: {e}"))?;
    ok_text(args, o)
}

/// The push check's scratch worktree calls only (B9): an inherited `GIT_INDEX_FILE` — git exports one
/// to its hooks, a user may export one — would make `worktree add` write the pushed tree into the
/// caller's real index. No scratch call needs an index the caller chose; keel's other git calls keep it.
fn git_scratch(repo: &Path, args: &[&str]) -> Result<String, String> {
    let mut c = no_git_env(Command::new("git"), false);
    c.args(args).current_dir(repo);
    let o = c.output().map_err(|e| format!("keel: cannot run git: {e}"))?;
    ok_text(args, o)
}

/// `git <args>` with `input` on its stdin, its output returned whole: the caller reads the exit
/// code and the raw bytes (a batch read, or a command whose exit 1 is an answer, not a failure).
fn git_raw(repo: &Path, args: &[&str], input: Option<&[u8]>) -> Result<std::process::Output, String> {
    use std::io::Write;
    let mut c = no_git_env(Command::new("git"), true);
    c.args(args).current_dir(repo).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = c.spawn().map_err(|e| format!("keel: cannot run git: {e}"))?;
    let mut stdin = child.stdin.take().ok_or("keel: git has no stdin")?;
    let failed = |e: std::io::Error| format!("keel: git {}: {e}", args.join(" "));
    let Some(input) = input.filter(|i| !i.is_empty()) else {
        drop(stdin);
        return child.wait_with_output().map_err(failed);
    };
    // Fed from a scoped thread that borrows the input: git may fill its stdout before it has read all of it.
    std::thread::scope(|s| {
        let feeder = s.spawn(move || stdin.write_all(input));
        let out = child.wait_with_output().map_err(failed)?;
        match feeder.join() {
            Ok(Err(e)) if e.kind() != std::io::ErrorKind::BrokenPipe => Err(failed(e)),
            _ => Ok(out),
        }
    })
}

/// A finished git command's stdout as trimmed text, or its failure.
fn ok_text(args: &[&str], o: std::process::Output) -> Result<String, String> {
    ok_bytes(args, o).map(|out| String::from_utf8_lossy(&out).trim().to_string())
}

/// A finished git command's stdout as raw bytes, or its failure: the one failure text.
fn ok_bytes(args: &[&str], o: std::process::Output) -> Result<Vec<u8>, String> {
    if !o.status.success() {
        return Err(format!("keel: git {} failed: {}", args.join(" "), String::from_utf8_lossy(&o.stderr).trim()));
    }
    Ok(o.stdout)
}

fn repo_root() -> Result<PathBuf, String> {
    let cwd = std::env::current_dir().map_err(|e| e.to_string())?;
    git(&cwd, &["rev-parse", "--show-toplevel"], &[]).map(PathBuf::from).map_err(|_| "keel: not inside a git repository".into())
}

/// A configured command (lint, a hook's check) run by `sh -c` in the repo, git's local env removed.
pub(crate) fn sh(repo: &Path, cmd: &str) -> Result<bool, String> {
    no_git_env(Command::new("sh"), false)
        .args(["-c", cmd])
        .current_dir(repo)
        .stdin(Stdio::null())
        .status()
        .map(|s| s.success())
        .map_err(|e| format!("keel: cannot run `{cmd}`: {e}"))
}

fn git_dir(repo: &Path) -> Result<PathBuf, String> {
    git(repo, &["rev-parse", "--absolute-git-dir"], &[]).map(PathBuf::from)
}

fn lint(repo: &Path, cfg: &Config) -> Result<i32, String> {
    Ok(if sh(repo, &cfg.check.lint)? {
        0
    } else {
        eprintln!("keel lint: red");
        1
    })
}

/// `keel check` on the branch's path-scoped keys; see `check::check`.
fn check(repo: &Path, cfg: &Config) -> Result<i32, String> {
    check::check(repo, cfg, false, check::Order::SideBySide)
}

const ZERO_SHA: &str = "0000000000000000000000000000000000000000";

/// pre-push check: every pushed tree proven, its stages one after the other - in place when it is the
/// clean HEAD's tree, else in this push's own scratch checkout at that sha. `refspecs` is git's pre-push stdin.
fn check_push(repo: &Path, cfg: &Config, refspecs: &str) -> Result<i32, String> {
    let clean = git(repo, &["status", "--porcelain"], &[])?.is_empty();
    let head_tree = if clean { git(repo, &["rev-parse", "HEAD^{tree}"], &[]).ok() } else { None };
    let mut seen = std::collections::BTreeSet::new();
    let mut scratch: Option<PushScratch> = None;
    for line in refspecs.lines() {
        let [_, sha, rref, _] = line.split_whitespace().collect::<Vec<_>>()[..] else { continue };
        if sha == ZERO_SHA || rref.starts_with("refs/notes/") {
            continue;
        }
        let tree = git(repo, &["rev-parse", &format!("{sha}^{{tree}}")], &[])?;
        if !seen.insert(tree.clone()) {
            continue;
        }
        let code = if head_tree.as_ref() == Some(&tree) {
            check::check(repo, cfg, false, check::Order::OneByOne)?
        } else {
            // ponytail: the scratch worktree's check cache dies with it; re-pushing a non-HEAD sha re-runs check.
            let s = match scratch.take() {
                Some(s) => s,
                None => PushScratch::claim(repo)?,
            };
            let d = s.dir.to_string_lossy().into_owned();
            git_scratch(repo, &["worktree", "add", "-q", "--detach", &d, sha])?;
            let code = load_config(&s.dir).and_then(|c| check::check(&s.dir, &c, false, check::Order::OneByOne));
            let _ = git_scratch(repo, &["worktree", "remove", "--force", &d]);
            scratch = Some(s);
            code?
        };
        if code != 0 {
            eprintln!("push refused - {} fails check", sha.get(..10).unwrap_or(sha));
            return Ok(code);
        }
    }
    Ok(0)
}

const PUSH_PROOF: &str = "keel-push-proof";

/// One push's scratch checkout, `<git dir>/keel-push-proof.<pid>`, and beside it the lock file its
/// keel holds for as long as it lives. The pid keeps two live pushes apart; the OS drops the lock when
/// the keel dies, however it dies (a ^C, the launcher's timeout, a kill of its process group), so a
/// lock file nobody holds marks a killed push's leftover, and the next push removes it (`sweep`).
struct PushScratch {
    dir: PathBuf,
    lock: PathBuf,
    _held: std::fs::File,
}

impl PushScratch {
    fn claim(repo: &Path) -> Result<Self, String> {
        let gd = git_dir(repo)?;
        Self::sweep(repo, &gd);
        let name = format!("{PUSH_PROOF}.{}", std::process::id());
        let (dir, lock, fresh) = (gd.join(&name), gd.join(format!("{name}.lock")), gd.join(format!("{name}.lock.new")));
        let fail = |e: std::io::Error| format!("keel: push scratch lock {}: {e}", lock.display());
        // Locked before it gets its name, so a sweep never sees this push's lock file free; created new, so a
        // planted link there is never followed.
        let _ = std::fs::remove_file(&fresh);
        let held = std::fs::OpenOptions::new().write(true).create_new(true).open(&fresh).map_err(fail)?;
        held.try_lock().map_err(|e| fail(std::io::Error::other(e.to_string())))?;
        std::fs::rename(&fresh, &lock).map_err(fail)?;
        let _ = Self::remove_scratch(repo, &dir);
        Ok(PushScratch { dir, lock, _held: held })
    }

    /// A scratch path that is a link is only unlinked: `worktree remove` would follow it to whatever it names.
    /// True when nothing is left at the path.
    fn remove_scratch(repo: &Path, dir: &Path) -> bool {
        match std::fs::symlink_metadata(dir) {
            Ok(m) if m.file_type().is_symlink() => {
                let _ = std::fs::remove_file(dir);
            }
            Ok(_) => {
                let _ = git_scratch(repo, &["worktree", "remove", "--force", &dir.to_string_lossy()]);
                let _ = std::fs::remove_dir_all(dir);
            }
            Err(_) => {}
        }
        std::fs::symlink_metadata(dir).is_err()
    }

    /// A lock file no live keel holds: a plain file (a link or a FIFO is never opened) whose lock is free.
    fn free(lock: &Path) -> bool {
        std::fs::symlink_metadata(lock).is_ok_and(|m| m.file_type().is_file()) && std::fs::File::open(lock).is_ok_and(|f| f.try_lock().is_ok())
    }

    /// Removes every scratch checkout whose lock file no live keel holds, and its worktree entry; and a
    /// `.lock.new` left by a keel killed before it renamed it, once it is free and a minute old.
    fn sweep(repo: &Path, gd: &Path) {
        let Ok(entries) = std::fs::read_dir(gd) else { return };
        let mut swept = false;
        for e in entries.flatten() {
            let file = e.file_name().to_string_lossy().into_owned();
            if !file.strip_prefix(PUSH_PROOF).is_some_and(|r| r.starts_with('.')) {
                continue;
            }
            if file.ends_with(".lock.new") {
                let old = e.metadata().and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).is_some_and(|a| a > ORPHAN_AGE);
                if old && Self::free(&e.path()) {
                    let _ = std::fs::remove_file(e.path());
                }
                continue;
            }
            let Some(name) = file.strip_suffix(".lock") else { continue };
            if !Self::free(&e.path()) {
                continue;
            }
            if Self::remove_scratch(repo, &gd.join(name)) {
                let _ = std::fs::remove_file(e.path());
                swept = true;
            }
        }
        if swept {
            let _ = git_scratch(repo, &["worktree", "prune"]);
        }
    }
}

/// A `.lock.new` lives for the instant between its create and its rename; one this old was left by a killed keel.
const ORPHAN_AGE: std::time::Duration = std::time::Duration::from_secs(60);

impl Drop for PushScratch {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
        let _ = std::fs::remove_file(&self.lock);
    }
}

/// pre-push: check on every pushed tree, the range check on main/epic updates, then notes sync.
fn pre_push(repo: &Path, cfg: &Config, remote: &str) -> Result<i32, String> {
    use std::io::Read;
    let mut refspecs = String::new();
    std::io::stdin().read_to_string(&mut refspecs).map_err(|e| e.to_string())?;
    let code = check_push(repo, cfg, &refspecs)?;
    if code != 0 {
        return Ok(code);
    }
    for line in refspecs.lines() {
        let [_, local, rref, rsha] = line.split_whitespace().collect::<Vec<_>>()[..] else { continue };
        let branch = rref.strip_prefix("refs/heads/").unwrap_or("");
        let gated = branch == cfg.branches.main || branch.starts_with(cfg.branches.epic_prefix.as_str());
        if gated && local != ZERO_SHA && rsha != ZERO_SHA && gate::range(repo, cfg, rsha, local, branch)? != 0 {
            return Ok(1);
        }
    }
    // A plain push never sends notes refs: without this the evidence stays on one machine.
    let refs = git(repo, &["for-each-ref", "--format=%(refname)", "refs/notes"], &[])?;
    if !refs.is_empty() {
        let mut a = vec!["push", "--no-verify", "--quiet", remote];
        a.extend(refs.lines());
        if git(repo, &a, &[]).is_err() {
            eprintln!("keel pre-push: warning - notes sync to {remote} failed");
        }
    }
    Ok(0)
}

/// The one source of Keel's `--version` marker line and of the install page: literals, so concat! can
/// build the hook scripts from them; the consts below are the same text for Rust code.
macro_rules! keel_mark {
    () => {
        "Keel: merge-gate workflow CLI"
    };
}
macro_rules! install_page {
    () => {
        "https://github.com/lesslucifer/Keel/blob/main/docs/install.html"
    };
}
pub(crate) const KEEL_MARK: &str = keel_mark!();
pub(crate) const INSTALL_PAGE: &str = install_page!();

/// The running keel, in `$keel`: the app's fixed link first, then PATH (E-APPBUNDLE.W1). A hook
/// calls one Keel version, the one the app installed, before whatever a shell happens to find.
macro_rules! keel_pick {
    () => {
        r#"keel_link="$HOME/.keel/bin/keel"
if [ -x "$keel_link" ]; then keel="$keel_link"; else
"#
    };
}

/// Open point 6: a keel whose `--version` lacks KEEL_MARK is another program (or a Keel built
/// before 2026-11-10, which printed no marker) - whichever of the link or PATH it came from.
macro_rules! keel_guard {
    ($or:expr) => {
        concat!("\"$keel\" --version </dev/null 2>/dev/null | grep -q '^", keel_mark!(), "' || ", $or)
    };
}

/// E-APPBUNDLE.W3: the doc hooks run in every session the plugin is loaded in, so they stay silent outside
/// a Keel project: a git repo whose HEAD commits `.keel/config.toml` (the gate's own definition; a policy
/// only staged does not count yet). `$dir` is the folder to judge from.
macro_rules! keel_project {
    ($dir:literal) => {
        concat!("(cd \"", $dir, "\" && git rev-parse --show-toplevel >/dev/null 2>&1 && git cat-file -e HEAD:.keel/config.toml 2>/dev/null) || exit 0")
    };
}

macro_rules! git_shim {
    ($exec:literal) => {
        concat!(
            "#!/bin/sh\n",
            r#"if [ -L "$HOME/.keel/bin/keel" ] && [ ! -e "$HOME/.keel/bin/keel" ]; then echo "keel: $HOME/.keel/bin/keel is a broken link - the Keel app was moved or removed; open the Keel app to repair it" >&2; exit 1; fi
"#,
            keel_pick!(),
            r#"command -v keel >/dev/null 2>&1 || { echo "keel: binary not on PATH; install it (cargo install --git https://github.com/lesslucifer/Keel) or run: git config --unset core.hooksPath" >&2; echo "keel: prebuilt binaries, npm and Homebrew: "#,
            install_page!(),
            r#"" >&2; exit 1; }"#,
            "\nkeel=keel\nfi\n",
            keel_guard!(concat!(
                r#"{ echo "keel: $keel is not Keel, the merge-gate CLI - another program is named keel (e.g. keel.so), or a Keel older than 2026-11-10 (upgrade it); put Keel first on PATH: "#,
                install_page!(),
                r#"" >&2; exit 1; }"#
            )),
            "\nexec \"$keel\" ",
            $exec,
            "\n"
        )
    };
}

const PRE_COMMIT: &str = git_shim!("hook pre-commit");
const PRE_MERGE_COMMIT: &str = git_shim!("verify-dod hook");
const COMMIT_MSG: &str = git_shim!(r#"hook commit-msg "$1""#);
const PRE_PUSH: &str = git_shim!(r#"hook pre-push "$1""#);
// Runs on every ref update: only a prepared move of a branch reaches keel. It refuses only on
// keel's own refusal (exit 3), so a keel that lacks the guard (an older app, none on PATH) never
// blocks a branch move; the epic's checks still judge the code (E-WALKWU).
const REFERENCE_TRANSACTION: &str = concat!(
    "#!/bin/sh\n[ \"$1\" = prepared ] || exit 0\nin=$(cat)\ncase \"$in\" in *refs/heads/*) ;; *) exit 0 ;; esac\n",
    keel_pick!(),
    "command -v keel >/dev/null 2>&1 || exit 0\nkeel=keel\nfi\n",
    r#"printf '%s\n' "$in" | "$keel" hook reference-transaction
[ $? -ne 3 ]
"#
);

// Harness hooks. Claude names the edited file in tool_input.file_path; Codex's
// apply_patch carries patch text in tool_input.command, whose "*** Add/Update File:"
// headers name the targets. Red -> exit 2 + stderr (fed back / turn refused). Needs jq.
// ponytail: the Codex shape is best-effort (Trawler's), not verified against Codex docs.
pub(crate) const DOC_POST: &str = concat!(
    "#!/bin/sh\n",
    keel_pick!(),
    "command -v keel >/dev/null 2>&1 || exit 0\nkeel=keel\nfi\n",
    r#"
paths=$(jq -r 'if (.tool_input.file_path? // "") != "" then .tool_input.file_path
  else (.tool_input.command? // "") | split("\n")[]
    | select(test("^\\*\\*\\* (Add|Update|Delete) File: |^\\*\\*\\* Move to: "))
    | sub("^\\*\\*\\* (Add|Update|Delete) File: |^\\*\\*\\* Move to: "; "")
  end' 2>/dev/null) || exit 0
IFS='
'
set --
for p in $paths; do
  case "$p" in *.html|*.yaml) [ -f "$p" ] && set -- "$@" "$p" ;; esac
done
[ $# -gt 0 ] || exit 0
"#,
    keel_guard!("exit 0"),
    "\n",
    keel_project!("."),
    r#"
out=$("$keel" verify-doc "$@" 2>&1) && exit 0
printf '%s\n' "$out" >&2
exit 2
"#
);

// The turn-end hook holds a red doc. A router never edits a doc (E-WSANDBOX.W7 C5, owner 2026-11-28): it is
// told once per turn end to send the worker that owns the doc, and its turn ends once the hook already
// held it (stop_hook_active). It is known by agent_type, else by its transcript's agentSetting.
pub(crate) const DOC_STOP: &str = concat!(
    "#!/bin/sh\n",
    keel_pick!(),
    "command -v keel >/dev/null 2>&1 || exit 0\nkeel=keel\nfi\n",
    keel_guard!("exit 0"),
    "\n",
    keel_project!("."),
    r#"
out=$("$keel" verify-doc 2>&1) && exit 0
in=$(cat 2>/dev/null) || in=
who=$(printf '%s' "$in" | jq -r '.agent_type // empty' 2>/dev/null) || who=
if [ -z "$who" ]; then
  t=$(printf '%s' "$in" | jq -r '.transcript_path // empty' 2>/dev/null) || t=
  [ -z "$t" ] || [ ! -f "$t" ] || who=$(head -n 20 "$t" | jq -r 'select(.agentSetting) | .agentSetting' 2>/dev/null | head -n 1)
fi
if [ "$who" = router ] || [ "$who" = keel:router ]; then
  [ "$(printf '%s' "$in" | jq -r '.stop_hook_active == true' 2>/dev/null)" != true ] || exit 0
  printf 'A doc is red: send the worker that owns it to fix it; you never edit a doc.\n%s\n' "$out" >&2
  exit 2
fi
printf 'A doc is red - fix it before ending the turn:\n%s\n' "$out" >&2
exit 2
"#
);

const POST_CHECKOUT: &str = r#"#!/bin/sh
# post-checkout: seed new worktrees from .gitworktreecopy, heal merge.ff=false.
# A listed file is copied (cp -p). A listed directory is cloned copy-on-write to a temp name, its
# .vscode folders removed, then renamed into place (E-WTCOPY.W1): whole or not at all, never a full copy.
[ "$(git config --local --get merge.ff)" = "false" ] || git config --local merge.ff false
[ "$1" = "0000000000000000000000000000000000000000" ] || exit 0
main=$(git worktree list --porcelain | sed -n '1s/^worktree //p')
here=$(git rev-parse --show-toplevel)
[ "$main" != "$here" ] && [ -f "$main/.gitworktreecopy" ] || exit 0
# clone SRC DST: copy-on-write only - reflink where cp has it, clonefile (cp -c) on macOS only: GNU cp
# reads -c as --preserve=context and would make a full copy (E-WTCOPY epic review round 1).
clone() { cp -pR --reflink=always "$1" "$2" 2>/dev/null || { rm -rf "$2"; [ "$(uname)" = Darwin ] && cp -c -pR "$1" "$2" 2>/dev/null; }; }
# The fallback, for a sandbox that refuses a .vscode file: clone every subtree that holds no .vscode
# whole, and walk down only the directories on the way to one, so .vscode is never created.
clone_bare() {
  mkdir "$2" || return 1
  for c in "$1"/* "$1"/.[!.]* "$1"/..?*; do
    [ -e "$c" ] || [ -L "$c" ] || continue
    n=${c##*/}
    [ "$n" != .vscode ] || continue
    if [ -d "$c" ] && [ ! -L "$c" ] && [ -n "$(find "$c" -name .vscode -prune -print | head -n 1)" ]
    then clone_bare "$c" "$2/$n" || return 1
    else clone "$c" "$2/$n" || return 1
    fi
  done
  touch -r "$1" "$2"
}
while IFS= read -r f || [ -n "$f" ]; do
  case "$f" in ''|'#'*) continue ;; esac
  f=${f%/}
  [ -e "$main/$f" ] && [ ! -e "$here/$f" ] || continue
  mkdir -p "$(dirname "$here/$f")" || continue
  if [ -d "$main/$f" ]; then
    t="$here/$f.keel-copy.$$"
    rm -rf "$t"
    # a whole clone, its .vscode folders removed; if the clone or that removal fails, the bare clone
    how=cloned
    if clone "$main/$f" "$t"; then
      find "$t" -type d -name .vscode -prune -exec rm -rf {} + 2>/dev/null
      [ -z "$(find "$t" -name .vscode -prune -print | head -n 1)" ] || how=
    else how=; fi
    if [ -z "$how" ]; then
      rm -rf "$t"; how="cloned without .vscode (the whole clone was refused)"; clone_bare "$main/$f" "$t" || how=
    fi
    if [ -n "$how" ] && [ ! -e "$here/$f" ] && mv "$t" "$here/$f"; then
      echo "keel post-checkout: $f $how" >&2
    else rm -rf "$t"; echo "keel post-checkout: $f not cloned (no copy-on-write here); skipped" >&2; fi
  else cp -p "$main/$f" "$here/$f"
  fi
done < "$main/.gitworktreecopy"
exit 0
"#;

/// Keel's hooks dir: inside the COMMON git dir, so it is never tracked - no branch can ship (or merge
/// in) a neutered hook - and every worktree of this repo shares the one install.
fn keel_hooks_dir(repo: &Path) -> Result<PathBuf, String> {
    let common = repo.join(git(repo, &["rev-parse", "--git-common-dir"], &[])?); // join keeps an absolute path as-is
    Ok(common.canonicalize().unwrap_or(common).join("keel-hooks"))
}

/// What installing Keel's hooks would stop git from running: a `core.hooksPath` (any scope) other
/// than Keel's, else every entry of `<common>/hooks/` that is not a `*.sample`. Empty = nothing.
fn hook_conflicts(hooks_path: Option<&str>, keel: &Path, hooks_dir: &str, entries: &[String]) -> Vec<String> {
    match hooks_path {
        Some(h) if is_keel_path(h, keel) => vec![],
        Some(h) => vec![format!("core.hooksPath = {h}")],
        None => entries.iter().filter(|n| !n.ends_with(".sample")).map(|n| format!("{hooks_dir}/{n}")).collect(),
    }
}

const HOOKS_FIX: &str = "keel hooks install   (it refuses to replace another tool's hooks unless --force)";

/// Guard D (UC-GATE-6): why git is not running Keel's hooks here, if it is not.
fn hooks_problem(repo: &Path) -> Option<String> {
    match keel_hooks_dir(repo) {
        Ok(keel) => hooks_problem_of(git(repo, &["config", "--get", "core.hooksPath"], &[]).ok().as_deref(), &keel),
        Err(e) => Some(e),
    }
}

/// Component-wise, so a trailing `/` or a `./` segment in `core.hooksPath` is still Keel's path.
fn is_keel_path(hooks_path: &str, keel: &Path) -> bool {
    Path::new(hooks_path) == keel
}

fn hooks_problem_of(hooks_path: Option<&str>, keel: &Path) -> Option<String> {
    match hooks_path {
        Some(h) if is_keel_path(h, keel) => None,
        Some(h) => Some(format!("core.hooksPath is {h}, not Keel's {} - git runs another tool's hooks, so the merge gate is off", keel.display())),
        None => Some("core.hooksPath is unset - Keel's hooks are not installed in this clone, so the merge gate is off".into()),
    }
}

fn hooks_install(repo: &Path, force: bool) -> Result<i32, String> {
    use std::os::unix::fs::PermissionsExt;
    let dir = keel_hooks_dir(repo)?;
    if !force {
        let current = git(repo, &["config", "--get", "core.hooksPath"], &[]).ok();
        let own = dir.parent().unwrap_or(&dir).join("hooks");
        let entries: Vec<String> =
            std::fs::read_dir(&own).map(|rd| rd.flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect()).unwrap_or_default();
        let conflicts = hook_conflicts(current.as_deref(), &dir, &own.to_string_lossy(), &entries);
        if !conflicts.is_empty() {
            eprintln!(
                "keel hooks install: refused - another hook setup is in place, and installing Keel's would stop git running it:\n    {}\n  fix -> keel hooks install --force   (replaces it; Keel does not chain other tools' hooks - move what they did into .keel/config.toml [check] or drop it)",
                conflicts.join("\n    ")
            );
            return Ok(1);
        }
    }
    std::fs::create_dir_all(&dir).map_err(|e| format!("keel: mkdir {}: {e}", dir.display()))?;
    for (name, body) in [
        ("pre-commit", PRE_COMMIT),
        ("commit-msg", COMMIT_MSG),
        ("pre-merge-commit", PRE_MERGE_COMMIT),
        ("pre-push", PRE_PUSH),
        ("reference-transaction", REFERENCE_TRANSACTION),
        ("post-checkout", POST_CHECKOUT),
        ("verify-doc-post", DOC_POST),
        ("verify-doc-stop", DOC_STOP),
    ] {
        let p = dir.join(name);
        std::fs::write(&p, body).map_err(|e| format!("keel: write {}: {e}", p.display()))?;
        std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o755)).map_err(|e| e.to_string())?;
    }
    // Absolute: a relative hooksPath resolves against the worktree, i.e. against branch content.
    let d = dir.to_string_lossy();
    git(repo, &["config", "--local", "core.hooksPath", &d], &[])?;
    println!(
        "hooks installed - core.hooksPath = {d}\n  lives in the git dir, outside repo content - never commit hooks; \
         install once per repo (every worktree of it already shares this install)"
    );
    Ok(0)
}

/// What `pre-commit` does for the commit being made. A merge finished by hand is judged by the gate
/// git did not run; a non-merge commit on main is refused; any other commit is lint-checked.
#[derive(Debug, PartialEq, Eq)]
enum CommitCheck {
    MergeGate,
    RefuseMain,
    Lint,
}

fn commit_check(branch: &str, main: &str, merging: bool) -> CommitCheck {
    if merging {
        CommitCheck::MergeGate
    } else if branch == main {
        CommitCheck::RefuseMain
    } else {
        CommitCheck::Lint
    }
}

/// A staged diff touches a code path when git lists a staged path under `code_paths` - the same git
/// pathspecs the gate binds (UC-GATE-5); empty `code_paths` = every path is code. Reads the index git
/// is committing (a temporary one for `git commit -a`), as `keel check`'s own `git diff --cached` must.
fn staged_code(repo: &Path, code_paths: &[String]) -> Result<bool, String> {
    let mut a = vec!["diff", "--cached", "--name-only", "--no-renames", "-z", "--"];
    a.extend(code_paths.iter().map(String::as_str));
    Ok(!git(repo, &a, &[])?.is_empty())
}

/// `pre-commit`: main stays merge-only, lint guards a code commit, and a merge git leaves to `git commit`
/// (a conflicted one finished by hand) gets the gate `pre-merge-commit` would have run (DEC-17, DEC-29).
fn pre_commit(repo: &Path, cfg: &Config) -> Result<i32, String> {
    let branch = git(repo, &["symbolic-ref", "--short", "-q", "HEAD"], &[]).unwrap_or_default();
    let merging = repo.join(git(repo, &["rev-parse", "--git-path", "MERGE_HEAD"], &[])?).exists();
    match commit_check(&branch, &cfg.branches.main, merging) {
        CommitCheck::RefuseMain => {
            eprintln!("keel: commit refused - '{branch}' is merge-only.\n  fix -> git switch -c <branch>   (then commit there and merge into {branch})");
            Ok(1)
        }
        CommitCheck::MergeGate => gate::verify_dod(repo, &load_config_at_head(repo)?, &["hook"]),
        CommitCheck::Lint => {
            if !staged_code(repo, &cfg.code_paths)? {
                return Ok(0);
            }
            let code = lint(repo, cfg)?;
            if code != 0 {
                eprintln!(
                    "keel: commit refused - the staged diff changes a code path and keel lint is red\n  fix -> make `keel lint` green, then commit again"
                );
            }
            Ok(code)
        }
    }
}

/// `keel doc-roles <data file>...` (E-APPLIST.W12): each named file's roles as the doc check and the
/// sign-off read them (verify_doc::data_head), with the id and page of its document holding
/// `artifact`, as one JSON answer on stdout, `doc-roles/v1`; a file that gives no role carries its
/// problem. Reads only the named files and writes nothing, so the local app's Open finds a page by
/// keel's own reading, never by a copy of it.
fn doc_roles(paths: &[&str]) -> Result<i32, String> {
    if paths.is_empty() {
        return Err(help::DOC_ROLES.into());
    }
    let files: Vec<serde_json::Value> = paths.iter().map(|p| doc_roles_of(p)).collect();
    println!("{}", serde_json::json!({ "schema": "doc-roles/v1", "files": files }));
    Ok(0)
}

/// One file's entry in `keel doc-roles`' answer: path as given, roles, id, page, problem.
fn doc_roles_of(path: &str) -> serde_json::Value {
    let read = match std::fs::symlink_metadata(path) {
        Err(e) => Err(format!("unreadable: {}", e.kind())),
        Ok(m) if !m.is_file() => Err("not a regular file".to_string()),
        Ok(m) => match verify_doc::size_problem(m.len()) {
            Some(p) => Err(p),
            None => std::fs::read(path).map_err(|e| format!("unreadable: {}", e.kind())).and_then(verify_doc::data_head),
        },
    };
    match read {
        Ok(h) => serde_json::json!({ "path": path, "roles": h.roles, "id": h.id, "page": h.page, "problem": null }),
        Err(p) => serde_json::json!({ "path": path, "roles": [], "id": null, "page": null, "problem": p }),
    }
}

/// No paths: every page (`.html`) and data file (`.yaml`) under docs.root, tracked or untracked, not
/// ignored. Each path checks its pair (`verify_doc::pair_of`), each pair once. A config that is there
/// but malformed is an error with paths too; with paths and no config file, every path is checked
/// and no page is capped by path.
fn verify_doc(repo: &Path, paths: &[&str]) -> Result<i32, String> {
    let cfg = if paths.is_empty() || repo.join(".keel/config.toml").exists() { Some(load_config(repo)?) } else { None };
    if let Some(bad) = cfg.as_ref().and_then(|c| caps_problem(&c.docs.caps)) {
        return Err(format!("keel: bad .keel/config.toml: {bad}"));
    }
    let files: Vec<String> = match &cfg {
        Some(cfg) if paths.is_empty() => {
            let root = cfg.docs.root.trim_end_matches('/');
            let (html, yaml) = (format!("{root}/*.html"), format!("{root}/*.yaml"));
            let ls = git(repo, &["ls-files", "--cached", "--others", "--exclude-standard", "--", &html, &yaml], &[])?;
            ls.lines().map(|l| repo.join(l).to_string_lossy().into_owned()).collect()
        }
        _ => paths.iter().map(|s| s.to_string()).collect(),
    };
    let rel = RepoRel::new(repo);
    let in_docs = in_docs(&rel, cfg.as_ref().map(|c| c.docs.root.as_str()));
    let caps = cfg.as_ref().map(|c| compile_caps(&c.docs.caps)).unwrap_or_default();
    let mut seen = std::collections::BTreeSet::new();
    let mut red = false;
    for f in &files {
        let Some(pair) = verify_doc::pair_of(Path::new(f), &in_docs) else { continue };
        if !seen.insert(pair.page.clone()) {
            continue;
        }
        let cap = if caps.is_empty() { None } else { rel.of(&pair.page).and_then(|r| path_cap(&caps, &r)) };
        let errs = verify_doc::verify_pair(&pair.page, pair.data.as_deref(), cap);
        for (file, e) in &errs {
            eprintln!("{}: {e}", file.display());
        }
        red |= !errs.is_empty();
    }
    Ok(red as i32)
}

/// Whether a path on disk is under docs.root (`root`; with no config, every path is): the path made
/// repo-relative, then `verify_doc::under_root`, the one docs.root test the tip-side callers use too.
fn in_docs<'a>(rel: &'a RepoRel, root: Option<&str>) -> impl Fn(&Path) -> bool + 'a {
    let under = root.map(verify_doc::under_root);
    move |p: &Path| under.as_ref().is_none_or(|u| rel.of(p).is_some_and(|r| u(Path::new(&r))))
}

/// `[docs.caps]` as (glob, cap, compiled glob), each glob compiled once per run.
type Caps<'a> = Vec<(&'a str, usize, regex::Regex)>;

fn compile_caps(caps: &std::collections::BTreeMap<String, usize>) -> Caps<'_> {
    caps.iter().filter_map(|(g, c)| notes::glob_re(g).map(|r| (g.as_str(), *c, r))).collect()
}

/// The `[docs.caps]` entry for a repo path: the smallest cap among the globs that match it.
fn path_cap<'a>(caps: &[(&'a str, usize, regex::Regex)], rel: &str) -> Option<(&'a str, usize)> {
    caps.iter().filter(|(_, _, r)| r.is_match(rel)).map(|(g, c, _)| (*g, *c)).min_by_key(|(_, c)| *c)
}

/// `[docs.caps]` keys with no glob shape (`docs/decisions/`, `docs/decisions`, `docs/a.yaml`): a glob
/// matches the whole path, so such a key never matches a page and its cap would be silently off. A
/// key with `*` or `?`, or that names a page (`docs/install.html`), is a glob. A key whose last part
/// holds a dot (`docs/a.yaml`, `docs/v1.0`) may be a file, so it is named as no page before its
/// folder form is offered; `<key>/**` alone would leave a file's cap off.
fn caps_problem(caps: &std::collections::BTreeMap<String, usize>) -> Option<String> {
    let bad: Vec<String> = caps
        .keys()
        .filter(|k| !k.contains(['*', '?']) && !k.ends_with(".html"))
        .map(|k| {
            let folder = k.trim_end_matches('/');
            let glob = format!("{folder}/**");
            if folder.rsplit('/').next().is_some_and(|last| last.contains('.')) {
                format!("[docs.caps] key \"{k}\" names no page: a cap glob matches .html pages; a folder is \"{glob}\"")
            } else {
                format!("[docs.caps] key \"{k}\" is a prefix, not a glob: write \"{glob}\"")
            }
        })
        .collect();
    (!bad.is_empty()).then(|| bad.join("\n"))
}

/// A path's place in the repo, `/`-separated, when it is inside it (the file or its directory must
/// exist). The repo and the working directory are resolved once.
struct RepoRel {
    repo: Option<PathBuf>,
    cwd: Option<PathBuf>,
}

impl RepoRel {
    fn new(repo: &Path) -> Self {
        RepoRel { repo: std::fs::canonicalize(repo).ok(), cwd: std::env::current_dir().ok() }
    }

    fn of(&self, p: &Path) -> Option<String> {
        let abs = if p.is_absolute() { p.to_owned() } else { self.cwd.as_ref()?.join(p) };
        let (dir, name) = (abs.parent()?, abs.file_name()?);
        let full = std::fs::canonicalize(dir).ok()?.join(name);
        let rel = full.strip_prefix(self.repo.as_ref()?).ok()?;
        Some(rel.components().map(|c| c.as_os_str().to_string_lossy()).collect::<Vec<_>>().join("/"))
    }
}

fn run() -> Result<i32, String> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    if let ["--version" | "-V"] = args.as_slice() {
        println!("keel {}\n{KEEL_MARK} (not keel.so)", env!("CARGO_PKG_VERSION"));
        return Ok(0);
    }
    // R50: the sign-off commands run from their checkout's root and check its git links before the first git call.
    if args.first() == Some(&"mr") {
        if let Some(why) = mr::checkout_problem(&std::env::current_dir().map_err(|e| e.to_string())?) {
            eprintln!("keel mr: refused - {why}");
            return Ok(1);
        }
    }
    // Reads only the files it is given, inside a repository or not: the local app runs it from / (E-APPLIST.W12).
    if let ["doc-roles", paths @ ..] = args.as_slice() {
        return doc_roles(paths);
    }
    // The Keel folder's commands read only what the binary embeds: the app runs them from anywhere. `router` runs a
    // script of this keel's own folder, which finds its project through git (E-APPBUNDLE.W4).
    match args.as_slice() {
        ["bundle", "write", dir] => return bundle::write(Path::new(dir)),
        ["link"] => return bundle::link(),
        ["guide"] => return bundle::guide(),
        ["router", rest @ ..] => return router::run(rest),
        _ => {}
    }
    // Runs claude with the Keel plugin from any folder, a repository or not (E-APPBUNDLE.W3).
    if let ["claude", rest @ ..] = args.as_slice() {
        return claude::run(rest);
    }
    let repo = repo_root()?;
    match args.as_slice() {
        ["init", flags @ ..] => match init::Opts::parse(flags) {
            Some(opts) => init::run(&repo, opts),
            None => Err(help::INIT.into()),
        },
        ["migrate"] => migrate::run(&repo),
        ["hooks", "install"] => hooks_install(&repo, false),
        ["hooks", "install", "--force"] => hooks_install(&repo, true),
        ["lint"] => lint(&repo, &load_config(&repo)?),
        ["check"] => {
            let cfg = load_config(&repo)?;
            if let Some(p) = hooks_problem(&repo) {
                eprintln!("keel check: warning - {p}\n  fix -> {HOOKS_FIX}");
            }
            check(&repo, &cfg)
        }
        // The commit level is judged by HEAD's committed rules, never the folder's file (E-KEELFIX.W1).
        ["hook", "pre-commit"] => pre_commit(&repo, &load_config_for_commit(&repo)?),
        ["hook", "commit-msg", file] => mr::commit_msg(&repo, &load_config_committed(&repo)?, file),
        ["hook", "reference-transaction"] => match load_config(&repo) {
            Ok(cfg) => gate::ref_guard(&repo, &cfg, &std::io::read_to_string(std::io::stdin()).map_err(|e| e.to_string())?),
            Err(_) => Ok(0),
        },
        ["hook", "pre-push", remote, ..] => pre_push(&repo, &load_config(&repo)?, remote),
        ["notes", "write", kind, rest @ ..] => notes::write(&repo, &load_config(&repo)?, kind, rest),
        ["verify-doc", paths @ ..] => verify_doc(&repo, paths),
        ["verify-dod", "hook"] => gate::verify_dod(&repo, &load_config_at_head(&repo)?, &["hook"]),
        ["verify-dod", rest @ ..] => gate::verify_dod(&repo, &load_config(&repo)?, rest),
        ["preflight", rest @ ..] => gate::preflight_cmd(&repo, &load_config(&repo)?, rest),
        ["mr", "commit", ..] => mr::run(&repo, &load_config_for_mr_commit(&repo)?, &args[1..]),
        // K5: the rule files a `keel mr commit` would judge, by the same committed rules.
        ["mr", "staged", ..] => mr::run(&repo, &load_config_committed(&repo)?, &args[1..]),
        // The roster a signing command would judge by, under that command's own config: commit's for commit, else the folder's.
        ["mr", "roster", "commit", ..] => mr::run(&repo, &load_config_for_commit(&repo)?, &args[1..]),
        ["mr", rest @ ..] => mr::run(&repo, &load_config(&repo)?, rest),
        _ => Err("usage: keel <init [-f] [--agents-md] [--codex-dsh] | migrate | lint | check | verify-doc | doc-roles | bundle write <dir> | link | guide | claude [args] | router <tool|session|check> [args...] | verify-dod | preflight | mr <setup|commit|staged|roster|confirm> | hooks install [--force] | notes write <test|doc|cr>>".into()),
    }
}

fn main() {
    help::exit_if_asked();
    std::process::exit(run().unwrap_or_else(|e| {
        eprintln!("{e}");
        1
    }));
}

#[cfg(test)]
mod tests {
    use super::{
        caps_problem, commit_check, compile_caps, git, hook_conflicts, hooks_problem_of, in_docs, no_git_env, path_cap, staged_policy, CommitCheck, Config,
        PushScratch, RepoRel, ReportPolicy, COMMIT_MSG, DOC_POST, DOC_STOP, GIT_HOOK_ENV, GIT_LOCAL_ENV, INSTALL_PAGE, KEEL_MARK, POLICY, PRE_COMMIT,
        PRE_MERGE_COMMIT, PRE_PUSH,
    };
    use std::ffi::OsStr;
    use std::path::Path;
    use std::process::Command;

    fn removed(c: &Command) -> Vec<String> {
        let mut r: Vec<String> = c.get_envs().filter(|(_, v)| v.is_none()).map(|(k, _)| k.to_string_lossy().into_owned()).collect();
        r.sort();
        r
    }

    #[test]
    fn verify_doc_reads_docs_root_as_the_tip_side_does_odd_roots_too() {
        // keel verify-doc tests paths on disk; check 6, the doc writer and keel mr test repo-relative
        // names with verify_doc::under_root. One docs.root reading: the two agree on every root.
        let d = tempfile::TempDir::new().unwrap();
        for dir in ["docs/work", "docsx", "src/docs"] {
            std::fs::create_dir_all(d.path().join(dir)).unwrap();
        }
        let rel = RepoRel::new(d.path());
        let names = ["docs/work/a.yaml", "docs/a.html", "docsx/a.yaml", "src/docs/a.yaml", "a.yaml"];
        for root in ["docs", "docs/", "docs/.", "docs//", "./docs", "docs/work", "", "/", "."] {
            let (disk, tip) = (in_docs(&rel, Some(root)), crate::verify_doc::under_root(root));
            for n in names {
                assert_eq!(disk(&d.path().join(n)), tip(Path::new(n)), "root {root:?}, {n}");
            }
        }
        let disk = in_docs(&rel, Some("docs/."));
        assert!(disk(&d.path().join("docs/work/a.yaml")) && !disk(&d.path().join("docsx/a.yaml")), "docs/. is docs");
        assert!(in_docs(&rel, None)(&d.path().join("src/docs/a.yaml")), "no config: every path is under docs.root");
    }

    #[test]
    fn no_git_env_removes_every_local_var_and_keeps_the_index_only_when_asked() {
        let child = no_git_env(Command::new("x"), false);
        let mut all: Vec<String> = GIT_LOCAL_ENV.iter().chain(&GIT_HOOK_ENV).map(|s| s.to_string()).collect();
        all.sort();
        assert_eq!(removed(&child), all);

        let mut own = no_git_env(Command::new("x"), true);
        own.env("GIT_INDEX_FILE", "/tmp/i");
        let mut rest: Vec<String> = GIT_LOCAL_ENV.iter().filter(|k| **k != "GIT_INDEX_FILE").map(|s| s.to_string()).collect();
        rest.sort();
        assert_eq!(removed(&own), rest);
        assert!(own.get_envs().any(|(k, v)| k == "GIT_INDEX_FILE" && v == Some(OsStr::new("/tmp/i"))), "an explicit env set after the strip wins");
    }

    #[test]
    fn the_strip_list_covers_gits_local_env_vars() {
        let o = no_git_env(Command::new("git"), false).args(["rev-parse", "--local-env-vars"]).current_dir("/").output().unwrap();
        assert!(o.status.success());
        for v in String::from_utf8(o.stdout).unwrap().lines() {
            assert!(GIT_LOCAL_ENV.contains(&v), "GIT_LOCAL_ENV misses {v}");
        }
    }

    #[test]
    fn hooks_problem_passes_for_keels_path_and_fails_for_a_foreign_or_unset_one() {
        let keel = Path::new("/r/.git/keel-hooks");
        assert_eq!(hooks_problem_of(Some("/r/.git/keel-hooks"), keel), None);
        let foreign = hooks_problem_of(Some(".husky"), keel).unwrap();
        assert!(foreign.contains(".husky") && foreign.contains("/r/.git/keel-hooks"), "{foreign}");
        assert!(hooks_problem_of(None, keel).unwrap().contains("unset"));
        assert!(hooks_problem_of(Some("/other/.git/keel-hooks"), keel).is_some(), "another repo's install is not this one's");
    }

    #[test]
    fn hook_conflicts_treat_sample_only_as_clean_and_anything_else_as_foreign() {
        let names = |v: &[&str]| v.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        let keel = Path::new("/r/.git/keel-hooks");
        let samples = names(&["pre-commit.sample", "pre-push.sample"]);
        assert!(hook_conflicts(None, keel, "/r/.git/hooks", &samples).is_empty());
        assert!(hook_conflicts(None, keel, "/r/.git/hooks", &[]).is_empty());
        for own in ["/r/.git/keel-hooks", "/r/.git/keel-hooks/", "/r/.git/./keel-hooks"] {
            assert!(hook_conflicts(Some(own), keel, "/r/.git/hooks", &names(&["pre-commit"])).is_empty(), "Keel's own path {own}: a re-install");
            assert_eq!(hooks_problem_of(Some(own), keel), None, "guard D agrees on {own}");
        }
        assert_eq!(
            hook_conflicts(None, keel, "/r/.git/hooks", &names(&["pre-commit.sample", "pre-commit", "husky.sh"])),
            ["/r/.git/hooks/pre-commit", "/r/.git/hooks/husky.sh"]
        );
        assert_eq!(hook_conflicts(Some(".husky"), keel, "/r/.git/hooks", &samples), ["core.hooksPath = .husky"]);
    }

    const BASE: &str = "[check]\nlint = \"true\"\ntest = \"true\"\n[branches]\nmain = \"main\"\n[docs]\nroot = \"docs/\"\n";

    #[test]
    fn mr_report_parses_its_three_values_defaults_to_required_and_rejects_a_fourth() {
        let parse = |mr: &str| toml::from_str::<Config>(&format!("{BASE}{mr}"));
        assert_eq!(parse("").unwrap().mr.report, ReportPolicy::Required);
        assert_eq!(parse("[mr]\ntiers = [\"key\"]\n").unwrap().mr.report, ReportPolicy::Required);
        for (v, want) in [("required", ReportPolicy::Required), ("optional", ReportPolicy::Optional), ("none", ReportPolicy::None)] {
            let c = parse(&format!("[mr]\nreport = \"{v}\"\n")).unwrap();
            assert_eq!(c.mr.report, want);
            assert_eq!(c.mr.tiers, ["email", "username", "key"], "tiers keep their default beside report");
        }
        let e = parse("[mr]\nreport = \"sometimes\"\n").err().unwrap().to_string();
        for needle in ["report", "required", "optional", "none"] {
            assert!(e.contains(needle), "{needle} missing from: {e}");
        }
    }

    #[test]
    fn commit_check_routes_a_merge_to_the_gate_main_to_a_refusal_and_the_rest_to_lint() {
        assert_eq!(commit_check("main", "main", true), CommitCheck::MergeGate, "a merge finished by hand on main is gated, not refused");
        assert_eq!(commit_check("epic/e", "main", true), CommitCheck::MergeGate, "a merge on an epic is gated too");
        assert_eq!(commit_check("main", "main", false), CommitCheck::RefuseMain);
        assert_eq!(commit_check("epic/e", "main", false), CommitCheck::Lint);
        assert_eq!(commit_check("wu/e/a", "main", false), CommitCheck::Lint);
        assert_eq!(commit_check("", "main", false), CommitCheck::Lint, "a detached HEAD is not main");
    }

    #[test]
    fn git_shims_guard_a_missing_keel_with_both_install_hints_then_exec_their_hook() {
        let broken = r#"if [ -L "$HOME/.keel/bin/keel" ] && [ ! -e "$HOME/.keel/bin/keel" ]; then echo "keel: $HOME/.keel/bin/keel is a broken link - the Keel app was moved or removed; open the Keel app to repair it" >&2; exit 1; fi"#;
        let pick = r#"keel_link="$HOME/.keel/bin/keel""#;
        let taken = r#"if [ -x "$keel_link" ]; then keel="$keel_link"; else"#;
        let missing = format!(
            r#"command -v keel >/dev/null 2>&1 || {{ echo "keel: binary not on PATH; install it (cargo install --git https://github.com/lesslucifer/Keel) or run: git config --unset core.hooksPath" >&2; echo "keel: prebuilt binaries, npm and Homebrew: {INSTALL_PAGE}" >&2; exit 1; }}"#
        );
        let foreign = format!(
            r#"{}{{ echo "keel: $keel is not Keel, the merge-gate CLI - another program is named keel (e.g. keel.so), or a Keel older than 2026-11-10 (upgrade it); put Keel first on PATH: {INSTALL_PAGE}" >&2; exit 1; }}"#,
            foreign_guard()
        );
        for (shim, exec) in [
            (PRE_COMMIT, "exec \"$keel\" hook pre-commit"),
            (PRE_MERGE_COMMIT, "exec \"$keel\" verify-dod hook"),
            (COMMIT_MSG, "exec \"$keel\" hook commit-msg \"$1\""),
            (PRE_PUSH, "exec \"$keel\" hook pre-push \"$1\""),
        ] {
            let want = ["#!/bin/sh", broken, pick, taken, missing.as_str(), "keel=keel", "fi", foreign.as_str(), exec];
            assert_eq!(shim.lines().collect::<Vec<_>>(), want, "{shim}");
            assert!(shim.ends_with('\n'));
        }
    }

    /// The shims' grep and Keel's own `--version` share one marker (open point 6).
    fn foreign_guard() -> String {
        format!("\"$keel\" --version </dev/null 2>/dev/null | grep -q '^{KEEL_MARK}' || ")
    }

    #[test]
    fn a_staged_pin_is_refused_when_above_this_keel_or_below_its_keys_unless_mr_commit_is_raising_it() {
        let good = "[check]\nlint = \"true\"\ntest = \"true\"\n[branches]\nmain = \"main\"\n[docs]\nroot = \"docs/\"\n";
        let pinned = |v: &str| format!("[keel]\nrequires = \"{v}\"\n{good}");
        assert_eq!(super::staged_config_refusal(Some(&pinned("0.2")), false), None);
        let new = super::staged_config_refusal(Some(&pinned("99.0")), false).expect("above this keel");
        assert!(new.contains("needs Keel 99.0 or newer") && new.contains("upgrade ->"), "{new}");
        assert!(super::staged_config_refusal(Some(&pinned("99.0")), true).is_some(), "mr commit never lands a pin it cannot read");
        let low = super::staged_config_refusal(Some(&pinned("0.1")), false).expect("below its own key");
        assert!(low.contains("keys need Keel 0.2"), "{low}");
        assert_eq!(super::staged_config_refusal(Some(&pinned("0.1")), true), None, "mr commit raises it");
        assert_eq!(super::staged_config_refusal(Some(good), false), None, "no [keel]: no pin");
        let foo = super::staged_config_refusal(Some(&format!("[keel]\nfoo = 1\n{good}")), false).expect("unknown key");
        assert!(foo.contains("unknown key 'foo'"), "{foo}");
    }

    #[test]
    fn committed_config_takes_heads_text_else_the_staged_one_as_a_bootstrap_else_refuses() {
        let t = |s: &str| Some(s.to_string());
        assert_eq!(super::committed_config(t("head"), t("staged")), Ok(("head".to_string(), false)), "HEAD wins over a differing staged file");
        assert_eq!(super::committed_config(t("head"), None), Ok(("head".to_string(), false)));
        assert_eq!(super::committed_config(None, t("staged")), Ok(("staged".to_string(), true)), "staged alone is a bootstrap");
        let e = super::committed_config(None, None).unwrap_err();
        assert!(e.contains("commit refused") && e.contains("fix -> git add .keel/config.toml"), "{e}");
    }

    #[test]
    fn a_staged_rules_file_is_refused_only_when_it_does_not_parse() {
        let good = "[check]\nlint = \"true\"\ntest = \"true\"\n[branches]\nmain = \"main\"\n[docs]\nroot = \"docs/\"\n";
        assert_eq!(super::staged_config_refusal(None, false), None, "unchanged or deleted: nothing to parse");
        assert_eq!(super::staged_config_refusal(Some(good), false), None);
        for bad in [good.replace("[branches]", "[branches"), good.replace("[docs]\nroot = \"docs/\"\n", ""), "lint = ".into()] {
            let e = super::staged_config_refusal(Some(&bad), false).unwrap_or_else(|| panic!("{bad:?} passed"));
            assert!(e.contains("does not parse") && e.contains("fix -> "), "{e}");
        }
        let e = super::staged_config_refusal(Some(&format!("{good}[mr]\ntiers = [\"usrname\", \"key\"]\n")), false).expect("an unknown tier is refused");
        assert!(e.contains("unknown mr tier 'usrname'") && e.contains("fix -> "), "{e}");
        // E-CRLIMIT.W1 (UC-GATE-1): a review schedule review::policy_in refuses is refused staged, by
        // the one rule the target read uses; a good one, or a cap set alone below a default, lands.
        for ok in [
            "[review]\nmax_rounds = 5\nwhole_range_rounds = 2\nfix_importants_from = 4\n",
            "[review]\nmax_rounds = 1\n",
            "[review]\nmodules = [\"src/*\"]\n",
            // E-CRLEVEL: the level tables and fix_blockers_from, by the same rule.
            "[review]\nmodules = [\"src/*\"]\n[review.wu]\nmax_rounds = 1\nfix_blockers_from = 1\n",
            "[review.epic]\nmax_rounds = 5\nfix_blockers_from = 5\n",
        ] {
            assert_eq!(super::staged_config_refusal(Some(&format!("{good}{ok}")), false), None, "{ok}");
        }
        for (bad, says) in [
            ("[review]\nmax_rounds = 0\n", "[review] max_rounds = 0 must be a whole number"),
            ("[review]\nmax_rounds = 3\nwhole_range_rounds = 4\n", "whole_range_rounds = 4 is above max_rounds = 3"),
            ("[review]\nfix_importants_from = \"2\"\n", "fix_importants_from = \"2\" must be"),
            ("[review]\nwhole_range = 2\n", "[review] whole_range is not a key keel knows"),
            ("[review.wu]\nmax_rounds = 0\n", "[review.wu] max_rounds = 0 must be a whole number"),
            ("[review.epic]\nmax_rounds = 2\nfix_blockers_from = 3\n", "[review.epic] fix_blockers_from = 3 is above max_rounds = 2"),
            ("[review.wu]\nmodules = [\"src/*\"]\n", "[review.wu] modules is not a schedule key"),
            ("[review.close]\nmax_rounds = 1\n", "[review.close] is not a table keel knows"),
            ("[review]\nwu = 1\n", "[review] wu = 1 must be a table"),
        ] {
            let e = super::staged_config_refusal(Some(&format!("{good}{bad}")), false).unwrap_or_else(|| panic!("{bad:?} passed"));
            assert!(e.contains("the staged .keel/config.toml is refused") && e.contains(says) && e.contains("fix -> "), "{e}");
        }
        // A key above an unset max_rounds names the cap it is judged by as the default one.
        let cap = crate::review::Policy::DEFAULT.max_rounds;
        let e = super::staged_config_refusal(Some(&format!("{good}[review]\nwhole_range_rounds = {}\n", cap + 1)), false).expect("above the default cap");
        assert!(e.contains(&format!("whole_range_rounds = {} is above max_rounds = {cap}, the default cap (max_rounds is not set)", cap + 1)), "{e}");
    }

    #[test]
    fn validate_refuses_exactly_the_tiers_keel_does_not_know() {
        let cfg = |tiers: &str| {
            toml::from_str::<super::Config>(&format!(
                "[check]\nlint = \"true\"\ntest = \"true\"\n[branches]\nmain = \"main\"\n[docs]\nroot = \"docs/\"\n[mr]\ntiers = {tiers}\n"
            ))
            .unwrap()
        };
        for t in crate::mr::KNOWN_TIERS {
            assert_eq!(super::validate(&cfg(&format!("[\"{t}\"]"))), Ok(()), "{t}");
        }
        assert_eq!(super::validate(&cfg("[]")), Ok(()));
        for bad in ["usrname", "Key", "", "key ", "github"] {
            let e = super::validate(&cfg(&format!("[\"key\", \"{bad}\"]"))).unwrap_err();
            assert!(e.contains(&format!("unknown mr tier '{bad}'")), "{e}");
        }
    }

    #[test]
    fn the_marker_and_install_page_are_the_texts_keel_prints_and_links() {
        assert_eq!(KEEL_MARK, "Keel: merge-gate workflow CLI");
        assert_eq!(INSTALL_PAGE, "https://github.com/lesslucifer/Keel/blob/main/docs/install.html");
    }

    /// E-WSANDBOX.W7 C5: DOC_STOP tells a router of a red doc once (it sends a worker) and holds every
    /// other session every time, as before.
    #[test]
    fn doc_stop_tells_the_router_once_and_holds_every_other_session() {
        use std::io::Write;
        use std::os::unix::fs::PermissionsExt;
        let d = tempfile::TempDir::new().unwrap();
        let bin = d.path().join("bin");
        std::fs::create_dir_all(&bin).unwrap();
        let red = d.path().join("red");
        let keel = format!(
            "#!/bin/sh\n[ \"$1\" = --version ] && {{ echo '{KEEL_MARK} 0.1.0'; exit 0; }}\n[ -e '{}' ] || exit 0\necho 'docs/a.html: red'; exit 1\n",
            red.display()
        );
        std::fs::write(bin.join("keel"), keel).unwrap();
        std::fs::set_permissions(bin.join("keel"), std::fs::Permissions::from_mode(0o755)).unwrap();
        let path = format!("{}:{}", bin.display(), std::env::var("PATH").unwrap());
        let tr = |who: &str| {
            let f = d.path().join(format!("{who}.jsonl"));
            std::fs::write(&f, format!("{{\"type\":\"user\",\"agentSetting\":\"{who}\"}}\n")).unwrap();
            f
        };
        let (rt, wt) = (tr("router"), tr("worker"));
        // The hook speaks only inside a Keel project: a repo whose HEAD commits the policy.
        let proj = d.path().join("proj");
        std::fs::create_dir_all(proj.join(".keel")).unwrap();
        std::fs::write(proj.join(".keel/config.toml"), "").unwrap();
        for a in [&["init", "-q"][..], &["add", "."], &["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "p"]] {
            assert!(no_git_env(Command::new("git"), false).args(a).current_dir(&proj).status().unwrap().success());
        }
        let run = |input: &str| {
            let mut c = no_git_env(Command::new("sh"), false)
                .args(["-c", DOC_STOP])
                .current_dir(&proj)
                .env("HOME", d.path())
                .env("PATH", &path)
                .stdin(std::process::Stdio::piped())
                .stdout(std::process::Stdio::piped())
                .stderr(std::process::Stdio::piped())
                .spawn()
                .unwrap();
            c.stdin.take().unwrap().write_all(input.as_bytes()).unwrap();
            let o = c.wait_with_output().unwrap();
            (o.status.code(), String::from_utf8_lossy(&o.stderr).to_string())
        };
        let ev = |agent: Option<&str>, active: bool, t: &Path| {
            let mut e = serde_json::json!({"hook_event_name": "Stop", "stop_hook_active": active, "transcript_path": t});
            if let Some(a) = agent {
                e["agent_type"] = a.into();
            }
            e.to_string()
        };
        std::fs::write(&red, "").unwrap();
        let told = "send the worker that owns it to fix it";
        for who in [Some("router"), Some("keel:router"), None] {
            let (code, err) = run(&ev(who, false, &rt));
            assert_eq!(code, Some(2), "{who:?}: {err}");
            assert!(err.contains(told) && err.contains("docs/a.html: red"), "{who:?}: {err}");
            assert_eq!(run(&ev(who, true, &rt)).0, Some(0), "{who:?}: held a second time");
        }
        for (who, t) in [(Some("worker"), &wt), (None, &wt), (Some("worker"), &rt)] {
            for active in [false, true] {
                let (code, err) = run(&ev(who, active, t));
                assert_eq!(code, Some(2), "{who:?} active={active}");
                assert!(err.contains("A doc is red - fix it") && !err.contains(told), "{who:?}: {err}");
            }
        }
        assert_eq!(run("").0, Some(2), "no input: held as before");
        std::fs::remove_file(&red).unwrap();
        assert_eq!(run(&ev(Some("router"), false, &rt)).0, Some(0));
        assert_eq!(run(&ev(Some("worker"), false, &wt)).0, Some(0));
    }

    #[test]
    fn harness_hooks_exit_0_on_a_foreign_keel_as_on_a_missing_one() {
        let guard = format!("{}exit 0", foreign_guard());
        for hook in [DOC_POST, DOC_STOP] {
            let lines: Vec<&str> = hook.lines().collect();
            assert_eq!(lines[1], r#"keel_link="$HOME/.keel/bin/keel""#, "{hook}");
            assert_eq!(lines[2], r#"if [ -x "$keel_link" ]; then keel="$keel_link"; else"#, "{hook}");
            assert_eq!(lines[3], "command -v keel >/dev/null 2>&1 || exit 0", "{hook}");
            assert_eq!(lines[4], "keel=keel", "{hook}");
            assert_eq!(lines[5], "fi", "{hook}");
            let at = lines.iter().position(|l| *l == guard).unwrap_or_else(|| panic!("no guard: {hook}"));
            assert!(lines[at + 1].contains("git cat-file -e HEAD:.keel/config.toml"), "the Keel-project check follows the guard: {hook}");
            assert!(lines[at + 2].starts_with("out=$(\"$keel\" verify-doc"), "both sit right before the one keel call: {hook}");
        }
        let post: Vec<&str> = DOC_POST.lines().collect();
        assert!(post.iter().position(|l| *l == "[ $# -gt 0 ] || exit 0") < post.iter().position(|l| *l == guard), "DOC_POST filters paths first");
    }

    /// E-APPBUNDLE.W3: both doc hooks check "is this a Keel project" (a repo whose HEAD commits the policy)
    /// before their first `keel verify-doc` call; the after-write hook judges from its folder, as keel verify-doc does,
    /// and only after it has filtered the paths. The stop hook takes a plugin's `keel:router` as the router.
    #[test]
    fn the_doc_hooks_stay_silent_outside_a_committed_keel_project() {
        for (name, hook, dir) in [("post", DOC_POST, r#"(cd "." &&"#), ("stop", DOC_STOP, r#"(cd "." &&"#)] {
            let lines: Vec<&str> = hook.lines().collect();
            let at = lines.iter().position(|l| l.starts_with(dir)).unwrap_or_else(|| panic!("{name}: no project line"));
            assert!(
                lines[at].ends_with("git rev-parse --show-toplevel >/dev/null 2>&1 && git cat-file -e HEAD:.keel/config.toml 2>/dev/null) || exit 0"),
                "{name}"
            );
            let first = lines.iter().position(|l| l.contains("verify-doc")).unwrap();
            assert!(at < first, "{name}: the project line comes before the first verify-doc call");
        }
        let post: Vec<&str> = DOC_POST.lines().collect();
        let filter = post.iter().position(|l| *l == "[ $# -gt 0 ] || exit 0").unwrap();
        assert!(filter < post.iter().position(|l| l.starts_with("(cd ")).unwrap(), "paths are filtered first, so $1 exists");
        assert!(DOC_STOP.contains(r#"[ "$who" = router ] || [ "$who" = keel:router ]"#), "{DOC_STOP}");
    }

    /// E-APPBUNDLE.W3 review round 1: the hooks' shell test for "a Keel project" and the gate's own rule
    /// (`load_config_at_head`: the policy committed at HEAD) answer alike on the same four repos, so the two
    /// cannot drift apart: committed, only staged, absent, and no git at all.
    #[test]
    fn the_doc_hooks_and_the_gate_agree_on_what_a_keel_project_is() {
        let policy = "[check]\nlint=\"true\"\ntest=\"true\"\n[branches]\nmain=\"main\"\n[docs]\nroot=\"docs/\"\n";
        let d = tempfile::TempDir::new().unwrap();
        let git = |dir: &Path, a: &[&str]| {
            let o = no_git_env(Command::new("git"), false).args(["-c", "user.name=t", "-c", "user.email=t@t"]).args(a).current_dir(dir).output().unwrap();
            assert!(o.status.success(), "git {a:?}: {}", String::from_utf8_lossy(&o.stderr));
        };
        let make = |name: &str, shape: &str| {
            let p = d.path().join(name);
            std::fs::create_dir_all(p.join(".keel")).unwrap();
            if shape != "no-git" {
                git(&p, &["init", "-q", "-b", "main"]);
                std::fs::write(p.join("README"), "x").unwrap();
                git(&p, &["add", "README"]);
                git(&p, &["commit", "-q", "--no-verify", "-m", "first"]);
            }
            if shape != "absent" {
                std::fs::write(p.join(".keel/config.toml"), policy).unwrap();
            }
            match shape {
                "committed" => {
                    git(&p, &["add", ".keel"]);
                    git(&p, &["commit", "-q", "--no-verify", "-m", "policy"]);
                }
                "staged" => git(&p, &["add", ".keel"]),
                _ => {}
            }
            p
        };
        for hook in [DOC_POST, DOC_STOP] {
            let line = hook.lines().find(|l| l.contains("git cat-file -e HEAD:.keel/config.toml")).expect("the hook has the project line");
            for (shape, want) in [("committed", true), ("staged", false), ("absent", false), ("no-git", false)] {
                let p = make(&format!("{shape}-{}", hook.len()), shape);
                let gate = shape != "no-git" && super::load_config_at_head(&p).is_ok();
                assert_eq!(gate, want, "{shape}: the gate's rule");
                let out = no_git_env(Command::new("sh"), false).args(["-c", &format!("{line}\necho project")]).current_dir(&p).output().unwrap();
                let hook_says = String::from_utf8_lossy(&out.stdout).trim() == "project";
                assert_eq!(hook_says, gate, "{shape}: the hook and the gate disagree");
            }
        }
    }

    /// E-DOCSPLIT.W2: the after-write hook passes a written page or data file on, nothing else.
    #[test]
    fn the_after_write_hook_takes_pages_and_data_files_only() {
        let case: Vec<&str> = DOC_POST.lines().filter(|l| l.trim_start().starts_with("case \"$p\" in")).collect();
        assert_eq!(case, [r#"  case "$p" in *.html|*.yaml) [ -f "$p" ] && set -- "$@" "$p" ;; esac"#]);
    }

    /// E-DOCSPLIT.W2: `[docs.caps]` maps path globs to words; a page several globs match takes the
    /// smallest; no table, no cap; a cap that is not a whole number refuses the config.
    #[test]
    fn docs_caps_map_globs_to_words_and_the_smallest_match_wins() {
        let base = "[check]\nlint=\"true\"\ntest=\"true\"\n[branches]\nmain=\"main\"\n[docs]\nroot=\"docs/\"\n";
        let cfg: Config =
            toml::from_str(&format!("{base}[docs.caps]\n\"docs/decisions/*.html\" = 5000\n\"docs/**\" = 9000\n\"docs/install.html\" = 1500\n")).unwrap();
        let caps = compile_caps(&cfg.docs.caps);
        assert_eq!(path_cap(&caps, "docs/decisions/router.html"), Some(("docs/decisions/*.html", 5000)));
        assert_eq!(path_cap(&caps, "docs/install.html"), Some(("docs/install.html", 1500)));
        assert_eq!(path_cap(&caps, "docs/work/x.html"), Some(("docs/**", 9000)));
        assert_eq!(path_cap(&caps, "README.html"), None);
        let none: Config = toml::from_str(base).unwrap();
        assert!(none.docs.caps.is_empty());
        for bad in ["\"docs/a.html\" = \"many\"", "\"docs/a.html\" = -1", "\"docs/a.html\" = 1.5"] {
            assert!(toml::from_str::<Config>(&format!("{base}[docs.caps]\n{bad}\n")).is_err(), "{bad}");
        }
    }
    /// E-DOCSPLIT.W2 review round 1: a bare-prefix `[docs.caps]` key is named with its glob form;
    /// globs and file paths pass. Round 3: a key whose last part holds a dot is named as no page.
    #[test]
    fn a_prefix_caps_key_is_named_with_its_glob_form() {
        let caps = |keys: &[&str]| keys.iter().map(|k| (k.to_string(), 1)).collect::<std::collections::BTreeMap<_, _>>();
        assert_eq!(caps_problem(&caps(&["docs/*.html", "docs/**", "docs/install.html", "docs/a?.html"])), None);
        assert_eq!(
            caps_problem(&caps(&["docs/decisions/", "docs/work", "docs/*.html"])).as_deref(),
            Some("[docs.caps] key \"docs/decisions/\" is a prefix, not a glob: write \"docs/decisions/**\"\n[docs.caps] key \"docs/work\" is a prefix, not a glob: write \"docs/work/**\"")
        );
        for (key, glob) in
            [("docs/v1.0", "docs/v1.0/**"), ("docs/a.yaml", "docs/a.yaml/**"), ("docs/install.htm", "docs/install.htm/**"), ("docs/v1.0/", "docs/v1.0/**")]
        {
            assert_eq!(
                caps_problem(&caps(&[key, "docs/install.html"])),
                Some(format!("[docs.caps] key \"{key}\" names no page: a cap glob matches .html pages; a folder is \"{glob}\"")),
                "a key with a dot in its last part is no page, a file or a folder"
            );
        }
    }

    /// E-APPBUNDLE.W1: a git hook asks the app's fixed link first, refuses a broken one with the
    /// repair line, and only then falls back to PATH. The doc hooks prefer the same link.
    #[test]
    fn the_git_shim_tries_the_keel_folder_link_before_path_and_refuses_a_broken_one() {
        let broken = PRE_COMMIT.find("is a broken link - the Keel app was moved or removed; open the Keel app to repair it").unwrap();
        let pick = PRE_COMMIT.find(r#"if [ -x "$keel_link" ]"#).unwrap();
        let path = PRE_COMMIT.find("command -v keel").unwrap();
        let exec = PRE_COMMIT.find(r#"exec "$keel" hook pre-commit"#).unwrap();
        assert!(broken < pick && pick < path && path < exec, "{PRE_COMMIT}");
        assert!(PRE_COMMIT.contains(r#"[ -L "$HOME/.keel/bin/keel" ] && [ ! -e "$HOME/.keel/bin/keel" ]"#), "{PRE_COMMIT}");
        assert!(PRE_COMMIT.contains(r#"keel_link="$HOME/.keel/bin/keel""#), "{PRE_COMMIT}");
        for doc in [DOC_POST, DOC_STOP] {
            assert!(doc.contains(r#"if [ -x "$keel_link" ]; then keel="$keel_link"; else"#), "the doc hooks run the app's keel first: {doc}");
        }
    }

    /// Review round 1 (finding 8): the staged policy has one reader. It is None until the index changes the policy, then the
    /// staged bytes exactly (not the working tree's, not trimmed), and None again once the change is committed.
    #[test]
    fn the_staged_policy_is_read_from_the_index_only_when_it_changes() {
        let d = tempfile::TempDir::new().unwrap();
        let repo = d.path();
        let run = |args: &[&str]| git(repo, args, &[("GIT_CONFIG_GLOBAL", Path::new("/dev/null"))]).unwrap();
        run(&["init", "-q"]);
        std::fs::create_dir_all(repo.join(".keel")).unwrap();
        assert_eq!(staged_policy(repo).unwrap(), None, "nothing staged");
        std::fs::write(repo.join(POLICY), "code_paths = []\n\n").unwrap();
        assert_eq!(staged_policy(repo).unwrap(), None, "an unstaged file is not staged");
        run(&["add", POLICY]);
        std::fs::write(repo.join(POLICY), "code_paths = [\"x\"]\n").unwrap();
        assert_eq!(staged_policy(repo).unwrap().as_deref(), Some("code_paths = []\n\n"), "the index's bytes, not the file's");
        run(&["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "c"]);
        assert_eq!(staged_policy(repo).unwrap(), None, "a committed policy is not a staged change");
    }

    /// E-PUSHGATE.W1: the sweep removes a scratch whose lock no keel holds and keeps one whose lock is held;
    /// a claim names its scratch after this keel's pid and holds its lock until it drops.
    #[test]
    fn the_push_scratch_sweep_removes_only_unheld_scratches_and_a_claim_holds_its_own() {
        let d = tempfile::TempDir::new().unwrap();
        let p = &d.path().canonicalize().unwrap();
        git(p, &["init", "-q"], &[]).unwrap();
        let gd = p.join(".git");
        for n in ["keel-push-proof.1", "keel-push-proof.2", "keel-push-proofx"] {
            std::fs::create_dir(gd.join(n)).unwrap();
            std::fs::write(gd.join(format!("{n}.lock")), "").unwrap();
        }
        let held = std::fs::File::open(gd.join("keel-push-proof.2.lock")).unwrap();
        held.try_lock().unwrap();

        PushScratch::sweep(p, &gd);

        assert!(!gd.join("keel-push-proof.1").exists() && !gd.join("keel-push-proof.1.lock").exists(), "an unheld scratch was kept");
        assert!(gd.join("keel-push-proof.2").exists() && gd.join("keel-push-proof.2.lock").exists(), "a held scratch was swept");
        assert!(gd.join("keel-push-proofx").exists(), "a name outside keel-push-proof.<id> was touched");
        drop(held);

        let s = PushScratch::claim(p).unwrap();
        assert_eq!(s.dir, gd.join(format!("keel-push-proof.{}", std::process::id())));
        assert!(std::fs::File::open(&s.lock).unwrap().try_lock().is_err(), "a claimed scratch's lock is free");
        assert!(!gd.join("keel-push-proof.2").exists(), "the claim did not sweep the lock freed meanwhile");
        let lock = s.lock.clone();
        drop(s);
        assert!(!lock.exists(), "a dropped claim left its lock file");
    }

    /// E-PUSHGATE.W1 review: a scratch name that is a link to another worktree is only unlinked, never followed;
    /// a lock that is a FIFO or a link is never opened (the sweep would block on a FIFO); a fresh `.lock.new` is
    /// kept and an old free one removed.
    #[test]
    fn the_push_scratch_sweep_never_follows_a_link_or_opens_a_fifo_and_sweeps_an_old_orphan() {
        let d = tempfile::TempDir::new().unwrap();
        let p = &d.path().canonicalize().unwrap();
        git(p, &["init", "-q"], &[]).unwrap();
        git(p, &["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "i"], &[]).unwrap();
        let victim = p.join("victim");
        git(p, &["worktree", "add", "-q", "--detach", &victim.to_string_lossy()], &[]).unwrap();
        std::fs::write(victim.join("keep"), "k").unwrap();
        let gd = p.join(".git");
        std::os::unix::fs::symlink(&victim, gd.join("keel-push-proof.1")).unwrap();
        std::fs::write(gd.join("keel-push-proof.1.lock"), "").unwrap();
        assert!(no_git_env(Command::new("mkfifo"), false).arg(gd.join("keel-push-proof.2.lock")).status().unwrap().success());
        std::fs::create_dir(gd.join("keel-push-proof.2")).unwrap();
        std::fs::write(gd.join("keel-push-proof.3.lock.new"), "").unwrap();
        std::fs::write(gd.join("keel-push-proof.4.lock.new"), "").unwrap();
        let old = std::time::SystemTime::now() - std::time::Duration::from_secs(3600);
        std::fs::File::options().write(true).open(gd.join("keel-push-proof.4.lock.new")).unwrap().set_modified(old).unwrap();

        PushScratch::sweep(p, &gd);

        assert!(victim.join("keep").exists(), "the sweep followed the link into another worktree");
        assert!(git(p, &["worktree", "list"], &[]).unwrap().contains("victim"), "the linked worktree was unregistered");
        assert!(std::fs::symlink_metadata(gd.join("keel-push-proof.1")).is_err(), "the link itself stays");
        assert!(gd.join("keel-push-proof.2").exists(), "a scratch whose lock is a FIFO was swept");
        assert!(gd.join("keel-push-proof.3.lock.new").exists(), "a fresh .lock.new may be a live claim's");
        assert!(!gd.join("keel-push-proof.4.lock.new").exists(), "an old free .lock.new was kept");
    }

    /// E-PUSHGATE.W1 review round 1: a scratch the sweep cannot remove keeps its lock file, so the next push
    /// tries again, and is not counted as swept.
    #[test]
    fn a_scratch_the_sweep_cannot_remove_keeps_its_lock_for_the_next_push() {
        use std::os::unix::fs::PermissionsExt;
        let d = tempfile::TempDir::new().unwrap();
        let p = &d.path().canonicalize().unwrap();
        git(p, &["init", "-q"], &[]).unwrap();
        let gd = p.join(".git");
        let stuck = gd.join("keel-push-proof.1/locked");
        std::fs::create_dir_all(&stuck).unwrap();
        std::fs::write(stuck.join("f"), "f").unwrap();
        std::fs::set_permissions(&stuck, std::fs::Permissions::from_mode(0o555)).unwrap();
        std::fs::write(gd.join("keel-push-proof.1.lock"), "").unwrap();

        PushScratch::sweep(p, &gd);
        let kept = gd.join("keel-push-proof.1.lock").exists();
        std::fs::set_permissions(&stuck, std::fs::Permissions::from_mode(0o755)).unwrap();

        assert!(gd.join("keel-push-proof.1").exists(), "the test's scratch was removable after all");
        assert!(kept, "a scratch left in place lost its lock file");
        PushScratch::sweep(p, &gd);
        assert!(!gd.join("keel-push-proof.1").exists() && !gd.join("keel-push-proof.1.lock").exists(), "the next sweep did not finish it");
    }
}
