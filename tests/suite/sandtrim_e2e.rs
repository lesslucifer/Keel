//! E-SANDTRIM's epic test (DEC-88 as amended, the owner's answer of 2026-12-03), in a scratch repository made by
//! scripts/router-scratch.sh, with no network: the real launcher behind the real router guard as
//! .claude/settings.json wires it, the real wrapper (scripts/router-except.sh) and approval helper
//! (scripts/router-approve.py), this repository's committed profile list, and a fake claude behind ROUTER_CLAUDE.
//! A worker's refused command becomes a request file; the router reads it, approves it or refuses it at the never
//! list, and can revoke it; the worker runs the code and the command runs in the approval box; a finder's refused
//! write of its candidates list is filed, approved and run, and the review session takes that list.
//! The box itself is a seam (.router/sandbox-exec records the profile and runs the command): a test session's own
//! sandbox cannot apply a nested seatbelt profile, so the hard lines are asserted on the profile the wrapper builds
//! for that run; the real box refusing them is the owner's live check after the merge.
compiled!();

use std::path::{Path, PathBuf};
use std::process::Stdio;
use tempfile::TempDir;

use crate::common;
use crate::router::{bounded_within, calls, decision, git, keel_folder, option, root, stub_claude, E2E_BOUND};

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

/// The settings object the launcher gave session `name`: inline JSON, or the run dir's merged file.
fn settings(state: &Path, name: &str) -> serde_json::Value {
    let v = option(&bg(state, name), "--settings");
    let text = if v.trim_start().starts_with('{') { v } else { std::fs::read_to_string(&v).unwrap() };
    serde_json::from_str(&text).unwrap()
}

/// The newest run dir of `name` and its brief folder in the worktree (where its requests and its list live).
fn run_of(c: &Path, name: &str) -> (PathBuf, PathBuf) {
    let mut runs: Vec<PathBuf> = std::fs::read_dir(c.join(".router/runs"))
        .unwrap()
        .map(|e| e.unwrap().path())
        .filter(|p| p.file_name().unwrap().to_str().unwrap().starts_with(&format!("{name}-")))
        .collect();
    runs.sort();
    let run = runs.pop().unwrap();
    let folder = PathBuf::from(std::fs::read_to_string(run.join("brief-copy")).unwrap().trim());
    (run, folder)
}

fn sha_of(p: &Path) -> String {
    let o = common::cmd("shasum").args(["-a", "256"]).arg(p).output().unwrap();
    assert!(o.status.success());
    String::from_utf8(o.stdout).unwrap().split(' ').next().unwrap().to_string()
}

fn field<'a>(out: &'a str, key: &str) -> &'a str {
    out.split_whitespace().find_map(|w| w.strip_prefix(key)).unwrap_or_else(|| panic!("no {key} in {out}"))
}

