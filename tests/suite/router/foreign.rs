//! E-APPBUNDLE.W4, the WU's contract at its boundary: on a project that holds only `.keel/config.toml` and
//! `.keel/mr-allowed` - no `scripts/`, no `.claude/agents/`, no `.claude/settings.json` - the router does all its work
//! with one command, `keel router <tool> <args>`, which runs the same-version script of the Keel folder `keel bundle
//! write` made; the scripts find the project through git from the working directory. The launcher cuts the worktree
//! and starts a worker whose persona and file guard come from the Keel folder, the router's guard and the worker's
//! file guard refuse what they refused before, the watchdog writes the project's store, and a router that cannot call
//! keel is told at its first context.
compiled!();

use super::*;

/// A foreign project: a repository with a policy (the worker keys of a plain project, no pnpm or cargo switch) and a
/// signer list, committed on main with an `epic/E-X` branch; and its Keel folder, written by `keel bundle write`.
struct Foreign {
    _d: TempDir,
    base: PathBuf,
    repo: PathBuf,
    k: PathBuf,
    home: PathBuf,
    state: PathBuf,
    stub: PathBuf,
}

fn foreign() -> Foreign {
    let d = TempDir::new().unwrap();
    let base = d.path().canonicalize().unwrap();
    let (repo, k, home, state) = (base.join("foreign"), base.join("keel-folder"), base.join("home"), base.join("state"));
    for p in [&repo, &home, &state, &state.join("tmp")] {
        std::fs::create_dir_all(p).unwrap();
    }
    // the Keel folder, as the app ships it
    let o = common::cmd(env!("CARGO_BIN_EXE_keel")).args(["bundle", "write"]).arg(&k).current_dir(&base).output().unwrap();
    assert!(o.status.success(), "{}", String::from_utf8_lossy(&o.stderr));
    git(&repo, &["init", "-q", "-b", "main"]);
    std::fs::create_dir_all(repo.join(".keel")).unwrap();
    let keys = KEYS_ROUTER.replace("worktree_pnpm = \"app\"\nworktree_lean_target = true\n", "");
    std::fs::write(repo.join(".keel/config.toml"), format!("code_paths = [\"src/\"]\n\n[mr]\ntiers = [\"username\"]\n\n{keys}")).unwrap();
    std::fs::write(repo.join(".keel/mr-allowed"), "username: owner\n").unwrap();
    std::fs::write(repo.join(".gitignore"), ".router/\n").unwrap();
    // what the pnpm and cargo steps would act on, were they switched on
    std::fs::create_dir_all(repo.join("app")).unwrap();
    std::fs::write(repo.join("app/pnpm-lock.yaml"), "lockfileVersion: '9.0'\n").unwrap();
    std::fs::write(repo.join("app/package.json"), "{}\n").unwrap();
    std::fs::write(repo.join("Cargo.toml"), "[package]\nname = \"x\"\n").unwrap();
    git(&repo, &["add", "."]);
    git(&repo, &["commit", "-qm", "base"]);
    git(&repo, &["branch", "epic/E-X"]);
    std::fs::create_dir_all(repo.join(".router/briefs")).unwrap();
    std::fs::write(repo.join(".router/briefs/b.md"), "do the thing\n").unwrap();
    let stub = base.join("claude");
    stub_claude(&stub);
    // a pnpm and a cargo that record every call: a step of Keel's own would show here
    std::fs::create_dir_all(state.join("bin")).unwrap();
    for n in ["pnpm", "cargo"] {
        std::fs::write(state.join("bin").join(n), format!("#!/bin/sh\necho \"$PWD | $*\" >> \"$STUB_STATE/{n}.log\"\n")).unwrap();
        std::fs::set_permissions(state.join("bin").join(n), std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
    }
    // the folder holds the scripts and settings and the project holds none of them
    for absent in ["scripts", ".claude", "templates"] {
        assert!(!repo.join(absent).exists(), "{absent} in the project");
    }
    Foreign { _d: d, base, repo, k, home, state, stub }
}

impl Foreign {
    /// `keel router <args>` from `dir` as the router runs it: keel from the Keel folder's own bin, KEEL_HOME naming it.
    fn keel(&self, dir: &Path, args: &[&str]) -> Output {
        self.keel_with(dir, args, &[])
    }

    fn keel_with(&self, dir: &Path, args: &[&str], env: &[(&str, &str)]) -> Output {
        let mut c = common::cmd(self.k.join("bin/keel"));
        c.args(args)
            .current_dir(dir)
            .env("KEEL_HOME", &self.k)
            .env("PATH", common::test_path(&common::path_with(self.k.join("bin")), Some(&self.state.join("bin"))))
            .env("HOME", &self.home)
            .env("XDG_CONFIG_HOME", self.home.join(".config"))
            .env("TMPDIR", self.state.join("tmp"))
            .env("ROUTER_CLAUDE", &self.stub)
            .env("STUB_STATE", &self.state)
            .envs(env.iter().copied());
        c.output().unwrap()
    }

    fn run(&self, args: &[&str]) -> (bool, String) {
        let o = self.keel(&self.repo, args);
        (o.status.success(), format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr)))
    }

    /// A hook command of the Keel folder's router settings, run in `dir` as Claude Code runs it, on `stdin`.
    fn router_hook(&self, event: &str, i: usize, dir: &Path, stdin: &str, path: Option<&str>) -> Output {
        let s: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(self.k.join("settings/router.json")).unwrap()).unwrap();
        let cmd = s["hooks"][event][i]["hooks"][0]["command"].as_str().unwrap().to_string();
        let mut c = common::cmd("/bin/sh");
        c.args(["-c", &cmd]).current_dir(dir).env("CLAUDE_PROJECT_DIR", dir).env("KEEL_HOME", &self.k).env("HOME", &self.home);
        if let Some(p) = path {
            c.env("PATH", p);
        }
        let mut p = c.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().unwrap();
        std::io::Write::write_all(&mut p.stdin.take().unwrap(), stdin.as_bytes()).unwrap();
        p.wait_with_output().unwrap()
    }

    /// The router guard's verdict on one Bash command through the Keel folder's own hook: Some(reason) = denied.
    fn router_says(&self, cmd: &str) -> Option<String> {
        let ev = serde_json::json!({"agent_type": "router", "tool_name": "Bash", "tool_input": {"command": cmd}, "cwd": self.repo});
        decision(&ev, self.router_hook("PreToolUse", 0, &self.repo, &ev.to_string(), None))
    }
}

