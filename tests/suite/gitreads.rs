//! E-CHECKFAST.W3 (B26): keel asks git fewer, bigger questions - one tree listing per commit for "is
//! this path at the tip?", the epic walk's notes read ahead in one batch - and the gate's answers stay
//! the same. The count is pinned on close_walk's epic fixture so a slip back to one git run per
//! question shows red.
compiled!();

use std::path::Path;

use crate::close_walk::{archive_commit, epic_with_a_merged_wu, git, keel, ok, red, review_and_sign_epic, text};
use crate::common;

/// `keel verify-dod epic epic/e --no-receipt` with git's trace on, for this one spawn only (the
/// harness strips every GIT_TRACE*; an env set after the strip wins). Its output and the git
/// commands it ran, one per line, `git ` dropped.
fn traced_epic_gate(p: &Path) -> (String, Vec<String>) {
    let trace = p.join("..").join(format!("trace-{}.txt", std::process::id()));
    let _ = std::fs::remove_file(&trace);
    let bin = Path::new(env!("CARGO_BIN_EXE_keel"));
    let o = common::cmd(bin)
        .args(["verify-dod", "epic", "epic/e", "--no-receipt"])
        .current_dir(p)
        .env("PATH", common::path_with(bin.parent().unwrap()))
        .env("GIT_TRACE", &trace)
        .output()
        .unwrap();
    assert!(o.status.success(), "{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr));
    let log = std::fs::read_to_string(&trace).unwrap_or_default();
    let _ = std::fs::remove_file(&trace);
    let runs = log.lines().filter_map(|l| l.split_once("trace: built-in: git ").map(|(_, c)| c.to_string())).collect();
    (String::from_utf8_lossy(&o.stdout).into_owned(), runs)
}

fn count(runs: &[String], prefix: &str) -> usize {
    runs.iter().filter(|r| r.starts_with(prefix)).count()
}

/// The epic gate on a closed epic (one WU merged, the plan archived, a review, the sign-off) is
/// green and makes the pinned number of git runs: no `cat-file -e` at all, one `ls-tree` per commit
/// it asks about, and the walk's notes listed once per kind.
#[test]
fn the_epic_gate_asks_git_once_per_commit_tree_and_once_per_note_kind() {
    let (d, _remote) = epic_with_a_merged_wu();
    let p = d.path();
    archive_commit(p);
    review_and_sign_epic(p);
    let (out, runs) = traced_epic_gate(p);
    assert!(out.contains("verify-dod epic green"), "{out}");
    let all = runs.join("\n");
    assert_eq!(count(&runs, "cat-file -e "), 0, "no one-path existence check is left:\n{all}");
    let listed: std::collections::HashSet<&String> = runs.iter().filter(|r| r.starts_with("ls-tree ")).collect();
    assert_eq!(listed.len(), count(&runs, "ls-tree "), "each commit's tree is listed once per run:\n{all}");
    for kind in ["test", "doc"] {
        assert!(
            count(&runs, &format!("notes --ref={kind} list ")) <= 1,
            "only the epic tip's own {kind} note is listed alone; the walk's are read ahead:\n{all}"
        );
    }
    assert_eq!(runs.len(), PINNED_RUNS, "the epic gate's git runs on this fixture (was {BEFORE_RUNS} before E-CHECKFAST.W3):\n{all}");
}

/// The git runs of `the_epic_gate_asks_git_once_per_commit_tree_and_once_per_note_kind`, counted at
/// E-CHECKFAST.W3; `BEFORE_RUNS` is the same gate's count on the code before it.
const PINNED_RUNS: usize = 43;
const BEFORE_RUNS: usize = 48;

/// at_tip through the doc writer's check (check 6's rule): a distill target gone from the tip is
/// refused with the same message as before; a folder at the tip passes the tracked-at-tip test, as
/// `cat-file -e` answered for a folder (docs/* makes it a T1 path).
#[test]
fn a_distill_target_missing_is_refused_and_a_folder_counts_as_at_the_tip_as_before() {
    let (d, _remote) = epic_with_a_merged_wu();
    let p = d.path();
    git(p, &["rm", "-q", "docs/work/plan.html"]);
    std::fs::create_dir_all(p.join("docs/decisions")).unwrap();
    std::fs::write(p.join("docs/decisions/d.html"), "<p>why</p>").unwrap();
    std::fs::write(p.join("docs/result.html"), "<p>result</p>").unwrap();
    git(p, &["add", "-A"]);
    git(p, &["commit", "-qm", "archive"]);
    ok(keel(p, &["notes", "write", "test"], r#"{"e2e":{"waived":"no e2e harness in the fixture"}}"#));
    let o = keel(p, &["notes", "write", "doc", "--distill", "docs/work/plan.html=docs/decisions/gone.html"], "");
    red(&o, &["docs/work/plan.html is archived with distilled_to docs/decisions/gone.html, which is not a T1/T2 doc tracked at the tip"]);
    let o = ok(keel(p, &["notes", "write", "doc", "--distill", "docs/work/plan.html=docs/decisions"], ""));
    assert!(text(&o).contains("wrote refs/notes/doc"), "{}", text(&o));
}
