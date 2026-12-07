//! E-WHOST's epic test (DEC-91): worker profiles end to end, in a scratch repository made by
//! scripts/router-scratch.sh, with no network: the real launcher behind the real router guard as
//! .claude/settings.json wires it, this repository's committed profile list, and a fake claude behind
//! ROUTER_CLAUDE that records its argv and settings.
compiled!();

use std::path::Path;
use std::process::Stdio;
use tempfile::TempDir;

use crate::common;
use crate::router::{bounded_within, calls, decision, git, keel_folder, option, rebuilt_settings, root, settings_of, stub_claude, E2E_BOUND, KEYS_ROUTER};

/// The Keel folder of the fixture whose scratch repository is `checkout` (made under <base>/tmp): <base>/keel.
fn k_of(checkout: &Path) -> std::path::PathBuf {
    checkout.parent().unwrap().parent().unwrap().join("keel")
}

/// One router Bash call through the PreToolUse hook `checkout`'s .claude/settings.json wires; Some = denied.
fn wired_guard(checkout: &Path, cmd: &str) -> Option<String> {
    let s: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(k_of(checkout).join("settings/router.json")).unwrap()).unwrap();
    let hook = s["hooks"]["PreToolUse"][0]["hooks"][0]["command"].as_str().unwrap();
    let event = serde_json::json!({"agent_type": "router", "tool_name": "Bash", "tool_input": {"command": cmd}, "cwd": checkout});
    let mut p = common::cmd("/bin/sh")
        .args(["-c", hook])
        .env("CLAUDE_PROJECT_DIR", checkout)
        .env("KEEL_HOME", k_of(checkout))
        .current_dir(checkout)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    std::io::Write::write_all(&mut p.stdin.take().unwrap(), event.to_string().as_bytes()).unwrap();
    decision(&event, p.wait_with_output().unwrap())
}

/// The latest `--bg` argv the fake started under `name`.
fn bg(state: &Path, name: &str) -> Vec<String> {
    calls(state).into_iter().rfind(|(_, a)| a[0] == "--bg" && a.windows(2).any(|w| w[0] == "-n" && w[1] == name)).map(|c| c.1).unwrap_or_default()
}

/// This repository's committed config with its router section replaced by `router`.
fn with_router(config: &str, router: &str) -> String {
    let (head, rest) = config.split_once("[router]").unwrap();
    let tail = rest.lines().skip_while(|l| !l.starts_with('[') || l.starts_with("[router.")).skip(1).collect::<Vec<_>>();
    let next = rest.lines().find(|l| l.starts_with('[') && !l.starts_with("[router.")).unwrap();
    format!("{head}{router}\n{next}\n{}\n", tail.join("\n"))
}

