//! Claude reads Keel from the app (E-APPBUNDLE.W3): `keel claude`, the doc hooks that stay silent outside a
//! committed Keel project, and the one import line `keel init` puts in CLAUDE.md.

compiled!();

use std::io::Write;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::{Output, Stdio};
use tempfile::TempDir;

use crate::common;

const KEEL: &str = env!("CARGO_BIN_EXE_keel");
const IMPORT: &str = "@~/.keel/app/keel.md";
/// A finished page the doc check turns red: its link points at nothing.
const RED: &str = r#"<html data-status="ready"><body><a href="nowhere.html">no target</a></body></html>"#;
const GREEN: &str = "<html><body><p>fine</p></body></html>";

fn text(o: &Output) -> String {
    format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr))
}

fn keel(dir: &Path, args: &[&str]) -> Output {
    common::cmd(KEEL).args(args).current_dir(dir).stdin(Stdio::null()).output().unwrap()
}

/// A Keel folder written by `keel bundle write`.
fn bundle(d: &Path) -> PathBuf {
    let b = d.join("keelapp");
    let o = keel(d, &["bundle", "write", b.to_str().unwrap()]);
    assert!(o.status.success(), "{}", text(&o));
    b
}

/// `<d>/fakebin/claude`: appends one `call` line and then its arguments, one per line, to `<d>/argv`; exits 7.
fn fake_claude(d: &Path) -> (PathBuf, PathBuf) {
    let (bin, log) = (d.join("fakebin"), d.join("argv"));
    std::fs::create_dir_all(&bin).unwrap();
    let script = format!("#!/bin/sh\necho call >> '{log}'\nfor a in \"$@\"; do printf '%s\\n' \"$a\" >> '{log}'; done\nexit 7\n", log = log.display());
    std::fs::write(bin.join("claude"), script).unwrap();
    std::fs::set_permissions(bin.join("claude"), std::fs::Permissions::from_mode(0o755)).unwrap();
    (bin, log)
}

/// keel claude with `PATH` = `path`, an empty HOME unless `home` is given, KEEL_HOME as given.
fn keel_claude(cwd: &Path, args: &[&str], path: &str, home: &Path, keel_home: Option<&Path>) -> Output {
    let mut c = common::cmd(KEEL);
    c.arg("claude").args(args).current_dir(cwd).env("PATH", path).env("HOME", home).stdin(Stdio::null());
    match keel_home {
        Some(k) => c.env("KEEL_HOME", k),
        None => c.env_remove("KEEL_HOME"),
    };
    c.output().unwrap()
}

fn calls(log: &Path) -> Vec<String> {
    std::fs::read_to_string(log).unwrap_or_default().lines().map(String::from).collect()
}

#[test]
fn keel_claude_runs_claude_with_the_plugin_flag_and_the_users_arguments_from_any_folder() {
    let d = TempDir::new().unwrap();
    let k = bundle(d.path());
    let (fake, log) = fake_claude(d.path());
    let (home, cwd) = (d.path().join("home"), d.path().join("not-a-repo"));
    std::fs::create_dir_all(&home).unwrap();
    std::fs::create_dir_all(&cwd).unwrap();
    let o = keel_claude(&cwd, &["-p", "a b"], &common::path_with(&fake), &home, Some(&k));
    assert_eq!(o.status.code(), Some(7), "claude's exit code is keel's: {}", text(&o));
    assert_eq!(calls(&log), ["call", "--plugin-dir", &k.join("plugin").display().to_string(), "-p", "a b"], "one call, the plugin flag first");

    // the user's words go through untouched, a second --plugin-dir and a "--" included
    std::fs::remove_file(&log).unwrap();
    let o = keel_claude(&cwd, &["--", "--plugin-dir", "/x", ""], &common::path_with(&fake), &home, Some(&k));
    assert_eq!(o.status.code(), Some(7));
    assert_eq!(calls(&log)[3..], ["--", "--plugin-dir", "/x", ""]);

    // review round 1: a help word is claude's too - keel never answers it
    for help in ["--help", "-h"] {
        std::fs::remove_file(&log).unwrap();
        let o = keel_claude(&cwd, &[help], &common::path_with(&fake), &home, Some(&k));
        assert_eq!(o.status.code(), Some(7), "{help}: {}", text(&o));
        assert_eq!(calls(&log), ["call", "--plugin-dir", &k.join("plugin").display().to_string(), help], "{help} reaches claude word for word");
        assert!(!text(&o).contains("usage: keel"), "{}", text(&o));
    }
}

