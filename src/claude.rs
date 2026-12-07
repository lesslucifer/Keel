//! Claude reads Keel from the app (UC-INST-1, E-APPBUNDLE.W3).
//!
//! `keel claude [args]` runs `claude --plugin-dir <Keel folder>/plugin` plus the user's own arguments,
//! unchanged, from any folder: the plugin carries Keel's skills and its doc check, so a project holds no
//! file for them. The folder is `$KEEL_HOME` when set, else the app's fixed link `~/.keel/app` - never a
//! path inside the app, so a moved app still works after it is opened once. `keel init` adds one import
//! line to the project's CLAUDE.md so a hand-run `claude` (no `--plugin-dir`) reads the index too.

use std::ffi::OsString;
use std::os::unix::fs::PermissionsExt;
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};

/// The one line `keel init` adds to CLAUDE.md: Claude Code expands it, from outside the project, to the index.
pub(crate) const IMPORT_LINE: &str = "@~/.keel/app/keel.md";

/// The plugin folder: `$KEEL_HOME/plugin`, else `$HOME/.keel/app/plugin`. Pure: the caller reads the env.
pub(crate) fn plugin_dir(keel_home: Option<PathBuf>, home: Option<PathBuf>) -> Result<PathBuf, String> {
    match (keel_home, home) {
        (Some(k), _) => Ok(k.join("plugin")),
        (None, Some(h)) => Ok(h.join(".keel/app/plugin")),
        (None, None) => Err("keel claude: HOME is not set".into()),
    }
}

/// What `claude` is run with: the plugin flag, then the user's arguments word for word (a `--`, a word with
/// spaces and a second `--plugin-dir` included): keel adds, drops and reads nothing of them.
pub(crate) fn argv(plugin: &Path, user: &[&str]) -> Vec<OsString> {
    let mut v: Vec<OsString> = vec!["--plugin-dir".into(), plugin.as_os_str().to_owned()];
    v.extend(user.iter().map(OsString::from));
    v
}

fn env_path(key: &str) -> Option<PathBuf> {
    std::env::var_os(key).filter(|v| !v.is_empty()).map(PathBuf::from)
}

/// The first executable file named `claude` on `path` (a `PATH`-style list).
pub(crate) fn find_claude(path: &std::ffi::OsStr) -> Option<PathBuf> {
    std::env::split_paths(path).map(|d| d.join("claude")).find(|p| p.metadata().is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0))
}

/// `keel claude`: replaces this process with `claude`, so its terminal, signals and exit code are claude's.
/// Refuses, calling nothing, when the Keel folder's plugin or `claude` itself is missing.
pub(crate) fn run(user: &[&str]) -> Result<i32, String> {
    let dir = plugin_dir(env_path("KEEL_HOME"), env_path("HOME"))?;
    if !dir.is_dir() {
        return Err(format!(
            "keel claude: refused - {} is missing; the Keel folder is not linked\n  fix -> open the Keel app (it runs keel link), or set KEEL_HOME to a Keel folder",
            dir.display()
        ));
    }
    let claude = std::env::var_os("PATH").and_then(|p| find_claude(&p)).ok_or(
        "keel claude: refused - claude is not on PATH\n  fix -> install Claude Code (https://docs.claude.com/en/docs/claude-code), then run keel claude again",
    )?;
    // Git's own variables are dropped like every spawn of keel's: a session started from a hook must not inherit its repo.
    let err = crate::no_git_env(std::process::Command::new(&claude), false).args(argv(&dir, user)).exec();
    Err(format!("keel claude: cannot run {}: {err}", claude.display()))
}

/// Is `line` the import line, outside a fenced code block? Lines are compared trimmed. A fence opens with
/// three backticks or three tildes and only the same mark closes it.
fn has_import(text: &str) -> bool {
    let mut fence: Option<&str> = None;
    for line in text.lines() {
        let t = line.trim();
        let mark = ["```", "~~~"].into_iter().find(|m| t.starts_with(m));
        match (fence, mark) {
            (None, Some(m)) => fence = Some(m),
            (Some(open), Some(m)) if open == m => fence = None,
            (None, None) if t == IMPORT_LINE => return true,
            _ => {}
        }
    }
    false
}

