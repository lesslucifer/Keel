//! The router's enforcement surface (E-ROUTER close review): the PreToolUse guard
//! `scripts/router-guard.jq` as `templates/router-settings.json` wires it, the background-session launcher
//! `scripts/router-worker.sh` (with a stub `claude`), the owner-action watch, and the shipped PUSHED watch probe.
//! Needs `jq`, `sh`, `uuidgen` and `shasum` on PATH, as the guard and launcher do.
compiled!();

use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::time::{Duration, Instant};
use tempfile::TempDir;

use crate::common;

mod approvals;
mod bash_paths;
mod e2e;
mod exceptions;
mod file_guard;
mod foreign;
mod guard;
mod isolation;
mod launcher;
mod overrides;
mod profiles;
mod reload;
mod resume;
mod rule_text;
mod sandbox;
mod update_log;
mod watch;
mod watchdog;
mod worktree;

pub(crate) fn root() -> &'static Path {
    Path::new(env!("CARGO_MANIFEST_DIR"))
}

/// Run the guard on one PreToolUse input; Some(reason) = denied, None = allowed.
fn guard(agent: &str, tool: &str, input: serde_json::Value) -> Option<String> {
    guard_event(serde_json::json!({"agent_type": agent, "tool_name": tool, "tool_input": input, "cwd": "/r"}))
}

/// Run the guard on one whole PreToolUse event; Some(reason) = denied, None = allowed.
fn guard_event(event: serde_json::Value) -> Option<String> {
    guard_event_in(event, None)
}

/// Run the guard on one event with KEEL_ROUTER_MODE set to `mode` in the hook's environment, or unset.
fn guard_event_in(event: serde_json::Value, mode: Option<&str>) -> Option<String> {
    let mut c = Command::new("jq");
    c.args(["-c", "-f"]).arg(root().join("scripts/router-guard.jq")).stdin(Stdio::piped()).stdout(Stdio::piped()).env_remove("KEEL_ROUTER_MODE");
    if let Some(m) = mode {
        c.env("KEEL_ROUTER_MODE", m);
    }
    let mut p = c.spawn().unwrap();
    std::io::Write::write_all(&mut p.stdin.take().unwrap(), event.to_string().as_bytes()).unwrap();
    decision(&event, p.wait_with_output().unwrap())
}

