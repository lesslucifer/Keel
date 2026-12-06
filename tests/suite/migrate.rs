//! E-APPBUNDLE.W5 (UC-INST-1): `keel migrate` takes a project an older `keel init` set up off the copies of Keel
//! it carries - in one staged change for a signed commit - and touches nothing it did not write.
compiled!();

use std::collections::BTreeMap;
use std::path::Path;
use std::process::{Output, Stdio};
use tempfile::TempDir;

use crate::common;
use crate::common::{text, write};

fn run(prog: &str, d: &Path, a: &[&str]) -> Output {
    let bin = Path::new(env!("CARGO_BIN_EXE_keel")).parent().unwrap().to_owned();
    common::cmd(prog).args(a).current_dir(d).env("PATH", common::path_with(bin)).env_remove("SSH_AUTH_SOCK").stdin(Stdio::null()).output().unwrap()
}

fn git(d: &Path, a: &[&str]) -> String {
    let o = run("git", d, a);
    assert!(o.status.success(), "git {a:?}: {}", text(&o));
    String::from_utf8(o.stdout).unwrap().trim().to_string()
}

fn keel(d: &Path, a: &[&str]) -> Output {
    run(env!("CARGO_BIN_EXE_keel"), d, a)
}

const ROSTER: &str = "username: tester\n";
const OLD_CLAUDE_MD: &str = "@AGENTS.md\n";

/// A project set up the way today's `keel init --codex-dsh` does, then made to look like one set up before the
/// import line and the pin existed, with its rule files listed as rule-bearing, a signer list, an extra settings
/// entry and an extra hook of its own - and all of it committed. `dsh` keeps `.agents/skills`.
fn old_install(dsh: bool) -> TempDir {
    let d = TempDir::new().unwrap();
    let p = d.path();
    git(p, &["init", "-q", "-b", "main"]);
    let o = keel(p, &["init", "--codex-dsh"]);
    assert!(o.status.success(), "{}", text(&o));
    if !dsh {
        std::fs::remove_dir_all(p.join(".agents")).unwrap();
    }
    let cfg = std::fs::read_to_string(p.join(".keel/config.toml")).unwrap();
    let cfg = cfg.replace("requires = \"0.2\"", "requires = \"0.1\"").replace(
        "rule_bearing = [\"AGENTS.md\", \"docs/*.html\"]",
        "rule_bearing = [\"AGENTS.md\", \"CLAUDE.md\", \".claude/skills/\", \".claude/settings.json\", \".keel/skills.lock\", \"docs/*.html\"]",
    );
    write(p, ".keel/config.toml", &cfg);
    write(p, ".keel/mr-allowed", ROSTER);
    write(p, "CLAUDE.md", OLD_CLAUDE_MD);
    let mut settings: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(p.join(".claude/settings.json")).unwrap()).unwrap();
    settings["permissions"] = serde_json::json!({"allow": ["Bash(ls)"]});
    settings["hooks"]["PreToolUse"] = serde_json::json!([{"matcher": "Bash", "hooks": [{"type": "command", "command": "echo mine"}]}]);
    write(p, ".claude/settings.json", &(serde_json::to_string_pretty(&settings).unwrap() + "\n"));
    common::commit_paths(p, &["."]);
    d
}

fn read(p: &Path, rel: &str) -> String {
    std::fs::read_to_string(p.join(rel)).unwrap_or_else(|e| panic!("{rel}: {e}"))
}

fn exists(p: &Path, rel: &str) -> bool {
    p.join(rel).symlink_metadata().is_ok()
}

fn staged(p: &Path) -> Vec<String> {
    git(p, &["diff", "--cached", "--name-only", "--no-renames"]).lines().map(String::from).collect()
}

fn skill_files(p: &Path) -> Vec<String> {
    let mut out = vec![];
    let mut stack = vec![p.join(".claude/skills")];
    while let Some(d) = stack.pop() {
        for e in std::fs::read_dir(&d).unwrap().flatten() {
            if e.path().is_dir() {
                stack.push(e.path());
            } else {
                out.push(e.path().strip_prefix(p).unwrap().to_string_lossy().into_owned());
            }
        }
    }
    out.sort();
    out
}

