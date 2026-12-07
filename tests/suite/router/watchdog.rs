//! The watchdog session: its start, its hooks and the facts block it prints.
compiled!();

use super::*;

/// The watchdog's two tool calls as Claude Code 2.1.288 delivered them to the session's own
/// PreToolUse hook (W9 probes P2/P3; ids and paths replaced, recipient renamed r1).
const CAPTURED_WATCHDOG_CRON: &str = r#"{"cwd":"/r","scratchpad_dir":"/t","prompt_id":"p","permission_mode":"default","agent_type":"watchdog","hook_event_name":"PreToolUse","tool_name":"CronCreate","tool_input":{"cron":"*/5 * * * *","prompt":"tick","recurring":true},"tool_use_id":"u1"}"#;
/// The guard run as the watchdog session's hook runs it: with `--arg watchdog_to <to>`.
fn guard_to(to: &str, event: &serde_json::Value) -> Option<String> {
    let mut p = Command::new("jq")
        .args(["-c", "--arg", "watchdog_to", to, "-f"])
        .arg(root().join("scripts/router-guard.jq"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    std::io::Write::write_all(&mut p.stdin.take().unwrap(), event.to_string().as_bytes()).unwrap();
    decision(event, p.wait_with_output().unwrap())
}

#[test]
fn router_guard_admits_the_two_watchdog_shapes_in_plain_words_only() {
    for ok in [
        "keel router worker watchdog start r1",
        "keel router worker watchdog stop r1",
        "keel router worker watchdog start keel-e-router3-63",
        "keel router worker watchdog start r1 --model opencode-go/hy4-flash --profile opengo",
        "keel router worker watchdog start r1 --profile opengo --model opencode-go/hy4-flash",
        "keel router worker watchdog start r1 --model haiku",
    ] {
        assert_eq!(bash(ok), None, "guard denied {ok:?}");
    }
    let long = format!("keel router worker watchdog start {}", "a".repeat(33));
    let model81 = "a".repeat(81);
    // the model word is one rule in the guard and the launcher: 80 characters at most (E-RUNFIX.W7 review)
    let model80 = "a".repeat(80);
    assert_eq!(bash(&format!("keel router worker watchdog start r1 --model {model80}")), None, "guard denied a 80-character model");
    for no in [
        "keel router worker watchdog",
        "keel router worker watchdog start",
        "keel router worker watchdog stop",
        "keel router worker watchdog start r1 r2",
        "keel router worker watchdog start R1",
        "keel router worker watchdog start r.1",
        "keel router worker watchdog start ..",
        "keel router worker watchdog start -r1",
        "keel router worker watchdog start \"r1\"",
        "keel router worker watchdog start $USER",
        "keel router worker watchdog start r1 --model",
        "keel router worker watchdog start r1 --model Opus",
        "keel router worker watchdog start r1 --profile Bad",
        "keel router worker watchdog start r1 --bogus x",
        "keel router worker watchdog start r1 --model a b",
        "keel router worker watchdog facts r1",
        "keel router worker watchdog restart r1",
        "keel router worker watchdogx start r1",
        long.as_str(),
        &format!("keel router worker watchdog start r1 --model {model81}"),
    ] {
        assert!(bash(no).is_some(), "guard allowed {no:?}");
    }
    assert!(bash("keel router worker watchdog facts r1").unwrap().contains("watchdog start <router-name> [--model <name>] [--profile <id>]"));
}

#[test]
fn guard_run_with_a_watchdog_recipient_allows_only_the_scheduler_and_a_message_to_that_name() {
    let cron: serde_json::Value = serde_json::from_str(CAPTURED_WATCHDOG_CRON).unwrap();
    let send: serde_json::Value = serde_json::from_str(CAPTURED_WATCHDOG_SEND).unwrap();
    for agent in [Some("watchdog"), Some("router"), None] {
        let as_agent = |mut e: serde_json::Value| {
            match agent {
                Some(a) => e["agent_type"] = a.into(),
                None => {
                    e.as_object_mut().unwrap().remove("agent_type");
                }
            }
            e
        };
        assert_eq!(guard_to("r1", &as_agent(cron.clone())), None, "{agent:?}: CronCreate");
        assert_eq!(guard_to("r1", &as_agent(send.clone())), None, "{agent:?}: SendMessage to r1");
        let mut other = send.clone();
        other["tool_input"]["to"] = "w1".into();
        let mut missing = send.clone();
        missing["tool_input"].as_object_mut().unwrap().remove("to");
        let mut number = send.clone();
        number["tool_input"]["to"] = 1.into();
        let mut recipient_only = send.clone();
        recipient_only["tool_input"]["to"] = "w1".into();
        recipient_only["tool_input"]["recipient"] = "r1".into();
        for (what, e) in [("another to", other), ("no to", missing), ("non-string to", number), ("to w1, recipient r1", recipient_only)] {
            let why = guard_to("r1", &as_agent(e)).unwrap_or_else(|| panic!("{agent:?}: {what} allowed"));
            assert!(why.contains("watchdog guard"), "{why}");
        }
        for (tool, input) in [
            ("Bash", serde_json::json!({"command": "git status"})),
            ("Read", serde_json::json!({"file_path": "/r/x"})),
            ("Write", serde_json::json!({"file_path": "/r/.router/briefs/x.md"})),
            ("Agent", serde_json::json!({"prompt": "x"})),
            ("CronDelete", serde_json::json!({"id": "x"})),
        ] {
            let mut e = cron.clone();
            e["tool_name"] = tool.into();
            e["tool_input"] = input;
            assert!(guard_to("r1", &as_agent(e)).is_some(), "{agent:?}: {tool} allowed");
        }
        assert!(guard_to("", &as_agent(cron.clone())).is_some(), "{agent:?}: an empty recipient allowed CronCreate");
        assert!(guard_to("", &as_agent(send.clone())).is_some(), "{agent:?}: an empty recipient allowed a message");
        // review r2 I1: only the tick's shape is admitted; a repeat of that same call passes
        for (k, v) in [
            ("cron", serde_json::json!("* * * * *")),
            ("cron", serde_json::json!("*/1 * * * *")),
            ("prompt", serde_json::json!("tick and message w1")),
            ("recurring", serde_json::json!(false)),
            ("recurring", serde_json::Value::Null),
        ] {
            let mut e = cron.clone();
            e["tool_input"][k] = v.clone();
            assert!(guard_to("r1", &as_agent(e)).is_some(), "{agent:?}: CronCreate with {k} = {v} allowed");
        }
    }
}

#[test]
fn watchdog_session_loads_local_settings_only_and_defines_its_agent_inline() {
    let l = watchdog_launcher();
    let (ok, out) = l.run(&["watchdog", "start", "r1"]);
    assert!(ok, "{out}");
    let (_, a) = watchdog_argv(&l.state, "r1");
    let agents: serde_json::Value = serde_json::from_str(&option(&a, "--agents")).unwrap();
    let obj = agents.as_object().unwrap();
    assert_eq!(obj.keys().collect::<Vec<_>>(), ["watchdog"]);
    let w = &agents["watchdog"];
    assert!(!w["description"].as_str().unwrap().is_empty() && !w["prompt"].as_str().unwrap().is_empty(), "{w}");
    assert_eq!(w["tools"], serde_json::json!(["SendMessage", "CronCreate"]));
    assert!(w["prompt"].as_str().unwrap().contains("untrusted"), "{w}");
    assert!(!root().join(".claude/agents/watchdog.md").exists());
}

#[test]
fn watchdog_starts_as_a_background_session_whose_hooks_carry_the_routers_name() {
    let l = watchdog_launcher();
    let (ok, out) = l.run(&["watchdog", "start", "r1"]);
    assert!(ok, "{out}");
    let row = l.sessions().into_iter().find(|r| r["name"] == "watchdog-r1").unwrap();
    assert_eq!(
        out,
        format!("RUNNING name=watchdog-r1 id={} session={} router=r1 model=haiku every=5m\n", row["id"].as_str().unwrap(), row["sessionId"].as_str().unwrap())
    );
    let (dir, a) = watchdog_argv(&l.state, "r1");
    assert_eq!(dir, l.main.to_str().unwrap(), "started outside the router checkout");
    for no in ["-p", "--print", "--resume", "--session-id", "--effort", "--permission-mode", "--disallowedTools"] {
        assert!(!a.iter().any(|x| x == no), "{no} in {a:?}");
    }
    assert!(!a.iter().any(|x| x.starts_with("Bash(")), "a worker grant reached the watchdog: {a:?}");

    let (prompt_hook, tool_hook) = watchdog_hooks(&a);
    for c in [&prompt_hook, &tool_hook] {
        assert!(!c.contains('$'), "a hook reads the environment: {c}");
    }
    let home = TempDir::new().unwrap();
    let path = common::path().to_string();
    let o = run_hook(&l, &prompt_hook, &path, home.path(), "{\"prompt\":\"tick\"}");
    assert!(o.status.success(), "{o:?}");
    // review r1 B1: with no ROUTER_CLAUDE and no claude under HOME, the hook still reads the session list
    assert_eq!(String::from_utf8_lossy(&o.stdout), "Report to r1.\nNo live worker.\n", "{o:?}");

    let verdict = |o: Output| -> Option<String> { decision(&serde_json::json!({}), o) };
    assert_eq!(verdict(run_hook(&l, &tool_hook, &path, home.path(), CAPTURED_WATCHDOG_SEND)), None);
    assert_eq!(verdict(run_hook(&l, &tool_hook, &path, home.path(), CAPTURED_WATCHDOG_CRON)), None);
    assert!(verdict(run_hook(&l, &tool_hook, &path, home.path(), &CAPTURED_WATCHDOG_SEND.replace("\"to\":\"r1\"", "\"to\":\"w1\""))).is_some());
    // it is the session's only tool hook: a guard that cannot run or parse denies
    assert_eq!(run_hook(&l, &tool_hook, "/nonexistent", home.path(), CAPTURED_WATCHDOG_SEND).status.code(), Some(2), "jq missing");
    assert_eq!(run_hook(&l, &tool_hook, &path, home.path(), "not json").status.code(), Some(2), "payload not JSON");

    // a start the CLI refuses is reported dead
    let l = watchdog_launcher();
    std::fs::write(l.state.join("refuse"), "Error: not logged in\n").unwrap();
    let (ok, out) = l.run(&["watchdog", "start", "r1"]);
    assert!(!ok && out.starts_with("DEAD name=watchdog-r1 exit=1") && out.contains("Error: not logged in"), "{out}");
}

#[test]
fn watchdog_start_refuses_a_bad_name_an_unlisted_router_and_a_second_start() {
    let l = watchdog_launcher();
    let path = l.fast_path();
    let long = "a".repeat(33);
    let model81 = "a".repeat(81);
    for (args, why) in [
        (vec!["watchdog", "start", "R1"], "bad router name"),
        (vec!["watchdog", "start", long.as_str()], "bad router name"),
        (vec!["watchdog", "start"], "watchdog start <router-name> [--model <name>] [--profile <id>] | stop <router-name>"),
        (vec!["watchdog", "restart", "r1"], "watchdog start <router-name> [--model <name>] [--profile <id>] | stop <router-name>"),
        (vec!["watchdog", "start", "r1", "--model"], "watchdog start <router-name> [--model <name>] [--profile <id>] | stop <router-name>"),
        // an explicitly empty value is refused, never read as absent (E-RUNFIX.W7 review)
        (vec!["watchdog", "start", "r1", "--model", ""], "watchdog start <router-name> [--model <name>] [--profile <id>] | stop <router-name>"),
        (vec!["watchdog", "start", "r1", "--profile", ""], "watchdog start <router-name> [--model <name>] [--profile <id>] | stop <router-name>"),
        (vec!["watchdog", "start", "r1", "--model", "Opus"], "model must be a plain model name"),
        (vec!["watchdog", "start", "r1", "--model", model81.as_str()], "at most 80 characters"),
        (
            vec!["watchdog", "start", "r1", "--model", "haiku", "--model", "opus"],
            "watchdog start <router-name> [--model <name>] [--profile <id>] | stop <router-name>",
        ),
        (vec!["watchdog", "start", "r1", "--profile", "nope"], "no profile nope in .keel/config.toml at HEAD"),
        (vec!["watchdog", "start", "r1", "--profile", "default"], "profile default has no settings file"),
        (vec!["watchdog", "start", "r2"], "router r2 is not listed"),
        (vec!["watchdog", "stop", "r1"], "worker watchdog-r1 is not running"),
        (vec!["spawn", "watchdog", l.wt.to_str().unwrap(), ".router/briefs/b.md", "opus"], "the name watchdog is reserved"),
        (vec!["spawn", "watchdog-x", l.wt.to_str().unwrap(), ".router/briefs/b.md", "opus"], "the name watchdog-x is reserved"),
    ] {
        let (ok, out) = l.run_env(&args, &[("PATH", &path)]);
        assert!(!ok && out.contains(why), "{args:?}: {out}");
    }
    assert_eq!(l.starts("watchdog-r1") + l.starts("watchdog-r2"), 0);
    assert!(l.run(&["watchdog", "start", "r1"]).0);
    let (ok, out) = l.run(&["watchdog", "start", "r1"]);
    assert!(!ok && out.contains("watchdog-r1 is already running"), "{out}");
    assert_eq!(l.starts("watchdog-r1"), 1);
    std::fs::write(l.state.join("agents-ok"), "0").unwrap();
    let (ok, out) = l.run(&["watchdog", "start", "r1"]);
    assert!(!ok && out.contains("cannot list sessions (claude agents --json)"), "{out}");
    std::fs::remove_file(l.state.join("agents-ok")).unwrap();
    // no watchdog model in the committed policy: workers still spawn, the watchdog does not start
    let l = watchdog_launcher();
    l.commit_config(Some(&WATCHDOG_POLICY.replace("watchdog_model = \"haiku\"\n", "")));
    let (ok, out) = l.run(&["watchdog", "start", "r1"]);
    assert!(!ok && out.contains("no watchdog model: [router] watchdog_model"), "{out}");
    assert!(l.run(&["spawn", "w1", l.wt.to_str().unwrap(), ".router/briefs/b.md", "opus"]).0);
}

#[test]
fn watchdog_starts_on_a_profile_model_with_an_owner_only_merged_settings() {
    use super::profiles::{with_profiles, PROFILES_ROUTER};
    let l = launcher();
    let _f = with_profiles(&l, PROFILES_ROUTER);
    l.set_sessions(&[router_row(&l)]);
    let (ok, out) = l.run(&["watchdog", "start", "r1", "--model", "opencode-go/glm-5.3", "--profile", "opengo"]);
    assert!(ok && out.contains("model=opencode-go/glm-5.3") && out.contains("profile=opengo"), "{out}");
    let (dir, a) = watchdog_argv_with(&l.state, "r1", "opencode-go/glm-5.3");
    assert_eq!(dir, l.main.to_str().unwrap(), "started outside the router checkout");
    let v = option(&a, "--settings");
    let s: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(&v).unwrap()).unwrap();
    assert_eq!(s["env"]["ANTHROPIC_BASE_URL"], "https://opencode.ai/inference/anthropic", "{s}");
    assert!(s["hooks"]["UserPromptSubmit"].is_array() && s["hooks"]["PreToolUse"].is_array(), "{s}");
    assert_eq!(s["env"].get("ANTHROPIC_MODEL"), None, "the profile's model reaches env: {s}");
    // E-SANDBOXCLEAN.W1 review: the guarded env keys are one list for both overlays; the file's agent socket and token never reach the watchdog
    for k in ["SSH_AUTH_SOCK", "GH_TOKEN"] {
        assert_eq!(s["env"].get(k), None, "the profile's {k} reaches the watchdog: {s}");
    }
    // E-SANDBOXCLEAN.W2: the file's sandbox is replaced by the launcher's off switch, as the worker's overlay
    // does, so the profile's own sandbox (enabled:true, any allowWrite) never reaches the watchdog's copy
    assert_eq!(s["sandbox"], serde_json::json!({"enabled": false}), "the profile's sandbox reaches the watchdog: {s}");
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(std::fs::metadata(&v).unwrap().permissions().mode() & 0o777, 0o600, "{v}");
    }
    let (ok, out) = l.run(&["watchdog", "stop", "r1"]);
    assert!(ok, "{out}");
    assert!(!std::path::Path::new(&v).exists(), "the merged settings outlived the watchdog");
    // the model defaults to the profile's first when --model is absent
    let (ok, out) = l.run(&["watchdog", "start", "r1", "--profile", "opengo"]);
    assert!(ok && out.contains("model=opencode-go/glm-5.3"), "{out}");
    assert!(l.run(&["watchdog", "stop", "r1"]).0);
    // the model word's 80-character boundary: the guard and the launcher admit the same one
    let model80 = "a".repeat(80);
    let (ok, out) = l.run(&["watchdog", "start", "r1", "--profile", "opengo", "--model", &model80]);
    assert!(ok && out.contains(&format!("model={model80}")), "{out}");
    assert!(l.run(&["watchdog", "stop", "r1"]).0);
}

