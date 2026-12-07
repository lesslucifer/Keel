//! The Keel folder (UC-INST-1, E-APPBUNDLE.W1): one place outside a project holding everything
//! Keel ships - the binary, the Claude plugin (the skills and the doc check; the personas travel in `settings/agents.json`, never as plugin agents: a plugin persona would run without the router's settings and guard),
//! the router scripts and the two settings files - plus the fixed links in `~/.keel` that every
//! git hook and every session reads.
//!
//! `keel bundle write <dir>` exports the embedded set (the app runs it at packaging time).
//! `keel link` points `~/.keel/bin/keel` at the binary and `~/.keel/app` at the folder, repairing
//! a link that was moved or broken. `keel guide` prints the index a hand-run `claude` session reads.
//! The source folder is `$KEEL_HOME` when set (a test, or Keel's own dev build), else the folder two
//! levels above the running binary. None of the three reads or writes a repository.

use crate::init::SKILLS;
use crate::notes::sha256;
use std::io::Write;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};

const KEEL_MD: &str = include_str!("../templates/keel.md");
/// The plugin manifest's template: `@KEEL_VERSION@` is filled from the crate version at write time, so
/// the plugin never names a version the binary is not.
const PLUGIN_JSON: &str = include_str!("../templates/plugin.json");
const VERSION_MARK: &str = "@KEEL_VERSION@";
const ROUTER_SETTINGS: &str = include_str!("../templates/router-settings.json");
const WORKER_SETTINGS: &str = include_str!("../templates/worker-settings.json");
const ROUTER_AGENT: &str = include_str!("../templates/agents/router.md");
const WORKER_AGENT: &str = include_str!("../templates/agents/worker.md");

/// The router's scripts and helpers, embedded so the app carries one version of them (W4: they
/// find their project through git rather than their own folder).
pub(crate) const SCRIPTS: &[(&str, &str)] = &[
    ("notify-owner.py", include_str!("../scripts/notify-owner.py")),
    ("router-app.sh", include_str!("../scripts/router-app.sh")),
    ("router-approve.py", include_str!("../scripts/router-approve.py")),
    ("router-bash-paths.jq", include_str!("../scripts/router-bash-paths.jq")),
    ("router-except.sh", include_str!("../scripts/router-except.sh")),
    ("router-file-guard.sh", include_str!("../scripts/router-file-guard.sh")),
    ("router-guard.jq", include_str!("../scripts/router-guard.jq")),
    ("router-inbox.sh", include_str!("../scripts/router-inbox.sh")),
    ("router-reload.sh", include_str!("../scripts/router-reload.sh")),
    ("router-scratch.sh", include_str!("../scripts/router-scratch.sh")),
    ("router-watch.sh", include_str!("../scripts/router-watch.sh")),
    ("router-worker.sh", include_str!("../scripts/router-worker.sh")),
];

/// The plugin's hook declarations: the doc check at the write and at the turn's end, read from the
/// plugin root, so a project carries neither file nor setting (W3).
const PLUGIN_HOOKS: &str = concat!(
    "{\n  \"hooks\": {\n",
    "    \"PostToolUse\": [{\"matcher\": \"Write|Edit\", \"hooks\": [{\"type\": \"command\", \"command\": \"sh \\\"${CLAUDE_PLUGIN_ROOT}/hooks/verify-doc-post.sh\\\"\"}]}],\n",
    "    \"Stop\": [{\"hooks\": [{\"type\": \"command\", \"command\": \"sh \\\"${CLAUDE_PLUGIN_ROOT}/hooks/verify-doc-stop.sh\\\"\"}]}]\n",
    "  }\n}\n"
);

const MANIFEST: &str = "manifest.txt";

/// One file of the bundle: its path inside the folder, its bytes, and whether it is executable.
struct File {
    rel: String,
    bytes: Vec<u8>,
    executable: bool,
}

impl File {
    fn new(rel: &str, bytes: &str) -> Self {
        File { rel: rel.to_string(), bytes: bytes.as_bytes().to_vec(), executable: false }
    }

    fn run(mut self) -> Self {
        self.executable = true;
        self
    }
}

/// Everything `keel bundle write` writes, in a stable order: the binary first, then the plugin, the
/// scripts and the settings. The binary is read from the running executable, so the folder holds the
/// one Keel version the app was built with.
fn files() -> Result<Vec<File>, String> {
    let exe = std::env::current_exe().map_err(|e| format!("keel bundle write: cannot find the running keel: {e}"))?;
    let bin = std::fs::read(&exe).map_err(|e| format!("keel bundle write: cannot read {}: {e}", exe.display()))?;
    Ok(files_with(bin))
}

