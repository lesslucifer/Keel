//! `keel migrate` (UC-INST-1, E-APPBUNDLE.W5): take a project an older `keel init` set up off the copies of Keel
//! it carries, now that the app's Keel folder holds them. It removes only what nobody edited - a skill file whose
//! bytes still match `.keel/skills.lock`, the lock itself (it vouches only for those copies), and the two doc hooks init merged into
//! `.claude/settings.json` - adds the CLAUDE.md import line, raises the pin when the policy's keys need it, and
//! stages the lot for one signed `keel mr commit`. It commits nothing and never touches the policy beyond `[keel]
//! requires`, the signer list, AGENTS.md, `.codex`, `.agents` or the notes.
//!
//! A project whose `.agents/skills` is Keel's link keeps its skill copies and the lock: DeepSeek Harness reads
//! them there. Only Claude's part is removed.
use crate::init::{self, LinkState, SHARED_SKILLS, SHARED_SKILLS_LINK};
use crate::{git, pin};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::path::Path;

const SETTINGS: &str = ".claude/settings.json";
const SKILLS_ROOT: &str = ".claude/skills";

/// What migrate does with each skill file `keel init` ships.
#[derive(Debug, Default, PartialEq, Eq)]
pub(crate) struct SkillPlan {
    /// rel to `.claude/skills`: the bytes are what the lock says keel wrote
    pub delete: Vec<String>,
    /// rel to `.claude/skills`: present, but edited, or not in the lock
    pub edited: Vec<String>,
}

/// `present` is each shipped path with its bytes (None: no regular file there). A copy goes only when its
/// SHA-256 equals the lock's entry; everything else present stays and is named.
pub(crate) fn plan_skills(present: &[(String, Option<Vec<u8>>)], lock: &BTreeMap<String, String>) -> SkillPlan {
    let mut plan = SkillPlan::default();
    for (path, bytes) in present {
        let Some(bytes) = bytes else { continue };
        if lock.get(path).map(String::as_str) == Some(init::hex(bytes).as_str()) {
            plan.delete.push(path.clone());
        } else {
            plan.edited.push(path.clone());
        }
    }
    plan
}

/// `settings.json` without the two hooks init merged in: their command lines are `POST_CMD` and `STOP_CMD`.
/// A group left with no hook goes, then its event, then `hooks`; every other key stays. `None` when the
/// file holds neither command; `Some(None)` when nothing is left (the file goes); `Some(Some(v))` the rest.
pub(crate) fn strip_hooks(root: &Value) -> Result<Option<Option<Value>>, &'static str> {
    let Value::Object(top) = root else { return Err("not a JSON object") };
    let Some(hooks) = top.get("hooks") else { return Ok(None) };
    let Value::Object(events) = hooks else { return Err("\"hooks\" is not an object") };
    let ours = [init::POST_CMD, init::STOP_CMD];
    let mut out = root.clone();
    let mut changed = false;
    let out_events = out["hooks"].as_object_mut().unwrap();
    for event in ["PostToolUse", "Stop"] {
        let Some(groups) = events.get(event) else { continue };
        let Value::Array(groups) = groups else { return Err("a hook event is not an array") };
        let mut kept = Vec::new();
        for g in groups {
            let Some(list) = g.get("hooks").and_then(Value::as_array) else {
                kept.push(g.clone());
                continue;
            };
            let rest: Vec<Value> = list.iter().filter(|h| !h["command"].as_str().is_some_and(|c| ours.contains(&c))).cloned().collect();
            if rest.len() == list.len() {
                kept.push(g.clone());
                continue;
            }
            changed = true;
            if !rest.is_empty() {
                let mut g = g.clone();
                g["hooks"] = Value::Array(rest);
                kept.push(g);
            }
        }
        if kept.is_empty() {
            out_events.remove(event);
        } else {
            out_events.insert(event.to_string(), Value::Array(kept));
        }
    }
    if !changed {
        return Ok(None);
    }
    if out["hooks"].as_object().is_some_and(|h| h.is_empty()) {
        out.as_object_mut().unwrap().remove("hooks");
    }
    Ok(Some(if out == json!({}) { None } else { Some(out) }))
}

