//! E-APPBUNDLE.W2: the project's pin. `[keel] requires = "X.Y"` makes an older keel refuse and print the
//! upgrade line; `keel init` and `keel mr commit` write or raise it and never lower it.
compiled!();

use std::path::Path;
use std::process::{Output, Stdio};
use tempfile::TempDir;

use crate::common;
use crate::common::{refused, text, write};

/// An empty HOME, so the hooks run the keel under test, never an installed app's ~/.keel/bin/keel.
fn home() -> &'static Path {
    static HOME: std::sync::OnceLock<TempDir> = std::sync::OnceLock::new();
    HOME.get_or_init(|| TempDir::new().unwrap()).path()
}

fn run(prog: &str, d: &Path, a: &[&str]) -> Output {
    let bin = Path::new(env!("CARGO_BIN_EXE_keel")).parent().unwrap().to_owned();
    common::cmd(prog)
        .args(a)
        .current_dir(d)
        .env("HOME", home())
        .env("PATH", common::path_with(bin))
        .env_remove("SSH_AUTH_SOCK")
        .stdin(Stdio::null())
        .output()
        .unwrap()
}

fn git(d: &Path, a: &[&str]) -> String {
    let o = run("git", d, a);
    assert!(o.status.success(), "git {a:?}: {}", text(&o));
    String::from_utf8(o.stdout).unwrap().trim().to_string()
}

fn keel(d: &Path, a: &[&str]) -> Output {
    run(env!("CARGO_BIN_EXE_keel"), d, a)
}

/// A `.keel/config.toml` with `keel` (the `[keel]` block, or none) between the top-level keys and `[check]`.
fn policy(keel: &str) -> String {
    format!("code_paths = [\"src/\", \"tests/\"]\n{keel}[check]\nlint = \"true\"\ntest = \"true\"\n[branches]\nmain = \"main\"\n[docs]\nroot = \"docs/\"\n")
}

const PINNED: &str = "[keel]\nrequires = \"0.2\"\n\n";

/// A repo whose base commit on main holds `policy(keel)` and a roster listing `t`; Keel's hooks installed
/// after it; HEAD on a branch `work`.
fn repo(keel_block: &str) -> TempDir {
    let d = TempDir::new().unwrap();
    let p = d.path();
    git(p, &["init", "-q", "-b", "main"]);
    git(p, &["config", "user.email", "t@t"]);
    git(p, &["config", "user.name", "t"]);
    write(p, ".keel/config.toml", &policy(keel_block));
    write(p, ".keel/mr-allowed", "username: t\n");
    write(p, "README", "x\n");
    git(p, &["add", "-A"]);
    git(p, &["commit", "-qm", "base"]);
    let o = keel(p, &["hooks", "install"]);
    assert!(o.status.success(), "{}", text(&o));
    git(p, &["switch", "-q", "-c", "work"]);
    d
}

/// What a refusal must leave alone: HEAD, the index and every notes ref.
fn state(p: &Path) -> (String, String, String) {
    (git(p, &["rev-parse", "HEAD"]), git(p, &["ls-files", "-s"]), git(p, &["for-each-ref", "refs/notes"]))
}

fn stage_policy(p: &Path, body: &str) {
    write(p, ".keel/config.toml", body);
    git(p, &["add", ".keel/config.toml"]);
}

fn too_old(o: &Output) {
    refused_or_upgrade(o, &["Keel 99.0", env!("CARGO_PKG_VERSION"), "upgrade ->"]);
}

fn refused_or_upgrade(o: &Output, needles: &[&str]) {
    let t = text(o);
    assert!(!o.status.success(), "expected a refusal: {t}");
    for n in needles {
        assert!(t.contains(n), "expected '{n}': {t}");
    }
}