/// The paths of the bundle and whether each is executable - what a complete Keel folder holds besides its manifest.
/// `keel router check` judges a folder by this list, so a file the bundle gains or loses is checked without a second edit.
pub(crate) fn shipped() -> Vec<(String, bool)> {
    files_with(Vec::new()).into_iter().map(|f| (f.rel, f.executable)).collect()
}

/// What a folder lacks of a complete Keel folder, one line each: `MISSING <rel>` for a file the bundle ships that is not
/// there, `NOT EXECUTABLE <rel>` for one it makes executable that is not. `keel router check` and `keel link` judge a
/// folder by the same rule.
pub(crate) fn problems(dir: &Path) -> Vec<String> {
    let mut out = Vec::new();
    for (rel, executable) in shipped() {
        let p = dir.join(&rel);
        if !p.is_file() {
            out.push(format!("MISSING {rel}"));
        } else if executable && !p.metadata().is_ok_and(|m| m.permissions().mode() & 0o111 != 0) {
            out.push(format!("NOT EXECUTABLE {rel}"));
        }
    }
    out
}

fn files_with(bin: Vec<u8>) -> Vec<File> {
    let mut out = vec![File { rel: "bin/keel".into(), bytes: bin, executable: true }, File::new("keel.md", KEEL_MD)];
    out.push(File::new("plugin/.claude-plugin/plugin.json", &plugin_json()));
    out.push(File::new("plugin/hooks/hooks.json", PLUGIN_HOOKS));
    out.push(File::new("plugin/hooks/verify-doc-post.sh", crate::DOC_POST).run());
    out.push(File::new("plugin/hooks/verify-doc-stop.sh", crate::DOC_STOP).run());
    for (path, body) in SKILLS {
        out.push(File::new(&format!("plugin/skills/{path}"), body));
    }
    for (name, body) in SCRIPTS {
        out.push(File::new(&format!("scripts/{name}"), body).run());
    }
    out.push(File::new("settings/router.json", ROUTER_SETTINGS));
    out.push(File::new("settings/worker.json", WORKER_SETTINGS));
    out.push(File::new("settings/agents.json", &agents_json()));
    out
}

/// The plugin manifest with the running Keel's version in place of the template's mark.
fn plugin_json() -> String {
    PLUGIN_JSON.replace(VERSION_MARK, env!("CARGO_PKG_VERSION"))
}

/// One persona file as the `--agents` object takes it: the frontmatter's `description` and (when it has one)
/// `tools` as a list, and the body after the frontmatter as the prompt.
fn agent_object(file: &str) -> serde_json::Value {
    let rest = file.strip_prefix("---\n").expect("a persona file opens with frontmatter");
    let (front, body) = rest.split_once("\n---\n").expect("a persona file closes its frontmatter");
    let mut o = serde_json::Map::new();
    let field = |k: &str| front.lines().find_map(|l| l.strip_prefix(&format!("{k}:"))).map(|v| v.trim().to_string());
    o.insert("description".into(), field("description").expect("a persona names its description").into());
    o.insert("prompt".into(), body.trim_start_matches('\n').trim_end().into());
    if let Some(tools) = field("tools") {
        o.insert("tools".into(), tools.split(',').map(|t| serde_json::Value::from(t.trim())).collect::<Vec<_>>().into());
    }
    o.into()
}

/// `settings/agents.json`: the router and the worker as `claude --agents` takes them, built from the two
/// persona files, so a session started with `--agents` needs no `.claude/agents/` in its project: the launcher
/// passes the worker's, and the app and `keel router session` pass the router's, always with the router's settings.
fn agents_json() -> String {
    let all = serde_json::json!({"router": agent_object(ROUTER_AGENT), "worker": agent_object(WORKER_AGENT)});
    serde_json::to_string_pretty(&all).unwrap() + "\n"
}

/// The manifest's body: `<sha256>  <rel>`, sorted by path, every file of the bundle but the manifest.
fn manifest(files: &[File]) -> String {
    let mut lines: Vec<(String, String)> = files.iter().map(|f| (f.rel.clone(), sha256(&f.bytes).trim_start_matches("sha256:").to_string())).collect();
    lines.sort();
    lines.iter().map(|(rel, hash)| format!("{hash}  {rel}\n")).collect()
}

