//! The router's store (E-APPHIST.W1, DEC-94): `scripts/router-app.sh`, as the router, its watchdog and its sender
//! run it. Every case copies the shipped script into its own temp git repo and runs it as a process, so the tests are
//! hermetic and parallel; the rows are read back with the sqlite3 CLI. The contract is docs/local-app.html "Two
//! sources" and docs/app-contract.html: `.router/app/store.db` holds one `changes` row per change (its `line` the JSON
//! line the app reads), `router_state` every value as it stands with the last change's number folded in, and only this
//! script writes it, one transaction per change, under one lock. No state.json and no log.jsonl is written or read.
compiled!();
use std::collections::BTreeMap;
use std::os::unix::fs::{MetadataExt, PermissionsExt};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};
use tempfile::TempDir;

use crate::common;

fn root() -> &'static Path {
    Path::new(env!("CARGO_MANIFEST_DIR"))
}

/// One temp repo holding a copy of the shipped script; its store lives in `<main>/.router/app`.
struct App {
    d: TempDir,
}

fn git(dir: &Path, args: &[&str]) {
    let o = common::cmd("git").args(args).current_dir(dir).envs(common::TESTER).output().unwrap();
    assert!(o.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&o.stderr));
}

impl App {
    fn new() -> Self {
        let d = TempDir::new().unwrap();
        let main = d.path().join("main");
        std::fs::create_dir_all(main.join("scripts")).unwrap();
        std::fs::copy(root().join("scripts/router-app.sh"), main.join("scripts/router-app.sh")).unwrap();
        // the script clears every GIT_*, so a shim keeps its git off the developer's config
        common::git_shim(&d.path().join("shim"));
        git(&main, &["init", "-q", "-b", "main"]);
        App { d }
    }

    fn main(&self) -> PathBuf {
        self.d.path().join("main").canonicalize().unwrap()
    }

    fn dir(&self) -> PathBuf {
        self.main().join(".router/app")
    }

    fn db(&self) -> PathBuf {
        self.dir().join("store.db")
    }

    fn cmd_at(&self, checkout: &Path, args: &[&str]) -> Command {
        common::assert_not_a_real_router_root(checkout);
        let mut c = common::cmd("sh");
        c.arg(checkout.join("scripts/router-app.sh")).args(args).env("PATH", common::path_with(self.d.path().join("shim"))).current_dir(self.d.path());
        c
    }

    fn cmd(&self, args: &[&str]) -> Command {
        self.cmd_at(&self.main(), args)
    }

    /// `cmd` with the programs in `shims` (a `mv`, a `sleep`) found before the real ones.
    fn cmd_shimmed(&self, shims: &Path, args: &[&str]) -> Command {
        let mut c = self.cmd(args);
        c.env("PATH", common::test_path(&common::path_with(self.d.path().join("shim")), Some(shims)));
        c
    }

    /// One call: its exit code and both streams.
    fn run(&self, args: &[&str]) -> (Option<i32>, String) {
        let o = self.cmd(args).output().unwrap();
        (o.status.code(), format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr)))
    }

    /// A call that must succeed; returns its `OK run=<run> n=<n>` line, printed on stdout alone.
    fn ok(&self, args: &[&str]) -> String {
        let o = self.cmd(args).output().unwrap();
        let (out, err) = (String::from_utf8_lossy(&o.stdout).into_owned(), String::from_utf8_lossy(&o.stderr));
        assert_eq!(o.status.code(), Some(0), "{args:?} failed: {out}{err}");
        assert!(out.starts_with("OK run=") && out.contains(" n="), "{args:?} printed no OK line: {out:?}");
        assert!(err.is_empty(), "{args:?} printed on stderr: {err:?}");
        out
    }

    fn start(&self, name: &str) -> String {
        let out = self.ok(&["start", name]);
        out.trim().strip_prefix("OK run=").unwrap().split(' ').next().unwrap().to_string()
    }

    fn rows(&self, sql: &str) -> Vec<serde_json::Value> {
        common::sqlite_rows(&self.db(), sql)
    }

    /// Every change row's `line` as written, in order.
    fn raw_lines(&self) -> Vec<String> {
        self.rows("SELECT line FROM changes ORDER BY seq").iter().map(|r| r["line"].as_str().unwrap().to_string()).collect()
    }

    /// Every change row's line, parsed, in order; each row's columns are checked against its line (the run, n and at
    /// are the line's, op is its op, code its id, key its key) and its seq against the order.
    fn lines(&self) -> Vec<serde_json::Value> {
        let rows = self.rows("SELECT seq, run, n, at, op, code, key, line FROM changes ORDER BY seq");
        let mut last = 0;
        rows.iter()
            .map(|r| {
                let raw = r["line"].as_str().unwrap();
                assert!(!raw.contains('\n'), "a line holds a raw newline: {raw:?}");
                let l: serde_json::Value = serde_json::from_str(raw).unwrap_or_else(|e| panic!("not one JSON line ({e}): {raw:?}"));
                let seq = r["seq"].as_i64().unwrap();
                assert!(seq > last, "seq {seq} does not follow {last}");
                last = seq;
                assert_eq!((&r["run"], &r["n"], &r["at"], &r["op"]), (&l["run"], &l["n"], &l["at"], &l["op"]), "the columns are not the line's: {r}");
                assert_eq!(r["code"], l.get("id").cloned().unwrap_or(serde_json::Value::Null), "code is not the line's id: {r}");
                assert_eq!(r["key"], l.get("key").cloned().unwrap_or(serde_json::Value::Null), "key is not the line's key: {r}");
                l
            })
            .collect()
    }

    /// The router_state row: run, n, seq, values and alerts parsed, sync_since.
    fn state(&self) -> serde_json::Value {
        let rows = self.rows("SELECT seq, run, n, \"values\", alerts, sync_since FROM router_state");
        assert_eq!(rows.len(), 1, "router_state holds {} rows", rows.len());
        let mut r = rows[0].clone();
        for k in ["values", "alerts"] {
            r[k] = serde_json::from_str(r[k].as_str().unwrap()).unwrap();
        }
        r
    }

    /// store.db's bytes, or None while it is absent.
    fn bytes(&self) -> Option<Vec<u8>> {
        std::fs::read(self.db()).ok()
    }

    /// Every name in the app's directory: a writer leaves the store and nothing else (no journal, no temp file, no
    /// lock).
    fn names(&self) -> Vec<String> {
        listing(&self.dir())
    }
}

/// `<dir>/<prog>`: a shell script of `body` that a writer run by `cmd_shimmed(dir, ..)` finds first.
fn shim(dir: &Path, prog: &str, body: &str) {
    std::fs::create_dir_all(dir).unwrap();
    std::fs::write(dir.join(prog), format!("#!/bin/sh\n{body}\n")).unwrap();
    std::fs::set_permissions(dir.join(prog), PermissionsExt::from_mode(0o755)).unwrap();
}

/// The real `prog` on the test PATH, for a shim that hands most calls on.
fn real(prog: &str) -> String {
    let o = common::cmd("sh").args(["-c", &format!("command -v {prog}")]).output().unwrap();
    String::from_utf8(o.stdout).unwrap().trim().to_string()
}

/// Review round 2: a writer stopped while it holds the lock. Its first `date`, the first program it
/// runs once the lock is taken and before it writes anything, marks `ready` and then blocks on a fifo
/// until `release` writes to it; every later `date` is the real one. No clock is involved: the test
/// waits for the mark, and the writer for the test.
///
/// Review round 3: the writer starts with HUP, INT and TERM at their defaults whatever the launch (a
/// signal the test process inherited as ignored - INT under `cargo test &`, HUP under nohup - would
/// reach it ignored, and a non-interactive sh cannot trap it), and with no stdin.
///
/// Review round 4: the writer stays in the test binary's process group, so a ^C or a kill of that
/// group reaches the writer, its $(...) subshell, the date shim and sed, as it reaches the binary. A
/// test that fails before `release` drops it: the writer is killed by its pid and reaped, then the
/// shim is let go through the fifo; with the writer dead, the shim's date and sed end on the broken
/// pipe, so nothing outlives the test. The shim opens the fifo read-write before it marks `ready`
/// (an open that does not wait for a writer), so the fifo has a reader whenever `release` or Drop
/// writes to it, and it forks nothing while it waits (a builtin `read`, no `cat`).
struct Paused {
    child: Option<Child>,
    pid: u32,
    gate: PathBuf,
}

