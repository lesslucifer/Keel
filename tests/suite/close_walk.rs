//! The push and the epic walk over an epic's close (E-SEED3.W2), and since E-WALKWU only its merges:
//! a plain commit is not a seam, and the reference-transaction hook refuses a fast-forward onto an
//! epic or main. Every merge and push runs through the real hooks into a bare local remote.
compiled!();

use std::path::Path;
use std::process::{Output, Stdio};
use tempfile::TempDir;

use crate::common;

fn path_with_keel() -> String {
    let bin = Path::new(env!("CARGO_BIN_EXE_keel")).parent().unwrap().to_owned();
    common::path_with(bin)
}

/// An empty HOME, so the hooks run the keel under test, never an installed app's ~/.keel/bin/keel.
fn home() -> &'static Path {
    static HOME: std::sync::OnceLock<TempDir> = std::sync::OnceLock::new();
    HOME.get_or_init(|| TempDir::new().unwrap()).path()
}

fn run(prog: &str, d: &Path, a: &[&str], input: &str) -> Output {
    run_on(prog, d, a, input, &path_with_keel())
}

fn run_on(prog: &str, d: &Path, a: &[&str], input: &str, path: &str) -> Output {
    use std::io::Write;
    let mut c = common::cmd(prog)
        .args(a)
        .current_dir(d)
        .env("HOME", home())
        .env("PATH", path)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    c.stdin.take().unwrap().write_all(input.as_bytes()).unwrap();
    c.wait_with_output().unwrap()
}

pub(super) fn text(o: &Output) -> String {
    format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr))
}

pub(super) fn git(d: &Path, a: &[&str]) -> String {
    let o = run("git", d, a, "");
    assert!(o.status.success(), "git {a:?}: {}", text(&o));
    String::from_utf8(o.stdout).unwrap().trim().to_string()
}

pub(super) fn keel(d: &Path, a: &[&str], input: &str) -> Output {
    run(env!("CARGO_BIN_EXE_keel"), d, a, input)
}

pub(super) fn ok(o: Output) -> Output {
    assert!(o.status.success(), "{}", text(&o));
    o
}

pub(super) fn red(o: &Output, needles: &[&str]) {
    let t = text(o);
    assert!(!o.status.success(), "expected red: {t}");
    for n in needles {
        assert!(t.contains(n), "expected {n:?} in: {t}");
    }
}

fn write(d: &Path, rel: &str, body: &str) {
    let f = d.join(rel);
    std::fs::create_dir_all(f.parent().unwrap()).unwrap();
    std::fs::write(f, body).unwrap();
}

fn commit(d: &Path, msg: &str) -> String {
    git(d, &["add", "-A"]);
    git(d, &["commit", "-qm", msg]);
    git(d, &["rev-parse", "HEAD"])
}

fn push(p: &Path, branch: &str) -> Output {
    run("git", p, &["push", "-q", "origin", branch], "")
}

const WU_TESTS: &str = r#"{"integration":{"files":["tests/test_a.py"],"covers":"a works"}}"#;
const EPIC_TESTS: &str = r#"{"e2e":{"waived":"no e2e harness in the fixture"}}"#;

/// main → epic/e with WU a merged through the real hook (code, a test, a T3 plan, a doc), the
/// epic pushed to a bare remote. HEAD on epic/e. The remote's TempDir is returned to keep it alive.
/// A copy of a template built once per run (E-TESTOPT.W4); the copy's origin is the remote's copy.
pub(super) fn epic_with_a_merged_wu() -> (TempDir, TempDir) {
    let mut c = common::fixture_parts(FIXTURE, &["repo", "remote"], |t| build_epic_with_a_merged_wu(&t.join("repo"), &t.join("remote")));
    let remote = c.pop().unwrap();
    (c.pop().unwrap(), remote)
}

const FIXTURE: &str = "close_walk epic with a merged wu";