/// The scenario: worktree add, a spawn from the Keel folder, the file guard in the argv, the router's guard and reload
/// hooks, the store, the watchdog and the refusals - all on the foreign project.
#[test]
fn a_project_with_only_a_policy_runs_the_router_from_the_keel_folder() {
    let f = foreign();
    // 1 · the launcher cuts the worktrees from the checkout it is run in, beside it
    let (ok, out) = f.run(&["router", "worker", "worktree", "add", "epic/E-X"]);
    assert!(ok, "{out}");
    let (ok, out) = f.run(&["router", "worker", "worktree", "add", "wu/E-X/a"]);
    assert!(ok, "{out}");
    let wt = f.base.join("foreign-E-X-a");
    assert_eq!(field(&out, "path="), wt.to_str().unwrap(), "{out}");
    assert!(out.contains("branch=wu/E-X/a base=epic/E-X "), "{out}");
    assert!(wt.is_dir() && !wt.join(".claude").exists(), "the worktree holds a persona or settings of the project's");

    // 2 · no pnpm, cargo or seed step ran: none was switched on, though the project holds an app/ and a Cargo.toml
    assert!(!f.state.join("pnpm.log").exists() && !f.state.join("cargo.log").exists(), "a step of Keel's own ran");
    let log = f.state.join("tmp").read_dir().unwrap().filter(|e| e.as_ref().unwrap().file_name().to_string_lossy().starts_with("keel-")).count();
    assert_eq!(log, 0, "a pnpm seed or store folder appeared in the temp folder");

    // 3 · the worker: started from the Keel folder, persona through --agents, file guard from the Keel folder
    let (ok, out) = f.run(&["router", "worker", "spawn", "a", wt.to_str().unwrap(), ".router/briefs/b.md", "opus"]);
    assert!(ok && out.starts_with("RUNNING name=a "), "{out}");
    let (dir, a) = calls(&f.state).into_iter().rfind(|(_, a)| a[0] == "--bg").unwrap();
    assert_eq!(dir, wt.to_str().unwrap());
    let persona: serde_json::Value = serde_json::from_str(&option(&a, "--agents")).unwrap();
    let shipped: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(f.k.join("settings/agents.json")).unwrap()).unwrap();
    assert_eq!(persona, serde_json::json!({"worker": shipped["worker"]}));
    assert!(persona["worker"]["prompt"].as_str().unwrap().starts_with("You are a worker session"), "{persona}");
    assert_eq!(option(&a, "--agent"), "worker");
    let settings = settings_of(&a);
    let hook = settings["hooks"]["PreToolUse"][0]["hooks"][0]["command"].as_str().unwrap().to_string();
    assert!(hook.starts_with(&format!("sh '{}/scripts/router-file-guard.sh' '{}' ", f.k.display(), wt.display())), "{hook}");
    let allowed = a.iter().skip_while(|x| *x != "--allowedTools").take_while(|x| *x != "--disallowedTools").cloned().collect::<Vec<_>>();
    assert!(!allowed.iter().any(|x| x.contains("router-except.sh")), "the exception wrapper is gone from --allowedTools: {allowed:?}");
    assert!(allowed.contains(&"Bash(keel router scratch)".to_string()) && !allowed.iter().any(|x| x.contains("scripts/router-scratch.sh")), "{allowed:?}");

    // 4 · that hook, run as the worker's session runs it: an Edit outside the worktree is denied, one inside passes
    let guard_in = |file: &Path| {
        let ev = serde_json::json!({"tool_name": "Edit", "tool_input": {"file_path": file}, "cwd": wt});
        let mut p =
            common::cmd("/bin/sh").args(["-c", &hook]).current_dir(&wt).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().unwrap();
        std::io::Write::write_all(&mut p.stdin.take().unwrap(), ev.to_string().as_bytes()).unwrap();
        decision(&ev, p.wait_with_output().unwrap())
    };
    assert!(guard_in(&f.repo.join("src/x.rs")).is_some(), "an Edit of the main checkout passed");
    assert!(guard_in(&f.base.join("elsewhere.txt")).is_some(), "an Edit outside the worktree passed");
    assert_eq!(guard_in(&wt.join("src/y.rs")), None, "an Edit inside the worktree was denied");

    // 5 · the router's guard hook, run from the Keel folder in the project: the same verdicts as before
    for ok in ["keel router worker status", "keel router app show items", "keel router worker worktree add wu/E-X/b"] {
        assert_eq!(f.router_says(ok), None, "denied {ok:?}");
    }
    for no in ["rm -rf x", "scripts/router-worker.sh status", "keel router scratch new", "keel router worker status ../x"] {
        assert!(f.router_says(no).is_some(), "admitted {no:?}");
    }

    // 6 · the store: the router's app tool reads and writes <repo>/.router/app/store.db, found through git from the cwd
    let (ok, out) = f.run(&["router", "app", "start", "r1"]);
    assert!(ok, "{out}");
    let db = f.repo.join(".router/app/store.db");
    assert!(db.is_file(), "no store in the project: {out}");
    let (ok, out) = f.run(&["router", "app", "show", "items"]);
    assert!(ok, "{out}");
    // from a subfolder and from the worktree the same store: the main checkout's
    std::fs::create_dir_all(f.repo.join("sub")).unwrap();
    let o = f.keel(&f.repo.join("sub"), &["router", "app", "show", "items"]);
    assert!(o.status.success(), "{o:?}");
    assert!(!f.repo.join("sub/.router").exists() && !wt.join(".router").exists(), "a store was made outside the main checkout");

    // 7 · the watchdog's facts write one worker line to that store (the router is a session the CLI lists)
    let mut rows = serde_json::from_str::<Vec<serde_json::Value>>(&std::fs::read_to_string(f.state.join("sessions.json")).unwrap()).unwrap();
    rows.push(serde_json::json!({"id": "r100", "sessionId": "r100-x", "name": "r1", "cwd": f.repo, "kind": "background", "status": "idle"}));
    std::fs::write(f.state.join("sessions.json"), serde_json::to_string(&rows).unwrap()).unwrap();
    let (ok, out) = f.run(&["router", "worker", "watchdog", "facts", "r1"]);
    assert!(ok && out.starts_with("Report to r1.\n") && out.contains("a: "), "{out}");
    let lines = common::sqlite_rows(&db, "SELECT line FROM changes ORDER BY seq");
    let keys: Vec<String> = lines
        .iter()
        .map(|r| serde_json::from_str::<serde_json::Value>(r["line"].as_str().unwrap()).unwrap()["key"].as_str().unwrap_or("").to_string())
        .collect();
    assert!(keys.iter().any(|k| k == "worker/a"), "the facts wrote no worker line: {keys:?}");

    // 8 · refusals: an unknown tool and none exit 2 with one line naming the tools
    for args in [&["router", "nope"][..], &["router"]] {
        let o = f.keel(&f.repo, args);
        let said = format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr));
        assert_eq!(o.status.code(), Some(2), "{said}");
        assert_eq!(said.lines().count(), 1, "{said}");
        assert!(said.contains("worker, app, watch, inbox, notify, scratch"), "{said}");
    }
    // a working directory outside any checkout is refused by the script, never taken for the project
    let outside = f.base.join("outside");
    std::fs::create_dir_all(&outside).unwrap();
    let o = f.keel_with(&outside, &["router", "worker", "status"], &[("GIT_CEILING_DIRECTORIES", f.base.to_str().unwrap())]);
    assert!(!o.status.success() && String::from_utf8_lossy(&o.stderr).contains("not inside a git checkout"), "{o:?}");

    // 9 · the pnpm stub, the cargo stub and the seed store were never called (see step 2): the folder's scripts
    // ran nothing of Keel's own
    assert!(!f.state.join("pnpm.log").exists() && !f.state.join("cargo.log").exists());
}

