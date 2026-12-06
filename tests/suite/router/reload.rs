//! E-REVMODEL (the owner's ruling of 2026-12-02): the router reloads its workflow after every start and every
//! compaction without being told. `scripts/router-reload.sh`, run by the router's settings as a SessionStart hook
//! from the Keel folder (E-APPBUNDLE.W4: it reads the project through CLAUDE_PROJECT_DIR and checks that keel is
//! callable), tells a router session to load keel-router and project-router in full and hands it the committed [router] and
//! [review] tables with each profile's instruction; any other session gets nothing, and the hook never fails.
compiled!();

use super::*;

/// Run the reload hook of the Keel folder `k` for the project `dir` on `stdin`, as Claude Code runs a SessionStart
/// hook (CLAUDE_PROJECT_DIR names the project, the hook runs in it), on `path` when given.
fn reload_from(k: &Path, dir: &Path, stdin: &str, path: Option<&str>) -> Output {
    let mut c = common::cmd("sh");
    c.arg(k.join("scripts/router-reload.sh")).current_dir(dir).env("CLAUDE_PROJECT_DIR", dir);
    if let Some(p) = path {
        c.env("PATH", p);
    }
    let mut p = c.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().unwrap();
    std::io::Write::write_all(&mut p.stdin.take().unwrap(), stdin.as_bytes()).unwrap();
    p.wait_with_output().unwrap()
}

/// The hook of this repository's own scripts folder, for the project `dir`.
fn reload_in(dir: &Path, stdin: &str) -> Output {
    reload_from(root(), dir, stdin, None)
}

/// A PATH of one folder holding the tools the hook needs (and, when `keel_says` is given, a `keel` that prints it as
/// its version line): no other keel can be found.
fn path_with_keel(d: &Path, keel_says: Option<&str>) -> String {
    let bin = d.join("bin");
    std::fs::create_dir_all(&bin).unwrap();
    for tool in ["jq", "git", "sed", "head", "sh", "cat", "dirname", "awk"] {
        let at = common::on_path(common::path(), tool, |p| p.is_file()).unwrap_or_else(|| panic!("no {tool} on the test PATH"));
        let _ = std::os::unix::fs::symlink(at, bin.join(tool));
    }
    if let Some(v) = keel_says {
        std::fs::write(bin.join("keel"), format!("#!/bin/sh\necho 'keel {v}'\necho 'Keel: merge-gate workflow CLI (not keel.so)'\n")).unwrap();
        std::fs::set_permissions(bin.join("keel"), std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
    }
    bin.display().to_string()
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
    for stdin in [r#"{"agent_type":"router","source":"compact"}"#, r#"{"agent_type": "router"}"#, r#"{"source":"startup"}"#, r#"{"agent_type":"keel:router"}"#]
    {
        let c = context(&run(stdin)).unwrap_or_else(|| panic!("no order for {stdin}"));
        assert!(c.contains(ORDER) && c.contains("jq is missing, so the committed tables are not attached"), "{c}");
        assert!(c.contains("keel is not on this session") && c.contains("export PATH=$HOME/.keel/bin:$PATH"), "no keel on this bare PATH either: {c}");
    }
    for stdin in [r#"{"agent_type":"worker","source":"compact"}"#, ""] {
        assert_eq!(context(&run(stdin)), None, "{stdin:?}");
    }
}

/// E-APPBUNDLE.W4: the policy shown is the project's at HEAD - the checkout CLAUDE_PROJECT_DIR names (any folder inside
/// it) - never the folder the script lives in, which is the Keel folder and holds no policy.
#[test]
fn the_reload_shows_the_project_s_tables_not_those_of_the_folder_it_lives_in() {
    let l = launcher();
    l.commit_config(Some("[router]\ndefault_profile = \"from-the-project\"\n"));
    let sub = l.main.join(".router");
    for project in [l.main.as_path(), sub.as_path()] {
        let c = context(&reload_from(&l.k, project, r#"{"agent_type":"router","source":"startup"}"#, None)).unwrap();
        assert!(c.contains("default_profile = \"from-the-project\""), "{c}");
        assert!(c.contains(&format!("as at HEAD of {}", l.main.display())), "{c}");
        assert!(!c.contains("[router.profile.opengo]"), "{c}");
    }
}

/// E-APPBUNDLE.W4: the router runs everything as `keel router <tool>`, so a session that cannot call keel - none on its
/// PATH, or another version than the Keel folder's plugin manifest - is told at its first context, with the fix; one
/// that can is not. A plugin-named router ("keel:router") and a worker are judged as the guard judges them.
#[test]
fn a_router_that_cannot_call_keel_is_told_so_with_the_fix() {
    let l = launcher();
    let want = env!("CARGO_PKG_VERSION");
    std::fs::create_dir_all(l.k.join("plugin/.claude-plugin")).unwrap();
    std::fs::write(l.k.join("plugin/.claude-plugin/plugin.json"), format!("{{\n  \"name\": \"keel\",\n  \"version\": \"{want}\"\n}}\n")).unwrap();
    let fix = "export PATH=$HOME/.keel/bin:$PATH";
    let ev = r#"{"agent_type":"router","source":"startup"}"#;
    let ask = |path: &str, stdin: &str| context(&reload_from(&l.k, &l.main, stdin, Some(path)));
    let t = TempDir::new().unwrap();
    // no keel at all
    let c = ask(&path_with_keel(t.path(), None), ev).unwrap();
    assert!(c.contains("keel is not on this session's PATH") && c.contains(fix) && c.contains("open the Keel app") && c.contains(ORDER), "{c}");
    assert!(c.contains("[router]") || c.contains(".keel/config.toml"), "the tables still follow the warning: {c}");
    // another version
    let t2 = TempDir::new().unwrap();
    let c = ask(&path_with_keel(t2.path(), Some("9.9.9")), ev).unwrap();
    assert!(c.contains(&format!("version 9.9.9, not this Keel folder's {want}")) && c.contains(fix), "{c}");
    // the right version: no warning
    let t3 = TempDir::new().unwrap();
    let c = ask(&path_with_keel(t3.path(), Some(want)), ev).unwrap();
    assert!(!c.contains("WARNING") && c.contains(ORDER), "{c}");
    // the same warning for a plugin-named router; a worker still gets nothing
    let c = ask(&path_with_keel(t.path(), None), r#"{"agent_type":"keel:router","source":"startup"}"#).unwrap();
    assert!(c.contains("keel is not on this session's PATH"), "{c}");
    assert_eq!(ask(&path_with_keel(t.path(), None), r#"{"agent_type":"worker","source":"startup"}"#), None);
    assert_eq!(ask(&path_with_keel(t.path(), None), r#"{"agent_type":"keel:worker","source":"startup"}"#), None);
}