/// Write one file, reporting whether it was created, updated, or already held these bytes. A file of
/// the same bytes is left alone, so a second run changes nothing (not even a timestamp).
fn put(dir: &Path, rel: &str, body: &[u8], executable: bool, out: &mut impl Write) -> Result<(), String> {
    let p = dir.join(rel);
    let verb = match std::fs::read(&p) {
        Ok(cur) if cur == body => "unchanged",
        Ok(_) => "updated  ",
        Err(_) => "created  ",
    };
    if verb != "unchanged" {
        if let Some(parent) = p.parent() {
            std::fs::create_dir_all(parent).map_err(|e| format!("keel: mkdir {}: {e}", parent.display()))?;
        }
        std::fs::write(&p, body).map_err(|e| format!("keel: write {}: {e}", p.display()))?;
    }
    if executable {
        std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o755)).map_err(|e| format!("keel: chmod {}: {e}", p.display()))?;
    }
    writeln!(out, "  {verb} {rel}").ok();
    Ok(())
}

/// `keel bundle write <dir>`: export the embedded set into `<dir>`. Idempotent by content.
pub(crate) fn write(dir: &Path) -> Result<i32, String> {
    if dir.exists() && !dir.is_dir() {
        return Err(format!("keel bundle write: {} is not a directory", dir.display()));
    }
    std::fs::create_dir_all(dir).map_err(|e| format!("keel bundle write: mkdir {}: {e}", dir.display()))?;
    let files = files()?;
    let mut out = std::io::stdout();
    writeln!(out, "keel bundle write in {}", dir.display()).ok();
    for f in &files {
        put(dir, &f.rel, &f.bytes, f.executable, &mut out)?;
    }
    put(dir, MANIFEST, manifest(&files).as_bytes(), false, &mut out)?;
    Ok(0)
}

/// The folder a link points at: a set `KEEL_HOME` (a test, or Keel's own dev build), else the folder
/// two levels above the binary - `<Keel>/bin/keel` means `<Keel>`.
pub(crate) fn layout(keel_home: Option<PathBuf>, exe: &Path) -> Result<PathBuf, String> {
    if let Some(home) = keel_home {
        return Ok(home.canonicalize().unwrap_or(home));
    }
    let exe = exe.canonicalize().unwrap_or_else(|_| exe.to_path_buf());
    exe.parent().and_then(Path::parent).map(Path::to_path_buf).ok_or_else(|| format!("keel: {} has no Keel folder above it", exe.display()))
}

/// Where the Keel folder sits inside the packaged app, below `<X>.app`: Electron's `Contents/Resources` and the
/// folder's name in it (`KEEL_RESOURCE`, app/src/build/keel-bundle.ts); a test in `pin` reads that file.
const IN_APP: [&str; 3] = ["Contents", "Resources", "keel"];

/// The `<X>.app` bundle the Keel folder of `exe` is packaged in: the folder is `layout`'s, and it must end `IN_APP`.
pub(crate) fn app_bundle(exe: &Path) -> Option<PathBuf> {
    let folder = layout(None, exe).ok()?;
    let mut bundle = folder.as_path();
    for part in IN_APP.iter().rev() {
        if bundle.file_name()? != *part {
            return None;
        }
        bundle = bundle.parent()?;
    }
    bundle.extension().is_some_and(|e| e == "app").then(|| bundle.to_path_buf())
}

pub(crate) fn source_dir() -> Result<PathBuf, String> {
    let home = std::env::var_os("KEEL_HOME").filter(|v| !v.is_empty()).map(PathBuf::from);
    let exe = std::env::current_exe().map_err(|e| format!("keel link: cannot find the running keel: {e}"))?;
    layout(home, &exe)
}

