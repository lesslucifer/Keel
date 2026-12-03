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
    // E-APPWORK.W1: a gone worker's report goes with its line, in the same tick (it was kept before W1);
    // a report whose worker has no line is deleted too
    for (k, v) in
        [("worker/w2/report", r#"{"at":"2026-12-02T08:00:00Z","text":"done"}"#), ("worker/w9/report", r#"{"at":"2026-12-02T08:00:00Z","text":"old"}"#)]
    {
        let o = app(&l, &["set", k, v]);
        assert!(o.status.success(), "{o:?}");
    }
    let rows: Vec<serde_json::Value> = l.sessions().into_iter().filter(|r| r["name"] != "w2").collect();
    l.set_sessions(&rows);
    let (_, lines) = tick(&l, h);
    assert_eq!(ops(&lines), ["del worker/w2", "del worker/w2/report", "del worker/w9/report", "set router"], "{lines:?}");
    let values = app_values(&l);
    assert!(values.keys().all(|k| !k.starts_with("worker/w2") && !k.starts_with("worker/w9")), "{values:?}");
    assert!(values.contains_key("worker/w1"), "{values:?}");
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
    let mut reported: HashSet<String> = HashSet::new();
    let mut report_lines = 0;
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
                // E-APPWORK.W1: some sessions sent the router a report this tick, some have a transcript with none
                let lines = match rng.next() % 3 {
                    0 => Some(vec![sent("2026-12-02T08:00:00.5Z", 4000 + t, "r1", Some(&format!("report {t} {n}")), "m")]),
                    1 => Some(vec![said("2026-12-02T08:00:00Z", 900, serde_json::json!([{"type": "text", "text": "x"}]))]),
                    _ => None,
                };
                let row = match &lines {
                    Some(x) => worker_row(&l, h, &name, &sid(n), statuses[(rng.next() % 4) as usize].clone(), Some(1), x),
                    None => worker_row(&l, h, &name, &sid(n), statuses[(rng.next() % 4) as usize].clone(), None, &[]),
                };
                if lines.as_ref().is_some_and(|x| x[0].contains("SendMessage")) && cwd != Path::new("/elsewhere") {
                    reported.insert(name.clone());
                }
                rows.push(at(row, &cwd));
                if cwd != Path::new("/elsewhere") {
                    live_rows += 1;
                    live.entry(name.clone()).or_insert_with(|| sid(n));
                }
            }
        }
        l.set_sessions(&rows);
        let (out, lines) = tick(&l, h);
        let keys: Vec<&str> = lines.iter().map(|x| x["key"].as_str().unwrap()).collect();
        report_lines += keys.iter().filter(|k| k.ends_with("/report")).count();
        assert_eq!(keys.iter().collect::<HashSet<_>>().len(), keys.len(), "tick {t}: a key twice: {keys:?}");
        assert_eq!(keys.last(), Some(&"router"), "tick {t}: {keys:?}\n{out}");
        let values = app_values(&l);
        let in_state: BTreeMap<String, String> = values
            .iter()
            .filter(|(k, _)| !k.ends_with("/report"))
            .filter_map(|(k, v)| k.strip_prefix("worker/").map(|n| (n.to_string(), v["session"].as_str().unwrap_or("").to_string())))
            .collect();
        assert_eq!(in_state, live, "tick {t}");
        // E-APPWORK.W1: a report only for a live worker, and only one a transcript of this run gave
        for k in values.keys().filter(|k| k.ends_with("/report")) {
            let n = k.strip_prefix("worker/").unwrap().strip_suffix("/report").unwrap();
            assert!(live.contains_key(n), "tick {t}: {k} outlived its worker");
            assert!(reported.contains(n), "tick {t}: {k} came from nowhere");
        }
        assert_eq!(values["router"]["workers"], live_rows, "tick {t}");
    }
    assert!(report_lines >= 5, "the generated fleets wrote {report_lines} report lines");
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

