//! `keel init` (UC-INIT-1): wire a repo of any language to Keel. Idempotent. The minimum it writes is the
//! policy, the docs folders, the ignore lines, the CLAUDE.md import line and the git hooks; `--agents-md`
//! adds AGENTS.md and `--codex-dsh` the skill copies, project router, Claude settings and Codex hooks of
//! a project whose workers are not Claude Code (E-APPBUNDLE.W5). A project-owned file
//! that exists with other bytes is kept and reported; a Keel-owned skill file (`.claude/skills/keel-*`)
//! that differs is overwritten without asking when `.keel/skills.lock` shows keel wrote those bytes,
//! otherwise only after confirmation (or with `--force`/`-f`). The skills live once, in
//! `.claude/skills`; `.agents/skills` is a relative link every other host reads, planted only
//! under a real `.agents` directory at the repo root, where a relative target resolves.
use crate::{git, hooks_install, pin, INSTALL_PAGE, KEEL_MARK};
use std::collections::BTreeMap;
use std::io::{BufRead, Write};
use std::path::{Path, PathBuf};

/// Every file under `skills/`, embedded; written to `.claude/skills/<path>` by init and to the
/// app's plugin by `keel bundle write` (W1). The completeness test (tests/suite/init.rs) fails when
/// a file under skills/ is missing here.
pub(crate) const SKILLS: &[(&str, &str)] = &[
    ("keel-workflow/SKILL.md", include_str!("../skills/keel-workflow/SKILL.md")),
    ("keel-plan/SKILL.md", include_str!("../skills/keel-plan/SKILL.md")),
    ("keel-code-review/SKILL.md", include_str!("../skills/keel-code-review/SKILL.md")),
    ("keel-code-review/rubric.md", include_str!("../skills/keel-code-review/rubric.md")),
    ("keel-distill/SKILL.md", include_str!("../skills/keel-distill/SKILL.md")),
    ("keel-write/SKILL.md", include_str!("../skills/keel-write/SKILL.md")),
    ("keel-write/references/example.html", include_str!("../skills/keel-write/references/example.html")),
    ("keel-write/references/example.yaml", include_str!("../skills/keel-write/references/example.yaml")),
    ("keel-router/SKILL.md", include_str!("../skills/keel-router/SKILL.md")),
    ("keel-router/references/brief-skeleton.md", include_str!("../skills/keel-router/references/brief-skeleton.md")),
    ("keel-router/references/checklists.md", include_str!("../skills/keel-router/references/checklists.md")),
    ("keel-router/references/commands.md", include_str!("../skills/keel-router/references/commands.md")),
    ("keel-router/references/lessons.md", include_str!("../skills/keel-router/references/lessons.md")),
    ("keel-router/references/messages.md", include_str!("../skills/keel-router/references/messages.md")),
    ("keel-router/references/worker-ops.md", include_str!("../skills/keel-router/references/worker-ops.md")),
    ("keel-router/references/project-router-template.md", include_str!("../skills/keel-router/references/project-router-template.md")),
    ("keel-router/references/review-checklists.md", include_str!("../skills/keel-router/references/review-checklists.md")),
];

/// The one shared skill root: a link relative to `.agents/`, so a checkout in another worktree still
/// resolves it (E-DSH.W1).
pub(crate) const SHARED_SKILLS: &str = "../.claude/skills";
pub(crate) const SHARED_SKILLS_LINK: &str = ".agents/skills";

/// What is at `.agents/skills`, read without following it: fabricated input for `shared_root`.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum LinkState {
    Missing,
    Symlink(PathBuf),
    Unreadable,
    RealDir,
    RealFile,
}

/// What to do about the shared root: create it, it is already the link, or keep what is there.
#[derive(Debug, PartialEq, Eq)]
enum SharedRoot {
    Create,
    Shared,
    Keep(String),
}

/// Only exactly the relative link is the shared root: anything else is a project's own root, kept.
fn shared_root(state: LinkState) -> SharedRoot {
    match state {
        LinkState::Missing => SharedRoot::Create,
        LinkState::Symlink(t) if t.as_path() == Path::new(SHARED_SKILLS) => SharedRoot::Shared,
        LinkState::Symlink(t) => SharedRoot::Keep(format!("-> {}; not the shared root", t.display())),
        LinkState::Unreadable => SharedRoot::Keep("an unreadable link; not the shared root".into()),
        LinkState::RealDir => SharedRoot::Keep("a real directory; not the shared root".into()),
        LinkState::RealFile => SharedRoot::Keep("a real file; not the shared root".into()),
    }
}

/// What is at `rel`, read without following it: fabricated input for `shared_root` and `agents_dir`.
pub(crate) fn path_state(repo: &Path, rel: &str) -> LinkState {
    let p = repo.join(rel);
    if let Ok(target) = std::fs::read_link(&p) {
        return LinkState::Symlink(target);
    }
    match p.symlink_metadata() {
        Err(_) => LinkState::Missing,
        Ok(m) if m.is_dir() => LinkState::RealDir,
        Ok(m) if m.file_type().is_symlink() => LinkState::Unreadable,
        Ok(_) => LinkState::RealFile,
    }
}