/// The guard's verdict on `event` from its process output; Some(reason) = denied, None = allowed.
pub(crate) fn decision(event: &serde_json::Value, o: Output) -> Option<String> {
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

/// The router's settings as the Keel folder ships them (E-APPBUNDLE.W5: Keel's own repo holds none of its own).
fn settings() -> serde_json::Value {
    serde_json::from_str(&std::fs::read_to_string(root().join("templates/router-settings.json")).unwrap()).unwrap()
}

/// Upper bound on any wait for another process; a hung script fails the test instead of hanging it.
const BOUND: Duration = Duration::from_secs(10);
/// B54: hang guard, not the behaviour - the whole-flow tests' steps get a wider bound than BOUND.
pub(crate) const E2E_BOUND: Duration = Duration::from_secs(60);
pub(crate) fn git(d: &Path, a: &[&str]) -> Output {
    let o = common::as_tester(common::cmd("git").args(["-c", "core.hooksPath=/dev/null"]).args(a).current_dir(d)).output().unwrap();
    assert!(o.status.success(), "git {a:?}: {}", String::from_utf8_lossy(&o.stderr));
    o
}

struct Launcher {
    _d: TempDir,
    main: PathBuf,
    /// The Keel folder the scripts run from, apart from the project (E-APPBUNDLE.W4).
    k: PathBuf,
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
pub(crate) fn stub_claude(stub: &Path) {
    std::fs::write(stub, concat!(
        "#!/bin/sh\nS=$STUB_STATE\nprintf '%s ' \"$PWD\" >> \"$S/calls\"; printf '[%s]' \"$@\" >> \"$S/calls\"; echo >> \"$S/calls\"\n",
        "env | grep '^GIT_' >> \"$S/git-env\"\n",
        "st= p=; for a in \"$@\"; do [ \"$p\" != --settings ] || st=$a; p=$a; done\n",
        "[ -z \"$st\" ] || { if [ -f \"$st\" ]; then jq -r '.env // {} | to_entries[] | select(.key | test(\"^(PNPM_HOME|pnpm_config_)\")) | \"\\(.key)=\\(.value)\"' \"$st\" >> \"$S/pnpm-env\"; else printf '%s' \"$st\" | jq -r '.env // {} | to_entries[] | select(.key | test(\"^(PNPM_HOME|pnpm_config_)\")) | \"\\(.key)=\\(.value)\"' >> \"$S/pnpm-env\"; fi; }\n",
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
    Launcher { main, k: base.join("keel"), wt: base.join("wt"), wt2: base.join("wt2"), stub: base.join("claude"), state: base.join("state"), _d: d }
}

fn build_launcher(base: &Path) {
    let base = base.canonicalize().unwrap();
    let main = base.join("main");
    std::fs::create_dir_all(main.join(".router/briefs")).unwrap();
    keel_folder(&base.join("keel"));
    std::fs::write(main.join(".gitignore"), ".router/\n/target/\napp/node_modules\n").unwrap();
    std::fs::write(main.join(".router/briefs/b.md"), "do the thing\n").unwrap();
    std::fs::create_dir_all(main.join(".keel")).unwrap();
    std::fs::write(main.join(".keel/config.toml"), keys_config()).unwrap();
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

/// A Keel folder at `k` as the app ships it, minus the binary (E-APPBUNDLE.W4): every script of the repository, the
/// two settings files from their templates, and an agents file with a router and a worker of fixed words. A project
/// that runs from it holds no script, no `.claude/agents/` and no `.claude/settings.json` of its own.
pub(crate) fn keel_folder(k: &Path) {
    std::fs::create_dir_all(k.join("scripts")).unwrap();
    std::fs::create_dir_all(k.join("settings")).unwrap();
    for e in std::fs::read_dir(root().join("scripts")).unwrap() {
        let e = e.unwrap();
        std::fs::copy(e.path(), k.join("scripts").join(e.file_name())).unwrap();
    }
    std::fs::copy(root().join("templates/router-settings.json"), k.join("settings/router.json")).unwrap();
    std::fs::copy(root().join("templates/worker-settings.json"), k.join("settings/worker.json")).unwrap();
    let agents = serde_json::json!({
        "router": {"description": "Router role", "prompt": "router persona", "tools": ["Read", "Bash"]},
        "worker": {"description": "Background worker session started by the launcher.", "prompt": "worker persona"}
    });
    std::fs::write(k.join("settings/agents.json"), agents.to_string()).unwrap();
}

/// The worker policy as it stood before E-WHOST: `[router]`'s worker keys, which the launcher still reads as
/// the one implicit profile, "default", when no `[router.profile.<id>]` table exists (DEC-91).
pub(crate) const KEYS_ROUTER: &str = "[router]\nworker_model = \"opus\"\nworker_efforts = [\"low\", \"high\"]\nworker_default_effort = \"low\"\nplanner_effort = \"high\"\nworker_permission_mode = \"auto\"\nwatchdog_model = \"haiku\"\nreuse_max_context_cold = 200000\nreuse_max_context_warm = 400000\nworktree_pnpm = \"app\"\nworktree_lean_target = true\n";

/// This repository's committed config with its router section (the `[router]` table and every
/// `[router.profile.<id>]` table) replaced by `router`.
fn config_with_router(router: &str) -> String {
    let config = std::fs::read_to_string(root().join(".keel/config.toml")).unwrap();
    let mut out = String::new();
    let mut skip = false;
    for l in config.lines() {
        if l.starts_with('[') {
            let r = l.starts_with("[router]") || l.starts_with("[router.");
            if r && !skip && !out.contains("[router]") {
                out.push_str(router);
                out.push('\n');
            }
            skip = r;
        }
        if !skip {
            out.push_str(l);
            out.push('\n');
        }
    }
    out
}

/// The launcher fixtures' config: this repository's, with the worker keys of before E-WHOST as its policy.
fn keys_config() -> String {
    config_with_router(KEYS_ROUTER)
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
        common::assert_not_a_real_router_root(&self.main);
        let mut c = common::cmd(env!("CARGO_BIN_EXE_keel"));
        c.args(["router", "worker"])
            .args(args)
            .current_dir(&self.main)
            .env("KEEL_HOME", &self.k)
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
pub(crate) fn calls(state: &Path) -> Vec<(String, Vec<String>)> {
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
    "keel router scratch",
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
const WORKER_DENIES: [&str; 36] = [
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
    "keel router worker",
    "keel router app",
    "keel router notify",
    "keel router watch",
    "keel router inbox",
    "keel router session",
    "keel claude",
    "keel link",
    "keel migrate",
    "keel bundle write",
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
/// paths, and (E-SANDTRIM.W1) the router's approval key and the six credential files.
fn worker_read_denies(router: &str) -> Vec<String> {
    vec![
        "Read(~/.ssh/**)".into(),
        "Read(~/.claude/channels/**)".into(),
        format!("Read(/{router}/.router/keys/**)"),
        "Read(~/.git-credentials)".into(),
        "Read(~/.config/git/credentials)".into(),
        "Read(~/.config/gh/**)".into(),
        "Read(~/.netrc)".into(),
        "Read(~/.cargo/credentials)".into(),
        "Read(~/.cargo/credentials.toml)".into(),
    ]
}
/// The main checkout of the repository whose worktree is `dir`, as git lists it.
fn main_of(dir: &Path) -> String {
    let list = String::from_utf8(git(dir, &["worktree", "list", "--porcelain"]).stdout).unwrap();
    list.lines().next().unwrap().strip_prefix("worktree ").unwrap().to_string()
}

/// The worker file guard's hook command for a launcher in `router` and a worker in `wt`, with the
/// launcher's `home` (E-WMODE review round 2, DEC-37).
fn guard_hook(k: &str, wt: &str, home: &str) -> String {
    format!("sh '{k}/scripts/router-file-guard.sh' '{wt}' '{home}' || {{ echo 'worker file guard: failed - tool call denied' >&2; exit 2; }}")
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
            "--agents",
            "--agent",
            "--setting-sources",
            "--strict-mcp-config",
            "--plugin-dir",
            "--settings",
            "--allowedTools",
            "--disallowedTools",
            "--permission-mode"
        ],
        "{name}: options in {a:?}"
    );
    assert_eq!(option(&a, "--agent"), "worker");
    // the persona travels in the argv, from the Keel folder, never from the worktree
    let k = state.parent().unwrap().join("keel");
    let agents: serde_json::Value = serde_json::from_str(&option(&a, "--agents")).unwrap();
    assert_eq!(agents.as_object().map(|o| o.keys().cloned().collect::<Vec<_>>()), Some(vec!["worker".to_string()]), "{name}: {agents}");
    let from_folder: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(k.join("settings/agents.json")).unwrap()).unwrap();
    assert_eq!(agents["worker"], from_folder["worker"], "{name}: the worker's persona is the Keel folder's");
    assert_eq!(option(&a, "--setting-sources"), "project,local");
    // E-APPBUNDLE.W5: the worker loads the Keel folder's plugin (skills, doc hooks), so a project ships no copy
    assert_eq!(option(&a, "--plugin-dir"), k.join("plugin").to_str().unwrap(), "{name}: the plugin comes from the Keel folder");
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
    deny.extend(worker_read_denies(router));
    if review {
        allow.extend(bash_pairs(["keel notes write cr"]));
        deny.extend(bash_pairs(["git add", "git commit"]));
        deny.extend(["Edit", "Write", "NotebookEdit"].map(String::from));
    } else {
        // E-SANDTRIM.W1: every run but --review may ask for and run an approval
        allow.push(format!("Bash({}/scripts/router-except.sh approved)", k.display()));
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
    assert_eq!(cmd, guard_hook(&k.display().to_string(), &dir, home), "{name}");
    a
}

/// The value after `flag` in an argv.
pub(crate) fn option(a: &[String], flag: &str) -> String {
    a[a.iter().position(|x| x == flag).unwrap() + 1].clone()
}

/// E-SANDTRIM.W1: every non-review run mints its own exception token (the run dir keeps only its sha256), so
/// two argvs of the same shape differ in exactly that one value. Mask it to compare the rest.
pub(crate) fn mask_token(s: &str) -> String {
    let re = regex::Regex::new(r#""KEEL_EXCEPT_TOKEN":"[0-9a-f]{32}""#).unwrap();
    re.replace_all(s, r#""KEEL_EXCEPT_TOKEN":"<tok>""#).into_owned()
}

/// The settings object claude is given: the inline `--settings` JSON, or the owner-only file a profile's
/// merged settings name (E-PROFENV).
pub(crate) fn settings_of(a: &[String]) -> serde_json::Value {
    let v = option(a, "--settings");
    let text = if v.trim_start().starts_with('{') { v } else { std::fs::read_to_string(&v).unwrap() };
    serde_json::from_str(&text).unwrap()
}

/// `x` with each run's own merged settings path (a run dir's settings.json) replaced by `RUN/settings.json`: a
/// resume runs in a fresh run dir, so two runs of one worker differ there and nowhere else (E-PROFENV).
fn scrub(x: &str) -> String {
    let mut out = x.to_string();
    while let Some(i) = out.find("/.router/runs/") {
        let Some(j) = out[i..].find("settings.json") else { break };
        out.replace_range(i..i + j + "settings.json".len(), "RUN/settings.json");
    }
    out
}

/// A settings object with its own run's merged settings path stood in (see `scrub`).
pub(crate) fn scrub_run_settings(v: &serde_json::Value) -> serde_json::Value {
    match v {
        serde_json::Value::String(s) => serde_json::Value::String(scrub(s)),
        serde_json::Value::Array(a) => serde_json::Value::Array(a.iter().map(scrub_run_settings).collect()),
        serde_json::Value::Object(o) => serde_json::Value::Object(o.iter().map(|(k, v)| (k.clone(), scrub_run_settings(v))).collect()),
        other => other.clone(),
    }
}

/// An argv with each run's own merged settings path stood in (see `scrub`).
pub(crate) fn scrub_argv(a: &[String]) -> Vec<String> {
    a.iter().map(|x| scrub(x)).collect()
}

/// What a resume must rebuild of a run's settings: the settings object with its run's merged settings path
/// stood in (E-PROFENV) and its own exception token masked (E-SANDTRIM.W1), as compact JSON.
pub(crate) fn rebuilt_settings(a: &[String]) -> String {
    mask_token(&scrub_run_settings(&settings_of(a)).to_string())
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

/// A command bounded by BOUND: a hung script fails the test instead of hanging it. Returns whether it succeeded, then stdout then stderr.
pub(crate) fn bounded(c: Command) -> (bool, String) {
    bounded_within(c, BOUND)
}

/// B54: `bounded` with a caller-chosen hang guard, for a flow whose steps legitimately outlast BOUND under load.
pub(crate) fn bounded_within(mut c: Command, bound: Duration) -> (bool, String) {
    let mut p = c.stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().unwrap();
    let t = Instant::now();
    while p.try_wait().unwrap().is_none() {
        if t.elapsed() > bound {
            p.kill().unwrap();
            panic!("{c:?}: no result within {bound:?}");
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    let o = p.wait_with_output().unwrap();
    (o.status.success(), format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr)))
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
    let _ = common::cmd(main.join("scripts/router-watch.sh")).current_dir(main).output();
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

const CAPTURED_WATCHDOG_SEND: &str = r#"{"cwd":"/r","scratchpad_dir":"/t","prompt_id":"p","permission_mode":"default","agent_type":"watchdog","hook_event_name":"PreToolUse","tool_name":"SendMessage","tool_input":{"to":"r1","summary":"FACTSMARK-185209","message":"FACTSMARK-185209\nSendMessage, CronCreate","type":"message","recipient":"r1","content":"FACTSMARK-185209\nSendMessage, CronCreate"},"tool_use_id":"u2"}"#;

const WATCHDOG_POLICY: &str =
    "[router]\nworker_model = \"opus\"\nworker_efforts = [\"low\", \"high\"]\nworker_default_effort = \"low\"\nplanner_effort = \"high\"\nwatchdog_model = \"haiku\"\n";

/// A launcher whose committed policy names a watchdog model and whose session list holds the router
/// r1, a background session in the router checkout.
fn watchdog_launcher() -> Launcher {
    let l = launcher();
    l.commit_config(Some(WATCHDOG_POLICY));
    l.set_sessions(&[router_row(&l)]);
    l
}

/// The argv of the watchdog session the stub started for `router` on the policy's model, checked option by option.
fn watchdog_argv(state: &Path, router: &str) -> (String, Vec<String>) {
    watchdog_argv_with(state, router, "haiku")
}

/// The argv of the watchdog session the stub started for `router`, with `model` as its `--model`.
fn watchdog_argv_with(state: &Path, router: &str, model: &str) -> (String, Vec<String>) {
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
    assert_eq!(option(&a, "--model"), model);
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
    /// Text that tries a SQL literal (E-APPHIST.W1): single quotes (one and two), backslashes, percent, underscore, `;`,
    /// `--`, `.`, `?`, an astral character, a combining mark, NUL, newline, DEL and a CJK character.
    fn sql_text(&mut self, max: usize) -> String {
        const ALPHABET: [&str; 18] =
            ["a", "Z", "'", "''", "\\", "%", "_", ";", "--", ".", "?", " ", "\u{1f600}", "e\u{301}", "\u{0}", "\n", "\u{7f}", "\u{6f22}"];
        (0..(self.next() as usize % max)).map(|_| ALPHABET[self.next() as usize % ALPHABET.len()]).collect()
    }
}

/// The fixture's copy of scripts/router-app.sh, run in its main checkout as the router runs it. The
/// script clears every GIT_*, so its git runs behind the test git shim, off the developer's config.
fn app(l: &Launcher, args: &[&str]) -> Output {
    let shim = l.state.join("gitshim");
    common::git_shim(&shim);
    common::assert_not_a_real_router_root(&l.main);
    common::cmd(l.k.join("scripts/router-app.sh")).args(args).current_dir(&l.main).env("PATH", common::path_with(&shim)).output().unwrap()
}

/// The main checkout's store: `.router/app/store.db` (E-APPHIST.W1).
fn store_db(l: &Launcher) -> PathBuf {
    l.main.join(".router/app/store.db")
}

/// Every change row's `line` of the main checkout's store, in order, as written (no store: none).
fn log_raw(l: &Launcher) -> Vec<String> {
    let db = store_db(l);
    if !db.exists() {
        return Vec::new();
    }
    common::sqlite_rows(&db, "SELECT line FROM changes ORDER BY seq").iter().map(|r| r["line"].as_str().unwrap().to_string()).collect()
}

/// Every change row's line of the main checkout's store, parsed (the fixture's reader of what the log held).
fn log_lines(l: &Launcher) -> Vec<serde_json::Value> {
    log_raw(l).iter().map(|x| serde_json::from_str(x).unwrap_or_else(|e| panic!("{e}: {x:?}"))).collect()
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

/// The launcher's name for a worktree's pnpm home: `keel-worker-pnpm-<cksum of the worktree path>`
/// under the temp root (E-WSANDBOX close, review round 1: one home per worktree, never one shared).
fn pnpm_home_of(temp_root: &Path, wt: &Path) -> PathBuf {
    let o = common::cmd("sh").arg("-c").arg("printf '%s\\n' \"$1\" | cksum | cut -d' ' -f1").arg("sh").arg(wt).output().unwrap();
    let c = String::from_utf8(o.stdout).unwrap().trim().to_string();
    temp_root.join(format!("keel-worker-pnpm-{c}"))
}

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

fn user_line(ts: &str) -> String {
    serde_json::json!({"type": "user", "isSidechain": false, "timestamp": ts, "message": {"role": "user", "content": "go"}}).to_string()
}

/// E-APPWORK.W1: a main-thread assistant record at `ts` holding `content`, its usage summing to `ctx`
/// (input + cache write + cache read, as status counts it).
fn said(ts: &str, ctx: u64, content: serde_json::Value) -> String {
    serde_json::json!({"type": "assistant", "isSidechain": false, "timestamp": ts, "message": {"role": "assistant", "model": "claude-opus",
        "content": content, "usage": {"input_tokens": 1, "cache_creation_input_tokens": 2, "cache_read_input_tokens": ctx - 3, "output_tokens": 9}}})
    .to_string()
}

/// E-APPWORK.W1: a SendMessage the worker sent at `ts`, in the captured shape (to, summary, message).
fn sent(ts: &str, ctx: u64, to: &str, summary: Option<&str>, message: &str) -> String {
    let mut input = serde_json::json!({"to": to, "message": message});
    if let Some(s) = summary {
        input["summary"] = s.into();
    }
    said(ts, ctx, serde_json::json!([{"type": "tool_use", "id": "toolu_1", "name": "SendMessage", "input": input}]))
}

/// E-APPWORK.W1: a run dir of worker `name` as spawn and resume seal it - its name, its session and its
/// brief - at `stamp` (14 digits) and `pid`, `mode` spawn or resume.
fn run_record(l: &Launcher, name: &str, sid: &str, stamp: &str, pid: u32, mode: &str, brief: &str) -> PathBuf {
    let d = l.main.join(format!(".router/runs/{name}-{stamp}-{pid}-{mode}"));
    std::fs::create_dir_all(&d).unwrap();
    std::fs::write(d.join("name"), format!("{name}\n")).unwrap();
    std::fs::write(d.join("session"), format!("{sid}\n")).unwrap();
    std::fs::write(d.join("brief.md"), brief).unwrap();
    d
}

/// The argv of the latest background session started under `name`.
fn bg_argv(state: &Path, name: &str) -> Vec<String> {
    calls(state)
        .into_iter()
        .rfind(|(_, a)| a[0] == "--bg" && a.windows(2).any(|w| w[0] == "-n" && w[1] == name))
        .unwrap_or_else(|| panic!("no session started for {name}"))
        .1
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
    let args = line.strip_prefix("keel router worker ").unwrap_or_else(|| panic!("{line}")).split(' ').map(String::from).collect();
    (kinds, ids, args)
}