#[test]
fn worker_policy_reads_an_optional_watchdog_model() {
    let l = launcher();
    let wt = l.wt.to_str().unwrap();
    let base = WATCHDOG_POLICY.replace("watchdog_model = \"haiku\"\n", "");
    for (config, spawns, watchdog) in [
        (WATCHDOG_POLICY.to_string(), true, true),
        (base.clone(), true, false),
        (format!("{base}watchdog_model = \"opencode-go/hy4-flash\"\n"), true, true),
        (format!("{WATCHDOG_POLICY}watchdog_model = \"opus\"\n"), false, false),
        (format!("{base}watchdog_model = haiku\n"), false, false),
        (format!("{base}watchdog_model = \"Haiku\"\n"), false, false),
        (format!("{base}\n[router]\nwatchdog_model = \"haiku\"\n"), false, false),
    ] {
        l.commit_config(Some(&config));
        l.set_sessions(&[router_row(&l)]);
        let (ok, out) = l.run(&["spawn", "w1", wt, ".router/briefs/b.md", "opus"]);
        assert_eq!(ok, spawns, "{config}: {out}");
        let (ok, out) = l.run(&["watchdog", "start", "r1"]);
        assert_eq!(ok, watchdog, "{config}: {out}");
        if !spawns {
            assert!(out.contains("the worker policy in .keel/config.toml at HEAD of"), "{config}: {out}");
        }
    }
}

