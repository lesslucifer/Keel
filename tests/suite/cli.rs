compiled!();

use std::path::Path;
use std::process::Output;
use tempfile::TempDir;

use crate::common;
use common::cmd;

fn path_with_keel() -> String {
    let bin = Path::new(env!("CARGO_BIN_EXE_keel")).parent().unwrap().to_owned();
    common::path_with(bin)
}

fn run(prog: &str, d: &Path, a: &[&str]) -> Output {
    cmd(prog).args(a).current_dir(d).env("PATH", path_with_keel()).output().unwrap()
}

fn git(d: &Path, a: &[&str]) {
    assert!(run("git", d, a).status.success(), "git {a:?}");
}

fn keel(d: &Path, a: &[&str]) -> Output {
    run(env!("CARGO_BIN_EXE_keel"), d, a)
}

fn text(o: &Output) -> String {
    format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr))
}

fn repo(with_config: bool) -> TempDir {
    let d = TempDir::new().unwrap();
    let p = d.path();
    git(p, &["init", "-q", "-b", "main"]);
    git(p, &["config", "user.email", "t@t"]);
    git(p, &["config", "user.name", "t"]);
    if with_config {
        std::fs::create_dir(p.join(".keel")).unwrap();
        // the test command appends a line to runs.log so we can count real runs
        std::fs::write(
            p.join(".keel/config.toml"),
            "[check]\nlint = \"true\"\ntest = \"echo x >> runs.log\"\n[branches]\nmain = \"main\"\n[docs]\nroot = \"docs/\"\n",
        )
        .unwrap();
        std::fs::write(p.join(".gitignore"), "runs.log\n").unwrap();
    }
    d
}

fn runs(p: &Path) -> usize {
    std::fs::read_to_string(p.join("runs.log")).unwrap().lines().count()
}

#[test]
fn second_check_run_on_unchanged_tree_is_skipped() {
    let d = repo(true);
    let p = d.path();
    assert!(keel(p, &["check"]).status.success());
    let second = keel(p, &["check"]);
    assert!(text(&second).contains("skipped"), "{}", text(&second));
    assert_eq!(runs(p), 1);
    std::fs::write(p.join("new.txt"), "change").unwrap();
    keel(p, &["check"]);
    assert_eq!(runs(p), 2);
}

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

#[test]
fn new_worktree_is_seeded_from_gitworktreecopy() {
    let d = repo(true);
    let p = d.path();
    std::fs::write(p.join(".gitworktreecopy"), "# comment\n\nsecret.env\nnested/trust.txt\n").unwrap();
    std::fs::write(p.join("secret.env"), "TOKEN=abc").unwrap();
    std::fs::create_dir(p.join("nested")).unwrap();
    std::fs::write(p.join("nested/trust.txt"), "trusted").unwrap();
    std::fs::write(p.join("a"), "a").unwrap();
    git(p, &["add", "a"]);
    git(p, &["commit", "-qm", "base"]);
    assert!(keel(p, &["hooks", "install"]).status.success());

    let w = TempDir::new().unwrap();
    assert!(run("git", p, &["worktree", "add", "-q", "-b", "feature", w.path().to_str().unwrap()]).status.success());

    assert_eq!(std::fs::read_to_string(w.path().join("secret.env")).unwrap(), "TOKEN=abc");
    assert_eq!(std::fs::read_to_string(w.path().join("nested/trust.txt")).unwrap(), "trusted");
    assert_eq!(run("git", w.path(), &["config", "--local", "--get", "merge.ff"]).stdout.as_slice(), b"false\n");
}

#[test]
fn missing_config_points_at_init() {
    let d = repo(false);
    for cmd in ["lint", "check"] {
        let o = keel(d.path(), &[cmd]);
        assert!(!o.status.success());
        assert!(text(&o).contains("keel init"), "{}", text(&o));
    }
}

fn keel_stdin(d: &Path, a: &[&str], input: &str) -> Output {
    use std::io::Write;
    let mut c = cmd(env!("CARGO_BIN_EXE_keel"))
        .args(a)
        .current_dir(d)
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .spawn()
        .unwrap();
    c.stdin.take().unwrap().write_all(input.as_bytes()).unwrap();
    c.wait_with_output().unwrap()
}

/// main has one commit; branch `work` adds a python test file (2 tests) and a doc.
fn notes_fixture() -> TempDir {
    let d = repo(true);
    let p = d.path();
    std::fs::write(p.join("README"), "x").unwrap();
    git(p, &["add", "-A"]);
    git(p, &["commit", "-qm", "base"]);
    git(p, &["switch", "-q", "-c", "work"]);
    std::fs::create_dir_all(p.join("tests")).unwrap();
    std::fs::create_dir_all(p.join("docs")).unwrap();
    std::fs::write(p.join("tests/test_a.py"), "def test_one():\n    pass\n\ndef test_two():\n    pass\n").unwrap();
    std::fs::write(p.join("docs/a.html"), "<p>a</p>").unwrap();
    git(p, &["add", "-A"]);
    git(p, &["commit", "-qm", "work"]);
    d
}

fn note(p: &Path, kind: &str) -> serde_json::Value {
    let o = run("git", p, &["notes", &format!("--ref={kind}"), "show", "HEAD"]);
    assert!(o.status.success(), "{}", text(&o));
    serde_json::from_slice(&o.stdout).unwrap()
}

