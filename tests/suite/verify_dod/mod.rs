//! E-SEED.W3 merge gate: one red fixture per check, a green path, the epic walk, the hooks.
compiled!();

mod back_merge;
mod doc_note;
mod gate;
mod levels;
mod schedule;
mod short_hash;
mod surface;
mod waiver;
mod walk_hooks;

use serde_json::{json, Value};
use std::path::Path;
use std::process::{Output, Stdio};
use tempfile::TempDir;

use crate::common::{self, last_fix, round_pair, whole, Sched, DEFAULTS};

fn path_with_keel() -> String {
    let bin = Path::new(env!("CARGO_BIN_EXE_keel")).parent().unwrap().to_owned();
    common::path_with(bin)
}

fn run(prog: &str, d: &Path, a: &[&str], input: &str) -> Output {
    use std::io::Write;
    let mut c = common::cmd(prog)
        .args(a)
        .current_dir(d)
        .env("PATH", path_with_keel())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    c.stdin.take().unwrap().write_all(input.as_bytes()).unwrap();
    c.wait_with_output().unwrap()
}

fn text(o: &Output) -> String {
    format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr))
}

fn git(d: &Path, a: &[&str]) -> String {
    let o = run("git", d, a, "");
    assert!(o.status.success(), "git {a:?}: {}", text(&o));
    String::from_utf8(o.stdout).unwrap().trim().to_string()
}

fn keel(d: &Path, a: &[&str]) -> Output {
    run(env!("CARGO_BIN_EXE_keel"), d, a, "")
}

fn write(d: &Path, rel: &str, body: &str) {
    let f = d.join(rel);
    std::fs::create_dir_all(f.parent().unwrap()).unwrap();
    std::fs::write(f, body).unwrap();
}

fn commit(d: &Path, msg: &str) {
    git(d, &["add", "-A"]);
    git(d, &["commit", "-qm", msg]);
}

const WU_TESTS: &str = r#"{"integration":{"files":["tests/test_a.py"],"covers":"a works"}}"#;
const EPIC_TESTS: &str = r#"{"e2e":{"waived":"no e2e harness in the fixture"}}"#;

/// main (one commit) → epic/e → wu/e/a adding code, a python test and a doc. HEAD on wu/e/a.
fn fixture() -> TempDir {
    fixture_with("", "", "epic/e", "wu/e/a")
}

/// `fixture` whose epic carries a commit of its own, so main's merge-base with the WU tip is not the
/// epic's: the case a bare WU tip id used to measure against main.
fn fixture_where_the_epic_has_work() -> TempDir {
    build_fixture("", "", "epic/e", "wu/e/a", true)
}

/// `fixture` with extra top-level and `[branches]` config lines and its own branch names.
fn fixture_with(top: &str, branches: &str, epic: &str, wu: &str) -> TempDir {
    build_fixture(top, branches, epic, wu, false)
}

/// A copy of the shape's template, built once per run (E-TESTOPT.W4): main (one commit, the roster,
/// Keel's hooks) → `epic` (with `epic_work`, a commit of its own) → `wu` adding code, a python test
/// and a doc. HEAD on `wu`.
fn build_fixture(top: &str, branches: &str, epic: &str, wu: &str, epic_work: bool) -> TempDir {
    common::fixture(&fixture_key(top, branches, epic, wu, epic_work), |p| build_fixture_in(p, top, branches, epic, wu, epic_work))
}

fn fixture_key(top: &str, branches: &str, epic: &str, wu: &str, epic_work: bool) -> String {
    format!("verify_dod {top:?} {branches:?} {epic} {wu} {epic_work}")
}

fn build_fixture_in(p: &Path, top: &str, branches: &str, epic: &str, wu: &str, epic_work: bool) {
    git(p, &["init", "-q", "-b", "main"]);
    git(p, &["config", "user.email", "t@t"]);
    git(p, &["config", "user.name", "t"]);
    write(
        p,
        ".keel/config.toml",
        &format!("{top}code_paths = [\"src/\", \"tests/\"]\n[check]\nlint = \"true\"\ntest = \"true\"\n[branches]\nmain = \"main\"\n{branches}[docs]\nroot = \"docs/\"\n"),
    );
    // An identity-tier signer in the roster the base commit carries, so green paths can sign off (check 8).
    assert!(keel(p, &["mr", "setup", "--as", "t"]).status.success());
    write(p, "README", "x");
    commit(p, "base");
    assert!(keel(p, &["hooks", "install"]).status.success()); // after the base commit: main is merge-only from here
    git(p, &["switch", "-q", "-c", epic]);
    if epic_work {
        write(p, "src/epic.py", "def e():\n    return 0\n");
        commit(p, "epic work");
    }
    git(p, &["switch", "-q", "-c", wu]);
    write(p, "src/a.py", "def a():\n    return 1\n");
    write(p, "tests/test_a.py", "def test_a():\n    pass\n");
    write(p, "docs/a.html", "<p>a</p>");
    commit(p, "wu a");
}