fn link_state(repo: &Path) -> LinkState {
    path_state(repo, SHARED_SKILLS_LINK)
}

/// What to do about `.agents`, the directory that must hold the relative link.
#[derive(Debug, PartialEq, Eq)]
enum AgentsDir {
    Real,
    Create,
    Keep(String),
}

/// The link is relative, so it resolves only from a real `.agents` at the repo root: a symlink or a
/// file there is kept as found, never followed and never overwritten (E-DSH.W1).
fn agents_dir(state: LinkState) -> AgentsDir {
    match state {
        LinkState::Missing => AgentsDir::Create,
        LinkState::RealDir => AgentsDir::Real,
        LinkState::Symlink(t) => AgentsDir::Keep(format!(
            ".agents is a symlink -> {}; the relative skills target resolves only from a real .agents directory - replace it and re-run `keel init`",
            t.display()
        )),
        LinkState::Unreadable => AgentsDir::Keep(
            ".agents is an unreadable link; the relative skills target resolves only from a real .agents directory - replace it and re-run `keel init`".into(),
        ),
        LinkState::RealFile => AgentsDir::Keep(
            ".agents is a regular file; the relative skills target resolves only from a real .agents directory - remove it and re-run `keel init`".into(),
        ),
    }
}

/// Plant the shared root once. Idempotent, and it never replaces a real directory or another link;
/// with no real `.agents` it plants nothing at all, because a relative link there would dangle.
fn shared_skills(repo: &Path) -> Result<(), String> {
    match agents_dir(path_state(repo, ".agents")) {
        AgentsDir::Real => {}
        AgentsDir::Create => std::fs::create_dir_all(repo.join(".agents")).map_err(|e| format!("keel: mkdir .agents: {e}"))?,
        AgentsDir::Keep(why) => {
            println!("  kept      {SHARED_SKILLS_LINK} ({why})");
            return Ok(());
        }
    }
    match shared_root(link_state(repo)) {
        SharedRoot::Shared => println!("  unchanged {SHARED_SKILLS_LINK} (-> {SHARED_SKILLS})"),
        SharedRoot::Create => {
            std::os::unix::fs::symlink(SHARED_SKILLS, repo.join(SHARED_SKILLS_LINK)).map_err(|e| format!("keel: link {SHARED_SKILLS_LINK}: {e}"))?;
            println!("  created   {SHARED_SKILLS_LINK} (-> {SHARED_SKILLS})");
        }
        SharedRoot::Keep(why) => {
            println!("  kept      {SHARED_SKILLS_LINK} ({why}; remove it and re-run `keel init` to take the shared root)")
        }
    }
    Ok(())
}

pub(crate) const POST_CMD: &str = r##"f="$(git rev-parse --git-common-dir 2>/dev/null)/keel-hooks/verify-doc-post"; [ -f "$f" ] || exit 0; sh "$f""##;
pub(crate) const STOP_CMD: &str = r##"f="$(git rev-parse --git-common-dir 2>/dev/null)/keel-hooks/verify-doc-stop"; [ -f "$f" ] || exit 0; sh "$f""##;

const CONFIG: &str = include_str!("../templates/config.toml");
const AGENTS: &str = include_str!("../templates/AGENTS.md");
const CODEX_HOOKS: &str = include_str!("../templates/codex-hooks.json");
const PROJECT_ROUTER: &str = include_str!("../skills/keel-router/references/project-router-template.md");

/// check commands by the first manifest found; else a command that fails until configured.
fn check_for(repo: &Path) -> (&'static str, &'static str) {
    let has = |f: &str| repo.join(f).exists();
    if has("Cargo.toml") {
        ("cargo clippy --all-targets -- -D warnings", "cargo test")
    } else if has("pyproject.toml") || has("setup.py") || has("requirements.txt") {
        ("ruff check .", "pytest -q")
    } else if has("package.json") {
        ("npm run lint", "npm test")
    } else if has("go.mod") {
        ("go vet ./...", "go test ./...")
    } else {
        ("echo 'keel: set check.lint in .keel/config.toml' >&2; exit 1", "echo 'keel: set check.test in .keel/config.toml' >&2; exit 1")
    }
}

fn config(repo: &Path) -> String {
    let (lint, test) = check_for(repo);
    let has_branch = |b: &str| git(repo, &["rev-parse", "--verify", "-q", &format!("refs/heads/{b}")], &[]).is_ok();
    let main = if has_branch("master") && !has_branch("main") { "master" } else { "main" };
    // Debug-quoting gives a valid TOML basic string for these ASCII values.
    let body = CONFIG.replace("{{LINT}}", &format!("{lint:?}")).replace("{{TEST}}", &format!("{test:?}")).replace("{{MAIN}}", &format!("{main:?}"));
    let unpinned = body.replace("{{REQUIRES}}", "\"0.1\"");
    let (need, _) = pin::needed(&unpinned, pin::TABLE);
    body.replace("{{REQUIRES}}", &format!("\"{}.{}\"", need.0, need.1))
}