fn build_epic_with_a_merged_wu(p: &Path, remote: &Path) {
    std::fs::create_dir_all(p).unwrap();
    std::fs::create_dir_all(remote).unwrap();
    git(p, &["init", "-q", "-b", "main"]);
    git(p, &["config", "user.email", "t@t"]);
    git(p, &["config", "user.name", "t"]);
    write(
        p,
        ".keel/config.toml",
        "code_paths = [\"src/\", \"tests/\"]\n[check]\nlint = \"true\"\ntest = \"true\"\n[branches]\nmain = \"main\"\n[docs]\nroot = \"docs/\"\n",
    );
    ok(keel(p, &["mr", "setup", "--as", "t"], ""));
    write(p, "README", "x");
    commit(p, "base");
    ok(keel(p, &["hooks", "install"], ""));
    git(remote, &["init", "-q", "--bare"]);
    git(p, &["remote", "add", "origin", remote.to_str().unwrap()]);
    ok(push(p, "main"));

    git(p, &["switch", "-q", "-c", "epic/e"]);
    git(p, &["switch", "-q", "-c", "wu/e/a"]);
    write(p, "src/a.py", "def a():\n    return 1\n");
    write(p, "tests/test_a.py", "def test_a():\n    pass\n");
    write(p, "docs/work/plan.html", "<p>plan</p>");
    write(p, "docs/a.html", "<p>a</p>");
    commit(p, "wu a");
    ok(keel(p, &["notes", "write", "test"], WU_TESTS));
    ok(keel(p, &["notes", "write", "doc"], ""));
    ok(keel(p, &["notes", "write", "cr", "--verdict", "PASS"], ""));
    ok(keel(p, &["mr", "confirm", "wu", "--as", "t", "--report", "docs/a.html"], ""));
    git(p, &["switch", "-q", "epic/e"]);
    ok(run("git", p, &["merge", "-q", "--no-ff", "-m", "merge wu a", "wu/e/a"], ""));
    ok(push(p, "epic/e"));
}

/// The close's archive commit: the T3 plan distilled and removed, the epic result committed, and
/// the epic's test and doc notes written on it while it is the tip. Returns its sha.
pub(super) fn archive_commit(p: &Path) -> String {
    git(p, &["rm", "-q", "docs/work/plan.html"]);
    write(p, "docs/decisions/d.html", "<p>why</p>");
    write(p, "docs/result.html", "<p>result</p>");
    let sha = commit(p, "archive the epic's working docs");
    epic_notes(p);
    sha
}

/// The epic-range test and doc notes on HEAD, as the close writes them on the epic tip.
fn epic_notes(p: &Path) {
    ok(keel(p, &["notes", "write", "test"], EPIC_TESTS));
    epic_doc_note(p);
}

/// The epic-range doc note on HEAD, with the lineage of the plan the close archived.
fn epic_doc_note(p: &Path) {
    let archived = git(p, &["log", "--diff-filter=D", "--format=", "--name-only", "main..HEAD", "--", "docs/work"]);
    let distill = if archived.is_empty() { vec![] } else { vec!["--distill", "docs/work/plan.html=docs/decisions/d.html"] };
    ok(keel(p, &[&["notes", "write", "doc"][..], &distill].concat(), ""));
}

/// A review fix on the epic: a code change, with the epic's notes on it while it is the tip.
fn review_fix(p: &Path, n: u32) -> String {
    write(p, "src/a.py", &format!("def a():\n    return {}\n", n + 1));
    let sha = commit(p, &format!("fix: epic review round {n}"));
    epic_notes(p);
    sha
}

pub(super) fn review_and_sign_epic(p: &Path) {
    ok(keel(p, &["notes", "write", "cr", "--verdict", "PASS"], ""));
    ok(keel(p, &["mr", "confirm", "epic", "--as", "t", "--report", "docs/result.html"], ""));
}

/// E-TESTOPT.W4: each test owns its copy, its remote included: its origin is its own remote's copy,
/// its hooks are its own, and a commit or a push from it reaches no other copy and not the template.
#[test]
fn each_fixture_copy_is_independent_of_its_template_and_its_siblings() {
    let ((a, ra), (b, rb)) = (epic_with_a_merged_wu(), epic_with_a_merged_wu());
    let t = common::template(FIXTURE, |_| unreachable!("built above"));
    common::assert_independent(&t.join("repo"), a.path(), b.path());
    assert!(common::files_naming(ra.path(), &common::rewrites(&[(t.clone(), Default::default())])).is_empty());
    assert_eq!(Path::new(&git(a.path(), &["remote", "get-url", "origin"])).canonicalize().unwrap(), ra.path().canonicalize().unwrap());
    let before = git(rb.path(), &["rev-parse", "epic/e"]);
    let template_remote = git(&t.join("remote"), &["rev-parse", "epic/e"]);
    ok(run("git", a.path(), &["push", "-q", "--no-verify", "origin", "HEAD:refs/heads/probe"], ""));
    assert!(run("git", ra.path(), &["rev-parse", "--verify", "-q", "probe"], "").status.success(), "the push reached the copy's own remote");
    assert!(!run("git", rb.path(), &["rev-parse", "--verify", "-q", "probe"], "").status.success(), "a push from one copy reached another's remote");
    assert!(!run("git", &t.join("remote"), &["rev-parse", "--verify", "-q", "probe"], "").status.success(), "a push from a copy reached the template");
    assert_eq!(git(rb.path(), &["rev-parse", "epic/e"]), before);
    assert_eq!(git(&t.join("remote"), &["rev-parse", "epic/e"]), template_remote);
}