/// A router whose PATH holds no keel (or another version) is told at its first context, by the Keel folder's own reload
/// hook as the router's settings wire it, with the line that fixes it.
#[test]
fn the_wired_reload_hook_tells_a_router_without_keel_on_its_path() {
    let f = foreign();
    let bare = TempDir::new().unwrap();
    let bin = bare.path().join("bin");
    std::fs::create_dir_all(&bin).unwrap();
    for tool in ["jq", "git", "sed", "head", "sh", "cat", "dirname", "awk"] {
        let at = common::on_path(common::path(), tool, |p| p.is_file()).unwrap();
        let _ = std::os::unix::fs::symlink(at, bin.join(tool));
    }
    let ev = r#"{"hook_event_name":"SessionStart","source":"startup","agent_type":"router"}"#;
    let o = f.router_hook("SessionStart", 0, &f.repo, ev, Some(bin.to_str().unwrap()));
    let ctx = super::reload::context(&o).unwrap();
    assert!(
        ctx.contains("keel is not on this session's PATH") && ctx.contains("export PATH=$HOME/.keel/bin:$PATH") && ctx.contains("open the Keel app"),
        "{ctx}"
    );
    assert!(ctx.contains(&format!("as at HEAD of {}", f.repo.display())) && ctx.contains("worker_model = \"opus\""), "the project's policy: {ctx}");
    // with this keel on the PATH the same hook adds no warning
    let o = f.router_hook("SessionStart", 0, &f.repo, ev, Some(&common::path_with(f.k.join("bin"))));
    let ctx = super::reload::context(&o).unwrap();
    assert!(!ctx.contains("WARNING") && ctx.contains(super::reload::ORDER), "{ctx}");
}