/// Point `p` at `target`. The same link is left alone; any other link is replaced; a real file or
/// directory there is kept and reported (never deleted by a link command).
fn link_one(p: &Path, target: &Path, out: &mut impl Write) -> Result<(), String> {
    let want = target.to_string_lossy().into_owned();
    match std::fs::read_link(p) {
        Ok(cur) if cur == target => {
            writeln!(out, "  unchanged {p} -> {want}", p = p.display()).ok();
            return Ok(());
        }
        Ok(_) => {}
        Err(_) => {
            if let Ok(meta) = p.symlink_metadata() {
                let what = if meta.is_dir() {
                    "a directory"
                } else if meta.file_type().is_symlink() {
                    "an unreadable link"
                } else {
                    "a file"
                };
                writeln!(out, "  kept      {p} ({what}; not replaced)", p = p.display()).ok();
                return Ok(());
            }
        }
    }
    if let Some(parent) = p.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("keel link: mkdir {}: {e}", parent.display()))?;
    }
    if p.symlink_metadata().is_ok() {
        std::fs::remove_file(p).map_err(|e| format!("keel link: remove {}: {e}", p.display()))?;
    }
    std::os::unix::fs::symlink(target, p).map_err(|e| format!("keel link: link {} -> {want}: {e}", p.display()))?;
    writeln!(out, "  linked    {p} -> {want}", p = p.display()).ok();
    Ok(())
}

/// `keel link`: `<home>/.keel/bin/keel` -> the Keel folder's `bin/keel`, and `<home>/.keel/app` -> the
/// Keel folder. The app runs it at every start, so a moved app is repaired by the next open.
pub(crate) fn link() -> Result<i32, String> {
    let home = std::env::var_os("HOME").filter(|v| !v.is_empty()).ok_or("keel link: HOME is not set")?;
    let src = source_dir()?;
    let bin = src.join("bin/keel");
    if !bin.is_file() {
        return Err(format!(
            "keel link: {} does not exist - run `keel bundle write {}` first, or set KEEL_HOME to a Keel folder",
            bin.display(),
            src.display()
        ));
    }
    let lacks = problems(&src);
    if !lacks.is_empty() {
        let more = if lacks.len() > 3 { format!(" and {} more", lacks.len() - 3) } else { String::new() };
        return Err(format!(
            "keel link: {} is not a complete Keel folder ({}{more}); the links are left as they are - run the keel inside the Keel app, or set KEEL_HOME to a Keel folder",
            src.display(),
            lacks.iter().take(3).cloned().collect::<Vec<_>>().join(", ")
        ));
    }
    let root = PathBuf::from(home).join(".keel");
    let mut out = std::io::stdout();
    writeln!(out, "keel link under {}", root.display()).ok();
    link_one(&root.join("bin/keel"), &bin, &mut out)?;
    link_one(&root.join("app"), &src, &mut out)?;
    Ok(0)
}

/// `keel guide`: print the index that says which skill file a job reads and reminds the session to
/// run `keel verify-doc`. The same text ships in the bundle as `keel.md`.
pub(crate) fn guide() -> Result<i32, String> {
    print!("{KEEL_MD}");
    Ok(0)
}

#[cfg(test)]
mod tests {
    use super::{agent_object, agents_json, files, manifest, plugin_json, File, VERSION_MARK};
    use std::path::{Path, PathBuf};

    /// The plugin manifest carries the crate's version and no leftover mark or stale literal.
    #[test]
    fn the_plugin_manifest_takes_its_version_from_cargo() {
        let json = plugin_json();
        assert!(!json.contains(VERSION_MARK), "the placeholder must be filled: {json}");
        assert!(json.contains(&format!("\"version\": \"{}\"", env!("CARGO_PKG_VERSION"))), "{json}");
        assert!(super::PLUGIN_JSON.contains(VERSION_MARK), "the template names no fixed version");
    }

    /// The manifest is `shasum -a 256` form, one line per file, sorted, and holds no line for itself.
    #[test]
    fn the_manifest_is_shasum_form_sorted_and_names_every_file() {
        let files = vec![File::new("b/x", "two"), File::new("a/x", "one")];
        let text = manifest(&files);
        let lines: Vec<&str> = text.lines().collect();
        let hash = crate::notes::sha256(b"one");
        assert_eq!(
            lines,
            [format!("{}  a/x", hash.trim_start_matches("sha256:")), format!("{}  b/x", crate::notes::sha256(b"two").trim_start_matches("sha256:"))],
            "{text}"
        );
        assert!(!text.contains("manifest.txt"), "the manifest never lists itself");
    }