/// path -> bytes of every file but `.git`.
fn snapshot(p: &Path) -> BTreeMap<String, String> {
    let mut out = BTreeMap::new();
    let mut stack = vec![p.to_owned()];
    while let Some(d) = stack.pop() {
        for e in std::fs::read_dir(&d).unwrap().flatten() {
            let path = e.path();
            let rel = path.strip_prefix(p).unwrap().to_string_lossy().into_owned();
            if rel == ".git" {
                continue;
            }
            let meta = path.symlink_metadata().unwrap();
            if meta.file_type().is_symlink() {
                out.insert(rel, format!("-> {}", std::fs::read_link(&path).unwrap().display()));
            } else if meta.is_dir() {
                stack.push(path);
            } else {
                out.insert(rel, std::fs::read_to_string(&path).unwrap());
            }
        }
    }
    out
}

#[test]
fn migrate_removes_the_unedited_copies_and_keeps_everything_the_project_owns() {
    let d = old_install(false);
    let p = d.path();
    let edited = ".claude/skills/keel-plan/SKILL.md";
    write(p, edited, "my own plan skill\n");
    common::commit_paths(p, &["."]);
    let (config, roster, agents, router, codex) = (
        read(p, ".keel/config.toml"),
        read(p, ".keel/mr-allowed"),
        read(p, "AGENTS.md"),
        read(p, ".claude/skills/project-router/SKILL.md"),
        read(p, ".codex/hooks.json"),
    );

    let head = git(p, &["rev-parse", "HEAD"]);
    let o = keel(p, &["migrate"]);
    assert!(o.status.success(), "{}", text(&o));
    let out = text(&o);

    assert_eq!(skill_files(p), [".claude/skills/keel-plan/SKILL.md", ".claude/skills/project-router/SKILL.md"], "{out}");
    assert_eq!(read(p, edited), "my own plan skill\n", "the edited copy is kept byte for byte");
    assert!(out.contains(&format!("kept      {edited} (edited: kept)")), "{out}");
    assert!(!exists(p, ".keel/skills.lock"), "the lock goes: it vouched only for copies keel wrote");

    let settings: serde_json::Value = serde_json::from_str(&read(p, ".claude/settings.json")).unwrap();
    assert_eq!(settings["permissions"], serde_json::json!({"allow": ["Bash(ls)"]}));
    assert_eq!(settings["hooks"]["PreToolUse"][0]["hooks"][0]["command"], "echo mine");
    assert!(settings["hooks"].get("PostToolUse").is_none() && settings["hooks"].get("Stop").is_none(), "{settings}");

    assert_eq!(read(p, "CLAUDE.md"), format!("{OLD_CLAUDE_MD}@~/.keel/app/keel.md\n"));
    assert_eq!(read(p, ".keel/config.toml"), config.replace("requires = \"0.1\"", "requires = \"0.2\""), "only the pin line moves");
    assert_eq!(
        (read(p, ".keel/mr-allowed"), read(p, "AGENTS.md"), read(p, ".claude/skills/project-router/SKILL.md"), read(p, ".codex/hooks.json")),
        (roster, agents, router, codex)
    );

    let mut want = staged(p);
    want.sort();
    assert_eq!(git(p, &["rev-parse", "HEAD"]), head, "nothing is committed");
    let removed: Vec<String> = git(p, &["diff", "--cached", "--name-only", "--diff-filter=D"]).lines().map(String::from).collect();
    assert!(removed.contains(&".claude/skills/keel-workflow/SKILL.md".to_string()) && removed.contains(&".keel/skills.lock".to_string()), "{removed:?}");
    assert!(!removed.contains(&edited.to_string()) && !removed.iter().any(|f| f.starts_with(".claude/skills/project-router/")), "{removed:?}");
    for f in [".keel/config.toml", ".claude/settings.json", "CLAUDE.md"] {
        assert!(want.contains(&f.to_string()), "{f} is staged: {want:?}");
    }
    assert!(!want.iter().any(|f| f == "AGENTS.md" || f.starts_with(".codex") || f == ".keel/mr-allowed" || f.starts_with(".agents")), "{want:?}");
    assert_eq!(
        git(p, &["status", "--porcelain", "--untracked-files=no"]).lines().filter(|l| !l.starts_with(['M', 'D', 'A'])).count(),
        0,
        "every change is staged"
    );

    // the staged diff is rule-bearing: the signed commit is the way in
    let rules = keel(p, &["mr", "staged"]);
    let json: serde_json::Value = serde_json::from_slice(&rules.stdout).unwrap_or_else(|e| panic!("{e}: {}", text(&rules)));
    let rule_bearing: Vec<&str> = json["rule_bearing"].as_array().unwrap().iter().filter_map(|v| v.as_str()).collect();
    for f in ["CLAUDE.md", ".claude/skills/keel-workflow/SKILL.md", ".claude/settings.json", ".keel/skills.lock"] {
        assert!(rule_bearing.contains(&f), "{f} is rule-bearing: {rule_bearing:?}");
    }
    assert!(out.contains("keel mr commit -m \"keel migrate\" --as"), "the signed command is printed: {out}");
}

