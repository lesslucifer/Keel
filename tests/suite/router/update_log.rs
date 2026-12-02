//! The watchdog's update-log ticks through `scripts/router-app.sh`, which writes the router's store, `.router/app/store.db`
//! (E-APPHIST.W1): each tick's change rows are read back with the sqlite3 CLI. Also the script's two jq defs that every
//! SQL statement rests on: the SQL literal and the changelog diff.
compiled!();

use super::*;

/// The router's start: a new run.
fn start_run(l: &Launcher) {
    let o = app(l, &["start", "r1"]);
    assert!(o.status.success(), "{o:?}");
}

/// The store's router state: every value as it stands.
fn app_values(l: &Launcher) -> serde_json::Map<String, serde_json::Value> {
    let rows = common::sqlite_rows(&store_db(l), "SELECT \"values\" FROM router_state WHERE one = 1");
    serde_json::from_str::<serde_json::Value>(rows[0]["values"].as_str().unwrap()).unwrap().as_object().unwrap().clone()
}

/// w1 (waiting on a permission, transcript 5 minutes old) in wt and w2 (busy, 1 minute) in wt2.
fn two_workers(l: &Launcher, h: &Path) {
    let mut rows = vec![router_row(l)];
    rows.push(worker_row(l, h, "w1", &sid(1), serde_json::json!({"status": "waiting", "waitingFor": "permission prompt"}), Some(5), &[]));
    rows.push(at(worker_row(l, h, "w2", &sid(2), serde_json::json!({"status": "busy"}), Some(1), &[]), &l.wt2));
    l.set_sessions(&rows);
}

fn tip_of(wt: &Path) -> String {
    String::from_utf8(git(wt, &["log", "-1", "--format=%h"]).stdout).unwrap().trim().to_string()
}

fn keys_of(v: &serde_json::Value) -> Vec<String> {
    v.as_object().unwrap_or_else(|| panic!("not an object: {v}")).keys().cloned().collect()
}

