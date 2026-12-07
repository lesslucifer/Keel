//! `keel router <tool> [args...]` (E-APPBUNDLE.W4): the one command a router types for everything it does.
//! It runs the matching script of the Keel folder the running keel belongs to - `$KEEL_HOME`, else the folder
//! two levels above the binary, the same rule `keel link` uses - so a script is always the version of the keel
//! that calls it. The script finds the project through git from the working directory; this command loads no
//! policy and needs no repository, and passes the arguments, stdin, stdout, stderr and exit code through
//! untouched (it replaces itself with the script, whose `$0` is the real path in the folder).

use std::ffi::OsString;
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;

/// The tools and the script of the Keel folder each one runs, in the order the usage names them.
const TOOLS: &[(&str, &str)] = &[
    ("worker", "router-worker.sh"),
    ("app", "router-app.sh"),
    ("watch", "router-watch.sh"),
    ("inbox", "router-inbox.sh"),
    ("notify", "notify-owner.py"),
    ("scratch", "router-scratch.sh"),
];

/// The script file a tool runs, or None for a word that is no tool.
fn tool_script(tool: &str) -> Option<&'static str> {
    TOOLS.iter().find(|(t, _)| *t == tool).map(|(_, f)| *f)
}

/// The two words that are no script: `session` opens the router by hand, `check` proves the Keel folder can start one.
const SESSION: &str = "session";
const CHECK: &str = "check";

/// The tools, comma-separated, for the refusal line; `session` is no script, it opens the router by hand.
fn tool_names() -> String {
    TOOLS.iter().map(|(t, _)| *t).chain([SESSION, CHECK]).collect::<Vec<_>>().join(", ")
}

/// What `claude` is run with for `keel router session` (E-APPBUNDLE.W5): the Keel folder's plugin, the router's settings
/// file, its persona from `settings/agents.json` (`agents` is that file's text) and the router agent - the flags the app
/// gives its own router - then the owner's arguments word for word. `--plugin-dir` takes several values, so the flags
/// after it begin with `--` and the owner's first word is read as claude's own.
fn session_argv(home: &Path, agents: &str, user: &[&str]) -> Vec<OsString> {
    let mut v: Vec<OsString> = vec![
        "--plugin-dir".into(),
        home.join("plugin").into(),
        "--settings".into(),
        home.join("settings").join("router.json").into(),
        "--agents".into(),
        agents.into(),
        "--agent".into(),
        "router".into(),
    ];
    v.extend(user.iter().map(OsString::from));
    v
}

/// The findings of `keel router check` over the folder `home`: `(ok, line)` each. The folder must hold every file the bundle
/// ships (`bundle::shipped`: the plugin, its skills, the scripts, the settings) and each one the bundle makes executable must
/// be (the launcher and the app script are exec'd). `jq_ok`, `python3_ok` and `claude_ok` are the PATH finds the caller made.
fn check_lines(home: &Path, jq_ok: bool, python3_ok: bool, claude_ok: bool, linked: Option<PathBuf>) -> Vec<(bool, String)> {
    let mut out = vec![(true, format!("Keel folder {}", home.display()))];
    let shipped = crate::bundle::shipped();
    let problems = crate::bundle::problems(home);
    if problems.is_empty() {
        out.push((true, format!("has     all {} files the bundle ships, the executable ones executable", shipped.len())));
    }
    out.extend(problems.into_iter().map(|l| (false, l)));
    out.push((jq_ok, format!("{} jq on PATH (the router's guard runs it)", if jq_ok { "has    " } else { "MISSING" })));
    out.push((python3_ok, format!("{} python3 on PATH (the approval code, router-approve.py, runs it)", if python3_ok { "has    " } else { "MISSING" })));
    out.push((claude_ok, format!("{} claude on PATH", if claude_ok { "has    " } else { "MISSING" })));
    // The git hooks read ~/.keel/bin/keel and a hand-run claude reads ~/.keel/app: the link is the folder's, or the router is not the one they serve.
    let note = match linked {
        Some(l) if home.canonicalize().is_ok_and(|h| h == l) => format!("~/.keel/app -> {} (this folder)", l.display()),
        Some(l) => format!("~/.keel/app -> {} (another folder: run `KEEL_HOME={} keel link`)", l.display(), home.display()),
        None => format!("~/.keel/app is not linked (run `KEEL_HOME={} keel link`)", home.display()),
    };
    out.push((true, note));
    out
}