#[test]
fn epic_e2e_a_router_runs_workers_on_the_committed_profiles_under_every_limit() {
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
    for f in [".keel/config.toml", ".keel/profiles/opengo.md"] {
        std::fs::create_dir_all(c.join(f).parent().unwrap()).unwrap();
        std::fs::copy(root().join(f), c.join(f)).unwrap();
    }
    std::fs::create_dir_all(c.join(".router/briefs")).unwrap();
    std::fs::write(c.join(".router/briefs/b.md"), "do the thing\n").unwrap();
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
        "env": {"ANTHROPIC_BASE_URL": "https://opencode.ai/inference/anthropic", "ANTHROPIC_DEFAULT_OPUS_MODEL": "opencode-go/deepseek-v4-pro",
                "ANTHROPIC_CUSTOM_HEADERS": "x: 1", "OPENCODE_CONSOLE_HARNESS": "claude-code", "ANTHROPIC_API_KEY": "never"},
        "apiKeyHelper": format!("{}/opencode-console key", helper_dir.display()),
        "model": "opencode-go/deepseek-v4.1-flash",
        "hooks": {"SessionStart": [{"hooks": [{"type": "command", "command": "opencode-console hook claude-code"}]}]},
        "permissions": {"allow": ["Bash(*)"]}
    });
    std::fs::write(&settings, body.to_string()).unwrap();
    std::fs::set_permissions(&settings, std::os::unix::fs::PermissionsExt::from_mode(0o600)).unwrap();
    let stub = base.join("claude");
    stub_claude(&stub);
    let state = base.join("state");
    std::fs::create_dir_all(&state).unwrap();
    let router = |cmd: &str| -> (bool, String) {
        assert_eq!(wired_guard(&c, cmd), None, "the guard denied {cmd:?}");
        let mut p = common::cmd("/bin/sh");
        p.args(["-c", cmd])
            .current_dir(&c)
            .env("ROUTER_CLAUDE", &stub)
            .env("KEEL_HOME", &k)
            .env("PATH", common::path_with(Path::new(env!("CARGO_BIN_EXE_keel")).parent().unwrap()))
            .env("STUB_STATE", &state)
            .env("HOME", &home)
            .env("XDG_CONFIG_HOME", home.join(".config"))
            .env("TMPDIR", &tmp);
        // B54: hang guard, not the behaviour.
        bounded_within(p, E2E_BOUND)
    };
    let w = wt.to_str().unwrap();
    let spawn = |name: &str, rest: &str| router(&format!("keel router worker spawn {name} {w} .router/briefs/b.md {rest}"));

    // 1 · the committed opengo profile with a listed model: the whole settings file, with every limit over it
    let (ok, out) = spawn("oc", "opencode-go/deepseek-v4.1-flash --profile opengo");
    assert!(ok && out.contains(" effort=low ") && out.trim_end().ends_with(" profile=opengo model=opencode-go/deepseek-v4.1-flash"), "{out}");
    assert!(out.contains("OVERRIDDEN profile=opengo file=~/.claude/opencode-go.settings.json keys=model"), "{out}");
    let sid = out.split_whitespace().find_map(|w| w.strip_prefix("session=")).unwrap().to_string();
    let a = bg(&state, "oc");
    let s = settings_of(&a);
    // the file's every key reaches the worker, as written
    assert_eq!(s["env"]["ANTHROPIC_BASE_URL"], "https://opencode.ai/inference/anthropic");
    assert_eq!(s["env"]["OPENCODE_CONSOLE_HARNESS"], "claude-code", "{s}");
    assert_eq!(s["env"]["ANTHROPIC_CUSTOM_HEADERS"], "x: 1", "{s}");
    assert_eq!(s["env"]["ANTHROPIC_API_KEY"], "never", "{s}");
    assert_eq!(s["permissions"]["allow"], serde_json::json!(["Bash(*)"]), "{s}");
    assert!(s.get("model").is_none(), "the launcher's model must win: {s}");
    assert_eq!(s["apiKeyHelper"], format!("{}/opencode-console key", helper_dir.display()));
    let hooks = s["hooks"].as_object().unwrap();
    assert!(hooks.get("SessionStart").is_some(), "the file's hook must run: {s}");
    assert_eq!(s["hooks"]["PreToolUse"].as_array().map(Vec::len), Some(1), "the launcher's file guard: {s}");
    assert!(s["hooks"]["PreToolUse"][0]["hooks"][0]["command"].as_str().unwrap().contains("router-file-guard.sh"), "{s}");
    assert_eq!(s["sandbox"]["enabled"], false); // E-NOSANDBOX: the launcher turns the Bash sandbox off, the file's own value never wins
    assert_eq!(s["sandbox"]["allowUnsandboxedCommands"], false);
    // --settings names an owner-only file in the run dir; no value of the file is on the command line
    let merged = option(&a, "--settings");
    assert!(merged.ends_with("/settings.json") && !merged.trim_start().starts_with('{'), "{merged}");
    assert_eq!(
        std::os::unix::fs::PermissionsExt::mode(&std::fs::metadata(&merged).unwrap().permissions()) & 0o777,
        0o400,
        "the merged settings are not owner-only"
    );
    for x in &a[..a.len() - 1] {
        assert!(!x.contains("never") && !x.contains("x: 1") && !x.contains("opencode-console hook"), "a file value reached the command line: {x:?}");
    }
    // the fake cannot read the settings file, its merged copy or the helper's folder through its sandbox, nor by the Read tool
    let deny: Vec<&str> = s["sandbox"]["filesystem"]["denyRead"].as_array().unwrap().iter().map(|v| v.as_str().unwrap()).collect();
    assert!(deny.contains(&settings.to_str().unwrap()) && deny.contains(&helper_dir.to_str().unwrap()) && deny.contains(&merged.as_str()), "{deny:?}");
    for p in [settings.display().to_string(), merged.clone()] {
        assert!(a.contains(&format!("Read(/{p})")), "no Read rule for {p}: {a:?}");
    }
    assert!(a.contains(&format!("Read(/{}/**)", helper_dir.display())), "{a:?}");
    for limit in ["Bash(git push)", "Bash(keel mr)", "Bash(claude)", "Bash(scripts/router-worker.sh)", "Bash(keel notes write cr)"] {
        assert!(a.iter().skip_while(|x| *x != "--disallowedTools").any(|x| x == limit), "{limit} missing: {a:?}");
    }
    assert_eq!(option(&a, "--setting-sources"), "project,local");
    assert!(a.contains(&"--strict-mcp-config".to_string()));

    // 2 · refused, nothing started: a malformed model, a symlinked settings file
    let starts = || calls(&state).iter().filter(|(_, a)| a[0] == "--bg").count();
    let before = starts();
    // E-RUNFIX.W7: the model is the router's pick; only its form is judged
    let (ok, out) = spawn("x1", "Opus --profile opengo");
    assert!(!ok && out.contains("model must be a plain model name"), "{out}");
    std::fs::rename(&settings, home.join("real.json")).unwrap();
    std::os::unix::fs::symlink(home.join("real.json"), &settings).unwrap();
    let (ok, out) = spawn("x3", "opencode-go/deepseek-v4.1-flash --profile opengo");
    assert!(!ok && out.contains("is a symlink"), "{out}");
    std::fs::remove_file(&settings).unwrap();
    std::fs::rename(home.join("real.json"), &settings).unwrap();
    assert_eq!(starts(), before, "a refusal started a session");

    // 2b · E-RUNFIX.W7: a review on the committed opengo profile starts at medium, on the router's model,
    // on the provider's settings, with the cr grant and no edit tool
    let (ok, out) = spawn("rev", "opencode-go/deepseek-v4.1-flash --profile opengo --review");
    assert!(ok && out.contains(" effort=medium ") && out.contains(" profile=opengo model=opencode-go/deepseek-v4.1-flash"), "{out}");
    let ra = bg(&state, "rev");
    let rs = settings_of(&ra);
    assert_eq!(rs["env"]["ANTHROPIC_BASE_URL"], "https://opencode.ai/inference/anthropic");
    assert!(rs.get("apiKeyHelper").is_some(), "the review lost the provider's key helper: {rs}");
    assert_eq!(rs["env"]["CLAUDE_CODE_SUBAGENT_MODEL"], "opencode-go/deepseek-v4.1-flash");
    assert!(ra.iter().take_while(|x| *x != "--disallowedTools").any(|x| x == "Bash(keel notes write cr)"), "{ra:?}");
    assert!(ra.iter().skip_while(|x| *x != "--disallowedTools").any(|x| x == "Edit"), "{ra:?}");
    let (ok, _) = router("keel router worker stop rev");
    assert!(ok);

    // 3 · stop, then resume: rebuilt on the same profile and model, with the same settings file content
    let (ok, out) = router("keel router worker stop oc");
    assert!(ok, "{out}");
    let tdir = home.join(".claude/projects/-wt");
    std::fs::create_dir_all(&tdir).unwrap();
    std::fs::write(tdir.join(format!("{sid}.jsonl")), "{\"type\":\"user\"}\n").unwrap();
    let (ok, out) = router("keel router worker resume oc");
    assert!(ok && out.contains(" profile=opengo model=opencode-go/deepseek-v4.1-flash"), "{out}");
    assert!(out.contains("OVERRIDDEN profile=opengo file=~/.claude/opencode-go.settings.json keys=model"), "{out}");
    let r = bg(&state, "oc");
    assert_eq!(option(&r, "--resume"), sid);
    // E-SANDTRIM.W1: a resume is a run of its own, so it mints its own exception token; the token's own
    // binding is asserted where the run dir is at hand, and the rest of the settings must be equal.
    assert_eq!(rebuilt_settings(&r), rebuilt_settings(&a), "a resumed worker runs on the same settings file");
    assert_ne!(option(&r, "--settings"), merged, "each run has its own merged copy in its own run dir");
    let (ok, out) = router("keel router worker stop oc");
    assert!(ok, "{out}");

    // 4 · no profile: the default, Opus at medium; and under the worker keys of before this epic, the argv
    // of the launcher as it stood at the epic's base (35e939b0), byte for byte
    let (ok, out) = spawn("d1", "opus");
    assert!(ok && out.contains(" effort=medium ") && out.trim_end().ends_with(" profile=default model=opus"), "{out}");
    let d1 = bg(&state, "d1");
    assert!(option(&d1, "--settings").find("apiKeyHelper").is_none());
    router("keel router worker stop d1");
    let config = std::fs::read_to_string(c.join(".keel/config.toml")).unwrap();
    std::fs::write(c.join(".keel/config.toml"), with_router(&config, KEYS_ROUTER)).unwrap();
    git(&c, &["commit", "-qam", "keys"]);
    let (ok, out) = spawn("k1", "opus");
    assert!(ok, "{out}");
    router("keel router worker stop k1");
    let old = git(root(), &["show", "35e939b0698de88acc132a186077eb3ad9201fb7:scripts/router-worker.sh"]).stdout;
    // the base launcher finds its project and its siblings from its own folder: lay it in the scratch repository with the
    // current siblings and the persona file it checked for, and run it there (the guard knows only `keel router`)
    std::fs::create_dir_all(c.join("scripts")).unwrap();
    for e in std::fs::read_dir(k.join("scripts")).unwrap() {
        let e = e.unwrap();
        std::fs::copy(e.path(), c.join("scripts").join(e.file_name())).unwrap();
    }
    std::fs::write(c.join("scripts/router-worker.sh"), old).unwrap();
    std::fs::create_dir_all(wt.join(".claude/agents")).unwrap();
    std::fs::write(wt.join(".claude/agents/worker.md"), "---\nname: worker\n---\nworker\n").unwrap();
    // the base reads neither of W4's two [router] switches: its policy has the worker keys alone
    let cfg = std::fs::read_to_string(c.join(".keel/config.toml")).unwrap();
    assert!(cfg.contains("worktree_pnpm = \"app\"\nworktree_lean_target = true\n"));
    std::fs::write(c.join(".keel/config.toml"), cfg.replace("worktree_pnpm = \"app\"\nworktree_lean_target = true\n", "")).unwrap();
    git(&c, &["add", "scripts"]);
    git(&c, &["commit", "-qam", "the launcher at the base"]);
    let o = {
        let mut p = common::cmd("/bin/sh");
        p.args(["-c", &format!("scripts/router-worker.sh spawn k2 {w} .router/briefs/b.md opus")])
            .current_dir(&c)
            .env("ROUTER_CLAUDE", &stub)
            .env("STUB_STATE", &state)
            .env("HOME", &home)
            .env("XDG_CONFIG_HOME", home.join(".config"))
            .env("TMPDIR", &tmp);
        bounded_within(p, E2E_BOUND)
    };
    let (ok, out) = o;
    assert!(ok, "{out}");
    let strip = |mut v: Vec<String>, n: &str| {
        v.pop(); // the prompt names the brief copy, a fresh random dir per run
        v.into_iter().map(|x| x.replace(n, "N")).collect::<Vec<_>>()
    };
    // E-SANDTRIM.W1: every non-review run now carries the approval grant (excludedCommands, the wrapper in
    // --allowedTools, KEEL_APPROVED, its own exception token and env), the key dir and six token files in
    // denyRead. Strip exactly those, in both argvs, so what a no-profile spawn was before W1 still compares.
    // E-APPBUNDLE.W4: the persona travels as --agents, the scratch grant and the keel router denies are `keel router`
    // words, the file guard is the Keel folder's, where the base's was the checkout's, and --plugin-dir is the Keel folder's plugin: strip exactly those
    let (kstr, cstr) = (k.display().to_string(), c.display().to_string());
    let w4_stripped = |v: Vec<String>| {
        let mut out = Vec::new();
        let mut skip = false;
        for a in v {
            if std::mem::take(&mut skip) {
                continue;
            }
            // E-APPBUNDLE.W5: the worker also loads the Keel folder's plugin, which the base's launcher did not pass
            if a == "--agents" || a == "--plugin-dir" {
                skip = true;
                continue;
            }
            if ["Bash(keel router ", "Bash(scripts/router-scratch.sh", "Bash(keel claude", "Bash(keel link", "Bash(keel migrate", "Bash(keel bundle write"]
                .iter()
                .any(|p| a.starts_with(p))
            {
                continue;
            }
            out.push(a.replace(&kstr, "K").replace(&cstr, "K"));
        }
        out
    };
    let w1_stripped = |v: Vec<String>| {
        w4_stripped(v)
            .into_iter()
            .filter(|a| {
                // the wrapper W1 grants in --allowedTools, and the Read denies W1 adds beside the base's two
                !a.contains("/scripts/router-except.sh approved)")
                    && !(a.starts_with("Read(") && !["Read(~/.ssh/**)", "Read(~/.claude/channels/**)"].contains(&a.as_str()))
            })
            .map(|a| {
                if !a.starts_with("{\"sandbox\"") {
                    return a;
                }
                let mut s: serde_json::Value = serde_json::from_str(&a).unwrap();
                if let Some(d) = s["sandbox"]["filesystem"]["denyRead"].as_array_mut() {
                    d.truncate(2); // the base's two; W1 appends the key dir and the six token files
                }
                s["sandbox"].as_object_mut().unwrap().remove("excludedCommands");
                s.as_object_mut().unwrap().remove("autoMode"); // E-SANDBOXCLEAN.W1
                s["sandbox"]["enabled"] = serde_json::json!(false); // E-NOSANDBOX: the old launcher at the base had it on; only that flag differs now
                if let Some(env) = s["env"].as_object_mut() {
                    for k in [
                        "KEEL_EXCEPTIONS",
                        "KEEL_EXCEPT",
                        "KEEL_EXCEPT_TOKEN",
                        "KEEL_EXCEPT_ROOT",
                        "KEEL_APPROVED",
                        "KEEL_WORKER",
                        "SSH_AUTH_SOCK",
                        "GH_TOKEN",
                        "GITHUB_TOKEN",
                    ] {
                        env.remove(k);
                    }
                }
                serde_json::to_string(&s).unwrap()
            })
            .collect::<Vec<_>>()
    };
    assert_eq!(
        w1_stripped(strip(bg(&state, "k1"), "k1")),
        w1_stripped(strip(bg(&state, "k2"), "k2")),
        "a spawn with no profile changed beyond W1's approval grant"
    );
}