#[test]
fn watchdog_facts_hold_one_block_per_live_worker_of_this_repository() {
    let l = watchdog_launcher();
    let home = TempDir::new().unwrap();
    let h = home.path();
    assert_eq!(facts(&l, h), "Report to r1.\nNo live worker.\n");
    let mut rows = l.sessions();
    rows.push(worker_row(
        &l,
        h,
        "w1",
        &sid(1),
        serde_json::json!({"status": "busy"}),
        Some(1),
        &[assistant(serde_json::json!([{"type": "text", "text": "working on it"}]))],
    ));
    let mut w2 = worker_row(&l, h, "w2", &sid(2), serde_json::json!({"status": "busy"}), Some(2), &[]);
    w2["cwd"] = l.wt2.to_str().unwrap().into();
    rows.push(w2);
    rows.push(serde_json::json!({"id": "f0", "sessionId": sid(3), "name": "foreign", "cwd": "/elsewhere", "kind": "background", "status": "idle"}));
    rows.push(serde_json::json!({"id": "i0", "sessionId": sid(4), "name": "inter", "cwd": l.wt, "kind": "interactive", "status": "idle"}));
    rows.push(serde_json::json!({"id": "wd0", "sessionId": sid(5), "name": "watchdog-r1", "cwd": l.main, "kind": "background", "status": "busy"}));
    // review r1 I2: another router's watchdog, in a sibling worktree, is no worker
    rows.push(serde_json::json!({"id": "wd1", "sessionId": sid(6), "name": "watchdog-r2", "cwd": l.wt2, "kind": "background", "status": "idle"}));
    l.set_sessions(&rows);
    let out = facts(&l, h);
    assert!(out.starts_with("Report to r1.\n"), "{out}");
    let b = blocks(&out);
    assert_eq!(b.len(), 2, "{out}");
    assert!(b[0].starts_with("w1: busy") && b[0].contains("  - working on it") && b[1].starts_with("w2: busy"), "{out}");
    assert!(b[0].contains(" · w · ") && b[1].contains(" · w2 · "), "branch missing: {out}");
    rows.retain(|r| r["name"] != "w2");
    l.set_sessions(&rows);
    assert_eq!(blocks(&facts(&l, h)).len(), 1);
}