#[test]
fn without_keel_home_the_plugin_is_under_the_linked_app() {
    let d = TempDir::new().unwrap();
    let k = bundle(d.path());
    let (fake, log) = fake_claude(d.path());
    let home = d.path().join("home");
    std::fs::create_dir_all(&home).unwrap();
    let o = common::cmd(KEEL).arg("link").env("HOME", &home).env("KEEL_HOME", &k).stdin(Stdio::null()).output().unwrap();
    assert!(o.status.success(), "{}", text(&o));
    let o = keel_claude(d.path(), &[], &common::path_with(&fake), &home, None);
    assert_eq!(o.status.code(), Some(7), "{}", text(&o));
    assert_eq!(calls(&log), ["call", "--plugin-dir", &home.join(".keel/app/plugin").display().to_string()], "the link, never a path inside the app");
}

#[test]
fn keel_claude_refuses_without_a_plugin_folder_or_without_claude_and_calls_nothing() {
    let d = TempDir::new().unwrap();
    let (fake, log) = fake_claude(d.path());
    let home = d.path().join("home");
    std::fs::create_dir_all(&home).unwrap();
    let o = keel_claude(d.path(), &["-p", "x"], &common::path_with(&fake), &home, None);
    assert_eq!(o.status.code(), Some(1), "{}", text(&o));
    assert!(text(&o).contains("open the Keel app"), "{}", text(&o));
    assert!(text(&o).contains(&home.join(".keel/app/plugin").display().to_string()), "it names the missing folder: {}", text(&o));
    assert!(calls(&log).is_empty(), "claude must not be called");

    let k = bundle(d.path());
    let empty = d.path().join("empty");
    std::fs::create_dir_all(&empty).unwrap();
    let o = keel_claude(d.path(), &[], empty.to_str().unwrap(), &home, Some(&k));
    assert_eq!(o.status.code(), Some(1), "{}", text(&o));
    assert!(text(&o).contains("install Claude Code"), "{}", text(&o));
    assert!(calls(&log).is_empty());
}

#[test]
fn the_plugin_declares_both_doc_hooks_and_ships_their_scripts() {
    let d = TempDir::new().unwrap();
    let k = bundle(d.path());
    let hooks: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(k.join("plugin/hooks/hooks.json")).unwrap()).expect("hooks.json is JSON");
    let command = |ev: &str| hooks["hooks"][ev][0]["hooks"][0]["command"].as_str().unwrap().to_string();
    for (ev, script) in [("PostToolUse", "verify-doc-post.sh"), ("Stop", "verify-doc-stop.sh")] {
        assert_eq!(command(ev), format!("sh \"${{CLAUDE_PLUGIN_ROOT}}/hooks/{script}\""));
        let f = k.join("plugin/hooks").join(script);
        assert!(f.metadata().unwrap().permissions().mode() & 0o111 != 0, "{script} is executable");
    }
    assert!(k.join("keel.md").is_file(), "the import line points at a keel.md the folder holds: {IMPORT}");
}

/// A HOME whose `.keel/bin/keel` is the built binary, as the app's link would make it.
fn linked_home(d: &Path) -> PathBuf {
    let home = d.join("home");
    std::fs::create_dir_all(home.join(".keel/bin")).unwrap();
    std::os::unix::fs::symlink(KEEL, home.join(".keel/bin/keel")).unwrap();
    home
}

