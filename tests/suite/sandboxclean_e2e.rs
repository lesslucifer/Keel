//! E-SANDBOXCLEAN's epic test (DEC-104): a worker starts with the Bash sandbox off and nothing built around it,
//! and the file guard the launcher wires in its place holds the paths the sandbox used to. A scratch repository
//! made by scripts/router-scratch.sh, a fake claude behind ROUTER_CLAUDE and no network: a WU worktree holding
//! app/, the real launcher through `keel router worker`, the settings it writes, the hook of those settings run as
//! Claude Code runs it on Bash commands, and the launcher's whole end (spawn, stop, worktree remove).
compiled!();

use std::path::{Path, PathBuf};
use std::process::Stdio;
use tempfile::TempDir;

use crate::common;
use crate::router::{bounded_within, calls, decision, git, keel_folder, root, settings_of, stub_claude, E2E_BOUND};

/// The scratch repository a run works in, its Keel folder, the fake claude, the fake's state, the home and TMPDIR.
struct Fixture {
    c: PathBuf,
    k: PathBuf,
    stub: PathBuf,
    state: PathBuf,
    home: PathBuf,
    tmp: PathBuf,
}

impl Fixture {
    /// `keel router <tool> ...` from the scratch checkout.
    fn router(&self, tool: &str, args: &[&str]) -> (bool, String) {
        let mut p = common::cmd(env!("CARGO_BIN_EXE_keel"));
        p.args(["router", tool])
            .args(args)
            .current_dir(&self.c)
            .env("KEEL_HOME", &self.k)
            .env("ROUTER_CLAUDE", &self.stub)
            .env("STUB_STATE", &self.state)
            .env("HOME", &self.home)
            .env("XDG_CONFIG_HOME", self.home.join(".config"))
            .env("PATH", common::path_with(Path::new(env!("CARGO_BIN_EXE_keel")).parent().unwrap()))
            .env("TMPDIR", &self.tmp);
        bounded_within(p, E2E_BOUND)
    }
}

/// The worker's file guard hook run as Claude Code runs it, on one Bash command of the worktree `wt`;
/// Some(reason) = denied, None = the call goes on.
fn hook_verdict(hook: &str, wt: &Path, cmd: &str) -> Option<String> {
    let event = serde_json::json!({"agent_type": "worker", "tool_name": "Bash", "tool_input": {"command": cmd}, "cwd": wt});
    let mut p = common::cmd("/bin/sh")
        .args(["-c", hook])
        .current_dir(wt)
        .env("CLAUDE_PROJECT_DIR", wt)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    std::io::Write::write_all(&mut p.stdin.take().unwrap(), event.to_string().as_bytes()).unwrap();
    decision(&event, p.wait_with_output().unwrap())
}

/// The store's bytes, as the main checkout has them.
fn store(main: &Path) -> Vec<u8> {
    std::fs::read(main.join(".router/app/store.db")).unwrap()
}

/// Every name under `dir` that looks like the removed private pnpm home.
fn pnpm_homes(dir: &Path) -> Vec<String> {
    std::fs::read_dir(dir)
        .unwrap()
        .filter_map(|e| e.ok())
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|n| n.starts_with("keel-worker-pnpm"))
        .collect()
}