fn write(repo: &Path, rel: &str, body: &str) -> Result<(), String> {
    let p = repo.join(rel);
    match std::fs::read_to_string(&p) {
        Ok(cur) if cur == body => println!("  unchanged {rel}"),
        Ok(_) => println!("  kept      {rel} (differs from the default; not overwritten - delete it to take the default)"),
        Err(_) if p.symlink_metadata().is_ok() => println!("  kept      {rel} (exists but is not a readable file)"),
        Err(_) => {
            std::fs::create_dir_all(p.parent().unwrap()).map_err(|e| format!("keel: mkdir for {rel}: {e}"))?;
            std::fs::write(&p, body).map_err(|e| format!("keel: write {rel}: {e}"))?;
            println!("  created   {rel}");
        }
    }
    Ok(())
}

/// Append `line` to .gitignore unless present - additive, never rewrites the file.
fn ignore(repo: &Path, line: &str) -> Result<(), String> {
    let line = line.trim();
    let p = repo.join(".gitignore");
    let mut body = std::fs::read_to_string(&p).unwrap_or_default();
    if body.lines().any(|l| l.trim() == line) {
        println!("  unchanged .gitignore ({line})");
        return Ok(());
    }
    if !body.is_empty() && !body.ends_with('\n') {
        body.push('\n');
    }
    std::fs::write(&p, format!("{body}{line}\n")).map_err(|e| format!("keel: write .gitignore: {e}"))?;
    println!("  appended  .gitignore ({line})");
    Ok(())
}

/// y/yes -> true; n, empty, EOF -> false; anything else is re-asked once, then false.
fn confirm(input: &mut impl BufRead, out: &mut impl Write, prompt: &str) -> bool {
    for _ in 0..2 {
        let _ = write!(out, "{prompt} [y/N] ");
        let _ = out.flush();
        let mut line = String::new();
        if input.read_line(&mut line).unwrap_or(0) == 0 {
            let _ = writeln!(out);
            return false;
        }
        match line.trim().to_lowercase().as_str() {
            "y" | "yes" => return true,
            "" | "n" | "no" => return false,
            _ => {}
        }
    }
    false
}

/// Recoverability note for the prompt: committed and clean, or uncommitted changes that would be lost.
fn git_note(repo: &Path, rel: &str) -> &'static str {
    let tracked = git(repo, &["ls-files", "--error-unmatch", "--", rel], &[]).is_ok();
    let clean = git(repo, &["status", "--porcelain", "--", rel], &[]).is_ok_and(|s| s.trim().is_empty());
    match (tracked, clean) {
        (true, true) => " (committed - recoverable with git checkout)",
        (_, false) | (false, _) => " (UNCOMMITTED changes will be lost)",
    }
}

pub(crate) const LOCK: &str = ".keel/skills.lock";
const LOCK_HEADER: &str =
    "# keel init: the SHA-256 of each keel skill file as init last wrote it (shasum -a 256 form). A file still matching is upgraded without asking.\n";

pub(crate) fn hex(bytes: &[u8]) -> String {
    crate::notes::sha256(bytes).trim_start_matches("sha256:").to_string()
}

/// `<64 hex>  <path>` lines, path relative to .claude/skills; anything else is ignored (that file then asks).
pub(crate) fn parse_lock(text: &str) -> BTreeMap<String, String> {
    text.lines()
        .filter_map(|l| l.split_once("  "))
        .filter(|(h, _)| h.len() == 64 && h.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)))
        .map(|(h, p)| (p.to_string(), h.to_string()))
        .collect()
}

/// Shipped skills only, in SKILLS order.
fn format_lock(lock: &BTreeMap<String, String>) -> String {
    SKILLS.iter().filter_map(|(p, _)| lock.get(*p).map(|h| format!("{h}  {p}\n"))).fold(LOCK_HEADER.to_string(), |acc, l| acc + &l)
}

#[derive(Debug, PartialEq)]
enum SkillAction {
    Create,
    Unchanged,
    /// differs, but its bytes are what keel last wrote: never edited (B7, DEC-3 amended)
    Upgrade,
    Ask,
}

fn skill_action(current: Option<&[u8]>, build: &[u8], locked: Option<&str>) -> SkillAction {
    match current {
        None => SkillAction::Create,
        Some(c) if c == build => SkillAction::Unchanged,
        Some(c) if locked == Some(hex(c).as_str()) => SkillAction::Upgrade,
        Some(_) => SkillAction::Ask,
    }
}