/// Why migrate refuses to start, from facts read by `refusal_of`; None when it may run.
pub(crate) struct Facts {
    pub head_has_policy: bool,
    pub main_checkout: bool,
    pub dirty: Vec<String>,
}

pub(crate) fn refusal(f: &Facts) -> Option<String> {
    if !f.head_has_policy {
        return Some(
            "this is not a Keel project: HEAD has no committed .keel/config.toml\n  fix -> run keel init (a new project), or commit .keel/config.toml first"
                .into(),
        );
    }
    if !f.main_checkout {
        return Some("run it in the project's main checkout, not a linked worktree: the change is one commit on the main branch's line".into());
    }
    if !f.dirty.is_empty() {
        return Some(format!(
            "the working tree has uncommitted changes to tracked files:\n    {}\n  fix -> commit or restore them first, so the migrate diff holds only the migrate",
            f.dirty.join("\n    ")
        ));
    }
    None
}

fn facts(repo: &Path) -> Facts {
    let head_has_policy = git(repo, &["cat-file", "-e", "HEAD:.keel/config.toml"], &[]).is_ok();
    let dirs = git(repo, &["rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir"], &[]).unwrap_or_default();
    let mut it = dirs.lines();
    let main_checkout = matches!((it.next(), it.next()), (Some(a), Some(b)) if a == b);
    let dirty =
        git(repo, &["status", "--porcelain", "--untracked-files=no"], &[]).map(|s| s.lines().map(|l| l.trim().to_string()).collect()).unwrap_or_default();
    Facts { head_has_policy, main_checkout, dirty }
}

fn tracked(repo: &Path, rel: &str) -> bool {
    git(repo, &["ls-files", "--error-unmatch", "--", rel], &[]).is_ok()
}

/// Remove `rel`: `git rm` when tracked (so the deletion is staged), else the file alone.
fn remove(repo: &Path, rel: &str) -> Result<(), String> {
    if behind_link(repo, rel) {
        return Err(format!("keel migrate: {rel} lies behind a symlink; migrate never deletes through one"));
    }
    if tracked(repo, rel) {
        git(repo, &["rm", "-q", "--", rel], &[]).map(|_| ())
    } else {
        std::fs::remove_file(repo.join(rel)).map_err(|e| format!("keel migrate: remove {rel}: {e}"))
    }
}

/// Is `rel` a symlink, or does a symlink stand in its path? Migrate reads, writes and deletes only what lies in the
/// project itself, never what a link leads to: the target may be another project's file, or the owner's own.
fn behind_link(repo: &Path, rel: &str) -> bool {
    let mut p = repo.to_path_buf();
    Path::new(rel).components().any(|c| {
        p.push(c);
        p.symlink_metadata().is_ok_and(|m| m.file_type().is_symlink())
    })
}

fn read_regular(repo: &Path, rel: &str) -> Option<Vec<u8>> {
    if behind_link(repo, rel) {
        return None;
    }
    let p = repo.join(rel);
    p.symlink_metadata().ok().filter(|m| m.is_file()).and_then(|_| std::fs::read(&p).ok())
}

/// Files under a `keel-*` skill directory that Keel does not ship: reported, never touched.
fn strangers(repo: &Path) -> Vec<String> {
    let root = repo.join(SKILLS_ROOT);
    let mut out = Vec::new();
    let mut stack = vec![root.clone()];
    while let Some(d) = stack.pop() {
        let Ok(rd) = std::fs::read_dir(&d) else { continue };
        for e in rd.flatten() {
            let p = e.path();
            let rel = p.strip_prefix(&root).unwrap().to_string_lossy().into_owned();
            if e.file_type().is_ok_and(|t| t.is_dir()) {
                if d != root || rel.starts_with("keel-") {
                    stack.push(p);
                }
            } else if rel.starts_with("keel-") && !init::SKILLS.iter().any(|(s, _)| *s == rel) {
                out.push(rel);
            }
        }
    }
    out.sort();
    out
}