#[test]
fn watchdog_tick_writes_each_live_worker_and_then_the_heartbeat() {
    let l = watchdog_launcher();
    let home = TempDir::new().unwrap();
    let h = home.path();
    two_workers(&l, h);
    let no_run = facts(&l, h);
    start_run(&l);
    let (out, lines) = tick(&l, h);
    assert_eq!(out, no_run, "the facts block changed");
    assert_eq!(ops(&lines), ["set worker/w1", "set worker/w2", "set router"], "{lines:?}");
    // the values the app reads, snapshot-locked: key names and order; active only checked present
    let iso = regex::Regex::new(r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$").unwrap();
    let mut w1 = lines[0]["value"].clone();
    assert_eq!(keys_of(&w1), ["state", "waiting", "session", "branch", "tip", "dirty", "active"], "{w1}");
    let active = w1.as_object_mut().unwrap().remove("active").unwrap();
    assert!(iso.is_match(active.as_str().unwrap()), "{active}");
    assert_eq!(w1, serde_json::json!({"state": "waiting", "waiting": "permission prompt", "session": sid(1), "branch": "w", "tip": tip_of(&l.wt), "dirty": 0}));
    let mut w2 = lines[1]["value"].clone();
    assert_eq!(keys_of(&w2), ["state", "session", "branch", "tip", "dirty", "active"], "{w2}");
    w2.as_object_mut().unwrap().remove("active");
    assert_eq!(w2, serde_json::json!({"state": "busy", "session": sid(2), "branch": "w2", "tip": tip_of(&l.wt2), "dirty": 0}));
    assert_eq!(keys_of(&lines[2]["value"]), ["name", "state", "workers"]);
    assert_eq!(lines[2]["value"], serde_json::json!({"name": "r1", "state": "idle", "workers": 2}));
    assert!(!out.contains("OK run="), "router-app.sh's output reached the facts: {out}");
}

#[test]
fn an_unchanged_tick_writes_only_the_heartbeat() {
    let l = watchdog_launcher();
    let home = TempDir::new().unwrap();
    let h = home.path();
    two_workers(&l, h);
    start_run(&l);
    assert_eq!(tick(&l, h).1.len(), 3);
    for _ in 0..2 {
        let (_, lines) = tick(&l, h);
        assert_eq!(ops(&lines), ["set router"], "{lines:?}");
        assert_eq!(lines[0]["value"], serde_json::json!({"name": "r1", "state": "idle", "workers": 2}));
    }
}

#[test]
fn each_changed_field_writes_one_line_for_its_worker() {
    type Change = fn(&Launcher, &Path);
    let cases: [(&str, Change); 7] = [
        ("state", |l, _| edit_row(l, "w1", |r| r["status"] = "idle".into())),
        ("waiting-for", |l, _| edit_row(l, "w1", |r| r["waitingFor"] = "plan approval".into())),
        ("session", |l, _| edit_row(l, "w1", |r| r["sessionId"] = sid(9).into())),
        ("branch", |l, _| {
            git(&l.wt, &["branch", "-m", "w", "w-renamed"]);
        }),
        ("tip", |l, _| {
            git(&l.wt, &["commit", "-q", "--allow-empty", "-m", "next"]);
        }),
        ("uncommitted count", |l, _| std::fs::write(l.wt.join("new.txt"), "x\n").unwrap()),
        ("last activity", |_, h| {
            let t = std::fs::File::options().write(true).open(h.join(format!(".claude/projects/-p/{}.jsonl", sid(1)))).unwrap();
            t.set_modified(std::time::SystemTime::now() - Duration::from_secs(120)).unwrap();
        }),
    ];
    for (field, change) in cases {
        let l = watchdog_launcher();
        let home = TempDir::new().unwrap();
        let h = home.path();
        two_workers(&l, h);
        start_run(&l);
        assert_eq!(tick(&l, h).1.len(), 3, "{field}");
        let before = app_values(&l)["worker/w1"].clone();
        change(&l, h);
        let (_, lines) = tick(&l, h);
        assert_eq!(ops(&lines), ["set worker/w1", "set router"], "{field}: {lines:?}");
        assert_ne!(lines[0]["value"], before, "{field}");
    }
}

#[test]
fn a_gone_worker_is_deleted_once() {
    let l = watchdog_launcher();
    let home = TempDir::new().unwrap();
    let h = home.path();
    two_workers(&l, h);
    start_run(&l);
    assert_eq!(tick(&l, h).1.len(), 3);
    // a key of the same worker that is not its line (A5's report) is never the watchdog's to delete
    let o = app(&l, &["set", "worker/w2/report", "\"done\""]);
    assert!(o.status.success(), "{o:?}");
    let rows: Vec<serde_json::Value> = l.sessions().into_iter().filter(|r| r["name"] != "w2").collect();
    l.set_sessions(&rows);
    let (_, lines) = tick(&l, h);
    assert_eq!(ops(&lines), ["del worker/w2", "set router"], "{lines:?}");
    let values = app_values(&l);
    assert!(!values.contains_key("worker/w2") && values.contains_key("worker/w2/report"), "{values:?}");
    assert_eq!(ops(&tick(&l, h).1), ["set router"]);
    // a worker that left this repository's worktrees is gone too
    edit_row(&l, "w1", |r| r["cwd"] = "/elsewhere".into());
    let (_, lines) = tick(&l, h);
    assert_eq!(ops(&lines), ["del worker/w1", "set router"], "{lines:?}");
    assert_eq!(lines[1]["value"]["workers"], 0);
}

#[test]
fn a_router_restart_rewrites_every_worker() {
    let l = watchdog_launcher();
    let home = TempDir::new().unwrap();
    let h = home.path();
    two_workers(&l, h);
    start_run(&l);
    assert_eq!(tick(&l, h).1.len(), 3);
    assert_eq!(ops(&tick(&l, h).1), ["set router"]);
    let old = log_lines(&l)[0]["run"].clone();
    start_run(&l);
    let (_, lines) = tick(&l, h);
    assert_eq!(ops(&lines), ["set worker/w1", "set worker/w2", "set router"], "{lines:?}");
    assert!(lines.iter().all(|x| x["run"] != old), "{lines:?}");
}

/// Invariant over generated fleets: whatever sessions come and go, move, repeat a name or change,
/// one facts run names each key at most once, writes the heartbeat once and last, and leaves the
/// state's worker lines equal to the live workers, each holding its first-listed session.
#[test]
fn every_tick_writes_each_key_at_most_once_and_the_heartbeat_last() {
    use std::collections::{BTreeMap, HashSet};
    let l = watchdog_launcher();
    let home = TempDir::new().unwrap();
    let h = home.path();
    start_run(&l);
    let mut rng = Rng(0x2545_f491_4f6c_dd1d);
    let statuses = [
        serde_json::json!({"status": "busy"}),
        serde_json::json!({"status": "idle"}),
        serde_json::json!({"status": "waiting", "waitingFor": "permission prompt"}),
        serde_json::json!({"state": "blocked"}),
    ];
    for t in 0..14u64 {
        let mut rows = vec![router_row(&l)];
        let mut live: BTreeMap<String, String> = BTreeMap::new();
        let mut live_rows = 0;
        for i in 0..6u64 {
            let name = format!("p{i}");
            for c in 0..rng.next() % 3 {
                let cwd = match rng.next() % 4 {
                    0 => PathBuf::from("/elsewhere"),
                    1 => l.wt2.clone(),
                    _ => l.wt.clone(),
                };
                let n = if rng.next().is_multiple_of(2) { i } else { 1000 + t * 100 + i * 10 + c };
                rows.push(at(worker_row(&l, h, &name, &sid(n), statuses[(rng.next() % 4) as usize].clone(), None, &[]), &cwd));
                if cwd != Path::new("/elsewhere") {
                    live_rows += 1;
                    live.entry(name.clone()).or_insert_with(|| sid(n));
                }
            }
        }
        l.set_sessions(&rows);
        let (out, lines) = tick(&l, h);
        let keys: Vec<&str> = lines.iter().map(|x| x["key"].as_str().unwrap()).collect();
        assert_eq!(keys.iter().collect::<HashSet<_>>().len(), keys.len(), "tick {t}: a key twice: {keys:?}");
        assert_eq!(keys.last(), Some(&"router"), "tick {t}: {keys:?}\n{out}");
        let values = app_values(&l);
        let in_state: BTreeMap<String, String> =
            values.iter().filter_map(|(k, v)| k.strip_prefix("worker/").map(|n| (n.to_string(), v["session"].as_str().unwrap_or("").to_string()))).collect();
        assert_eq!(in_state, live, "tick {t}");
        assert_eq!(values["router"]["workers"], live_rows, "tick {t}");
    }
}

#[test]
fn no_run_a_gone_router_or_an_unreadable_list_writes_nothing() {
    let l = watchdog_launcher();
    let home = TempDir::new().unwrap();
    let h = home.path();
    let w1 = worker_row(&l, h, "w1", &sid(1), serde_json::json!({"status": "busy"}), None, &[]);
    l.set_sessions(&[router_row(&l), w1.clone()]);
    // no run: the watchdog never starts one, and makes nothing
    assert!(facts(&l, h).contains("w1: busy"));
    assert!(!l.main.join(".router/app").exists(), "facts made the app dir with no run");
    start_run(&l);
    let n0 = log_lines(&l).len();
    // the router gone: nothing, not even the heartbeat
    l.set_sessions(std::slice::from_ref(&w1));
    assert!(facts(&l, h).contains("is gone"));
    assert_eq!(log_lines(&l).len(), n0, "router gone");
    // the session list unreadable, then not JSON
    l.set_sessions(&[router_row(&l), w1.clone()]);
    std::fs::write(l.state.join("agents-ok"), "0").unwrap();
    assert!(facts(&l, h).contains("cannot be read"));
    assert_eq!(log_lines(&l).len(), n0, "list unreadable");
    std::fs::remove_file(l.state.join("agents-ok")).unwrap();
    std::fs::write(l.state.join("sessions.json"), "not json\n").unwrap();
    assert!(facts(&l, h).contains("cannot be read"));
    assert_eq!(log_lines(&l).len(), n0, "list not JSON");
    // the worktree list unreadable (a git that fails on it, and only on it)
    l.set_sessions(&[router_row(&l), w1.clone()]);
    let real = common::on_path(common::path(), "git", |p| p.is_file()).unwrap();
    let shim = l.state.join("nowt");
    std::fs::create_dir_all(&shim).unwrap();
    std::fs::write(shim.join("git"), format!("#!/bin/sh\ncase \" $* \" in *\" worktree list \"*) exit 1;; esac\nexec '{}' \"$@\"\n", real.display())).unwrap();
    std::fs::set_permissions(shim.join("git"), std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
    let path = common::path_with(&shim);
    let (out, lines) = tick_env(&l, h, &[("PATH", &path)]);
    assert!(out.starts_with("Report to r1.\n") && blocks(&out).is_empty(), "{out}");
    assert!(lines.is_empty(), "worktree list unreadable: {lines:?}");
    // and a whole tick writes again
    assert_eq!(ops(&tick(&l, h).1), ["set worker/w1", "set router"]);
}

#[test]
fn a_failing_log_write_never_drops_the_facts_block() {
    let l = watchdog_launcher();
    let home = TempDir::new().unwrap();
    let h = home.path();
    let fleet = |w1: &str| {
        vec![
            router_row(&l),
            worker_row(&l, h, "w1", &sid(1), serde_json::json!({"status": w1}), None, &[]),
            at(worker_row(&l, h, "w2", &sid(2), serde_json::json!({"status": "idle"}), None, &[]), &l.wt2),
        ]
    };
    // the block the changed fleet prints, taken before any run
    l.set_sessions(&fleet("idle"));
    let block = facts(&l, h);
    l.set_sessions(&fleet("busy"));
    start_run(&l);
    assert_eq!(ops(&tick(&l, h).1), ["set worker/w1", "set worker/w2", "set router"]);
    l.set_sessions(&fleet("idle"));
    let app = l.main.join(".router/app");
    let log = std::fs::read(app.join("store.db")).unwrap();

    // a held lock: one writer waits it out (an instant, counting sleep), and the tick calls no other
    let shim = l.state.join("countsleep");
    std::fs::create_dir_all(&shim).unwrap();
    std::fs::write(shim.join("sleep"), format!("#!/bin/sh\necho \"$1\" >> '{}'\n", l.state.join("sleeps").display())).unwrap();
    std::fs::set_permissions(shim.join("sleep"), std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
    std::fs::create_dir_all(app.join(".lock/99999")).unwrap();
    let path = common::path_with(&shim);
    let (out, lines) = tick_env(&l, h, &[("PATH", &path)]);
    assert_eq!(out, block, "held lock");
    assert!(lines.is_empty());
    let sleeps = std::fs::read_to_string(l.state.join("sleeps")).unwrap_or_default().lines().count();
    assert!((1..=100).contains(&sleeps), "{sleeps} polls: not exactly one writer waited on the lock");
    std::fs::remove_dir_all(app.join(".lock")).unwrap();

    // the app dir a symlink: nothing read or written through it
    let real = l.main.join(".router/app.real");
    std::fs::rename(&app, &real).unwrap();
    std::os::unix::fs::symlink(&real, &app).unwrap();
    let (ok, out) = l.run_env(&["watchdog", "facts", "r1"], &[("HOME", h.to_str().unwrap())]);
    assert!(ok && out == block, "symlinked app dir: {out}");
    assert_eq!(std::fs::read(real.join("store.db")).unwrap(), log, "written through the link");
    std::fs::remove_file(&app).unwrap();
    std::fs::rename(&real, &app).unwrap();

    // no router-app.sh in the router's checkout
    let script = l.main.join("scripts/router-app.sh");
    let off = l.main.join("scripts/router-app.sh.off");
    std::fs::rename(&script, &off).unwrap();
    let (out, lines) = tick(&l, h);
    assert_eq!(out, block, "no script");
    assert!(lines.is_empty());
    std::fs::rename(&off, &script).unwrap();

    // every failure gone, the change is written
    assert_eq!(ops(&tick(&l, h).1), ["set worker/w1", "set router"]);

    // a value over router-app.sh's 512-byte cap (review L2) is clipped by bytes, never refused: the
    // worker keeps its line, the longest strings shortened first
    let l = watchdog_launcher();
    let wide = "\u{1f600}".repeat(50);
    git(&l.wt, &["branch", "-m", "w", &format!("{wide}/{wide}")]);
    let rows = vec![
        router_row(&l),
        worker_row(&l, h, "w1", &sid(1), serde_json::json!({"status": "\u{1f600}".repeat(30), "waitingFor": "\u{1f600}".repeat(80)}), None, &[]),
        at(worker_row(&l, h, "w2", &sid(2), serde_json::json!({"status": "idle"}), None, &[]), &l.wt2),
    ];
    l.set_sessions(&rows);
    let block = facts(&l, h);
    start_run(&l);
    let (out, lines) = tick(&l, h);
    assert_eq!(out, block, "clipped line");
    assert_eq!(ops(&lines), ["set worker/w1", "set worker/w2", "set router"], "{lines:?}");
    let v = &lines[0]["value"];
    let n = serde_json::to_string(v).unwrap().len();
    assert!((509..=512).contains(&n), "{n} bytes: {v}");
    assert_eq!(v["state"], "\u{1f600}".repeat(20), "the shortest string kept whole");
    assert!(format!("{wide}/{wide}").starts_with(v["branch"].as_str().unwrap()));
    assert!("\u{1f600}".repeat(80).starts_with(v["waiting"].as_str().unwrap()));
    // longest first: branch and waiting end within one character's bytes of each other
    let (b, w) = (v["branch"].as_str().unwrap().len(), v["waiting"].as_str().unwrap().len());
    assert!(b.abs_diff(w) <= 4, "branch {b} B, waiting {w} B: not shortened longest first");
    assert_eq!(lines[2]["value"]["workers"], 2);
}

#[test]
fn worker_text_reaches_the_log_as_one_escaped_line() {
    let l = watchdog_launcher();
    let home = TempDir::new().unwrap();
    let h = home.path();
    git(&l.wt, &["branch", "-m", "w", "odd\"quote'x"]);
    let wait = format!("say \"hi\"\nnow\t\u{1}{}", "x".repeat(300));
    l.set_sessions(&[
        router_row(&l),
        worker_row(&l, h, "w1", &sid(1), serde_json::json!({"status": "waiting", "waitingFor": wait}), None, &[]),
        at(worker_row(&l, h, "Bad_Name", &sid(2), serde_json::json!({"status": "busy"}), None, &[]), &l.wt2),
    ]);
    start_run(&l);
    let (out, lines) = tick(&l, h);
    assert!(blocks(&out).iter().any(|b| b.starts_with("Bad_Name: busy")), "{out}");
    assert_eq!(ops(&lines), ["set worker/w1", "set router"], "{lines:?}");
    let want: String = wait.chars().map(|c| if c.is_control() { ' ' } else { c }).take(60).collect();
    assert_eq!(lines[0]["value"]["waiting"], want.as_str());
    assert_eq!(lines[0]["value"]["branch"], "odd\"quote'x");
    assert_eq!(lines[1]["value"]["workers"], 2);
    let raw = log_raw(&l);
    assert_eq!(raw.len(), 3, "{raw:?}");
    assert!(!raw.iter().any(|x| x.chars().any(|c| c.is_control())), "{raw:?}");
}

/// Review L1: a session list that is JSON but not wholly readable (a row that is not an object)
/// writes nothing, so no worker listed after that row is deleted; the block stays as it always was.
#[test]
fn a_partly_readable_session_list_deletes_nothing() {
    let l = watchdog_launcher();
    let home = TempDir::new().unwrap();
    let h = home.path();
    let w1 = worker_row(&l, h, "w1", &sid(1), serde_json::json!({"status": "busy"}), None, &[]);
    let w2 = at(worker_row(&l, h, "w2", &sid(2), serde_json::json!({"status": "busy"}), None, &[]), &l.wt2);
    l.set_sessions(&[router_row(&l), w1.clone(), w2.clone()]);
    start_run(&l);
    assert_eq!(tick(&l, h).1.len(), 3);
    for (what, bad) in [("a number", serde_json::json!(5)), ("a string", serde_json::json!("x")), ("an array", serde_json::json!([1]))] {
        l.set_sessions(&[router_row(&l), w1.clone(), bad, w2.clone()]);
        let (out, lines) = tick(&l, h);
        assert!(lines.is_empty(), "{what}: {lines:?}");
        // the block is the one the step has always printed: the rows read before the bad one
        let b = blocks(&out);
        assert!(b.len() == 1 && b[0].starts_with("w1: busy"), "{what}: {out}");
        assert!(app_values(&l).contains_key("worker/w2"), "{what}");
    }
    // a null row is skipped, as the block has always skipped it: the tick is whole
    l.set_sessions(&[router_row(&l), w1.clone(), serde_json::Value::Null, w2.clone()]);
    let (out, lines) = tick(&l, h);
    assert_eq!(blocks(&out).len(), 2, "{out}");
    assert_eq!(ops(&lines), ["set router"], "{lines:?}");
}

/// Review L2: a value over router-app.sh's 512-byte cap is clipped by bytes, so a worker's line is
/// never refused and never left stale while the worker lives.
#[test]
fn a_value_over_the_cap_is_clipped_by_bytes_never_refused() {
    let l = watchdog_launcher();
    let home = TempDir::new().unwrap();
    let h = home.path();
    l.set_sessions(&[router_row(&l), worker_row(&l, h, "w1", &sid(1), serde_json::json!({"status": "busy"}), None, &[])]);
    start_run(&l);
    assert_eq!(tick(&l, h).1.len(), 2);
    let wide = "\u{1f600}".repeat(60);
    let branch = format!("{wide}/{wide}");
    git(&l.wt, &["branch", "-m", "w", &branch]);
    let (_, lines) = tick(&l, h);
    assert_eq!(ops(&lines), ["set worker/w1", "set router"], "{lines:?}");
    let v = &lines[0]["value"];
    let n = serde_json::to_string(v).unwrap().len();
    assert!((509..=512).contains(&n), "{n} bytes: {v}");
    let b = v["branch"].as_str().unwrap();
    assert!(!b.is_empty() && branch.starts_with(b), "{b}");
    assert_eq!(v["state"], "busy");
    assert_eq!(app_values(&l)["worker/w1"]["branch"], b);
    assert_eq!(ops(&tick(&l, h).1), ["set router"], "a clipped value is the same each tick");
}

/// The character clips of the lines (review test gap): a worker's state 20, waiting 60, branch 120;
/// the router's state 20.
#[test]
fn a_worker_lines_strings_are_clipped_to_their_lengths() {
    let l = watchdog_launcher();
    let home = TempDir::new().unwrap();
    let h = home.path();
    git(&l.wt, &["branch", "-m", "w", &"b".repeat(150)]);
    let mut router = router_row(&l);
    router["status"] = "r".repeat(30).into();
    l.set_sessions(&[router, worker_row(&l, h, "w1", &sid(1), serde_json::json!({"status": "s".repeat(30), "waitingFor": "w".repeat(100)}), None, &[])]);
    start_run(&l);
    let (_, lines) = tick(&l, h);
    assert_eq!(ops(&lines), ["set worker/w1", "set router"], "{lines:?}");
    let v = &lines[0]["value"];
    assert_eq!(v["state"], "s".repeat(20));
    assert_eq!(v["waiting"], "w".repeat(60));
    assert_eq!(v["branch"], "b".repeat(120));
    assert_eq!(lines[1]["value"]["state"], "r".repeat(20));
}

/// The facts block is whole on the hook's stdout before the first log write (review mutant M7: the
/// writes moved ahead of the block survived the suite).
#[test]
fn the_facts_block_is_printed_before_the_first_log_write() {
    let l = watchdog_launcher();
    let home = TempDir::new().unwrap();
    let h = home.path();
    l.set_sessions(&[
        router_row(&l),
        worker_row(&l, h, "w1", &sid(1), serde_json::json!({"status": "busy"}), None, &[]),
        at(worker_row(&l, h, "w2", &sid(2), serde_json::json!({"status": "idle"}), None, &[]), &l.wt2),
    ]);
    let block = facts(&l, h);
    start_run(&l);
    // the fixture's router-app.sh, first called, keeps a copy of what the facts had printed by then
    let script = l.main.join("scripts/router-app.sh");
    let real = l.main.join("scripts/router-app-real.sh");
    std::fs::rename(&script, &real).unwrap();
    let (out, seen) = (l.state.join("facts.out"), l.state.join("seen"));
    std::fs::write(&script, format!("#!/bin/sh\n[ -e '{}' ] || cp \"$FACTS_OUT\" '{}'\nexec '{}' \"$@\"\n", seen.display(), seen.display(), real.display()))
        .unwrap();
    std::fs::set_permissions(&script, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
    let status = l
        .cmd(&["watchdog", "facts", "r1"], &[("HOME", h.to_str().unwrap()), ("FACTS_OUT", out.to_str().unwrap())])
        .stdout(std::fs::File::create(&out).unwrap())
        .stderr(Stdio::null())
        .status()
        .unwrap();
    assert!(status.success());
    assert_eq!(std::fs::read_to_string(&out).unwrap(), block);
    assert_eq!(std::fs::read_to_string(&seen).unwrap(), block, "a log write ran before the block was printed whole");
    assert_eq!(log_lines(&l).len(), 4, "start, two workers, the heartbeat");
}

/// The branches of the line's value no other test reaches (round 1 nit): a status of working, done
/// or none reads busy, idle or unknown, for a worker and for the heartbeat; a sessionId that is not
/// hex gives no session key; a worktree whose .git no longer links here gives no branch, tip or dirty.
#[test]
fn a_worker_line_holds_only_what_the_step_read() {
    let l = watchdog_launcher();
    let home = TempDir::new().unwrap();
    let h = home.path();
    std::fs::write(l.wt2.join(".git"), "gitdir: /nonexistent/evil\n").unwrap();
    let router = |state: serde_json::Value| {
        let mut r = router_row(&l);
        r.as_object_mut().unwrap().remove("status");
        r.as_object_mut().unwrap().extend(state.as_object().unwrap().clone());
        r
    };
    let mut rows = vec![
        router(serde_json::json!({"state": "working"})),
        worker_row(&l, h, "wa", &sid(1), serde_json::json!({"state": "working"}), None, &[]),
        worker_row(&l, h, "wb", &sid(2), serde_json::json!({"state": "done"}), None, &[]),
        worker_row(&l, h, "wc", &sid(3), serde_json::json!({}), None, &[]),
        worker_row(&l, h, "wd", "zzzzzzzz-not-hex", serde_json::json!({"status": "busy"}), None, &[]),
        at(worker_row(&l, h, "we", &sid(5), serde_json::json!({"status": "busy"}), None, &[]), &l.wt2),
    ];
    l.set_sessions(&rows);
    start_run(&l);
    let (out, lines) = tick(&l, h);
    assert_eq!(ops(&lines), ["set worker/wa", "set worker/wb", "set worker/wc", "set worker/wd", "set worker/we", "set router"], "{lines:?}\n{out}");
    let v = |i: usize| lines[i]["value"].clone();
    assert_eq!([v(0)["state"].clone(), v(1)["state"].clone(), v(2)["state"].clone()], ["busy", "idle", "unknown"]);
    assert_eq!(keys_of(&v(3)), ["state", "branch", "tip", "dirty"], "a non-hex session kept: {}", v(3));
    assert_eq!(keys_of(&v(4)), ["state", "session"], "an unlinked worktree read: {}", v(4));
    assert_eq!(v(5)["state"], "busy");
    for (state, want) in [(serde_json::json!({"state": "done"}), "idle"), (serde_json::json!({}), "unknown")] {
        rows[0] = router(state);
        l.set_sessions(&rows);
        let (_, lines) = tick(&l, h);
        assert_eq!(ops(&lines), ["set router"], "{lines:?}");
        assert_eq!(lines[0]["value"]["state"], want);
    }
}

/// A jq def of router-app.sh, as the script holds it between `<name>='` and the next quote.
fn script_def(name: &str) -> String {
    let script = std::fs::read_to_string(root().join("scripts/router-app.sh")).unwrap();
    let start = format!("\n{name}='");
    let at = script.find(&start).unwrap_or_else(|| panic!("router-app.sh has no {name}")) + start.len();
    script[at..at + script[at..].find('\'').unwrap()].to_string()
}

/// jq's text for `program` over `args` (`--arg`/`--argjson` pairs); the test fails on a jq error.
fn jq_out(args: &[&str], program: &str) -> String {
    let o = common::cmd("jq").args(["-n", "-r"]).args(args).arg(program).output().unwrap();
    assert!(o.status.success(), "jq {program}: {}", String::from_utf8_lossy(&o.stderr));
    String::from_utf8(o.stdout).unwrap()
}

/// The SQL literal jq makes (router-app.sh's `sql` def), judged by sqlite3 itself: over generated texts (single
/// quotes, backslashes, percent, astral and combining characters, an escaped NUL and newline as tojson writes them),
/// `SELECT <literal>` run through `sqlite3 -safe` gives back the same text, on one line, with no raw control character.
#[test]
fn a_sql_literal_made_by_jq_reads_back_as_the_same_text() {
    let def = script_def("sql_def");
    let mut rng = Rng(0x9e37_79b9_7f4a_7c15);
    let mut texts = vec![
        "it's".to_string(),
        "''".to_string(),
        "'; DROP TABLE items; --".to_string(),
        "\\".to_string(),
        "100%_done".to_string(),
        "\n.shell echo hi".to_string(),
        ".open /tmp/x".to_string(),
        "\u{1f600} e\u{301} \u{6f22}".to_string(),
        String::new(),
    ];
    texts.extend((0..300).map(|_| rng.sql_text(60)));
    let mut seen_nul = false;
    let mut seen_nl = false;
    for t in texts {
        seen_nul |= t.contains('\0');
        seen_nl |= t.contains('\n');
        // jq's tojson writes the NUL and the newline as escapes; the literal holds that text
        let json = serde_json::to_string(&t).unwrap();
        let literal = jq_out(&["--arg", "t", &json], &format!("{def} $t | sql"));
        let literal = literal.strip_suffix('\n').unwrap();
        assert!(!literal.contains('\n') && !literal.contains('\0'), "a literal spans a line: {literal:?}");
        let o = common::cmd("sqlite3").args(["-batch", "-safe", "-init", "/dev/null", ":memory:"]).arg(format!("SELECT {literal};")).output().unwrap();
        assert!(o.status.success(), "sqlite3 refused {literal:?}: {}", String::from_utf8_lossy(&o.stderr));
        assert_eq!(String::from_utf8(o.stdout).unwrap(), format!("{json}\n"), "{literal:?} does not read back");
        // and the raw text itself, when it is one line without a NUL, as the script's checked words are
        if !t.contains('\n') && !t.contains('\0') {
            let raw = jq_out(&["--arg", "t", &t], &format!("{def} $t | sql"));
            let o = common::cmd("sqlite3")
                .args(["-batch", "-safe", "-init", "/dev/null", ":memory:"])
                .arg(format!("SELECT {};", raw.trim_end_matches('\n')))
                .output()
                .unwrap();
            assert!(o.status.success(), "{}", String::from_utf8_lossy(&o.stderr));
            assert_eq!(String::from_utf8(o.stdout).unwrap(), format!("{t}\n"), "{raw:?}");
        }
    }
    assert!(seen_nul && seen_nl, "the generator never made a NUL or a newline");
}

/// The changelog diff (router-app.sh's `changed` def): over generated item/v2 bodies, the result holds exactly the
/// fields that differ, each as [old, new]; badges and deps are sets (their order alone is no change), an absent deps
/// and parent read as [] and null, and two equal bodies give {}.
#[test]
fn the_changelog_diff_holds_exactly_the_changed_fields() {
    let defs = format!("{}{}", script_def("sql_def"), script_def("changelog_def"));
    let diff = |old: &serde_json::Value, new: &serde_json::Value| -> serde_json::Value {
        let out = jq_out(&["--argjson", "o", &old.to_string(), "--argjson", "n", &new.to_string()], &format!("{defs} changed($o; $n) | tojson"));
        serde_json::from_str(out.trim()).unwrap()
    };
    let mut rng = Rng(0x1234_5678_9abc_def1);
    fn word(rng: &mut Rng) -> String {
        format!("w{}", rng.next() % 5)
    }
    fn body(rng: &mut Rng) -> serde_json::Value {
        let wu = rng.next().is_multiple_of(2);
        let description: Vec<String> = (0..rng.next() % 3).map(|_| word(rng)).collect();
        let status = ["planning", "building", "done"][(rng.next() % 3) as usize];
        let badges: Vec<serde_json::Value> = (0..rng.next() % 4)
            .map(|i| {
                let tone = ["info", "good"][(rng.next() % 2) as usize];
                serde_json::json!({"text": format!("b{i}"), "tone": tone})
            })
            .collect();
        let needs_user = rng.next().is_multiple_of(2);
        let name = word(rng);
        let mut b = serde_json::json!({
            "schema": "item/v2", "code": "c", "type": if wu { "wu" } else { "step" }, "name": name, "description": description,
            "status": status, "badges": badges, "links": [], "actions": [], "needs-user": needs_user,
        });
        if rng.next().is_multiple_of(2) {
            b["parent"] = word(rng).into();
        }
        if wu {
            b["deps"] = (0..rng.next() % 4).map(|i| format!("d{i}")).collect::<Vec<_>>().into();
        }
        b
    }
    let norm = |b: &serde_json::Value, k: &str| -> serde_json::Value {
        match (k, b.get(k)) {
            ("parent", None) => serde_json::Value::Null,
            ("deps", None) => serde_json::json!([]),
            (_, v) => v.cloned().unwrap(),
        }
    };
    let as_set = |v: &serde_json::Value| -> Vec<String> {
        let mut x: Vec<String> = v.as_array().unwrap().iter().map(|e| e.to_string()).collect();
        x.sort();
        x
    };
    let mut changed_any = 0;
    for _ in 0..120 {
        let old = body(&mut rng);
        // no change, and an order-only change
        assert_eq!(diff(&old, &old), serde_json::json!({}), "{old}");
        let mut shuffled = old.clone();
        shuffled["badges"].as_array_mut().unwrap().reverse();
        if let Some(d) = shuffled.get_mut("deps") {
            d.as_array_mut().unwrap().reverse();
        }
        assert_eq!(diff(&old, &shuffled), serde_json::json!({}), "an order alone is a change: {old}");
        let new = body(&mut rng);
        let got = diff(&old, &new);
        let mut want = serde_json::Map::new();
        for k in ["type", "parent", "name", "description", "status", "badges", "links", "actions", "needs-user", "deps"] {
            let (o, n) = (norm(&old, k), norm(&new, k));
            let same = if k == "badges" || k == "deps" { as_set(&o) == as_set(&n) } else { o == n };
            if !same {
                want.insert(k.to_string(), serde_json::json!([o, n]));
            }
        }
        changed_any += usize::from(!want.is_empty());
        assert_eq!(got, serde_json::Value::Object(want), "old {old}\nnew {new}");
        // the schema and the code are never fields of the diff
        let mut renamed = old.clone();
        renamed["code"] = "other".into();
        assert_eq!(diff(&old, &renamed), serde_json::json!({}));
    }
    assert!(changed_any > 60, "the generator made too few changes: {changed_any}");
    // a deps list that is absent is the empty list; an absent parent is null
    let a =
        serde_json::json!({"type": "step", "name": "n", "description": [], "status": "done", "badges": [], "links": [], "actions": [], "needs-user": false});
    let mut b = a.clone();
    b["deps"] = serde_json::json!([]);
    b["parent"] = serde_json::Value::Null;
    assert_eq!(diff(&a, &b), serde_json::json!({}));
    b["parent"] = "e-x".into();
    assert_eq!(diff(&a, &b), serde_json::json!({"parent": [null, "e-x"]}));
}
