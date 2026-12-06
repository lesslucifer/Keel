//! `keel router <tool> [args...]` (E-APPBUNDLE.W4): the one command a router types for everything it does.
//! It runs the matching script of the Keel folder the running keel belongs to - `$KEEL_HOME`, else the folder
//! two levels above the binary, the same rule `keel link` uses - so a script is always the version of the keel
//! that calls it. The script finds the project through git from the working directory; this command loads no
//! policy and needs no repository, and passes the arguments, stdin, stdout, stderr and exit code through
//! untouched (it replaces itself with the script, whose `$0` is the real path in the folder).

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

/// The tools, comma-separated, for the refusal line.
fn tool_names() -> String {
    TOOLS.iter().map(|(t, _)| *t).collect::<Vec<_>>().join(", ")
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
        assert_eq!(tool_names(), "worker, app, watch, inbox, notify, scratch");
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
