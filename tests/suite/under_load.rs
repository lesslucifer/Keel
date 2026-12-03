//! B54: `tests/under-load.sh`, the runner the load-bound tests are proven under, itself: it runs the
//! command `<runs>` times, prints one pass or fail line per run, counts them, and exits 0 only when
//! every run passed. An invocation it cannot serve, or a machine whose CPU count it cannot read, runs
//! nothing and exits 2 - an unloaded "under load" must never report success.
compiled!();

use std::process::Output;
use std::time::{Duration, Instant};

use crate::common;
use crate::router::{bounded, root};

/// The runner over `args`, print and all, under the suite's hang guard so a bug fails instead of hangs.
fn run(args: &[&str]) -> (bool, String) {
    let mut c = common::cmd("/bin/sh");
    c.arg(root().join("tests/under-load.sh")).args(args);
    bounded(c)
}

/// The runner over `args`, raw, for the invocations that must exit without starting any load.
fn raw(args: &[&str]) -> Output {
    common::cmd("/bin/sh").arg(root().join("tests/under-load.sh")).args(args).output().unwrap()
}

#[test]
fn every_run_that_passes_prints_its_line_and_the_script_exits_0() {
    let (ok, out) = run(&["2", "--", "sh", "-c", "exit 0"]);
    assert!(ok, "{out}");
    assert_eq!(out, "run 1/2: pass\nrun 2/2: pass\nunder load: 2/2 passed\n");
}

#[test]
fn every_run_that_fails_is_counted_and_the_script_exits_non_zero() {
    let (ok, out) = run(&["3", "--", "sh", "-c", "exit 1"]);
    assert!(!ok, "{out}");
    assert_eq!(out, "run 1/3: fail\nrun 2/3: fail\nrun 3/3: fail\nunder load: 0/3 passed\n");
}

#[test]
fn each_run_is_counted_on_its_own() {
    let d = tempfile::TempDir::new().unwrap();
    let counter = d.path().join("n");
    std::fs::write(&counter, "0").unwrap();
    // first run: 0 < 1, pass; second: 1 < 1 is false, fail
    let script = "c=$(cat \"$1\"); echo $((c + 1)) > \"$1\"; test \"$c\" -lt 1";
    let (ok, out) = run(&["2", "--", "sh", "-c", script, "sh", counter.to_str().unwrap()]);
    assert!(!ok, "{out}");
    assert_eq!(out, "run 1/2: pass\nrun 2/2: fail\nunder load: 1/2 passed\n");
}

#[test]
fn a_bad_invocation_prints_usage_and_exits_2_without_running() {
    for args in [vec![], vec!["2"], vec!["2", "--"], vec!["x", "--", "true"], vec!["0", "--", "true"], vec!["-1", "--", "true"]] {
        let o = raw(&args);
        let err = String::from_utf8_lossy(&o.stderr);
        assert_eq!(o.status.code(), Some(2), "{args:?}: {err}");
        assert_eq!(String::from_utf8(o.stdout).unwrap(), "", "{args:?}");
        assert!(err.contains("usage: under-load.sh <runs> -- <command...>"), "{args:?}: {err}");
    }
}

/// Every tool the runner needs before its first run, but no shell on the PATH: `sh -c 'while :'`
/// cannot start, so the load never comes up.
fn path_without_a_shell() -> (tempfile::TempDir, String) {
    let d = tempfile::TempDir::new().unwrap();
    for (name, target) in [("sysctl", "/usr/sbin/sysctl"), ("getconf", "/usr/bin/getconf"), ("mktemp", "/usr/bin/mktemp"), ("rm", "/bin/rm")] {
        std::os::unix::fs::symlink(target, d.path().join(name)).unwrap();
    }
    let path = d.path().to_string_lossy().into_owned();
    (d, path)
}

/// The load is a precondition, not a decoration: a machine that cannot start the busy loops must fail
/// loudly, never run the command unloaded and call it a pass (a PATH without a shell used to).
#[test]
fn a_load_that_cannot_start_runs_nothing_and_exits_2() {
    let (_b, path) = path_without_a_shell();
    let o = common::cmd("/bin/sh").arg(root().join("tests/under-load.sh")).args(["2", "--", "/usr/bin/true"]).env("PATH", &path).output().unwrap();
    let err = String::from_utf8_lossy(&o.stderr);
    assert_eq!(o.status.code(), Some(2), "a run passed with no load: {}", String::from_utf8_lossy(&o.stdout));
    assert_eq!(String::from_utf8_lossy(&o.stdout), "", "{err}");
    assert!(err.contains("the load did not start"), "{err}");
}

/// This machine's core count, read the way the runner reads it (sysctl, then getconf).
fn cores() -> usize {
    let out =
        |prog: &str, args: &[&str]| String::from_utf8_lossy(&common::cmd(prog).args(args).output().unwrap().stdout).trim().parse().ok().filter(|n| *n > 0);
    out("sysctl", &["-n", "hw.ncpu"]).or_else(|| out("getconf", &["_NPROCESSORS_ONLN"])).expect("the CPU count")
}

/// The tokens the loops wrote into `d` whose name starts with `kind.`.
fn tokens(d: &std::path::Path, kind: &str) -> usize {
    std::fs::read_dir(d).unwrap().filter(|e| e.as_ref().unwrap().file_name().to_string_lossy().starts_with(&format!("{kind}."))).count()
}

/// A SIGKILL runs no trap, so the loops must end without one: each watches the runner and writes "down"
/// when it goes. UNDER_LOAD_DIR names the token folder (a test hook, as KEEL_LAUNCHER_BOUND is).
#[test]
fn the_load_ends_by_itself_when_the_runner_is_killed_without_a_trap() {
    let d = tempfile::TempDir::new().unwrap();
    let mut c = common::cmd("/bin/sh");
    c.arg(root().join("tests/under-load.sh"))
        .args(["1", "--", "sh", "-c", "while kill -0 $PPID 2>/dev/null; do sleep 0.2; done"])
        .env("UNDER_LOAD_DIR", d.path());
    let mut child = c.spawn().unwrap();
    let want = 2 * cores();
    let t = Instant::now();
    while tokens(d.path(), "up") < want && t.elapsed() < Duration::from_secs(20) {
        std::thread::sleep(Duration::from_millis(20));
    }
    let up = tokens(d.path(), "up");
    child.kill().unwrap();
    child.wait().unwrap();
    assert_eq!(up, want, "the load never came up");
    let t = Instant::now();
    while tokens(d.path(), "down") < want && t.elapsed() < Duration::from_secs(10) {
        std::thread::sleep(Duration::from_millis(20));
    }
    assert_eq!(tokens(d.path(), "down"), want, "loops outlived the runner killed with no trap");
}

#[test]
fn an_unreadable_cpu_count_runs_nothing_and_exits_2() {
    // a PATH of one empty folder: no sysctl to read, no getconf to fall back on, no sh for a busy loop
    let d = tempfile::TempDir::new().unwrap();
    let o = common::cmd("/bin/sh").arg(root().join("tests/under-load.sh")).args(["2", "--", "sh", "-c", "echo RAN"]).env("PATH", d.path()).output().unwrap();
    let err = String::from_utf8_lossy(&o.stderr);
    assert_eq!(o.status.code(), Some(2), "{err}");
    assert_eq!(String::from_utf8_lossy(&o.stdout), "", "a run started without a load");
    assert!(err.contains("cannot read the CPU count"), "{err}");
}