fn git(d: &Path, args: &[&str]) {
    let o = common::as_tester(&mut common::cmd("git")).args(args).current_dir(d).output().unwrap();
    assert!(o.status.success(), "git {args:?}: {}", text(&o));
}

const POLICY: &str = "[check]\nlint=\"true\"\ntest=\"true\"\n[branches]\nmain=\"main\"\n[docs]\nroot=\"docs/\"\n";

/// A repo holding `docs/a.html`, in one of the shapes the hooks tell apart.
fn repo(d: &Path, name: &str, shape: &str) -> PathBuf {
    let p = d.join(name);
    std::fs::create_dir_all(p.join("docs")).unwrap();
    if shape == "not-git" {
        return p;
    }
    git(&p, &["init", "-q", "-b", "main"]);
    std::fs::write(p.join("README"), "x").unwrap();
    git(&p, &["add", "README"]);
    git(&p, &["commit", "-q", "--no-verify", "-m", "first"]);
    if shape != "no-policy" {
        std::fs::create_dir_all(p.join(".keel")).unwrap();
        std::fs::write(p.join(".keel/config.toml"), POLICY).unwrap();
        git(&p, &["add", ".keel"]);
        if shape == "committed" {
            git(&p, &["commit", "-q", "--no-verify", "-m", "policy"]);
        }
    }
    std::fs::write(p.join("docs/a.html"), RED).unwrap();
    p
}

/// Run a hook script of the bundle with `stdin`, from `cwd`, HOME linked to the built binary.
fn hook(k: &Path, script: &str, cwd: &Path, home: &Path, stdin: &str) -> Output {
    let mut c = common::cmd("sh")
        .arg(k.join("plugin/hooks").join(script))
        .current_dir(cwd)
        .env("HOME", home)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    c.stdin.take().unwrap().write_all(stdin.as_bytes()).unwrap();
    c.wait_with_output().unwrap()
}

fn written(file: &Path) -> String {
    serde_json::json!({"hook_event_name": "PostToolUse", "tool_input": {"file_path": file}}).to_string()
}

const STOP: &str = r#"{"hook_event_name":"Stop","stop_hook_active":false}"#;

#[test]
fn the_doc_hooks_hold_a_red_doc_in_a_committed_keel_project_and_pass_a_green_one() {
    let d = TempDir::new().unwrap();
    let (k, home) = (bundle(d.path()), linked_home(d.path()));
    let p = repo(d.path(), "proj", "committed");
    let page = p.join("docs/a.html");
    // the write hook judges from its own folder, as keel verify-doc does: the project root or a folder in it
    for cwd in [p.as_path(), p.join("docs").as_path()] {
        let o = hook(&k, "verify-doc-post.sh", cwd, &home, &written(&page));
        assert_eq!(o.status.code(), Some(2), "post from {cwd:?}: {}", text(&o));
        assert!(text(&o).contains("nowhere.html"), "{}", text(&o));
    }
    let o = hook(&k, "verify-doc-stop.sh", &p, &home, STOP);
    assert_eq!(o.status.code(), Some(2), "{}", text(&o));
    assert!(text(&o).contains("nowhere.html") && text(&o).contains("fix it before ending the turn"), "{}", text(&o));

    std::fs::write(&page, GREEN).unwrap();
    for (script, stdin) in [("verify-doc-post.sh", written(&page)), ("verify-doc-stop.sh", STOP.to_string())] {
        let o = hook(&k, script, &p, &home, &stdin);
        assert_eq!(o.status.code(), Some(0), "{script}: {}", text(&o));
    }
}