#[test]
fn a_second_run_after_the_commit_has_nothing_to_migrate() {
    let d = old_install(false);
    let p = d.path();
    let o = keel(p, &["migrate"]);
    assert!(o.status.success(), "{}", text(&o));
    common::commit_paths(p, &["."]);
    let before = snapshot(p);

    let again = keel(p, &["migrate"]);
    assert!(again.status.success(), "{}", text(&again));
    assert!(text(&again).contains("nothing to migrate"), "{}", text(&again));
    assert_eq!(snapshot(p), before, "a second run writes nothing");
    assert!(staged(p).is_empty(), "and stages nothing");
    assert_eq!(skill_files(p), [".claude/skills/project-router/SKILL.md"]);
}

#[test]
fn a_file_holding_only_keels_two_hooks_is_removed() {
    let d = old_install(false);
    let p = d.path();
    let only: serde_json::Value = {
        let mut s: serde_json::Value = serde_json::from_str(&read(p, ".claude/settings.json")).unwrap();
        s.as_object_mut().unwrap().remove("permissions");
        s["hooks"].as_object_mut().unwrap().remove("PreToolUse");
        s
    };
    write(p, ".claude/settings.json", &(serde_json::to_string_pretty(&only).unwrap() + "\n"));
    common::commit_paths(p, &["."]);

    let o = keel(p, &["migrate"]);
    assert!(o.status.success(), "{}", text(&o));
    assert!(!exists(p, ".claude/settings.json"), "{}", text(&o));
    assert!(git(p, &["diff", "--cached", "--name-only", "--diff-filter=D"]).lines().any(|l| l == ".claude/settings.json"));
}

#[test]
fn a_project_that_shares_its_skills_with_dsh_keeps_every_copy_and_the_lock() {
    let d = old_install(true);
    let p = d.path();
    let lock = read(p, ".keel/skills.lock");
    let skills = skill_files(p);

    let o = keel(p, &["migrate"]);
    assert!(o.status.success(), "{}", text(&o));
    let out = text(&o);
    assert!(out.contains("kept for DSH (.agents/skills)"), "{out}");
    assert_eq!(skill_files(p), skills, "no skill copy goes");
    assert_eq!(read(p, ".keel/skills.lock"), lock);
    assert_eq!(std::fs::read_link(p.join(".agents/skills")).unwrap(), Path::new("../.claude/skills"));
    let settings: serde_json::Value = serde_json::from_str(&read(p, ".claude/settings.json")).unwrap();
    assert!(settings["hooks"].get("PostToolUse").is_none() && settings["hooks"].get("Stop").is_none(), "Claude's part still goes: {settings}");
    assert_eq!(read(p, "CLAUDE.md"), format!("{OLD_CLAUDE_MD}@~/.keel/app/keel.md\n"));
    let mut want = staged(p);
    want.sort();
    assert_eq!(want, [".claude/settings.json", ".keel/config.toml", "CLAUDE.md"], "{out}");

    common::commit_paths(p, &["."]);
    let again = keel(p, &["migrate"]);
    assert!(again.status.success() && text(&again).contains("nothing to migrate"), "{}", text(&again));
    assert!(staged(p).is_empty());
}

