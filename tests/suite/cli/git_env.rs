//! Git env stripping: foreign GIT_DIRs, hook env, test spawns, git's own installation, test PATHs.

compiled!();

use super::*;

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

/// E-APPBUILD.W9: a test's child never inherits the caller's Keel variables. The owner's shell sets KEEL_HOME to the
/// installed app's folder; a keel under test that read it linked or ran an older folder, and `keel link` refused it.
/// Every inherited KEEL_* is removed on the command, and the child's own environment holds none (run under a caller
/// with KEEL_HOME set, as the owner's keel check is, the child would print it otherwise).
#[test]
fn a_test_spawn_inherits_no_keel_variable() {
    let c = common::cmd("env");
    let removed: Vec<String> = c.get_envs().filter(|(_, v)| v.is_none()).map(|(k, _)| k.to_string_lossy().into_owned()).collect();
    for (k, _) in std::env::vars_os() {
        let k = k.to_string_lossy().into_owned();
        if k.starts_with(common::KEEL_ENV_PREFIX) {
            assert!(removed.contains(&k), "{k} is inherited by a test's child");
        }
    }
    let mut c = c;
    let out = String::from_utf8(c.output().unwrap().stdout).unwrap();
    let leaked: Vec<&str> = out.lines().filter(|l| l.starts_with(common::KEEL_ENV_PREFIX)).collect();
    assert!(leaked.is_empty(), "a test's child sees {leaked:?}");
    let mut own = common::cmd("env");
    let out = String::from_utf8(own.env("KEEL_HOME", "/k").output().unwrap().stdout).unwrap();
    assert!(out.lines().any(|l| l == "KEEL_HOME=/k"), "a test still sets the Keel variables it owns");
}