fn shared_with_dsh(repo: &Path) -> bool {
    matches!(init::path_state(repo, SHARED_SKILLS_LINK), LinkState::Symlink(t) if t.as_path() == Path::new(SHARED_SKILLS))
}

pub fn run(repo: &Path) -> Result<i32, String> {
    if let Some(why) = refusal(&facts(repo)) {
        eprintln!("keel migrate: refused - {why}");
        return Ok(1);
    }
    println!("keel migrate in {}", repo.display());
    let mut staged: Vec<String> = Vec::new();
    let mut changed = false;

    let pin_text = pin_text(repo)?;
    let lock_text = read_regular(repo, init::LOCK).and_then(|b| String::from_utf8(b).ok());
    let lock = lock_text.as_deref().map(init::parse_lock).unwrap_or_default();
    let present: Vec<(String, Option<Vec<u8>>)> =
        init::SKILLS.iter().map(|(p, _)| (p.to_string(), read_regular(repo, &format!("{SKILLS_ROOT}/{p}")))).collect();
    let any_copy = present.iter().any(|(_, b)| b.is_some());

    if shared_with_dsh(repo) {
        if any_copy {
            println!("  kept      {SKILLS_ROOT}/keel-* and {} (kept for DSH ({SHARED_SKILLS_LINK}): DeepSeek Harness reads these copies; only Claude's part is removed)", init::LOCK);
        }
    } else {
        let plan = plan_skills(&present, &lock);
        for rel in &plan.delete {
            let full = format!("{SKILLS_ROOT}/{rel}");
            remove(repo, &full)?;
            println!("  removed   {full}");
            staged.push(full);
            changed = true;
        }
        for rel in &plan.edited {
            let why = if lock.contains_key(rel) { "edited" } else { "not in .keel/skills.lock" };
            println!("  kept      {SKILLS_ROOT}/{rel} ({why}: kept)");
        }
        for rel in strangers(repo) {
            println!("  kept      {SKILLS_ROOT}/{rel} (not a file Keel ships: kept)");
        }
        // The lock only vouches for copies keel wrote unedited, and those are gone: an edited copy is the
        // project's own now, so the lock goes with them whatever is left.
        if lock_text.is_some() {
            remove(repo, init::LOCK)?;
            println!("  removed   {}", init::LOCK);
            staged.push(init::LOCK.to_string());
            changed = true;
        }
    }

    changed |= settings(repo, &mut staged)?;

    if crate::claude::is_link(repo) {
        println!(
            "  kept      CLAUDE.md (a symlink: its target is not migrate's to write; add the line {} to the file it points at yourself)",
            crate::claude::IMPORT_LINE
        );
    } else if crate::claude::write_claude_md(repo)? {
        println!("  wrote     CLAUDE.md (+ {})", crate::claude::IMPORT_LINE);
        staged.push("CLAUDE.md".into());
        changed = true;
    }
    changed |= raise_pin(repo, &pin_text, &mut staged)?;

    if !changed {
        println!("nothing to migrate");
        return Ok(0);
    }
    let mut add = vec!["add", "--"];
    let to_add: Vec<&str> = staged.iter().map(String::as_str).filter(|p| repo.join(p).symlink_metadata().is_ok()).collect();
    if !to_add.is_empty() {
        add.extend(to_add);
        git(repo, &add, &[])?;
    }
    println!("staged the change above; nothing is committed.\nnext: review it (git diff --cached), then the human owner signs it:\n  keel mr commit -m \"keel migrate\" --as <identity>");
    Ok(0)
}