/// The item/v2 field list every writer program starts with (`def fields` in router-app.sh's texts block); the
/// changelog's `norm` reads it, so the extraction below takes it beside the changelog def.
fn fields_def() -> String {
    let script = std::fs::read_to_string(root().join("scripts/router-app.sh")).unwrap();
    script.lines().find(|l| l.starts_with("def fields: ")).unwrap_or_else(|| panic!("router-app.sh has no def fields")).to_string()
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
    let defs = format!("{}{}{}", fields_def(), script_def("sql_def"), script_def("changelog_def"));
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

// E-APPWORK.W1: the watchdog writes each worker's context, task and last report for the app.

/// A text record of the worker, at `ts`, its usage summing to `ctx`.
fn text_at(ts: &str, ctx: u64) -> String {
    said(ts, ctx, serde_json::json!([{"type": "text", "text": "working"}]))
}

/// One live worker w1 in wt, its transcript `lines` (1 minute old), with the router r1.
fn one_worker(l: &Launcher, h: &Path, lines: &[String]) {
    l.set_sessions(&[router_row(l), worker_row(l, h, "w1", &sid(1), serde_json::json!({"status": "busy"}), Some(1), lines)]);
}

#[test]
fn a_tick_writes_context_task_and_the_last_report() {
    let l = watchdog_launcher();
    let home = TempDir::new().unwrap();
    let h = home.path();
    let w1 = [
        text_at("2026-12-02T08:00:00Z", 1000),
        sent("2026-12-02T08:05:00.123Z", 52000, "r1", Some("W1 plan ready"), "the whole report, longer"),
        text_at("2026-12-02T08:06:00Z", 61000),
    ];
    let w2 = [sent("2026-12-02T08:07:00Z", 9000, "r1", None, "no summary: the message")];
    l.set_sessions(&[
        router_row(&l),
        worker_row(&l, h, "w1", &sid(1), serde_json::json!({"status": "busy"}), Some(1), &w1),
        at(worker_row(&l, h, "w2", &sid(2), serde_json::json!({"status": "idle"}), Some(2), &w2), &l.wt2),
    ]);
    run_record(&l, "w1", &sid(1), "20261202080000", 41, "spawn", "# Brief: e-x-w1 (planner)\n\nReport to r1.\n## Where\n");
    start_run(&l);
    let (_, lines) = tick(&l, h);
    assert_eq!(ops(&lines), ["set worker/w1", "set worker/w1/report", "set worker/w2", "set worker/w2/report", "set router"], "{lines:?}");
    // the values the app reads, snapshot-locked: key names and order
    let v1 = &lines[0]["value"];
    assert_eq!(keys_of(v1), ["state", "session", "branch", "tip", "dirty", "active", "context", "task"], "{v1}");
    assert_eq!(v1["context"], 61000);
    assert_eq!(v1["task"], "Brief: e-x-w1 (planner)");
    assert_eq!(lines[1]["value"], serde_json::json!({"at": "2026-12-02T08:05:00Z", "to": "r1", "text": "W1 plan ready"}));
    assert_eq!(keys_of(&lines[1]["value"]), ["at", "to", "text"]);
    let v2 = &lines[2]["value"];
    assert_eq!(keys_of(v2), ["state", "session", "branch", "tip", "dirty", "active", "context"], "no run dir, no task: {v2}");
    assert_eq!(v2["context"], 9000);
    assert_eq!(lines[3]["value"], serde_json::json!({"at": "2026-12-02T08:07:00Z", "to": "r1", "text": "no summary: the message"}));
    let values = app_values(&l);
    assert_eq!(values["worker/w1/report"]["text"], "W1 plan ready");
    assert_eq!(values["worker/w2"]["context"], 9000);
}

#[test]
fn context_counts_the_last_main_thread_record_only() {
    let l = watchdog_launcher();
    l.commit_config(Some(&keys_config()));
    let home = TempDir::new().unwrap();
    let h = home.path();
    let sidechain = serde_json::json!({"type": "assistant", "isSidechain": true, "timestamp": "2026-12-02T08:02:00Z",
        "message": {"model": "claude-opus", "content": [], "usage": {"input_tokens": 900000, "cache_creation_input_tokens": 0, "cache_read_input_tokens": 0}}});
    let synthetic = serde_json::json!({"type": "assistant", "timestamp": "2026-12-02T08:03:00Z", "isApiErrorMessage": true,
        "message": {"model": "<synthetic>", "content": [{"type": "text", "text": "API Error"}],
            "usage": {"input_tokens": 0, "cache_creation_input_tokens": 0, "cache_read_input_tokens": 0}}});
    let api_error = serde_json::json!({"type": "assistant", "timestamp": "2026-12-02T08:04:00Z", "isApiErrorMessage": true,
        "message": {"model": "claude-opus", "content": [], "usage": {"input_tokens": 777, "cache_creation_input_tokens": 0, "cache_read_input_tokens": 0}}});
    let lines = [text_at("2026-12-02T08:00:00Z", 5000), sidechain.to_string(), synthetic.to_string(), api_error.to_string(), user_line("2026-12-02T08:05:00Z")];
    one_worker(&l, h, &lines);
    run_record(&l, "w1", &sid(1), "20261202080000", 41, "spawn", "# t\n");
    start_run(&l);
    let (_, out) = tick(&l, h);
    assert_eq!(out[0]["value"]["context"], 5000, "{out:?}");
    // the same number status prints, from the same rule
    let (ok, st) = l.run_env(&["status", "w1"], &[("HOME", h.to_str().unwrap()), ("ROUTER_NOW", "1800000000")]);
    assert!(ok && st.contains(" context=5000 "), "{st}");
    // a tail with no usage record: no context field that tick (none carried over)
    one_worker(&l, h, &[user_line("2026-12-02T08:06:00Z"), synthetic.to_string()]);
    let (_, out) = tick(&l, h);
    assert_eq!(ops(&out), ["set worker/w1", "set router"]);
    assert!(out[0]["value"].get("context").is_none(), "{out:?}");
}

#[test]
fn the_task_is_the_live_sessions_run_brief_title() {
    let l = watchdog_launcher();
    let home = TempDir::new().unwrap();
    let h = home.path();
    let tr = [text_at("2026-12-02T08:00:00Z", 100)];
    l.set_sessions(&[
        router_row(&l),
        worker_row(&l, h, "w1", &sid(1), serde_json::json!({"status": "busy"}), Some(1), &tr),
        at(worker_row(&l, h, "w2", &sid(2), serde_json::json!({"status": "busy"}), Some(1), &tr), &l.wt2),
    ]);
    // w1: its own spawn; a newer run of the name for another session; a run of w1-fix for this session
    run_record(&l, "w1", &sid(1), "20261202070000", 41, "spawn", "intro line\n##   Task one  \n# later\n");
    run_record(&l, "w1", &sid(7), "20261202090000", 42, "spawn", "# Another session's\n");
    run_record(&l, "w1-fix", &sid(1), "20261202095959", 43, "spawn", "# The fix worker's\n");
    // w2: a run dir that is a symlink to a real one
    let real = run_record(&l, "w9", &sid(2), "20261202070000", 44, "spawn", "# Through a link\n");
    std::fs::write(real.join("name"), "w2\n").unwrap();
    std::os::unix::fs::symlink(&real, l.main.join(".router/runs/w2-20261202070000-44-spawn")).unwrap();
    start_run(&l);
    let (_, lines) = tick(&l, h);
    assert_eq!(ops(&lines), ["set worker/w1", "set worker/w2", "set router"], "{lines:?}");
    assert_eq!(lines[0]["value"]["task"], "Task one");
    assert!(lines[1]["value"].get("task").is_none(), "a symlinked run dir was read: {}", lines[1]["value"]);
    // a resume of the same session, newer: its brief names the task
    run_record(&l, "w1", &sid(1), "20261202080000", 50, "resume", "###### Resumed title\n");
    let (_, lines) = tick(&l, h);
    assert_eq!(ops(&lines), ["set worker/w1", "set router"]);
    assert_eq!(lines[0]["value"]["task"], "Resumed title");
    // a brief with no heading (seven hashes are none), then a symlinked brief: no task
    let resumed = l.main.join(".router/runs/w1-20261202080000-50-resume");
    std::fs::remove_dir_all(l.main.join(".router/runs/w1-20261202070000-41-spawn")).unwrap();
    std::fs::write(resumed.join("brief.md"), "####### seven\nplain text\n").unwrap();
    let (_, lines) = tick(&l, h);
    assert_eq!(ops(&lines), ["set worker/w1", "set router"]);
    assert!(lines[0]["value"].get("task").is_none(), "{}", lines[0]["value"]);
    let target = l.state.join("elsewhere.md");
    std::fs::write(&target, "# Not a run's own\n").unwrap();
    std::fs::remove_file(resumed.join("brief.md")).unwrap();
    std::os::unix::fs::symlink(&target, resumed.join("brief.md")).unwrap();
    assert_eq!(ops(&tick(&l, h).1), ["set router"], "a symlinked brief was read");
}

#[test]
fn an_unchanged_tick_with_a_report_and_a_task_writes_only_the_heartbeat() {
    let l = watchdog_launcher();
    let home = TempDir::new().unwrap();
    let h = home.path();
    one_worker(&l, h, &[sent("2026-12-02T08:05:00Z", 52000, "r1", Some("done"), "m")]);
    run_record(&l, "w1", &sid(1), "20261202080000", 41, "spawn", "# The task\n");
    start_run(&l);
    assert_eq!(ops(&tick(&l, h).1), ["set worker/w1", "set worker/w1/report", "set router"]);
    for _ in 0..2 {
        assert_eq!(ops(&tick(&l, h).1), ["set router"]);
    }
}

#[test]
fn a_tick_without_a_send_in_the_tail_keeps_the_report() {
    let l = watchdog_launcher();
    let home = TempDir::new().unwrap();
    let h = home.path();
    let mut lines = vec![sent("2026-12-02T08:05:00Z", 52000, "r1", Some("first report"), "m")];
    one_worker(&l, h, &lines);
    start_run(&l);
    assert_eq!(ops(&tick(&l, h).1), ["set worker/w1", "set worker/w1/report", "set router"]);
    // the transcript grows past the 64 KB window with work and no SendMessage: the report stays
    let filler = "x".repeat(1000);
    for i in 0..80 {
        lines.push(said(&format!("2026-12-02T09:{:02}:00Z", i % 60), 60000 + i, serde_json::json!([{"type": "text", "text": filler}])));
    }
    one_worker(&l, h, &lines);
    let (_, out) = tick(&l, h);
    assert_eq!(ops(&out), ["set worker/w1", "set router"], "{out:?}");
    assert_eq!(out[0]["value"]["context"], 60079);
    assert_eq!(app_values(&l)["worker/w1/report"]["text"], "first report");
    // a newer SendMessage replaces it
    lines.push(sent("2026-12-02T10:00:00Z", 70000, "keel-b9", Some("second report"), "m"));
    one_worker(&l, h, &lines);
    let (_, out) = tick(&l, h);
    assert_eq!(ops(&out), ["set worker/w1", "set worker/w1/report", "set router"], "{out:?}");
    assert_eq!(out[1]["value"], serde_json::json!({"at": "2026-12-02T10:00:00Z", "to": "keel-b9", "text": "second report"}));
}

#[test]
fn a_long_report_and_title_are_trimmed_to_fit() {
    let l = watchdog_launcher();
    let home = TempDir::new().unwrap();
    let h = home.path();
    let wide = "\u{1f600}".repeat(150); // 600 bytes
    one_worker(&l, h, &[sent("2026-12-02T08:05:00Z", 52000, &"r".repeat(80), Some(&wide), "m")]);
    let title = "\u{1f600}".repeat(200);
    run_record(&l, "w1", &sid(1), "20261202080000", 41, "spawn", &format!("# {title}\n"));
    start_run(&l);
    let (_, lines) = tick(&l, h);
    assert_eq!(ops(&lines), ["set worker/w1", "set worker/w1/report", "set router"], "{lines:?}");
    let v = &lines[0]["value"];
    let n = serde_json::to_string(v).unwrap().len();
    assert!((509..=512).contains(&n), "{n} bytes: {v}");
    let task = v["task"].as_str().unwrap();
    assert!(!task.is_empty() && task.chars().count() < 120 && title.starts_with(task), "{task}");
    assert_eq!((v["branch"].as_str(), v["state"].as_str()), (Some("w"), Some("busy")), "the task is trimmed first");
    let r = &lines[1]["value"];
    let n = serde_json::to_string(r).unwrap().len();
    assert!((509..=512).contains(&n), "{n} bytes: {r}");
    assert_eq!(r["to"], "r".repeat(60), "the recipient cut to 60");
    let text = r["text"].as_str().unwrap();
    assert!(!text.is_empty() && wide.starts_with(text), "{text}");
    // a value cut to fit is the same next tick, and fits the app's store
    assert_eq!(ops(&tick(&l, h).1), ["set router"]);
    // a short title is kept whole up to 120 characters
    let long = "t".repeat(200);
    std::fs::write(l.main.join(".router/runs/w1-20261202080000-41-spawn/brief.md"), format!("# {long}\n")).unwrap();
    let (_, lines) = tick(&l, h);
    assert_eq!(lines[0]["value"]["task"], "t".repeat(120));
}

/// The item text rule of scripts/router-app.sh, run by jq on `s`: true when every character is visible.
fn app_text_rule(s: &str) -> bool {
    let src = std::fs::read_to_string(root().join("scripts/router-app.sh")).unwrap();
    let texts = src.split("\ntexts='").nth(1).unwrap().split("\n'\n").next().unwrap();
    let o = common::cmd("jq").args(["-n", "--arg", "s", s, &format!("{texts}\n$s | clean")]).output().unwrap();
    assert!(o.status.success(), "{o:?}");
    String::from_utf8(o.stdout).unwrap().trim() == "true"
}

#[test]
fn report_and_task_text_reach_the_store_cleaned() {
    // each character with whether router-app.sh's text rule refuses it (C0, C1, DEL, bidi, zero-width,
    // a format character, a variation selector, a Hangul filler, BOM)
    const CHARS: [(&str, bool); 18] = [
        ("a", false),
        ("Z", false),
        (" ", false),
        ("漢", false),
        ("é", false),
        ("\"", false),
        ("\u{1}", true),
        ("\t", true),
        ("\u{7f}", true),
        ("\u{85}", true),
        ("\u{202e}", true),
        ("\u{2066}", true),
        ("\u{200b}", true),
        ("\u{feff}", true),
        ("\u{ad}", true),
        ("\u{fe0f}", true),
        ("\u{115f}", true),
        ("\u{e0100}", true),
    ];
    let l = watchdog_launcher();
    let home = TempDir::new().unwrap();
    let h = home.path();
    start_run(&l);
    let mut rng = Rng(0x9e37_79b9_7f4a_7c15);
    let gen = |rng: &mut Rng| -> (String, String) {
        let picks: Vec<(&str, bool)> = (0..1 + rng.next() % 40).map(|_| CHARS[(rng.next() % CHARS.len() as u64) as usize]).collect();
        let raw: String = picks.iter().map(|p| p.0).collect();
        let blanked: String = picks.iter().map(|p| if p.1 { " " } else { p.0 }).collect();
        (raw, blanked)
    };
    for i in 0..12u64 {
        let (report, want_report) = gen(&mut rng);
        let (title, want_title) = gen(&mut rng);
        one_worker(&l, h, &[sent("2026-12-02T08:05:00Z", 1000 + i, "r1", Some(&format!("{i} {report}")), "m")]);
        let _ = std::fs::remove_dir_all(l.main.join(".router/runs"));
        run_record(&l, "w1", &sid(1), "20261202080000", 41, "spawn", &format!("# {i} {title}\n"));
        let (_, lines) = tick(&l, h);
        let values = app_values(&l);
        let r = values["worker/w1/report"]["text"].as_str().unwrap();
        let t = values["worker/w1"]["task"].as_str().unwrap();
        assert_eq!(r, format!("{i} {want_report}").trim_end_matches(' '), "round {i}: {report:?}");
        assert_eq!(t, format!("{i} {want_title}").trim_end_matches(' '), "round {i}: {title:?}");
        for s in [r, t] {
            assert!(app_text_rule(s), "round {i}: {s:?} fails router-app.sh's text rule");
        }
        // E-APPHIST.W1: the app's record is the store now, not log.jsonl; its raw text holds no control character
        let db = store_db(&l);
        let stored =
            common::sqlite_rows(&db, "SELECT 'values' AS k, \"values\" AS v FROM router_state WHERE one = 1 UNION ALL SELECT 'text', text FROM item_history");
        for row in &stored {
            let raw = row["v"].as_str().unwrap_or_default();
            assert!(!raw.chars().any(|c| c.is_control() && c != '\n'), "round {i}: {raw:?}");
        }
        assert!(lines.iter().all(|x| x["op"] == "set"), "round {i}: {lines:?}");
    }
    // the rule itself is the one checked: a refused character fails it
    assert!(!app_text_rule("a\u{202e}b") && app_text_rule("a b"));
}

#[test]
fn a_refused_report_line_or_a_held_lock_never_drops_the_block() {
    let l = watchdog_launcher();
    let home = TempDir::new().unwrap();
    let h = home.path();
    one_worker(&l, h, &[sent("2026-12-02T08:05:00Z", 52000, "r1", Some("done"), "m")]);
    let block = facts(&l, h);
    start_run(&l);
    // router-app.sh refuses every report key (exit 2): the line is skipped, the rest is written
    let script = l.main.join("scripts/router-app.sh");
    let real = l.main.join("scripts/router-app-real.sh");
    std::fs::rename(&script, &real).unwrap();
    std::fs::write(&script, format!("#!/bin/sh\ncase \"$2\" in */report) exit 2;; esac\nexec '{}' \"$@\"\n", real.display())).unwrap();
    std::fs::set_permissions(&script, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
    let (out, lines) = tick(&l, h);
    assert_eq!(out, block, "refused report");
    assert_eq!(ops(&lines), ["set worker/w1", "set router"], "{lines:?}");
    std::fs::rename(&real, &script).unwrap();
    // a held lock: nothing written, the block whole, exit 0 (tick asserts it)
    let app = l.main.join(".router/app");
    std::fs::create_dir_all(app.join(".lock/99999")).unwrap();
    let shim = l.state.join("nosleep");
    std::fs::create_dir_all(&shim).unwrap();
    std::fs::write(shim.join("sleep"), "#!/bin/sh\n:\n").unwrap();
    std::fs::set_permissions(shim.join("sleep"), std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
    let path = common::path_with(&shim);
    let (out, lines) = tick_env(&l, h, &[("PATH", &path)]);
    assert_eq!(out, block, "held lock");
    assert!(lines.is_empty(), "{lines:?}");
    std::fs::remove_dir_all(app.join(".lock")).unwrap();
    assert_eq!(ops(&tick(&l, h).1), ["set worker/w1/report", "set router"]);
}

/// Review round 1 blocker (E-APPWORK.W1): the report is the session's, not the name's. A name taken by a
/// new session between two ticks drops the stopped session's report when the new tail holds none, and a
/// new session's own report replaces it.
#[test]
fn a_name_reused_by_a_new_session_drops_the_old_report() {
    let l = watchdog_launcher();
    let home = TempDir::new().unwrap();
    let h = home.path();
    one_worker(&l, h, &[sent("2026-12-02T08:05:00Z", 52000, "r1", Some("old session's report"), "m")]);
    start_run(&l);
    assert_eq!(ops(&tick(&l, h).1), ["set worker/w1", "set worker/w1/report", "set router"]);
    // the same session with no new report keeps it (a_tick_without_a_send_in_the_tail_keeps_the_report)
    l.set_sessions(&[
        router_row(&l),
        worker_row(&l, h, "w1", &sid(2), serde_json::json!({"status": "busy"}), Some(1), &[text_at("2026-12-02T09:00:00Z", 800)]),
    ]);
    let (_, lines) = tick(&l, h);
    assert_eq!(ops(&lines), ["set worker/w1", "del worker/w1/report", "set router"], "{lines:?}");
    assert_eq!(lines[0]["value"]["session"], sid(2));
    assert!(!app_values(&l).contains_key("worker/w1/report"), "the old session's report outlived it");
    assert_eq!(ops(&tick(&l, h).1), ["set router"], "the drop is once");
    // a third session with a report of its own: set, and kept while that session lives
    l.set_sessions(&[
        router_row(&l),
        worker_row(&l, h, "w1", &sid(3), serde_json::json!({"status": "busy"}), Some(1), &[sent("2026-12-02T10:00:00Z", 900, "r1", Some("new"), "m")]),
    ]);
    assert_eq!(ops(&tick(&l, h).1), ["set worker/w1", "set worker/w1/report", "set router"]);
    l.set_sessions(&[
        router_row(&l),
        worker_row(&l, h, "w1", &sid(3), serde_json::json!({"status": "busy"}), Some(1), &[text_at("2026-12-02T10:05:00Z", 950)]),
    ]);
    assert_eq!(ops(&tick(&l, h).1), ["set worker/w1", "set router"]);
    assert_eq!(app_values(&l)["worker/w1/report"]["text"], "new");
}

/// Review round 1 important (E-APPWORK.W1): one malformed assistant record in the tail - a message that
/// is a string, content that is a string, a SendMessage input that is not an object - costs only that
/// record: the context and the report still come from the rest of the tail.
#[test]
fn a_tail_with_a_malformed_record_still_gives_context_and_report() {
    let home = TempDir::new().unwrap();
    let h = home.path();
    let bad = [
        serde_json::json!({"type": "assistant", "timestamp": "2026-12-02T08:06:00Z", "message": "a string"}),
        serde_json::json!({"type": "assistant", "timestamp": "2026-12-02T08:07:00Z", "message": {"content": "a string"}}),
        serde_json::json!({"type": "assistant", "timestamp": "2026-12-02T08:08:00Z", "message": {"content": [{"type": "tool_use", "name": "SendMessage", "input": "x"}]}}),
        serde_json::json!({"type": "assistant", "timestamp": "2026-12-02T08:09:00Z", "message": {"content": [{"type": "tool_use", "name": "SendMessage", "input": {"to": 5}}]}}),
    ];
    for (i, b) in bad.iter().enumerate() {
        let l = watchdog_launcher();
        one_worker(&l, h, &[text_at("2026-12-02T08:00:00Z", 5000), sent("2026-12-02T08:05:00Z", 7000, "r1", Some("the report"), "m"), b.to_string()]);
        start_run(&l);
        let (_, lines) = tick(&l, h);
        assert_eq!(ops(&lines), ["set worker/w1", "set worker/w1/report", "set router"], "record {i}: {lines:?}");
        assert_eq!(lines[0]["value"]["context"], 7000, "record {i}");
        assert_eq!(lines[1]["value"]["text"], "the report", "record {i}");
    }
}
