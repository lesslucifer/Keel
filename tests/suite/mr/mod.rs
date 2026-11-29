//! E-SEED.W4 manual review: a throwaway ssh key signs a WU tip; the merge goes green; a tampered
//! report, an amended tip, an unlisted signer and a confirm before cr are each red.
//! E-ROUTER3.W4: the roster is `.keel/mr-allowed` as committed on the target, never a file on disk.
compiled!();

mod checkout;
mod report;
mod roster;
mod sign_off;
mod waiver;

use serde_json::{json, Value};
use std::path::Path;
use std::process::{Output, Stdio};
use tempfile::TempDir;

use crate::common;

fn run(prog: &str, d: &Path, a: &[&str]) -> Output {
    let bin = Path::new(env!("CARGO_BIN_EXE_keel")).parent().unwrap().to_owned();
    common::cmd(prog)
        .args(a)
        .current_dir(d)
        .env("PATH", common::path_with(bin))
        .env_remove("SSH_AUTH_SOCK") // never reach a real agent
        .stdin(Stdio::null())
        .output()
        .unwrap()
}

fn text(o: &Output) -> String {
    format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr))
}

fn git(d: &Path, a: &[&str]) -> String {
    let o = run("git", d, a);
    assert!(o.status.success(), "git {a:?}: {}", text(&o));
    String::from_utf8(o.stdout).unwrap().trim().to_string()
}

fn keel(d: &Path, a: &[&str]) -> Output {
    run(env!("CARGO_BIN_EXE_keel"), d, a)
}

