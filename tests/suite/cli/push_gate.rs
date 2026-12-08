//! E-PUSHGATE.W1: the push gate runs its stages one after the other, and each push proves a non-HEAD sha in
//! a scratch checkout of its own that a killed push never leaves behind.

compiled!();

use super::*;

/// Two stages that log their start and end to `$KEEL_PROBE` and sleep `secs` between - or, for `"hold"`, wait
/// until `$KEEL_PROBE.go` exists (120 s at most), so a test decides when they end whatever the load - on a repo
/// whose HEAD is `main`; a branch `x` adds one file, so pushing it proves a tree that is not HEAD's.
fn push_repo(secs: &str) -> (TempDir, String) {
    let d = repo(false);
    let p = d.path();
    std::fs::create_dir_all(p.join(".keel")).unwrap();
    let wait = match secs {
        "hold" => "n=0; while [ ! -e \\\"$KEEL_PROBE.go\\\" ] && [ $n -lt 1200 ]; do sleep 0.1; n=$((n+1)); done".to_string(),
        s => format!("sleep {s}"),
    };
    let stage =
        |n: &str| format!("[[check.stage]]\nname = \"{n}\"\nrun = \"echo start-{n} >> \\\"$KEEL_PROBE\\\"; {wait}; echo end-{n} >> \\\"$KEEL_PROBE\\\"\"\n");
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

fn worktrees(p: &Path) -> String {
    String::from_utf8(run("git", p, &["worktree", "list", "--porcelain"]).stdout).unwrap()
}

/// A pre-push hook run started in its own process group, so a test can kill it with every child.
fn spawn_push(p: &Path, probe: &Path, sha: &str) -> std::process::Child {
    use std::io::Write;
    use std::os::unix::process::CommandExt;
    let mut c = cmd(env!("CARGO_BIN_EXE_keel"));
    c.args(["hook", "pre-push", "origin"]).current_dir(p).env("PATH", path_with_keel()).env("KEEL_PROBE", probe);
    c.stdin(std::process::Stdio::piped()).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::piped()).process_group(0);
    let mut child = c.spawn().unwrap();
    child.stdin.take().unwrap().write_all(refspec(sha).as_bytes()).unwrap();
    child
}

fn wait_for(what: &str, mut f: impl FnMut() -> bool) {
    let t = std::time::Instant::now();
    while !f() {
        assert!(t.elapsed() < std::time::Duration::from_secs(60), "timed out waiting for {what}");
        std::thread::sleep(std::time::Duration::from_millis(50));
    }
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

/// c: two pushes at once each prove the sha in a scratch checkout of its own (the old fixed path made the
/// second remove the first's), both end green, and neither leaves its checkout behind.
#[test]
fn two_pushes_at_once_use_two_scratch_checkouts_and_both_clean_up() {
    let (d, sha) = push_repo("hold");
    let p = d.path();
    let probe_dir = TempDir::new().unwrap();
    let (pa, pb) = (probe_dir.path().join("a"), probe_dir.path().join("b"));

    let a = spawn_push(p, &pa, &sha);
    let b = spawn_push(p, &pb, &sha);
    wait_for("both pushes in a stage", || !probe_lines(&pa).is_empty() && !probe_lines(&pb).is_empty());
    let live = scratches(p);
    for go in [&pa, &pb] {
        std::fs::write(go.with_extension("go"), "").unwrap();
    }
    let (oa, ob) = (a.wait_with_output().unwrap(), b.wait_with_output().unwrap());

    assert_eq!(live.len(), 2, "two live pushes shared one scratch checkout: {live:?}");
    assert!(live.iter().all(|n| n.starts_with("keel-push-proof.")), "{live:?}");
    assert!(oa.status.success(), "{}", text(&oa));
    assert!(ob.status.success(), "{}", text(&ob));
    assert!(scratches(p).is_empty(), "a finished push left its scratch checkout: {:?}", scratches(p));
    assert!(!worktrees(p).contains("keel-push-proof"), "a finished push left its worktree registered:\n{}", worktrees(p));
}

/// c: a push killed with its whole process group (the launcher's timeout, a ^C) leaves its scratch
/// checkout; the next push sweeps it - its lock died with the killed keel - and leaves a live push's alone.
#[test]
fn a_killed_push_leaves_a_scratch_the_next_push_sweeps_and_a_live_ones_is_kept() {
    let (d, sha) = push_repo("600");
    let p = d.path();
    let probe_dir = TempDir::new().unwrap();
    let (killed_probe, live_probe) = (probe_dir.path().join("killed"), probe_dir.path().join("live"));

    let mut killed = spawn_push(p, &killed_probe, &sha);
    wait_for("the first push in its stage", || !probe_lines(&killed_probe).is_empty());
    let left = scratches(p);
    assert_eq!(left.len(), 1, "one scratch checkout for the push in its stage: {left:?}");
    assert!(run("kill", p, &["-KILL", &format!("-{}", killed.id())]).status.success());
    killed.wait().unwrap();
    assert_eq!(scratches(p), left, "the killed push had no scratch to leave (the test proves nothing)");

    let mut live = spawn_push(p, &live_probe, &sha);
    wait_for("the second push in its stage", || !probe_lines(&live_probe).is_empty());
    let during = scratches(p);
    let swept = !during.contains(&left[0]);
    assert!(run("kill", p, &["-KILL", &format!("-{}", live.id())]).status.success());
    live.wait().unwrap();

    assert!(swept, "the next push did not sweep the killed push's scratch {left:?}: {during:?}");
    assert_eq!(during.len(), 1, "the next push proves the sha in a scratch checkout of its own: {during:?}");
    assert!(!worktrees(p).contains(&left[0]), "the swept scratch is still a registered worktree:\n{}", worktrees(p));
}