/// The C calls the harness needs, from the libc every unix Rust binary links (no crate added).
mod sys {
    extern "C" {
        pub fn signal(sig: i32, handler: usize) -> usize;
        pub fn getpgid(pid: i32) -> i32;
        pub fn getpgrp() -> i32;
    }
    pub const SIGHUP: i32 = 1;
    pub const SIGINT: i32 = 2;
    pub const SIGTERM: i32 = 15;
    pub const SIG_DFL: usize = 0;
    #[cfg(any(target_os = "linux", target_os = "android"))]
    pub const O_NONBLOCK: i32 = 0o4000;
    /// macOS and the BSDs
    #[cfg(not(any(target_os = "linux", target_os = "android")))]
    pub const O_NONBLOCK: i32 = 0x4;
}

impl Paused {
    fn spawn(a: &App, args: &[&str]) -> Paused {
        use std::os::unix::process::CommandExt;
        let gate = a.d.path().join("gate");
        std::fs::create_dir_all(&gate).unwrap();
        let o = common::cmd("mkfifo").arg(gate.join("fifo")).output().unwrap();
        assert!(o.status.success(), "mkfifo: {}", String::from_utf8_lossy(&o.stderr));
        let g = common::sh_quote(gate.to_str().unwrap());
        let shims = a.d.path().join("date-pauses");
        shim(
            &shims,
            "date",
            &format!(
                "if mkdir {g}/paused 2>/dev/null; then exec 3<>{g}/fifo; : > {g}/ready; read -r go <&3; exec 3<&-; fi\nexec {} \"$@\"",
                common::sh_quote(&real("date"))
            ),
        );
        let mut c = a.cmd_shimmed(&shims, args);
        c.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
        // SAFETY: signal(2) is async-signal-safe and touches nothing of the parent's in the forked child
        unsafe {
            c.pre_exec(|| {
                for s in [sys::SIGHUP, sys::SIGINT, sys::SIGTERM] {
                    sys::signal(s, sys::SIG_DFL);
                }
                Ok(())
            });
        }
        let child = c.spawn().unwrap();
        let mut p = Paused { pid: child.id(), child: Some(child), gate };
        let t = Instant::now();
        while !p.gate.join("ready").exists() {
            if p.child.as_mut().unwrap().try_wait().unwrap().is_some() {
                let o = p.child.take().unwrap().wait_with_output().unwrap();
                panic!("{args:?} ended before it held the lock: {}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr));
            }
            assert!(t.elapsed() < Duration::from_secs(30), "{args:?} never took the lock");
            std::thread::sleep(Duration::from_millis(5));
        }
        p
    }

    /// The writer's pid: the shell that runs the script, whose `$$` names its lock's mark.
    fn pid(&self) -> String {
        self.pid.to_string()
    }

    /// Lets the writer go on and waits for it.
    fn release(mut self) -> std::process::Output {
        use std::io::Write;
        std::fs::OpenOptions::new().write(true).open(self.gate.join("fifo")).unwrap().write_all(b"go\n").unwrap();
        self.child.take().unwrap().wait_with_output().unwrap()
    }
}

impl Drop for Paused {
    /// Unreleased (a test failed first): the writer is killed by its pid, unreaped until then so the pid
    /// is its own, and reaped, so it writes nothing more; then the shim, still the fifo's reader, is let
    /// go by a write through an open that never waits. Its date and sed then end on the dead writer's
    /// pipe.
    fn drop(&mut self) {
        use std::io::Write;
        use std::os::unix::fs::OpenOptionsExt;
        if let Some(mut c) = self.child.take() {
            let _ = c.kill();
            let _ = c.wait();
            let fifo = std::fs::OpenOptions::new().read(true).write(true).custom_flags(sys::O_NONBLOCK).open(self.gate.join("fifo"));
            if let Ok(mut f) = fifo {
                let _ = f.write_all(b"go\n");
            }
        }
    }
}

/// The names inside `dir`, sorted (empty when it is absent).
fn listing(dir: &Path) -> Vec<String> {
    let mut v: Vec<String> = match std::fs::read_dir(dir) {
        Ok(d) => d.map(|e| e.unwrap().file_name().into_string().unwrap()).collect(),
        Err(_) => Vec::new(),
    };
    v.sort();
    v
}

/// The store as a router that has run `last` changes would hold it: change rows 2..=`last` in run `run` (sets of 50
/// worker keys, the line each would have), inserted by SQL in place of that many calls, and router_state folded to
/// match; returns the state's values.
fn seed_changes(a: &App, run: &str, last: u64) -> serde_json::Map<String, serde_json::Value> {
    let at = a.lines()[0]["at"].as_str().unwrap().to_string();
    let mut values = serde_json::Map::new();
    for n in 2..=last {
        values.insert(format!("worker/w{}", n % 50), n.into());
    }
    let sql = format!(
        "WITH RECURSIVE c(n) AS (SELECT 2 UNION ALL SELECT n + 1 FROM c WHERE n < {last}) \
         INSERT INTO changes(run, n, at, op, key, line) SELECT '{run}', n, '{at}', 'set', 'worker/w' || (n % 50), \
         json_object('run', '{run}', 'n', n, 'at', '{at}', 'op', 'set', 'key', 'worker/w' || (n % 50), 'value', n) FROM c; \
         UPDATE router_state SET n = {last}, seq = (SELECT max(seq) FROM changes), \"values\" = '{}';",
        serde_json::Value::Object(values.clone())
    );
    common::sqlite_exec(&a.db(), &sql);
    values
}

/// The date the app reads: local time with the offset as +hh:mm.
fn is_at(v: &serde_json::Value) -> bool {
    regex::Regex::new(r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d$").unwrap().is_match(v.as_str().unwrap_or(""))
}

/// The state the app would build from the lines of the latest run: every one folded in order (alerts: the last 20) and
/// the catching-up mark.
fn fold(lines: &[serde_json::Value]) -> (BTreeMap<String, serde_json::Value>, Vec<serde_json::Value>, serde_json::Value) {
    let mut values = BTreeMap::new();
    let mut alerts = Vec::new();
    let mut sync = serde_json::Value::Null;
    for l in lines {
        match l["op"].as_str().unwrap() {
            "start" => {
                values.clear();
                alerts.clear();
                sync = l["at"].clone();
            }
            "set" => {
                values.insert(l["key"].as_str().unwrap().to_string(), l["value"].clone());
            }
            "del" => {
                values.remove(l["key"].as_str().unwrap());
            }
            "alert" => {
                let mut a = serde_json::json!({"n": l["n"], "at": l["at"]});
                a.as_object_mut().unwrap().extend(l["value"].as_object().unwrap().clone());
                alerts.push(a);
            }
            "sync" => sync = if l["value"] == "begin" { l["at"].clone() } else { serde_json::Value::Null },
            // the item and note ops change the items and their history, not the router's values
            "item" | "item-del" | "item-note" | "note" | "item-worker" => {}
            op => panic!("unknown op {op}"),
        }
    }
    let keep = alerts.len().saturating_sub(20);
    (values, alerts.split_off(keep), sync)
}

/// router_state's run, n, seq, values, alerts and sync_since are the change rows folded in order, its n the last
/// change's and its seq the last row's.
fn assert_state_is_the_log_folded(a: &App) {
    let lines = a.lines();
    let state = a.state();
    let last = lines.last().unwrap();
    assert_eq!(state["n"], last["n"], "the state's n is not the last change's");
    assert_eq!(state["run"], last["run"]);
    assert_eq!(state["seq"], a.rows("SELECT max(seq) AS m FROM changes")[0]["m"], "the state's seq is not the last row's");
    let from = lines.iter().rposition(|l| l["op"] == "start").unwrap();
    let (values, alerts, sync) = fold(&lines[from..]);
    let got: BTreeMap<String, serde_json::Value> = serde_json::from_value(state["values"].clone()).unwrap();
    assert_eq!(got, values, "the state's values are not the changes folded");
    assert_eq!(state["alerts"].as_array().unwrap(), &alerts, "the state's alerts are not the last 20");
    assert_eq!(state["sync_since"], sync, "the catching-up mark is not the changes' fold");
}

#[test]
fn start_begins_a_run_and_keeps_every_earlier_row() {
    let a = App::new();
    let out = a.ok(&["start", "keel-1c"]);
    let run = out.trim().strip_prefix("OK run=").unwrap().split(' ').next().unwrap().to_string();
    assert_eq!(out, format!("OK run={run} n=1\n"), "start's OK line");
    assert!(regex::Regex::new(r"^keel-1c\.\d{8}-\d{6}\.\d+$").unwrap().is_match(&run), "run id {run:?}");
    let lines = a.lines();
    assert_eq!(lines.len(), 1, "{lines:?}");
    assert_eq!((lines[0]["run"].as_str(), lines[0]["n"].as_u64(), lines[0]["op"].as_str()), (Some(run.as_str()), Some(1), Some("start")));
    assert!(is_at(&lines[0]["at"]), "{:?}", lines[0]);
    assert_eq!(lines[0].as_object().unwrap().keys().collect::<Vec<_>>(), ["run", "n", "at", "op"]);
    let runs = a.rows("SELECT run, router, started FROM runs");
    assert_eq!(runs, [serde_json::json!({"run": run, "router": "keel-1c", "started": lines[0]["at"]})]);
    let state = a.state();
    assert_eq!((state["run"].as_str(), state["n"].as_u64()), (Some(run.as_str()), Some(1)));
    assert_eq!(
        (&state["values"], &state["alerts"], &state["sync_since"]),
        (&serde_json::json!({}), &serde_json::json!([]), &lines[0]["at"]),
        "a new run is catching up"
    );
    assert_eq!(a.rows("SELECT key, value FROM meta"), [serde_json::json!({"key": "schema", "value": "1"})]);
    assert_eq!(a.rows("SELECT count(*) AS n FROM items")[0]["n"], 0, "start made items");
    // at is local time: its offset is this machine's
    let z = common::cmd("date").arg("+%z").output().unwrap();
    let z = String::from_utf8(z.stdout).unwrap();
    let offset = format!("{}:{}", &z.trim()[..3], &z.trim()[3..]);
    assert!(lines[0]["at"].as_str().unwrap().ends_with(&offset), "{} is not local time ({offset})", lines[0]["at"]);

    a.ok(&["stage", "E-X.W1", "building"]);
    a.ok(&["set", "worker/w1", r#"{"state":"busy"}"#]);
    let before = a.raw_lines();
    let again = a.start("keel-1c");
    assert_ne!(again, run, "a second start kept the run id");
    let lines = a.lines();
    assert_eq!(lines.len(), 4, "start did not keep the earlier rows: {lines:?}");
    assert_eq!(a.raw_lines()[..3], before[..], "start changed an earlier row");
    assert_eq!((lines[3]["run"].as_str(), lines[3]["n"].as_u64(), lines[3]["op"].as_str()), (Some(again.as_str()), Some(1), Some("start")));
    let runs: Vec<String> = a.rows("SELECT run FROM runs ORDER BY started, run").iter().map(|r| r["run"].as_str().unwrap().to_string()).collect();
    assert_eq!(runs.len(), 2, "{runs:?}");
    assert!(runs.contains(&run) && runs.contains(&again));
    let state = a.state();
    assert_eq!((state["run"].as_str(), state["n"].as_u64()), (Some(again.as_str()), Some(1)));
    assert_eq!(state["values"], serde_json::json!({}), "start did not restart the router's values");
    assert_state_is_the_log_folded(&a);
    // no JSON copy: neither old file is made
    assert_eq!(a.names(), ["store.db"], "a file beside the store");
}

#[test]
fn each_verb_writes_one_change_row_with_the_next_number_and_the_state_folds_it() {
    let a = App::new();
    let run = a.start("r1");
    let mut want = 1;
    let mut step = |args: &[&str]| {
        let out = a.ok(args);
        want += 1;
        assert_eq!(out.trim(), format!("OK run={run} n={want}"), "{args:?}");
        let lines = a.lines();
        assert_eq!(lines.len(), want, "{args:?} did not add exactly one row");
        let last = lines.last().unwrap().clone();
        assert_eq!(last["n"], want);
        assert_eq!(last["run"], run.as_str());
        assert!(is_at(&last["at"]), "{last}");
        assert_state_is_the_log_folded(&a);
        last
    };
    let l = step(&["stage", "E-X.W1", "plan-to-read", "1a2b3c4"]);
    assert_eq!((l["op"].as_str(), l["key"].as_str()), (Some("set"), Some("wu/E-X.W1/stage")));
    assert_eq!(l["value"], serde_json::json!({"stage": "plan to read", "tip": "1a2b3c4"}));
    for (word, shown) in [("plan-in-work", "plan in work"), ("plan-approved", "plan approved"), ("building", "building"), ("in-review", "in review")] {
        let l = step(&["stage", "E-ABC9.W12", word]);
        assert_eq!(l["value"], serde_json::json!({ "stage": shown }), "{word}");
    }
    let l = step(&["set", "worker/w1", r#"{ "state" : "busy", "quiet": 3 }"#]);
    assert_eq!(l["value"], serde_json::json!({"state": "busy", "quiet": 3}));
    for (key, value) in [
        ("router", r#""keel-1c""#),
        ("facts", r#"["one","two"]"#),
        ("wu/E-X.W1/conflict", "true"),
        ("epic/E-X/paused", r#"{"why":"waiting"}"#),
        ("question/q-1", r#""which one?""#),
        ("worker/w1/report", r#""done""#),
    ] {
        let l = step(&["set", key, value]);
        assert_eq!((l["op"].as_str(), l["key"].as_str()), (Some("set"), Some(key)));
    }
    let l = step(&["del", "wu/E-X.W1/stage"]);
    assert_eq!((l["op"].as_str(), l["key"].as_str()), (Some("del"), Some("wu/E-X.W1/stage")));
    assert!(l.get("value").is_none(), "{l}");
    assert!(a.state()["values"].get("wu/E-X.W1/stage").is_none());
    // an absent key still writes its row: the app applies it as a no-op
    step(&["del", "question/never-asked"]);
    for (arg, mark) in [("end", serde_json::Value::Null), ("begin", serde_json::Value::Null), ("end", serde_json::Value::Null)] {
        let l = step(&["sync", arg]);
        assert_eq!(l.as_object().unwrap().keys().collect::<Vec<_>>(), ["run", "n", "at", "op", "value"]);
        assert_eq!((l["op"].as_str(), l["value"].as_str()), (Some("sync"), Some(arg)));
        let want = if arg == "begin" { l["at"].clone() } else { mark };
        assert_eq!(a.state()["sync_since"], want, "sync {arg}");
    }
    for i in 0..21 {
        let v = if i % 2 == 0 {
            format!(r#"{{"headline":"alert {i}","lines":["first"]}}"#)
        } else {
            format!(r#"{{"headline":"alert {i}","lines":["first","second"],"wu":"E-X.W1","link":"keel://wu/E-X.W1"}}"#)
        };
        let l = step(&["alert", &v]);
        assert_eq!(l["op"], "alert");
        assert!(l.get("key").is_none(), "{l}");
    }
    let alerts = a.state()["alerts"].as_array().unwrap().clone();
    assert_eq!(alerts.len(), 20, "the state keeps the last 20 alerts");
    assert_eq!(alerts[0]["headline"], "alert 1");
    assert_eq!(alerts[19]["headline"], "alert 20");
    assert_eq!(a.names(), ["store.db"], "no state.json or log.jsonl is ever written");
}

/// The line the app parses is a wire contract: snapshot-locked key order and value shape, with only
/// `run` and `at` (asserted present and well-formed) masked.
#[test]
fn a_change_line_is_the_contract_the_app_reads() {
    let a = App::new();
    let run = a.start("keel-1c");
    a.ok(&["stage", "E-LOCALTOOL.W3", "plan-to-read", "6834699"]);
    a.ok(&["set", "worker/w1", r#"{"state":"busy"}"#]);
    a.ok(&["del", "question/q1"]);
    a.ok(&["alert", r#"{"link":"keel://wu/E-X.W1","lines":["a"],"headline":"h","wu":"E-X.W1"}"#]);
    a.ok(&["sync", "end"]);
    let raw = a.raw_lines().join("\n") + "\n";
    let at = regex::Regex::new(r#""at":"(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d)""#).unwrap();
    assert_eq!(at.find_iter(&raw).count(), 6, "every line carries a well-formed at: {raw}");
    let masked = at.replace_all(&raw.replace(&run, "RUN"), r#""at":"AT""#).into_owned();
    assert_eq!(
        masked,
        concat!(
            r#"{"run":"RUN","n":1,"at":"AT","op":"start"}"#,
            "\n",
            r#"{"run":"RUN","n":2,"at":"AT","op":"set","key":"wu/E-LOCALTOOL.W3/stage","value":{"stage":"plan to read","tip":"6834699"}}"#,
            "\n",
            r#"{"run":"RUN","n":3,"at":"AT","op":"set","key":"worker/w1","value":{"state":"busy"}}"#,
            "\n",
            r#"{"run":"RUN","n":4,"at":"AT","op":"del","key":"question/q1"}"#,
            "\n",
            r#"{"run":"RUN","n":5,"at":"AT","op":"alert","value":{"link":"keel://wu/E-X.W1","lines":["a"],"headline":"h","wu":"E-X.W1"}}"#,
            "\n",
            r#"{"run":"RUN","n":6,"at":"AT","op":"sync","value":"end"}"#,
            "\n",
        )
    );
    // the columns of the rows: op, key (set, del) and code (an item's) as the line says, seq 1, 2, ...
    let cols: Vec<String> = a
        .rows("SELECT seq, n, op, code, key FROM changes ORDER BY seq")
        .iter()
        .map(|r| format!("{} {} {} {} {}", r["seq"], r["n"], r["op"].as_str().unwrap(), r["code"].as_str().unwrap_or("-"), r["key"].as_str().unwrap_or("-")))
        .collect();
    assert_eq!(cols, ["1 1 start - -", "2 2 set - wu/E-LOCALTOOL.W3/stage", "3 3 set - worker/w1", "4 4 del - question/q1", "5 5 alert - -", "6 6 sync - -"]);
    // router_state's columns, snapshot-locked
    let c = a.rows("SELECT name FROM pragma_table_info('router_state') ORDER BY cid");
    assert_eq!(c.iter().map(|r| r["name"].as_str().unwrap()).collect::<Vec<_>>(), ["one", "seq", "run", "n", "values", "alerts", "sync_since"]);
    let state = a.state();
    assert_eq!((state["run"].as_str(), state["n"].as_u64(), state["seq"].as_u64()), (Some(run.as_str()), Some(6), Some(6)));
    assert_eq!(state["sync_since"], serde_json::Value::Null);
}

#[test]
fn sixteen_writers_at_once_keep_the_numbers_whole() {
    let a = App::new();
    a.start("r1");
    let children: Vec<(usize, Child)> = (0..16)
        .map(|i| {
            let mut c = a.cmd(&["set", &format!("worker/w{i}"), &format!(r#"{{"i":{i}}}"#)]);
            (i, c.stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().unwrap())
        })
        .collect();
    // review round 4: every writer is waited for before any is judged, so a failing one leaves none running
    let outputs: Vec<(usize, std::process::Output)> = children.into_iter().map(|(i, c)| (i, c.wait_with_output().unwrap())).collect();
    for (i, o) in outputs {
        assert!(o.status.success(), "writer {i}: {}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr));
    }
    let lines = a.lines();
    let ns: Vec<u64> = lines.iter().map(|l| l["n"].as_u64().unwrap()).collect();
    assert_eq!(ns, (1..=17).collect::<Vec<u64>>(), "numbers skipped or repeated");
    assert_state_is_the_log_folded(&a);
    assert_eq!(a.state()["values"].as_object().unwrap().len(), 16);
    assert_eq!(a.names(), ["store.db"], "a writer left a temp file, a journal or its lock");
}

/// The 2,000-line restart is gone: past 2,000 changes nothing is dropped or rewritten, and every row keeps its
/// number. A store of 2,000 changes (seeded by SQL) takes 100 more through the script: 2,100 rows, all there, in order.
#[test]
fn no_change_is_ever_dropped_2100_stay() {
    let a = App::new();
    let run = a.start("r1");
    let mut values = seed_changes(&a, &run, 2000);
    let seeded = a.raw_lines();
    assert_eq!(seeded.len(), 2000);
    for i in 0..100 {
        let key = format!("worker/w{}", i % 50);
        a.ok(&["set", &key, &i.to_string()]);
        values.insert(key, i.into());
    }
    let lines = a.lines();
    assert_eq!(lines.len(), 2100, "a change was dropped");
    let ns: Vec<u64> = lines.iter().map(|l| l["n"].as_u64().unwrap()).collect();
    assert_eq!(ns, (1..=2100).collect::<Vec<u64>>(), "the numbers do not run on past 2,000");
    assert_eq!(a.raw_lines()[..2000], seeded[..], "an earlier row changed");
    let state = a.state();
    assert_eq!((state["n"].as_u64(), state["values"].clone()), (Some(2100), serde_json::Value::Object(values)));
    assert_eq!(a.names(), ["store.db"]);
}

#[test]
fn a_refused_call_writes_nothing() {
    let a = App::new();
    // no run yet: refused, and no store appears
    for args in [
        &["set", "worker/w1", "1"][..],
        &["del", "question/q1"],
        &["stage", "E-X.W1", "building"],
        &["alert", r#"{"headline":"h","lines":["a"]}"#],
        &["sync", "end"],
        &["item", "del", "x"],
        &["item", "worker", "x", "w1"],
        &["note", "x", "watchdog", "hello"],
    ] {
        let (code, out) = a.run(args);
        assert_eq!(code, Some(2), "{args:?} before start: {out}");
        assert!(out.contains("no run; start first"), "{args:?}: {out}");
        assert_eq!(a.bytes(), None, "{args:?} before start made a store");
        assert_eq!(a.names(), Vec::<String>::new(), "{args:?} before start left a file");
    }
    a.start("r1");
    a.ok(&["stage", "E-X.W1", "building"]);
    let before = a.bytes();
    let rows_before = a.raw_lines();
    let big = format!(r#""{}""#, "x".repeat(511));
    let wide = "€".repeat(200);
    // 202 characters but 602 bytes: the 512 cap counts bytes
    let wide_value = format!(r#""{wide}""#);
    let oversize = format!(r#"{{"headline":"h","lines":["{wide}","{wide}"]}}"#);
    let long_head = format!(r#"{{"headline":"{}","lines":["a"]}}"#, "h".repeat(81));
    let long_line = format!(r#"{{"headline":"h","lines":["{}"]}}"#, "l".repeat(201));
    let long_name = "r".repeat(33);
    let long_link = format!(r#"{{"headline":"h","lines":["a"],"link":"keel://{}"}}"#, "a".repeat(201));
    let long_code = "c".repeat(42);
    let long_note = "n".repeat(401);
    let refused: Vec<Vec<&str>> = vec![
        vec![],
        vec!["frob"],
        vec!["frob", "x"],
        vec!["start"],
        vec!["start", "R1"],
        vec!["start", "-r"],
        vec!["start", &long_name],
        vec!["start", "r1", "extra"],
        vec!["stage"],
        vec!["stage", "E-X.W1"],
        vec!["stage", "E-X.W1", "done"],
        vec!["stage", "E-X.W1", "plan to read"],
        vec!["stage", "E-x.W1", "building"],
        vec!["stage", "E-XYW1", "building"],
        vec!["set", "wu/E-XYW1/stage", "1"],
        vec!["stage", "E-X.W1", "building", "1A2B3C4"],
        vec!["stage", "E-X.W1", "building", "1a2b3c"],
        vec!["stage", "E-X.W1", "building", "1a2b3c4", "extra"],
        vec!["set", "worker/w1"],
        vec!["set", "worker/w1", "1", "extra"],
        vec!["set", "nokey", "1"],
        vec!["set", "wu/E-X.W1/stagex", "1"],
        vec!["set", "worker/W1", "1"],
        vec!["set", "worker/w1/reports", "1"],
        vec!["set", "question/../x", "1"],
        vec!["set", "worker/w1", "{bad"],
        vec!["set", "worker/w1", ""],
        vec!["set", "worker/w1", "1 2"],
        vec!["set", "worker/w1", "null"],
        vec!["set", "worker/w1", "nan"],
        vec!["set", "worker/w1", &big],
        vec!["set", "worker/w1", &wide_value],
        vec!["del"],
        vec!["del", "nokey"],
        vec!["del", "worker/w1", "extra"],
        vec!["alert"],
        vec!["alert", "[]"],
        vec!["alert", r#"{"headline":"h"}"#],
        vec!["alert", r#"{"headline":"","lines":["a"]}"#],
        vec!["alert", r#"{"headline":"h","lines":[]}"#],
        vec!["alert", r#"{"headline":"h","lines":["a","b","c"]}"#],
        vec!["alert", r#"{"headline":"h","lines":[""]}"#],
        vec!["alert", r#"{"headline":"h","lines":[1]}"#],
        vec!["alert", r#"{"headline":"h","lines":["a"],"extra":1}"#],
        vec!["alert", r#"{"headline":"h","lines":["a"],"wu":"E-X"}"#],
        vec!["alert", r#"{"headline":"h","lines":["a"],"link":"https://x"}"#],
        vec!["alert", r#"{"headline":"h","lines":["a"],"link":"keel://a b"}"#],
        vec!["alert", &long_head],
        vec!["alert", &long_line],
        vec!["alert", &long_link],
        vec!["alert", &oversize],
        vec!["alert", r#"{"headline":"h","lines":["a"]}"#, "extra"],
        // E-APPHIST.W1's verbs: the words are checked before anything else
        vec!["show"],
        vec!["show", "item"],
        vec!["show", "items", "x"],
        vec!["item"],
        vec!["item", "note"],
        vec!["item", "note", "a", "b"],
        vec!["item", "note", "A"],
        vec!["item", "note", &long_code],
        vec!["item", "worker"],
        vec!["item", "worker", "a"],
        vec!["item", "worker", "a", "B"],
        vec!["item", "worker", "A", "w"],
        vec!["item", "worker", "a", "w", "x"],
        vec!["note"],
        vec!["note", "a", "watchdog"],
        vec!["note", "a", "router", "text"],
        vec!["note", "a", "worker:", "text"],
        vec!["note", "a", "worker:W", "text"],
        vec!["note", "a", "watchdog", ""],
        vec!["note", "a", "watchdog", &long_note],
        vec!["note", "a", "watchdog", "two\nlines"],
        vec!["note", "a", "watchdog", "bell\u{7}"],
        vec!["note", "a", "watchdog", "text", "extra"],
        vec!["note", "A", "watchdog", "text"],
    ];
    for args in &refused {
        // review round 2 (sweep): the reason goes to stderr alone, so a caller reading stdout for the
        // OK line never takes a refusal for one
        let o = a.cmd(args).output().unwrap();
        let (out, err) = (String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr));
        assert_eq!(o.status.code(), Some(2), "{args:?} was not refused: {out}{err}");
        assert!(out.is_empty(), "{args:?} printed its refusal on stdout: {out:?}");
        assert!(err.starts_with("router-app: "), "{args:?} gave no reason: {err:?}");
        assert!(a.bytes() == before, "{args:?} changed the store");
        assert_eq!(a.names(), ["store.db"], "{args:?} left a file");
    }
    assert_eq!(a.raw_lines(), rows_before, "a refusal added a row");
    let (_, out) = a.run(&["alert", &oversize]);
    assert!(out.contains("1024"), "the oversize refusal does not name the cap: {out}");
    for v in [&big, &wide_value] {
        let (_, out) = a.run(&["set", "worker/w1", v]);
        assert!(out.contains("512"), "the value refusal does not name the cap: {out}");
    }
    // the largest value a set takes still goes through
    a.ok(&["set", "worker/w1", &format!(r#""{}""#, "x".repeat(510))]);
}

#[test]
fn a_held_lock_makes_a_writer_wait_and_a_stale_one_refuse() {
    let a = App::new();
    a.start("r1");
    let lock = a.dir().join(".lock");
    let q = |p: &Path| common::sh_quote(p.to_str().unwrap());

    // review round 2 (nit): no real sleep. A `sleep` shim records each poll with the rows the store holds then, and
    // the third poll frees the lock: the writer waited three polls with the store untouched, then took the lock and wrote.
    std::fs::create_dir(&lock).unwrap();
    let shims = a.d.path().join("sleep-frees");
    let polls = a.d.path().join("polls-frees");
    shim(
        &shims,
        "sleep",
        &format!(
            "printf '%s %s\\n' \"$*\" \"$(sqlite3 -readonly {db} 'SELECT count(*) FROM changes')\" >> {polls}\n[ \"$(wc -l < {polls} | tr -d ' ')\" -lt 3 ] || rmdir {lock}",
            db = q(&a.db()),
            polls = q(&polls),
            lock = q(&lock)
        ),
    );
    let o = a.cmd_shimmed(&shims, &["set", "worker/w1", "1"]).output().unwrap();
    assert!(o.status.success(), "the writer failed once the lock was free: {}", String::from_utf8_lossy(&o.stderr));
    let got = std::fs::read_to_string(&polls).unwrap_or_default();
    assert_eq!(got.lines().collect::<Vec<_>>(), ["0.05 1"; 3], "the writer did not wait, or wrote under another's lock");
    assert_eq!(a.lines().len(), 2);
    assert_eq!(a.names(), ["store.db"], "the writer left its lock");

    // review round 1 (I5): the wait is pinned by its polls, not by the clock - a `sleep` that only
    // records its argument shows every poll and how long each would have slept
    std::fs::create_dir(&lock).unwrap();
    let before = a.bytes();
    let shims = a.d.path().join("sleep-counts");
    let polls = a.d.path().join("polls");
    shim(&shims, "sleep", &format!("printf '%s\\n' \"$*\" >> {}", q(&polls)));
    let o = a.cmd_shimmed(&shims, &["set", "worker/w1", "2"]).output().unwrap();
    let out = format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr));
    assert_eq!(o.status.code(), Some(1), "a held lock did not fail the writer: {out}");
    assert!(out.starts_with("router-app: LOCKED ") && out.contains(lock.to_str().unwrap()), "the refusal does not name the lock: {out}");
    let polls = std::fs::read_to_string(&polls).unwrap_or_default();
    let polls: Vec<&str> = polls.lines().collect();
    assert!(polls.iter().all(|p| *p == "0.05"), "a poll did not sleep 0.05 s: {polls:?}");
    assert!((99..=100).contains(&polls.len()), "the writer slept {} times 0.05 s, not 5 s in all", polls.len());
    assert!(a.bytes() == before, "a writer that never got the lock wrote");
    assert!(lock.is_dir(), "the writer broke a lock it never held");
}

/// Review round 2 (I3): the lock holds a directory named for its holder's pid, and a writer releases
/// only a lock still holding its own mark. The owner removes a lock and another holder takes it while
/// a writer is stopped inside it: the writer finishes, and the new lock - bare, or holding another
/// pid's mark - is still there.
#[test]
fn a_writer_releases_only_the_lock_that_still_holds_its_mark() {
    for other in [None, Some("1")] {
        let a = App::new();
        a.start("r1");
        let lock = a.dir().join(".lock");
        let p = Paused::spawn(&a, &["set", "worker/w1", "1"]);
        assert_eq!(listing(&lock), [p.pid()], "the held lock does not hold the writer's pid");
        std::fs::remove_dir(lock.join(p.pid())).unwrap();
        std::fs::remove_dir(&lock).unwrap();
        std::fs::create_dir(&lock).unwrap();
        if let Some(m) = other {
            std::fs::create_dir(lock.join(m)).unwrap();
        }
        let o = p.release();
        assert!(o.status.success(), "{}", String::from_utf8_lossy(&o.stderr));
        assert!(lock.is_dir(), "the writer removed a lock it no longer held ({other:?})");
        assert_eq!(listing(&lock), other.into_iter().collect::<Vec<_>>(), "the writer changed another's lock");
        assert_eq!(a.lines().len(), 2);
    }
}

/// The plan's lock clause: the lock is released by a trap on EXIT, INT and TERM. A writer stopped by
/// one of those signals while it holds the lock exits 1, writes nothing and leaves no lock.
#[test]
fn a_writer_stopped_by_a_signal_releases_its_lock_and_writes_nothing() {
    for sig in ["TERM", "INT", "HUP"] {
        let a = App::new();
        a.start("r1");
        a.ok(&["set", "worker/w1", "1"]);
        let before = a.bytes();
        let p = Paused::spawn(&a, &["set", "worker/w1", "2"]);
        let k = common::cmd("kill").args([&format!("-{sig}"), &p.pid()]).output().unwrap();
        assert!(k.status.success(), "kill -{sig}: {}", String::from_utf8_lossy(&k.stderr));
        let o = p.release();
        assert_eq!(o.status.code(), Some(1), "{sig}: the writer did not exit 1 by its trap: {}", String::from_utf8_lossy(&o.stderr));
        assert!(a.bytes() == before, "{sig}: a stopped writer changed the store");
        assert_eq!(a.names(), ["store.db"], "{sig}: a stopped writer left its lock or a file");
    }
}

/// Review round 3 (nit): a test that fails before it releases a paused writer leaves no process, and
/// the killed writer wrote nothing. Review round 4: "gone" does not wait on any reaping (a group's id
/// outlives its members while a PID 1 leaves them unreaped). Every process of the writer's tree - the
/// writer, its $(...) subshell, the date shim waiting on the fifo, sed - holds the writer's stderr,
/// and an exited process holds no fd, reaped or not: the pipe's EOF says they have all exited. The
/// writer shares the test binary's process group, so a ^C or a group kill of the binary reaches it.
#[test]
fn a_paused_writer_dropped_unreleased_leaves_no_process() {
    use std::io::Read;
    use std::sync::mpsc;
    let a = App::new();
    a.start("r1");
    let before = a.bytes();
    let mut p = Paused::spawn(&a, &["set", "worker/w1", "1"]);
    // SAFETY: getpgid(2) and getpgrp(2) only read; the writer is unreaped, so its pid is its own
    let (theirs, ours) = unsafe { (sys::getpgid(p.pid as i32), sys::getpgrp()) };
    assert_eq!(theirs, ours, "the paused writer is not in the test binary's process group");
    let mut err = p.child.as_mut().unwrap().stderr.take().unwrap();
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let mut b = Vec::new();
        let _ = tx.send(err.read_to_end(&mut b).map(|_| b));
    });
    assert!(matches!(rx.recv_timeout(Duration::from_millis(50)), Err(mpsc::RecvTimeoutError::Timeout)), "the paused writer's tree let go of its stderr");
    drop(p);
    match rx.recv_timeout(Duration::from_secs(30)) {
        Ok(r) => drop(r.unwrap()),
        Err(_) => panic!("a process of the dropped writer's tree lives on: the writer's stderr is still open"),
    }
    assert!(a.bytes() == before, "a dropped writer wrote");
}

/// Review round 2 (nit): the links are checked again once the lock is held. .router, .router/app, the store or its
/// journal, WAL or shared-memory file replaced by a link while a writer waits for the lock is refused then: nothing is
/// written through the link, the link stays, and the lock is released.
#[test]
fn a_link_made_while_a_writer_waits_is_refused_under_the_lock() {
    for rel in [".router", ".router/app", ".router/app/store.db", ".router/app/store.db-journal", ".router/app/store.db-wal", ".router/app/store.db-shm"] {
        let a = App::new();
        a.start("r1");
        a.ok(&["set", "worker/w1", "1"]);
        let lock = a.dir().join(".lock");
        std::fs::create_dir(&lock).unwrap();
        let (path, target) = (a.main().join(rel), a.d.path().join("target"));
        // a file that is not there yet is linked at once; one that is there is moved and linked
        let beside = !matches!(rel, ".router" | ".router/app" | ".router/app/store.db");
        if beside {
            std::fs::write(&target, "").unwrap();
        }
        let before = a.bytes();
        let q = |p: &Path| common::sh_quote(p.to_str().unwrap());
        let shims = a.d.path().join("sleep-links");
        let make = if beside {
            format!("[ -L {path} ] || ln -s {target} {path}", path = q(&path), target = q(&target))
        } else {
            format!("[ -L {path} ] || {{ mv {path} {target} && ln -s {target} {path}; }}", path = q(&path), target = q(&target))
        };
        shim(&shims, "sleep", &format!("{make}\nrmdir {lock}", lock = q(&lock)));
        let o = a.cmd_shimmed(&shims, &["set", "worker/w1", "2"]).output().unwrap();
        let out = format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr));
        assert_eq!(o.status.code(), Some(2), "{rel} linked while the writer waited: {out}");
        assert!(out.starts_with("router-app: ") && out.contains("symlink"), "{out}");
        assert!(path.is_symlink(), "{rel}: the link was replaced");
        assert!(a.bytes() == before, "{rel}: the store was written through the link");
        if beside {
            assert_eq!(std::fs::read(&target).unwrap(), Vec::<u8>::new(), "{rel}: the link's target was written");
        }
        let mut want = vec!["store.db".to_string()];
        if beside {
            want.push(rel.rsplit('/').next().unwrap().to_string());
        }
        assert_eq!(a.names(), want, "{rel}: the refused writer left its lock or a file");
    }
}

#[test]
fn a_symlinked_app_dir_or_file_is_refused() {
    // .router itself (review round 1 nit): nothing is made through it
    let a = App::new();
    let elsewhere = a.d.path().join("elsewhere");
    std::fs::create_dir_all(&elsewhere).unwrap();
    std::os::unix::fs::symlink(&elsewhere, a.main().join(".router")).unwrap();
    let (code, out) = a.run(&["start", "r1"]);
    assert_eq!(code, Some(2), "a symlinked .router was written through: {out}");
    assert!(out.contains("symlink"), "{out}");
    assert_eq!(std::fs::read_dir(&elsewhere).unwrap().count(), 0, "the link's target was written");

    // the directory
    let a = App::new();
    let elsewhere = a.d.path().join("elsewhere");
    std::fs::create_dir_all(&elsewhere).unwrap();
    std::fs::create_dir_all(a.main().join(".router")).unwrap();
    std::os::unix::fs::symlink(&elsewhere, a.dir()).unwrap();
    let (code, out) = a.run(&["start", "r1"]);
    assert_eq!(code, Some(2), "a symlinked app dir was written through: {out}");
    assert!(out.contains("symlink"), "{out}");
    assert_eq!(std::fs::read_dir(&elsewhere).unwrap().count(), 0, "the link's target was written");

    // the store itself: moved aside and linked
    let a = App::new();
    a.start("r1");
    let target = a.d.path().join("target");
    std::fs::rename(a.db(), &target).unwrap();
    std::os::unix::fs::symlink(&target, a.db()).unwrap();
    let want = std::fs::read(&target).unwrap();
    for args in [&["set", "worker/w1", "1"][..], &["start", "r1"], &["stage", "E-X.W1", "building"]] {
        let (code, out) = a.run(args);
        assert_eq!(code, Some(2), "store.db symlinked: {args:?} went through: {out}");
        assert!(out.contains("symlink"), "{out}");
        assert_eq!(std::fs::read(&target).unwrap(), want, "store.db's target was written");
        assert!(a.db().is_symlink(), "the link was replaced");
    }

    // its journal, WAL and shared-memory file: a link there is refused too, whatever it names
    for f in ["store.db-journal", "store.db-wal", "store.db-shm"] {
        let a = App::new();
        a.start("r1");
        let target = a.d.path().join("target");
        std::fs::write(&target, "x").unwrap();
        std::os::unix::fs::symlink(&target, a.dir().join(f)).unwrap();
        let before = a.bytes();
        for args in [&["set", "worker/w1", "1"][..], &["start", "r1"]] {
            let (code, out) = a.run(args);
            assert_eq!(code, Some(2), "{f} symlinked: {args:?} went through: {out}");
            assert!(out.contains("symlink"), "{out}");
            assert_eq!(std::fs::read(&target).unwrap(), b"x", "{f}'s target was written");
            assert!(a.bytes() == before, "{f}: the store changed");
            assert!(a.dir().join(f).is_symlink(), "the link was replaced");
        }
    }
}

/// Review round 2 (sweep): the script writes only inside a checkout's .router/app. A copy outside any
/// git checkout exits 1 naming it and makes nothing, beside itself or where it was called from; and a
/// store that is not a regular file (a directory here) is a file error: exit 1, nothing written.
#[test]
fn a_copy_outside_a_checkout_or_a_file_that_is_not_regular_is_refused() {
    let a = App::new();
    let loose = a.d.path().join("loose");
    let cwd = a.d.path().join("cwd");
    std::fs::create_dir_all(loose.join("scripts")).unwrap();
    std::fs::create_dir_all(&cwd).unwrap();
    std::fs::copy(a.main().join("scripts/router-app.sh"), loose.join("scripts/router-app.sh")).unwrap();
    // git looks no higher than the test's own directory, wherever the temp dir lives
    let shims = a.d.path().join("git-ceiling");
    let ceiling = common::sh_quote(a.d.path().to_str().unwrap());
    shim(&shims, "git", &format!("GIT_CEILING_DIRECTORIES={ceiling} exec {} \"$@\"", common::sh_quote(a.d.path().join("shim/git").to_str().unwrap())));
    for args in [&["start", "r1"][..], &["show", "items"]] {
        let mut c = a.cmd_at(&loose, args);
        c.current_dir(&cwd).env("PATH", common::test_path(&common::path_with(a.d.path().join("shim")), Some(&shims)));
        let o = c.output().unwrap();
        let out = String::from_utf8_lossy(&o.stderr);
        assert_eq!(o.status.code(), Some(1), "{args:?}: a copy outside a checkout went on: {out}");
        assert!(out.contains("router-app: not inside a git checkout"), "{out}");
        assert_eq!(listing(&cwd), Vec::<String>::new(), "a copy outside a checkout wrote where it was called from");
        assert_eq!(listing(&loose), ["scripts"], "a copy outside a checkout wrote beside itself");
    }

    let a = App::new();
    a.start("r1");
    a.ok(&["set", "worker/w1", "1"]);
    std::fs::remove_file(a.db()).unwrap();
    std::fs::create_dir(a.db()).unwrap();
    for args in [&["set", "worker/w1", "2"][..], &["start", "r2"], &["item", "del", "x"]] {
        let (code, out) = a.run(args);
        assert_eq!(code, Some(1), "store.db a directory: {args:?} went on: {out}");
        assert!(out.starts_with("router-app: ") && out.contains("not a regular file"), "{out}");
        assert_eq!(listing(&a.db()), Vec::<String>::new(), "{args:?} wrote into it");
        assert_eq!(a.names(), ["store.db"], "{args:?} left its lock or a file");
    }
}

/// The production path: a copy in a linked worktree writes the main checkout's store, so the router
/// and its watchdog, wherever they run, feed the one store the app reads.
#[test]
fn a_worktree_copy_writes_the_main_checkouts_store() {
    let a = App::new();
    let main = a.main();
    git(&main, &["add", "."]);
    git(&main, &["commit", "-qm", "base"]);
    git(&main, &["worktree", "add", "-q", "../wt", "-b", "w"]);
    let wt = a.d.path().join("wt");
    let o = a.cmd_at(&wt, &["start", "r1"]).current_dir(&wt).output().unwrap();
    assert!(o.status.success(), "{}", String::from_utf8_lossy(&o.stderr));
    let o = a.cmd_at(&wt, &["stage", "E-X.W1", "building"]).current_dir(&wt).output().unwrap();
    assert!(o.status.success(), "{}", String::from_utf8_lossy(&o.stderr));
    assert_eq!(a.lines().len(), 2, "the worktree copy did not write the main checkout's store");
    assert!(!wt.join(".router").exists(), "the worktree copy wrote a store of its own");
}

#[test]
fn text_with_a_newline_or_quote_stays_one_escaped_line() {
    let a = App::new();
    a.start("r1");
    let text = "line one\nline \"two\"\t\\ end\u{2028} it's ''; DROP TABLE changes; --";
    let json = serde_json::to_string(text).unwrap();
    a.ok(&["set", "question/q1", &json]);
    let alert = serde_json::json!({"headline": "a \"quoted\"\nheadline", "lines": ["one\r\ntwo", "it's"]});
    a.ok(&["alert", &alert.to_string()]);
    for line in a.raw_lines() {
        assert!(!line.contains('\n') && !line.contains('\r'), "a value broke its line: {line:?}");
    }
    let lines = a.lines();
    assert_eq!(lines[1]["value"], text);
    assert_eq!(lines[2]["value"], alert);
    assert_eq!(a.state()["values"]["question/q1"], text, "the state lost the text on its way through SQL");
    assert_state_is_the_log_folded(&a);
    assert_eq!(a.rows("SELECT count(*) AS n FROM changes")[0]["n"], 3, "an injected statement ran");
    // a raw newline in a word is never JSON or a key: refused
    for args in [&["set", "question/q1", "\"a\nb\""][..], &["set", "question/q1\n", "1"], &["start", "r1\nx"], &["del", "question/q1\nx"]] {
        let (code, out) = a.run(args);
        assert_eq!(code, Some(2), "{args:?}: {out}");
    }
    assert_eq!(a.lines().len(), 3);
}

/// The line an alert of `alert` makes at its longest, as the script measures it before the lock (it
/// cannot know n or the time yet): the longest run id (a 32-byte name, its 15-byte date and a 10-digit
/// pid: 59 bytes), a 12-digit n and the 25-byte date.
fn longest_alert_line(alert: &str) -> usize {
    format!(r#"{{"run":"{}","n":999999999999,"at":"{}","op":"alert","value":{alert}}}"#, "x".repeat(59), "x".repeat(25)).len()
}

/// Review round 1 (I2): the cap is 1,024 bytes of the whole line, not of the value. An alert of two
/// lines of 140 euro signs (420 bytes each) and a headline sized to make the line exactly 1,024 bytes
/// goes through; one byte more is refused, and nothing written is over the cap.
#[test]
fn a_line_of_exactly_1024_bytes_is_taken_and_one_byte_more_refused() {
    let a = App::new();
    a.start("r1");
    let e = "€".repeat(140);
    let alert = |h: usize| format!(r#"{{"headline":"{}","lines":["{e}","{e}"]}}"#, "h".repeat(h));
    let fit = 1024 - longest_alert_line(&alert(0));
    assert!((1..80).contains(&fit), "the headline that fits is {fit} bytes");
    assert_eq!(longest_alert_line(&alert(fit)), 1024);
    assert!(alert(fit + 1).len() < 1024, "the value alone is under the cap, so only the whole line can refuse it");

    let before = a.bytes();
    let (code, out) = a.run(&["alert", &alert(fit + 1)]);
    assert_eq!(code, Some(2), "a 1,025-byte line was not refused: {out}");
    assert!(out.contains("1025") && out.contains("1024"), "the refusal does not name the size and the cap: {out}");
    assert!(a.bytes() == before, "a refused alert changed the store");

    a.ok(&["alert", &alert(fit)]);
    let lines = a.lines();
    assert_eq!(lines.last().unwrap()["value"], serde_json::from_str::<serde_json::Value>(&alert(fit)).unwrap());
    for l in a.raw_lines() {
        assert!(l.len() <= 1024, "a written line is {} bytes", l.len());
    }
}

/// Review round 1 (I3): a router or watchdog started from another repository's git hook inherits
/// GIT_DIR, GIT_WORK_TREE and GIT_COMMON_DIR naming that repository. The script clears them, so the
/// store is still the main checkout's and the other repository gets nothing.
#[test]
fn an_inherited_git_dir_never_moves_the_store() {
    let a = App::new();
    let decoy = a.d.path().join("decoy");
    std::fs::create_dir_all(&decoy).unwrap();
    git(&decoy, &["init", "-q", "-b", "main"]);
    std::fs::write(decoy.join("f"), "x").unwrap();
    git(&decoy, &["add", "f"]);
    git(&decoy, &["commit", "-qm", "other"]);
    let o = decoy.display();
    let hostile = [
        ("GIT_DIR", format!("{o}/.git")),
        ("GIT_WORK_TREE", o.to_string()),
        ("GIT_COMMON_DIR", format!("{o}/.git")),
        ("GIT_INDEX_FILE", format!("{o}/.git/index")),
    ];
    for args in [&["start", "r1"][..], &["stage", "E-X.W1", "building"], &["show", "items"]] {
        let out = a.cmd(args).envs(hostile.iter().map(|(k, v)| (k, v))).output().unwrap();
        assert!(out.status.success(), "{args:?}: {}", String::from_utf8_lossy(&out.stderr));
    }
    assert!(!decoy.join(".router").exists(), "the inherited GIT_DIR moved the store into the other repository");
    let ns: Vec<u64> = a.lines().iter().map(|l| l["n"].as_u64().unwrap()).collect();
    assert_eq!(ns, [1, 2], "the main checkout's store did not get both changes");
}

/// One transaction per change: a statement that fails after the change row and the state were written leaves neither -
/// the change lands whole or not at all. A sqlite3 shim hands every read on and, for the write, turns the closing
/// COMMIT into a statement that fails; -bail stops there and the exit rolls the open transaction back. The writer exits
/// 1 naming the error and releases its lock (the writer's own read, a BEGIN ... COMMIT under the lock, is handed on), and the next writer takes the number the failed one would have had.
#[test]
fn a_statement_that_fails_rolls_the_whole_change_back() {
    let a = App::new();
    a.start("r1");
    a.ok(&["set", "worker/w1", "1"]);
    let shims = a.d.path().join("sqlite-fails");
    shim(
        &shims,
        "sqlite3",
        &format!(
            "case \" $* \" in *\" -readonly \"*) exec {} \"$@\";; esac\nsed '/^BEGIN IMMEDIATE;$/,$ s/^COMMIT;$/SELECT * FROM no_such_table;/' | exec {} \"$@\"",
            common::sh_quote(&real("sqlite3")),
            common::sh_quote(&real("sqlite3"))
        ),
    );
    let before = a.bytes();
    let rows = a.raw_lines();
    let state = a.state();
    for args in [&["set", "worker/w1", "2"][..], &["start", "r2"], &["alert", r#"{"headline":"h","lines":["a"]}"#], &["stage", "E-X.W1", "building"]] {
        let o = a.cmd_shimmed(&shims, args).output().unwrap();
        let err = String::from_utf8_lossy(&o.stderr);
        assert_eq!(o.status.code(), Some(1), "{args:?}: {err}");
        assert!(err.starts_with("router-app: cannot write ") && err.contains("no_such_table"), "{args:?}: {err}");
        assert!(a.bytes() == before, "{args:?}: a failed change reached the store");
        assert_eq!(a.raw_lines(), rows, "{args:?}: a change row of a failed change stayed");
        assert_eq!(a.state(), state, "{args:?}: router_state moved");
        assert_eq!(a.rows("SELECT count(*) AS n FROM runs")[0]["n"], 1, "{args:?}: a run of a failed start stayed");
        assert_eq!(a.names(), ["store.db"], "{args:?}: a journal or the lock was left");
    }
    a.ok(&["set", "worker/w1", "3"]);
    let ns: Vec<u64> = a.lines().iter().map(|l| l["n"].as_u64().unwrap()).collect();
    assert_eq!(ns, [1, 2, 3], "a failed writer left a gap or a repeat");
    assert_state_is_the_log_folded(&a);
}

/// A store of another schema, or a file sqlite3 cannot open as a database, is a file error: exit 1 naming it, the file
/// left as it was, no row and no lock; an empty file is a store not yet made.
#[test]
fn a_store_of_another_schema_or_not_a_database_is_refused_and_left_as_it_was() {
    let other = |sql: &str, a: &App| common::sqlite_exec(&a.db(), sql);
    type Make = Box<dyn Fn(&App)>;
    let cases: [(&str, Make); 4] = [
        ("schema 2", Box::new(move |a| other("CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT); INSERT INTO meta VALUES ('schema', '2');", a))),
        ("no schema row", Box::new(move |a| other("CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT);", a))),
        ("no meta table", Box::new(move |a| other("CREATE TABLE notes(x TEXT); INSERT INTO notes VALUES ('mine');", a))),
        ("not a database", Box::new(|a| std::fs::write(a.db(), "this is not a database, not even close, but it is longer than a header\n").unwrap())),
    ];
    for (what, make) in cases {
        let a = App::new();
        std::fs::create_dir_all(a.dir()).unwrap();
        make(&a);
        let before = a.bytes();
        for args in [&["start", "r1"][..], &["set", "worker/w1", "1"], &["item", "del", "x"], &["show", "items"]] {
            let o = a.cmd(args).output().unwrap();
            let err = String::from_utf8_lossy(&o.stderr);
            assert_eq!(o.status.code(), Some(1), "{what}: {args:?} went on: {}{err}", String::from_utf8_lossy(&o.stdout));
            assert!(err.starts_with("router-app: ") && err.contains("store.db") && err.contains("move it aside"), "{what}: {args:?}: {err}");
            assert!(a.bytes() == before, "{what}: {args:?} changed the file");
        }
        assert_eq!(a.names(), ["store.db"], "{what}: a lock or a journal was left");
    }
    // an empty file is a store not yet made: the first start fills it
    let a = App::new();
    std::fs::create_dir_all(a.dir()).unwrap();
    std::fs::write(a.db(), "").unwrap();
    a.start("r1");
    assert_eq!(a.lines().len(), 1);
}

/// No sqlite3 on PATH: exit 1 with one line, before any verb runs (an invalid verb included), and nothing is written -
/// no store, no folder, and no lock.
#[test]
fn no_sqlite3_on_path_exits_1_with_one_line_and_writes_nothing() {
    let a = App::new();
    let bin = a.d.path().join("bin-no-sqlite");
    std::fs::create_dir_all(&bin).unwrap();
    for prog in ["jq", "env", "sed", "dirname", "git", "date", "mkdir", "rmdir", "head", "stat", "sleep"] {
        let found = real(prog);
        if !found.is_empty() {
            std::os::unix::fs::symlink(&found, bin.join(prog)).unwrap();
        }
    }
    a.start("r1");
    let before = a.bytes();
    for args in [&["set", "worker/w1", "1"][..], &["start", "r2"], &["show", "items"], &["frob"], &["inbox", "wait"]] {
        let o = common::cmd("/bin/sh").arg(a.main().join("scripts/router-app.sh")).args(args).env("PATH", &bin).current_dir(a.d.path()).output().unwrap();
        assert_eq!(o.status.code(), Some(1), "{args:?}: {}", String::from_utf8_lossy(&o.stderr));
        assert_eq!(String::from_utf8_lossy(&o.stderr), "router-app: sqlite3 is not on PATH\n", "{args:?}");
        assert!(o.stdout.is_empty());
        assert!(a.bytes() == before, "{args:?} changed the store");
        assert_eq!(a.names(), ["store.db"]);
    }
    // and with no store yet, none is made
    let b = App::new();
    let o =
        common::cmd("/bin/sh").arg(b.main().join("scripts/router-app.sh")).args(["start", "r1"]).env("PATH", &bin).current_dir(b.d.path()).output().unwrap();
    assert_eq!(o.status.code(), Some(1));
    assert!(!b.main().join(".router").exists(), "a refused start made the folders");
}

/// The old JSON files are neither written nor read: a state.json and a log.jsonl already there (even broken ones, which
/// the old script would have refused) stay byte for byte through a start and every verb, and no verb takes a number or a
/// value from them.
#[test]
fn old_state_and_log_files_are_never_touched_or_read() {
    let a = App::new();
    std::fs::create_dir_all(a.dir()).unwrap();
    let state = br#"{"run":"old.20260101-000000.1","n":41,"at":"2026-01-01T00:00:00+00:00","values":{"worker/old":{"state":"busy"}},"alerts":[],"items":{}}"#;
    let log = b"{\"run\":\"old.20260101-000000.1\",\"n\":41}\nnot json at all\n";
    std::fs::write(a.dir().join("state.json"), state).unwrap();
    std::fs::write(a.dir().join("log.jsonl"), log).unwrap();
    let (code, out) = a.run(&["set", "worker/w1", "1"]);
    assert_eq!((code, out.contains("no run; start first")), (Some(2), true), "a verb read the old state: {out}");
    a.start("r1");
    a.ok(&["set", "worker/w1", "2"]);
    a.ok(&["stage", "E-X.W1", "building"]);
    a.ok(&["alert", r#"{"headline":"h","lines":["a"]}"#]);
    a.ok(&["del", "worker/w1"]);
    a.ok(&["sync", "end"]);
    a.start("r2");
    assert_eq!(std::fs::read(a.dir().join("state.json")).unwrap(), state, "state.json changed");
    assert_eq!(std::fs::read(a.dir().join("log.jsonl")).unwrap(), log, "log.jsonl changed");
    assert_eq!(a.names(), ["log.jsonl", "state.json", "store.db"]);
    assert_eq!(a.state()["values"], serde_json::json!({}), "the old state's values reached the store");
    assert_eq!(a.lines().iter().map(|l| l["n"].as_u64().unwrap()).collect::<Vec<_>>(), [1, 2, 3, 4, 5, 6, 1]);
}

/// Review round 1 nits: the router runs the script by its path, so its shebang and mode are part of the contract; and it
/// sets umask 077 whatever its caller's, so the store is the owner's alone: store.db is 0600 and made so by the first
/// write, in the default journal mode (no -wal, no -shm, no journal left).
#[test]
fn the_script_runs_by_its_shebang_and_keeps_the_store_private() {
    let shipped = root().join("scripts/router-app.sh");
    assert!(std::fs::read_to_string(&shipped).unwrap().starts_with("#!/bin/sh\n"), "the script lost its shebang");
    assert_eq!(std::fs::metadata(&shipped).unwrap().mode() & 0o111, 0o111, "the script is not executable");
    let a = App::new();
    let script = a.main().join("scripts/router-app.sh");
    for args in [&["start", "r1"][..], &["stage", "E-X.W1", "building"]] {
        let o = common::cmd("sh")
            .args(["-c", "umask 022; exec \"$0\" \"$@\""])
            .arg(&script)
            .args(args)
            .env("PATH", common::path_with(a.d.path().join("shim")))
            .current_dir(a.d.path())
            .output()
            .unwrap();
        assert!(o.status.success(), "{args:?} run by its path: {}", String::from_utf8_lossy(&o.stderr));
    }
    assert_eq!(a.lines().len(), 2);
    for (p, want) in [(a.main().join(".router"), 0o700), (a.dir(), 0o700), (a.db(), 0o600)] {
        let mode = std::fs::metadata(&p).unwrap().mode() & 0o777;
        assert_eq!(mode, want, "{} is {mode:o} under a caller's umask 022", p.display());
    }
    assert_eq!(a.names(), ["store.db"], "a journal, WAL or shared-memory file was left");
    assert_eq!(a.rows("PRAGMA journal_mode")[0]["journal_mode"], "delete", "the store is not in the default rollback-journal mode");
    // every table of the contract is there, and the schema stays 1
    let tables: Vec<String> = a
        .rows("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
        .iter()
        .map(|r| r["name"].as_str().unwrap().to_string())
        .collect();
    assert_eq!(tables, ["changes", "item_badges", "item_changelog", "item_history", "item_workers", "items", "meta", "router_state", "runs"]);
}
