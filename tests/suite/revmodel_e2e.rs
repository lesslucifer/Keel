//! E-REVMODEL's epic test (the owner's rulings of 2026-12-02), in a scratch repository made by
//! scripts/router-scratch.sh, with no network: the real launcher behind the real router guard as
//! .claude/settings.json wires it, this repository's committed profile list, and a fake claude behind ROUTER_CLAUDE.
//! A review round runs as two sessions - the finder on OpenCode Go (the policy's finder model: hy4-flash here) and the review
//! session on OpenCode Go's DeepSeek at medium (E-RUNFIX.W7) - with the finders' list carried by the launcher; and
//! the router's reload hook fires for a router, not a worker.
compiled!();

use std::path::Path;
use std::process::Stdio;
use tempfile::TempDir;

use crate::common;
use crate::router::{bounded, calls, decision, git, option, root, stub_claude};

/// Run the first hook command of `event` in `checkout`'s .claude/settings.json on `stdin`, as Claude Code runs it.
fn wired(checkout: &Path, event: &str, stdin: &str) -> std::process::Output {
    let s: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(checkout.join(".claude/settings.json")).unwrap()).unwrap();
    let hook = s["hooks"][event][0]["hooks"][0]["command"].as_str().unwrap_or_else(|| panic!("no {event} hook: {s}")).to_string();
    let mut p = common::cmd("/bin/sh")
        .args(["-c", &hook])
        .env("CLAUDE_PROJECT_DIR", checkout)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    std::io::Write::write_all(&mut p.stdin.take().unwrap(), stdin.as_bytes()).unwrap();
    p.wait_with_output().unwrap()
}

/// The latest `--bg` argv the fake started under `name`.
fn bg(state: &Path, name: &str) -> Vec<String> {
    calls(state).into_iter().rfind(|(_, a)| a[0] == "--bg" && a.windows(2).any(|w| w[0] == "-n" && w[1] == name)).map(|c| c.1).unwrap_or_default()
}