/// `keel router check`: whether this keel's Keel folder can start a router and workers, a line for what it holds and one per thing missing; exit 1
/// when something the router needs is missing (the link is only reported). The owner runs it once on a machine that has no app.
fn check() -> Result<i32, String> {
    let home = crate::bundle::source_dir().map_err(|e| e.replace("keel link", "keel router check"))?;
    let path = std::env::var_os("PATH").unwrap_or_default();
    let on_path = |name: &str| std::env::split_paths(&path).any(|d| d.join(name).is_file());
    let linked = std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".keel/app")).and_then(|p| p.canonicalize().ok());
    let lines = check_lines(&home, on_path("jq"), on_path("python3"), crate::claude::find_claude(&path).is_some(), linked);
    for (_, l) in &lines {
        println!("{l}");
    }
    if lines.iter().all(|(ok, _)| *ok) {
        println!("keel router check: ok - a router and its workers can start from this folder");
        Ok(0)
    } else {
        eprintln!("keel router check: refused - the Keel folder is incomplete\n  fix -> build keel (cargo build --release), then `target/release/keel bundle write <dir>` and `KEEL_HOME=<dir> <dir>/bin/keel link`; or open the packaged Keel app, which does both");
        Ok(1)
    }
}

/// `keel router session [claude args]`: claude as the router of the project in the current folder, from the Keel folder of
/// this keel, with this keel's own folder first on PATH. Replaces this process with claude.
fn session(user: &[&str]) -> Result<i32, String> {
    let home = crate::bundle::source_dir().map_err(|e| e.replace("keel link", "keel router session"))?;
    let agents_file = home.join("settings").join("agents.json");
    let agents = std::fs::read_to_string(&agents_file)
        .map_err(|e| format!("keel router session: refused - {} is unreadable ({e}); run keel bundle write, or open the Keel app", agents_file.display()))?;
    let path = std::env::var_os("PATH").unwrap_or_default();
    let claude = crate::claude::find_claude(&path).ok_or(
        "keel router session: refused - claude is not on PATH\n  fix -> install Claude Code (https://docs.claude.com/en/docs/claude-code), then run it again",
    )?;
    let exe = std::env::current_exe().map_err(|e| format!("keel router session: cannot find the running keel: {e}"))?;
    let mut dirs: Vec<PathBuf> = exe.parent().map(Path::to_path_buf).into_iter().collect();
    dirs.extend(std::env::split_paths(&path).filter(|d| Some(d.as_path()) != exe.parent()));
    let joined = std::env::join_paths(dirs).map_err(|e| format!("keel router session: cannot build PATH: {e}"))?;
    // KEEL_HOME names the folder the flags came from, so the router's hooks (the guard, the file guard, the reload) read
    // the same folder and never another version or none (review M1).
    let err = crate::no_git_env(Command::new(&claude), false).args(session_argv(&home, &agents, user)).env("PATH", joined).env("KEEL_HOME", &home).exec();
    Err(format!("keel router session: cannot run {}: {err}", claude.display()))
}

/// The script's path in the Keel folder `home`.
fn script_path(home: &Path, file: &str) -> PathBuf {
    home.join("scripts").join(file)
}

/// The command that becomes the script: its path as the program and every argument as given, in order, none
/// interpreted, joined or dropped; git's variables stripped as for every child of keel.
fn command(script: &Path, rest: &[&str]) -> Command {
    let mut c = crate::no_git_env(Command::new(script), false);
    c.args(rest);
    c
}

/// `keel router <tool> [args...]`: exit 2 with one line for a missing or unknown tool or a missing script;
/// otherwise this process becomes the script.
pub(crate) fn run(args: &[&str]) -> Result<i32, String> {
    let Some((tool, rest)) = args.split_first() else {
        eprintln!("keel router: no tool given; the tools are {}", tool_names());
        return Ok(2);
    };
    if *tool == SESSION {
        return session(rest);
    }
    if *tool == CHECK {
        return check();
    }
    let Some(file) = tool_script(tool) else {
        eprintln!("keel router: no tool {tool}; the tools are {}", tool_names());
        return Ok(2);
    };
    let home = crate::bundle::source_dir().map_err(|e| e.replace("keel link", "keel router"))?;
    let script = script_path(&home, file);
    if !script.is_file() {
        eprintln!("keel router: {} does not exist: run keel bundle write, or open the Keel app", script.display());
        return Ok(2);
    }
    let err = command(&script, rest).exec();
    Err(format!("keel router: cannot run {}: {err}", script.display()))
}