#[test]
fn a_policy_pinned_above_this_keel_refuses_every_entry_point_and_changes_nothing() {
    let d = repo(PINNED);
    let p = d.path();
    git(p, &["switch", "-q", "-c", "topic"]);
    write(p, "topic.txt", "t\n");
    git(p, &["add", "topic.txt"]);
    git(p, &["commit", "-qm", "topic"]);
    git(p, &["switch", "-q", "main"]);
    write(p, ".keel/config.toml", &policy("[keel]\nrequires = \"99.0\"\n\n"));
    git(p, &["commit", "-qam", "a pin above this keel", "--no-verify"]);
    git(p, &["switch", "-q", "work"]);
    git(p, &["reset", "-q", "--hard", "main"]);
    write(p, "b.txt", "b\n");
    git(p, &["add", "b.txt"]);
    let before = state(p);

    let commit = run("git", p, &["commit", "-qm", "x"]);
    too_old(&commit);
    assert!(text(&commit).contains("at HEAD"), "{}", text(&commit));
    assert_eq!(state(p), before, "git commit");

    let check = keel(p, &["check"]);
    too_old(&check);
    assert!(text(&check).contains("in the folder"), "{}", text(&check));
    assert_eq!(state(p), before, "keel check");

    let mr = keel(p, &["mr", "commit", "-m", "x", "--as", "t"]);
    too_old(&mr);
    assert_eq!(state(p), before, "keel mr commit");

    let doc = keel(p, &["verify-doc"]);
    too_old(&doc);
    assert_eq!(state(p), before, "keel verify-doc");

    git(p, &["reset", "-q"]);
    git(p, &["switch", "-q", "main"]);
    let head = git(p, &["rev-parse", "HEAD"]);
    let merge = run("git", p, &["merge", "--no-ff", "-m", "m", "topic"]);
    too_old(&merge);
    assert_eq!(git(p, &["rev-parse", "HEAD"]), head, "the merge gate");
    assert_eq!(git(p, &["for-each-ref", "refs/notes"]), before.2);
}

#[test]
fn a_pin_this_keel_meets_lets_the_commit_through() {
    let d = repo(PINNED);
    let p = d.path();
    write(p, "b.txt", "b\n");
    git(p, &["add", "b.txt"]);
    let o = run("git", p, &["commit", "-qm", "x"]);
    assert!(o.status.success(), "{}", text(&o));
}

#[test]
fn mr_commit_raises_a_low_pin_in_the_commit_itself_and_keeps_every_other_line() {
    let d = repo("");
    let p = d.path();
    let low = policy("# pin\n[keel]\nrequires = \"0.1\"   # the lowest\n\n");
    stage_policy(p, &low);
    let o = keel(p, &["mr", "commit", "-m", "pin the policy", "--as", "t"]);
    assert!(o.status.success(), "{}", text(&o));
    assert!(text(&o).contains("raised [keel] requires from \"0.1\" to \"0.2\""), "{}", text(&o));
    let committed = git(p, &["show", "HEAD:.keel/config.toml"]);
    assert_eq!(committed.trim_end(), low.replace("requires = \"0.1\"", "requires = \"0.2\"").trim_end());
    assert_eq!(std::fs::read_to_string(p.join(".keel/config.toml")).unwrap().trim_end(), committed.trim_end(), "the folder holds what was committed");
    assert_eq!(git(p, &["status", "--porcelain"]), "");
}

#[test]
fn a_low_pin_through_plain_git_commit_is_refused_with_the_low_pin_line() {
    let d = repo("");
    let p = d.path();
    stage_policy(p, &policy("[keel]\nrequires = \"0.1\"\n\n"));
    let before = state(p);
    let o = run("git", p, &["commit", "-qm", "x"]);
    refused(&o, &["says [keel] requires = \"0.1\", but its keys need Keel 0.2", "keel mr commit"]);
    assert_eq!(state(p), before);
}

#[test]
fn a_policy_with_no_keel_table_keeps_its_bytes_through_mr_commit() {
    let d = repo("");
    let p = d.path();
    let edited = format!("# kept as typed  \n\n{}", policy(""));
    stage_policy(p, &edited);
    let o = keel(p, &["mr", "commit", "-m", "edit the policy", "--as", "t"]);
    assert!(o.status.success(), "{}", text(&o));
    assert!(!text(&o).contains("raised"), "{}", text(&o));
    let blob = run("git", p, &["show", "HEAD:.keel/config.toml"]);
    assert_eq!(String::from_utf8(blob.stdout).unwrap(), edited);
}