    /// Every path is listed once, the plugin's skills cover every skill the program embeds, and the
    /// fixed entry points are executable.
    #[test]
    fn every_bundle_path_is_listed_once_and_carries_every_skill() {
        let files = files().unwrap();
        let mut seen = std::collections::HashSet::new();
        for f in &files {
            assert!(seen.insert(f.rel.clone()), "{} is listed twice", f.rel);
        }
        for (skill, _) in crate::init::SKILLS {
            assert!(seen.contains(&format!("plugin/skills/{skill}")), "the bundle misses skill {skill}");
        }
        for must in [
            "bin/keel",
            "keel.md",
            "plugin/.claude-plugin/plugin.json",
            "plugin/hooks/verify-doc-post.sh",
            "settings/router.json",
            "settings/worker.json",
            "settings/agents.json",
        ] {
            assert!(seen.contains(must), "the bundle misses {must}");
        }
        let exe = |rel: &str| files.iter().find(|f| f.rel == rel).map(|f| f.executable).unwrap();
        assert!(exe("bin/keel") && exe("plugin/hooks/verify-doc-post.sh") && exe("scripts/router-worker.sh"));
        assert!(!exe("keel.md") && !exe("settings/router.json"));
    }

    /// The agents file carries the router and the worker, each prompt the persona file's body after its
    /// frontmatter, the router's tools the file's `tools:` line, and the worker's tools unrestricted.
    #[test]
    fn the_agents_file_carries_router_and_worker_from_their_personas() {
        let v: serde_json::Value = serde_json::from_str(&agents_json()).unwrap();
        assert_eq!(v.as_object().unwrap().keys().collect::<Vec<_>>(), ["router", "worker"]);
        let body = |f: &str| f.split_once("\n---\n").unwrap().1.trim().to_string();
        assert_eq!(v["router"]["prompt"], body(super::ROUTER_AGENT));
        assert_eq!(v["worker"]["prompt"], body(super::WORKER_AGENT));
        assert!(v["router"]["prompt"].as_str().unwrap().starts_with("You are the router"), "{}", v["router"]["prompt"]);
        let line = super::ROUTER_AGENT.lines().find_map(|l| l.strip_prefix("tools:")).unwrap();
        let want: Vec<&str> = line.split(',').map(str::trim).collect();
        assert_eq!(v["router"]["tools"].as_array().unwrap().iter().map(|t| t.as_str().unwrap()).collect::<Vec<_>>(), want);
        assert!(want.contains(&"Bash") && !want.contains(&"Edit"), "the router's tools: {want:?}");
        assert!(v["worker"].get("tools").is_none(), "the worker's tools are not limited: {}", v["worker"]);
        assert!(v["worker"]["description"].as_str().unwrap().contains("Background worker"));
        for who in ["router", "worker"] {
            assert!(!v[who]["prompt"].as_str().unwrap().contains("\n---\n"), "{who} prompt keeps frontmatter");
        }
        let o = agent_object("---\nname: x\ndescription: d\n---\nbody\n");
        assert_eq!(o, serde_json::json!({"description": "d", "prompt": "body"}));
        let installed = files().unwrap().into_iter().find(|f| f.rel == "settings/agents.json").unwrap();
        assert_eq!(String::from_utf8(installed.bytes).unwrap(), agents_json());
    }

    /// `KEEL_HOME` names the Keel folder; without it the folder is two levels above the binary.
    #[test]
    fn the_source_folder_is_keel_home_else_two_levels_above_the_binary() {
        let exe = Path::new("/Applications/Keel.app/Contents/Resources/keel/bin/keel");
        assert_eq!(super::layout(None, exe).unwrap(), Path::new("/Applications/Keel.app/Contents/Resources/keel"));
        assert_eq!(super::layout(Some(PathBuf::from("/dev/keel")), exe).unwrap(), Path::new("/dev/keel"));
        assert!(super::layout(None, Path::new("/keel")).is_err(), "no folder above the binary is refused");
    }

    /// A binary is in an app bundle only when its Keel folder ends `<X>.app/Contents/Resources/keel`.
    #[test]
    fn an_app_bundle_is_found_only_above_contents_resources_keel() {
        let at = |p: &str| super::app_bundle(Path::new(p));
        assert_eq!(at("/Applications/Keel.app/Contents/Resources/keel/bin/keel"), Some(PathBuf::from("/Applications/Keel.app")));
        assert_eq!(at("/A b/It's.app/Contents/Resources/keel/bin/keel"), Some(PathBuf::from("/A b/It's.app")));
        for other in [
            "/usr/local/bin/keel",
            "/Users/x/.cargo/bin/keel",
            "/Applications/Keel.app/Contents/MacOS/keel",
            "/Applications/Keel/Contents/Resources/keel/bin/keel",
            "keel",
        ] {
            assert_eq!(at(other), None, "{other}");
        }
    }
}