/// What is at `.keel/skills.lock`, read without following it: a symlink is never followed (a write
/// would land on its target, wherever that is), and anything that is not a readable file is kept.
enum LockState {
    Absent,
    Readable(String),
    Kept(&'static str),
}

fn lock_state(repo: &Path) -> LockState {
    match std::fs::symlink_metadata(repo.join(LOCK)) {
        Err(_) => LockState::Absent,
        Ok(meta) if meta.file_type().is_symlink() => LockState::Kept("a symlink; init never reads or writes through it"),
        Ok(_) => match std::fs::read_to_string(repo.join(LOCK)) {
            Ok(text) => LockState::Readable(text),
            Err(_) => LockState::Kept("exists but is not a readable file"),
        },
    }
}

/// Write the lock, or report it and keep its bytes: a lock init cannot write must never stop init
/// half-wired, exactly as a lock init cannot read does not. The bytes go to a temporary file and a
/// rename, and a lock that cannot be opened for writing is refused first, so a failed write leaves
/// the old lock whole - `kept` is true, never a truncated file wearing the word (E-SEED3 review
/// round 1 nit: W5's cr note recorded this as fixed and it never landed; that note is bound to its
/// tip and stays as written, this is the correction).
fn write_lock(repo: &Path, body: &str, verb: &str, out: &mut impl Write) {
    let path = repo.join(LOCK);
    let tmp = repo.join(format!("{LOCK}.tmp"));
    let writable = match std::fs::OpenOptions::new().write(true).open(&path) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        other => other.map(|_| ()),
    };
    let written =
        writable.and_then(|_| std::fs::create_dir_all(repo.join(".keel"))).and_then(|_| std::fs::write(&tmp, body)).and_then(|_| std::fs::rename(&tmp, &path));
    match written {
        Ok(()) => writeln!(out, "  {verb} {LOCK}").ok(),
        Err(e) => {
            let _ = std::fs::remove_file(&tmp);
            writeln!(out, "  kept      {LOCK} (not writable: {e}; the skills are written, init carries on)").ok()
        }
    };
}

/// Write the embedded skills. Missing -> create; equal -> unchanged; differs -> upgrade when the lock
/// says keel wrote these bytes, else ask (or `force`). The lock is written when a skill was written or
/// it exists, so a tree whose skills all match and that has no lock (Keel's own) stays untouched.
fn skills(repo: &Path, force: bool, input: &mut impl BufRead, out: &mut impl Write) -> Result<(), String> {
    let state = lock_state(repo);
    let old = match &state {
        LockState::Readable(text) => parse_lock(text),
        _ => BTreeMap::new(),
    };
    let mut lock = old.clone();
    let mut wrote = false;
    for (path, body) in SKILLS {
        let rel = format!(".claude/skills/{path}");
        let p = repo.join(&rel);
        let current = std::fs::read(&p).ok();
        if current.is_none() && p.symlink_metadata().is_ok() {
            writeln!(out, "  kept      {rel} (exists but is not a readable file)").ok();
            continue;
        }
        let go = match skill_action(current.as_deref(), body.as_bytes(), old.get(*path).map(String::as_str)) {
            SkillAction::Unchanged => {
                writeln!(out, "  unchanged {rel}").ok();
                lock.insert(path.to_string(), hex(body.as_bytes()));
                continue;
            }
            SkillAction::Create => {
                std::fs::create_dir_all(p.parent().unwrap()).map_err(|e| format!("keel: mkdir for {rel}: {e}"))?;
                std::fs::write(&p, body).map_err(|e| format!("keel: write {rel}: {e}"))?;
                writeln!(out, "  created   {rel}").ok();
                lock.insert(path.to_string(), hex(body.as_bytes()));
                wrote = true;
                continue;
            }
            SkillAction::Upgrade => Some(" (unedited since keel last wrote it)"),
            SkillAction::Ask if force => Some(""),
            SkillAction::Ask => {
                writeln!(
                    out,
                    "{rel} differs from this keel build ({}).\nLocal edits or an older Keel version - keel cannot tell which.",
                    env!("CARGO_PKG_VERSION")
                )
                .ok();
                confirm(input, out, &format!("Overwrite with this build's version?{}  (-f overwrites without asking)", git_note(repo, &rel))).then_some("")
            }
        };
        match go {
            Some(why) => {
                std::fs::write(&p, body).map_err(|e| format!("keel: write {rel}: {e}"))?;
                writeln!(out, "  updated   {rel}{why}").ok();
                lock.insert(path.to_string(), hex(body.as_bytes()));
                wrote = true;
            }
            None => {
                writeln!(out, "  differs   {rel} (kept; re-run `keel init` and answer y, or pass -f, to take this build's version)").ok();
            }
        }
    }
    let body = format_lock(&lock);
    match &state {
        LockState::Kept(why) => {
            writeln!(out, "  kept      {LOCK} ({why}; every differing skill file asks)").ok();
        }
        LockState::Readable(text) if *text == body => {
            writeln!(out, "  unchanged {LOCK}").ok();
        }
        LockState::Absent if !wrote => {}
        LockState::Readable(_) => write_lock(repo, &body, "updated  ", out),
        LockState::Absent => write_lock(repo, &body, "created  ", out),
    }
    // never delete: report files in a keel-* dir that this build does not ship
    let mut stack = vec![repo.join(".claude/skills")];
    while let Some(d) = stack.pop() {
        let Ok(rd) = std::fs::read_dir(&d) else { continue };
        for e in rd.flatten() {
            let p = e.path();
            let rel = p.strip_prefix(repo.join(".claude/skills")).unwrap().to_string_lossy().into_owned();
            if p.is_dir() {
                if d != repo.join(".claude/skills") || rel.starts_with("keel-") {
                    stack.push(p);
                }
            } else if rel.starts_with("keel-") && !SKILLS.iter().any(|(s, _)| *s == rel) {
                writeln!(out, "  extra     .claude/skills/{rel} (not in this keel build; left in place)").ok();
            }
        }
    }
    Ok(())
}

