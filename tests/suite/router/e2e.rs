//! The router's end-to-end flows.
compiled!();

use super::*;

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
        "scripts/router-bash-paths.jq",
        "scripts/router-watch.sh",
        ".claude/settings.json",
        ".gitworktreecopy",
    ] {
        std::fs::copy(root().join(f), c.join(f)).unwrap();
    }
    // the launcher reads [router] from the clone's HEAD: carry the working tree's policy over
    std::fs::copy(root().join(".keel/config.toml"), c.join(".keel/config.toml")).unwrap();
    git(&c, &["add", ".keel/config.toml"]);
    // the flow under test is the router's; a worker's sandbox exceptions (DEC-88) are tests/suite/router/exceptions.rs'
    let _ = std::fs::remove_file(c.join(".keel/worker-exceptions.toml"));
    git(&c, &["add", "-A", ".keel"]);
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
        // B54: hang guard, not the behaviour - the whole flow's steps get a wider bound under load.
        let r = bounded_within(p, E2E_BOUND);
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

/// E-ROUTERMERGE e2e: a one-part epic in a temp repository with keel's real hooks, a username-tier
/// roster and a local bare origin. Its WU, with no review note (UC-REV-4), is signed by the owner's
/// `keel mr confirm`; the router's launcher commands, each first passed through the settings-wired
/// guard, merge it into the epic (the real merge hook deciding) and push the epic. A tip that moved
/// after the sign-off is refused and nothing merges; a tag push and a force push are denied by the
/// guard. At the end the bare origin's epic ref equals the local one.
#[test]
fn epic_e2e_the_router_merges_and_pushes_a_signed_one_part_wu_and_nothing_else() {
    let t = TempDir::new().unwrap();
    let d = t.path().canonicalize().unwrap();
    let (repo, epic_wt, wu_wt, origin) = (d.join("r"), d.join("r-epic"), d.join("r-wu"), d.join("origin.git"));
    let bin = Path::new(env!("CARGO_BIN_EXE_keel")).parent().unwrap().to_owned();
    let path = common::path_with(bin);
    // no live session: the launcher's busy check reads this stub, never the real claude
    std::fs::write(d.join("claude"), "#!/bin/sh\necho '[]'\n").unwrap();
    std::fs::set_permissions(d.join("claude"), std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
    let cmd = |prog: &str, dir: &Path, a: &[&str]| -> std::process::Output {
        common::cmd(prog)
            .args(a)
            .current_dir(dir)
            .env("PATH", &path)
            .env("ROUTER_CLAUDE", d.join("claude"))
            .env("ROUTER_KEEL", env!("CARGO_BIN_EXE_keel"))
            .env("GIT_AUTHOR_NAME", "t")
            .env("GIT_AUTHOR_EMAIL", "t@t")
            .env("GIT_COMMITTER_NAME", "t")
            .env("GIT_COMMITTER_EMAIL", "t@t")
            .stdin(Stdio::null())
            .output()
            .unwrap()
    };
    let g = |dir: &Path, a: &[&str]| -> String {
        let o = cmd("git", dir, a);
        assert!(o.status.success(), "git {a:?}: {}", String::from_utf8_lossy(&o.stderr));
        String::from_utf8_lossy(&o.stdout).trim().to_string()
    };
    let keel = |dir: &Path, a: &[&str], input: &str| -> String {
        let mut c = common::cmd(env!("CARGO_BIN_EXE_keel"))
            .args(a)
            .current_dir(dir)
            .env("PATH", &path)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        std::io::Write::write_all(&mut c.stdin.take().unwrap(), input.as_bytes()).unwrap();
        let o = c.wait_with_output().unwrap();
        let out = format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr));
        assert!(o.status.success(), "keel {a:?}: {out}");
        out
    };
    std::fs::create_dir_all(&repo).unwrap();
    g(&repo, &["init", "-q", "-b", "main"]);
    g(&repo, &["config", "user.name", "t"]);
    g(&repo, &["config", "user.email", "t@t"]);
    std::fs::create_dir_all(repo.join("scripts")).unwrap();
    std::fs::copy(root().join("scripts/router-worker.sh"), repo.join("scripts/router-worker.sh")).unwrap();
    std::fs::create_dir_all(repo.join(".keel")).unwrap();
    std::fs::write(
        repo.join(".keel/config.toml"),
        format!(
            "code_paths = [\"src/\", \"tests/\"]\n[check]\nlint = \"true\"\ntest = \"true\"\n[branches]\nmain = \"main\"\n[docs]\nroot = \"docs/\"\n[push]\norigin = \"{}\"\n",
            origin.display()
        ),
    )
    .unwrap();
    // the owner's signer: a key line, so the epic may reach main (owner ruling 1)
    let key = d.join("key");
    std::fs::create_dir_all(&key).unwrap();
    let kg = cmd("ssh-keygen", &key, &["-q", "-t", "ed25519", "-N", "", "-C", "keel-test", "-f", "id"]);
    assert!(kg.status.success(), "{}", String::from_utf8_lossy(&kg.stderr));
    keel(&repo, &["mr", "setup", "--as", "t", "--key", key.join("id").to_str().unwrap()], "");
    std::fs::write(repo.join("README"), "x").unwrap();
    g(&repo, &["add", "-A"]);
    g(&repo, &["commit", "-qm", "base"]);
    g(&d, &["init", "-q", "--bare", origin.to_str().unwrap()]);
    g(&repo, &["remote", "add", "origin", origin.to_str().unwrap()]);
    g(&repo, &["push", "-q", "origin", "main"]);
    keel(&repo, &["hooks", "install"], "");
    g(&repo, &["branch", "epic/E-X"]);
    g(&repo, &["worktree", "add", "-q", epic_wt.to_str().unwrap(), "epic/E-X"]);
    // the one-part plan, committed on the epic: [epic-plan, wu-plan] under the epic's id
    std::fs::create_dir_all(epic_wt.join("docs")).unwrap();
    std::fs::write(epic_wt.join("docs/plan.yaml"), "artifact: [epic-plan, wu-plan]\nstatus: ready\nid: E-X\n").unwrap();
    g(&epic_wt, &["add", "-A"]);
    g(&epic_wt, &["commit", "-qm", "the epic plan"]);
    g(&repo, &["worktree", "add", "-q", "-b", "wu/E-X/a", wu_wt.to_str().unwrap(), "epic/E-X"]);
    std::fs::create_dir_all(wu_wt.join("src")).unwrap();
    std::fs::create_dir_all(wu_wt.join("tests")).unwrap();
    std::fs::write(wu_wt.join("src/a.py"), "def a():\n    return 1\n").unwrap();
    std::fs::write(wu_wt.join("tests/test_a.py"), "def test_a():\n    pass\n").unwrap();
    std::fs::write(wu_wt.join("docs/a.html"), "<p>a</p>").unwrap();
    g(&wu_wt, &["add", "-A"]);
    g(&wu_wt, &["commit", "-qm", "wu a"]);
    // the worker's notes - test and doc, no review - then the owner's sign-off on the exact tip
    keel(&wu_wt, &["notes", "write", "test"], r#"{"integration":{"files":["tests/test_a.py"],"covers":"a"}}"#);
    keel(&wu_wt, &["notes", "write", "doc"], "");
    keel(&wu_wt, &["mr", "confirm", "wu", "--as", "t", "--report", "docs/a.html"], "");
    let tip = g(&repo, &["rev-parse", "wu/E-X/a"]);

    // every router command passes the guard as the router types it, and runs exactly as judged
    let router = |line: &str| -> (bool, String) {
        let verdict = wired_guard(root(), "Bash", serde_json::json!({"command": line}));
        assert!(verdict.is_none(), "the guard denied {line}: {verdict:?}");
        let args: Vec<&str> = line.split_whitespace().skip(1).collect();
        let o = cmd("sh", &repo, &[&[repo.join("scripts/router-worker.sh").to_str().unwrap()][..], &args].concat());
        (o.status.success(), format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr)))
    };
    let epic_before = g(&repo, &["rev-parse", "epic/E-X"]);
    // a tip that is not the signed one: refused, nothing merged
    let (ok, out) = router(&format!("scripts/router-worker.sh merge wu/E-X/a {}", "0".repeat(40)));
    assert!(!ok, "{out}");
    assert_eq!(g(&repo, &["rev-parse", "epic/E-X"]), epic_before, "a refused merge moved the epic");
    // the signed tip: merged --no-ff through the real hook, the one-part rule passing it unreviewed
    let (ok, out) = router(&format!("scripts/router-worker.sh merge wu/E-X/a {tip}"));
    assert!(ok && out.contains("MERGED target=epic/E-X"), "{out}");
    assert_eq!(g(&repo, &["rev-parse", "epic/E-X^2"]), tip);
    assert!(g(&repo, &["notes", "--ref=dod", "show", &tip]).contains("ONE-PART"), "the gate's receipt does not record the one-part rule");
    let (ok, out) = router("scripts/router-worker.sh push epic/E-X");
    assert!(ok && out.contains("PUSHED branch=epic/E-X"), "{out}");
    assert_eq!(g(&origin, &["rev-parse", "epic/E-X"]), g(&repo, &["rev-parse", "epic/E-X"]));
    // what the guard never admits
    for line in [
        "scripts/router-worker.sh push --force epic/E-X",
        "scripts/router-worker.sh push --tags",
        "scripts/router-worker.sh push wu/E-X/a",
        "git push origin epic/E-X",
        "git push --force origin main",
        &format!("scripts/router-worker.sh merge wu/E-X/a {}", &tip[..12]),
    ] {
        assert!(wired_guard(root(), "Bash", serde_json::json!({"command": line})).is_some(), "the guard admitted {line}");
    }
    assert!(!g(&origin, &["for-each-ref"]).contains("refs/tags/"), "a tag reached origin");

    // the epic: its own review and notes, the owner's key-backed sign-off, then the router merges it
    // into main and pushes main - the walk passes the one-part WU's seam with no review note of its own
    keel(&epic_wt, &["notes", "write", "test"], r#"{"e2e":{"waived":"the fixture has no e2e harness"}}"#);
    keel(&epic_wt, &["notes", "write", "doc"], "");
    keel(&epic_wt, &["notes", "write", "cr", "--verdict", "PASS"], "");
    keel(&epic_wt, &["mr", "confirm", "epic", "--as", "t", "--report", "docs/a.html"], "");
    let et = g(&repo, &["rev-parse", "epic/E-X"]);
    let (ok, out) = router(&format!("scripts/router-worker.sh merge epic/E-X {et}"));
    assert!(ok && out.contains("MERGED target=main"), "{out}");
    let (ok, out) = router("scripts/router-worker.sh push main");
    assert!(ok && out.contains("PUSHED branch=main"), "push main refused a one-part epic: {out}");
    assert_eq!(g(&origin, &["rev-parse", "main"]), g(&repo, &["rev-parse", "main"]));
}