/// Drop the two doc hooks from `.claude/settings.json`; true when the file changed or went.
fn settings(repo: &Path, staged: &mut Vec<String>) -> Result<bool, String> {
    let p = repo.join(SETTINGS);
    if behind_link(repo, SETTINGS) {
        println!("  kept      {SETTINGS} (a symlink: its target is not migrate's to write; remove Keel's two doc hooks from it yourself)");
        return Ok(false);
    }
    let Ok(text) = std::fs::read_to_string(&p) else {
        if p.symlink_metadata().is_ok() {
            println!("  kept      {SETTINGS} (not a readable file)");
        }
        return Ok(false);
    };
    let Ok(root) = serde_json::from_str::<Value>(&text) else {
        println!("  kept      {SETTINGS} (not valid JSON: the Keel hooks, if any, stay)");
        return Ok(false);
    };
    match strip_hooks(&root) {
        Err(why) => {
            println!("  kept      {SETTINGS} ({why}: the Keel hooks, if any, stay)");
            Ok(false)
        }
        Ok(None) => Ok(false),
        Ok(Some(None)) => {
            remove(repo, SETTINGS)?;
            println!("  removed   {SETTINGS} (only Keel's two doc hooks were in it)");
            staged.push(SETTINGS.into());
            Ok(true)
        }
        Ok(Some(Some(rest))) => {
            std::fs::write(&p, serde_json::to_string_pretty(&rest).unwrap() + "\n").map_err(|e| format!("keel migrate: write {SETTINGS}: {e}"))?;
            println!("  edited    {SETTINGS} (Keel's two doc hooks removed; your other entries kept)");
            staged.push(SETTINGS.into());
            Ok(true)
        }
    }
}

const POLICY: &str = ".keel/config.toml";

/// The policy's text, read and checked before anything is removed, so a policy migrate cannot raise stops it with the tree untouched.
fn pin_text(repo: &Path) -> Result<String, String> {
    if behind_link(repo, POLICY) {
        return Err(format!("keel migrate: {POLICY} is a symlink; migrate does not write through one"));
    }
    let text = std::fs::read_to_string(repo.join(POLICY)).map_err(|e| format!("keel migrate: read {POLICY}: {e}"))?;
    pin::check(&text, "in .keel/config.toml")?;
    Ok(text)
}