#[cfg(test)]
mod tests {
    use super::{command, script_path, tool_names, tool_script, CHECK, SESSION, TOOLS};
    use std::os::unix::fs::PermissionsExt;
    use std::path::{Path, PathBuf};

    /// Review round 1 (finding 2): the worker's `keel router` verbs are the tool table's, not a hand copy. In the launcher's
    /// worker grants and denies, every tool of `TOOLS` and `session` is named once - granted or denied - and no word of the
    /// two lists is a tool the table lacks. `check` proves a Keel folder and is in neither list.
    #[test]
    fn the_launcher_grants_or_denies_every_keel_router_verb_the_table_has() {
        let script = std::fs::read_to_string(Path::new(env!("CARGO_MANIFEST_DIR")).join("scripts/router-worker.sh")).unwrap();
        let (grants, denies) = script.split_once("set -- \"$@\" --disallowedTools").expect("the launcher's deny list");
        let words = |text: &str| -> Vec<String> {
            text.split("\"keel router ").skip(1).filter_map(|rest| rest.split('"').next()).map(|w| w.split(' ').next().unwrap().to_string()).collect()
        };
        let granted = words(grants.rsplit_once("set -- --bg").expect("the worker's argv").1);
        let denied = words(denies.split_once("; done").expect("the deny loop's end").0);
        let mut known: Vec<&str> = TOOLS.iter().map(|(t, _)| *t).chain([SESSION]).collect();
        for word in granted.iter().chain(&denied) {
            assert!(known.contains(&word.as_str()), "the launcher names keel router {word}, which the tool table lacks");
        }
        for word in &known {
            let (g, d) = (granted.iter().filter(|w| w == word).count(), denied.iter().filter(|w| w == word).count());
            assert_eq!(g + d, 1, "keel router {word} must be granted or denied to a worker, once (granted {g}, denied {d})");
        }
        assert!(!granted.iter().chain(&denied).any(|w| w == CHECK), "{CHECK} is in neither list");
        known.retain(|w| !granted.contains(&w.to_string()));
        assert!(known.contains(&SESSION) && known.contains(&"worker"), "session and worker are denied: {known:?}");
    }

    /// Every tool names one file the bundle ships, and no two tools share a file.
    #[test]
    fn every_tool_maps_to_one_bundled_script() {
        let bundled: Vec<&str> = crate::bundle::SCRIPTS.iter().map(|(n, _)| *n).collect();
        for (tool, file) in TOOLS {
            assert_eq!(tool_script(tool), Some(*file), "{tool}");
            assert!(bundled.contains(file), "{tool} runs {file}, which the bundle does not carry");
        }
        let mut files: Vec<&str> = TOOLS.iter().map(|(_, f)| *f).collect();
        files.sort_unstable();
        files.dedup();
        assert_eq!(files.len(), TOOLS.len(), "two tools run one script");
        assert_eq!(TOOLS.iter().map(|(t, _)| *t).collect::<Vec<_>>(), ["worker", "app", "watch", "inbox", "notify", "scratch"]);
    }

    /// An unknown word, a script's own name and the internal helpers are no tool, and the refusal names the tools.
    #[test]
    fn an_unknown_tool_or_no_tool_is_refused_naming_the_tools() {
        for bad in ["", "nope", "Worker", "worker ", "router-worker.sh", "guard", "except", "approve", "reload", "file-guard", "../worker"] {
            assert_eq!(tool_script(bad), None, "{bad:?}");
        }
        assert_eq!(tool_names(), "worker, app, watch, inbox, notify, scratch, session, check");
        assert_eq!(super::run(&[]).unwrap(), 2);
        assert_eq!(super::run(&["nope", "x"]).unwrap(), 2);
    }

    /// The script is `<folder>/scripts/<file>`: the folder holds nothing else the command reads.
    #[test]
    fn the_script_is_in_the_scripts_folder_of_the_keel_folder() {
        assert_eq!(script_path(Path::new("/k"), "router-app.sh"), Path::new("/k/scripts/router-app.sh"));
    }

