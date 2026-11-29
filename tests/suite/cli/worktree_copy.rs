//! Worktree copy: seeding from .gitworktreecopy and cloning listed directories (cp_shim and files_of stay in mod.rs for wtcopy_e2e).

compiled!();

use super::*;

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
