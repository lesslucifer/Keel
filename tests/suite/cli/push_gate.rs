//! E-PUSHGATE.W1: the push gate runs its stages one after the other, and each push proves a non-HEAD sha in
//! a scratch checkout of its own that a killed push never leaves behind.

compiled!();

use super::*;

/// Two stages that log their start and end to `$KEEL_PROBE` and sleep `secs` between, on a repo whose
/// HEAD is `main`; a branch `x` adds one file, so pushing it proves a tree that is not HEAD's.
fn push_repo(secs: &str) -> (TempDir, String) {
    let d = repo(false);
    let p = d.path();
    std::fs::create_dir_all(p.join(".keel")).unwrap();
    let stage = |n: &str| {
        format!("[[check.stage]]\nname = \"{n}\"\nrun = \"echo start-{n} >> \\\"$KEEL_PROBE\\\"; sleep {secs}; echo end-{n} >> \\\"$KEEL_PROBE\\\"\"\n")
    };
    std::fs::write(
        p.join(".keel/config.toml"),
        format!("[check]\nlint = \"true\"\n{}{}[branches]\nmain = \"main\"\n[docs]\nroot = \"docs/\"\n", stage("rust"), stage("app")),
    )
    .unwrap();
    git(p, &["add", "-A"]);
    git(p, &["commit", "-qm", "base"]);
    git(p, &["switch", "-q", "-c", "x"]);
    std::fs::write(p.join("new"), "new").unwrap();
    git(p, &["add", "new"]);
    git(p, &["commit", "-qm", "x"]);
    let sha = String::from_utf8(run("git", p, &["rev-parse", "x"]).stdout).unwrap().trim().to_string();
    git(p, &["switch", "-q", "main"]);
    (d, sha)
}

fn refspec(sha: &str) -> String {
    format!("refs/heads/x {sha} refs/heads/x {}\n", "0".repeat(40))
}

fn git_dir(p: &Path) -> std::path::PathBuf {
    std::path::PathBuf::from(String::from_utf8(run("git", p, &["rev-parse", "--absolute-git-dir"]).stdout).unwrap().trim())
}

/// The scratch checkouts in the git dir: `keel-push-proof*` entries that are folders.
fn scratches(p: &Path) -> Vec<String> {
    let mut v: Vec<String> = std::fs::read_dir(git_dir(p))
        .unwrap()
        .flatten()
        .filter(|e| e.file_name().to_string_lossy().starts_with("keel-push-proof") && e.path().is_dir())
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .collect();
    v.sort();
    v
}

fn probe_lines(probe: &Path) -> Vec<String> {
    std::fs::read_to_string(probe).unwrap_or_default().lines().map(String::from).collect()
}

/// b: under the push hook the stages run one after the other, in their config order, never overlapping;
/// `keel check` itself still runs them side by side (check_cache.rs two_stages_run_side_by_side...).
#[test]
fn the_push_gate_runs_its_stages_one_after_the_other_in_config_order() {
    let (d, sha) = push_repo("1");
    let p = d.path();
    let probe_dir = TempDir::new().unwrap();
    let probe = probe_dir.path().join("probe");

    let o = run_env(env!("CARGO_BIN_EXE_keel"), p, &["hook", "pre-push", "origin"], &[("KEEL_PROBE", probe.to_str().unwrap())], &refspec(&sha));

    assert!(o.status.success(), "{}", text(&o));
    assert_eq!(probe_lines(&probe), ["start-rust", "end-rust", "start-app", "end-app"], "the push gate's stages overlapped or ran out of order");
    for l in ["check rust: green 1.", "check app: green 1.", "check green - cached"] {
        assert!(text(&o).contains(l), "{l} missing:\n{}", text(&o));
    }
}

/// b: a clean HEAD's own tree is proven in place by the push hook, and also one stage at a time.
#[test]
fn the_push_gate_proving_the_clean_head_in_place_also_runs_one_stage_at_a_time() {
    let (d, _) = push_repo("1");
    let p = d.path();
    let head = String::from_utf8(run("git", p, &["rev-parse", "HEAD"]).stdout).unwrap().trim().to_string();
    let probe_dir = TempDir::new().unwrap();
    let probe = probe_dir.path().join("probe");

    let o = run_env(env!("CARGO_BIN_EXE_keel"), p, &["hook", "pre-push", "origin"], &[("KEEL_PROBE", probe.to_str().unwrap())], &refspec(&head));

    assert!(o.status.success(), "{}", text(&o));
    assert_eq!(probe_lines(&probe), ["start-rust", "end-rust", "start-app", "end-app"]);
    assert!(scratches(p).is_empty(), "HEAD's own tree needs no scratch checkout: {:?}", scratches(p));
}