fn ok(o: Output) -> Output {
    assert!(o.status.success(), "{}", text(&o));
    o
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

fn mr_note(p: &Path, rev: &str) -> Option<Value> {
    let o = run("git", p, &["notes", "--ref=mr", "show", rev]);
    o.status.success().then(|| serde_json::from_slice(&o.stdout).unwrap())
}

fn put_note(p: &Path, rev: &str, n: &Value) {
    git(p, &["notes", "--ref=mr", "add", "-f", "-m", &n.to_string(), rev]);
}

fn assert_red8(p: &Path, needle: &str) {
    assert_red8_on(p, "wu/e/a", needle);
}

fn assert_red8_on(p: &Path, tip: &str, needle: &str) {
    let o = keel(p, &["verify-dod", "wu", tip]);
    let t = text(&o);
    assert!(!o.status.success() && t.contains("8·manual-review") && t.contains("fix ->"), "{t}");
    assert!(t.contains(needle), "expected '{needle}': {t}");
}

/// A key-tier signer `vu` (throwaway ed25519, no passphrase) in the roster main commits, main →
/// epic/e → wu/e/a with code, a test and a tracked result report. HEAD on wu/e/a. The key lives
/// outside the repo; keel.signingkey names it. A copy of a template built once per run (E-TESTOPT.W4).
fn fixture() -> (TempDir, TempDir) {
    let mut c = common::fixture_parts(FIXTURE, &["repo", "key"], |t| build_fixture(&t.join("repo"), &t.join("key")));
    let k = c.pop().unwrap();
    (c.pop().unwrap(), k)
}

const FIXTURE: &str = "mr key signer";
const EPIC_WORK: &str = "mr epic has work";

fn build_fixture(p: &Path, k: &Path) {
    std::fs::create_dir_all(p).unwrap();
    std::fs::create_dir_all(k).unwrap();
    let key = k.join("id");
    ok(run("ssh-keygen", k, &["-q", "-t", "ed25519", "-N", "", "-C", "keel-test", "-f", key.to_str().unwrap()]));
    git(p, &["init", "-q", "-b", "main"]);
    git(p, &["config", "user.email", "t@t"]);
    git(p, &["config", "user.name", "t"]);
    write(
        p,
        ".keel/config.toml",
        "code_paths = [\"src/\", \"tests/\"]\nrule_bearing = [\"CLAUDE.md\", \"docs/*.html\"]\n[check]\nlint = \"true\"\ntest = \"true\"\n[branches]\nmain = \"main\"\n[docs]\nroot = \"docs/\"\n",
    );
    let o = ok(keel(p, &["mr", "setup", "--as", "vu", "--key", key.to_str().unwrap()]));
    assert!(text(&o).contains("probe signature verified"), "{}", text(&o));
    write(p, "README", "x");
    commit(p, "base");
    ok(keel(p, &["hooks", "install"])); // after the base commit: main is merge-only from here
    assert!(git(p, &["ls-files"]).lines().any(|f| f == ".keel/mr-allowed"), "the base commit carries the roster");
    git(p, &["switch", "-q", "-c", "epic/e"]);
    git(p, &["switch", "-q", "-c", "wu/e/a"]);
    write(p, "src/a.py", "def a():\n    return 1\n");
    write(p, "tests/test_a.py", "def test_a():\n    pass\n");
    common::doc_pair(p, "docs/work/a-result.html", "wu-result", RESULT);
    commit(p, "wu a");
}

/// main → epic/e (with a commit of its own) → wu/e/a, so main's merge-base with the WU tip differs
/// from the epic's: what a bare WU tip id has to resolve (e-router-v2 R7). HEAD on wu/e/a.
fn fixture_where_the_epic_has_work() -> TempDir {
    common::fixture(EPIC_WORK, build_fixture_where_the_epic_has_work)
}

fn build_fixture_where_the_epic_has_work(p: &Path) {
    git(p, &["init", "-q", "-b", "main"]);
    git(p, &["config", "user.email", "t@t"]);
    git(p, &["config", "user.name", "t"]);
    write(
        p,
        ".keel/config.toml",
        "code_paths = [\"src/\", \"tests/\"]\n[check]\nlint = \"true\"\ntest = \"true\"\n[branches]\nmain = \"main\"\n[docs]\nroot = \"docs/\"\n",
    );
    ok(keel(p, &["mr", "setup", "--as", "t"]));
    write(p, "README", "x");
    commit(p, "base");
    ok(keel(p, &["hooks", "install"]));
    git(p, &["switch", "-q", "-c", "epic/e"]);
    write(p, "src/epic.py", "def e():\n    return 0\n");
    commit(p, "epic work");
    git(p, &["switch", "-q", "-c", "wu/e/a"]);
    write(p, "src/a.py", "def a():\n    return 1\n");
    write(p, "tests/test_a.py", "def test_a():\n    pass\n");
    common::doc_pair(p, "docs/work/a-result.html", "wu-result", RESULT);
    commit(p, "wu a");
}

/// Commit `roster` on epic/e, the target that judges wu/e/a, and come back. Its first parent stays
/// the fork point, so wu/e/a's base and every note on it are unchanged.
fn land_roster(p: &Path, roster: &str) {
    git(p, &["switch", "-q", "epic/e"]);
    write(p, ".keel/mr-allowed", roster);
    git(p, &["add", "-A"]);
    git(p, &["commit", "-q", "--no-verify", "-m", "the target's roster"]);
    git(p, &["switch", "-q", "wu/e/a"]);
}

fn keygen(dir: &Path, name: &str) -> (String, String) {
    ok(run("ssh-keygen", dir, &["-q", "-t", "ed25519", "-N", "", "-f", name]));
    let key = dir.join(name).to_str().unwrap().to_string();
    let public = std::fs::read_to_string(format!("{key}.pub")).unwrap();
    (key, public.split_whitespace().take(2).collect::<Vec<_>>().join(" "))
}

/// An mr/v1 note on `tip` as `signer`, bound like a real one (base, change and report hashes) and
/// signed with `key` when given: what a session holding only its own key can write by hand.
fn forge(p: &Path, tip: &str, target: &str, signer: &str, tier: &str, key: Option<&str>) {
    forge_as(p, tip, target, signer, tier, key, "--full-index");
}

/// `forge` with the diff's object names in the form `ids` (`--full-index`, keel's since E-APPLIST.W14,
/// or `--abbrev=<n>`, git's short form a keel before it hashed: B29).
fn forge_as(p: &Path, tip: &str, target: &str, signer: &str, tier: &str, key: Option<&str>, ids: &str) {
    use sha2::{Digest, Sha256};
    let hash = |b: &[u8]| format!("sha256:{}", Sha256::digest(b).iter().map(|x| format!("{x:02x}")).collect::<String>());
    let (tip, base) = (git(p, &["rev-parse", tip]), git(p, &["merge-base", target, tip]));
    let change = hash(git(p, &["diff", "--no-color", "--no-ext-diff", "--no-textconv", ids, &base, &tip, "--"]).as_bytes());
    let report = "docs/work/a-result.html";
    let report_hash = hash(&run("git", p, &["show", &format!("{tip}:{report}")]).stdout);
    let mut n = json!({"schema": "mr/v1", "tip": tip, "base": base, "level": "wu", "signer": signer, "tier": tier,
        "committer": "forger", "timestamp": 0,
        "report": report, "report_hash": report_hash, "change_hash": change});
    if let Some(k) = key {
        let dir = TempDir::new().unwrap();
        let payload = format!("keel-mr/v2\nlevel: wu\nbase: {base}\ntip: {tip}\nchange: {change}\nreport: {report}\nreport_hash: {report_hash}\n");
        std::fs::write(dir.path().join("payload"), payload).unwrap();
        ok(run("ssh-keygen", dir.path(), &["-Y", "sign", "-n", "keel-mr", "-f", k, "payload"]));
        n["sig"] = json!(std::fs::read_to_string(dir.path().join("payload.sig")).unwrap());
    }
    put_note(p, &tip, &n);
}

const RESULT: &str = "<html><p>wu a: done</p></html>";

/// Commit `[mr] report = "<policy>"` on the current branch.
fn set_policy(p: &Path, policy: &str) {
    let cfg = std::fs::read_to_string(p.join(".keel/config.toml")).unwrap();
    write(p, ".keel/config.toml", &format!("{cfg}[mr]\nreport = \"{policy}\"\n"));
    commit(p, &format!("report policy {policy}"));
}

/// The WU as if it never wrote a result report (amended out, so no T3 archive lineage is owed).
fn drop_fixture_report(p: &Path) {
    git(p, &["rm", "-q", "docs/work/a-result.html", "docs/work/a-result.yaml"]);
    git(p, &["commit", "-q", "--amend", "--no-edit"]);
}

fn refused(o: &Output, needles: &[&str]) {
    let t = text(o);
    assert!(!o.status.success() && t.contains("fix ->"), "expected a refusal with a fix line: {t}");
    for n in needles {
        assert!(t.contains(n), "expected '{n}': {t}");
    }
}

fn notes(p: &Path, kinds: &[&str]) {
    notes_with(p, kinds, r#"{"integration":{"files":["tests/test_a.py"],"covers":"a works"}}"#);
}

fn notes_with(p: &Path, kinds: &[&str], judgment: &str) {
    for k in kinds {
        let mut c = common::cmd(env!("CARGO_BIN_EXE_keel"));
        c.current_dir(p).args(["notes", "write", k]).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
        if *k == "cr" {
            c.args(["--verdict", "PASS"]);
        }
        let mut ch = c.spawn().unwrap();
        use std::io::Write;
        ch.stdin.take().unwrap().write_all(if *k == "test" { judgment.as_bytes() } else { b"" }).unwrap();
        assert!(ch.wait_with_output().unwrap().status.success(), "notes write {k}");
    }
}

const WAIVER: &str = "owner ruling 2026-11-12: review waived, the open blocker is R31";

fn cr(p: &Path, args: &[&str]) -> Output {
    keel(p, &[&["notes", "write", "cr"][..], args].concat())
}

fn edit_cr(p: &Path, f: impl FnOnce(&mut Value)) {
    let mut n: Value = serde_json::from_str(&git(p, &["notes", "--ref=cr", "show", "HEAD"])).unwrap();
    f(&mut n);
    git(p, &["notes", "--ref=cr", "add", "-f", "-m", &n.to_string(), "HEAD"]);
}

fn sha256_of(b: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    format!("sha256:{}", Sha256::digest(b).iter().map(|x| format!("{x:02x}")).collect::<String>())
}

// R50 (keel mr checks its checkout's git links before any git call; E-GHREVERT.W1, keep 4), its
// tests from the deleted sign-off suite, unchanged in what they assert; and E-KEELFIX.W3: a roster
// line or a policy naming a tier keel does not know, the old github tier among them, is refused.

const KEEL: &str = env!("CARGO_BIN_EXE_keel");
const TYPED_FIXTURE: &str = "mr typed roster";

/// `prog` with `a` in `d` on `path` (a test's own shims first), committing as the tester.
fn command(prog: &str, d: &Path, a: &[&str], path: &str) -> std::process::Command {
    let mut c = common::cmd(prog);
    common::as_tester(c.args(a).current_dir(d).env("PATH", path).env_remove("SSH_AUTH_SOCK").stdin(Stdio::null()));
    c
}

fn run_with(prog: &str, d: &Path, a: &[&str], path: &str) -> Output {
    command(prog, d, a, path).output().unwrap()
}

/// main (a policy accepting the username and key tiers; a roster listing the username vu) →
/// epic/e → wu/e/a with code, a test and a result report; hooks installed; HEAD on wu/e/a, no
/// notes yet.
fn typed_fixture() -> TempDir {
    common::fixture(TYPED_FIXTURE, |p| {
        git(p, &["init", "-q", "-b", "main"]);
        git(p, &["config", "user.email", "t@t"]);
        git(p, &["config", "user.name", "t"]);
        write(
            p,
            ".keel/config.toml",
            "code_paths = [\"src/\", \"tests/\"]\n[check]\nlint = \"true\"\ntest = \"true\"\n[branches]\nmain = \"main\"\n[docs]\nroot = \"docs/\"\n[mr]\ntiers = [\"username\", \"key\"]\n",
        );
        write(p, ".keel/mr-allowed", "username: vu\n");
        write(p, "README", "x");
        commit(p, "base");
        ok(keel(p, &["hooks", "install"]));
        git(p, &["switch", "-q", "-c", "epic/e"]);
        git(p, &["switch", "-q", "-c", "wu/e/a"]);
        write(p, "src/a.py", "def a():\n    return 1\n");
        write(p, "tests/test_a.py", "def test_a():\n    pass\n");
        common::doc_pair(p, "docs/work/a-result.html", "wu-result", RESULT);
        commit(p, "wu a");
    })
}

/// A git on PATH that records every call and fails: `keel mr` must make none on a refused checkout.
fn recording_git(dir: &Path) -> (String, std::path::PathBuf) {
    logging_git(dir, "exit 1")
}

/// A `git` on a PATH of its own in `dir/bin` that logs each call to `dir/git-calls`, then runs
/// `last` (its last line). Returns the PATH and the log.
fn logging_git(dir: &Path, last: &str) -> (String, std::path::PathBuf) {
    let bin = dir.join("bin");
    std::fs::create_dir_all(&bin).unwrap();
    let log = dir.join("git-calls");
    std::fs::write(bin.join("git"), format!("#!/bin/sh\necho \"$*\" >> {}\n{last}\n", common::sh_quote(&log.to_string_lossy()))).unwrap();
    std::fs::set_permissions(bin.join("git"), std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
    (common::path_with(&bin), log)
}