/// CLAUDE.md's text after init: with no file, `@AGENTS.md` (when the project has one, so Claude still reads
/// it) then the import line; with a file, its bytes unchanged plus the line at the end. `None` when the file
/// already holds the line - nothing to write, so a second run changes no byte.
pub(crate) fn claude_md(current: Option<&str>, has_agents: bool) -> Option<String> {
    match current {
        None if has_agents => Some(format!("@AGENTS.md\n{IMPORT_LINE}\n")),
        None => Some(format!("{IMPORT_LINE}\n")),
        Some(t) if has_import(t) => None,
        Some(t) => {
            let nl = if t.is_empty() || t.ends_with('\n') { "" } else { "\n" };
            Some(format!("{t}{nl}{IMPORT_LINE}\n"))
        }
    }
}

/// Is CLAUDE.md a symlink? Its target is often AGENTS.md or another project's file, so nothing here writes through it.
pub(crate) fn is_link(repo: &Path) -> bool {
    repo.join("CLAUDE.md").symlink_metadata().is_ok_and(|m| m.file_type().is_symlink())
}

/// Write CLAUDE.md under `repo` as `claude_md` says; true when it wrote (created or appended). A symlinked CLAUDE.md is refused: callers check `is_link` first and say what to do by hand.
pub(crate) fn write_claude_md(repo: &Path) -> Result<bool, String> {
    if is_link(repo) {
        return Err(format!("keel: CLAUDE.md is a symlink; add the line {IMPORT_LINE} to the file it points at by hand"));
    }
    let file = repo.join("CLAUDE.md");
    let current = match std::fs::read(&file) {
        Ok(b) => Some(String::from_utf8(b).map_err(|_| "keel: CLAUDE.md is not UTF-8 text; add the line @~/.keel/app/keel.md by hand".to_string())?),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
        Err(e) => return Err(format!("keel: read CLAUDE.md: {e}")),
    };
    let Some(text) = claude_md(current.as_deref(), repo.join("AGENTS.md").exists()) else { return Ok(false) };
    std::fs::write(&file, text).map_err(|e| format!("keel: write CLAUDE.md: {e}"))?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_symlinked_claude_md_is_never_written_through() {
        let d = std::env::temp_dir().join(format!("keel-claude-link-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("AGENTS.md"), "rules\n").unwrap();
        assert!(!is_link(&d), "no file is no link");
        std::os::unix::fs::symlink("AGENTS.md", d.join("CLAUDE.md")).unwrap();
        assert!(is_link(&d));
        assert!(write_claude_md(&d).unwrap_err().contains("symlink"));
        assert_eq!(std::fs::read_to_string(d.join("AGENTS.md")).unwrap(), "rules\n");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_new_claude_md_is_the_import_line_after_agents_when_the_project_has_one() {
        assert_eq!(claude_md(None, false).as_deref(), Some("@~/.keel/app/keel.md\n"));
        assert_eq!(claude_md(None, true).as_deref(), Some("@AGENTS.md\n@~/.keel/app/keel.md\n"));
    }

    #[test]
    fn an_existing_claude_md_keeps_every_byte_and_gains_the_line_at_the_end() {
        assert_eq!(claude_md(Some("# a\nrule\n"), true).as_deref(), Some("# a\nrule\n@~/.keel/app/keel.md\n"));
        assert_eq!(claude_md(Some("# a\nrule"), false).as_deref(), Some("# a\nrule\n@~/.keel/app/keel.md\n"), "no final newline: one is added first");
        assert_eq!(claude_md(Some(""), true).as_deref(), Some("@~/.keel/app/keel.md\n"));
        assert_eq!(claude_md(Some("a\r\nb\r\n"), false).as_deref(), Some("a\r\nb\r\n@~/.keel/app/keel.md\n"));
    }

    #[test]
    fn a_claude_md_with_the_line_is_left_alone() {
        for t in ["@~/.keel/app/keel.md\n", "x\n  @~/.keel/app/keel.md  \ny", "x\n\t@~/.keel/app/keel.md", "```\nc\n```\n@~/.keel/app/keel.md\n"] {
            assert_eq!(claude_md(Some(t), true), None, "{t:?}");
        }
    }

    #[test]
    fn a_line_inside_a_code_fence_is_not_an_import() {
        for t in ["```\n@~/.keel/app/keel.md\n```\n", "~~~sh\n@~/.keel/app/keel.md\n~~~\n", "```\n@~/.keel/app/keel.md\n"] {
            let out = claude_md(Some(t), false).unwrap_or_else(|| panic!("{t:?}: a fenced line counts"));
            assert!(out.starts_with(t) && out.ends_with("\n@~/.keel/app/keel.md\n") && out.len() > t.len(), "{out:?}");
        }
        assert!(has_import("```\nx\n```\n@~/.keel/app/keel.md"), "after a closed fence it counts");
        assert!(!has_import("```\n~~~\n@~/.keel/app/keel.md\n```\n"), "a tilde line does not close a backtick fence");
        assert!(has_import("~~~\n```\n~~~\n@~/.keel/app/keel.md"), "a backtick line does not close a tilde fence");
        assert!(!has_import("see @~/.keel/app/keel.md for more\n"), "a line that only mentions it is not the line");
    }

    #[test]
    fn running_the_result_again_changes_nothing() {
        for (cur, agents) in [(None, true), (None, false), (Some("# x"), true), (Some("# x\n"), false), (Some(""), false)] {
            let once = claude_md(cur, agents).unwrap();
            assert_eq!(claude_md(Some(&once), agents), None, "{cur:?}");
        }
    }

    #[test]
    fn the_plugin_is_in_keel_home_else_under_the_linked_app() {
        let (k, h) = (Some(PathBuf::from("/k")), Some(PathBuf::from("/h")));
        assert_eq!(plugin_dir(k.clone(), h.clone()).unwrap(), Path::new("/k/plugin"));
        assert_eq!(plugin_dir(k, None).unwrap(), Path::new("/k/plugin"));
        assert_eq!(plugin_dir(None, h).unwrap(), Path::new("/h/.keel/app/plugin"));
        assert!(plugin_dir(None, None).unwrap_err().contains("HOME is not set"));
    }

    #[test]
    fn the_user_arguments_follow_the_plugin_flag_word_for_word() {
        let p = Path::new("/k/plugin");
        let os = |v: &[&str]| v.iter().map(OsString::from).collect::<Vec<_>>();
        assert_eq!(argv(p, &[]), os(&["--plugin-dir", "/k/plugin"]));
        assert_eq!(argv(p, &["-p", "a b"]), os(&["--plugin-dir", "/k/plugin", "-p", "a b"]));
        assert_eq!(argv(p, &["--", "--plugin-dir", "/x", ""]), os(&["--plugin-dir", "/k/plugin", "--", "--plugin-dir", "/x", ""]));
    }

    #[test]
    fn claude_is_the_first_executable_file_of_that_name_on_the_path() {
        let d = tempfile::TempDir::new().unwrap();
        let (a, b) = (d.path().join("a"), d.path().join("b"));
        std::fs::create_dir_all(&a).unwrap();
        std::fs::create_dir_all(&b).unwrap();
        std::fs::write(a.join("claude"), "").unwrap(); // not executable: skipped
        std::fs::write(b.join("claude"), "").unwrap();
        std::fs::set_permissions(b.join("claude"), std::fs::Permissions::from_mode(0o755)).unwrap();
        let path = std::env::join_paths([&a, &b]).unwrap();
        assert_eq!(find_claude(&path), Some(b.join("claude")));
        assert_eq!(find_claude(a.as_os_str()), None);
    }
}