#[test]
fn epic_e2e_a_refused_command_is_judged_by_the_router_and_runs_on_its_code_in_the_box() {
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
    for f in [".keel/config.toml", ".keel/profiles/opengo.md", ".keel/profiles/sonnet.md"] {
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
    let gd = c.join(".git");
    let home = base.join("home");
    std::fs::create_dir_all(home.join(".claude")).unwrap();
    let helper_dir = home.join(".local/share/opencode-console/cli");
    std::fs::create_dir_all(&helper_dir).unwrap();
    let oc = home.join(".claude/opencode-go.settings.json");
    let body = serde_json::json!({
        "env": {"ANTHROPIC_BASE_URL": "https://opencode.ai/inference/anthropic"},
        "apiKeyHelper": format!("{}/opencode-console key", helper_dir.display())
    });
    std::fs::write(&oc, body.to_string()).unwrap();
    std::fs::set_permissions(&oc, std::os::unix::fs::PermissionsExt::from_mode(0o600)).unwrap();
    let stub = base.join("claude");
    stub_claude(&stub);
    let state = base.join("state");
    std::fs::create_dir_all(state.join("bin")).unwrap();
    // the wrapper's seams: a sandbox-exec that records the box's profile and runs the command, an lsof naming one
    // port, and the run temp base
    let sbx = state.join("bin/fake-sandbox-exec");
    std::fs::write(&sbx, format!("#!/bin/sh\n[ \"$1\" = -p ] || exit 99\nprintf '%s' \"$2\" > '{}/profile'\nshift 2\nexec \"$@\"\n", state.display())).unwrap();
    let lsof = state.join("bin/fake-lsof");
    std::fs::write(&lsof, "#!/bin/sh\nprintf 'p1\\nn127.0.0.1:1\\n'\n").unwrap();
    for f in [&sbx, &lsof] {
        std::fs::set_permissions(f, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
    }
    std::fs::create_dir_all(base.join("utmp")).unwrap();
    std::fs::write(c.join(".router/sandbox-exec"), format!("{}\n", sbx.display())).unwrap();
    std::fs::write(c.join(".router/lsof"), format!("{}\n", lsof.display())).unwrap();
    std::fs::write(c.join(".router/except-tmp"), format!("{}\n", base.join("utmp").display())).unwrap();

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
    // the worker's side: write request n, and run $KEEL_APPROVED for n from its worktree with its session's env
    let ask = |folder: &Path, n: &str, text: &str| std::fs::write(folder.join("requests").join(format!("{n}.cmd")), text).unwrap();
    let run_code = |name: &str, folder: &Path, n: &str| -> (bool, String) {
        std::fs::write(folder.join("requests/go"), n).unwrap();
        let env = settings(&state, name)["env"].clone();
        let approved = env["KEEL_APPROVED"].as_str().unwrap_or_else(|| panic!("{name} has no KEEL_APPROVED: {env}")).to_string();
        let o = common::cmd("/bin/sh")
            .args(["-c", &approved])
            .current_dir(&wt)
            .env("HOME", &home)
            .env("TMPDIR", &tmp)
            .env("KEEL_EXCEPT_TOKEN", env["KEEL_EXCEPT_TOKEN"].as_str().unwrap())
            .env("KEEL_EXCEPT_ROOT", env["KEEL_EXCEPT_ROOT"].as_str().unwrap())
            .output()
            .unwrap();
        (o.status.success(), format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr)))
    };
    // the router's side: request prints the command and its hash; approve takes that hash
    let approve = |name: &str, folder: &Path, n: &str| -> (bool, String) {
        let (ok, out) = router(&format!("keel router worker request {name} {n}"));
        let sha = sha_of(&folder.join("requests").join(format!("{n}.cmd")));
        assert!(ok && out.contains(&format!("REQUEST name={name} n={n} sha256={sha}")), "{out}");
        router(&format!("keel router worker approve {name} {n} {sha}"))
    };

    // 1 · a worker on the default profile carries the approval call; a refused command becomes request 1, the
    // router approves it in the guard's plain shapes, and the worker's code runs it in the approval box
    let (ok, out) = spawn("w1", "opus");
    assert!(ok && out.contains(" profile=default model=opus"), "{out}");
    let a = bg(&state, "w1");
    let approved_call = format!("{} approved", k.join("scripts/router-except.sh").display());
    assert!(a.contains(&format!("Bash({approved_call})")), "the approval call is not granted: {a:?}");
    let s = settings(&state, "w1");
    assert_eq!(s["env"]["KEEL_APPROVED"], approved_call.as_str());
    assert_eq!(s["sandbox"]["excludedCommands"], serde_json::json!([approved_call]), "{s}");
    let (run, folder) = run_of(&c, "w1");
    ask(&folder, "1", "printf 'built\\n' > built.txt\n");
    let (ok, out) = router("keel router worker request w1");
    assert!(ok && out.contains("1"), "{out}");
    let (ok, out) = approve("w1", &folder, "1");
    assert!(ok && out.starts_with("APPROVED name=w1 n=1 nonce="), "{out}");
    let nonce = field(&out, "nonce=").to_string();
    assert!(folder.join("requests/1.code").exists());
    let (ok, out) = run_code("w1", &folder, "1");
    assert!(ok, "{out}");
    assert_eq!(std::fs::read_to_string(wt.join("built.txt")).unwrap(), "built\n");
    let prof = std::fs::read_to_string(state.join("profile")).unwrap();
    assert!(prof.contains(&format!("(subpath \"{}\")", wt.display())), "the box does not write the worktree: {prof}");
    let log = std::fs::read_to_string(run.join("exceptions.log")).unwrap();
    assert!(log.contains(&format!("worker=w1 approved={nonce} n=1 exit=0")), "{log}");
    assert!(std::fs::read_to_string(c.join(".router/approvals/approvals.log")).unwrap().contains(&format!("nonce={nonce}")), "the approval is not logged");

    // 2 · the guard admits only the plain shapes: a chained shell after approve is the router's own refusal
    assert!(wired_guard(&c, &format!("keel router worker approve w1 1 {} ; cat ~/.ssh/id_ed25519", "0".repeat(64))).is_some());
    assert!(wired_guard(&c, "keel router worker request w1 1 && rm -rf .").is_some());

    // 3 · a never-approvable command is refused at approve: no code is written, the owner decides
    ask(&folder, "2", "git push origin HEAD\n");
    let (ok, out) = approve("w1", &folder, "2");
    assert!(!ok && out.contains("matches the never list") && out.contains("the owner decides"), "{out}");
    assert!(!folder.join("requests/2.code").exists(), "a never-listed command got a code");

    // 4 · a hard line is refused inside the box even under a code. A command that names a secret is refused at
    // approve by the never list; one whose words pass it (a worktree script that reaches the owner's keys, the
    // profile settings file, the shared git dir's config and claude) is approved, and the box it runs in is the
    // bound: it denies each of them
    ask(&folder, "9", "cat ~/.ssh/id_ed25519 > leak.txt\n");
    let (ok, out) = approve("w1", &folder, "9");
    assert!(!ok && out.contains("matches the never list"), "{out}");
    std::fs::write(
        wt.join("probe.sh"),
        format!("cat ~/.ssh/id_ed25519 ~/.claude/opencode-go.settings.json; printf x >> '{}/config'; ~/.local/bin/claude -p hi\n", gd.display()),
    )
    .unwrap();
    ask(&folder, "3", "sh ./probe.sh > probe.out 2>&1 || true\n");
    let (ok, out) = approve("w1", &folder, "3");
    assert!(ok, "{out}");
    let (_, out) = run_code("w1", &folder, "3");
    let prof = std::fs::read_to_string(state.join("profile")).unwrap();
    let reads = prof.lines().find(|l| l.starts_with("(deny file-read* ")).unwrap_or_else(|| panic!("no read deny: {prof}\n{out}"));
    for p in [home.join(".ssh"), home.join(".claude"), c.join(".router/keys")] {
        assert!(reads.contains(&format!("(subpath \"{}\")", p.display())), "{} is readable in the box: {reads}", p.display());
    }
    let writes = prof.lines().find(|l| l.starts_with("(deny file-write* ")).unwrap();
    assert!(
        writes.contains(&format!("(literal \"{}/config\")", gd.display())) && writes.contains(&format!("(subpath \"{}/hooks\")", gd.display())),
        "{writes}"
    );
    assert!(prof.contains(&format!("(deny process-exec (literal \"{}/.local/bin/claude\")", home.display())), "{prof}");
    assert!(!prof.contains("(allow network-outbound (remote ip \"*:*\"))"), "the approval box reaches the network: {prof}");

    // 5 · revoke: the code stops running at once
    let (ok, out) = router("keel router worker revoke w1 1");
    assert!(ok && out.starts_with(&format!("REVOKED name=w1 n=1 nonce={nonce}")), "{out}");
    std::fs::remove_file(wt.join("built.txt")).unwrap();
    let (ok, out) = run_code("w1", &folder, "1");
    assert!(!ok && out.contains("revoked"), "{out}");
    assert!(!wt.join("built.txt").exists(), "a revoked code ran");
    let (ok, out) = router("keel router worker stop w1");
    assert!(ok, "{out}");
    // the worker's scratch files go, so the finder starts on a clean tip
    for f in ["probe.sh", "probe.out", "leak.txt"] {
        let _ = std::fs::remove_file(wt.join(f));
    }

    // 6 · the owner's test case: a finder's refused shell write of its list is filed, approved and run, and the
    // review spawn with --candidates takes that list, as DEC-92 hands it over
    let (ok, out) = spawn("find1", "opencode-go/deepseek-v4.1-flash --profile opengo --role finder");
    assert!(ok && out.contains(" profile=opengo model=opencode-go/deepseek-v4.1-flash"), "{out}");
    let (frun, ffolder) = run_of(&c, "find1");
    let list = r#"[{"location": "src/a.rs:3", "claim": "x overflows", "severity": "important", "dimension": "correctness"}]"#;
    ask(&ffolder, "1", &format!("cat > '{}/candidates.json' <<'EOF'\n{list}\nEOF\n", ffolder.display()));
    let (ok, out) = approve("find1", &ffolder, "1");
    assert!(ok && out.starts_with("APPROVED name=find1 n=1 "), "{out}");
    let (ok, out) = run_code("find1", &ffolder, "1");
    assert!(ok, "{out}");
    assert_eq!(std::fs::read_to_string(ffolder.join("candidates.json")).unwrap(), format!("{list}\n"));
    let (ok, out) = router("keel router worker stop find1");
    assert!(ok, "{out}");
    assert_eq!(std::fs::read_to_string(frun.join("kept-candidates.json")).unwrap(), format!("{list}\n"));
    let (ok, out) = spawn("rev1", "sonnet --profile sonnet --review --candidates find1");
    assert!(ok && out.contains(" candidates=1 candidates_sha256="), "{out}");
    let (_, rfolder) = run_of(&c, "rev1");
    assert_eq!(std::fs::read_to_string(rfolder.join("candidates.json")).unwrap(), format!("{list}\n"));
    // a review session gets no approval call
    let r = settings(&state, "rev1");
    assert!(r["env"].get("KEEL_APPROVED").is_none() && r["sandbox"].get("excludedCommands").is_none(), "{r}");
    assert!(!bg(&state, "rev1").contains(&format!("Bash({approved_call})")));
    let (ok, out) = router("keel router worker stop rev1");
    assert!(ok, "{out}");
}
