//! E-REVMODEL (the owner's ruling of 2026-12-02): the router reloads its workflow after every start and every
//! compaction without being told. `scripts/router-reload.sh`, run by .claude/settings.json as a SessionStart hook,
//! tells a router session to load keel-router and project-router in full and hands it the committed [router] and
//! [review] tables with each profile's instruction; any other session gets nothing, and the hook never fails.
compiled!();

use super::*;

/// Run the reload hook of the checkout `dir` on `stdin`, as Claude Code runs a SessionStart hook.
fn reload_in(dir: &Path, stdin: &str) -> Output {
    let mut p =
        common::cmd("sh").arg(dir.join("scripts/router-reload.sh")).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().unwrap();
    std::io::Write::write_all(&mut p.stdin.take().unwrap(), stdin.as_bytes()).unwrap();
    p.wait_with_output().unwrap()
}

/// The additionalContext a SessionStart hook printed, or None when it printed nothing.
pub(super) fn context(o: &Output) -> Option<String> {
    assert!(o.status.success(), "the reload hook failed: {o:?}");
    let out = String::from_utf8_lossy(&o.stdout);
    if out.trim().is_empty() {
        return None;
    }
    let v: serde_json::Value = serde_json::from_str(&out).unwrap();
    assert_eq!(v["hookSpecificOutput"]["hookEventName"], "SessionStart", "{out}");
    Some(v["hookSpecificOutput"]["additionalContext"].as_str().unwrap().to_string())
}

/// The order a router session gets, whatever started it.
pub(super) const ORDER: &str = "before any other tool call, load the keel-router skill in full, then the project-router skill in full (Skill tool), then run keel-router's START checklist";

#[test]
fn a_router_session_is_told_to_reload_at_every_start_and_compaction_with_the_committed_tables() {
    let config = String::from_utf8(git(root(), &["show", "HEAD:.keel/config.toml"]).stdout).unwrap();
    let opengo = String::from_utf8(git(root(), &["show", "HEAD:.keel/profiles/opengo.md"]).stdout).unwrap();
    for source in ["startup", "resume", "clear", "compact"] {
        for agent in [serde_json::json!("router"), serde_json::Value::Null] {
            let mut ev = serde_json::json!({"hook_event_name": "SessionStart", "source": source, "session_id": "s", "cwd": root()});
            if !agent.is_null() {
                ev["agent_type"] = agent.clone();
            }
            let c = context(&reload_in(root(), &ev.to_string())).unwrap_or_else(|| panic!("no reload for {ev}"));
            assert!(c.contains(&format!("Router reload (SessionStart: {source})")) && c.contains(ORDER), "{c}");
            // every [router] and [review] line as committed, and the opengo instruction file
            for l in config.lines().skip_while(|l| !l.starts_with("[review]")) {
                if l.starts_with('[') && !l.starts_with("[review") && !l.starts_with("[router") {
                    break;
                }
                assert!(c.contains(l), "{l:?} missing from the reload");
            }
            assert!(c.contains("default_profile = ") && c.contains("[router.profile.opengo]"), "{c}");
            assert!(c.contains(".keel/profiles/opengo.md (committed)") && c.contains(opengo.trim()), "{c}");
            assert!(!c.contains("[check]") && !c.contains("[branches]") && !c.contains("[push]"), "a table beyond [router] and [review]: {c}");
        }
    }
}

#[test]
fn any_other_session_gets_nothing_and_the_hook_never_fails() {
    for stdin in [
        r#"{"agent_type":"worker","source":"compact"}"#.to_string(),
        r#"{"agent_type":"watchdog","source":"startup"}"#.to_string(),
        r#"{"agent_type":"Explore","source":"startup"}"#.to_string(),
        r#"{"agent_type":"router-x","source":"startup"}"#.to_string(),
        "[1]".to_string(),
        "not json".to_string(),
        String::new(),
    ] {
        assert_eq!(context(&reload_in(root(), &stdin)), None, "{stdin:?}");
    }
}

#[test]
fn an_unreadable_config_still_gives_the_order() {
    let d = TempDir::new().unwrap();
    std::fs::create_dir_all(d.path().join("scripts")).unwrap();
    std::fs::copy(root().join("scripts/router-reload.sh"), d.path().join("scripts/router-reload.sh")).unwrap();
    let c = context(&reload_in(d.path(), r#"{"agent_type":"router","source":"compact"}"#)).unwrap();
    assert!(c.contains(ORDER) && c.contains(".keel/config.toml at HEAD could not be read: read it yourself before any spawn."), "{c}");
}

/// The hook is a router script like the others: rule-bearing, so only the owner's reviewed commit changes it.
#[test]
fn the_reload_hook_is_rule_bearing() {
    let config = std::fs::read_to_string(root().join(".keel/config.toml")).unwrap();
    let line = config.lines().find(|l| l.starts_with("rule_bearing = ")).unwrap();
    assert!(line.contains("\"scripts/router-reload.sh\""), "{line}");
}

/// Review fix round of E-REVMODEL, low 5: with no jq on PATH a router session still gets the order (without the
/// tables, and told to read them itself), from shell builtins alone; a worker still gets nothing.
#[test]
fn with_no_jq_a_router_still_gets_the_order() {
    let bare = TempDir::new().unwrap();
    let no_tools = bare.path().to_str().unwrap().to_string();
    let run = |stdin: &str| {
        let mut p = common::cmd("/bin/sh")
            .arg(root().join("scripts/router-reload.sh"))
            .env("PATH", &no_tools)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        std::io::Write::write_all(&mut p.stdin.take().unwrap(), stdin.as_bytes()).unwrap();
        p.wait_with_output().unwrap()
    };
    for stdin in [r#"{"agent_type":"router","source":"compact"}"#, r#"{"agent_type": "router"}"#, r#"{"source":"startup"}"#] {
        let c = context(&run(stdin)).unwrap_or_else(|| panic!("no order for {stdin}"));
        assert!(c.contains(ORDER) && c.contains("jq is missing, so the committed tables are not attached"), "{c}");
    }
    for stdin in [r#"{"agent_type":"worker","source":"compact"}"#, ""] {
        assert_eq!(context(&run(stdin)), None, "{stdin:?}");
    }
}