    /// The folder is `KEEL_HOME` when set, else two levels above the binary: the rule `keel link` uses, so a script is
    /// always the version of the keel that calls it.
    #[test]
    fn the_folder_is_keel_home_else_the_binarys_own() {
        let exe = Path::new("/Applications/Keel.app/Contents/Resources/keel/bin/keel");
        assert_eq!(crate::bundle::layout(None, exe).unwrap(), Path::new("/Applications/Keel.app/Contents/Resources/keel"));
        assert_eq!(crate::bundle::layout(Some(PathBuf::from("/dev/keel")), exe).unwrap(), Path::new("/dev/keel"));
        let home = Path::new("/Applications/Keel.app/Contents/Resources/keel");
        assert_eq!(script_path(home, tool_script("worker").unwrap()), home.join("scripts/router-worker.sh"));
    }

    /// `session` runs claude with the Keel folder's plugin, router settings, persona and the router agent, then the owner's
    /// words untouched and last; it is no script, so no tool maps to it.
    #[test]
    fn the_session_runs_claude_with_the_folders_plugin_settings_persona_and_the_router_agent() {
        let home = Path::new("/Applications/Keel.app/Contents/Resources/keel");
        let agents = r#"{"router":{"description":"d","prompt":"p"},"worker":{"description":"w","prompt":"q"}}"#;
        let argv: Vec<String> = super::session_argv(home, agents, &["--model", "opus", "a b", "--"]).iter().map(|a| a.to_string_lossy().into_owned()).collect();
        assert_eq!(
            argv,
            [
                "--plugin-dir",
                "/Applications/Keel.app/Contents/Resources/keel/plugin",
                "--settings",
                "/Applications/Keel.app/Contents/Resources/keel/settings/router.json",
                "--agents",
                agents,
                "--agent",
                "router",
                "--model",
                "opus",
                "a b",
                "--"
            ]
        );
        assert_eq!(super::session_argv(home, agents, &[]).len(), 8, "no owner words, nothing more");
        assert_eq!(tool_script("session"), None, "session is no script");
    }

