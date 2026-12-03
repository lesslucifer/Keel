//! B54: `tests/under-load.sh`, the runner the load-bound tests are proven under, itself: it runs the
//! command `<runs>` times, prints one pass or fail line per run, counts them, and exits 0 only when
//! every run passed. An invocation it cannot serve, or a machine whose CPU count it cannot read, runs
//! nothing and exits 2 - an unloaded "under load" must never report success.
compiled!();

use std::process::Output;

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