#[test]
fn epic_e2e_a_review_round_runs_finders_and_verifiers_on_opengo_and_the_router_reloads() {
    let d = TempDir::new().unwrap();
    let base = d.path().canonicalize().unwrap();
    let tmp = base.join("tmp");
    std::fs::create_dir_all(&tmp).unwrap();
    let o = common::cmd("sh").arg(root().join("scripts/router-scratch.sh")).arg("new").env("TMPDIR", &tmp).output().unwrap();
    assert!(o.status.success(), "{}", String::from_utf8_lossy(&o.stderr));
    let c = Path::new(String::from_utf8(o.stdout).unwrap().trim()).canonicalize().unwrap();
    for f in [
        "scripts/router-worker.sh",
        "scripts/router-guard.jq",
        "scripts/router-file-guard.sh",
        "scripts/router-bash-paths.jq",
        "scripts/router-app.sh",
        "scripts/router-except.sh",
        "scripts/router-reload.sh",
        // the one ACL implementation the profile check calls (epic review round 1, finding 5)
        "scripts/router-approve.py",
        ".claude/settings.json",
        ".claude/agents/worker.md",
        ".keel/config.toml",
        ".keel/profiles/opengo.md",
        ".keel/profiles/sonnet.md",
    ] {
        std::fs::create_dir_all(c.join(f).parent().unwrap()).unwrap();
        std::fs::copy(root().join(f), c.join(f)).unwrap();
    }
    std::fs::create_dir_all(c.join(".router/briefs")).unwrap();
    std::fs::write(c.join(".router/briefs/b.md"), "review the WU\n").unwrap();
    std::fs::write(c.join(".gitignore"), ".router/\n.keel-scratch\n").unwrap();
    git(&c, &["checkout", "-q", "-b", "main"]);
    git(&c, &["add", "."]);
    git(&c, &["commit", "-qm", "base"]);
    git(&c, &["worktree", "add", "-q", "../wt", "-b", "wu/E-X/a"]);
    let wt = c.parent().unwrap().join("wt").canonicalize().unwrap();
    let home = base.join("home");
    std::fs::create_dir_all(home.join(".claude")).unwrap();
    let helper_dir = home.join(".local/share/opencode-console/cli");
    std::fs::create_dir_all(&helper_dir).unwrap();
    let settings = home.join(".claude/opencode-go.settings.json");
    let body = serde_json::json!({
        "env": {"ANTHROPIC_BASE_URL": "https://opencode.ai/inference/anthropic", "ANTHROPIC_DEFAULT_SONNET_MODEL": "opencode-go/deepseek-v4.1-flash"},
        "apiKeyHelper": format!("{}/opencode-console key", helper_dir.display())
    });
    std::fs::write(&settings, body.to_string()).unwrap();
    std::fs::set_permissions(&settings, std::os::unix::fs::PermissionsExt::from_mode(0o600)).unwrap();
    let stub = base.join("claude");
    stub_claude(&stub);
    let state = base.join("state");
    std::fs::create_dir_all(&state).unwrap();
    let router = |cmd: &str| -> (bool, String) {
        let ev = serde_json::json!({"agent_type": "router", "tool_name": "Bash", "tool_input": {"command": cmd}, "cwd": c});
        assert_eq!(decision(&ev, wired(&c, "PreToolUse", &ev.to_string())), None, "the guard denied {cmd:?}");
        let mut p = common::cmd("/bin/sh");
        p.args(["-c", cmd])
            .current_dir(&c)
            .env("ROUTER_CLAUDE", &stub)
            .env("STUB_STATE", &state)
            .env("HOME", &home)
            .env("XDG_CONFIG_HOME", home.join(".config"))
            .env("TMPDIR", &tmp);
        bounded(p)
    };
    let w = wt.to_str().unwrap();
    let spawn = |name: &str, rest: &str| router(&format!("scripts/router-worker.sh spawn {name} {w} .router/briefs/b.md {rest}"));
    let settings_of = |name: &str| -> serde_json::Value {
        let v = option(&bg(&state, name), "--settings");
        let text = if v.trim_start().starts_with('{') { v } else { std::fs::read_to_string(&v).unwrap() };
        serde_json::from_str(&text).unwrap()
    };
    let denied = |name: &str, t: &str| bg(&state, name).iter().skip_while(|x| *x != "--disallowedTools").any(|x| x == t);

    // 1 · the finder session on the committed opengo profile: OpenCode Go, hy4-flash (the policy's finder model), medium,
    // read-only, subagents pinned
    let (ok, out) = spawn("find1", "opencode-go/hy4-flash --profile opengo --role finder");
    assert!(ok && out.contains(" effort=medium ") && out.contains(" profile=opengo model=opencode-go/hy4-flash"), "{out}");
    let f = settings_of("find1");
    assert_eq!(f["env"]["ANTHROPIC_BASE_URL"], "https://opencode.ai/inference/anthropic");
    assert_eq!(f["env"]["CLAUDE_CODE_SUBAGENT_MODEL"], "opencode-go/hy4-flash");
    assert_eq!(f["env"]["CLAUDE_CODE_SUBAGENT_EFFORT"], "medium");
    for t in ["Bash(keel notes write)", "Bash(keel notes write *)", "Bash(git commit)", "Edit", "Write"] {
        assert!(denied("find1", t), "the finder may {t}");
    }

    // 2 · the finders write their list in the finder's brief folder; nobody else touches it
    let run = std::fs::read_dir(c.join(".router/runs"))
        .unwrap()
        .map(|e| e.unwrap().path())
        .find(|p| p.file_name().unwrap().to_str().unwrap().starts_with("find1-"))
        .unwrap();
    let folder = std::fs::read_to_string(run.join("brief-copy")).unwrap();
    let list = r#"[{"location": "src/a.rs:3", "claim": "x overflows", "severity": "important", "dimension": "correctness"}]"#;
    std::fs::write(Path::new(folder.trim()).join("candidates.json"), list).unwrap();
    // the finder is stopped before the review session starts: stop keeps its list in its run dir
    let (ok, out) = router("scripts/router-worker.sh stop find1");
    assert!(ok, "{out}");
    assert_eq!(std::fs::read_to_string(run.join("kept-candidates.json")).unwrap(), list);

    // 3 · the review session on the committed opengo profile: DeepSeek at medium (the router's pick), the provider's
    // settings, the cr grant, the list copied in
    let (ok, out) = spawn("rev1", "opencode-go/deepseek-v4.1-flash --profile opengo --review --candidates find1");
    assert!(
        ok && out.contains(" effort=medium ") && out.contains(" profile=opengo model=opencode-go/deepseek-v4.1-flash candidates=1 candidates_sha256="),
        "{out}"
    );
    let r = settings_of("rev1");
    assert_eq!(r["env"]["ANTHROPIC_BASE_URL"], "https://opencode.ai/inference/anthropic", "the review ran off the provider: {r}");
    assert!(r.get("apiKeyHelper").is_some(), "the review lost the provider's key helper: {r}");
    assert_eq!(r["env"]["CLAUDE_CODE_SUBAGENT_MODEL"], "opencode-go/deepseek-v4.1-flash");
    assert_eq!(r["env"]["CLAUDE_CODE_SUBAGENT_EFFORT"], "medium");
    assert!(bg(&state, "rev1").iter().take_while(|x| *x != "--disallowedTools").any(|x| x == "Bash(keel notes write cr)"));
    assert!(denied("rev1", "Edit") && !denied("rev1", "Bash(keel notes write cr)"));
    let rrun = std::fs::read_dir(c.join(".router/runs"))
        .unwrap()
        .map(|e| e.unwrap().path())
        .find(|p| p.file_name().unwrap().to_str().unwrap().starts_with("rev1-"))
        .unwrap();
    let rfolder = std::fs::read_to_string(rrun.join("brief-copy")).unwrap();
    assert_eq!(std::fs::read_to_string(Path::new(rfolder.trim()).join("candidates.json")).unwrap(), list);
    let txt = std::fs::read_to_string(Path::new(rfolder.trim()).join("finder.txt")).unwrap();
    assert!(txt.starts_with("finder=find1 profile=opengo model=opencode-go/hy4-flash effort=medium tip="), "{txt}");
    let (ok, out) = router("scripts/router-worker.sh stop rev1");
    assert!(ok, "{out}");

    // 4 · refused, nothing started: a malformed model, a finder with no default level, a moved tip
    let starts = || calls(&state).iter().filter(|(_, a)| a[0] == "--bg").count();
    let before = starts();
    let (ok, out) = spawn("x1", "Opus --profile opengo --review --candidates find1");
    assert!(!ok && out.contains("model must be a plain model name"), "{out}");
    let (ok, out) = spawn("x2", "sonnet --profile sonnet --role finder");
    assert!(!ok && out.contains("profile sonnet lists no finder effort: pass --effort"), "{out}");
    git(&wt, &["commit", "-q", "--allow-empty", "-m", "a fix after the finders ran"]);
    let (ok, out) = spawn("x3", "opencode-go/deepseek-v4.1-flash --profile opengo --review --candidates find1");
    assert!(!ok && out.contains("the worktree moved since the finder started"), "{out}");
    assert_eq!(starts(), before, "a refusal started a session");

    // 5 · the router's reload: the wired SessionStart hook tells a compacted router, and no worker
    let ss = wired(&c, "SessionStart", r#"{"agent_type":"router","source":"compact"}"#);
    let v: serde_json::Value = serde_json::from_slice(&ss.stdout).unwrap_or_else(|_| panic!("{ss:?}"));
    let ctx = v["hookSpecificOutput"]["additionalContext"].as_str().unwrap();
    assert!(ctx.contains("load the keel-router skill in full, then the project-router skill in full"), "{ctx}");
    assert!(ctx.contains("[router.profile.sonnet]") && ctx.contains("# Profile sonnet: a review session profile"), "{ctx}");
    let quiet = wired(&c, "SessionStart", r#"{"agent_type":"worker","source":"compact"}"#);
    assert!(quiet.status.success() && quiet.stdout.is_empty(), "{quiet:?}");
}