#[test]
fn the_doc_hooks_are_silent_where_no_keel_policy_is_committed() {
    let d = TempDir::new().unwrap();
    let (k, home) = (bundle(d.path()), linked_home(d.path()));
    for shape in ["no-policy", "staged-only", "not-git"] {
        let p = repo(d.path(), shape, shape);
        if shape == "not-git" {
            std::fs::write(p.join("docs/a.html"), RED).unwrap();
        }
        for (script, stdin) in [("verify-doc-post.sh", written(&p.join("docs/a.html"))), ("verify-doc-stop.sh", STOP.to_string())] {
            let o = hook(&k, script, &p, &home, &stdin);
            assert_eq!(o.status.code(), Some(0), "{shape}/{script}: {}", text(&o));
            assert!(o.stdout.is_empty() && o.stderr.is_empty(), "{shape}/{script} must say nothing: {}", text(&o));
        }
    }
}

fn init(p: &Path, args: &[&str]) -> Output {
    let o = keel(p, &[&["init"][..], args].concat());
    assert!(o.status.success(), "{}", text(&o));
    o
}

fn fresh(d: &Path, name: &str) -> PathBuf {
    let p = d.join(name);
    std::fs::create_dir_all(&p).unwrap();
    git(&p, &["init", "-q", "-b", "main"]);
    p
}

#[test]
fn init_writes_the_import_line_once_after_agents_and_a_rerun_changes_no_byte() {
    let d = TempDir::new().unwrap();
    let p = fresh(d.path(), "new");
    let o = init(&p, &["--agents-md"]);
    assert!(text(&o).contains("  wrote     CLAUDE.md (+ @~/.keel/app/keel.md)"), "{}", text(&o));
    let first = std::fs::read(p.join("CLAUDE.md")).unwrap();
    assert_eq!(String::from_utf8(first.clone()).unwrap(), format!("@AGENTS.md\n{IMPORT}\n"));
    assert!(!text(&o).contains("warning: CLAUDE.md exists"), "{}", text(&o));
    assert!(text(&o).contains("git add .keel AGENTS.md CLAUDE.md "), "the hand-off adds CLAUDE.md: {}", text(&o));

    let o = init(&p, &["-f", "--agents-md"]);
    assert!(text(&o).contains("  unchanged CLAUDE.md (already imports @~/.keel/app/keel.md)"), "{}", text(&o));
    assert_eq!(std::fs::read(p.join("CLAUDE.md")).unwrap(), first);
}

#[test]
fn init_keeps_an_existing_claude_md_and_adds_only_the_line() {
    let d = TempDir::new().unwrap();
    let p = fresh(d.path(), "old");
    std::fs::write(p.join("CLAUDE.md"), "# dự án\nluật A").unwrap();
    let o = init(&p, &["--agents-md"]);
    assert_eq!(std::fs::read_to_string(p.join("CLAUDE.md")).unwrap(), format!("# dự án\nluật A\n{IMPORT}\n"));
    assert!(text(&o).contains("warning: CLAUDE.md exists"), "it still hides AGENTS.md: {}", text(&o));
    let again = std::fs::read(p.join("CLAUDE.md")).unwrap();
    init(&p, &["-f", "--agents-md"]);
    init(&p, &["--agents-md"]);
    assert_eq!(std::fs::read(p.join("CLAUDE.md")).unwrap(), again, "the line is added once");

    // a CLAUDE.md that already pulls AGENTS.md in draws no warning
    let q = fresh(d.path(), "agents");
    std::fs::write(q.join("CLAUDE.md"), "@AGENTS.md\n").unwrap();
    let o = init(&q, &["--agents-md"]);
    assert_eq!(std::fs::read_to_string(q.join("CLAUDE.md")).unwrap(), format!("@AGENTS.md\n{IMPORT}\n"));
    assert!(!text(&o).contains("warning: CLAUDE.md exists"), "{}", text(&o));
}