/// Write the three notes on HEAD, as the workflow does before a merge.
fn bless(p: &Path, tests: &str, verdict: &str) {
    for (args, input) in
        [(&["notes", "write", "test"][..], tests), (&["notes", "write", "doc"][..], ""), (&["notes", "write", "cr", "--verdict", verdict][..], "")]
    {
        let o = run(env!("CARGO_BIN_EXE_keel"), p, args, input);
        assert!(o.status.success(), "{args:?}: {}", text(&o));
    }
}

/// The human sign-off on HEAD, signed last (after bless).
fn sign(p: &Path, level: &str, report: &str) {
    let o = keel(p, &["mr", "confirm", level, "--as", "t", "--report", report]);
    assert!(o.status.success(), "mr confirm: {}", text(&o));
}

fn note(p: &Path, kind: &str, rev: &str) -> Value {
    serde_json::from_str(&git(p, &["notes", &format!("--ref={kind}"), "show", rev])).unwrap()
}

fn edit_note(p: &Path, kind: &str, rev: &str, f: impl FnOnce(&mut Value)) {
    let mut n = note(p, kind, rev);
    f(&mut n);
    git(p, &["notes", &format!("--ref={kind}"), "add", "-f", "-m", &n.to_string(), rev]);
}

fn assert_red(o: &Output, check: &str) {
    let t = text(o);
    assert!(!o.status.success(), "expected red on {check}: {t}");
    assert!(t.contains(check) && t.contains("fix ->"), "expected {check} with a fix line: {t}");
}

/// `keel verify-dod commit HEAD` after one commit on wu/e/a; `cfg` replaces the fixture config.
fn commit_gate(p: &Path, cfg: Option<&str>, change: impl FnOnce(&Path)) -> Output {
    if let Some(c) = cfg {
        write(p, ".keel/config.toml", c);
    }
    change(p);
    git(p, &["add", "-A", "src", "tests", "docs"]);
    git(p, &["commit", "-qm", "change"]);
    keel(p, &["verify-dod", "commit", "HEAD"])
}

// E-CRCAP.W1: the WAIVED verdict (UC-REV-2).

const RULING: &str = "owner ruling 2026-11-12: review waived, open findings tracked in R31";

fn write_cr(p: &Path, args: &[&str]) -> Output {
    keel(p, &[&["notes", "write", "cr"][..], args].concat())
}

/// Accept a tool-written waiver in two steps: the refused run prints the code, the re-run gives it back.
fn sign_waived(p: &Path, level: &str, report: &str) {
    let args = ["mr", "confirm", level, "--as", "t", "--report", report];
    let preview = keel(p, &args);
    let re = regex::Regex::new(r"--accept-waiver ([0-9a-f]{12})").unwrap();
    let code = re.captures(&text(&preview)).unwrap_or_else(|| panic!("no accept code: {}", text(&preview)))[1].to_string();
    let o = keel(p, &[&args[..], &["--accept-waiver", &code]].concat());
    assert!(o.status.success(), "mr confirm --accept-waiver: {}", text(&o));
}

fn has_note(p: &Path, kind: &str, rev: &str) -> bool {
    run("git", p, &["notes", &format!("--ref={kind}"), "show", rev], "").status.success()
}

/// The code a `--waive-review` preview prints for its confirming re-run.
fn confirm_code(t: &str) -> Option<String> {
    let re = regex::Regex::new(r"--confirm-waiver ([0-9a-f]{12})").unwrap();
    re.captures(t).map(|c| c[1].to_string())
}

/// The owner's two steps: the preview prints the listing and refuses; the re-run with its code signs.
fn waive_at_sign_off(p: &Path, level: &str, report: &str, reason: &str) -> Output {
    let args = ["mr", "confirm", level, "--as", "t", "--report", report, "--waive-review", reason];
    let preview = keel(p, &args);
    match confirm_code(&text(&preview)) {
        Some(code) if !preview.status.success() => keel(p, &[&args[..], &["--confirm-waiver", &code]].concat()),
        _ => preview,
    }
}