#[test]
fn a_copy_missing_from_the_lock_is_kept_and_named() {
    let d = old_install(false);
    let p = d.path();
    std::fs::remove_file(p.join(".keel/skills.lock")).unwrap();
    common::commit_paths(p, &["."]);

    let o = keel(p, &["migrate"]);
    assert!(o.status.success(), "{}", text(&o));
    assert!(text(&o).contains("(not in .keel/skills.lock: kept)"), "{}", text(&o));
    assert!(skill_files(p).len() > 2, "with no lock no copy is known to be unedited: {:?}", skill_files(p));
}

#[test]
fn a_stranger_in_a_keel_skill_folder_is_kept() {
    let d = old_install(false);
    let p = d.path();
    write(p, ".claude/skills/keel-router/mine.md", "x");
    common::commit_paths(p, &["."]);
    let o = keel(p, &["migrate"]);
    assert!(o.status.success(), "{}", text(&o));
    assert_eq!(read(p, ".claude/skills/keel-router/mine.md"), "x");
    assert!(text(&o).contains("keel-router/mine.md (not a file Keel ships: kept)"), "{}", text(&o));
}

#[test]
fn migrate_refuses_what_it_cannot_do_cleanly_and_writes_nothing() {
    // not a Keel project: HEAD commits no policy
    let d = TempDir::new().unwrap();
    let p = d.path();
    git(p, &["init", "-q", "-b", "main"]);
    write(p, "a.txt", "a");
    common::commit_paths(p, &["."]);
    let before = snapshot(p);
    let o = keel(p, &["migrate"]);
    assert_eq!(o.status.code(), Some(1), "{}", text(&o));
    assert!(text(&o).contains("not a Keel project"), "{}", text(&o));
    assert_eq!(snapshot(p), before);

    // a tracked file with uncommitted changes
    let d = old_install(false);
    let p = d.path();
    write(p, "AGENTS.md", "changed, not committed\n");
    let before = snapshot(p);
    let o = keel(p, &["migrate"]);
    assert_eq!(o.status.code(), Some(1), "{}", text(&o));
    assert!(text(&o).contains("uncommitted") && text(&o).contains("AGENTS.md"), "{}", text(&o));
    assert_eq!(snapshot(p), before);
    assert!(staged(p).is_empty());

    // a linked worktree
    git(p, &["checkout", "-q", "--", "AGENTS.md"]);
    let wt = d.path().join("wt");
    git(p, &["worktree", "add", "-q", wt.to_str().unwrap(), "-b", "other"]);
    let before = snapshot(&wt);
    let o = keel(&wt, &["migrate"]);
    assert_eq!(o.status.code(), Some(1), "{}", text(&o));
    assert!(text(&o).contains("main checkout"), "{}", text(&o));
    assert_eq!(snapshot(&wt), before);
}

#[test]
fn migrate_never_lowers_a_pin() {
    let d = old_install(false);
    let p = d.path();
    let cfg = read(p, ".keel/config.toml").replace("requires = \"0.1\"", "requires = \"0.2\"");
    write(p, ".keel/config.toml", &cfg);
    common::commit_paths(p, &["."]);
    let o = keel(p, &["migrate"]);
    assert!(o.status.success(), "{}", text(&o));
    assert_eq!(read(p, ".keel/config.toml"), cfg);
    assert!(!staged(p).contains(&".keel/config.toml".to_string()));
}

fn link(p: &Path, rel: &str, target: &Path) {
    std::fs::create_dir_all(p.join(rel).parent().unwrap()).unwrap();
    std::os::unix::fs::symlink(target, p.join(rel)).unwrap();
}

/// `dir`'s files with their bytes, for "nothing outside the project moved".
fn tree(dir: &Path) -> BTreeMap<String, String> {
    snapshot(dir)
}