/// The real case of E-DOCSTYLE's fa355e0: after the epic merged into main, pushing its branch was
/// refused - its tip judged as a plain commit on notes written for the whole epic.
#[test]
fn pushing_an_epic_branch_after_its_merge_into_main_passes_the_real_pre_push_hook() {
    let (d, remote) = epic_with_a_merged_wu();
    let p = d.path();
    archive_commit(p);
    let tip = review_fix(p, 1);
    review_and_sign_epic(p);
    git(p, &["switch", "-q", "main"]);
    ok(run("git", p, &["merge", "-q", "--no-ff", "-m", "merge epic e", "epic/e"], ""));
    ok(push(p, "main"));

    let o = push(p, "epic/e");
    assert!(o.status.success(), "a pushed epic branch whose commits are all on main is not re-judged: {}", text(&o));
    assert_eq!(git(remote.path(), &["rev-parse", "epic/e"]), tip);
}

/// Open point 8: an epic branch pushed mid-close, before its review, as a backup. Since E-WALKWU its
/// plain commits are not judged at the push, whatever notes they carry; the merge into main judges the epic.
#[test]
fn an_epic_branch_pushed_mid_close_lands_and_the_merge_judges_the_epic() {
    let (d, remote) = epic_with_a_merged_wu();
    let p = d.path();
    let archive = archive_commit(p);
    ok(push(p, "epic/e"));
    assert_eq!(git(remote.path(), &["rev-parse", "epic/e"]), archive);

    write(p, "src/a.py", "def a():\n    return 2\n");
    let fix = commit(p, "fix: epic review round 1");
    ok(keel(p, &["notes", "write", "test"], EPIC_TESTS));
    ok(push(p, "epic/e"));
    assert_eq!(git(remote.path(), &["rev-parse", "epic/e"]), fix);
    ok(keel(p, &["notes", "write", "cr", "--verdict", "PASS"], ""));
    red(&keel(p, &["verify-dod", "epic", "epic/e"], ""), &["1·notes", "no doc/v1 note"]);
}

/// The real case of E-CRCAP's 128e3c0: a review fix after the archive commit made the archive commit
/// a walked seam, red as a standalone commit, and its notes were rewritten from a detached worktree.
#[test]
fn an_archive_commit_followed_by_a_review_fix_passes_both_walks_with_no_note_rewritten() {
    let (d, remote) = epic_with_a_merged_wu();
    let p = d.path();
    let archive = archive_commit(p);
    let notes_before = git(p, &["notes", "--ref=doc", "show", &archive]);
    let tip = review_fix(p, 1);
    review_and_sign_epic(p);

    let o = ok(keel(p, &["verify-dod", "epic", "epic/e"], ""));
    assert!(text(&o).contains("verify-dod epic green"), "{}", text(&o));
    ok(push(p, "epic/e"));
    git(p, &["switch", "-q", "main"]);
    ok(run("git", p, &["merge", "-q", "--no-ff", "-m", "merge epic e", "epic/e"], ""));
    ok(push(p, "main"));
    assert_eq!(git(remote.path(), &["rev-parse", "main^2"]), tip);
    assert_eq!(git(p, &["notes", "--ref=doc", "show", &archive]), notes_before, "no note was rewritten");
}