/// `[keel] requires` up to what the policy's keys need, never down; true when it moved.
fn raise_pin(repo: &Path, text: &str, staged: &mut Vec<String>) -> Result<bool, String> {
    let rel = POLICY;
    let Some(r) = pin::raise(text, pin::TABLE) else { return Ok(false) };
    std::fs::write(repo.join(rel), &r.text).map_err(|e| format!("keel migrate: write {rel}: {e}"))?;
    println!("  raised    {rel} ([keel] requires {}.{} -> {}.{})", r.from.0, r.from.1, r.to.0, r.to.1);
    staged.push(rel.into());
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::init::{hex, POST_CMD, STOP_CMD};

    fn hook(cmd: &str) -> Value {
        json!({"type": "command", "command": cmd})
    }

    fn ours() -> Value {
        json!({"hooks": {
            "PostToolUse": [{"matcher": "Write|Edit", "hooks": [hook(POST_CMD)]}],
            "Stop": [{"hooks": [hook(STOP_CMD)]}]
        }})
    }

    #[test]
    fn a_file_holding_only_the_two_keel_hooks_goes() {
        assert_eq!(strip_hooks(&ours()), Ok(Some(None)));
    }

    #[test]
    fn every_other_entry_of_the_settings_stays() {
        let mut v = ours();
        v["permissions"] = json!({"allow": ["Bash(ls)"]});
        v["hooks"]["PostToolUse"].as_array_mut().unwrap().push(json!({"matcher": "Bash", "hooks": [hook("echo mine")]}));
        v["hooks"]["PreToolUse"] = json!([{"hooks": [hook("guard")]}]);
        let rest = strip_hooks(&v).unwrap().unwrap().unwrap();
        assert_eq!(
            rest,
            json!({"hooks": {
                "PostToolUse": [{"matcher": "Bash", "hooks": [hook("echo mine")]}],
                "PreToolUse": [{"hooks": [hook("guard")]}]
            }, "permissions": {"allow": ["Bash(ls)"]}})
        );
    }

    #[test]
    fn a_group_that_also_holds_a_hook_of_the_projects_loses_only_keels() {
        let v = json!({"hooks": {"Stop": [{"hooks": [hook("mine"), hook(STOP_CMD)]}]}});
        assert_eq!(strip_hooks(&v), Ok(Some(Some(json!({"hooks": {"Stop": [{"hooks": [hook("mine")]}]}})))));
    }

    #[test]
    fn a_file_with_no_keel_hook_is_not_a_change() {
        assert_eq!(strip_hooks(&json!({})), Ok(None));
        assert_eq!(strip_hooks(&json!({"hooks": {"Stop": [{"hooks": [hook("mine")]}]}})), Ok(None));
        let near = json!({"hooks": {"Stop": [{"hooks": [hook(&format!("{STOP_CMD} --x"))]}]}});
        assert_eq!(strip_hooks(&near), Ok(None), "only the exact command line is Keel's");
    }

    #[test]
    fn an_oddly_shaped_file_is_refused_not_rewritten() {
        assert!(strip_hooks(&json!([1])).is_err());
        assert!(strip_hooks(&json!({"hooks": 3})).is_err());
        assert!(strip_hooks(&json!({"hooks": {"Stop": {}}})).is_err());
    }

    #[test]
    fn a_path_behind_a_symlink_is_not_the_projects_own() {
        let d = std::env::temp_dir().join(format!("keel-behind-link-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(d.join("real/sub")).unwrap();
        std::fs::write(d.join("real/sub/f"), "x").unwrap();
        std::os::unix::fs::symlink("real", d.join("via")).unwrap();
        std::os::unix::fs::symlink("real/sub/f", d.join("file-link")).unwrap();
        assert!(!behind_link(&d, "real/sub/f") && !behind_link(&d, "absent/f"));
        assert!(behind_link(&d, "via") && behind_link(&d, "via/sub/f") && behind_link(&d, "file-link"));
        assert_eq!(read_regular(&d, "real/sub/f"), Some(b"x".to_vec()));
        assert_eq!(read_regular(&d, "via/sub/f"), None);
        assert_eq!(read_regular(&d, "file-link"), None);
        assert!(remove(&d, "via/sub/f").is_err() && d.join("real/sub/f").exists());
        let _ = std::fs::remove_dir_all(&d);
    }

    fn lock(entries: &[(&str, &[u8])]) -> BTreeMap<String, String> {
        entries.iter().map(|(p, b)| (p.to_string(), hex(b))).collect()
    }

    #[test]
    fn only_a_copy_matching_the_lock_is_deleted() {
        let present = vec![
            ("a/SKILL.md".to_string(), Some(b"as written".to_vec())),
            ("b/SKILL.md".to_string(), Some(b"edited".to_vec())),
            ("c/SKILL.md".to_string(), Some(b"no entry".to_vec())),
            ("d/SKILL.md".to_string(), None),
        ];
        let l = lock(&[("a/SKILL.md", b"as written"), ("b/SKILL.md", b"as written"), ("d/SKILL.md", b"x")]);
        let plan = plan_skills(&present, &l);
        assert_eq!(plan.delete, ["a/SKILL.md"]);
        assert_eq!(plan.edited, ["b/SKILL.md", "c/SKILL.md"]);
    }

    #[test]
    fn with_no_lock_nothing_is_deleted() {
        let present = vec![("a/SKILL.md".to_string(), Some(b"x".to_vec()))];
        let plan = plan_skills(&present, &BTreeMap::new());
        assert!(plan.delete.is_empty());
        assert_eq!(plan.edited, ["a/SKILL.md"]);
    }

    #[test]
    fn the_refusals_name_what_is_wrong_and_a_clean_main_checkout_of_a_project_may_run() {
        assert!(refusal(&ok_facts()).is_none());
        assert!(refusal(&Facts { head_has_policy: false, ..ok_facts() }).unwrap().contains("not a Keel project"));
        assert!(refusal(&Facts { main_checkout: false, ..ok_facts() }).unwrap().contains("main checkout"));
        let dirty = refusal(&Facts { dirty: vec!["M a.txt".into()], ..ok_facts() }).unwrap();
        assert!(dirty.contains("M a.txt") && dirty.contains("uncommitted"), "{dirty}");
    }

    fn ok_facts() -> Facts {
        Facts { head_has_policy: true, main_checkout: true, dirty: vec![] }
    }
}