#[test]
fn watchdog_facts_mark_an_idle_worker_done_and_a_blocked_or_quiet_one_stuck() {
    let l = watchdog_launcher();
    let home = TempDir::new().unwrap();
    let h = home.path();
    let mut rows = l.sessions();
    for (name, n, status, quiet) in [
        ("busy14", 1, serde_json::json!({"status": "busy", "state": "working"}), 14),
        ("busy16", 2, serde_json::json!({"status": "busy", "state": "working"}), 16),
        ("idle", 3, serde_json::json!({"status": "idle", "state": "done"}), 40),
        ("prompt", 4, serde_json::json!({"status": "waiting", "waitingFor": "permission prompt", "state": "blocked"}), 0),
        ("blocked", 5, serde_json::json!({"state": "blocked"}), 0),
        ("working", 6, serde_json::json!({"state": "working"}), 1),
        // E-ROUTER3.W5 (W8 result): a finished review worker was listed idle with state blocked
        ("review", 7, serde_json::json!({"status": "idle", "state": "blocked"}), 0),
    ] {
        rows.push(worker_row(&l, h, name, &sid(n), status, Some(quiet), &[]));
    }
    l.set_sessions(&rows);
    let out = facts(&l, h);
    let state = |name: &str| -> String {
        let b = blocks(&out).into_iter().find(|b| b.starts_with(&format!("{name}: "))).unwrap_or_else(|| panic!("no {name} in {out}"));
        b[name.len() + 2..].split(" · ").next().unwrap().to_string()
    };
    assert_eq!(state("busy14"), "busy");
    assert_eq!(state("busy16"), "STUCK (quiet 16m)");
    assert_eq!(state("idle"), "DONE");
    assert_eq!(state("prompt"), "STUCK (permission prompt)");
    assert_eq!(state("blocked"), "STUCK (blocked)");
    assert_eq!(state("working"), "busy");
    assert_eq!(state("review"), "DONE");
    // done and stuck first, busy last, in list order within each
    let order: Vec<String> = blocks(&out).iter().map(|b| b.split(':').next().unwrap().to_string()).collect();
    assert_eq!(order, ["busy16", "idle", "prompt", "blocked", "review", "busy14", "working"], "{out}");
}

#[test]
fn watchdog_ends_on_stop_and_when_the_router_is_gone() {
    let l = watchdog_launcher();
    let home = TempDir::new().unwrap();
    assert!(l.run(&["spawn", "w1", l.wt.to_str().unwrap(), ".router/briefs/b.md", "opus"]).0);
    assert!(l.run(&["watchdog", "start", "r1"]).0);
    let id = |n: &str| l.sessions().iter().find(|r| r["name"] == n).unwrap()["id"].as_str().unwrap().to_string();
    let (w1, wd) = (id("w1"), id("watchdog-r1"));
    let cli = |from: usize| -> Vec<Vec<String>> { calls(&l.state)[from..].iter().map(|(_, a)| a.clone()).filter(|a| a[0] == "stop" || a[0] == "rm").collect() };

    let n0 = calls(&l.state).len();
    let (ok, out) = l.run(&["watchdog", "stop", "r1"]);
    assert!(ok && out.starts_with(&format!("STOPPED name=watchdog-r1 id={wd} ")), "{out}");
    assert_eq!(cli(n0), [vec!["stop".to_string(), wd.clone()], vec!["rm".to_string(), wd]]);

    // the router leaves: the next facts run stops the watchdog, and only it
    assert!(l.run(&["watchdog", "start", "r1"]).0);
    let wd = id("watchdog-r1");
    let rows: Vec<serde_json::Value> = l.sessions().into_iter().filter(|r| r["name"] != "r1").collect();
    l.set_sessions(&rows);
    let n0 = calls(&l.state).len();
    let out = facts(&l, home.path());
    assert_eq!(cli(n0), [vec!["stop".to_string(), wd]]);
    assert!(blocks(&out).is_empty() && !out.contains("w1"), "{out}");
    assert!(l.sessions().iter().any(|r| r["id"] == w1.as_str()));

    // an unreadable list stops nothing
    std::fs::write(l.state.join("agents-ok"), "0").unwrap();
    let n0 = calls(&l.state).len();
    let out = facts(&l, home.path());
    assert!(out.contains("cannot be read"), "{out}");
    assert!(cli(n0).is_empty());
}

#[test]
fn fact_block_states_a_worker_from_its_transcript_tail_within_its_bound() {
    let l = watchdog_launcher();
    let home = TempDir::new().unwrap();
    let h = home.path();
    let mut rows = l.sessions();
    // the last six items in order; a tool item; non-JSON skipped; thinking skipped
    let mut lines: Vec<String> = (1..=8).map(|i| assistant(serde_json::json!([{"type": "text", "text": format!("step {i}")}]))).collect();
    lines.push("not json".into());
    lines.push(assistant(
        serde_json::json!([{"type": "thinking", "thinking": "secret"}, {"type": "tool_use", "name": "Bash", "input": {"command": "cargo test"}}]),
    ));
    lines.push(serde_json::json!({"type": "user", "message": {"role": "user", "content": "do it"}}).to_string());
    rows.push(worker_row(&l, h, "w1", &sid(1), serde_json::json!({"status": "busy"}), Some(0), &lines));
    // a transcript longer than the 64 KB window: its cut first line is ignored
    let big = "x".repeat(70_000);
    rows.push(worker_row(
        &l,
        h,
        "w2",
        &sid(2),
        serde_json::json!({"status": "busy"}),
        Some(0),
        &[assistant(serde_json::json!([{"type": "text", "text": big}])), assistant(serde_json::json!([{"type": "text", "text": "after the big one"}]))],
    ));
    // a quiet transcript whose subagent wrote lately: not quiet
    rows.push(worker_row(&l, h, "w3", &sid(3), serde_json::json!({"status": "busy"}), Some(30), &[]));
    let sub = h.join(format!(".claude/projects/-p/{}/subagents", sid(3)));
    std::fs::create_dir_all(&sub).unwrap();
    std::fs::write(sub.join("agent-1.jsonl"), "{}\n").unwrap();
    // no transcript at all
    rows.push(worker_row(&l, h, "w4", &sid(4), serde_json::json!({"status": "busy"}), None, &[]));
    l.set_sessions(&rows);
    let out = facts(&l, h);
    let block = |n: &str| blocks(&out).into_iter().find(|b| b.starts_with(&format!("{n}: "))).unwrap_or_else(|| panic!("no {n} in {out}"));
    let items: Vec<String> = block("w1").lines().skip(1).map(String::from).collect();
    assert_eq!(items, ["  - step 4", "  - step 5", "  - step 6", "  - step 7", "  - step 8", "  - tool Bash: {\"command\":\"cargo test\"}"], "{out}");
    assert!(!out.contains("secret") && !out.contains("not json"), "{out}");
    assert_eq!(block("w2").lines().skip(1).collect::<Vec<_>>(), ["  - after the big one"], "{out}");
    assert!(block("w3").starts_with("w3: busy · quiet 0m"), "{out}");
    let w4 = block("w4");
    assert!(w4.starts_with("w4: busy · quiet ?") && w4.lines().count() == 1, "{out}");

    // invariant: whatever the transcript and the row hold, a block is at most 2000 bytes and holds
    // no control character but its line breaks
    let mut rng = Rng(0x9e37_79b9_7f4a_7c15);
    for case in 0..12 {
        let lines: Vec<String> = (0..rng.next() % 12)
            .map(|_| match rng.next() % 3 {
                0 => assistant(serde_json::json!([{"type": "text", "text": rng.text(600)}])),
                1 => assistant(serde_json::json!([{"type": "tool_use", "name": rng.text(40), "input": {"command": rng.text(600)}}])),
                _ => rng.text(200),
            })
            .collect();
        let status = serde_json::json!({"status": "waiting", "waitingFor": rng.text(300)});
        let mut rows = l.sessions().into_iter().filter(|r| r["name"] == "r1").collect::<Vec<_>>();
        let mut row = worker_row(&l, h, "w9", &sid(100 + case), status, Some(rng.next() % 30), &lines);
        row["name"] = format!("w9{}", rng.text(80)).into();
        rows.push(row);
        l.set_sessions(&rows);
        let out = facts(&l, h);
        let b = blocks(&out);
        assert_eq!(b.len(), 1, "case {case}: {out:?}");
        assert!(b[0].len() <= 2000, "case {case}: {} bytes", b[0].len());
        assert!(!b[0].chars().any(|c| c.is_control() && c != '\n'), "case {case}: {:?}", b[0]);
    }

    // invariant: every whole output stays under 9000 bytes whatever the fleet; done and stuck
    // workers come first, every printed block is whole, and the last line counts the rest
    let fat = assistant(serde_json::json!([{"type": "text", "text": "y".repeat(400)}]));
    for n in [0u64, 1, 3, 4, 5, 8, 13, 21, 40] {
        let mut rows = l.sessions().into_iter().filter(|r| r["name"] == "r1").collect::<Vec<_>>();
        let mut stuck = 0;
        for i in 0..n {
            let status = if rng.next().is_multiple_of(3) {
                stuck += 1;
                serde_json::json!({"status": "waiting", "waitingFor": "permission prompt"})
            } else {
                serde_json::json!({"status": "busy"})
            };
            rows.push(worker_row(&l, h, &format!("f{i}"), &sid(1000 + i), status, Some(1), &vec![fat.clone(); 6]));
        }
        l.set_sessions(&rows);
        let out = facts(&l, h);
        assert!(out.len() < 9000, "{n} workers: {} bytes", out.len());
        let b = blocks(&out);
        let shown = b.len() as u64;
        if shown < n {
            assert!(out.ends_with(&format!("\n{} more workers not shown.\n", n - shown)), "{n}: {out}");
            let first_busy = b.iter().position(|x| x.contains(": busy")).unwrap_or(b.len());
            assert!(b[first_busy..].iter().all(|x| x.contains(": busy")), "{n}: stuck after busy");
            assert_eq!(b[..first_busy].len() as u64, stuck.min(shown), "{n}: stuck workers not first");
        } else {
            assert_eq!(shown, n, "{out}");
            if n == 0 {
                assert!(out.ends_with("No live worker.\n"));
            }
        }
        for x in &b {
            assert_eq!(x.lines().count(), 7, "{n}: a block was cut: {x}");
        }
    }
}