/// E-WALKWU: a plain commit is not a seam. One with no notes, or a code commit carrying epic notes
/// under a later fix, passes the push and the walk; the epic's own checks judge its code.
#[test]
fn a_plain_commit_with_no_notes_passes_the_push_and_the_walk() {
    let (d, remote) = epic_with_a_merged_wu();
    let p = d.path();
    write(p, "src/c.py", "def c():\n    return 3\n");
    let bare = commit(p, "code with no notes");
    ok(push(p, "epic/e"));
    assert_eq!(git(remote.path(), &["rev-parse", "epic/e"]), bare);

    archive_commit(p);
    review_fix(p, 1);
    let tip = review_fix(p, 2);
    review_and_sign_epic(p);
    let o = ok(keel(p, &["verify-dod", "epic", "epic/e"], ""));
    assert!(!text(&o).contains("7·walk·"), "{}", text(&o));
    ok(push(p, "epic/e"));
    git(p, &["switch", "-q", "main"]);
    ok(run("git", p, &["merge", "-q", "--no-ff", "-m", "merge epic e", "epic/e"], ""));
    ok(push(p, "main"));
    assert_eq!(git(remote.path(), &["rev-parse", "main^2"]), tip);
}

/// E-WALKWU: the reference-transaction hook stops what the walk no longer sees - a WU landed on its
/// epic, or an epic on main, by a fast-forward, a reset or a branch -f. A commit and a --no-ff merge pass.
#[test]
fn a_fast_forward_reset_or_branch_force_onto_an_epic_or_main_is_refused_at_the_ref() {
    let (d, _remote) = epic_with_a_merged_wu();
    let p = d.path();
    git(p, &["switch", "-q", "-c", "wu/e/b"]);
    write(p, "docs/b.html", "<p>b</p>");
    let b = commit(p, "wu b");
    git(p, &["switch", "-q", "epic/e"]);
    let epic = git(p, &["rev-parse", "HEAD"]);
    for a in [&["merge", "-q", "--ff-only", "wu/e/b"][..], &["reset", "-q", "--soft", "wu/e/b"], &["update-ref", "refs/heads/epic/e", &b]] {
        let o = run("git", p, a, "");
        assert!(!o.status.success(), "git {a:?} passed: {}", text(&o));
        red(&o, &["refused - epic/e would take", &b[..10], "git merge --no-ff"]);
        assert_eq!(git(p, &["rev-parse", "epic/e"]), epic, "git {a:?} moved the epic");
    }
    write(p, "docs/c.html", "<p>c</p>");
    let c = commit(p, "a plain commit on the epic");
    git(p, &["switch", "-q", "main"]);
    red(&run("git", p, &["merge", "-q", "--ff-only", "epic/e"], ""), &["refused - main would take", "refs/heads/epic/*"]);
    git(p, &["switch", "-q", "-c", "side", "main"]);
    red(&run("git", p, &["branch", "-f", "main", &c], ""), &["refused - main would take"]);
    git(p, &["switch", "-q", "epic/e"]);
    ok(run("git", p, &["branch", "-f", "side", &b], ""));
}

/// E-WALKWU: the ref hook never blocks a move it cannot judge - no keel on PATH (an older app, a
/// broken install) lets the fast-forward through; the epic's checks still judge the code.
#[test]
fn the_ref_hook_lets_a_move_through_when_no_keel_answers() {
    let (d, _remote) = epic_with_a_merged_wu();
    let p = d.path();
    git(p, &["switch", "-q", "-c", "wu/e/b"]);
    write(p, "docs/b.html", "<p>b</p>");
    let b = commit(p, "wu b");
    git(p, &["switch", "-q", "epic/e"]);
    // Only git, never a keel: the inherited PATH may hold an installed one.
    ok(run_on("git", p, &["merge", "-q", "--ff-only", "wu/e/b"], "", &common::real_git_first("/usr/bin:/bin")));
    assert_eq!(git(p, &["rev-parse", "epic/e"]), b);
}

/// The push walk of an epic branch leaves out what is on main, never what is not: an octopus merge
/// made past the merge hook is still refused, and nothing lands.
#[test]
fn an_epic_branch_push_still_refuses_an_octopus_merge() {
    let (d, remote) = epic_with_a_merged_wu();
    let p = d.path();
    let before = git(remote.path(), &["rev-parse", "epic/e"]);
    for b in ["x", "y"] {
        git(p, &["switch", "-q", "-c", b, "epic/e"]);
        write(p, &format!("docs/{b}.html"), "<p>b</p>");
        commit(p, b);
    }
    git(p, &["switch", "-q", "epic/e"]);
    git(p, &["merge", "-q", "--no-verify", "--no-ff", "-m", "octopus", "x", "y"]);
    red(&push(p, "epic/e"), &["octopus merge"]);
    assert_eq!(git(remote.path(), &["rev-parse", "epic/e"]), before, "nothing landed");
}