#[test]
fn notes_round_trip_on_a_fixture_tip() {
    let d = notes_fixture();
    let p = d.path();
    let head = String::from_utf8(run("git", p, &["rev-parse", "HEAD"]).stdout).unwrap();
    let o = keel_stdin(p, &["notes", "write", "test"], r#"{"unit":{"files":["tests/test_a.py"],"covers":"a"},"e2e":{"waived":"no ui"}}"#);
    assert!(o.status.success(), "{}", text(&o));
    let n = note(p, "test");
    assert_eq!(n["schema"], "test/v1");
    assert_eq!(n["tip"].as_str().unwrap(), head.trim());
    assert_eq!(n["branch"], "work");
    assert_eq!(n["unit"]["count"], 2);
    assert_eq!(n["unit"]["languages"]["python"], 2);
    assert_eq!(n["e2e"]["waived"], "no ui");

    assert!(keel(p, &["notes", "write", "doc"]).status.success());
    assert_eq!(note(p, "doc")["changes"], serde_json::json!([{"path": "docs/a.html", "tier": "T1"}]));

    assert!(keel(p, &["notes", "write", "cr", "--verdict", "PASS"]).status.success());
    assert_eq!(note(p, "cr")["verdict"], "PASS");
}

#[test]
fn claiming_a_layer_the_diff_has_no_tests_for_is_refused() {
    let d = notes_fixture();
    let p = d.path();
    for j in [
        r#"{"integration":{"files":["README"],"covers":"x"}}"#,      // untouched by the range
        r#"{"integration":{"files":["docs/a.html"],"covers":"x"}}"#, // touched, declares no tests
    ] {
        let o = keel_stdin(p, &["notes", "write", "test"], j);
        assert!(!o.status.success(), "{j}");
        assert!(text(&o).contains("refused"), "{}", text(&o));
    }
    assert!(!run("git", p, &["notes", "--ref=test", "show", "HEAD"]).status.success(), "no note written");
}

#[test]
fn pass_with_blockers_is_refused() {
    let d = notes_fixture();
    let o = keel(d.path(), &["notes", "write", "cr", "--verdict", "PASS", "--blockers", "1"]);
    assert!(!o.status.success() && text(&o).contains("refused"));
}

/// cr blocker 2: a tracked file that .gitignore matches is still part of the tree check vouches for.
#[test]
fn check_cache_key_covers_a_tracked_file_that_gitignore_matches() {
    let d = repo(true);
    let p = d.path();
    std::fs::write(
        p.join(".keel/config.toml"),
        "[check]\nlint = \"true\"\ntest = \"grep -q ok conf.txt\"\n[branches]\nmain = \"main\"\n[docs]\nroot = \"docs/\"\n",
    )
    .unwrap();
    std::fs::write(p.join(".gitignore"), "conf.txt\n").unwrap();
    std::fs::write(p.join("conf.txt"), "ok").unwrap();
    git(p, &["add", "-A"]);
    git(p, &["add", "-f", "conf.txt"]);
    git(p, &["commit", "-qm", "base"]);
    assert!(keel(p, &["check"]).status.success());
    std::fs::write(p.join("conf.txt"), "bad").unwrap();
    let o = keel(p, &["check"]);
    assert!(!o.status.success() && !text(&o).contains("skipped"), "{}", text(&o));
}

#[test]
fn version_works_outside_any_repo() {
    let d = TempDir::new().unwrap();
    let o = keel(d.path(), &["--version"]);
    assert!(o.status.success());
    let t = text(&o);
    assert!(t.starts_with(&format!("keel {}\n", env!("CARGO_PKG_VERSION"))), "{t}");
    assert!(t.contains("Keel:"), "{t}");
    assert!(keel(d.path(), &["-V"]).status.success());
}

fn hooks_path(p: &Path) -> String {
    String::from_utf8(run("git", p, &["config", "--get", "core.hooksPath"]).stdout).unwrap().trim().to_string()
}

/// I8: another tool's hooks are never replaced silently; --force replaces them; samples are not hooks.
#[test]
fn hooks_install_refuses_to_clobber_another_hook_setup_without_force() {
    let d = repo(false);
    let p = d.path();
    git(p, &["config", "core.hooksPath", ".husky"]);
    let o = keel(p, &["hooks", "install"]);
    let t = text(&o);
    assert_eq!(o.status.code(), Some(1), "{t}");
    assert!(t.contains("core.hooksPath") && t.contains(".husky") && t.contains("keel hooks install --force"), "{t}");
    assert_eq!(hooks_path(p), ".husky", "a refused install changes nothing");
    assert!(!p.join(".git/keel-hooks").exists(), "a refused install writes nothing");
    assert!(keel(p, &["hooks", "install", "--force"]).status.success());
    assert!(hooks_path(p).ends_with("keel-hooks"), "{}", hooks_path(p));

    let d = repo(false);
    let p = d.path();
    std::fs::write(p.join(".git/hooks/pre-commit"), "#!/bin/sh\nexit 0\n").unwrap();
    let o = keel(p, &["hooks", "install"]);
    let t = text(&o);
    assert_eq!(o.status.code(), Some(1), "{t}");
    assert!(t.contains("pre-commit") && t.contains("--force"), "{t}");
    assert_eq!(hooks_path(p), "", "a refused install changes nothing");
    assert!(keel(p, &["hooks", "install", "--force"]).status.success());
    assert!(hooks_path(p).ends_with("keel-hooks"));

    let d = repo(false);
    let p = d.path();
    assert!(std::fs::read_dir(p.join(".git/hooks")).unwrap().any(|e| e.unwrap().file_name().to_string_lossy().ends_with(".sample")));
    assert!(keel(p, &["hooks", "install"]).status.success(), "only *.sample: nothing to clobber");
    let again = keel(p, &["hooks", "install"]);
    assert!(again.status.success(), "a re-install over Keel's own path: {}", text(&again));
}

/// R1 F1: `0·hooks` and `hooks install` agree on what Keel's own path is - a trailing `/` included.
#[test]
fn a_trailing_slash_on_keels_hooks_path_is_a_reinstall_not_a_foreign_setup() {
    let d = repo(false);
    let p = d.path();
    assert!(keel(p, &["hooks", "install"]).status.success());
    git(p, &["config", "core.hooksPath", &format!("{}/", hooks_path(p))]);
    let check = keel(p, &["check"]);
    assert!(!text(&check).contains("core.hooksPath is"), "guard D accepts it: {}", text(&check));
    let again = keel(p, &["hooks", "install"]);
    assert!(again.status.success(), "a re-install over Keel's own path: {}", text(&again));
}

#[test]
fn installed_git_hook_without_keel_on_path_refuses_and_points_to_install_channels() {
    let d = repo(false);
    let p = d.path();
    assert!(keel(p, &["hooks", "install"]).status.success());
    let hooks = String::from_utf8(run("git", p, &["config", "core.hooksPath"]).stdout).unwrap();
    let o = cmd(Path::new(hooks.trim()).join("pre-commit")).current_dir(p).env("PATH", common::real_git_first("/usr/bin:/bin")).output().unwrap();
    assert_eq!(o.status.code(), Some(1), "{}", text(&o));
    let t = text(&o);
    assert!(t.contains("cargo install --git https://github.com/lesslucifer/Keel"), "{t}");
    assert!(t.contains("https://github.com/lesslucifer/Keel/blob/main/docs/install.html"), "{t}");
}

fn run_env(prog: &str, d: &Path, a: &[&str], envs: &[(&str, &str)], input: &str) -> Output {
    use std::io::Write;
    let mut c = cmd(prog);
    c.args(a).current_dir(d).env("PATH", path_with_keel()).envs(envs.iter().copied());
    let mut c = c.stdin(std::process::Stdio::piped()).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::piped()).spawn().unwrap();
    c.stdin.take().unwrap().write_all(input.as_bytes()).unwrap();
    c.wait_with_output().unwrap()
}

fn out(d: &Path, a: &[&str]) -> String {
    String::from_utf8(run("git", d, a).stdout).unwrap().trim().to_string()
}

/// Every file under `dir` (sorted relative path + bytes), so any write into it shows as a difference.
fn snapshot(dir: &Path) -> Vec<(String, Vec<u8>)> {
    fn walk(root: &Path, d: &Path, acc: &mut Vec<(String, Vec<u8>)>) {
        for e in std::fs::read_dir(d).unwrap() {
            let p = e.unwrap().path();
            if p.is_dir() {
                walk(root, &p, acc);
            } else {
                acc.push((p.strip_prefix(root).unwrap().display().to_string(), std::fs::read(&p).unwrap()));
            }
        }
    }
    let mut acc = vec![];
    walk(dir, dir, &mut acc);
    acc.sort();
    acc
}

fn probe_repo(test_cmd: &str) -> TempDir {
    let d = repo(false);
    let p = d.path();
    std::fs::create_dir(p.join(".keel")).unwrap();
    std::fs::write(
        p.join(".keel/config.toml"),
        format!("[check]\nlint = \"true\"\ntest = '{test_cmd}'\n[branches]\nmain = \"main\"\n[docs]\nroot = \"docs/\"\n"),
    )
    .unwrap();
    git(p, &["add", "-A"]);
    git(p, &["commit", "-qm", "base"]);
    d
}