#[test]
fn an_unknown_key_in_keel_is_refused_by_name() {
    let d = repo("");
    let p = d.path();
    stage_policy(p, &policy("[keel]\nrequires = \"0.2\"\nfoo = 1\n\n"));
    let before = state(p);
    refused(&run("git", p, &["commit", "-qm", "x"]), &["unknown key 'foo' in [keel]"]);
    refused(&keel(p, &["mr", "commit", "-m", "x", "--as", "t"]), &["unknown key 'foo' in [keel]"]);
    assert_eq!(state(p), before);
}

#[test]
fn a_staged_pin_above_this_keel_is_refused_with_the_staged_source() {
    let d = repo(PINNED);
    let p = d.path();
    stage_policy(p, &policy("[keel]\nrequires = \"99.0\"\n\n"));
    let before = state(p);
    let o = run("git", p, &["commit", "-qm", "x"]);
    refused_or_upgrade(&o, &["the staged .keel/config.toml needs Keel 99.0 or newer", "upgrade ->"]);
    assert_eq!(state(p), before);
}

#[test]
fn keel_init_writes_the_pin_its_own_keys_need() {
    let d = TempDir::new().unwrap();
    let p = d.path();
    git(p, &["init", "-q", "-b", "main"]);
    write(p, "pyproject.toml", "[project]\nname = \"x\"\n");
    let o = keel(p, &["init", "--codex-dsh"]);
    assert!(o.status.success(), "{}", text(&o));
    let body = std::fs::read_to_string(p.join(".keel/config.toml")).unwrap();
    let doc: toml::Table = body.parse().expect("the written policy parses");
    assert_eq!(doc["keel"]["requires"].as_str(), Some("0.2"), "{body}");
}

#[test]
fn mr_commit_refuses_to_raise_a_pin_beside_unstaged_edits_to_the_policy_and_writes_nothing() {
    let d = repo("");
    let p = d.path();
    stage_policy(p, &policy("[keel]\nrequires = \"0.1\"\n\n"));
    let unstaged = format!("{}# unstaged\n", policy("[keel]\nrequires = \"0.1\"\n\n"));
    write(p, ".keel/config.toml", &unstaged);
    let before = state(p);
    let o = keel(p, &["mr", "commit", "-m", "x", "--as", "t"]);
    refused(&o, &["has unstaged changes", "git add .keel/config.toml"]);
    assert_eq!(state(p), before);
    assert_eq!(std::fs::read_to_string(p.join(".keel/config.toml")).unwrap(), unstaged, "the folder file is untouched");
}

#[test]
fn keels_version_is_one_number_in_cargo_and_the_app_and_no_table_entry_is_above_it() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"));
    let cargo = std::fs::read_to_string(root.join("Cargo.toml")).unwrap();
    let cargo: toml::Table = cargo.parse().unwrap();
    let version = cargo["package"]["version"].as_str().unwrap().to_string();
    let app: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(root.join("app/package.json")).unwrap()).unwrap();
    assert_eq!(app["version"].as_str(), Some(version.as_str()), "Cargo.toml and app/package.json must say the same version");
    assert_eq!(version, env!("CARGO_PKG_VERSION"));

    let src = std::fs::read_to_string(root.join("src/pin.rs")).unwrap();
    let table = &src[src.find("pub(crate) const TABLE").expect("the pin table")..];
    let table = &table[..table.find("];").unwrap()];
    let running: Vec<u32> = version.split('.').map(|n| n.parse().unwrap()).collect();
    let entries = regex::Regex::new(r#"\("([a-z_.]+)", "(\d+)\.(\d+)"\)"#).unwrap();
    assert!(entries.is_match(table), "no pin table entry read from src/pin.rs: {table}");
    for c in entries.captures_iter(table) {
        let entry = (c[2].parse::<u32>().unwrap(), c[3].parse::<u32>().unwrap());
        assert!(entry <= (running[0], running[1]), "{} needs {}.{}, above this keel {version}", &c[1], &c[2], &c[3]);
    }
}
