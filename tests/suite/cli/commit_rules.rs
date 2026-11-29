//! The commit hooks' rules: main is merge-only, lint, the committed rules file, hand-finished merges.

compiled!();

use super::*;

#[test]
fn commit_on_main_is_refused_but_a_branch_is_fine() {
    let d = repo(true);
    let p = d.path();
    assert!(keel(p, &["hooks", "install"]).status.success());
    // A no-op hook at the old in-tree path is just content now - it never runs.
    std::fs::create_dir_all(p.join(".keel/hooks")).unwrap();
    std::fs::write(p.join(".keel/hooks/pre-commit"), "#!/bin/sh\nexit 0\n").unwrap();
    std::fs::set_permissions(p.join(".keel/hooks/pre-commit"), std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
    std::fs::write(p.join("a"), "a").unwrap();
    // The rules are staged: with nothing committed yet, the staged rules judge the commit (E-KEELFIX.W1).
    git(p, &["add", "a", ".keel/hooks", ".keel/config.toml", ".gitignore"]);
    let c = run("git", p, &["commit", "-qm", "x"]);
    assert!(!c.status.success());
    assert!(text(&c).contains("merge-only"), "{}", text(&c));
    git(p, &["switch", "-q", "-c", "work"]);
    assert!(run("git", p, &["commit", "-qm", "x"]).status.success());
}

// ── E-SEED3.W4: the commit hook checks more ─────────────────────────────────────────────────────

/// `.keel/config.toml` with `lint` and the default code paths, one base commit on main, Keel's hooks.
fn commit_hook_repo(lint: &str) -> TempDir {
    commit_hook_repo_with(lint, "", "", "")
}

/// `commit_hook_repo`, its base commit also carrying `top` (top-level config lines), `mr` (an `[mr]`
/// table) and, when not empty, `roster` as `.keel/mr-allowed`.
fn commit_hook_repo_with(lint: &str, top: &str, mr: &str, roster: &str) -> TempDir {
    let d = repo_with_rules(lint, top, mr);
    let p = d.path();
    if !roster.is_empty() {
        std::fs::write(p.join(".keel/mr-allowed"), roster).unwrap();
    }
    git(p, &["add", "-A"]);
    git(p, &["commit", "-qm", "base"]);
    assert!(keel(p, &["hooks", "install"]).status.success());
    git(p, &["switch", "-q", "-c", "work"]);
    d
}

/// A repository with no commit on main and `.keel/config.toml` in the folder only: `lint`, the
/// default code paths, `top` (top-level lines) and `mr` (an `[mr]` table).
fn repo_with_rules(lint: &str, top: &str, mr: &str) -> TempDir {
    let d = TempDir::new().unwrap();
    let p = d.path();
    git(p, &["init", "-q", "-b", "main"]);
    git(p, &["config", "user.email", "t@t"]);
    git(p, &["config", "user.name", "t"]);
    std::fs::create_dir(p.join(".keel")).unwrap();
    std::fs::write(
        p.join(".keel/config.toml"),
        format!("code_paths = [\"src/\", \"tests/\"]\n{top}[check]\nlint = \"{lint}\"\ntest = \"true\"\n[branches]\nmain = \"main\"\n[docs]\nroot = \"docs/\"\n{mr}"),
    )
    .unwrap();
    d
}

fn lint_runs(p: &Path) -> usize {
    std::fs::read_to_string(p.join("lint.log")).map(|s| s.lines().count()).unwrap_or(0)
}

fn write_file(d: &Path, rel: &str, body: &str) {
    let f = d.join(rel);
    std::fs::create_dir_all(f.parent().unwrap()).unwrap();
    std::fs::write(f, body).unwrap();
}

#[test]
fn a_code_commit_runs_lint_and_red_lint_refuses_it() {
    let d = commit_hook_repo("echo x >> lint.log; ! grep -q BAD src/a.txt");
    let p = d.path();
    write_file(p, "src/a.txt", "BAD\n");
    git(p, &["add", "src/a.txt"]);

    let c = run("git", p, &["commit", "-qm", "red"]);
    let t = text(&c);
    assert!(!c.status.success(), "a code commit with red lint must be refused: {t}");
    assert!(t.contains("keel lint: red") && t.contains("commit refused"), "{t}");
    assert_eq!(out(p, &["rev-list", "--count", "HEAD"]), "1", "the refused commit records nothing");
    assert_eq!(lint_runs(p), 1);

    write_file(p, "src/a.txt", "ok\n");
    git(p, &["add", "src/a.txt"]);
    assert!(run("git", p, &["commit", "-qm", "green"]).status.success());
    assert_eq!(lint_runs(p), 2, "lint ran on the green commit too");
}

#[test]
fn a_docs_only_commit_runs_no_lint() {
    let d = commit_hook_repo("echo x >> lint.log; exit 1");
    let p = d.path();
    write_file(p, "docs/x.html", "<p>x</p>");
    git(p, &["add", "docs/x.html"]);
    let c = run("git", p, &["commit", "-qm", "docs"]);
    assert!(c.status.success(), "an always-red lint proves no lint ran: {}", text(&c));
    assert_eq!(lint_runs(p), 0);
    assert_eq!(out(p, &["log", "-1", "--format=%s"]), "docs");
}

#[test]
fn a_commit_a_of_a_tracked_code_file_runs_lint_through_the_temporary_index() {
    let d = commit_hook_repo("echo x >> lint.log; ! grep -q BAD src/a.txt");
    let p = d.path();
    write_file(p, "src/a.txt", "ok\n");
    git(p, &["add", "src/a.txt"]);
    assert!(run("git", p, &["commit", "-qm", "green"]).status.success());

    write_file(p, "src/a.txt", "BAD\n"); // never staged: `git commit -a` gives the hook a temporary index
    let c = run("git", p, &["commit", "-aqm", "bad"]);
    assert!(!c.status.success(), "git commit -a's index must reach the staged-diff read: {}", text(&c));
    assert_eq!(lint_runs(p), 2);
    assert_eq!(out(p, &["rev-list", "--count", "HEAD"]), "2");
}

// ── E-KEELFIX.W1: the commit level reads the committed rules ────────────────────────────────────

/// Rewrites the folder's `.keel/config.toml` (one exact `from` -> `to`) and never stages it.
fn edit_folder_config(p: &Path, from: &str, to: &str) {
    let f = p.join(".keel/config.toml");
    let body = std::fs::read_to_string(&f).unwrap();
    assert!(body.contains(from), "{from} not in {body}");
    std::fs::write(f, body.replace(from, to)).unwrap();
}

const BAD_LINT: &str = "echo x >> lint.log; ! grep -q BAD src/a.txt";
const BOOTSTRAP: &str = "keel: HEAD commits no .keel/config.toml - bootstrap: the staged .keel/config.toml judges this commit";

#[test]
fn a_code_commit_runs_the_committed_lint_not_the_folders() {
    let d = commit_hook_repo(BAD_LINT);
    let p = d.path();
    edit_folder_config(p, &format!("lint = \"{BAD_LINT}\""), "lint = \"true\"");
    write_file(p, "src/a.txt", "BAD\n");
    git(p, &["add", "src/a.txt"]);

    let c = run("git", p, &["commit", "-qm", "red"]);
    let t = text(&c);
    assert!(!c.status.success(), "the committed lint is red, whatever the folder's file says: {t}");
    assert!(t.contains("keel lint: red") && t.contains("commit refused"), "{t}");
    assert_eq!(out(p, &["rev-list", "--count", "HEAD"]), "1", "the refused commit records nothing");
    assert_eq!(lint_runs(p), 1, "the committed lint ran once");
}

#[test]
fn a_rule_file_commit_is_judged_by_the_committed_rule_bearing() {
    let d = commit_hook_repo_with("true", "rule_bearing = [\"docs/rules.html\"]\n", "", "username: t\n");
    let p = d.path();
    edit_folder_config(p, "rule_bearing = [\"docs/rules.html\"]", "rule_bearing = []");
    write_file(p, "docs/rules.html", "<p>a rule</p>");
    git(p, &["add", "docs/rules.html"]);

    let c = run("git", p, &["commit", "-qm", "loosen a rule"]);
    let t = text(&c);
    assert!(!c.status.success() && t.contains("docs/rules.html") && t.contains("Reviewed-By"), "the committed rule files judge: {t}");
    assert_eq!(out(p, &["rev-list", "--count", "HEAD"]), "1");
    let c = run("git", p, &["commit", "-qm", "a rule\n\nReviewed-By: username t"]);
    assert!(c.status.success(), "a listed trailer lands it: {}", text(&c));
}

#[test]
fn main_stays_merge_only_by_the_committed_branch_name() {
    let d = commit_hook_repo("true");
    let p = d.path();
    git(p, &["switch", "-q", "main"]);
    edit_folder_config(p, "main = \"main\"", "main = \"trunk\"");
    write_file(p, "docs/x.html", "<p>x</p>");
    git(p, &["add", "docs/x.html"]);

    let c = run("git", p, &["commit", "-qm", "direct"]);
    assert!(!c.status.success() && text(&c).contains("merge-only"), "main is the committed main: {}", text(&c));
    assert_eq!(out(p, &["rev-list", "--count", "HEAD"]), "1");
}

#[test]
fn keel_mr_commit_accepts_only_the_committed_tiers() {
    let d = commit_hook_repo_with("true", "rule_bearing = [\"docs/rules.html\"]\n", "[mr]\ntiers = [\"email\", \"key\"]\n", "email: t@t\nusername: t\n");
    let p = d.path();
    edit_folder_config(p, "tiers = [\"email\", \"key\"]", "tiers = [\"email\", \"username\", \"key\"]");
    write_file(p, "docs/rules.html", "<p>a rule</p>");
    git(p, &["add", "docs/rules.html"]);

    let o = keel(p, &["mr", "commit", "-m", "a rule", "--as", "t"]);
    assert!(!o.status.success(), "only the folder's tiers accept username t: {}", text(&o));
    assert_eq!(out(p, &["rev-list", "--count", "HEAD"]), "1", "nothing committed");
    let o = keel(p, &["mr", "commit", "-m", "a rule", "--as", "t@t"]);
    assert!(o.status.success(), "a signer under the committed tiers lands: {}", text(&o));
    assert!(out(p, &["log", "-1", "--format=%B"]).contains("Reviewed-By: email t@t"));
}

/// The reverse of the test above: only the `mr commit` arm's loader decides it, because the commit-msg
/// hook accepts the signer either way (review round 1, finding 1).
#[test]
fn keel_mr_commit_signs_by_the_committed_tiers_when_the_folder_narrows_them() {
    let d = commit_hook_repo_with("true", "rule_bearing = [\"docs/rules.html\"]\n", "[mr]\ntiers = [\"username\", \"key\"]\n", "username: t\n");
    let p = d.path();
    edit_folder_config(p, "tiers = [\"username\", \"key\"]", "tiers = [\"key\"]");
    write_file(p, "docs/rules.html", "<p>a rule</p>");
    git(p, &["add", "docs/rules.html"]);

    let o = keel(p, &["mr", "commit", "-m", "a rule", "--as", "t"]);
    assert!(o.status.success(), "the committed tiers list username t, whatever the folder's file says: {}", text(&o));
    assert!(out(p, &["log", "-1", "--format=%B"]).contains("Reviewed-By: username t"));
}

/// A commit never lands a rules file keel cannot read: every later commit would be judged by it
/// (review round 1, finding 2).
#[test]
fn a_staged_rules_file_that_does_not_parse_is_refused_before_it_lands() {
    let d = commit_hook_repo_with("true", "", "", "username: t\n");
    let p = d.path();
    edit_folder_config(p, "[branches]", "[branches");
    git(p, &["add", ".keel/config.toml"]);

    let c = run("git", p, &["commit", "-qm", "a typo"]);
    let t = text(&c);
    assert!(!c.status.success() && t.contains("the staged .keel/config.toml does not parse") && t.contains("fix ->"), "{t}");
    let o = keel(p, &["mr", "commit", "-m", "a typo", "--as", "t"]);
    let t = text(&o);
    assert!(!o.status.success() && t.contains("the staged .keel/config.toml does not parse"), "keel mr commit refuses before it commits: {t}");
    assert_eq!(out(p, &["rev-list", "--count", "HEAD"]), "1", "nothing landed");
}

/// A rules file that does not parse reached HEAD past the hooks: the refusal says how to recover,
/// and the recovery it names works.
#[test]
fn an_unreadable_committed_rules_file_names_the_recovery() {
    let d = commit_hook_repo("true");
    let p = d.path();
    edit_folder_config(p, "[branches]", "[branches");
    git(p, &["add", ".keel/config.toml"]);
    git(p, &["commit", "-q", "--no-verify", "-m", "a typo past the hooks"]);

    write_file(p, "docs/x.html", "<p>x</p>");
    git(p, &["add", "docs/x.html"]);
    let c = run("git", p, &["commit", "-qm", "docs"]);
    let t = text(&c);
    assert!(!c.status.success() && t.contains("bad .keel/config.toml at HEAD"), "{t}");
    assert!(t.contains("fix -> ") && t.contains("git reset --soft HEAD~1"), "{t}");

    git(p, &["reset", "-q", "--soft", "HEAD~1"]);
    edit_folder_config(p, "[branches\n", "[branches]\n");
    git(p, &["add", ".keel/config.toml"]);
    let c = run("git", p, &["commit", "-qm", "docs"]);
    assert!(c.status.success(), "after the reset, HEAD's rules judge again: {}", text(&c));
    assert_eq!(out(p, &["rev-list", "--count", "HEAD"]), "2");
}

/// A rules file that parses but names a signer tier keel does not know would lock every later
/// rule-file commit out, so it never lands (review round 2, finding 1).
#[test]
fn a_staged_rules_file_naming_an_unknown_tier_is_refused_before_it_lands() {
    let d = commit_hook_repo_with("true", "", "[mr]\ntiers = [\"username\", \"key\"]\n", "username: t\n");
    let p = d.path();
    edit_folder_config(p, "tiers = [\"username\", \"key\"]", "tiers = [\"usrname\", \"key\"]");
    git(p, &["add", ".keel/config.toml"]);

    let c = run("git", p, &["commit", "-qm", "a tier typo"]);
    let t = text(&c);
    assert!(!c.status.success() && t.contains("unknown mr tier 'usrname'") && t.contains("fix ->"), "{t}");
    assert_eq!(out(p, &["rev-list", "--count", "HEAD"]), "1", "nothing landed");
}

/// An unknown tier that reached HEAD past the hooks: the refusal of a rule-file commit says how to recover.
#[test]
fn an_unknown_tier_at_head_names_the_recovery() {
    let d = commit_hook_repo_with("true", "rule_bearing = [\"docs/rules.html\"]\n", "[mr]\ntiers = [\"username\", \"key\"]\n", "username: t\n");
    let p = d.path();
    edit_folder_config(p, "tiers = [\"username\", \"key\"]", "tiers = [\"usrname\", \"key\"]");
    git(p, &["add", ".keel/config.toml"]);
    git(p, &["commit", "-q", "--no-verify", "-m", "a tier typo past the hooks"]);

    write_file(p, "docs/rules.html", "<p>a rule</p>");
    git(p, &["add", "docs/rules.html"]);
    let c = run("git", p, &["commit", "-qm", "a rule\n\nReviewed-By: username t"]);
    let t = text(&c);
    assert!(!c.status.success() && t.contains("unknown mr tier 'usrname'"), "{t}");
    assert!(t.contains("fix -> ") && t.contains("git reset --soft HEAD~1"), "{t}");
}

/// The `keel mr commit` arm checks the staged rules itself: with no hooks installed nothing else would
/// (review round 2, nit 1).
#[test]
fn keel_mr_commit_refuses_a_bad_staged_rules_file_without_the_hooks() {
    let d = commit_hook_repo_with("true", "", "", "username: t\n");
    let p = d.path();
    git(p, &["config", "--unset", "core.hooksPath"]);
    edit_folder_config(p, "[branches]", "[branches");
    git(p, &["add", ".keel/config.toml"]);

    let o = keel(p, &["mr", "commit", "-m", "a typo", "--as", "t"]);
    let t = text(&o);
    assert!(!o.status.success() && t.contains("the staged .keel/config.toml does not parse"), "{t}");
    assert_eq!(out(p, &["rev-list", "--count", "HEAD"]), "1", "nothing committed");
}

/// A commit deleted the rules file: the refusal names the restore, and the restore works (round 2, nit 4).
#[test]
fn a_deleted_rules_file_names_its_restore() {
    let d = commit_hook_repo("true");
    let p = d.path();
    git(p, &["rm", "-q", ".keel/config.toml"]);
    git(p, &["commit", "-qm", "drop the rules"]);

    write_file(p, "docs/x.html", "<p>x</p>");
    git(p, &["add", "docs/x.html"]);
    let c = run("git", p, &["commit", "-qm", "docs"]);
    let t = text(&c);
    assert!(!c.status.success() && t.contains("restore it: git checkout HEAD~1 -- .keel/config.toml"), "{t}");

    git(p, &["checkout", "HEAD~1", "--", ".keel/config.toml"]);
    let c = run("git", p, &["commit", "-qm", "docs"]);
    assert!(c.status.success(), "the restored rules judge, as a bootstrap: {}", text(&c));
}

/// `repo_with_rules` plus Keel's hooks, HEAD on the unborn branch `work`: no rules committed or staged.
fn unborn_hooked_repo(lint: &str) -> TempDir {
    let d = repo_with_rules(lint, "", "");
    let p = d.path();
    assert!(keel(p, &["hooks", "install"]).status.success());
    git(p, &["symbolic-ref", "HEAD", "refs/heads/work"]);
    d
}

#[test]
fn a_first_commit_with_no_committed_rules_uses_the_staged_file_and_says_so() {
    let d = unborn_hooked_repo("! grep -q BAD src/a.txt");
    let p = d.path();
    write_file(p, "src/a.txt", "BAD\n");
    git(p, &["add", "-A"]);

    let c = run("git", p, &["commit", "-qm", "first"]);
    let t = text(&c);
    assert!(!c.status.success() && t.contains("keel lint: red"), "the staged lint runs: {t}");
    assert!(t.contains(BOOTSTRAP), "{t}");
    assert_eq!(out(p, &["rev-list", "--count", "--all"]), "0");

    write_file(p, "src/a.txt", "ok\n");
    git(p, &["add", "src/a.txt"]);
    let c = run("git", p, &["commit", "-qm", "first"]);
    assert!(c.status.success() && text(&c).contains(BOOTSTRAP), "{}", text(&c));
    assert_eq!(out(p, &["rev-list", "--count", "HEAD"]), "1");
}

#[test]
fn a_commit_with_no_committed_or_staged_rules_is_refused_naming_the_fix() {
    let d = unborn_hooked_repo("true");
    let p = d.path();
    write_file(p, "src/x.txt", "x\n");
    git(p, &["add", "src/x.txt"]);

    let c = run("git", p, &["commit", "-qm", "first"]);
    let t = text(&c);
    assert!(!c.status.success(), "rules only in the folder judge nothing: {t}");
    assert!(t.contains("fix -> git add .keel/config.toml"), "{t}");
    assert_eq!(out(p, &["rev-list", "--count", "--all"]), "0", "nothing committed");
}

const WU_TEST_FILES: &str = r#"{"integration":{"files":["tests/test_a.py"],"covers":"a works"}}"#;

/// main → epic/e → wu/e/a, with the same file changed on both sides, so the WU merge conflicts.
/// HEAD is on epic/e, the merge is not started.
fn conflicting_wu() -> TempDir {
    let d = TempDir::new().unwrap();
    let p = d.path();
    git(p, &["init", "-q", "-b", "main"]);
    git(p, &["config", "user.email", "t@t"]);
    git(p, &["config", "user.name", "t"]);
    std::fs::create_dir(p.join(".keel")).unwrap();
    std::fs::write(
        p.join(".keel/config.toml"),
        "code_paths = [\"src/\", \"tests/\"]\n[check]\nlint = \"true\"\ntest = \"true\"\n[branches]\nmain = \"main\"\n[docs]\nroot = \"docs/\"\n",
    )
    .unwrap();
    assert!(keel(p, &["mr", "setup", "--as", "t"]).status.success());
    write_file(p, "README", "x");
    git(p, &["add", "-A"]);
    git(p, &["commit", "-qm", "base"]);
    assert!(keel(p, &["hooks", "install"]).status.success());

    git(p, &["switch", "-q", "-c", "epic/e"]);
    write_file(p, "src/shared.py", "epic base\n");
    git(p, &["add", "-A"]);
    git(p, &["commit", "-qm", "epic shared"]);

    git(p, &["switch", "-q", "-c", "wu/e/a"]);
    write_file(p, "src/shared.py", "wu\n");
    write_file(p, "tests/test_a.py", "def test_a():\n    pass\n");
    write_file(p, "docs/a.html", "<p>a</p>");
    git(p, &["add", "-A"]);
    git(p, &["commit", "-qm", "wu a"]);

    git(p, &["switch", "-q", "epic/e"]);
    write_file(p, "src/shared.py", "epic\n");
    git(p, &["add", "-A"]);
    git(p, &["commit", "-qm", "epic edits shared"]);
    d
}

/// The real merge, conflicted and resolved by hand, then finished with `git commit` as a user would.
fn merge_and_finish_by_hand(p: &Path) -> Output {
    let m = run("git", p, &["merge", "--no-ff", "-m", "merge wu a", "wu/e/a"]);
    assert!(!m.status.success() && text(&m).contains("CONFLICT"), "a real conflict: {}", text(&m));
    write_file(p, "src/shared.py", "merged\n");
    git(p, &["add", "src/shared.py"]);
    run("git", p, &["commit", "-q", "--no-edit"])
}

#[test]
fn a_conflicted_wu_merge_finished_by_hand_into_an_epic_is_gated() {
    let d = conflicting_wu();
    let p = d.path();
    let c = merge_and_finish_by_hand(p);
    let t = text(&c);
    assert!(!c.status.success(), "no evidence: the merge gate must refuse it: {t}");
    assert!(t.contains("1·notes") && t.contains("fix ->"), "{t}");
    assert_eq!(out(p, &["rev-list", "--count", "HEAD"]), "3", "nothing landed");
    git(p, &["merge", "--abort"]);

    git(p, &["switch", "-q", "wu/e/a"]);
    let o = run_env(env!("CARGO_BIN_EXE_keel"), p, &["notes", "write", "test"], &[], WU_TEST_FILES);
    assert!(o.status.success(), "test note: {}", text(&o));
    assert!(keel(p, &["notes", "write", "doc"]).status.success(), "doc note");
    assert!(keel(p, &["notes", "write", "cr", "--verdict", "PASS"]).status.success(), "cr note");
    let s = keel(p, &["mr", "confirm", "wu", "--as", "t", "--report", "docs/a.html"]);
    assert!(s.status.success(), "mr confirm: {}", text(&s));

    git(p, &["switch", "-q", "epic/e"]);
    let c = merge_and_finish_by_hand(p);
    assert!(c.status.success(), "with evidence the hand-finished merge lands: {}", text(&c));
    assert_eq!(out(p, &["rev-list", "--parents", "-n", "1", "HEAD"]).split_whitespace().count(), 3, "a merge commit with two parents");
}

#[test]
fn a_conflicted_merge_finished_by_hand_into_main_runs_the_epic_gate_not_the_merge_only_refusal() {
    let d = conflicting_wu();
    let p = d.path();
    git(p, &["switch", "-q", "main"]);
    write_file(p, "src/shared.py", "main\n");
    git(p, &["add", "-A"]);
    // Fixture state: main moved while the feature branch was open. A real move is a gated merge; the
    // merge-only hook would refuse this direct commit, so the setup bypasses it.
    assert!(run("git", p, &["commit", "-q", "--no-verify", "-m", "main edits shared"]).status.success());

    let c = merge_and_finish_by_hand(p);
    let t = text(&c);
    assert!(!c.status.success(), "the epic gate has no evidence for the feature tip: {t}");
    assert!(t.contains("1·notes"), "the gate ran: {t}");
    assert!(!t.contains("merge-only"), "a merge on main is allowed, not refused as a direct commit: {t}");
    assert_eq!(out(p, &["rev-list", "--count", "HEAD"]), "2", "nothing landed");
    git(p, &["merge", "--abort"]);
}