    /// `check` judges a folder by the bundle's own file list: the whole folder passes; a missing guard, plugin skill or script and
    /// a launcher without its executable bit are each a named line, a missing jq or python3 too, and a link elsewhere is only reported.
    #[test]
    fn check_names_what_the_folder_lacks_and_passes_a_whole_one() {
        let d = std::env::temp_dir().join(format!("keel-check-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        for (rel, executable) in crate::bundle::shipped() {
            std::fs::create_dir_all(d.join(&rel).parent().unwrap()).unwrap();
            std::fs::write(d.join(&rel), "x").unwrap();
            let mode = if executable { 0o755 } else { 0o644 };
            std::fs::set_permissions(d.join(&rel), std::fs::Permissions::from_mode(mode)).unwrap();
        }
        let whole = super::check_lines(&d, true, true, true, Some(d.canonicalize().unwrap()));
        assert!(whole.iter().all(|(ok, _)| *ok), "{whole:?}");
        assert!(whole.iter().any(|(_, l)| l.contains("(this folder)")));
        let bad_of = |lines: &[(bool, String)]| lines.iter().filter(|(ok, _)| !*ok).map(|(_, l)| l.clone()).collect::<Vec<_>>();

        std::fs::remove_file(d.join("scripts/router-guard.jq")).unwrap();
        let skill = crate::init::SKILLS[0].0;
        std::fs::remove_file(d.join("plugin/skills").join(skill)).unwrap();
        std::fs::remove_file(d.join("scripts/router-except.sh")).unwrap();
        std::fs::set_permissions(d.join("scripts/router-worker.sh"), std::fs::Permissions::from_mode(0o644)).unwrap();
        std::fs::set_permissions(d.join("scripts/router-app.sh"), std::fs::Permissions::from_mode(0o600)).unwrap();
        std::fs::set_permissions(d.join("bin/keel"), std::fs::Permissions::from_mode(0o644)).unwrap();
        let broken = super::check_lines(&d, false, false, true, Some(PathBuf::from("/elsewhere")));
        let mut want = vec![
            "MISSING scripts/router-guard.jq".to_string(),
            format!("MISSING plugin/skills/{skill}"),
            "MISSING scripts/router-except.sh".to_string(),
            "NOT EXECUTABLE scripts/router-worker.sh".to_string(),
            "NOT EXECUTABLE scripts/router-app.sh".to_string(),
            "NOT EXECUTABLE bin/keel".to_string(),
        ];
        let mut got = bad_of(&broken);
        let tools: Vec<String> = got.split_off(got.len() - 2);
        assert!(tools[0].starts_with("MISSING jq on PATH") && tools[1].starts_with("MISSING python3 on PATH"), "{tools:?}");
        got.sort();
        want.sort();
        assert_eq!(got, want);
        assert!(broken.iter().any(|(ok, l)| *ok && l.contains("another folder") && l.contains("keel link")), "{broken:?}");
        assert!(super::check_lines(&d, true, true, true, None).iter().any(|(_, l)| l.contains("not linked")));
        let _ = std::fs::remove_dir_all(&d);
    }

    /// What `keel router check` reads is the bundle's list, and that list holds what a router and its workers run: the plugin and
    /// its skills, every script a tool maps to and the helpers the scripts call, and the executable launcher and app script.
    #[test]
    fn the_checked_list_is_the_bundles_and_holds_what_the_router_and_its_workers_run() {
        let shipped = crate::bundle::shipped();
        let has = |rel: &str| shipped.iter().any(|(r, _)| r == rel);
        let exec = |rel: &str| shipped.iter().any(|(r, x)| r == rel && *x);
        for rel in [
            "bin/keel",
            "plugin/.claude-plugin/plugin.json",
            "plugin/hooks/hooks.json",
            "settings/router.json",
            "settings/worker.json",
            "settings/agents.json",
            "scripts/router-guard.jq",
            "scripts/router-file-guard.sh",
            "scripts/router-bash-paths.jq",
            "scripts/router-reload.sh",
            "scripts/router-except.sh",
            "scripts/router-approve.py",
        ] {
            assert!(has(rel), "{rel} is not in the bundle's list");
        }
        for (_, file) in TOOLS {
            assert!(exec(&format!("scripts/{file}")), "the {file} tool runs from the folder and must be executable");
        }
        for (skill, _) in crate::init::SKILLS {
            assert!(has(&format!("plugin/skills/{skill}")), "{skill}");
        }
        assert!(exec("bin/keel") && exec("scripts/router-worker.sh") && exec("scripts/router-app.sh"));
    }

    /// The Keel folder's layout is also written in the scripts: every `$K/<path>` a bundled script names is a file or folder the bundle
    /// writes, so a path the launcher reads cannot drift from the bundle's list (review finding 7).
    #[test]
    fn every_folder_path_a_bundled_script_names_is_one_the_bundle_writes() {
        let shipped = crate::bundle::shipped();
        let mut seen = 0;
        for (name, body) in crate::bundle::SCRIPTS {
            for word in body.split(|c: char| !(c.is_ascii_alphanumeric() || "_./-$".contains(c))).filter(|w| w.starts_with("$K/") && w.len() > 3) {
                let rel = word[3..].trim_end_matches('/');
                let there = shipped.iter().any(|(p, _)| p == rel || p.starts_with(&format!("{rel}/")));
                assert!(there, "{name} names $K/{rel}, which the bundle does not write");
                seen += 1;
            }
        }
        assert!(seen >= 8, "the scan found only {seen} paths: it no longer reads the scripts");
    }

    /// Every argument reaches the script as one argument, as given: spaces, an empty string, an option that is keel's own
    /// or a shell's word, a quote, a newline, a dollar - none interpreted, joined, split or dropped.
    #[test]
    fn the_args_pass_through_untouched() {
        let args = ["a b", "", "--override", "--help", "-h", "x'y", "\"q\"", "$HOME", "a\nb", "*", "--", "-"];
        let c = command(Path::new("/k/scripts/router-app.sh"), &args);
        assert_eq!(c.get_program(), "/k/scripts/router-app.sh");
        let got: Vec<&std::ffi::OsStr> = c.get_args().collect();
        assert_eq!(got, args.map(std::ffi::OsStr::new));
        assert_eq!(command(Path::new("/k/scripts/router-app.sh"), &[]).get_args().count(), 0);
    }
}