// E-CRCAP.W2, E-CRLIMIT.W1: the review schedule, the target's [review] settings (UC-REV-3).

fn ok(o: Output) -> Output {
    assert!(o.status.success(), "{}", text(&o));
    o
}

fn refused(o: &Output, needles: &[&str]) {
    let t = text(o);
    assert!(!o.status.success() && t.contains("fix ->"), "expected a refusal with a fix line: {t}");
    for n in needles {
        assert!(t.contains(n), "expected '{n}': {t}");
    }
}

fn test_note(p: &Path) {
    ok(run(env!("CARGO_BIN_EXE_keel"), p, &["notes", "write", "test"], WU_TESTS));
}

fn doc_note(p: &Path) {
    ok(keel(p, &["notes", "write", "doc"]));
}

fn head(p: &Path) -> String {
    git(p, &["rev-parse", "HEAD"])
}

/// A fix of the last round: a new code commit on HEAD with its test note, ready for preflight.
fn step(p: &Path, n: u32) -> String {
    write(p, "src/a.py", &format!("def a():\n    return {n}\n"));
    commit(p, &format!("fix {n}"));
    test_note(p);
    head(p)
}

fn preflight(p: &Path) -> Output {
    keel(p, &["preflight", "wu", "wu/e/a"])
}

fn base(p: &Path) -> String {
    git(p, &["merge-base", "epic/e", "HEAD"])
}

/// The history row of `sha` in a sign-off's output.
fn row(t: &str, sha: &str) -> String {
    t.lines().find(|l| l.trim_start().starts_with(&sha[..10])).map(String::from).unwrap_or_else(|| panic!("no history row for {}: {t}", &sha[..10]))
}

/// The schedule each behaviour test runs, set on the target. Every expectation is computed from the
/// schedule, never typed for it. One is enough here (E-CHECKFAST.W2): these tests prove the commands
/// read the target's schedule through a whole history; the rule's values are unit-tested in
/// src/review.rs, and the default values end to end in review.rs and by
/// `max_rounds_alone_on_the_target_moves_the_cap_and_the_other_keys_keep_their_default_values`.
/// This one has the most rounds in each phase: two whole-range, then three on the last fix, with
/// importants fixed under a fix pass from round 4.
const SCHEDULES: [Option<Sched>; 1] = [Some(Sched { max: 5, whole: 2, from: 4, fb: None })];

/// The target's committed `[review]` table: `lines` under it, appended to epic/e's rules file. The
/// commit skips the hooks, so a schedule the pre-commit hook refuses can land on the target as by
/// `--no-verify`. HEAD back on wu/e/a.
fn target_schedule(p: &Path, lines: &str) {
    git(p, &["switch", "-q", "epic/e"]);
    let cfg = std::fs::read_to_string(p.join(".keel/config.toml")).unwrap();
    write(p, ".keel/config.toml", &format!("{cfg}[review]\n{lines}"));
    git(p, &["add", "-A"]);
    git(p, &["commit", "-q", "--no-verify", "-m", "the target's review schedule"]);
    git(p, &["switch", "-q", "wu/e/a"]);
}

/// `set` committed on the target (`None`: nothing set, the default values); the schedule the WU gets.
fn on_target(p: &Path, set: Option<Sched>) -> Sched {
    match set {
        Some(s) => {
            target_schedule(p, &s.lines());
            s
        }
        None => DEFAULTS,
    }
}

/// e-seed-v2 B29: grow `p`'s object store past 2^14 objects, one pack of small blobs written by
/// git fast-import, as git's maintenance packed Keel's own store on 2026-11-23. Git's automatic
/// short hash is 7 characters below 2^14 objects and 8 from there.
pub(crate) fn grow_past_2_14(p: &Path) {
    let blobs: String = (0..16_400).map(|i| format!("blob\ndata {}\nfiller {i:05}\n\n", "filler 00000\n".len())).collect();
    let o = run("git", p, &["fast-import", "--quiet"], &blobs);
    assert!(o.status.success(), "fast-import: {}", text(&o));
}

/// The length of the first short hash git prints in `base..tip`'s diff, with its automatic abbreviation.
pub(crate) fn short_hash_len(p: &Path, base: &str, tip: &str) -> usize {
    let diff = git(p, &["diff", "--no-color", base, tip, "--"]);
    let index = diff.lines().find_map(|l| l.strip_prefix("index ")).expect("a diff with an index line");
    index.split("..").next().unwrap().len()
}