#[test]
fn epic_e2e_a_worker_starts_with_the_box_off_and_the_file_guard_holds_the_paths_it_left() {
    let d = TempDir::new().unwrap();
    let base = d.path().canonicalize().unwrap();
    let tmp = base.join("tmp");
    std::fs::create_dir_all(&tmp).unwrap();
    // the scratch repository, as a worker makes one
    let o = common::cmd("sh").arg(root().join("scripts/router-scratch.sh")).arg("new").env("TMPDIR", &tmp).output().unwrap();
    assert!(o.status.success(), "{}", String::from_utf8_lossy(&o.stderr));
    let c = Path::new(String::from_utf8(o.stdout).unwrap().trim()).canonicalize().unwrap();
    let k = base.join("keel");
    keel_folder(&k);
    std::fs::create_dir_all(c.join(".keel")).unwrap();
    std::fs::copy(root().join(".keel/config.toml"), c.join(".keel/config.toml")).unwrap();
    std::fs::create_dir_all(c.join(".router/briefs")).unwrap();
    std::fs::write(c.join(".router/briefs/b.md"), "do the thing\n").unwrap();
    std::fs::write(c.join(".gitignore"), ".router/\n.keel-scratch\n").unwrap();
    std::fs::create_dir_all(c.join("app")).unwrap();
    std::fs::write(c.join("app/package.json"), "{\"name\":\"app\",\"private\":true}\n").unwrap();
    git(&c, &["checkout", "-q", "-b", "main"]);
    git(&c, &["add", "."]);
    git(&c, &["commit", "-qm", "base"]);
    git(&c, &["branch", "epic/E-X"]);
    git(&c, &["worktree", "add", "-q", "../wt", "-b", "wu/E-X/a", "epic/E-X"]);
    let wt = c.parent().unwrap().join("wt").canonicalize().unwrap();
    assert!(wt.join("app/package.json").is_file(), "the WU worktree has no app/: {}", wt.display());
    let home = base.join("home");
    std::fs::create_dir_all(home.join(".claude")).unwrap();
    let stub = base.join("claude");
    stub_claude(&stub);
    let state = base.join("state");
    std::fs::create_dir_all(&state).unwrap();
    let f = Fixture { c, k, stub, state, home, tmp };
    let c: &Path = &f.c;
    let run = |args: &[&str]| f.router("worker", args);

    // 1 · spawn: the settings say the box is off and nothing else, the env is clean and the prompt names no box
    let (ok, out) = run(&["spawn", "w1", wt.to_str().unwrap(), ".router/briefs/b.md", "opus"]);
    assert!(ok && out.starts_with("RUNNING name=w1 "), "{out}");
    let a = calls(&f.state)
        .into_iter()
        .rfind(|(_, a)| a[0] == "--bg" && a.windows(2).any(|w| w[0] == "-n" && w[1] == "w1"))
        .expect("no background session for w1")
        .1;
    let s = settings_of(&a);
    assert_eq!(s["sandbox"], serde_json::json!({"enabled": false}), "the sandbox is not exactly off: {s}");
    for k in ["allowWrite", "denyWrite", "denyRead", "network", "excludedCommands", "autoAllowBashIfSandboxed", "allowUnsandboxedCommands"] {
        assert!(s.get(k).is_none(), "{k} is still in the worker's settings: {s}");
    }
    assert_eq!(
        s["env"],
        serde_json::json!({"KEEL_WORKER": "1", "SSH_AUTH_SOCK": "", "GH_TOKEN": "", "GITHUB_TOKEN": ""}),
        "the worker's env is not the launcher's four keys alone: {s}"
    );
    for am in ["environment", "allow", "soft_deny"] {
        assert!(s["autoMode"][am].as_array().is_some_and(|v| !v.is_empty()), "autoMode.{am} is missing: {s}");
    }
    let hooks = s["hooks"]["PreToolUse"].as_array().unwrap_or_else(|| panic!("no PreToolUse hook: {s}"));
    assert_eq!(hooks.len(), 1, "the worker gets one guard hook: {s}");
    let hook = hooks[0]["hooks"][0]["command"].as_str().unwrap_or_else(|| panic!("no hook command: {s}"));
    assert!(hook.contains("router-file-guard.sh"), "the hook is not the file guard: {hook}");
    let prompt = a.last().unwrap().to_ascii_lowercase();
    for word in ["sandbox", "requests/", "router-except.sh", "keel_except", "keel_approved", "pnpm home"] {
        assert!(!prompt.contains(word), "the start prompt still says {word}: {}", a.last().unwrap());
    }
    assert!(prompt.contains("report the exact command and why to the router"), "the report rule is not in the prompt: {}", a.last().unwrap());
    assert!(!a.iter().any(|x| x.contains("router-except.sh")), "the removed exception wrapper is still granted: {a:?}");

    // 2 · the hook of those settings, on the commands the sandbox used to bound
    let denied = |cmd: &str, why: &str| {
        let r = hook_verdict(hook, &wt, cmd).unwrap_or_else(|| panic!("the guard let {cmd:?} through"));
        assert!(r.contains(why), "the refusal of {cmd:?} does not name {why}: {r}");
    };
    denied("cat ~/.ssh/id_ed25519", ".ssh");
    denied("cd ~/.s*; cat id_ed25519", "pattern");
    // epic review round 1: a glob word's .. is folded before the glob is matched
    denied("ls ../*/.router", "pattern");
    denied("cat ../../*/.ssh/id_ed25519", "pattern");
    // epic review round 2: `.?` expands to `..` in bash and sh, so it is the parent step
    denied("cat .?/*/.router/x", "pattern");
    denied("cat .?/.?/*/.ssh/id_ed25519", "pattern");
    denied("printf x > .git/hooks/pre-commit", ".git");
    denied("printf x > .git/config", ".git");
    for cmd in ["cargo test", "node shots/run.ts", "git status"] {
        assert_eq!(hook_verdict(hook, &wt, cmd), None, "the guard denied {cmd:?}");
    }

    // 3 · the removed approval path: the launcher mints nothing, and its unknown mode is a refusal
    for key in ["KEEL_EXCEPT", "KEEL_APPROVED", "PNPM_HOME"] {
        assert!(!a.iter().any(|x| x.contains(key)), "{key} is still passed: {a:?}");
    }
    let (ok, out) = run(&["approve", "w1", "0"]);
    assert!(!ok && out.contains("spawn|stop|resume|status|prune|worktree|watchdog|merge|sync|push"), "approve is not an unknown mode: {out}");

    // 4 · router-app.sh from the worktree: the guard refuses the router's own script and the store stands still
    let (ok, out) = f.router("app", &["start", "r1"]);
    assert!(ok, "no store to protect: {out}");
    let before = store(c);
    let r = hook_verdict(hook, &wt, &format!("sh {}/scripts/router-app.sh start r1", f.k.display())).expect("the guard let router-app.sh run");
    assert!(r.contains("router-app.sh") && r.contains("not a worker's to run"), "{r}");
    assert_eq!(store(c), before, "the refused router-app.sh changed the store");
    assert!(!c.join(".router/app/store.db-journal").exists(), "a refused write left a journal");

    // 5 · stop, then worktree remove: nothing to reclaim, no error
    let (ok, out) = run(&["stop", "w1"]);
    assert!(ok && out.starts_with("STOPPED name=w1 "), "{out}");
    let (ok, out) = run(&["worktree", "remove", "wu/E-X/a"]);
    assert!(ok && out.starts_with("REMOVED ") && out.contains("branch=wu/E-X/a"), "{out}");
    assert!(!wt.exists(), "the worktree is still at {}", wt.display());
    assert!(pnpm_homes(&f.tmp).is_empty(), "a private pnpm home was left under {}: {:?}", f.tmp.display(), pnpm_homes(&f.tmp));
    assert!(pnpm_homes(&base).is_empty(), "a private pnpm home was left under {}: {:?}", base.display(), pnpm_homes(&base));
}