/// Merge the two Keel harness hooks into .claude/settings.json. Never overwrites: absent -> create,
/// invalid or oddly shaped -> leave untouched and print the entries, present -> add only what is missing.
fn settings(repo: &Path) -> Result<(), String> {
    use serde_json::{json, Value};
    const REL: &str = ".claude/settings.json";
    let p = repo.join(REL);
    let entries = [("PostToolUse", Some("Write|Edit"), POST_CMD), ("Stop", None, STOP_CMD)];
    let by_hand = |why: &str| {
        println!("  kept      {REL} ({why} - add the Keel hooks by hand: PostToolUse matcher \"Write|Edit\" -> {POST_CMD} ; Stop -> {STOP_CMD})");
        Ok(())
    };
    let mut root: Value = match std::fs::read_to_string(&p) {
        Ok(t) => match serde_json::from_str(&t) {
            Ok(v @ Value::Object(_)) => v,
            _ => return by_hand("not valid JSON"),
        },
        Err(_) if p.symlink_metadata().is_ok() => return by_hand("not a readable file"),
        Err(_) => json!({}),
    };
    let existed = p.exists();
    let hooks = root.as_object_mut().unwrap().entry("hooks").or_insert_with(|| json!({}));
    let Some(hooks) = hooks.as_object_mut() else { return by_hand("\"hooks\" is not an object") };
    let mut added = 0;
    for (event, matcher, cmd) in entries {
        let Some(groups) = hooks.entry(event).or_insert_with(|| json!([])).as_array_mut() else {
            return by_hand(&format!("\"hooks.{event}\" is not an array"));
        };
        let present = groups.iter().any(|g| g["hooks"].as_array().is_some_and(|hs| hs.iter().any(|h| h["command"].as_str() == Some(cmd))));
        if !present {
            let hook = json!([{"type": "command", "command": cmd}]);
            let g = match matcher {
                Some(m) => json!({"matcher": m, "hooks": hook}),
                None => json!({"hooks": hook}),
            };
            groups.push(g);
            added += 1;
        }
    }
    if added == 0 {
        println!("  unchanged {REL}");
        return Ok(());
    }
    std::fs::create_dir_all(p.parent().unwrap()).map_err(|e| format!("keel: mkdir .claude: {e}"))?;
    let body = serde_json::to_string_pretty(&root).unwrap() + "\n";
    std::fs::write(&p, body).map_err(|e| format!("keel: write {REL}: {e}"))?;
    println!("  {} {REL}", if existed { "merged   " } else { "created  " });
    Ok(())
}

/// `[paths] worktrees` from the config just written (or the user's own); default `.claude/worktrees/`.
fn worktrees_dir(repo: &Path) -> String {
    std::fs::read_to_string(repo.join(".keel/config.toml"))
        .ok()
        .and_then(|t| t.parse::<toml::Value>().ok())
        .and_then(|v| v.get("paths")?.get("worktrees")?.as_str().map(String::from))
        .unwrap_or_else(|| ".claude/worktrees/".into())
}

/// What `keel init` writes beyond the minimum (E-APPBUNDLE.W5). The minimum is the policy, the docs folders, the
/// ignore lines, the CLAUDE.md import line and Keel's git hooks: the skills, the project router and the Claude
/// settings come from the app's Keel folder, so a project carries none of them.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Opts {
    pub force: bool,
    pub agents_md: bool,
    pub codex_dsh: bool,
}

impl Opts {
    /// `keel init`'s flags; `None` for a word it does not know.
    pub fn parse(flags: &[&str]) -> Option<Opts> {
        let mut o = Opts::default();
        for f in flags {
            match *f {
                "--force" | "-f" => o.force = true,
                "--agents-md" => o.agents_md = true,
                "--codex-dsh" => o.codex_dsh = true,
                _ => return None,
            }
        }
        Some(o)
    }

    fn writes_agents_md(self) -> bool {
        self.agents_md || self.codex_dsh
    }
}