/// E-APPBUNDLE.W5: `keel router session` opens claude as the router by hand - the flags the app gives its own router, from
/// the Keel folder - with this keel's folder first on PATH and the owner's words last, untouched; with no folder or no
/// claude it refuses and runs nothing.
#[test]
fn keel_router_session_runs_claude_as_the_router_from_the_keel_folder() {
    let d = TempDir::new().unwrap();
    let k = bundle(d.path());
    let (fake, log) = fake_claude(d.path());
    // a second fake that also records its PATH
    let script = format!(
        "#!/bin/sh\necho call >> '{log}'\nprintf 'PATH=%s\\nKEEL_HOME=%s\\n' \"$PATH\" \"$KEEL_HOME\" >> '{log}'\nfor a in \"$@\"; do printf '%s\\n' \"$a\" >> '{log}'; done\nexit 7\n",
        log = log.display()
    );
    std::fs::write(fake.join("claude"), script).unwrap();
    let (home, cwd) = (d.path().join("home"), d.path().join("project"));
    std::fs::create_dir_all(&home).unwrap();
    std::fs::create_dir_all(&cwd).unwrap();
    let run = |args: &[&str], path: &str, keel_home: &Path| {
        common::cmd(KEEL)
            .args(["router", "session"])
            .args(args)
            .current_dir(&cwd)
            .env("PATH", path)
            .env("HOME", &home)
            .env("KEEL_HOME", keel_home)
            .stdin(Stdio::null())
            .output()
            .unwrap()
    };
    let o = run(&["--model", "opus", "a b"], &common::path_with(&fake), &k);
    assert_eq!(o.status.code(), Some(7), "claude's exit code is keel's: {}", text(&o));
    let got = calls(&log);
    let agents = std::fs::read_to_string(k.join("settings/agents.json")).unwrap();
    assert_eq!(got[0], "call");
    assert_eq!(got[2], format!("KEEL_HOME={}", k.canonicalize().unwrap().display()), "the router's hooks read the folder its flags came from");
    assert!(
        got[1].starts_with(&format!("PATH={}:", Path::new(KEEL).canonicalize().unwrap().parent().unwrap().display())),
        "keel's own folder leads PATH: {}",
        got[1]
    );
    // the logged lines are the arguments one per line (the persona's own newlines included): compare them as text
    let kc = k.canonicalize().unwrap();
    let want: String = [
        "--plugin-dir",
        &kc.join("plugin").display().to_string(),
        "--settings",
        &kc.join("settings/router.json").display().to_string(),
        "--agents",
        &agents,
        "--agent",
        "router",
        "--model",
        "opus",
        "a b",
    ]
    .iter()
    .map(|a| format!("{a}\n"))
    .collect();
    assert_eq!(format!("{}\n", got[3..].join("\n")), want);
    // no folder: refused, claude never runs
    std::fs::remove_file(&log).unwrap();
    let empty = d.path().join("empty-folder");
    std::fs::create_dir_all(&empty).unwrap();
    let o = run(&[], &common::path_with(&fake), &empty);
    assert_eq!(o.status.code(), Some(1), "{}", text(&o));
    assert!(text(&o).contains("keel router session: refused") && text(&o).contains("agents.json"), "{}", text(&o));
    // no claude on PATH: refused
    let o = run(&[], "/usr/bin:/bin", &k);
    assert_eq!(o.status.code(), Some(1), "{}", text(&o));
    assert!(text(&o).contains("claude is not on PATH"), "{}", text(&o));
    assert!(!log.exists(), "claude ran");
}