/// W13 regression (incident 2026-11-10): a GIT_DIR inherited from a hook never redirects keel or its
/// test command - `keel check` runs against its own checkout and the foreign repo stays byte-identical.
#[test]
fn check_under_a_foreign_git_dir_uses_its_own_repo_and_leaves_the_other_untouched() {
    let a = probe_repo(r#"git rev-parse --absolute-git-dir > "$KEEL_PROBE" && git config keel.probe ran && git add -A"#);
    let b = repo(false);
    std::fs::write(b.path().join("f"), "f").unwrap();
    git(b.path(), &["add", "f"]);
    git(b.path(), &["commit", "-qm", "b"]);
    let probe_dir = TempDir::new().unwrap();
    let probe = probe_dir.path().join("probe");
    let b_git = b.path().join(".git");
    let before = snapshot(&b_git);

    let o = run_env(
        env!("CARGO_BIN_EXE_keel"),
        a.path(),
        &["check"],
        &[("GIT_DIR", b_git.to_str().unwrap()), ("GIT_INDEX_FILE", b_git.join("index").to_str().unwrap()), ("KEEL_PROBE", probe.to_str().unwrap())],
        "",
    );

    assert!(o.status.success(), "{}", text(&o));
    let a_git = out(a.path(), &["rev-parse", "--absolute-git-dir"]);
    assert_eq!(std::fs::read_to_string(&probe).unwrap().trim(), a_git);
    assert_eq!(out(a.path(), &["config", "keel.probe"]), "ran");
    assert!(Path::new(&a_git).join("keel-check-cache/test").exists());
    assert!(before == snapshot(&b_git), "the foreign repo's .git was written to");
}

/// W15 regression (second E-SEED2 merge refusal, 2026-11-10): git exports GIT_REFLOG_ACTION="merge <branch>"
/// (and, from commit hooks, author/editor variables) to its hooks; `keel check` there must not pass them
/// to its test command, whose fixture merges would otherwise make their own keel judge <branch>.
#[test]
fn check_does_not_pass_the_hooks_git_env_to_its_test_command() {
    let a = probe_repo(r#"env > "$KEEL_PROBE""#);
    let probe_dir = TempDir::new().unwrap();
    let probe = probe_dir.path().join("probe");
    let mut envs: Vec<(&str, &str)> = common::GIT_HOOK_ENV.iter().map(|k| (*k, "merge epic/NOPE")).collect();
    envs.push(("KEEL_PROBE", probe.to_str().unwrap()));

    let o = run_env(env!("CARGO_BIN_EXE_keel"), a.path(), &["check"], &envs, "");

    assert!(o.status.success(), "{}", text(&o));
    let seen = std::fs::read_to_string(&probe).unwrap();
    for k in common::GIT_HOOK_ENV {
        assert!(!seen.lines().any(|l| l.starts_with(&format!("{k}="))), "{k} reached the test command");
    }
}

/// W13: pre-push from a linked worktree (git exports its absolute GIT_DIR) proves a non-HEAD sha in
/// the scratch worktree at that sha, not in the hook's own worktree.
#[test]
fn pre_push_from_a_linked_worktree_checks_the_pushed_sha_in_scratch() {
    let a = probe_repo(r#"git rev-parse HEAD > "$KEEL_PROBE""#);
    let p = a.path();
    git(p, &["switch", "-q", "-c", "x"]);
    std::fs::write(p.join("new"), "new").unwrap();
    git(p, &["add", "new"]);
    git(p, &["commit", "-qm", "x"]);
    let pushed = out(p, &["rev-parse", "x"]);
    git(p, &["switch", "-q", "main"]);
    let wt = TempDir::new().unwrap();
    let w = wt.path().join("w");
    git(p, &["worktree", "add", "-q", "--detach", w.to_str().unwrap(), "main"]);
    let w_git = out(&w, &["rev-parse", "--absolute-git-dir"]);
    let probe_dir = TempDir::new().unwrap();
    let probe = probe_dir.path().join("probe");

    let o = run_env(
        env!("CARGO_BIN_EXE_keel"),
        &w,
        &["hook", "pre-push", "origin"],
        &[("GIT_DIR", w_git.as_str()), ("KEEL_PROBE", probe.to_str().unwrap())],
        &format!("refs/heads/x {pushed} refs/heads/x 0000000000000000000000000000000000000000\n"),
    );

    assert!(o.status.success(), "{}", text(&o));
    assert_eq!(std::fs::read_to_string(&probe).unwrap().trim(), pushed);
}

/// B9: an inherited GIT_INDEX_FILE (a post-commit hook that pushes, or a shell that exported it) must
/// not reach the scratch worktree, where `worktree add` would write the pushed tree into the real index.
#[test]
fn a_push_check_with_an_inherited_index_file_leaves_the_real_index_alone() {
    let a = probe_repo(r#"git rev-parse HEAD > "$KEEL_PROBE""#);
    let p = a.path();
    git(p, &["switch", "-q", "-c", "x"]);
    std::fs::write(p.join("new"), "new").unwrap();
    git(p, &["add", "new"]);
    git(p, &["commit", "-qm", "x"]);
    let pushed = out(p, &["rev-parse", "x"]);
    git(p, &["switch", "-q", "main"]);
    let index = p.join(".git/index");
    let before = std::fs::read(&index).unwrap();
    let probe_dir = TempDir::new().unwrap();
    let probe = probe_dir.path().join("probe");

    let o = run_env(
        env!("CARGO_BIN_EXE_keel"),
        p,
        &["hook", "pre-push", "origin"],
        &[("GIT_INDEX_FILE", index.to_str().unwrap()), ("KEEL_PROBE", probe.to_str().unwrap())],
        &format!("refs/heads/x {pushed} refs/heads/x {}\n", "0".repeat(40)),
    );

    assert!(o.status.success(), "{}", text(&o));
    assert_eq!(std::fs::read_to_string(&probe).unwrap().trim(), pushed, "the scratch checkout did not prove the pushed sha");
    assert!(std::fs::read(&index).unwrap() == before, "the pushed tree was written into the real index");
    assert_eq!(out(p, &["status", "--porcelain"]), "", "the real checkout now reports the pushed tree as staged");
}

/// B10: no test reads the developer's global or system git config. A spawn through `tests/common`
/// with a hostile ~/.gitconfig and a hostile system config selector sees neither.
#[test]
fn every_test_spawn_ignores_the_developers_git_config() {
    let d = TempDir::new().unwrap();
    let home = d.path().join("home");
    std::fs::create_dir_all(&home).unwrap();
    let hostile = home.join(".gitconfig");
    std::fs::write(&hostile, "[tag]\n\tgpgSign = true\n[log]\n\tshowSignature = true\n").unwrap();

    let o = cmd("git")
        .args(["config", "--list"])
        .current_dir(d.path())
        .env("HOME", &home)
        .env("XDG_CONFIG_HOME", home.join("xdg"))
        .env("GIT_CONFIG_SYSTEM", &hostile)
        .output()
        .unwrap();

    let list = String::from_utf8(o.stdout).unwrap();
    assert!(o.status.success(), "{list}");
    assert!(!list.to_lowercase().contains("gpgsign") && !list.contains("showSignature"), "the developer's git config reached git: {list}");
}

#[test]
fn the_strip_lists_cover_gits_local_env_vars() {
    let o = run("git", Path::new("/"), &["rev-parse", "--local-env-vars"]);
    assert!(o.status.success(), "{}", text(&o));
    for v in String::from_utf8(o.stdout).unwrap().lines() {
        assert!(common::GIT_LOCAL_ENV.contains(&v), "tests/common GIT_LOCAL_ENV misses {v}");
    }
}

/// Every spawn under `dir` (recursively, *.rs) not built inside `no_git_env(..)` on its own line,
/// unless it runs one of `git_free` - programs that never read a repository.
fn raw_spawns(dir: &Path, git_free: &[&str]) -> Vec<String> {
    let needle = ["Command", "::new("].concat();
    let mut bad = vec![];
    for e in std::fs::read_dir(dir).unwrap() {
        let f = e.unwrap().path();
        if f.is_dir() {
            bad.extend(raw_spawns(&f, git_free));
        } else if f.extension().is_some_and(|x| x == "rs") {
            for (i, line) in std::fs::read_to_string(&f).unwrap().lines().enumerate() {
                let wrapped = |at: usize| {
                    let rest = &line[at + needle.len()..];
                    line[..at].trim_end_matches("std::process::").ends_with("no_git_env(") || git_free.iter().any(|p| rest.starts_with(&format!("\"{p}\")")))
                };
                if line.match_indices(&needle).any(|(at, _)| !wrapped(at)) {
                    bad.push(format!("{}:{}: {}", f.display(), i + 1, line.trim()));
                }
            }
        }
    }
    bad
}

/// W13: a test spawns anything that can reach git through `common::cmd`, never a bare `Command`.
#[test]
fn every_test_spawn_strips_gits_env() {
    let bad = raw_spawns(&Path::new(env!("CARGO_MANIFEST_DIR")).join("tests"), &["jq", "ps", "kill"]);
    assert!(bad.is_empty(), "spawn through common::cmd:\n{}", bad.join("\n"));
}

/// Review round 1 (I1): the branch-to-target grammar has one home, so the gate's review base and the
/// writer cannot drift apart. The `--target` form and the `wu/<e>/…` to epic derivation are written
/// in `src/notes.rs` only; `main.rs` defines the config keys, and code after a `#[cfg(test)]` marker
/// is a test, not counted.
#[test]
fn the_target_grammar_is_written_once_in_notes() {
    let src = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    let mut bad = vec![];
    for e in std::fs::read_dir(&src).unwrap() {
        let f = e.unwrap().path();
        let name = f.file_name().unwrap().to_string_lossy().into_owned();
        if !f.extension().is_some_and(|x| x == "rs") || name == "notes.rs" {
            continue;
        }
        let mut in_tests = false;
        for (i, line) in std::fs::read_to_string(&f).unwrap().lines().enumerate() {
            in_tests |= line.contains("#[cfg(test)]");
            if !in_tests && (line.contains("\"--target\"") || (name != "main.rs" && line.contains("wu_prefix"))) {
                bad.push(format!("{name}:{}: {}", i + 1, line.trim()));
            }
        }
    }
    assert!(bad.is_empty(), "the target grammar is written again outside src/notes.rs:\n{}", bad.join("\n"));
}

/// W13: every process keel spawns is built inside `no_git_env(..)`; ssh-keygen never reads a repository.
#[test]
fn every_keel_spawn_strips_gits_env() {
    let bad = raw_spawns(&Path::new(env!("CARGO_MANIFEST_DIR")).join("src"), &["ssh-keygen"]);
    assert!(bad.is_empty(), "spawn through no_git_env:\n{}", bad.join("\n"));
}

/// W13: the test-side copy of the strip list equals keel's (a binary crate cannot be imported).
#[test]
fn the_test_strip_list_equals_keels() {
    let src = std::fs::read_to_string(Path::new(env!("CARGO_MANIFEST_DIR")).join("src/main.rs")).unwrap();
    let start = src.find("const GIT_LOCAL_ENV").unwrap();
    let body = &src[start..start + src[start..].find("];").unwrap()];
    let keels: Vec<&str> = body.split('"').skip(1).step_by(2).collect();
    assert_eq!(keels, common::GIT_LOCAL_ENV);
    let start = src.find("const GIT_HOOK_ENV").unwrap();
    let body = &src[start..start + src[start..].find("];").unwrap()];
    let keels: Vec<&str> = body.split('"').skip(1).step_by(2).collect();
    assert_eq!(keels, common::GIT_HOOK_ENV);
}

// ── E-TESTOPT.W1: the tests run the real git ────────────────────────────────────────────────────

/// The inherited PATHs this machine can hand a test run: the session's, and each developer-tools git
/// first (a Mac with the Command Line Tools or Xcode selected, or both installed).
fn inherited_paths() -> Vec<String> {
    let inherited = common::inherited_path();
    let devs = ["/Library/Developer/CommandLineTools/usr/bin", "/Applications/Xcode.app/Contents/Developer/usr/bin"];
    let firsts = devs.iter().filter(|d| Path::new(d).join("git").is_file()).map(|d| format!("{d}:{inherited}"));
    std::iter::once(inherited.clone()).chain(firsts).collect()
}

/// `git <a>` exactly as a test child runs it: by name, on `path`.
fn git_on(path: &str, d: &Path, a: &[&str]) -> Output {
    cmd("git").args(a).current_dir(d).env("PATH", path).output().unwrap()
}

/// What a test child runs, on the test PATH built from each inherited PATH this machine can have: its
/// `git --exec-path` is the one the inherited PATH's git reports (that git's own installation, not
/// another's prefix a git started outside its install falls back to: round 1's blocker), a local push
/// runs that installation's receive-pack, stderr stays silent (no launcher cache error), and on macOS
/// the git found is never the xcrun launcher. The shared PATH, one with keel's directory first, and
/// one a test makes up all hold.
#[test]
fn a_test_child_runs_its_gits_own_installation_not_the_launcher() {
    let d = TempDir::new().unwrap();
    let keel_dir = Path::new(env!("CARGO_BIN_EXE_keel")).parent().unwrap();
    for inherited in inherited_paths() {
        let own = git_on(&inherited, d.path(), &["--exec-path"]);
        assert!(own.status.success(), "{}", text(&own));
        let own = String::from_utf8(own.stdout).unwrap();
        let shared = common::test_path_for(&inherited);
        let paths = [shared.clone(), common::test_path(&shared, Some(keel_dir)), common::test_path("/usr/bin:/bin", common::git_dir(&inherited).as_deref())];
        for path in paths {
            let o = git_on(&path, d.path(), &["--exec-path"]);
            let at = format!("inherited {inherited}\ntest PATH {path}");
            assert_eq!(String::from_utf8_lossy(&o.stdout), own, "{at}");
            assert!(o.status.success() && o.stderr.is_empty(), "{at}: {}", text(&o));
            if cfg!(target_os = "macos") {
                let found = cmd("sh").args(["-c", "command -v git"]).env("PATH", &path).output().unwrap();
                assert_ne!(String::from_utf8_lossy(&found.stdout).trim(), "/usr/bin/git", "the xcrun launcher on {path}");
            }
        }
        let r = TempDir::new().unwrap();
        let (bare, work) = (r.path().join("bare.git"), r.path().join("work"));
        for a in [vec!["init", "-q", "--bare", bare.to_str().unwrap()], vec!["init", "-q", work.to_str().unwrap()]] {
            assert!(git_on(&shared, r.path(), &a).status.success());
        }
        let commit = ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "c"];
        assert!(git_on(&shared, &work, &commit).status.success());
        let push = git_on(&shared, &work, &["push", "-q", bare.to_str().unwrap(), "HEAD:refs/heads/main"]);
        assert!(push.status.success() && push.stderr.is_empty(), "inherited {inherited}: {}", text(&push));
    }
}

/// A scratch `<root>/<on_path>/git` whose `--exec-path` prints `exec_path` and exits `code`, the files
/// under `root` an install layout holds, and a PATH that finds that git first.
fn fake_git(root: &Path, on_path: &str, exec_path: &str, code: i32, files: &[&str]) -> String {
    use std::os::unix::fs::PermissionsExt;
    for f in files {
        let f = root.join(f);
        std::fs::create_dir_all(f.parent().unwrap()).unwrap();
        std::fs::write(f, "").unwrap();
    }
    let bin = root.join(on_path);
    std::fs::create_dir_all(&bin).unwrap();
    std::fs::write(bin.join("git"), format!("#!/bin/sh\necho '{exec_path}'\nexit {code}\n")).unwrap();
    std::fs::set_permissions(bin.join("git"), std::fs::Permissions::from_mode(0o755)).unwrap();
    format!("{}:/bin", bin.display())
}

fn tree(d: &Path) -> Vec<std::path::PathBuf> {
    let mut all = vec![];
    for e in std::fs::read_dir(d).unwrap() {
        let p = e.unwrap().path();
        if p.is_dir() {
            all.extend(tree(&p));
        }
        all.push(p);
    }
    all.sort();
    all
}

/// The resolver against the PATH's git: the test PATH puts that git's exec-path first when it holds a
/// `git`, writing nothing, and is the inherited PATH unchanged when there is no git, the git fails, or
/// its exec-path is empty, relative or holds no `git`.
#[test]
fn the_git_core_directory_goes_first_or_the_path_is_left_alone() {
    let d = TempDir::new().unwrap();
    let r = d.path().canonicalize().unwrap();
    let core = r.join("dev/libexec/git-core");
    let path = fake_git(&r, "launcher", core.to_str().unwrap(), 0, &["dev/bin/git", "dev/libexec/git-core/git"]);
    let before = tree(&r);
    assert_eq!(common::git_dir(&path), Some(core.clone()));
    assert_eq!(common::test_path_for(&path), format!("{}:{path}", core.display()));
    assert_eq!(tree(&r), before, "the resolver writes nothing");

    let cases: [(&str, &str, i32, &[&str]); 4] = [
        ("a git that fails", "dev/libexec/git-core", 1, &["dev/libexec/git-core/git"]),
        ("an exec-path with no git", "dev/libexec/git-core", 0, &["dev/bin/git"]),
        ("a relative exec-path", "relative", 0, &["libexec/git-core/git"]),
        ("an empty exec-path", "empty", 0, &[]),
    ];
    for (what, exec, code, files) in cases {
        let d = TempDir::new().unwrap();
        let r = d.path().canonicalize().unwrap();
        let exec = match exec {
            "relative" => "libexec/git-core".to_string(),
            "empty" => String::new(),
            e => r.join(e).display().to_string(),
        };
        let path = fake_git(&r, "launcher", &exec, code, files);
        assert_eq!(common::git_dir(&path), None, "{what}");
        assert_eq!(common::test_path_for(&path), path, "{what}");
    }
    assert_eq!(common::git_dir(r.to_str().unwrap()), None, "no git on PATH");
    assert_eq!(common::test_path_for(""), "", "an empty PATH");
}

/// Unit: which exec-paths are a git-core directory to put first, for each install layout.
#[test]
fn a_git_core_directory_is_an_absolute_exec_path_holding_git() {
    let layouts: [(&str, &[&str], Option<&str>); 8] = [
        (
            "/Applications/Xcode.app/Contents/Developer/usr/libexec/git-core\n",
            &["/Applications/Xcode.app/Contents/Developer/usr/libexec/git-core/git"],
            Some("/Applications/Xcode.app/Contents/Developer/usr/libexec/git-core"),
        ),
        (
            "/Library/Developer/CommandLineTools/usr/libexec/git-core",
            &["/Library/Developer/CommandLineTools/usr/libexec/git-core/git"],
            Some("/Library/Developer/CommandLineTools/usr/libexec/git-core"),
        ),
        (
            "/opt/homebrew/Cellar/git/2.51.0/libexec/git-core",
            &["/opt/homebrew/Cellar/git/2.51.0/libexec/git-core/git"],
            Some("/opt/homebrew/Cellar/git/2.51.0/libexec/git-core"),
        ),
        ("/usr/lib/git-core", &["/usr/lib/git-core/git"], Some("/usr/lib/git-core")),
        ("/usr/libexec/git-core", &["/usr/libexec/git-core/git"], Some("/usr/libexec/git-core")),
        ("/opt/git/libexec/git-core", &["/opt/git/bin/git"], None),
        ("", &["/git"], None),
        ("libexec/git-core", &["libexec/git-core/git"], None),
    ];
    for (exec, files, want) in layouts {
        let got = common::git_core(exec, |p| files.iter().any(|f| Path::new(f) == p));
        assert_eq!(got.as_deref(), want.map(Path::new), "{exec:?}");
    }
}

/// Unit: the test PATH puts its directory first, and is the inherited PATH unchanged without one.
#[test]
fn the_test_path_puts_the_git_directory_first_or_nothing() {
    let dir = Path::new("/t/real-git");
    assert_eq!(common::test_path("/usr/bin:/bin", Some(dir)), "/t/real-git:/usr/bin:/bin");
    assert_eq!(common::test_path("/usr/bin:/bin", None), "/usr/bin:/bin");
    assert_eq!(common::test_path("", Some(dir)), "/t/real-git", "no empty entry, which would mean the current directory");
    assert_eq!(common::test_path("", None), "");
    let files = ["/b/git", "/c/git"];
    let is = |p: &Path| files.iter().any(|f| Path::new(f) == p);
    assert_eq!(common::on_path("/a::/b:/c", "git", is).as_deref(), Some(Path::new("/b/git")));
    assert_eq!(common::on_path("/a:", "git", is), None);
}

/// No test reads the process PATH, sets a PATH of literal or formatted text, or spawns past
/// `common::cmd` through a bare `no_git_env`: each PATH comes from `tests/common`, so
/// every child a test starts runs the same git (W1). A literal goes through `common::real_git_first`, a
/// directory in front through `common::path_with`. A PATH passed in a variable is not traced.
#[test]
fn every_test_path_comes_from_common() {
    fn scan(dir: &Path, bad: &mut Vec<String>) {
        let needles = [
            ["env::var", "(\"PATH\")"].concat(),
            ["var_os", "(\"PATH\")"].concat(),
            ["env!", "(\"PATH\")"].concat(),
            ["\"PATH\"", ", \""].concat(),
            ["\"PATH\"", ", format!("].concat(),
            ["no_git_env(", "Command"].concat(),
            ["no_git_env(", "std::process::Command"].concat(),
        ];
        for e in std::fs::read_dir(dir).unwrap() {
            let f = e.unwrap().path();
            if f.is_dir() && !f.ends_with("common") {
                scan(&f, bad);
            } else if f.extension().is_some_and(|x| x == "rs") {
                for (i, line) in std::fs::read_to_string(&f).unwrap().lines().enumerate() {
                    if needles.iter().any(|n| line.contains(n.as_str())) {
                        bad.push(format!("{}:{}: {}", f.display(), i + 1, line.trim()));
                    }
                }
            }
        }
    }
    let mut bad = vec![];
    scan(&Path::new(env!("CARGO_MANIFEST_DIR")).join("tests"), &mut bad);
    assert!(bad.is_empty(), "build the PATH with common::path, path_with or real_git_first, and spawn with common::cmd:\n{}", bad.join("\n"));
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

// ── E-APPCHECK.W2: stages side by side, each cached by the paths it reads ──────────────────────

/// A repo whose check has two stages: `rust` on everything but app/, `app` on app/ and docs/,
/// each appending its name to runs.log (ignored) and sleeping `secs`.
fn staged_repo(secs: &str, extra: &str) -> TempDir {
    let d = repo(false);
    let p = d.path();
    std::fs::create_dir_all(p.join(".keel")).unwrap();
    for f in ["src/a.rs", "app/a.ts", "docs/a.html"] {
        std::fs::create_dir_all(p.join(f).parent().unwrap()).unwrap();
        std::fs::write(p.join(f), "1\n").unwrap();
    }
    std::fs::write(p.join(".gitignore"), "runs.log\n").unwrap();
    std::fs::write(
        p.join(".keel/config.toml"),
        format!(
            "code_paths = [\"src/\", \"app/\"]\n[check]\nlint = \"true\"\n\
             [[check.stage]]\nname = \"rust\"\nrun = \"echo rust >> runs.log; sleep {secs}\"\npaths = [\":(exclude)app/\"]\n\
             [[check.stage]]\nname = \"app\"\nrun = \"echo app >> runs.log; sleep {secs}\"\npaths = [\"app/\", \"docs/\"]\n{extra}\
             [branches]\nmain = \"main\"\n[docs]\nroot = \"docs/\"\n"
        ),
    )
    .unwrap();
    git(p, &["add", "-A"]);
    git(p, &["commit", "-qm", "init", "--no-verify"]);
    d
}

fn ran(p: &Path) -> Vec<String> {
    let v = std::fs::read_to_string(p.join("runs.log")).unwrap_or_default().lines().map(String::from).collect();
    let _ = std::fs::remove_file(p.join("runs.log"));
    v
}

#[test]
fn two_stages_run_side_by_side_and_print_their_times() {
    let d = staged_repo("2", "");
    let p = d.path();
    let t = std::time::Instant::now();
    let o = keel(p, &["check"]);
    let took = t.elapsed().as_secs_f64();
    assert!(o.status.success(), "{}", text(&o));
    assert!(took < 3.5, "two 2 s stages took {took:.1} s: not side by side");
    for l in ["check lint: green", "check rust: green 2.", "check app: green 2.", "check green - cached"] {
        assert!(text(&o).contains(l), "{l} missing:\n{}", text(&o));
    }
}

#[test]
fn each_stage_reruns_only_when_its_paths_change() {
    let d = staged_repo("0", "");
    let p = d.path();
    assert!(keel(p, &["check"]).status.success());
    let mut both = ran(p);
    both.sort();
    assert_eq!(both, ["app", "rust"]);
    let o = keel(p, &["check"]);
    assert!(text(&o).contains("check skipped - tree unchanged"), "{}", text(&o));
    assert!(ran(p).is_empty());

    std::fs::write(p.join("app/a.ts"), "2\n").unwrap();
    assert!(keel(p, &["check"]).status.success());
    assert_eq!(ran(p), ["app"], "an app-only change reruns only the app stage");

    std::fs::write(p.join("src/a.rs"), "2\n").unwrap();
    assert!(keel(p, &["check"]).status.success());
    assert_eq!(ran(p), ["rust"], "a src change reruns only the rust stage");

    // The config file is in every key: editing it reruns both.
    let c = std::fs::read_to_string(p.join(".keel/config.toml")).unwrap();
    std::fs::write(p.join(".keel/config.toml"), format!("{c}# edited\n")).unwrap();
    assert!(keel(p, &["check"]).status.success());
    assert_eq!(ran(p).len(), 2);
}

#[test]
fn a_check_keys_its_stages_from_its_own_temp_index_never_another_runs() {
    // Another keel check on the same git dir (a second worktree shares it) holds its temp index
    // while this one runs. Stand in for it with a directory at the old fixed name, which this run
    // can neither delete nor use: a run that shared one fixed path went red ("match no file").
    let d = staged_repo("0", "");
    let p = d.path();
    let gd = p.join(".git");
    let held = gd.join("keel-tmp-index");
    std::fs::create_dir_all(held.join("other-run")).unwrap();
    let o = keel(p, &["check"]);
    assert!(o.status.success(), "{}", text(&o));
    let mut both = ran(p);
    both.sort();
    assert_eq!(both, ["app", "rust"]);
    assert!(held.join("other-run").is_dir(), "another run's file is left alone");
    let left: Vec<_> = std::fs::read_dir(&gd)
        .unwrap()
        .filter_map(|e| e.ok())
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|n| n.starts_with("keel-tmp-index."))
        .collect();
    assert!(left.is_empty(), "this run removes its own temp index: {left:?}");
}

#[test]
fn a_check_sweeps_a_killed_runs_stale_temp_index_and_keeps_a_live_runs() {
    // A run killed mid-key (SIGKILL, Ctrl-C) leaves its keel-tmp-index.<pid>.<nanos>; the next
    // check removes one older than an hour and leaves a fresh one, which a live run may hold.
    let d = staged_repo("0", "");
    let p = d.path();
    let gd = p.join(".git");
    let stale = gd.join("keel-tmp-index.1.1");
    let live = gd.join("keel-tmp-index.2.2");
    std::fs::write(&stale, "x").unwrap();
    std::fs::write(&live, "x").unwrap();
    let old = std::time::SystemTime::now() - std::time::Duration::from_secs(2 * 3600);
    std::fs::File::options().write(true).open(&stale).unwrap().set_modified(old).unwrap();
    let o = keel(p, &["check"]);
    assert!(o.status.success(), "{}", text(&o));
    assert!(!stale.exists(), "a killed run's stale temp index is swept");
    assert!(live.exists(), "a fresh temp index, perhaps a live run's, is kept");
}

#[test]
fn a_docs_only_change_reruns_no_path_scoped_stage_but_a_stage_without_paths_reruns() {
    // docs/ belongs to app here, so use a stage set where docs/ is outside every path list.
    let d = staged_repo("0", "[[check.stage]]\nname = \"all\"\nrun = \"echo all >> runs.log\"\n");
    let p = d.path();
    let c = std::fs::read_to_string(p.join(".keel/config.toml")).unwrap();
    std::fs::write(p.join(".keel/config.toml"), c.replace("[\"app/\", \"docs/\"]", "[\"app/\"]").replace(":(exclude)app/", "src/")).unwrap();
    assert!(keel(p, &["check"]).status.success());
    ran(p);
    std::fs::write(p.join("docs/a.html"), "2\n").unwrap();
    let o = keel(p, &["check"]);
    assert!(o.status.success(), "{}", text(&o));
    assert_eq!(ran(p), ["all"], "{}", text(&o));
    assert!(text(&o).contains("check rust: skipped - its paths unchanged"), "{}", text(&o));
}

#[test]
fn a_red_stage_names_itself_and_is_not_cached_while_the_green_one_is() {
    let d = staged_repo("0", "");
    let p = d.path();
    let c = std::fs::read_to_string(p.join(".keel/config.toml")).unwrap();
    std::fs::write(p.join(".keel/config.toml"), c.replace("echo app >> runs.log; sleep 0", "echo app >> runs.log; echo boom; exit 3")).unwrap();
    let o = keel(p, &["check"]);
    assert_eq!(o.status.code(), Some(1), "{}", text(&o));
    assert!(text(&o).contains("check app: RED") && text(&o).contains("boom") && text(&o).contains("check red - app"), "{}", text(&o));
    ran(p);
    assert_eq!(keel(p, &["check"]).status.code(), Some(1));
    assert_eq!(ran(p), ["app"], "the green rust stage stays cached");
}

#[test]
fn a_stage_past_its_budget_warns_and_stays_green() {
    let d = staged_repo("0", "");
    let p = d.path();
    let c = std::fs::read_to_string(p.join(".keel/config.toml")).unwrap();
    std::fs::write(p.join(".keel/config.toml"), c.replace("sleep 0\"\npaths = [\"app/\"", "sleep 1.2\"\nbudget = \"500ms\"\npaths = [\"app/\"")).unwrap();
    let o = keel(p, &["check"]);
    assert!(o.status.success(), "{}", text(&o));
    assert!(text(&o).contains("check app: warning - 1."), "{}", text(&o));
    assert!(text(&o).contains("past its 0.5 s budget"), "{}", text(&o));
}

#[test]
fn a_stage_whose_paths_match_no_file_is_red() {
    let d = staged_repo("0", "");
    let p = d.path();
    let c = std::fs::read_to_string(p.join(".keel/config.toml")).unwrap();
    std::fs::write(p.join(".keel/config.toml"), c.replace("[\"app/\", \"docs/\"]", "[\"ap/\"]")).unwrap();
    let o = keel(p, &["check"]);
    assert_eq!(o.status.code(), Some(1), "{}", text(&o));
    assert!(text(&o).contains("check app: RED - its paths [\"ap/\"] match no file"), "{}", text(&o));
}

#[test]
fn an_epic_preflight_keys_every_stage_on_the_whole_tree() {
    let d = staged_repo("0", "");
    let p = d.path();
    git(p, &["checkout", "-qb", "epic/x"]);
    std::fs::write(p.join("app/a.ts"), "2\n").unwrap();
    git(p, &["commit", "-qam", "app", "--no-verify"]);
    assert!(keel(p, &["check"]).status.success());
    ran(p);
    // An app-only change: the scoped check reruns only the app stage.
    std::fs::write(p.join("app/a.ts"), "3\n").unwrap();
    git(p, &["commit", "-qam", "app 3", "--no-verify"]);
    assert!(keel(p, &["check"]).status.success());
    assert_eq!(ran(p), ["app"]);
    // The epic's preflight ignores path lists: both stages run on the whole-tree key.
    let o = keel(p, &["preflight", "epic", "epic/x"]);
    let mut both = ran(p);
    both.sort();
    assert_eq!(both, ["app", "rust"], "{}", text(&o));
}

#[test]
fn an_old_lint_and_test_config_still_runs_as_one_stage_and_caches() {
    let d = repo(true);
    let p = d.path();
    let o = keel(p, &["check"]);
    assert!(o.status.success() && text(&o).contains("check test: green"), "{}", text(&o));
    assert!(text(&keel(p, &["check"])).contains("check skipped - tree unchanged since last green"));
    assert_eq!(runs(p), 1);
}

#[test]
fn with_both_test_and_stages_the_stages_run_and_test_is_left_for_older_keel() {
    let d = staged_repo("0", "");
    let p = d.path();
    let c = std::fs::read_to_string(p.join(".keel/config.toml")).unwrap();
    std::fs::write(p.join(".keel/config.toml"), c.replace("lint = \"true\"\n", "lint = \"true\"\ntest = \"echo serial >> runs.log\"\n")).unwrap();
    let o = keel(p, &["check"]);
    assert!(o.status.success() && text(&o).contains("[check] test is the fallback for older keel, not run here"), "{}", text(&o));
    let mut r = ran(p);
    r.sort();
    assert_eq!(r, ["app", "rust"], "{}", text(&o));
}

/// W2 review: a keel built before the stages writes its cache as the file <git dir>/keel-check-green.
/// A stage-era check must leave that name alone, so an older keel's check keeps working beside it.
#[test]
fn a_stage_check_leaves_the_older_keels_cache_file_writable_and_untouched() {
    let d = staged_repo("0", "");
    let p = d.path();
    let gd = String::from_utf8(run("git", p, &["rev-parse", "--absolute-git-dir"]).stdout).unwrap();
    let old = Path::new(gd.trim()).join("keel-check-green");
    assert!(keel(p, &["check"]).status.success());
    // the older keel's writer: std::fs::write(<git dir>/keel-check-green, key)
    std::fs::write(&old, "older keel's key").expect("an older keel can no longer write its cache");
    std::fs::write(p.join("src/a.rs"), "3\n").unwrap();
    assert!(keel(p, &["check"]).status.success());
    assert_eq!(std::fs::read_to_string(&old).unwrap(), "older keel's key", "the stage check touched the older keel's cache");
}

/// W2 review: a stage's stdout and stderr go to one spool file (their order kept) and stream out whole
/// when it ends - a large output passes through in full and the spool is gone after.
#[test]
fn a_stage_output_keeps_its_stdout_stderr_order_streams_in_full_and_leaves_no_spool() {
    let d = staged_repo("0", "");
    let p = d.path();
    let c = std::fs::read_to_string(p.join(".keel/config.toml")).unwrap();
    let big = "echo app >> runs.log; echo first; echo second >&2; echo third; yes 0123456789abcdef | head -n 400000; echo last >&2";
    std::fs::write(p.join(".keel/config.toml"), c.replace("echo app >> runs.log; sleep 0", big)).unwrap();
    let o = keel(p, &["check"]);
    assert!(o.status.success(), "{}", String::from_utf8_lossy(&o.stderr));
    let t = String::from_utf8_lossy(&o.stdout);
    let at = |s: &str| t.find(s).unwrap_or_else(|| panic!("{s} missing"));
    assert!(at("── check app output ──") < at("first\nsecond\nthird\n"), "stdout and stderr lost their order");
    assert_eq!(t.matches("0123456789abcdef\n").count(), 400_000, "the output did not stream in full");
    assert!(at("0123456789abcdef") < at("last\n") && at("last\n") < at("check app: green"));
    let gd = String::from_utf8(run("git", p, &["rev-parse", "--absolute-git-dir"]).stdout).unwrap();
    let spools: Vec<_> = std::fs::read_dir(Path::new(gd.trim()).join("keel-check-cache"))
        .unwrap()
        .filter_map(|e| e.ok())
        .filter(|e| e.file_name().to_string_lossy().ends_with(".out"))
        .collect();
    assert!(spools.is_empty(), "a spool file was left behind");
}

/// E-WTCOPY.W1: a PATH `cp` shim in `dir`. "vscode" refuses any copy whose source is or holds a
/// `.vscode` path (a sandbox that will not create one); "none" refuses every recursive copy (no
/// copy-on-write at all); "gnu" acts as GNU cp with no reflink; "real" passes every call. Anything else goes to the real cp.
pub(crate) fn cp_shim(dir: &Path, kind: &str) -> String {
    std::fs::create_dir_all(dir).unwrap();
    let real = String::from_utf8(cmd("sh").args(["-c", "command -v cp"]).output().unwrap().stdout).unwrap();
    let test = match kind {
        "vscode" => "for a in \"$@\"; do case \"$a\" in */.vscode|*/.vscode/*) exit 1;; -*) ;; *) [ ! -d \"$a\" ] || [ -z \"$(find \"$a\" -name .vscode | head -n 1)\" ] || exit 1;; esac; done",
        // GNU coreutils on a file system with no reflink: --reflink=always fails, and -c is
        // --preserve=context, so `cp -c -pR` makes a full deep copy (epic review round 1).
        "gnu" => "for a in \"$@\"; do case \"$a\" in --reflink=always) exit 1;; esac; done; for a in \"$@\"; do shift; [ \"$a\" = -c ] || set -- \"$@\" \"$a\"; done",
        "real" => ":",
        _ => "for a in \"$@\"; do case \"$a\" in -*R*) exit 1;; esac; done",
    };
    if kind == "gnu" {
        let u = dir.join("uname");
        std::fs::write(
            &u,
            "#!/bin/sh
echo Linux
",
        )
        .unwrap();
        std::fs::set_permissions(&u, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
    }
    let p = dir.join("cp");
    std::fs::write(&p, format!("#!/bin/sh\n{test}\nexec {} \"$@\"\n", real.trim())).unwrap();
    std::fs::set_permissions(&p, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
    common::path_with(dir)
}

/// The files under `d` (relative, sorted) with their bytes and mtimes, directories excluded.
pub(crate) fn files_of(d: &Path) -> Vec<(String, Vec<u8>, std::time::SystemTime)> {
    fn walk(root: &Path, d: &Path, out: &mut Vec<(String, Vec<u8>, std::time::SystemTime)>) {
        for e in std::fs::read_dir(d).unwrap() {
            let p = e.unwrap().path();
            if p.is_dir() {
                walk(root, &p, out);
            } else {
                let m = std::fs::metadata(&p).unwrap().modified().unwrap();
                out.push((p.strip_prefix(root).unwrap().to_string_lossy().into_owned(), std::fs::read(&p).unwrap(), m));
            }
        }
    }
    let mut out = vec![];
    walk(d, d, &mut out);
    out.sort_by(|a, b| a.0.cmp(&b.0));
    out
}

/// No `*.keel-copy.*` temp anywhere under `d`.
fn no_temp(d: &Path) -> bool {
    String::from_utf8(cmd("find").arg(d).args(["-name", "*.keel-copy.*"]).output().unwrap().stdout).unwrap().is_empty()
}

/// A repo with hooks installed whose .gitworktreecopy lists `list`, holding cache/ (nested files, one
/// with an old mtime, a pkg/.vscode folder), keep/ and secret.env.
fn copy_repo(list: &str) -> TempDir {
    let d = repo(true);
    let p = d.path();
    std::fs::write(p.join(".gitworktreecopy"), list).unwrap();
    std::fs::write(p.join("secret.env"), "TOKEN=abc").unwrap();
    std::fs::create_dir_all(p.join("cache/deep/er")).unwrap();
    std::fs::create_dir_all(p.join("cache/pkg/.vscode")).unwrap();
    std::fs::write(p.join("cache/top.bin"), "top").unwrap();
    std::fs::write(p.join("cache/deep/er/old.o"), "old").unwrap();
    std::fs::write(p.join("cache/pkg/index.js"), "js").unwrap();
    std::fs::write(p.join("cache/pkg/.vscode/launch.json"), "{}").unwrap();
    std::fs::write(p.join("cache/.hidden"), "h").unwrap();
    assert!(cmd("touch").args(["-t", "200001010000"]).arg(p.join("cache/deep/er/old.o")).status().unwrap().success());
    std::fs::write(p.join("a"), "a").unwrap();
    std::fs::write(p.join(".gitignore"), "runs.log\ncache/\nsecret.env\n").unwrap();
    git(p, &["add", "a", ".gitignore"]);
    git(p, &["commit", "-qm", "base"]);
    assert!(keel(p, &["hooks", "install"]).status.success());
    d
}

/// `git worktree add` of a sibling `name` under `path` (PATH with keel, or the given one).
fn add_workfiles_of(p: &Path, w: &Path, path: Option<&str>) -> Output {
    let path = path.map(String::from).unwrap_or_else(path_with_keel);
    cmd("git").args(["worktree", "add", "-q", "-b"]).arg(w.file_name().unwrap()).arg(w).current_dir(p).env("PATH", path).output().unwrap()
}

/// The main's cache/ as a clone must hold it: the same files and mtimes, no .vscode.
fn cache_without_vscode(p: &Path) -> Vec<(String, Vec<u8>, std::time::SystemTime)> {
    files_of(&p.join("cache")).into_iter().filter(|(n, _, _)| !n.contains(".vscode")).collect()
}

#[test]
fn a_listed_directory_is_cloned_whole_without_vscode_with_or_without_a_trailing_slash() {
    for list in ["cache\nsecret.env\n", "# c\ncache/\nsecret.env\n"] {
        let d = copy_repo(list);
        let w = TempDir::new().unwrap();
        let wt = w.path().join("wt");
        let o = add_workfiles_of(d.path(), &wt, None);
        assert!(o.status.success(), "{}", text(&o));
        assert_eq!(files_of(&wt.join("cache")), cache_without_vscode(d.path()), "{list}");
        assert!(!wt.join("cache/pkg/.vscode").exists());
        assert!(d.path().join("cache/pkg/.vscode/launch.json").exists(), "the main's .vscode is untouched");
        assert_eq!(std::fs::read_to_string(wt.join("secret.env")).unwrap(), "TOKEN=abc");
        assert!(text(&o).contains("keel post-checkout: cache cloned\n"), "{}", text(&o));
        assert!(no_temp(w.path()));
    }
}

#[test]
fn a_refused_vscode_file_falls_back_to_a_clone_that_leaves_vscode_out() {
    let d = copy_repo("cache\nsecret.env\n");
    let w = TempDir::new().unwrap();
    let wt = w.path().join("wt");
    let path = cp_shim(&w.path().join("shim"), "vscode");
    let o = add_workfiles_of(d.path(), &wt, Some(&path));
    assert!(o.status.success(), "{}", text(&o));
    assert!(text(&o).contains("keel post-checkout: cache cloned without .vscode (the whole clone was refused)"), "{}", text(&o));
    assert_eq!(files_of(&wt.join("cache")), cache_without_vscode(d.path()));
    assert!(!wt.join("cache/pkg/.vscode").exists());
    assert!(no_temp(w.path()));
}

#[test]
fn a_directory_that_cannot_be_cloned_is_skipped_with_one_line_and_no_temp() {
    let d = copy_repo("cache\nsecret.env\n");
    let w = TempDir::new().unwrap();
    let wt = w.path().join("wt");
    let path = cp_shim(&w.path().join("shim"), "none");
    let o = add_workfiles_of(d.path(), &wt, Some(&path));
    assert!(o.status.success(), "{}", text(&o));
    let lines: Vec<String> = text(&o).lines().filter(|l| l.contains("keel post-checkout")).map(String::from).collect();
    assert_eq!(lines, ["keel post-checkout: cache not cloned (no copy-on-write here); skipped"]);
    assert!(!wt.join("cache").exists());
    assert_eq!(std::fs::read_to_string(wt.join("secret.env")).unwrap(), "TOKEN=abc", "files still copy");
    assert!(no_temp(w.path()));
}

/// Epic review round 1 (src/main.rs clone()): off macOS, a cp that refuses reflink is never asked for
/// `cp -c`, which GNU cp reads as --preserve=context and answers with a full deep copy: the directory
/// is skipped, never copied.
#[test]
fn off_macos_a_refused_reflink_skips_the_directory_and_never_deep_copies() {
    let d = copy_repo("cache\nsecret.env\n");
    let w = TempDir::new().unwrap();
    let wt = w.path().join("wt");
    let path = cp_shim(&w.path().join("shim"), "gnu");
    let o = add_workfiles_of(d.path(), &wt, Some(&path));
    assert!(o.status.success(), "{}", text(&o));
    let lines: Vec<String> = text(&o).lines().filter(|l| l.contains("keel post-checkout")).map(String::from).collect();
    assert_eq!(lines, ["keel post-checkout: cache not cloned (no copy-on-write here); skipped"]);
    assert!(!wt.join("cache").exists(), "a full copy was made");
    assert_eq!(std::fs::read_to_string(wt.join("secret.env")).unwrap(), "TOKEN=abc", "files still copy");
    assert!(no_temp(w.path()));
}

/// Epic review round 1 nit (src/main.rs): a whole clone whose .vscode folders cannot be removed falls
/// back to the bare clone, never to "no copy-on-write here".
#[test]
fn a_whole_clone_whose_vscode_cannot_be_removed_falls_back_to_the_bare_clone() {
    let d = copy_repo("cache\n");
    let w = TempDir::new().unwrap();
    let wt = w.path().join("wt");
    let shim = w.path().join("shim");
    let path = cp_shim(&shim, "real");
    let real = String::from_utf8(cmd("sh").args(["-c", "command -v rm"]).output().unwrap().stdout).unwrap();
    let rm = shim.join("rm");
    std::fs::write(&rm, format!("#!/bin/sh\nfor a in \"$@\"; do case \"$a\" in */.vscode) exit 1;; esac; done\nexec {} \"$@\"\n", real.trim())).unwrap();
    std::fs::set_permissions(&rm, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
    let o = add_workfiles_of(d.path(), &wt, Some(&path));
    assert!(o.status.success(), "{}", text(&o));
    assert!(text(&o).contains("keel post-checkout: cache cloned without .vscode (the whole clone was refused)\n"), "{}", text(&o));
    assert_eq!(files_of(&wt.join("cache")), cache_without_vscode(d.path()));
    assert!(no_temp(w.path()));
}

#[test]
fn a_listed_directory_already_in_the_worktree_is_left_alone() {
    let d = copy_repo("cache\n");
    let p = d.path();
    // cache/ committed on a branch, so the new worktree checks it out before the hook runs
    std::fs::write(p.join(".gitignore"), "runs.log\nsecret.env\ncache/*\n!cache/mine.txt\n").unwrap();
    std::fs::write(p.join("cache/mine.txt"), "mine").unwrap();
    git(p, &["add", ".gitignore", "cache/mine.txt"]);
    git(p, &["-c", "core.hooksPath=/dev/null", "commit", "-qm", "mine"]);
    let w = TempDir::new().unwrap();
    let wt = w.path().join("wt");
    let o = add_workfiles_of(p, &wt, None);
    assert!(o.status.success(), "{}", text(&o));
    assert_eq!(files_of(&wt.join("cache")).into_iter().map(|t| t.0).collect::<Vec<_>>(), ["mine.txt"]);
    assert!(!text(&o).contains("keel post-checkout"), "{}", text(&o));
}