#[test]
fn a_symlink_inside_a_keel_skill_folder_is_listed_and_never_followed() {
    let d = old_install(false);
    let p = d.path();
    let outside = TempDir::new().unwrap();
    write(outside.path(), "outside.txt", "not the project's");
    link(p, ".claude/skills/keel-router/ext", outside.path());
    link(p, ".claude/skills/keel-router/loop", Path::new("."));
    common::commit_paths(p, &["."]);
    let before = tree(outside.path());

    let o = keel(p, &["migrate"]);
    assert!(o.status.success(), "{}", text(&o));
    let out = text(&o);
    assert!(!out.contains("outside.txt"), "a link is not walked: {out}");
    assert!(out.contains("keel-router/ext (not a file Keel ships: kept)"), "{out}");
    assert!(out.contains("keel-router/loop (not a file Keel ships: kept)"), "{out}");
    assert!(exists(p, ".claude/skills/keel-router/ext") && exists(p, ".claude/skills/keel-router/loop"));
    assert_eq!(tree(outside.path()), before);
}

#[test]
fn a_symlinked_claude_md_is_kept_and_its_target_is_not_written() {
    let d = old_install(false);
    let p = d.path();
    std::fs::remove_file(p.join("CLAUDE.md")).unwrap();
    link(p, "CLAUDE.md", Path::new("AGENTS.md"));
    common::commit_paths(p, &["."]);
    let agents = read(p, "AGENTS.md");

    let o = keel(p, &["migrate"]);
    assert!(o.status.success(), "{}", text(&o));
    assert_eq!(read(p, "AGENTS.md"), agents, "the link's target is the project's own file: {}", text(&o));
    assert_eq!(std::fs::read_link(p.join("CLAUDE.md")).unwrap(), Path::new("AGENTS.md"));
    assert!(text(&o).contains("kept      CLAUDE.md (a symlink") && text(&o).contains("@~/.keel/app/keel.md"), "{}", text(&o));
    assert!(!staged(p).contains(&"CLAUDE.md".to_string()), "{:?}", staged(p));
}

#[test]
fn a_symlinked_settings_file_is_kept_and_its_target_is_not_written() {
    let d = old_install(false);
    let p = d.path();
    let outside = TempDir::new().unwrap();
    let body = read(p, ".claude/settings.json");
    write(outside.path(), "settings.json", &body);
    std::fs::remove_file(p.join(".claude/settings.json")).unwrap();
    link(p, ".claude/settings.json", &outside.path().join("settings.json"));
    common::commit_paths(p, &["."]);

    let o = keel(p, &["migrate"]);
    assert!(o.status.success(), "{}", text(&o));
    assert_eq!(std::fs::read_to_string(outside.path().join("settings.json")).unwrap(), body, "{}", text(&o));
    assert!(std::fs::symlink_metadata(p.join(".claude/settings.json")).unwrap().file_type().is_symlink());
    assert!(text(&o).contains("kept      .claude/settings.json (a symlink"), "{}", text(&o));
}

#[test]
fn a_symlinked_skills_folder_is_kept_and_nothing_behind_it_is_deleted() {
    let d = old_install(false);
    let p = d.path();
    let outside = TempDir::new().unwrap();
    std::fs::rename(p.join(".claude/skills"), outside.path().join("skills")).unwrap();
    link(p, ".claude/skills", &outside.path().join("skills"));
    common::commit_paths(p, &["."]);
    let before = tree(outside.path());

    let o = keel(p, &["migrate"]);
    assert!(o.status.success(), "{}", text(&o));
    assert_eq!(tree(outside.path()), before, "nothing behind the link is removed: {}", text(&o));
    assert!(std::fs::symlink_metadata(p.join(".claude/skills")).unwrap().file_type().is_symlink());
}

#[test]
fn a_pin_that_cannot_be_read_stops_migrate_before_it_removes_anything() {
    let d = old_install(false);
    let p = d.path();
    write(p, ".keel/config.toml", "[keel]\nrequires = \"banana\"\n");
    common::commit_paths(p, &["."]);
    let before = snapshot(p);
    let o = keel(p, &["migrate"]);
    assert!(!o.status.success(), "{}", text(&o));
    assert_eq!(snapshot(p), before, "{}", text(&o));
    assert!(staged(p).is_empty(), "{:?}", staged(p));
}