/// Review findings 6 and 7: the app (TypeScript) and `keel router session` (Rust) each write the router's flags, its environment and
/// the Keel folder's layout, and nothing but this test holds them together. The real `args.ts` and `keel-layout.ts` run under node
/// against a real `keel bundle write` folder and a recording claude: the flags the app and the session share are equal word for
/// word, both hand claude the folder as KEEL_HOME and lead PATH with their own keel's folder, and every path the app reads in the
/// Keel folder is a file or folder the bundle wrote (the binary executable, the agents file the very text `--agents` takes).
#[test]
fn the_apps_router_flags_env_and_folder_layout_are_the_sessions_and_the_bundles() {
    let d = TempDir::new().unwrap();
    let k = bundle(d.path()).canonicalize().unwrap();
    let main = Path::new(env!("CARGO_MANIFEST_DIR")).join("app/src/main");
    let url = |rel: &str| format!("file://{}", main.join(rel).display());
    let script = format!(
        "import {{ routerArgs, routerEnv }} from '{}'; import {{ KEEL_LAYOUT }} from '{}';
         import {{ readFileSync }} from 'node:fs';
         const folder = process.env.K; const bin = folder + '/bin/keel';
         const agents = readFileSync(folder + '/settings/agents.json', 'utf8');
         const env = routerEnv({{ PATH: '/usr/bin:/bin' }}, {{ bin, folder }});
         console.log(JSON.stringify({{ args: routerArgs(undefined, {{ folder, bin, agents }}), env, layout: KEEL_LAYOUT }}));",
        url("router/args.ts"),
        url("keel-layout.ts")
    );
    let o = common::cmd("node").args(["--input-type=module", "-e", &script]).env("K", &k).output().unwrap();
    assert!(o.status.success(), "node must run the app's own files (the app's tests need it too): {}", text(&o));
    let app: serde_json::Value = serde_json::from_slice(&o.stdout).unwrap_or_else(|e| panic!("{e}: {}", text(&o)));

    // what keel router session hands claude, recorded as NUL-separated words
    let (fake, log) = (d.path().join("fakebin"), d.path().join("argv"));
    std::fs::create_dir_all(&fake).unwrap();
    let rec = format!("#!/bin/sh\nprintf '%s\\0' \"$@\" > '{log}'\nprintf '%s\\0%s\\0' \"$PATH\" \"$KEEL_HOME\" > '{log}.env'\nexit 7\n", log = log.display());
    std::fs::write(fake.join("claude"), rec).unwrap();
    std::fs::set_permissions(fake.join("claude"), std::fs::Permissions::from_mode(0o755)).unwrap();
    let (home, cwd) = (d.path().join("home"), d.path().join("project"));
    std::fs::create_dir_all(&home).unwrap();
    std::fs::create_dir_all(&cwd).unwrap();
    let o = common::cmd(KEEL)
        .args(["router", "session"])
        .current_dir(&cwd)
        .env("PATH", common::path_with(&fake))
        .env("HOME", &home)
        .env("KEEL_HOME", &k)
        .stdin(Stdio::null())
        .output()
        .unwrap();
    assert_eq!(o.status.code(), Some(7), "{}", text(&o));
    let words = |p: &Path| -> Vec<String> { std::fs::read_to_string(p).unwrap().split('\0').filter(|w| !w.is_empty()).map(String::from).collect() };
    let session = words(&log);

    // the flags the two share: --plugin-dir, --settings, --agents, --agent router - same words, same order
    let app_args: Vec<String> = app["args"].as_array().unwrap().iter().map(|a| a.as_str().unwrap().to_string()).collect();
    let at = app_args.iter().position(|a| a == "--plugin-dir").expect("the app passes the plugin");
    assert_eq!(app_args[at..at + 8], session[..8], "the app's flags and keel router session's differ");

    // the environment: the folder is KEEL_HOME, and each leads PATH with its own keel's folder
    assert_eq!(app["env"]["KEEL_HOME"].as_str().unwrap(), k.to_str().unwrap());
    assert_eq!(words(&PathBuf::from(format!("{}.env", log.display())))[1], k.to_str().unwrap());
    assert_eq!(app["env"]["PATH"].as_str().unwrap().split(':').next().unwrap(), k.join("bin").to_str().unwrap());

    // the layout: every path the app reads in the folder is one the bundle wrote
    let layout = app["layout"].as_object().unwrap();
    assert_eq!(layout.keys().map(String::as_str).collect::<Vec<_>>(), ["bin", "plugin", "routerSettings", "agents"]);
    let at = |key: &str| k.join(layout[key].as_str().unwrap());
    assert!(at("bin").is_file() && std::fs::metadata(at("bin")).unwrap().permissions().mode() & 0o111 != 0, "the folder's keel is an executable file");
    assert!(at("plugin").join(".claude-plugin/plugin.json").is_file() && at("plugin").join("hooks/hooks.json").is_file(), "the plugin folder");
    assert!(at("routerSettings").is_file());
    let agents: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(at("agents")).unwrap()).unwrap();
    assert!(agents["router"]["prompt"].is_string(), "{agents}");
    assert_eq!(session[5], std::fs::read_to_string(at("agents")).unwrap(), "--agents takes the agents file's text as it is");
}

