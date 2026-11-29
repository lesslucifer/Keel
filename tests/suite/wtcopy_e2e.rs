//! E-WTCOPY e2e: a new worktree starts warm. A scratch repo with a one-file crate and a stand-in
//! app/node_modules lists both folders in .gitworktreecopy; a worktree made after keel hooks install
//! has both, with the main's files and mtimes and no .vscode, and builds on the cloned target/; one
//! made where no clone is possible has neither and builds from cold. No network.

compiled!();

use std::path::Path;
use std::process::Output;
use tempfile::TempDir;

use crate::cli::{cp_shim, files_of};
use crate::common;

fn keel_path() -> String {
    common::path_with(Path::new(env!("CARGO_BIN_EXE_keel")).parent().unwrap())
}

fn run(prog: &str, d: &Path, a: &[&str], path: &str) -> Output {
    common::cmd(prog).args(a).current_dir(d).env("PATH", path).env_remove("CARGO_TARGET_DIR").output().unwrap()
}

fn ok(o: Output) -> String {
    let t = format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr));
    assert!(o.status.success(), "{t}");
    t
}

#[test]
fn epic_e2e_a_new_worktree_starts_with_target_and_node_modules_cloned() {
    let d = TempDir::new().unwrap();
    let base = d.path().canonicalize().unwrap();
    let main = base.join("main");
    let p = keel_path();
    std::fs::create_dir_all(main.join("src")).unwrap();
    std::fs::create_dir_all(main.join("app/node_modules/pkg/.vscode")).unwrap();
    std::fs::write(main.join("Cargo.toml"), "[package]\nname = \"warm\"\nversion = \"0.1.0\"\nedition = \"2021\"\n").unwrap();
    std::fs::write(main.join("src/main.rs"), "fn main() { println!(\"warm\"); }\n").unwrap();
    std::fs::write(main.join("app/node_modules/pkg/index.js"), "module.exports = 1;\n").unwrap();
    std::fs::write(main.join("app/node_modules/pkg/.vscode/launch.json"), "{}").unwrap();
    std::fs::write(main.join("app/node_modules/.modules.yaml"), "x: 1\n").unwrap();
    std::fs::write(main.join("app/package.json"), "{}\n").unwrap();
    std::fs::write(main.join(".gitignore"), "/target/\napp/node_modules\nCargo.lock\n").unwrap();
    std::fs::write(main.join(".gitworktreecopy"), "# caches\ntarget\napp/node_modules\n").unwrap();
    ok(run("git", &main, &["init", "-q", "-b", "main"], &p));
    ok(run("git", &main, &["add", "."], &p));
    ok(run("git", &main, &["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "base"], &p));
    ok(run("cargo", &main, &["build", "--offline", "-q"], &p));
    ok(run(env!("CARGO_BIN_EXE_keel"), &main, &["hooks", "install"], &p));

    // warm: both folders cloned, .vscode left out, the build reuses the clone
    let out = ok(run("git", &main, &["worktree", "add", "-q", "-b", "warm", "../warm"], &p));
    let warm = base.join("warm");
    assert!(out.contains("keel post-checkout: target cloned") && out.contains("keel post-checkout: app/node_modules cloned"), "{out}");
    assert_eq!(files_of(&warm.join("target")), files_of(&main.join("target")));
    let nm: Vec<_> = files_of(&main.join("app/node_modules")).into_iter().filter(|f| !f.0.contains(".vscode")).collect();
    assert_eq!(files_of(&warm.join("app/node_modules")), nm);
    assert!(!warm.join("app/node_modules/pkg/.vscode").exists());
    ok(run("cargo", &warm, &["build", "--offline", "-q"], &p));
    assert!(warm.join("target/debug/warm").exists());
    assert_eq!(ok(run("git", &warm, &["status", "--porcelain"], &p)), "");

    // cold: no copy-on-write, neither folder, the build still succeeds from nothing
    let shim = cp_shim(&base.join("shim"), "none");
    let cold_path = format!("{}:{}", shim.split(':').next().unwrap(), p);
    let out = ok(run("git", &main, &["worktree", "add", "-q", "-b", "cold", "../cold"], &cold_path));
    let cold = base.join("cold");
    assert!(out.contains("keel post-checkout: target not cloned (no copy-on-write here); skipped"), "{out}");
    assert!(!cold.join("target").exists() && !cold.join("app/node_modules").exists());
    ok(run("cargo", &cold, &["build", "--offline", "-q"], &p));
    assert!(cold.join("target/debug/warm").exists());
}
