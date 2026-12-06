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

/// The one tool that is no script: it opens the router by hand.
const SESSION: &str = "session";

/// The tools, comma-separated, for the refusal line; `session` is no script, it opens the router by hand.
fn tool_names() -> String {
    TOOLS.iter().map(|(t, _)| *t).chain([SESSION]).collect::<Vec<_>>().join(", ")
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
    let err = crate::no_git_env(Command::new(&claude), false).args(session_argv(&home, &agents, user)).env("PATH", joined).exec();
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
    use super::{command, script_path, tool_names, tool_script, TOOLS};
    use std::path::{Path, PathBuf};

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
        assert_eq!(tool_names(), "worker, app, watch, inbox, notify, scratch, session");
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