/// review r1 (B1, I4, nit): facts runs as the watchdog's prompt hook, where an exit 2 would block the
/// prompt: it always exits 0, and says what it could not read instead of reporting a wrong fleet.
#[test]
fn watchdog_facts_never_block_the_prompt_and_say_what_they_cannot_read() {
    let l = watchdog_launcher();
    let home = TempDir::new().unwrap();
    let h = home.path().to_str().unwrap();
    let (ok, out) = l.run_env(&["watchdog", "facts", "r1"], &[("ROUTER_CLAUDE", "/nonexistent/claude"), ("HOME", h)]);
    assert!(ok && out == "Report to r1.\nThe session list cannot be read (claude agents --json).\n", "{out}");

    std::fs::write(l.state.join("sessions.json"), "not json\n").unwrap();
    let n0 = calls(&l.state).len();
    let (ok, out) = l.run_env(&["watchdog", "facts", "r1"], &[("HOME", h)]);
    assert!(ok && out == "Report to r1.\nThe session list cannot be read (claude agents --json).\n", "{out}");
    assert!(calls(&l.state)[n0..].iter().all(|(_, a)| a[0] == "agents"), "an unreadable list stopped a session");

    // a checkout git cannot list: the worktree list is unreadable, never an empty fleet
    let l = watchdog_launcher();
    let mut rows = l.sessions();
    rows.push(serde_json::json!({"id": "w100", "sessionId": sid(1), "name": "w1", "cwd": l.wt, "kind": "background", "status": "busy"}));
    l.set_sessions(&rows);
    let bare = TempDir::new().unwrap();
    std::fs::create_dir_all(bare.path().join("scripts")).unwrap();
    std::fs::copy(root().join("scripts/router-worker.sh"), bare.path().join("scripts/router-worker.sh")).unwrap();
    // a Keel folder in a place no git reaches, and a working directory with no checkout: the facts say so, and never fail
    let o = common::cmd("sh")
        .arg(bare.path().join("scripts/router-worker.sh"))
        .args(["watchdog", "facts", "r1"])
        .current_dir(bare.path())
        .env("ROUTER_CLAUDE", &l.stub)
        .env("STUB_STATE", &l.state)
        .env("HOME", h)
        .env("GIT_CEILING_DIRECTORIES", bare.path().parent().unwrap())
        .output()
        .unwrap();
    assert!(o.status.success(), "{o:?}");
    assert_eq!(String::from_utf8_lossy(&o.stdout), "Report to r1.\nnot inside a git checkout: run keel router worker from the router's checkout\n");
}

/// review r2 I2: facts reads a worker's worktree without taking its index lock, so the worker's own
/// `git add` or `git commit` never meets an index.lock left by the watchdog.
#[test]
fn watchdog_facts_leave_a_workers_index_untouched() {
    use std::os::unix::fs::MetadataExt;
    let l = watchdog_launcher();
    let home = TempDir::new().unwrap();
    let mut rows = l.sessions();
    rows.push(serde_json::json!({"id": "w100", "sessionId": sid(1), "name": "w1", "cwd": l.wt, "kind": "background", "status": "busy"}));
    l.set_sessions(&rows);
    // a stale index: a tracked file's stat no longer matches it, so a plain `git status` rewrites it
    let tracked = std::fs::File::options().write(true).open(l.wt.join(".gitignore")).unwrap();
    tracked.set_modified(std::time::SystemTime::UNIX_EPOCH + Duration::from_secs(1_600_000_000)).unwrap();
    let index = l.main.join(".git/worktrees/wt/index");
    let before = std::fs::metadata(&index).unwrap();
    let out = facts(&l, home.path());
    assert!(out.contains("w1: busy"), "{out}");
    let after = std::fs::metadata(&index).unwrap();
    assert_eq!((before.ino(), before.mtime_nsec()), (after.ino(), after.mtime_nsec()), "facts rewrote the worker's index");
}