/// E-APPBUNDLE.W5 review B1: `keel router check` proves the Keel folder can start a router - on a machine with no app, the
/// owner builds a folder and runs it before the epic lands. A whole folder with jq and claude on PATH passes; a folder
/// missing the guard, or no jq, fails naming each; the link is only reported.
#[test]
fn keel_router_check_passes_a_whole_folder_and_names_what_is_missing() {
    let d = TempDir::new().unwrap();
    let k = bundle(d.path());
    let (fake, _) = fake_claude(d.path());
    let jq = fake.join("jq");
    std::fs::write(&jq, "#!/bin/sh\nexit 0\n").unwrap();
    std::fs::set_permissions(&jq, std::fs::Permissions::from_mode(0o755)).unwrap();
    let home = d.path().join("home");
    std::fs::create_dir_all(&home).unwrap();
    let run = |path: &str| {
        common::cmd(KEEL)
            .args(["router", "check"])
            .current_dir(d.path())
            .env("PATH", path)
            .env("HOME", &home)
            .env("KEEL_HOME", &k)
            .stdin(Stdio::null())
            .output()
            .unwrap()
    };
    let o = run(&common::path_with(&fake));
    assert_eq!(o.status.code(), Some(0), "{}", text(&o));
    assert!(text(&o).contains("keel router check: ok") && text(&o).contains("~/.keel/app is not linked") && text(&o).contains("keel link"), "{}", text(&o));
    assert!(!text(&o).contains("MISSING"), "{}", text(&o));
    // no jq, no claude on PATH
    let o = run("/nonexistent");
    assert_eq!(o.status.code(), Some(1), "{}", text(&o));
    assert!(text(&o).contains("MISSING jq on PATH") && text(&o).contains("MISSING claude on PATH") && text(&o).contains("refused"), "{}", text(&o));
    // linked, then the guard removed
    assert!(common::cmd(KEEL).arg("link").env("HOME", &home).env("KEEL_HOME", &k).output().unwrap().status.success());
    let o = run(&common::path_with(&fake));
    assert!(text(&o).contains("(this folder)"), "{}", text(&o));
    std::fs::remove_file(k.join("scripts/router-guard.jq")).unwrap();
    let o = run(&common::path_with(&fake));
    assert_eq!(o.status.code(), Some(1), "{}", text(&o));
    assert!(text(&o).contains("MISSING scripts/router-guard.jq"), "{}", text(&o));
    // a plugin skill, a script the launcher calls, and the launcher's executable bit are each named
    let skill = k.join("plugin/skills/keel-plan/SKILL.md");
    std::fs::remove_file(&skill).unwrap();
    std::fs::set_permissions(k.join("scripts/router-worker.sh"), std::fs::Permissions::from_mode(0o644)).unwrap();
    let o = run(&common::path_with(&fake));
    assert_eq!(o.status.code(), Some(1), "{}", text(&o));
    assert!(text(&o).contains("NOT EXECUTABLE scripts/router-worker.sh") && text(&o).contains("MISSING plugin/skills/"), "{}", text(&o));
    // python3 is the approval code's interpreter
    let o = run(fake.to_str().unwrap());
    assert!(text(&o).contains("MISSING python3 on PATH") && !text(&o).contains("MISSING jq") && !text(&o).contains("MISSING claude"), "{}", text(&o));
}