pub fn run(repo: &Path, opts: Opts) -> Result<i32, String> {
    println!("keel init in {}", repo.display());
    write(repo, ".keel/config.toml", &config(repo))?;
    if opts.writes_agents_md() {
        write(repo, "AGENTS.md", AGENTS)?;
    }
    if opts.codex_dsh {
        skills(repo, opts.force, &mut std::io::stdin().lock(), &mut std::io::stdout())?;
        write(repo, ".claude/skills/project-router/SKILL.md", PROJECT_ROUTER)?;
        shared_skills(repo)?;
        settings(repo)?;
        write(repo, ".codex/hooks.json", CODEX_HOOKS)?;
    }
    for d in ["docs/use-cases", "docs/decisions", "docs/work"] {
        std::fs::create_dir_all(repo.join(d)).map_err(|e| format!("keel: mkdir {d}: {e}"))?;
    }
    ignore(repo, "docs/.archive/")?;
    ignore(repo, &worktrees_dir(repo))?;
    // E-APPBUNDLE.W3: one import line so a hand-run claude reads Keel's index from the app; nothing else of CLAUDE.md moves.
    let claude_md_before = std::fs::read_to_string(repo.join("CLAUDE.md")).ok();
    if crate::claude::is_link(repo) {
        println!(
            "  kept      CLAUDE.md (a symlink: its target is not init's to write; add the line {} to the file it points at yourself)",
            crate::claude::IMPORT_LINE
        );
    } else if crate::claude::write_claude_md(repo)? {
        println!("  wrote     CLAUDE.md (+ {})", crate::claude::IMPORT_LINE);
    } else {
        println!("  unchanged CLAUDE.md (already imports {})", crate::claude::IMPORT_LINE);
    }
    // -f overwrites skills only: replacing another tool's hooks is its own explicit act.
    let code = hooks_install(repo, false)?;
    if code != 0 {
        eprintln!("keel init: the files above are written; Keel's hooks are NOT installed, so nothing is gated yet");
        return Ok(code);
    }

    // A CLAUDE.md that was already there and never pulls AGENTS.md in hides AGENTS.md from Claude Code.
    // (init only appends to it, so the file as it was says whether it pulled AGENTS.md in.)
    if claude_md_before.is_some_and(|t| !imports_agents(&t)) && repo.join("AGENTS.md").exists() {
        println!("warning: CLAUDE.md exists - Claude Code reads it instead of AGENTS.md; merge the two or add a line `@AGENTS.md` to CLAUDE.md");
    }
    match keel_on_path() {
        None => println!("warning: keel is not on PATH - the hooks call it; install: cargo install --git https://github.com/lesslucifer/Keel, or prebuilt binaries, npm and Homebrew: {INSTALL_PAGE}"),
        Some((path, version)) if !is_keel(&version) => println!(
            "warning: {path} is not Keel (its `keel --version` lacks \"{KEEL_MARK}\") - another program is named keel, e.g. keel.so, or a Keel older than 2026-11-10 (upgrade it); the git hooks refuse to run it. Put Keel first on PATH: {INSTALL_PAGE}"
        ),
        Some(_) => {}
    }
    println!("{}", next_steps(opts, repo.join("AGENTS.md").exists()));
    Ok(0)
}

/// Does CLAUDE.md pull AGENTS.md in: a line that is `@AGENTS.md`, trimmed.
fn imports_agents(claude_md: &str) -> bool {
    claude_md.lines().any(|l| l.trim() == "@AGENTS.md")
}

fn is_keel(version_out: &str) -> bool {
    version_out.lines().any(|l| l.starts_with(KEEL_MARK))
}

/// The `keel` the hooks would run, as (path, `keel --version` stdout); None when none is on PATH.
fn keel_on_path() -> Option<(String, String)> {
    let sh = |script: &str| crate::no_git_env(std::process::Command::new("sh"), false).args(["-c", script]).stdin(std::process::Stdio::null()).output().ok();
    let path = sh("command -v keel").filter(|o| o.status.success())?;
    let version = sh("keel --version 2>/dev/null").map(|o| String::from_utf8_lossy(&o.stdout).into_owned()).unwrap_or_default();
    Some((String::from_utf8_lossy(&path.stdout).trim().to_string(), version))
}

/// The hand-off, naming only what init wrote. The signer comes before the first commit, so the policy lands
/// on main with its roster (DEC-47); `.agents` rides the first commit with the rest: the shared skill root
/// is project state too.
fn next_steps(opts: Opts, has_agents_md: bool) -> String {
    let review = match (opts.codex_dsh, has_agents_md) {
        (true, _) => "review .keel/config.toml (check commands, code_paths) and AGENTS.md; fill in .claude/skills/project-router/SKILL.md",
        (false, true) => "review .keel/config.toml (check commands, code_paths) and AGENTS.md",
        (false, false) => "review .keel/config.toml (check commands, code_paths)",
    };
    let mut add = vec![".keel"];
    if has_agents_md {
        add.push("AGENTS.md");
    }
    add.push("CLAUDE.md");
    if opts.codex_dsh {
        add.extend([".claude/skills", ".claude/settings.json", ".codex", ".agents"]);
    }
    add.push(".gitignore");
    let mut out = format!(
        "next:\n  1. {review}\n  \
         2. the human owner registers as signer (never an agent): keel mr setup --as <identity> [--key ~/.ssh/<key>]\n  \
         3. land the policy and the roster (.keel/mr-allowed) on main once, before any gated merge (main is merge-only from now on):\n     \
         git add {} && git commit --no-verify -m \"keel init\"",
        add.join(" ")
    );
    if opts.codex_dsh {
        out.push_str(
            "\n  4. DeepSeek Harness reads the same skills through .agents/skills; a plugin lives in the DSH profile, never in the project - install the three:\n       \
             dsh plugin --profile <name> add <path>/dsh-auto-review\n       \
             dsh plugin --profile <name> add <path>/dsh-worker-workspace\n       \
             dsh plugin --profile <name> add <path>/dsh-doc-gate",
        );
    }
    out
}