/// review r2 I3: a transcript facts cannot stat (it vanished between the glob and the look) costs
/// that worker its quiet minutes, never the rest of the fleet.
#[test]
fn watchdog_facts_keep_the_fleet_when_a_transcript_cannot_be_read() {
    let l = watchdog_launcher();
    let home = TempDir::new().unwrap();
    let h = home.path();
    let mut rows = l.sessions();
    for i in 1..=3 {
        rows.push(worker_row(&l, h, &format!("w{i}"), &sid(i), serde_json::json!({"status": "busy"}), Some(1), &[]));
    }
    l.set_sessions(&rows);
    let shim = l.state.join("nostat");
    std::fs::create_dir_all(&shim).unwrap();
    std::fs::write(shim.join("stat"), "#!/bin/sh\nexit 1\n").unwrap();
    std::fs::set_permissions(shim.join("stat"), std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
    let path = common::path_with(shim);
    let (ok, out) = l.run_env(&["watchdog", "facts", "r1"], &[("HOME", h.to_str().unwrap()), ("PATH", &path)]);
    assert!(ok, "{out}");
    let b = blocks(&out);
    assert_eq!(b.len(), 3, "{out}");
    assert!(b.iter().all(|x| x.contains(": busy · quiet ? · ")), "{out}");
}

// E-APPLIST.W2 (K15): each facts run also writes, through scripts/router-app.sh, one line per live
// worker that changed against the update log's state, a del for a worker gone, then the router's
// heartbeat; the facts block stays as it is whatever those writes do.

/// The watchdog's own row and a transcript whose first record is `age_h` hours old, under `home`.
fn watchdog_row(l: &Launcher, home: &Path, age_h: u64) -> serde_json::Value {
    let s = sid(90);
    let dir = home.join(".claude/projects/-w");
    std::fs::create_dir_all(&dir).unwrap();
    let start = chrono_like(std::time::SystemTime::now() - Duration::from_secs(age_h * 3600));
    let first = serde_json::json!({"type": "user", "timestamp": start, "message": {"role": "user", "content": "start"}}).to_string();
    let next =
        serde_json::json!({"type": "assistant", "timestamp": chrono_like(std::time::SystemTime::now()), "message": {"role": "assistant", "content": []}})
            .to_string();
    std::fs::write(dir.join(format!("{s}.jsonl")), format!("{first}\n{next}\n")).unwrap();
    serde_json::json!({"id": "wd00", "sessionId": s, "name": "watchdog-r1", "cwd": l.main, "kind": "background", "status": "busy"})
}

/// An ISO 8601 UTC timestamp with milliseconds, as Claude Code writes them (civil-from-days, no clock tool).
fn chrono_like(t: std::time::SystemTime) -> String {
    let secs = t.duration_since(std::time::UNIX_EPOCH).unwrap().as_secs() as i64;
    let (days, rem) = (secs.div_euclid(86_400), secs.rem_euclid(86_400));
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!("{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}.000Z", rem / 3600, rem % 3600 / 60, rem % 60)
}

/// C6: the watchdog's recurring schedule ends after 7 days (backlog R29); from day 6 its facts tell the
/// router to restart it, read from its own transcript's first record.
#[test]
fn watchdog_facts_warn_a_day_before_the_schedule_ends() {
    let l = watchdog_launcher();
    let home = TempDir::new().unwrap();
    let h = home.path();
    let warn = "Schedule ends in under a day: restart the watchdog (watchdog stop r1, then watchdog start r1).";
    for (age_h, warned) in [(1, false), (5 * 24, false), (6 * 24 + 1, true), (7 * 24 - 1, true)] {
        let mut rows = vec![router_row(&l)];
        rows.push(watchdog_row(&l, h, age_h));
        l.set_sessions(&rows);
        let out = facts(&l, h);
        assert!(out.starts_with("Report to r1.\n"), "{out}");
        assert_eq!(out.contains(warn), warned, "age {age_h}h: {out}");
    }
}

/// A WU worktree of the launcher fixture: `wu/E-X/<slug>` cut off epic/E-X by the launcher, with one commit.
fn wu_worktree(l: &Launcher, slug: &str) -> PathBuf {
    let (ok, out) = l.run(&["worktree", "add", &format!("wu/E-X/{slug}")]);
    assert!(ok, "{out}");
    let p = PathBuf::from(field(&out, "path="));
    std::fs::write(p.join(format!("{slug}.txt")), "x\n").unwrap();
    git(&p, &["add", "."]);
    git(&p, &["commit", "-qm", slug]);
    p
}

/// C11 (owner, 2026-11-28: "Watch dog should watch the dead / obsolete worktrees / workers and report to
/// the router to close"): after the worker blocks the facts carry a Close block - a worker still on a
/// branch merged into its base, a merged worktree with no worker, a worktree whose directory is gone -
/// each with the command that closes it; an unmerged or fresh worktree is not named.
#[test]
fn watchdog_facts_name_what_the_router_should_close() {
    let l = watchdog_launcher();
    let home = TempDir::new().unwrap();
    let h = home.path();
    let busy = wu_worktree(&l, "busy");
    let idle = wu_worktree(&l, "idle");
    let open = wu_worktree(&l, "open");
    let gone = wu_worktree(&l, "gone");
    let (ok, out) = l.run(&["worktree", "add", "wu/E-X/fresh"]);
    assert!(ok, "{out}");
    for b in ["busy", "idle"] {
        git(&l.main, &["checkout", "-q", "epic/E-X"]);
        git(&l.main, &["merge", "-q", "--no-ff", "-m", b, &format!("wu/E-X/{b}")]);
        git(&l.main, &["checkout", "-q", "main"]);
    }
    std::fs::remove_dir_all(&gone).unwrap();
    let mut rows = l.sessions();
    let mut w = worker_row(&l, h, "e-x-busy", &sid(11), serde_json::json!({"status": "busy"}), Some(1), &[]);
    w["cwd"] = busy.to_str().unwrap().into();
    rows.push(w);
    let mut w = worker_row(&l, h, "e-x-open", &sid(12), serde_json::json!({"status": "busy"}), Some(1), &[]);
    w["cwd"] = open.to_str().unwrap().into();
    rows.push(w);
    l.set_sessions(&rows);
    let out = facts(&l, h);
    let mut close: Vec<&str> = out.lines().skip_while(|l| *l != "Close:").skip(1).collect();
    close.sort();
    let mut want: Vec<String> = vec![
        "wu/E-X/busy: merged into epic/E-X, worker e-x-busy still runs - stop e-x-busy".to_string(),
        "wu/E-X/idle: merged into epic/E-X, no worker - worktree remove wu/E-X/idle".to_string(),
        format!("{}: directory gone - prune", gone.display()),
    ];
    want.sort();
    assert_eq!(close, want.iter().map(String::as_str).collect::<Vec<_>>(), "{out}");
    assert!(!out.contains("wu/E-X/open:") && !out.contains("wu/E-X/fresh:"), "{out}");
    assert!(idle.exists());
    // nothing to close: no Close block at all
    let l2 = watchdog_launcher();
    assert!(!facts(&l2, h).contains("Close:"));
}

/// Blocker :370: only the branch's own --no-ff merge into its base counts as merged (DEC-45). A fresh
/// branch cut at the epic tip T is a parent of a sibling's back-merge X(sib, T), which lies on T..epic
/// once the epic merges the sibling as Y(T, X); it is not merged, and its live worker is never told to stop.
#[test]
fn watchdog_close_ignores_a_fresh_branch_a_sibling_back_merged() {
    let l = watchdog_launcher();
    let home = TempDir::new().unwrap();
    let h = home.path();
    let sib = wu_worktree(&l, "sib");
    wu_worktree(&l, "done");
    let into_epic = |b: &str| {
        git(&l.main, &["checkout", "-q", "epic/E-X"]);
        git(&l.main, &["merge", "-q", "--no-ff", "-m", b, &format!("wu/E-X/{b}")]);
        git(&l.main, &["checkout", "-q", "main"]);
    };
    into_epic("done");
    let (ok, out) = l.run(&["worktree", "add", "wu/E-X/fresh"]);
    assert!(ok, "{out}");
    let fresh = PathBuf::from(field(&out, "path="));
    git(&sib, &["merge", "-q", "--no-ff", "-m", "back-merge the epic", "epic/E-X"]);
    into_epic("sib");
    let mut rows = l.sessions();
    let mut w = worker_row(&l, h, "e-x-fresh", &sid(21), serde_json::json!({"status": "busy"}), Some(1), &[]);
    w["cwd"] = fresh.to_str().unwrap().into();
    rows.push(w);
    l.set_sessions(&rows);
    let out = facts(&l, h);
    let mut close: Vec<&str> = out.lines().skip_while(|l| *l != "Close:").skip(1).collect();
    close.sort();
    assert_eq!(
        close,
        [
            "wu/E-X/done: merged into epic/E-X, no worker - worktree remove wu/E-X/done",
            "wu/E-X/sib: merged into epic/E-X, no worker - worktree remove wu/E-X/sib"
        ],
        "{out}"
    );
    assert!(!out.contains("wu/E-X/fresh:") && !out.contains("stop e-x-fresh"), "a fresh branch read as merged: {out}");
}

/// The router's item `code` put in the store (a draft the router would write, then `item put`).
fn put_item(l: &Launcher, code: &str) {
    let dir = l.main.join(".router/app/items");
    std::fs::create_dir_all(&dir).unwrap();
    let item = serde_json::json!({"schema": "item/v2", "code": code, "type": "epic", "name": "An item", "description": [], "status": "building",
        "badges": [], "links": [], "actions": [], "needs-user": false});
    std::fs::write(dir.join(format!("{code}.json")), item.to_string()).unwrap();
    let o = app(l, &["item", "put", code]);
    assert!(o.status.success(), "{o:?}");
}

/// w1 (waiting on a permission) in wt and w2 (busy) in wt2, besides the router.
fn w1_and_w2(l: &Launcher, h: &Path) {
    let rows = vec![
        router_row(l),
        worker_row(l, h, "w1", &sid(1), serde_json::json!({"status": "waiting", "waitingFor": "permission prompt"}), Some(5), &[]),
        at(worker_row(l, h, "w2", &sid(2), serde_json::json!({"status": "busy"}), Some(1), &[]), &l.wt2),
    ];
    l.set_sessions(&rows);
}

/// Every history row of kind note by a worker, as (item code, by, text), oldest first.
fn worker_notes(l: &Launcher) -> Vec<(String, String, String)> {
    let db = store_db(l);
    if !db.exists() {
        return Vec::new();
    }
    common::sqlite_rows(
        &db,
        "SELECT i.code AS code, h.by AS by, h.text AS text FROM item_history h JOIN items i ON i.id = h.item_id WHERE h.kind = 'note' AND h.by LIKE 'worker:%' ORDER BY h.id",
    )
    .iter()
    .map(|r| (r["code"].as_str().unwrap().into(), r["by"].as_str().unwrap().into(), r["text"].as_str().unwrap().into()))
    .collect()
}

#[test]
fn a_tied_worker_whose_state_or_last_commit_changed_gets_one_history_note_on_its_item() {
    let l = watchdog_launcher();
    let home = TempDir::new().unwrap();
    let h = home.path();
    w1_and_w2(&l, h);
    let o = app(&l, &["start", "r1"]);
    assert!(o.status.success(), "{o:?}");
    put_item(&l, "e-w1");
    put_item(&l, "e-w2");
    let o = app(&l, &["item", "worker", "e-w1", "w1"]);
    assert!(o.status.success(), "{o:?}");
    // w1 is tied, w2 is not: the first tick (a new worker) notes w1 on its item and w2 nowhere
    let (out, _) = tick(&l, h);
    assert!(!out.contains("OK run="), "router-app.sh's output reached the facts: {out}");
    let tip = |wt: &Path| String::from_utf8(git(wt, &["log", "-1", "--format=%h %s"]).stdout).unwrap().trim().to_string();
    let first = format!("w1: waiting · w · {}", tip(&l.wt));
    assert_eq!(worker_notes(&l), [("e-w1".to_string(), "worker:w1".to_string(), first.clone())]);
    // nothing changed: no note
    tick(&l, h);
    assert_eq!(worker_notes(&l).len(), 1);
    // the state changed: one more
    edit_row(&l, "w1", |r| r["status"] = "busy".into());
    tick(&l, h);
    let notes = worker_notes(&l);
    assert_eq!(notes.len(), 2, "{notes:?}");
    assert_eq!(notes[1], ("e-w1".to_string(), "worker:w1".to_string(), format!("w1: busy · w · {}", tip(&l.wt))));
    // a new commit: one more, with its subject
    git(&l.wt, &["commit", "-q", "--allow-empty", "-m", "next step"]);
    tick(&l, h);
    let notes = worker_notes(&l);
    assert_eq!(notes.len(), 3, "{notes:?}");
    assert_eq!(notes[2].2, format!("w1: busy · w · {}", tip(&l.wt)));
    assert!(notes[2].2.ends_with(" next step"), "{notes:?}");
    // only the state, branch, tip and tied-ness count: a changed session or dirty file adds none
    std::fs::write(l.wt.join("new.txt"), "x\n").unwrap();
    tick(&l, h);
    assert_eq!(worker_notes(&l).len(), 3);
    // the untied worker's changes write no note anywhere
    edit_row(&l, "w2", |r| r["status"] = "idle".into());
    git(&l.wt2, &["commit", "-q", "--allow-empty", "-m", "other"]);
    tick(&l, h);
    assert!(worker_notes(&l).iter().all(|n| n.1 == "worker:w1" && n.0 == "e-w1"), "{:?}", worker_notes(&l));
    assert_eq!(worker_notes(&l).len(), 3);
    // every note has its change row (op note) and the item's id, nothing on the other item
    let rows = common::sqlite_rows(&store_db(&l), "SELECT count(*) AS n FROM changes WHERE op = 'note' AND code = 'e-w1'");
    assert_eq!(rows[0]["n"], 3);
    let rows = common::sqlite_rows(&store_db(&l), "SELECT count(*) AS n FROM item_history h JOIN items i ON i.id = h.item_id WHERE i.code = 'e-w2'");
    assert_eq!(rows[0]["n"], 0);
}

#[test]
fn a_worker_whose_tie_ended_or_that_is_gone_gets_no_note_and_nothing_is_written_with_no_run() {
    let l = watchdog_launcher();
    let home = TempDir::new().unwrap();
    let h = home.path();
    w1_and_w2(&l, h);
    // no store at all: no run, nothing written, no store made
    let (_, lines) = tick(&l, h);
    assert!(lines.is_empty() && !store_db(&l).exists());
    let o = app(&l, &["start", "r1"]);
    assert!(o.status.success(), "{o:?}");
    put_item(&l, "e-w1");
    let o = app(&l, &["item", "worker", "e-w1", "w1"]);
    assert!(o.status.success(), "{o:?}");
    tick(&l, h);
    assert_eq!(worker_notes(&l).len(), 1);
    // w1 moves to another item: the old tie ends, the next change notes the new item only
    put_item(&l, "e-w3");
    let o = app(&l, &["item", "worker", "e-w3", "w1"]);
    assert!(o.status.success(), "{o:?}");
    edit_row(&l, "w1", |r| r["status"] = "busy".into());
    tick(&l, h);
    let notes = worker_notes(&l);
    assert_eq!(notes.len(), 2, "{notes:?}");
    assert_eq!(notes[1].0, "e-w3");
    // w1 gone: its line is deleted, its tie ends, no note
    let rows = vec![router_row(&l), at(worker_row(&l, h, "w2", &sid(2), serde_json::json!({"status": "busy"}), Some(1), &[]), &l.wt2)];
    l.set_sessions(&rows);
    let (_, lines) = tick(&l, h);
    assert_eq!(ops(&lines), ["set worker/w2", "del worker/w1", "set router"], "{lines:?}");
    assert_eq!(worker_notes(&l).len(), 2);
    let open = common::sqlite_rows(&store_db(&l), "SELECT count(*) AS n FROM item_workers WHERE to_seq IS NULL");
    assert_eq!(open[0]["n"], 0);
}

/// Review round 1 of E-APPHIST.W1, B1: a worker on a branch whose name holds a format character (U+200B) still gets its
/// note: router-app.sh's note keeps the text with each character the visible rule refuses written as "?", so a note
/// built from a branch or a commit subject is never refused and lost.
#[test]
fn a_worker_on_a_branch_with_an_invisible_character_still_gets_its_note() {
    let l = watchdog_launcher();
    let home = TempDir::new().unwrap();
    let h = home.path();
    git(&l.wt, &["checkout", "-q", "-b", "w\u{200b}z"]);
    w1_and_w2(&l, h);
    let o = app(&l, &["start", "r1"]);
    assert!(o.status.success(), "{o:?}");
    put_item(&l, "e-w1");
    let o = app(&l, &["item", "worker", "e-w1", "w1"]);
    assert!(o.status.success(), "{o:?}");
    tick(&l, h);
    let notes = worker_notes(&l);
    assert_eq!(notes.len(), 1, "the note was lost: {notes:?}");
    assert!(notes[0].2.starts_with("w1: waiting · w?z · "), "{notes:?}");
}

/// Review round 1 of E-APPHIST.W1, I10 and I11: the watchdog reads store.db only as the store it knows - a link at
/// store.db-wal or store.db-shm, or a meta schema other than 1, and it runs router-app.sh for nothing.
#[test]
fn the_watchdog_runs_no_write_past_a_wal_or_shm_link_or_another_schema() {
    for case in ["none", "wal", "shm", "schema"] {
        let l = watchdog_launcher();
        let home = TempDir::new().unwrap();
        let h = home.path();
        w1_and_w2(&l, h);
        let o = app(&l, &["start", "r1"]);
        assert!(o.status.success(), "{o:?}");
        // a stub in the script's place records each call the watchdog makes
        let calls = l.state.join("app-calls");
        std::fs::write(l.k.join("scripts/router-app.sh"), format!("#!/bin/sh\necho \"$*\" >> '{}'\n", calls.display())).unwrap();
        let db = store_db(&l);
        match case {
            "wal" | "shm" => std::os::unix::fs::symlink(l.state.join("elsewhere"), format!("{}-{case}", db.display())).unwrap(),
            "schema" => common::sqlite_exec(&db, "UPDATE meta SET value = '2' WHERE key = 'schema'"),
            _ => {}
        }
        tick(&l, h);
        if case == "none" {
            assert!(calls.exists(), "the control case ran no write");
        } else {
            assert!(!calls.exists(), "{case}: the watchdog wrote: {:?}", std::fs::read_to_string(&calls));
        }
    }
}

/// E-APPWORK.W1's base: the epic plan's commit, whose scripts/router-worker.sh printed the block the
/// router reads before the watchdog wrote context, task and report.
const BLOCK_BASE: &str = "0ebdf046aecc1ad1f7404709da1b561c061d1055";

/// E-APPWORK.W1: the new facts are the app's alone - for a fleet holding reports, tasks and contexts, the
/// block is byte for byte the one the script printed before them, with a run and without.
#[test]
fn the_facts_block_is_unchanged_by_the_new_facts() {
    let l = watchdog_launcher();
    let home = TempDir::new().unwrap();
    let h = home.path();
    let big = "y".repeat(70_000);
    let w1 = [
        said("2026-12-02T08:00:00Z", 1000, serde_json::json!([{"type": "text", "text": "reading"}])),
        sent("2026-12-02T08:05:00.5Z", 52000, "r1", Some("W1 plan ready \u{202e}x"), "the whole report"),
        said("2026-12-02T08:06:00Z", 61000, serde_json::json!([{"type": "text", "text": "idle now"}])),
    ];
    let w2 =
        [said("2026-12-02T08:00:00Z", 9, serde_json::json!([{"type": "text", "text": big}])), sent("2026-12-02T08:07:00Z", 9000, "r1", None, "a\nmessage")];
    l.set_sessions(&[
        router_row(&l),
        worker_row(&l, h, "w1", &sid(1), serde_json::json!({"status": "busy"}), Some(0), &w1),
        at(worker_row(&l, h, "w2", &sid(2), serde_json::json!({"status": "waiting", "waitingFor": "permission prompt"}), Some(20), &w2), &l.wt2),
    ]);
    run_record(&l, "w1", &sid(1), "20261202080000", 41, "spawn", "# Brief: e-x-w1\n");
    run_record(&l, "w2", &sid(2), "20261202080000", 42, "spawn", "# Brief: e-x-w2\n");
    let base = git(root(), &["show", &format!("{BLOCK_BASE}:scripts/router-worker.sh")]);
    assert!(base.status.success(), "{base:?}");
    // the old script lives in its project (it finds the project from its own place): run it from the fixture's
    // main checkout, as the router once ran it, and the new one from the Keel folder
    let old = l.main.join("scripts/router-worker.sh");
    std::fs::create_dir_all(old.parent().unwrap()).unwrap();
    std::fs::write(&old, &base.stdout).unwrap();
    let tmp = l.state.join("tmp");
    std::fs::create_dir_all(&tmp).unwrap();
    let o = common::cmd("sh")
        .arg("scripts/router-worker.sh")
        .args(["watchdog", "facts", "r1"])
        .current_dir(&l.main)
        .env("ROUTER_CLAUDE", &l.stub)
        .env("STUB_STATE", &l.state)
        .env("HOME", h)
        .env("XDG_CONFIG_HOME", h.join(".config"))
        .env("TMPDIR", &tmp)
        .output()
        .unwrap();
    std::fs::remove_file(&old).unwrap();
    let before = String::from_utf8_lossy(&o.stdout).to_string();
    assert!(o.status.success(), "{o:?}");
    assert!(before.contains("tool SendMessage") && before.contains("w2: STUCK (permission prompt)"), "{before}");
    assert_eq!(facts(&l, h), before, "no run");
    let o = app(&l, &["start", "r1"]);
    assert!(o.status.success(), "{o:?}");
    let (out, lines) = tick(&l, h);
    assert_eq!(out, before, "with a run");
    assert_eq!(ops(&lines), ["set worker/w1", "set worker/w1/report", "set worker/w2", "set worker/w2/report", "set router"], "{lines:?}");
}