#[cfg(test)]
mod tests {
    use super::{
        agents_dir, confirm, format_lock, hex, is_keel, parse_lock, shared_root, skill_action, AgentsDir, LinkState, Opts, SharedRoot, SkillAction, SKILLS,
    };
    use crate::KEEL_MARK;
    use std::io::Cursor;
    use std::path::PathBuf;

    #[test]
    fn claude_md_pulls_agents_md_in_only_by_a_line_of_its_own() {
        assert!(super::imports_agents("# x\n@AGENTS.md\n"));
        assert!(super::imports_agents("  @AGENTS.md  "));
        assert!(!super::imports_agents("see @AGENTS.md here\n"));
        assert!(!super::imports_agents(""));
    }

    #[test]
    fn the_written_policy_pins_the_keel_its_own_keys_need() {
        let d = tempfile::TempDir::new().unwrap();
        let text = super::config(d.path());
        assert!(!text.contains("{{"), "{text}");
        let doc: toml::Table = text.parse().expect("the written policy parses");
        assert_eq!(doc["keel"]["requires"].as_str(), Some("0.2"));
        assert_eq!(crate::pin::needed(&text, crate::pin::TABLE).0, (0, 2));
        assert!(toml::from_str::<crate::Config>(&text).is_ok());
        assert_eq!(crate::pin::raise(&text, crate::pin::TABLE).map(|r| r.text), None, "already pinned right");
    }

    fn ask(input: &str) -> bool {
        confirm(&mut Cursor::new(input.to_string()), &mut Vec::new(), "q?")
    }

    fn kept(state: LinkState) -> String {
        match shared_root(state) {
            SharedRoot::Keep(why) => why,
            other => panic!("expected kept, got {other:?}"),
        }
    }

    #[test]
    fn the_shared_root_is_created_once_and_kept_when_it_is_not_the_relative_link() {
        assert_eq!(shared_root(LinkState::Missing), SharedRoot::Create);
        assert_eq!(shared_root(LinkState::Symlink(PathBuf::from("../.claude/skills"))), SharedRoot::Shared);
        for elsewhere in ["../skills", ".claude/skills", "/abs/.claude/skills"] {
            let why = kept(LinkState::Symlink(PathBuf::from(elsewhere)));
            assert!(why.contains(elsewhere), "the report names the link's target: {why}");
        }
        assert!(kept(LinkState::RealDir).contains("directory"), "a real directory is reported as one");
        assert!(kept(LinkState::RealFile).contains("file"), "a real file is reported as one");
        assert!(kept(LinkState::Unreadable).contains("link"), "an unreadable link is reported as one");
    }

    fn kept_dir(state: LinkState) -> String {
        match agents_dir(state) {
            AgentsDir::Keep(why) => why,
            other => panic!("expected kept, got {other:?}"),
        }
    }

    #[test]
    fn the_skill_link_is_planted_only_under_a_real_agents_directory() {
        assert_eq!(agents_dir(LinkState::Missing), AgentsDir::Create);
        assert_eq!(agents_dir(LinkState::RealDir), AgentsDir::Real);
        for (state, found) in
            [(LinkState::Symlink(PathBuf::from("../shared")), "../shared"), (LinkState::RealFile, "regular file"), (LinkState::Unreadable, "unreadable link")]
        {
            let why = kept_dir(state);
            assert!(why.contains(found), "the report names what was found at .agents: {why}");
            assert!(why.contains("real .agents directory"), "the report says what a relative target needs: {why}");
            assert!(why.contains("keel init"), "the report says how to take the shared root: {why}");
        }
    }

    const FULL: Opts = Opts { force: false, agents_md: false, codex_dsh: true };

    #[test]
    fn the_hand_off_installs_the_three_dsh_profile_plugins() {
        let steps = super::next_steps(FULL, true);
        for plugin in ["dsh-auto-review", "dsh-worker-workspace", "dsh-doc-gate"] {
            let line = format!("dsh plugin --profile <name> add <path>/{plugin}");
            assert!(steps.contains(&line), "the hand-off misses {line:?}");
        }
        assert!(steps.contains("a plugin lives in the DSH profile, never in the project"), "{steps}");
        assert!(steps.contains(".agents/skills"), "{steps}");
        assert!(steps.contains(".agents .gitignore"), "the shared root rides the first commit: {steps}");
    }

    #[test]
    fn the_next_steps_register_the_signer_before_the_one_time_first_commit() {
        for steps in [super::next_steps(FULL, true), super::next_steps(Opts::default(), false)] {
            let setup = steps.find("keel mr setup").unwrap();
            let first = steps.find("git commit --no-verify").unwrap();
            assert!(setup < first, "{steps}");
            assert!(steps.contains("git add .keel "), "the roster under .keel/ rides the first commit");
        }
    }

    #[test]
    fn the_minimal_hand_off_names_only_the_files_it_wrote() {
        let steps = super::next_steps(Opts::default(), false);
        assert!(steps.contains("git add .keel CLAUDE.md .gitignore && git commit"), "{steps}");
        for gone in ["AGENTS.md", ".claude", ".codex", ".agents", "dsh plugin", "project-router"] {
            assert!(!steps.contains(gone), "a minimal init wrote no {gone}: {steps}");
        }
        let with_agents = super::next_steps(Opts { agents_md: true, ..Opts::default() }, true);
        assert!(with_agents.contains("git add .keel AGENTS.md CLAUDE.md .gitignore"), "{with_agents}");
        assert!(!with_agents.contains(".claude/skills"), "{with_agents}");
    }

    #[test]
    fn the_flags_are_force_agents_md_and_codex_dsh_and_nothing_else() {
        assert_eq!(Opts::parse(&[]), Some(Opts::default()));
        assert_eq!(Opts::parse(&["-f"]), Some(Opts { force: true, ..Opts::default() }));
        assert_eq!(Opts::parse(&["--force", "--agents-md"]), Some(Opts { force: true, agents_md: true, codex_dsh: false }));
        assert_eq!(Opts::parse(&["--codex-dsh", "-f"]), Some(Opts { force: true, agents_md: false, codex_dsh: true }));
        assert!(Opts::parse(&["--yes"]).is_none() && Opts::parse(&["--agents-md", "--bogus"]).is_none());
    }

    #[test]
    fn agents_md_comes_with_agents_md_or_codex_dsh_only() {
        assert!(!Opts::default().writes_agents_md());
        assert!(Opts { agents_md: true, ..Opts::default() }.writes_agents_md());
        assert!(FULL.writes_agents_md());
    }

    /// E-DOCSPLIT.W4: the embedded list names each path once, and ships keel-write's example as a
    /// pair - its data file a ready epic plan whose page is the shipped example.html.
    #[test]
    fn the_skills_name_each_path_once_and_ship_the_example_pair() {
        let mut seen = std::collections::HashSet::new();
        for (p, _) in SKILLS {
            assert!(seen.insert(*p), "{p} is listed twice");
        }
        let file = |p: &str| SKILLS.iter().find(|(s, _)| *s == p).map(|(_, b)| *b).unwrap_or_else(|| panic!("{p} is not embedded"));
        file("keel-write/references/example.html");
        let docs = yaml_rust2::YamlLoader::load_from_str(file("keel-write/references/example.yaml")).expect("the example data file is no YAML");
        let [data] = docs.as_slice() else { panic!("the example data file holds {} documents", docs.len()) };
        assert_eq!(data["artifact"].as_str(), Some("epic-plan"));
        assert_eq!(data["status"].as_str(), Some("ready"));
        assert_eq!(data["page"].as_str(), Some("example.html"));
    }

    #[test]
    fn the_lock_round_trips_shipped_paths_in_order_and_ignores_the_rest() {
        let (a, b) = (SKILLS[0].0, SKILLS[1].0);
        let lock = [(b.to_string(), hex(b"b")), (a.to_string(), hex(b"a")), ("gone/SKILL.md".to_string(), hex(b"x"))].into_iter().collect();
        let text = format_lock(&lock);
        let lines: Vec<&str> = text.lines().filter(|l| !l.starts_with('#')).collect();
        assert_eq!(lines, [format!("{}  {a}", hex(b"a")), format!("{}  {b}", hex(b"b"))], "{text}");
        let back = parse_lock(&text);
        assert_eq!(back.len(), 2);
        assert_eq!(back[a], hex(b"a"));
        let junk = parse_lock("# c\nnot a line\nABCD  x\n0123  short\nzz{}  y\n");
        assert!(junk.is_empty(), "{junk:?}");
    }

    #[test]
    fn hex_is_shasum_256_lowercase() {
        assert_eq!(hex(b"abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    }

    #[test]
    fn a_differing_file_upgrades_silently_only_when_its_bytes_are_what_the_lock_recorded() {
        let (build, old) = (b"new".as_slice(), b"old".as_slice());
        assert_eq!(skill_action(None, build, None), SkillAction::Create);
        assert_eq!(skill_action(None, build, Some(&hex(old))), SkillAction::Create);
        assert_eq!(skill_action(Some(build), build, None), SkillAction::Unchanged);
        assert_eq!(skill_action(Some(build), build, Some(&hex(old))), SkillAction::Unchanged);
        assert_eq!(skill_action(Some(old), build, Some(&hex(old))), SkillAction::Upgrade);
        assert_eq!(skill_action(Some(b"edited"), build, Some(&hex(old))), SkillAction::Ask);
        assert_eq!(skill_action(Some(old), build, None), SkillAction::Ask, "no entry: ask as today");
    }

    #[test]
    fn only_a_version_output_carrying_keels_line_is_keel() {
        assert!(is_keel(&format!("keel 0.4.0\n{KEEL_MARK} (not keel.so)\n")));
        assert!(!is_keel("keel.so 1.2.3\n"));
        assert!(!is_keel(""));
        assert!(!is_keel(&format!("prefix {KEEL_MARK}\n")), "the line must start with the mark, as the shims' grep '^...' does");
    }

    #[test]
    fn confirm_answers() {
        assert!(ask("y\n") && ask("YES\n"));
        assert!(!ask("n\n") && !ask("\n") && !ask(""));
        assert!(ask("what\ny\n"), "garbage is re-asked once");
        assert!(!ask("what\nwhat\ny\n"), "second garbage keeps");
    }
}
