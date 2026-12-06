compiled!();

/// A finished page the doc check turns red: its link points at nothing (E-DOCSPLIT.W2: page tags are no longer read).
const RED_PAGE: &str = r#"<html data-status="ready"><body><a href="nowhere.html">no target</a></body></html>"#;

use std::collections::BTreeMap;
use std::path::Path;
use std::process::Output;
use tempfile::TempDir;

use crate::common;

fn keel(d: &Path, a: &[&str]) -> Output {
    common::cmd(env!("CARGO_BIN_EXE_keel")).args(a).current_dir(d).output().unwrap()
}

fn text(o: &Output) -> String {
    format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr))
}

/// path -> file bytes, symlink target, or "<dir>"; `.git` excluded.
fn tree(root: &Path, dir: &Path, out: &mut BTreeMap<String, String>) {
    for e in std::fs::read_dir(dir).unwrap() {
        let p = e.unwrap().path();
        let rel = p.strip_prefix(root).unwrap().to_string_lossy().into_owned();
        if rel == ".git" {
            continue;
        }
        let meta = p.symlink_metadata().unwrap();
        if meta.file_type().is_symlink() {
            out.insert(rel, format!("-> {}", std::fs::read_link(&p).unwrap().display()));
        } else if meta.is_dir() {
            out.insert(rel, "<dir>".into());
            tree(root, &p, out);
        } else {
            out.insert(rel, std::fs::read_to_string(&p).unwrap());
        }
    }
}

fn snapshot(p: &Path) -> BTreeMap<String, String> {
    let mut m = BTreeMap::new();
    tree(p, p, &mut m);
    m
}

#[test]
fn init_twice_produces_the_same_tree_and_keeps_user_edits() {
    let d = TempDir::new().unwrap();
    let p = d.path();
    assert!(common::cmd("git").args(["init", "-q", "-b", "main"]).current_dir(p).status().unwrap().success());
    std::fs::write(p.join("pyproject.toml"), "[project]\nname = \"x\"\n").unwrap();

    let first = keel(p, &["init", "--codex-dsh"]);
    assert!(first.status.success(), "{}", text(&first));
    let after_first = snapshot(p);
    common::commit_paths(p, &["."]); // the hooks speak only in a project whose HEAD holds the policy
    let second = keel(p, &["init", "--codex-dsh"]);
    assert!(second.status.success(), "{}", text(&second));
    assert_eq!(after_first, snapshot(p), "second init changed the tree");
    assert!(!text(&second).contains("created"), "{}", text(&second));

    for f in [
        ".keel/config.toml",
        "AGENTS.md",
        ".codex/hooks.json",
        ".claude/skills/project-router/SKILL.md",
        ".claude/skills/keel-workflow/SKILL.md",
        ".claude/settings.json",
        "docs/work",
    ] {
        assert!(after_first.contains_key(f), "missing {f}");
    }
    // E-DSH.W1: one shared skill root - a relative link, so Claude Code and DSH read one copy
    assert_eq!(after_first.get(".agents/skills").map(String::as_str), Some("-> ../.claude/skills"), "init must plant .agents/skills as a relative link");
    assert_eq!(std::fs::read_link(p.join(".agents/skills")).unwrap(), Path::new("../.claude/skills"));
    assert!(after_first[".keel/config.toml"].contains("test = \"pytest -q\""));
    let hooks = common::cmd("git").args(["config", "core.hooksPath"]).current_dir(p).output().unwrap();
    assert!(String::from_utf8_lossy(&hooks.stdout).trim().ends_with("keel-hooks"));
    // the written config loads
    assert!(keel(p, &["verify-doc"]).status.success());
    // the Codex PostToolUse command reaches the installed hook script: a red doc (a link to nothing) -> exit 2
    std::fs::write(p.join("docs/work/x.html"), RED_PAGE).unwrap();
    let hooks_json: serde_json::Value = serde_json::from_str(&after_first[".codex/hooks.json"]).unwrap();
    let cmd = hooks_json["hooks"]["PostToolUse"][0]["hooks"][0]["command"].as_str().unwrap();
    let bin = Path::new(env!("CARGO_BIN_EXE_keel")).parent().unwrap().display().to_string();
    let mut sh = common::cmd("sh")
        .args(["-c", cmd])
        .current_dir(p)
        .env("PATH", common::path_with(&bin))
        .stdin(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .spawn()
        .unwrap();
    use std::io::Write;
    sh.stdin.take().unwrap().write_all(br#"{"tool_input":{"file_path":"docs/work/x.html"}}"#).unwrap();
    let out = sh.wait_with_output().unwrap();
    assert_eq!(out.status.code(), Some(2), "{}", String::from_utf8_lossy(&out.stderr));
    std::fs::remove_file(p.join("docs/work/x.html")).unwrap();

    let edited = after_first[".keel/config.toml"].replace("pytest -q", "pytest -x");
    std::fs::write(p.join(".keel/config.toml"), &edited).unwrap();
    let third = keel(p, &["init", "--codex-dsh"]);
    assert!(text(&third).contains("kept      .keel/config.toml"), "{}", text(&third));
    assert_eq!(std::fs::read_to_string(p.join(".keel/config.toml")).unwrap(), edited);
}

/// E-DSH.W1 (UC-INIT-1): init plants one shared skill root, `.agents/skills` a relative link to
/// `.claude/skills`, so a host that reads `.agents` and one that reads `.claude` read one copy. A
/// second init changes nothing and a worktree checkout carries the link.
/// E-APPBUNDLE.W5: the minimum init writes - the app's Keel folder carries the rest.
#[test]
fn init_never_writes_through_a_symlinked_claude_md() {
    let d = TempDir::new().unwrap();
    let p = d.path();
    assert!(common::cmd("git").args(["init", "-q", "-b", "main"]).current_dir(p).status().unwrap().success());
    std::fs::write(p.join("AGENTS.md"), "rules\n").unwrap();
    std::os::unix::fs::symlink("AGENTS.md", p.join("CLAUDE.md")).unwrap();
    let o = keel(p, &["init"]);
    assert!(o.status.success(), "{}", text(&o));
    assert_eq!(std::fs::read_to_string(p.join("AGENTS.md")).unwrap(), "rules\n", "the link's target is not written: {}", text(&o));
    assert_eq!(std::fs::read_link(p.join("CLAUDE.md")).unwrap(), Path::new("AGENTS.md"));
    assert!(text(&o).contains("kept      CLAUDE.md (a symlink") && text(&o).contains("@~/.keel/app/keel.md"), "{}", text(&o));
}

#[test]
fn a_bare_init_writes_only_the_policy_the_docs_folders_the_ignore_lines_and_the_claude_md_line() {
    let d = TempDir::new().unwrap();
    let p = d.path();
    assert!(common::cmd("git").args(["init", "-q", "-b", "main"]).current_dir(p).status().unwrap().success());
    let o = keel(p, &["init"]);
    assert!(o.status.success(), "{}", text(&o));
    let tree = snapshot(p);
    let files: Vec<&str> = tree.keys().map(String::as_str).collect();
    assert_eq!(files, [".gitignore", ".keel", ".keel/config.toml", "CLAUDE.md", "docs", "docs/decisions", "docs/use-cases", "docs/work"], "{}", text(&o));
    assert_eq!(tree["CLAUDE.md"], "@~/.keel/app/keel.md\n");
    assert!(tree[".gitignore"].contains("docs/.archive/") && tree[".gitignore"].contains(".claude/worktrees/"), "{}", tree[".gitignore"]);
    let hooks = common::cmd("git").args(["config", "core.hooksPath"]).current_dir(p).output().unwrap();
    assert!(String::from_utf8_lossy(&hooks.stdout).trim().ends_with("keel-hooks"), "the hooks are still installed");
    for gone in ["AGENTS.md", ".claude", ".codex", ".agents", ".keel/skills.lock"] {
        assert!(!tree.contains_key(gone), "a bare init writes no {gone}");
    }
    let out = text(&o);
    assert!(out.contains("git add .keel CLAUDE.md .gitignore && git commit"), "the hand-off names what was written: {out}");
    assert!(!out.contains("dsh plugin") && !out.contains("project-router"), "{out}");

    common::commit_paths(p, &["."]);
    let again = keel(p, &["init"]);
    assert!(again.status.success() && !text(&again).contains("created") && !text(&again).contains("wrote"), "{}", text(&again));
    assert_eq!(snapshot(p), tree, "a second bare init changes no byte");
}

#[test]
fn agents_md_adds_that_file_alone_and_codex_dsh_adds_the_files_init_wrote_before() {
    let d = TempDir::new().unwrap();
    let p = d.path();
    assert!(common::cmd("git").args(["init", "-q", "-b", "main"]).current_dir(p).status().unwrap().success());
    let o = keel(p, &["init", "--agents-md"]);
    assert!(o.status.success(), "{}", text(&o));
    let tree = snapshot(p);
    assert!(tree.contains_key("AGENTS.md"), "{}", text(&o));
    assert_eq!(tree["CLAUDE.md"], "@AGENTS.md\n@~/.keel/app/keel.md\n");
    for gone in [".claude", ".codex", ".agents", ".keel/skills.lock"] {
        assert!(!tree.contains_key(gone), "--agents-md writes no {gone}");
    }
    assert!(text(&o).contains("git add .keel AGENTS.md CLAUDE.md .gitignore"), "{}", text(&o));

    // --codex-dsh over it adds the rest, and AGENTS.md stays as it was
    let o = keel(p, &["init", "--codex-dsh"]);
    assert!(o.status.success(), "{}", text(&o));
    let full = snapshot(p);
    assert_eq!(full["AGENTS.md"], tree["AGENTS.md"]);
    for f in
        [".codex/hooks.json", ".claude/skills/project-router/SKILL.md", ".claude/skills/keel-workflow/SKILL.md", ".claude/settings.json", ".keel/skills.lock"]
    {
        assert!(full.contains_key(f), "--codex-dsh writes {f}");
    }
    assert_eq!(full.get(".agents/skills").map(String::as_str), Some("-> ../.claude/skills"));
    assert!(text(&o).contains("dsh plugin --profile <name> add <path>/dsh-doc-gate"), "{}", text(&o));
}

#[test]
fn init_plants_one_relative_skill_root_a_worktree_carries() {
    let d = fresh_repo();
    let p = d.path();
    let first = keel(p, &["init", "--codex-dsh"]);
    let t = text(&first);
    assert!(first.status.success(), "{t}");
    for plugin in ["dsh-auto-review", "dsh-worker-workspace", "dsh-doc-gate"] {
        assert!(t.contains(&format!("dsh plugin --profile <name> add <path>/{plugin}")), "the hand-off misses {plugin}:\n{t}");
    }
    assert!(t.contains("never in the project"), "the hand-off says where a plugin lives:\n{t}");

    let link = p.join(".agents/skills");
    assert_eq!(std::fs::read_link(&link).unwrap(), Path::new("../.claude/skills"), "the shared root is the one relative link");
    let through = std::fs::read_to_string(link.join("keel-workflow/SKILL.md")).unwrap();
    assert_eq!(through, std::fs::read_to_string(p.join(".claude/skills/keel-workflow/SKILL.md")).unwrap(), "the link reads the one copy, not a second");

    let second = keel(p, &["init", "--codex-dsh"]);
    assert!(second.status.success(), "{}", text(&second));
    assert!(text(&second).contains("unchanged .agents/skills"), "{}", text(&second));
    assert!(!text(&second).contains("created"), "{}", text(&second));

    assert!(git_in(p, &["add", "-A"]).status.success());
    assert!(git_in(p, &["commit", "-q", "--no-verify", "-m", "keel init"]).status.success());
    let w = d.path().join("w");
    let o = git_in(p, &["worktree", "add", "-q", "-b", "wu/e/x", w.to_str().unwrap()]);
    assert!(o.status.success(), "{}", String::from_utf8_lossy(&o.stderr));
    assert_eq!(std::fs::read_link(w.join(".agents/skills")).unwrap(), Path::new("../.claude/skills"));
    assert!(w.join(".agents/skills/keel-workflow/SKILL.md").is_file(), "a worktree checkout carries the shared root");
}

/// E-DSH.W1: init never clobbers a project's own `.agents/skills` - a real directory or a link to
/// somewhere else is kept and reported, with how to take the shared root.
#[test]
fn a_project_owned_agents_skills_is_kept_and_reported() {
    let d = fresh_repo();
    let p = d.path();
    std::fs::create_dir_all(p.join(".agents/skills")).unwrap();
    std::fs::write(p.join(".agents/skills/mine.md"), "mine").unwrap();
    let o = keel(p, &["init", "--codex-dsh"]);
    let t = text(&o);
    assert!(o.status.success(), "{t}");
    assert!(t.contains("kept      .agents/skills") && t.contains("real directory"), "{t}");
    assert_eq!(std::fs::read_to_string(p.join(".agents/skills/mine.md")).unwrap(), "mine");
    let again = keel(p, &["init", "--codex-dsh"]);
    assert!(text(&again).contains("kept      .agents/skills"), "a second run still reports the kept root: {}", text(&again));

    std::fs::remove_dir_all(p.join(".agents/skills")).unwrap();
    std::os::unix::fs::symlink("../skills", p.join(".agents/skills")).unwrap();
    let o = keel(p, &["init", "--codex-dsh"]);
    let t = text(&o);
    assert!(o.status.success(), "{t}");
    assert!(t.contains("kept      .agents/skills") && t.contains("../skills"), "{t}");
    assert_eq!(std::fs::read_link(p.join(".agents/skills")).unwrap(), Path::new("../skills"), "the project's link is untouched");
}

/// E-DSH.W1: the link is relative, so init plants it only under a real `.agents` at the repo root.
/// A symlinked `.agents` (here to a sibling directory) is kept as found: init writes nothing inside
/// the target, says so, and exits clean.
#[test]
fn a_symlinked_agents_directory_is_kept_and_its_target_untouched() {
    let d = TempDir::new().unwrap();
    let shared = d.path().join("shared");
    std::fs::create_dir_all(&shared).unwrap();
    let p = d.path().join("repo");
    std::fs::create_dir_all(&p).unwrap();
    assert!(common::cmd("git").args(["init", "-q", "-b", "main"]).current_dir(&p).status().unwrap().success());
    std::os::unix::fs::symlink("../shared", p.join(".agents")).unwrap();
    let before = snapshot(&shared);

    let o = keel(&p, &["init", "--codex-dsh"]);
    let t = text(&o);
    assert!(o.status.success(), "{t}");
    assert!(t.contains("kept      .agents/skills") && t.contains("symlink -> ../shared"), "{t}");
    assert!(!t.contains("created   .agents"), "init must not claim it planted the link: {t}");
    assert_eq!(std::fs::read_link(p.join(".agents")).unwrap(), Path::new("../shared"), "the symlinked .agents is untouched");
    assert_eq!(before, snapshot(&shared), "init wrote inside the symlink's target");

    let again = keel(&p, &["init", "--codex-dsh"]);
    assert!(text(&again).contains("kept      .agents/skills"), "a second run still reports the kept root: {}", text(&again));
}

/// E-DSH.W1: `.agents` as a regular file is the other non-directory case - kept, reported, no link.
#[test]
fn a_regular_file_at_agents_is_kept_and_reported() {
    let d = fresh_repo();
    let p = d.path();
    std::fs::write(p.join(".agents"), "mine\n").unwrap();
    let o = keel(p, &["init", "--codex-dsh"]);
    let t = text(&o);
    assert!(o.status.success(), "{t}");
    assert!(t.contains("kept      .agents/skills") && t.contains("regular file"), "{t}");
    assert!(!t.contains("created   .agents"), "{t}");
    assert_eq!(std::fs::read_to_string(p.join(".agents")).unwrap(), "mine\n", "the file is untouched");
    assert!(std::fs::symlink_metadata(p.join(".agents/skills")).is_err(), "no link is planted through a file");
}

fn md_files(dir: &Path, out: &mut Vec<std::path::PathBuf>) {
    for e in std::fs::read_dir(dir).unwrap() {
        let p = e.unwrap().path();
        if p.is_dir() {
            md_files(&p, out);
        } else if p.extension().is_some_and(|x| x == "md") {
            out.push(p);
        }
    }
}

#[test]
fn every_keel_command_a_skill_names_exists() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"));
    let main = std::fs::read_to_string(root.join("src/main.rs")).unwrap();
    let dispatch = &main[main.find("fn run()").unwrap()..main.find("fn main()").unwrap()];
    let arm = regex::Regex::new(r#"(?m)^\s*\["([a-z0-9-]+)""#).unwrap();
    let known: Vec<&str> = arm.captures_iter(dispatch).map(|c| c.get(1).unwrap().as_str()).collect();
    assert!(known.contains(&"init") && known.contains(&"verify-dod"), "{known:?}");

    let mut files = vec![root.join("templates/AGENTS.md")];
    md_files(&root.join("skills"), &mut files);
    let named = regex::Regex::new(r"\bkeel ([a-z][a-z0-9-]*)").unwrap();
    let mut seen = 0;
    for f in &files {
        let body = std::fs::read_to_string(f).unwrap();
        assert!(!body.contains("cargo xtask"), "{} still names cargo xtask", f.display());
        for c in named.captures_iter(&body) {
            let cmd = c.get(1).unwrap().as_str();
            assert!(known.contains(&cmd), "{} names `keel {cmd}`, which run() does not dispatch", f.display());
            seen += 1;
        }
    }
    assert!(seen > 20, "only {seen} keel commands found - is the scan broken?");
}

fn fresh_repo() -> TempDir {
    let d = TempDir::new().unwrap();
    assert!(common::cmd("git").args(["init", "-q", "-b", "main"]).current_dir(d.path()).status().unwrap().success());
    d
}

fn keel_in(d: &Path, a: &[&str], stdin: &str) -> Output {
    use std::io::Write;
    let mut c = common::cmd(env!("CARGO_BIN_EXE_keel"))
        .args(a)
        .current_dir(d)
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .spawn()
        .unwrap();
    let _ = c.stdin.take().unwrap().write_all(stdin.as_bytes());
    c.wait_with_output().unwrap()
}

fn files(dir: &Path, base: &Path, out: &mut BTreeMap<String, String>) {
    for e in std::fs::read_dir(dir).unwrap() {
        let p = e.unwrap().path();
        if p.is_dir() {
            files(&p, base, out);
        } else {
            out.insert(p.strip_prefix(base).unwrap().to_string_lossy().into_owned(), std::fs::read_to_string(&p).unwrap());
        }
    }
}

/// What keel init writes into a fresh repo: every skill, byte for byte, under `.claude/skills`
/// (project-router from its template); no file it writes, AGENTS.md included, names an old page tag
/// (`data-artifact`, `data-status`, `data-item`, `data-wu`); the installed AGENTS.md points to skill
/// `keel-write` and to a plan's or result's data file, and no longer says "All project docs are
/// HTML"; each skill is a `keel-*` dir with that name and a frontmatter Claude Code can list; no
/// shipped file uses a bare skill name; and no file directly under src/ gives the wrong install
/// hint "cargo install keel".
#[test]
fn embedding_is_complete_and_prefixed() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"));
    let mut src = BTreeMap::new();
    files(&root.join("skills"), &root.join("skills"), &mut src);
    let d = fresh_repo();
    assert!(keel(d.path(), &["init", "--codex-dsh"]).status.success());
    let mut got = BTreeMap::new();
    let sk = d.path().join(".claude/skills");
    files(&sk, &sk, &mut got);
    // E-DOCSPLIT.W4: no file init writes - a skill, the project-router it fills in, its AGENTS.md -
    // names a page tag the skills no longer teach; the AGENTS.md points to skill `keel-write` and
    // says a plan or result has a data file, not that all docs are HTML
    let installed = std::fs::read_to_string(d.path().join("AGENTS.md")).unwrap();
    for (f, body) in got.iter().chain([(&"AGENTS.md".to_string(), &installed)]) {
        for tag in ["data-artifact", "data-status", "data-item", "data-wu"] {
            assert!(!body.contains(tag), "{f} names the old page tag {tag}");
        }
    }
    let flat = installed.split_whitespace().collect::<Vec<_>>().join(" ");
    assert!(flat.contains("skill `keel-write`"), "init's AGENTS.md does not name the skill");
    assert!(!flat.contains("All project docs are HTML"), "AGENTS.md still says all docs are HTML");
    assert!(flat.contains("a plan or result also has a YAML data file beside it"), "AGENTS.md does not name the data file");
    // project-router is the template, written once, project-owned
    assert_eq!(got.remove("project-router/SKILL.md").as_deref(), src.get("keel-router/references/project-router-template.md").map(String::as_str));
    assert_eq!(src, got, "skills/ and .claude/skills differ (file missing from SKILLS?)");

    // every skill dir is keel-*, name: matches, and no bare skill names remain
    let bare = regex::Regex::new(r"(?i)\bskills? `?(workflow|plan|code-review|distill|router)\b|\b(workflow|plan|code-review|distill|router)`? skill\b|\*\*(workflow|plan|code-review|distill|router)\*\* skill").unwrap();
    for e in std::fs::read_dir(root.join("skills")).unwrap() {
        let p = e.unwrap().path();
        let n = p.file_name().unwrap().to_string_lossy().into_owned();
        assert!(n.starts_with("keel-"), "{n}");
        assert!(src[&format!("{n}/SKILL.md")].contains(&format!("\nname: {n}\n")), "{n} frontmatter name");
    }
    // what Claude Code needs to list and trigger a skill: a closed frontmatter block with name and
    // a one-line description of at most 1024 chars (project-router's template included)
    for f in src.keys().filter(|f| f.ends_with("/SKILL.md") || f.ends_with("project-router-template.md")) {
        let fm = src[f].strip_prefix("---\n").and_then(|b| b.split_once("\n---\n")).map(|(fm, _)| fm);
        let fm = fm.unwrap_or_else(|| panic!("{f}: no closed --- frontmatter at the top"));
        let field = |k: &str| fm.lines().find_map(|l| l.strip_prefix(k)).map(str::trim).unwrap_or("");
        assert!(!field("name:").is_empty(), "{f}: frontmatter has no name");
        let d = field("description:");
        // a block scalar (`>` / `|`) would hide the real description from the length check below
        assert!(!d.starts_with(['>', '|']), "{f}: description must be a one-line scalar, not a block scalar");
        assert!(!d.is_empty() && d.len() <= 1024, "{f}: frontmatter description empty or over 1024 chars ({})", d.len());
    }
    let agents = std::fs::read_to_string(root.join("templates/AGENTS.md")).unwrap();
    for (f, body) in src.iter().chain([(&"templates/AGENTS.md".to_string(), &agents)]) {
        // a match right after "-" is keel-X / project-router, not a bare name
        let hit = bare.find_iter(body).find(|m| !body[..m.start()].ends_with('-'));
        assert!(hit.is_none(), "{f}: bare skill name {:?}", hit.map(|m| m.as_str()));
    }
    for f in std::fs::read_dir(root.join("src")).unwrap() {
        let body = std::fs::read_to_string(f.unwrap().path()).unwrap();
        assert!(!body.contains("cargo install keel"), "wrong install hint");
    }
}

/// E-DOCSTYLE.W1, E-DOCSPLIT.W4: `keel init` ships the writing skill and its example pair - a page
/// and its data file, a ready epic plan the doc check passes when both are copied into docs/work/
/// under their own names; the data file without a required field is red and names it; every place
/// that tells an agent how to write a doc points to the skill. That no installed file names an old
/// page tag is embedding_is_complete_and_prefixed's, over the same keel init output.
#[test]
fn writing_skill_ships_with_a_passing_example_and_is_pointed_to() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"));
    let d = fresh_repo();
    let p = d.path();
    assert!(keel(p, &["init", "--codex-dsh"]).status.success());
    let skill = std::fs::read_to_string(p.join(".claude/skills/keel-write/SKILL.md")).expect("keel init did not install keel-write");
    assert!(skill.contains("references/example.html") && skill.contains("references/example.yaml"), "SKILL.md does not name both files of its example");

    let refs = p.join(".claude/skills/keel-write/references");
    let page = std::fs::read_to_string(refs.join("example.html")).expect("keel init did not install the example page");
    let data = std::fs::read_to_string(refs.join("example.yaml")).expect("keel init did not install the example data file");
    std::fs::write(p.join("docs/work/example.html"), &page).unwrap();
    std::fs::write(p.join("docs/work/example.yaml"), &data).unwrap();
    let o = keel(p, &["verify-doc", "docs/work/example.html", "docs/work/example.yaml"]);
    assert!(o.status.success(), "the example pair fails the doc check: {}", text(&o));

    let no_intent: String = {
        let mut skip = false;
        data.lines()
            .filter(|l| {
                if !l.starts_with(' ') {
                    skip = l.starts_with("intent:");
                }
                !skip
            })
            .map(|l| format!("{l}\n"))
            .collect()
    };
    assert_ne!(no_intent, data, "the example data file has no intent field");
    std::fs::write(p.join("docs/work/example.yaml"), &no_intent).unwrap();
    let o = keel(p, &["verify-doc", "docs/work/example.yaml"]);
    assert!(!o.status.success() && text(&o).contains("missing field \"intent\""), "the data file without intent is not red, naming it: {}", text(&o));

    for f in ["skills/keel-plan/SKILL.md", "skills/keel-distill/SKILL.md", "AGENTS.md", "templates/AGENTS.md"] {
        let body = std::fs::read_to_string(root.join(f)).unwrap();
        assert!(body.contains("skill `keel-write`"), "{f} does not point to skill `keel-write`");
        assert!(!body.contains("AI readers") && !body.contains("target an AI reader"), "{f} still writes docs for AI readers only");
    }
}

/// E-DSH.W2: the doc check runs at the write on every host, not at a review or a merge; a red
/// doc returns the problem lines, and no shipped skill makes Claude Code (or another host) the
/// gate's trigger.
#[test]
fn shipped_skills_put_the_doc_check_at_the_write_and_name_no_required_host() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"));
    let workflow = std::fs::read_to_string(root.join("skills/keel-workflow/SKILL.md")).unwrap();
    let plan = std::fs::read_to_string(root.join("skills/keel-plan/SKILL.md")).unwrap();

    // the write-time contract, the problem feedback and the no-substitute rule
    for (f, body) in [("keel-workflow", workflow.to_ascii_lowercase()), ("keel-plan", plan.to_ascii_lowercase())] {
        for said in ["problem lines", "no substitute"] {
            assert!(body.contains(said), "{f} does not say {said:?}");
        }
    }
    assert!(workflow.to_ascii_lowercase().contains("at the write"), "keel-workflow does not put the doc check at the write");
    assert!(plan.to_ascii_lowercase().contains("trigger is the write"), "keel-plan does not make the write the trigger");
    // a host without shell hooks runs the same checks through a plugin; it does not drop them
    let wf = workflow.to_ascii_lowercase();
    assert!(wf.contains("no shell hooks") && wf.contains("host plugin"), "keel-workflow has no plugin row for a host without shell hooks");
    // the plan skill stops naming one host's hook scripts as the trigger
    for hook in ["verify-doc-post", "verify-doc-stop", "PostToolUse", "Stop hook"] {
        assert!(!plan.contains(hook), "keel-plan still names the {hook} trigger");
    }
    // no shipped skill claims the doc gate needs Claude Code
    let mut files = Vec::new();
    md_files(&root.join("skills"), &mut files);
    for f in &files {
        let body = std::fs::read_to_string(f).unwrap();
        for line in body.lines() {
            let l = line.to_ascii_lowercase();
            let about_check = ["verify-doc", "doc check", "doc gate"].iter().any(|k| l.contains(k));
            assert!(!(about_check && l.contains("claude")), "{}: the doc check names Claude Code: {line}", f.display());
        }
    }
    for (f, body) in [("keel-workflow", &workflow), ("keel-plan", &plan)] {
        assert!(!body.to_ascii_lowercase().contains("claude"), "{f} still names Claude Code");
    }
}

/// UC-ROUTE-4 (E-ROUTER.W4): the router skill ships exactly the references SKILL.md names,
/// including the three recovered from Trawler's trawler-router (W2) and a Keel lessons section
/// (W4); no Trawler-only token appears outside lineage. Capitalised "Trawler" is allowed: it is
/// the source project's name in citations. "(Trawler: …)" evidence, "Trawler's `trawler-router/…`"
/// source pointers and lessons.md's Trawler sections are lineage and are not scanned.
#[test]
fn router_skill_is_complete() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"));
    let dir = root.join("skills/keel-router");
    let skill = std::fs::read_to_string(dir.join("SKILL.md")).unwrap();
    let named: std::collections::BTreeSet<String> =
        regex::Regex::new(r"references/([a-z0-9-]+\.md)").unwrap().captures_iter(&skill).map(|c| c[1].to_string()).collect();
    let shipped: std::collections::BTreeSet<String> =
        std::fs::read_dir(dir.join("references")).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
    assert_eq!(named, shipped, "SKILL.md names a missing reference (left only) or a reference is orphaned (right only)");
    for r in ["brief-skeleton.md", "commands.md", "review-checklists.md", "lessons.md", "messages.md", "worker-ops.md", "checklists.md"] {
        assert!(shipped.contains(r), "references/{r} missing");
    }
    let lessons = std::fs::read_to_string(dir.join("references/lessons.md")).unwrap();
    let keel = lessons.split_once("\n## K. Keel").map(|(_, k)| k.split("\n## ").next().unwrap()).expect("lessons.md has no '## K. Keel' section");
    assert!(regex::Regex::new(r"\n- K\d").unwrap().find_iter(keel).count() >= 5, "Keel section has fewer than 5 lessons");

    let token = regex::Regex::new(r"(?i:xtask|tauri)|\btrawler|\b(?:7420|7421|4445)\b").unwrap();
    let lineage = regex::Regex::new(r"\(Trawler[^)\n]*\)|Trawler's `trawler-router/[^`\n]*`").unwrap();
    let mut src = BTreeMap::new();
    files(&root.join("skills"), &root.join("skills"), &mut src);
    src.insert("keel-router/references/lessons.md".into(), keel.to_string());
    // a home-directory path (E-RGUARD epic review: once only checklists.md's) is the author's machine
    let keel_state = regex::Regex::new(r"(?:epic|wu)/E-ROUTER|\b2d7e18d\b|scripts/router-worker\.sh|/Users/|/home/|(?:^|[^A-Za-z0-9])[A-Za-z]:[\\/]").unwrap();
    for (f, body) in &src {
        let scrubbed = lineage.replace_all(body, "");
        let hit = token.find(&scrubbed);
        assert!(hit.is_none(), "{f}: Trawler-only token {:?} outside lineage", hit.map(|m| m.as_str()));
        // Keel's own state (its epic branches, its commits) goes stale in a shipped skill: lessons.md only
        if !f.ends_with("lessons.md") {
            let hit = keel_state.find(body);
            assert!(hit.is_none(), "{f}: Keel-only fact {:?} in the shipped skill (belongs in project-router or lessons)", hit.map(|m| m.as_str()));
        }
    }
}

/// E-DSH.W3: the router skill carries the DSH transport, report and persona rules in one dated
/// host table - every mechanism, every DSH worker tool - and the project-router template gains the
/// harness, permission-preset and brief slots; the description no longer claims Claude Code only.
/// DSH's host facts stay in this skill, and both shipped copies stay byte-identical.
#[test]
fn router_skill_carries_the_dsh_transport_and_the_template_its_slots() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"));
    let dir = root.join("skills/keel-router");
    let skill = std::fs::read_to_string(dir.join("SKILL.md")).unwrap();

    let fm = skill.strip_prefix("---\n").and_then(|b| b.split_once("\n---\n")).map(|(fm, _)| fm).expect("SKILL.md has no closed frontmatter");
    assert!(!fm.to_ascii_lowercase().contains("claude code only"), "the description still says Claude Code only");

    let start = skill.find("### Transport by host").expect("SKILL.md has no transport table");
    let table = &skill[start..start + skill[start..].find("\n\n- ").unwrap_or(skill.len() - start)];
    for mechanism in ["Dispatch", "Follow-up", "Report", "Fleet list", "Status", "Stop", "Permission preset"] {
        assert!(table.contains(&format!("| {mechanism} |")), "the transport table has no {mechanism} row");
    }
    for tool in ["worker_spawn", "worker_send", "worker_output", "worker_list", "worker_status", "worker_stop"] {
        assert!(table.contains(&format!("`{tool}`")), "the transport table never names {tool}");
    }
    assert!(
        table.contains("Claude Code") && table.contains("DSH") && table.contains("re-check"),
        "the table is not per-host, or says nothing about re-checking the host's tool list"
    );

    assert!(skill.contains("`worker_output` at every wake and before every ask"), "SKILL.md does not read a DSH report from the transcript");
    assert!(skill.contains("A DSH subagent is not a worker"), "SKILL.md does not keep the worker-vs-subagent rule");
    assert!(skill.contains("no project-scoped agent definition") && skill.contains("per-worker preset"), "SKILL.md does not state the DSH persona");
    assert!(skill.to_ascii_lowercase().contains("posture is unenforced"), "SKILL.md implies a guard where DSH has none");

    let template = std::fs::read_to_string(dir.join("references/project-router-template.md")).unwrap();
    for slot in ["| Harness |", "| Permission preset |", "| Brief location |"] {
        assert!(template.contains(slot), "the template has no {slot} slot");
    }

    let tools = ["worker_spawn", "worker_send", "worker_output", "worker_list", "worker_status", "worker_stop"];
    let mut files = Vec::new();
    md_files(&root.join("skills"), &mut files);
    for f in &files {
        if f.starts_with(&dir) {
            continue;
        }
        let body = std::fs::read_to_string(f).unwrap();
        for tool in tools {
            assert!(!body.contains(tool), "{} names the DSH tool {tool} outside the router skill", f.display());
        }
        assert!(!body.contains("DSH") && !body.contains("DeepSeek"), "{} names the DSH host outside the router skill", f.display());
    }

    for f in ["SKILL.md", "references/project-router-template.md"] {
        let self_hosting = std::fs::read_to_string(root.join(".claude/skills/keel-router").join(f)).unwrap();
        assert_eq!(std::fs::read_to_string(dir.join(f)).unwrap(), self_hosting, "skills/keel-router/{f} and .claude/skills/keel-router/{f} differ");
    }
}

/// E-RGUARD.W1 (UC-ROUTE-6, interim until backlog D2): the router ships a short checklist to run at
/// the moment of action, and `SKILL.md` names it
/// at the two places a router meets it (the posture, session start) plus the DSH report channel where
/// the no-heartbeat ruling lives (E-RGUARD.W3 replaced W1's interim fleet wake with it). Each list
/// states the moment it runs at and keeps the rows the misses named, including the four
/// turn-stopping checks the D2 guard will enforce: the durable brief, the closing line, the armed
/// wake, the named denial. Shipping it (both trees byte-identical, planted by `keel init`) and
/// keeping Keel's own state out of it are every shipped file's rules: `embedding_is_complete_and_prefixed`,
/// `router_skill_is_complete` and the self-hosting no-op own them.
#[test]
fn router_ships_the_moment_of_action_checklists() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"));
    let src =
        std::fs::read_to_string(root.join("skills/keel-router/references/checklists.md")).expect("skills/keel-router/references/checklists.md is missing");

    let skill = std::fs::read_to_string(root.join("skills/keel-router/SKILL.md")).unwrap();
    let section = |h: &str| {
        let at = skill.find(h).unwrap_or_else(|| panic!("SKILL.md has no {h:?} section"));
        &skill[at..at + skill[at..].find("\n## ").unwrap_or(skill.len() - at)]
    };
    for h in ["## The router posture", "## Session start"] {
        assert!(section(h).contains("references/checklists.md"), "{h} does not name references/checklists.md");
    }
    assert!(section("## Workers").contains("The report channel (DSH)"), "the no-heartbeat ruling does not name the DSH report channel that wakes the router");

    for (heading, trigger, rows) in
        [("## START", "before the first tool call", 7), ("## WAKE", "before any tool call", 5), ("## DISPATCH", "before every spawn or send", 4)]
    {
        let at = src.find(heading).unwrap_or_else(|| panic!("checklists.md has no {heading} list"));
        let body = &src[at..at + src[at..].find("\n## ").unwrap_or(src.len() - at)];
        assert!(body.contains(trigger), "{heading} never names its trigger ({trigger:?})");
        let numbered = body.lines().filter(|l| l.len() > 1 && l.as_bytes()[0].is_ascii_digit() && l[1..].starts_with(". ")).count();
        assert!(numbered >= rows, "{heading} has {numbered} rows, under {rows}");
    }
    for row in ["briefs/<name>.md", "What you need to do now:", "Never retry it", "nothing armed"] {
        assert!(src.contains(row), "checklists.md has no row for {row:?}");
    }
    // round 2 of the rule-text review, as guards: the rulings log has a location and is not the
    // router's to create, the Claude Code wake is armed when its subject exists, a read stops at the
    // facts a dispatch needs; and since W3, the DSH fleet wake is the report channel's one watcher,
    // never doubled, never one per worker, never a reminder or a schedule
    for said in [
        ".router/rulings.md",
        "your only write is a brief",
        "once the first background worker is `RUNNING`",
        "arm it when its subject exists",
        "never for deriving the substance",
        "read once, for the facts",
        "not a reason to read on",
        "the report channel's watcher",
        "never one per worker",
        "never a second",
        "never a reminder or a schedule instead",
        "consume <id>",
    ] {
        assert!(src.contains(said), "checklists.md lost {said:?}");
    }
    let ops = std::fs::read_to_string(root.join("skills/keel-router/references/worker-ops.md")).unwrap();
    assert!(ops.contains("watcher serves the fleet") && ops.contains("a second only duplicates"), "worker-ops allows a second fleet watcher");
    assert!(ops.contains("not arm a reminder, a schedule, a loop or a watchdog"), "worker-ops lost the no-reminder, no-loop bound");
    assert!(!ops.contains("the profile's worker wake"), "the fleet wake rests on a profile hook nothing defines");
    for (f, body) in [("checklists.md", &src), ("worker-ops.md", &ops)] {
        assert!(!body.contains("2026-11-__"), "{f} ships a placeholder date for a ruling nobody made");
    }
    assert!(
        !ops.contains("Wake on DSH") && !ops.contains("may not be signed"),
        "worker-ops still carries W1's interim fleet-wake exception beside the channel"
    );
    assert!(section("## Session start").contains("rulings.md") && section("## Decisions").contains("rulings.md"), "SKILL.md does not place the rulings log");
    assert!(!skill.contains("2026-11-__"), "SKILL.md dates a ruling the owner has not made");
    assert!(skill.contains("never a file for you to create or append to"), "SKILL.md gives the rulings log back to the router");
    assert!(
        skill.contains("no loop, timer or reminder") && !skill.contains("no worker's finish can wake you"),
        "SKILL.md allows a reminder, or keeps W1's interim no-wake claim beside the channel"
    );
}

fn hook_cmds(v: &serde_json::Value, ev: &str) -> Vec<String> {
    v["hooks"][ev].as_array().unwrap().iter().flat_map(|g| g["hooks"].as_array().unwrap().iter().map(|h| h["command"].as_str().unwrap().to_string())).collect()
}

#[test]
fn settings_merge() {
    // (a) absent -> created with the two entries; (c) second init byte-identical
    let d = fresh_repo();
    let p = d.path();
    assert!(keel(p, &["init", "--codex-dsh"]).status.success());
    let s1 = std::fs::read_to_string(p.join(".claude/settings.json")).unwrap();
    let v: serde_json::Value = serde_json::from_str(&s1).unwrap();
    assert_eq!(v["hooks"]["PostToolUse"][0]["matcher"], "Write|Edit");
    assert_eq!(hook_cmds(&v, "PostToolUse").len(), 1);
    assert_eq!(hook_cmds(&v, "Stop").len(), 1);
    assert!(keel(p, &["init", "--codex-dsh"]).status.success());
    assert_eq!(s1, std::fs::read_to_string(p.join(".claude/settings.json")).unwrap());
    common::commit_paths(p, &["."]); // the hooks speak only in a project whose HEAD holds the policy

    // (f) the merged commands run under sh: no keel-hooks -> silent exit 0; red doc -> 2; green -> 0
    let bin = Path::new(env!("CARGO_BIN_EXE_keel")).parent().unwrap().display().to_string();
    let path = common::path_with(&bin);
    let run = |cmd: &str, cwd: &Path, payload: &str| {
        use std::io::Write;
        let mut c = common::cmd("sh")
            .args(["-c", cmd])
            .current_dir(cwd)
            .env("PATH", &path)
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .spawn()
            .unwrap();
        c.stdin.take().unwrap().write_all(payload.as_bytes()).unwrap();
        c.wait_with_output().unwrap()
    };
    let post = &hook_cmds(&v, "PostToolUse")[0];
    let payload = r#"{"tool_input":{"file_path":"docs/work/x.html"}}"#;
    std::fs::write(p.join("docs/work/x.html"), RED_PAGE).unwrap();
    let nogit = TempDir::new().unwrap();
    let o = run(post, nogit.path(), payload);
    assert!(o.status.success() && o.stderr.is_empty(), "outside git must be inert");
    let o = run(post, p, payload);
    assert_eq!(o.status.code(), Some(2), "{}", String::from_utf8_lossy(&o.stderr));
    std::fs::write(p.join("docs/work/x.html"), "<html></html>").unwrap();
    assert!(run(post, p, payload).status.success());
    let clone = fresh_repo(); // hooks never installed here
    assert!(run(post, clone.path(), payload).status.success());

    // (b) a project's own settings: original keys, order and values kept; (d) command already
    // present under another matcher group -> not added again
    let d = fresh_repo();
    let p = d.path();
    std::fs::create_dir_all(p.join(".claude")).unwrap();
    let stop = hook_cmds(&v, "Stop")[0].clone();
    let own = serde_json::json!({
        "zeta": 1, "agent": "router", "permissions": {"allow": ["Bash(git status:*)"]},
        "hooks": {"PreToolUse": [{"matcher": "Bash", "hooks": [{"type": "command", "command": "x"}]}],
                  "Stop": [{"matcher": "other", "hooks": [{"type": "command", "command": stop}]}]},
        "alpha": 2
    });
    std::fs::write(p.join(".claude/settings.json"), serde_json::to_string_pretty(&own).unwrap()).unwrap();
    assert!(keel(p, &["init", "--codex-dsh"]).status.success());
    let m: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(p.join(".claude/settings.json")).unwrap()).unwrap();
    let keys: Vec<&String> = m.as_object().unwrap().keys().collect();
    assert_eq!(keys, ["zeta", "agent", "permissions", "hooks", "alpha"]);
    assert_eq!(m["permissions"], own["permissions"]);
    assert_eq!(m["hooks"]["PreToolUse"], own["hooks"]["PreToolUse"]);
    assert_eq!(hook_cmds(&m, "Stop").len(), 1, "already present: not added again");
    assert_eq!(hook_cmds(&m, "PostToolUse").len(), 1);

    // (e) invalid JSON: untouched, warned, init continues
    let d = fresh_repo();
    std::fs::create_dir_all(d.path().join(".claude")).unwrap();
    std::fs::write(d.path().join(".claude/settings.json"), "{ not json").unwrap();
    let o = keel(d.path(), &["init", "--codex-dsh"]);
    assert!(o.status.success() && text(&o).contains("not valid JSON"), "{}", text(&o));
    assert_eq!(std::fs::read_to_string(d.path().join(".claude/settings.json")).unwrap(), "{ not json");
}

#[test]
fn upgrade_confirmation_and_force() {
    let d = fresh_repo();
    let p = d.path();
    assert!(keel(p, &["init", "--codex-dsh"]).status.success());
    let skill = p.join(".claude/skills/keel-workflow/SKILL.md");
    let orig = std::fs::read_to_string(&skill).unwrap();
    let edit = || std::fs::write(&skill, "edited\n").unwrap();

    edit(); // empty stdin: kept, differs, exit 0
    let o = keel_in(p, &["init", "--codex-dsh"], "");
    assert!(o.status.success() && text(&o).contains("differs   .claude/skills/keel-workflow/SKILL.md"), "{}", text(&o));
    assert_eq!(std::fs::read_to_string(&skill).unwrap(), "edited\n");
    let o = keel_in(p, &["init", "--codex-dsh"], "n\n");
    assert!(o.status.success());
    assert_eq!(std::fs::read_to_string(&skill).unwrap(), "edited\n");

    let o = keel_in(p, &["init", "--codex-dsh"], "y\n"); // piped y overwrites
    assert!(o.status.success() && text(&o).contains("UNCOMMITTED"), "{}", text(&o));
    assert_eq!(std::fs::read_to_string(&skill).unwrap(), orig);

    edit();
    let o = keel_in(p, &["init", "-f", "--codex-dsh"], ""); // -f: no prompt
    assert!(o.status.success() && !text(&o).contains("[y/N]"), "{}", text(&o));
    assert_eq!(std::fs::read_to_string(&skill).unwrap(), orig);
    edit();
    assert!(keel_in(p, &["init", "--force", "--codex-dsh"], "").status.success());
    assert_eq!(std::fs::read_to_string(&skill).unwrap(), orig);

    let o = keel_in(p, &["init", "--yes"], "");
    assert!(!o.status.success() && text(&o).contains("usage: keel init"), "{}", text(&o));

    std::fs::remove_file(&skill).unwrap(); // deleted -> recreated without a prompt
    let o = keel_in(p, &["init", "--codex-dsh"], "");
    assert!(text(&o).contains("created   .claude/skills/keel-workflow/SKILL.md") && !text(&o).contains("[y/N]"));
    std::fs::write(p.join(".claude/skills/keel-router/mine.md"), "x").unwrap(); // extra: kept, reported
    let o = keel_in(p, &["init", "--codex-dsh"], "");
    assert!(text(&o).contains("extra     .claude/skills/keel-router/mine.md"), "{}", text(&o));
    assert!(p.join(".claude/skills/keel-router/mine.md").exists());
}

/// I10: init over another hook manager writes its files, then stops on the hooks refusal.
#[test]
fn init_over_a_foreign_hooks_path_writes_its_files_then_refuses_the_hooks() {
    let d = fresh_repo();
    let p = d.path();
    assert!(common::cmd("git").args(["config", "core.hooksPath", ".husky"]).current_dir(p).status().unwrap().success());
    let o = keel(p, &["init", "--codex-dsh"]);
    let t = text(&o);
    assert!(!o.status.success(), "{t}");
    assert!(p.join(".keel/config.toml").exists() && p.join("AGENTS.md").exists(), "{t}");
    assert!(t.contains(".husky") && t.contains("keel hooks install --force"), "{t}");
    let hooks = common::cmd("git").args(["config", "core.hooksPath"]).current_dir(p).output().unwrap();
    assert_eq!(String::from_utf8_lossy(&hooks.stdout).trim(), ".husky");
}

#[test]
fn worktrees_path_is_ignored_and_configurable() {
    let d = fresh_repo();
    assert!(keel(d.path(), &["init", "--codex-dsh"]).status.success());
    assert!(std::fs::read_to_string(d.path().join(".gitignore")).unwrap().lines().any(|l| l == ".claude/worktrees/"));

    let d = fresh_repo();
    std::fs::create_dir_all(d.path().join(".keel")).unwrap();
    std::fs::write(d.path().join(".keel/config.toml"), "[paths]\nworktrees = \"wt/\"\n").unwrap();
    assert!(keel(d.path(), &["init", "--codex-dsh"]).status.success());
    let g = std::fs::read_to_string(d.path().join(".gitignore")).unwrap();
    assert!(g.lines().any(|l| l == "wt/") && !g.contains(".claude/worktrees"), "{g}");
}

fn git_in(d: &Path, a: &[&str]) -> Output {
    common::cmd("git")
        .args(a)
        .current_dir(d)
        .env("PATH", common::path_with(Path::new(env!("CARGO_BIN_EXE_keel")).parent().unwrap()))
        .envs(common::TESTER)
        .output()
        .unwrap()
}

use common::self_clone;

/// `keel init` over a self-clone changes nothing: its .claude/skills/keel-* equal the embedded copies.
fn assert_init_is_a_noop(c: &Path) {
    assert!(keel(c, &["hooks", "install"]).status.success());
    let o = keel_in(c, &["init", "--codex-dsh"], "");
    let t = text(&o);
    assert!(o.status.success(), "{t}");
    // Keel's rule_bearing differs from the default by design, its project-router is filled in
    // (E-ROUTER.W3), and AGENTS.md carries Keel's window-work bullet (E-DESIGNSYS.W4), so those three
    // are the expected "kept"; every other status line (after the header, up to "hooks installed") is
    // unchanged
    // E-APPBUNDLE.W5: Keel's own repo holds CLAUDE.md (the import line) and no .claude/settings.json - its router and workers
    // take their settings and doc hooks from the Keel folder - so the one thing --codex-dsh adds to its tree is the Claude
    // doc-hook file, for the DSH and Claude-by-hand case; the run after it changes nothing.
    let kept = ["  kept      .keel/config.toml", "  kept      .claude/skills/project-router/SKILL.md", "  kept      AGENTS.md"];
    for l in t.lines().skip(1).take_while(|l| !l.starts_with("hooks installed")) {
        assert!(
            l.starts_with("  unchanged") || l.starts_with("  created   .claude/settings.json") || kept.iter().any(|k| l.starts_with(k)),
            "init is not a no-op on Keel's own tree: {l:?}\n{t}"
        );
    }
    assert!(t.contains("  unchanged CLAUDE.md (already imports @~/.keel/app/keel.md)"), "Keel's CLAUDE.md carries the import line: {t}");
    assert!(t.contains("hooks installed"), "{t}");
    assert!(kept.iter().all(|k| t.contains(k)), "{t}");
    assert_eq!(String::from_utf8_lossy(&git_in(c, &["status", "--porcelain"]).stdout).trim(), "?? .claude/settings.json", "init dirtied the tree");
    let again = text(&keel_in(c, &["init", "--codex-dsh"], ""));
    assert!(again.contains("  unchanged .claude/settings.json"), "{again}");
}

/// Keel gates itself (Q12): a clone of the source's current tree with hooks installed refuses a
/// direct commit on main and an evidence-less merge, and `keel init` over it is a no-op.
#[test]
fn self_hosting_clone_is_gated_and_init_is_a_noop() {
    let d = TempDir::new().unwrap();
    let c = d.path().join("c");
    self_clone(Path::new(env!("CARGO_MANIFEST_DIR")), &c);
    assert_init_is_a_noop(&c);

    let o = git_in(&c, &["commit", "--allow-empty", "-q", "-m", "direct"]);
    assert!(!o.status.success(), "a direct commit on main must be refused");
    assert!(String::from_utf8_lossy(&o.stderr).to_lowercase().contains("merge"), "{}", String::from_utf8_lossy(&o.stderr));

    assert!(git_in(&c, &["checkout", "-q", "-b", "feat"]).status.success());
    std::fs::write(c.join("x.txt"), "x").unwrap();
    assert!(git_in(&c, &["add", "x.txt"]).status.success());
    assert!(git_in(&c, &["commit", "-q", "--no-verify", "-m", "feat"]).status.success());
    assert!(git_in(&c, &["checkout", "-q", "main"]).status.success());
    let o = git_in(&c, &["merge", "--no-ff", "-m", "m", "feat"]);
    assert!(!o.status.success(), "an evidence-less merge into main must be refused");
}

/// E-SEED2.W14: the pre-merge-commit check runs before the merge commit exists, so HEAD still
/// holds the old skills while the build embeds the merged ones; the self-clone must follow the
/// merged index, not HEAD.
#[test]
fn self_hosting_check_passes_mid_merge_of_a_skill_change() {
    let d = TempDir::new().unwrap();
    let s = d.path().join("s");
    self_clone(Path::new(env!("CARGO_MANIFEST_DIR")), &s);
    let skill = s.join(".claude/skills/keel-workflow/SKILL.md");
    let current = std::fs::read_to_string(&skill).unwrap();
    std::fs::write(&skill, format!("{current}stale\n")).unwrap();
    assert!(git_in(&s, &["commit", "-qam", "stale skill"]).status.success());
    assert!(git_in(&s, &["checkout", "-q", "-b", "skill-update"]).status.success());
    std::fs::write(&skill, current).unwrap();
    assert!(git_in(&s, &["commit", "-qam", "skill update"]).status.success());
    assert!(git_in(&s, &["checkout", "-q", "main"]).status.success());
    assert!(git_in(&s, &["merge", "--no-ff", "--no-commit", "skill-update"]).status.success());

    let c = d.path().join("c");
    self_clone(&s, &c);
    assert_init_is_a_noop(&c);
}

/// E-ROUTER3.W4 (DEC-47): a new worktree gets Keel's signer roster by checkout, as committed; the
/// main checkout's local `.mr-allowed` is no longer copied into it.
#[test]
fn self_hosting_new_worktree_reads_the_committed_roster_and_copies_no_local_one() {
    let d = TempDir::new().unwrap();
    let c = d.path().join("c");
    self_clone(Path::new(env!("CARGO_MANIFEST_DIR")), &c);
    assert!(keel(&c, &["hooks", "install"]).status.success());
    std::fs::write(c.join(".mr-allowed"), "username: owner\n").unwrap();
    let committed = String::from_utf8(git_in(&c, &["show", "HEAD:.keel/mr-allowed"]).stdout).unwrap();
    assert!(!committed.trim().is_empty(), "Keel commits a roster");

    let w = d.path().join("w");
    assert!(git_in(&c, &["worktree", "add", "-q", "-b", "wu/x/y", w.to_str().unwrap()]).status.success());
    assert_eq!(std::fs::read_to_string(w.join(".keel/mr-allowed")).unwrap(), committed);
    assert!(!w.join(".mr-allowed").exists(), "no local roster is copied");
}

fn sha256_hex(b: &[u8]) -> String {
    let o = common::cmd("shasum").args(["-a", "256"]).stdin(std::process::Stdio::piped()).stdout(std::process::Stdio::piped()).spawn().unwrap();
    use std::io::Write;
    let mut o = o;
    o.stdin.take().unwrap().write_all(b).unwrap();
    String::from_utf8(o.wait_with_output().unwrap().stdout).unwrap().split_whitespace().next().unwrap().to_string()
}

fn lock_entry(p: &Path, rel: &str) -> Option<String> {
    std::fs::read_to_string(p.join(".keel/skills.lock")).unwrap().lines().find_map(|l| l.strip_suffix(&format!("  {rel}")).map(String::from))
}

/// B7: a skill file still as an older keel wrote it upgrades silently; an edited one asks as today.
#[test]
fn an_unedited_skill_from_an_older_build_upgrades_without_asking_and_an_edited_one_asks() {
    let d = fresh_repo();
    let p = d.path();
    let o = keel_in(p, &["init", "--codex-dsh"], "");
    assert!(text(&o).contains("created   .keel/skills.lock"), "{}", text(&o));
    let wf = p.join(".claude/skills/keel-workflow/SKILL.md");
    let shipped = std::fs::read(&wf).unwrap();
    assert_eq!(lock_entry(p, "keel-workflow/SKILL.md"), Some(sha256_hex(&shipped)), "the lock holds shasum -a 256 lines");

    // an older build: its bytes on disk and its hash in the lock
    let old = b"keel-workflow as an older keel shipped it\n";
    std::fs::write(&wf, old).unwrap();
    let lock = std::fs::read_to_string(p.join(".keel/skills.lock")).unwrap().replace(&sha256_hex(&shipped), &sha256_hex(old));
    std::fs::write(p.join(".keel/skills.lock"), lock).unwrap();
    // and a hand edit of another file
    let plan = p.join(".claude/skills/keel-plan/SKILL.md");
    let plan_shipped = std::fs::read(&plan).unwrap();
    std::fs::write(&plan, "my own edit\n").unwrap();

    let o = keel_in(p, &["init", "--codex-dsh"], "");
    let t = text(&o);
    assert!(o.status.success(), "{t}");
    assert!(t.contains("updated   .claude/skills/keel-workflow/SKILL.md (unedited since keel last wrote it)"), "{t}");
    assert!(!t.contains("keel-workflow/SKILL.md differs from this keel build"), "no prompt for the unedited file: {t}");
    assert_eq!(std::fs::read(&wf).unwrap(), shipped);
    assert!(t.contains("keel-plan/SKILL.md differs from this keel build") && t.contains("differs   .claude/skills/keel-plan/SKILL.md"), "{t}");
    assert_eq!(std::fs::read_to_string(&plan).unwrap(), "my own edit\n");
    assert_eq!(lock_entry(p, "keel-workflow/SKILL.md"), Some(sha256_hex(&shipped)), "the upgrade is recorded");
    assert_eq!(lock_entry(p, "keel-plan/SKILL.md"), Some(sha256_hex(&plan_shipped)), "a kept edit keeps its old entry, so it asks again");
    assert!(t.contains("updated   .keel/skills.lock"), "{t}");

    let o = keel_in(p, &["init", "--codex-dsh"], "");
    assert!(text(&o).contains("differs   .claude/skills/keel-plan/SKILL.md") && text(&o).contains("unchanged .keel/skills.lock"), "{}", text(&o));
}

/// Open point 2 of the WU plan: no lock appears while every skill matches and none exists (Keel's own tree).
#[test]
fn init_writes_no_lock_while_every_skill_matches_and_none_exists() {
    let d = fresh_repo();
    let p = d.path();
    assert!(keel_in(p, &["init", "--codex-dsh"], "").status.success());
    std::fs::remove_file(p.join(".keel/skills.lock")).unwrap();
    let o = keel_in(p, &["init", "--codex-dsh"], "");
    assert!(o.status.success() && !p.join(".keel/skills.lock").exists(), "{}", text(&o));
}

fn ok(d: &Path, a: &[&str]) -> String {
    let o = git_in(d, a);
    assert!(o.status.success(), "git {a:?}: {}", text(&o));
    String::from_utf8_lossy(&o.stdout).trim().to_string()
}

/// A dir holding only links to the given programs from the current PATH, plus extra scripts.
fn bin_dir(root: &Path, links: &[&str], scripts: &[(&str, &str)]) -> std::path::PathBuf {
    use std::os::unix::fs::PermissionsExt;
    let bin = root.join("bin");
    std::fs::create_dir_all(&bin).unwrap();
    for l in links {
        let w = common::cmd("sh").args(["-c", &format!("command -v {l}")]).output().unwrap();
        let real = String::from_utf8(w.stdout).unwrap().trim().to_string();
        assert!(!real.is_empty(), "{l} not on PATH");
        std::os::unix::fs::symlink(real, bin.join(l)).unwrap();
    }
    for (name, body) in scripts {
        std::fs::write(bin.join(name), body).unwrap();
        std::fs::set_permissions(bin.join(name), std::fs::Permissions::from_mode(0o755)).unwrap();
    }
    bin
}

#[test]
fn init_without_keel_on_path_names_the_install_page() {
    let d = fresh_repo();
    let tools = TempDir::new().unwrap();
    let bin = bin_dir(tools.path(), &["git", "sh"], &[]);
    let home = TempDir::new().unwrap();
    let o = common::cmd(env!("CARGO_BIN_EXE_keel"))
        .arg("init")
        .current_dir(d.path())
        .env("HOME", home.path())
        .env("PATH", &bin)
        .stdin(std::process::Stdio::null())
        .output()
        .unwrap();
    let t = text(&o);
    assert!(t.contains("warning: keel is not on PATH"), "{t}");
    assert!(t.contains("https://github.com/lesslucifer/Keel/blob/main/docs/install.html"), "{t}");
}

/// Open point 6: another program named keel first on PATH - init warns, a git hook refuses.
#[test]
fn a_foreign_keel_on_path_makes_init_warn_and_a_git_hook_refuse() {
    let d = fresh_repo();
    let p = d.path();
    let tools = TempDir::new().unwrap();
    let fake = bin_dir(tools.path(), &[], &[("keel", "#!/bin/sh\necho 'keel.so 1.2.3'\n")]);
    let path = common::path_with(&fake);
    let home = TempDir::new().unwrap();
    let o = common::cmd(env!("CARGO_BIN_EXE_keel"))
        .arg("init")
        .current_dir(p)
        .env("HOME", home.path())
        .env("PATH", &path)
        .stdin(std::process::Stdio::null())
        .output()
        .unwrap();
    let t = text(&o);
    assert!(o.status.success(), "{t}");
    assert!(t.contains(&format!("warning: {} is not Keel", fake.join("keel").display())) && t.contains("the git hooks refuse"), "{t}");

    ok(p, &["switch", "-q", "-c", "wu/x/y"]);
    let commit = |path: &str| {
        common::cmd("git")
            .args(["commit", "-q", "--allow-empty", "-m", "c"])
            .current_dir(p)
            .env("HOME", home.path())
            .env("PATH", path)
            .envs(common::TESTER)
            .output()
            .unwrap()
    };
    let o = commit(&path);
    let t = text(&o);
    assert!(!o.status.success(), "a hook must refuse a foreign keel: {t}");
    assert!(t.contains("is not Keel") && t.contains("docs/install.html"), "{t}");

    let keel_first = format!("{}:{path}", Path::new(env!("CARGO_BIN_EXE_keel")).parent().unwrap().display());
    // Nothing is committed yet: the staged rules judge the first commit (E-KEELFIX.W1).
    ok(p, &["add", ".keel/config.toml"]);
    let o = commit(&keel_first);
    assert!(o.status.success(), "with Keel first the hook runs: {}", text(&o));
}

/// An unreadable lock (a directory, or not UTF-8) is kept and said so, never overwritten, and init
/// carries on through project-router, settings and the hooks, as for any unreadable path.
#[test]
fn an_unreadable_lock_is_kept_and_init_finishes() {
    for plant in ["dir", "bytes"] {
        let d = fresh_repo();
        let p = d.path();
        let lock = p.join(".keel/skills.lock");
        std::fs::create_dir_all(p.join(".keel")).unwrap();
        match plant {
            "dir" => std::fs::create_dir(&lock).unwrap(),
            _ => std::fs::write(&lock, b"\xff\xfe not utf-8\n").unwrap(),
        }
        let o = keel_in(p, &["init", "--codex-dsh"], "");
        let t = text(&o);
        assert!(o.status.success(), "{plant}: {t}");
        assert!(t.contains("kept      .keel/skills.lock (exists but is not a readable file"), "{plant}: {t}");
        assert!(t.contains("created   .claude/skills/keel-workflow/SKILL.md"), "{plant}: {t}");
        assert!(p.join(".claude/skills/project-router/SKILL.md").exists() && p.join(".claude/settings.json").exists(), "{plant}: {t}");
        assert!(t.contains("hooks installed"), "{plant}: {t}");
        match plant {
            "dir" => assert!(lock.is_dir()),
            _ => assert_eq!(std::fs::read(&lock).unwrap(), b"\xff\xfe not utf-8\n"),
        }
    }
}

/// Review r2 blocker: a `.keel/skills.lock` that is a symlink is kept as found - init never reads or
/// writes through it, so a plain init cannot overwrite the link's target with lock text.
#[test]
fn a_symlinked_lock_is_kept_and_its_target_untouched() {
    let d = fresh_repo();
    let p = d.path();
    let elsewhere = TempDir::new().unwrap();
    let target = elsewhere.path().join("notes.txt");
    let sentinel = "my own notes, not a lock\n";
    std::fs::write(&target, sentinel).unwrap();
    std::fs::create_dir_all(p.join(".keel")).unwrap();
    std::os::unix::fs::symlink(&target, p.join(".keel/skills.lock")).unwrap();

    let o = keel_in(p, &["init", "--codex-dsh"], "");
    let t = text(&o);
    assert!(o.status.success(), "{t}");
    assert!(t.contains("kept      .keel/skills.lock") && t.contains("symlink"), "the link is reported: {t}");
    assert_eq!(std::fs::read_to_string(&target).unwrap(), sentinel, "init wrote through the link");
    assert_eq!(std::fs::read_link(p.join(".keel/skills.lock")).unwrap(), target);
    assert!(t.contains("next:"), "init finished: {t}");
    assert!(p.join(".claude/skills/project-router/SKILL.md").exists() && p.join(".claude/settings.json").exists(), "{t}");
}

/// Review r2 important: a lock that is readable but not writable, whose body must change, is kept and
/// reported; init finishes wiring the clone instead of stopping at the lock write.
#[test]
fn a_read_only_lock_is_kept_and_init_finishes() {
    use std::os::unix::fs::PermissionsExt;
    let d = fresh_repo();
    let p = d.path();
    assert!(keel_in(p, &["init", "--codex-dsh"], "").status.success());
    let wf = p.join(".claude/skills/keel-workflow/SKILL.md");
    let shipped = std::fs::read(&wf).unwrap();
    let old = b"keel-workflow before the upgrade\n";
    std::fs::write(&wf, old).unwrap();
    let lock_path = p.join(".keel/skills.lock");
    let lock = std::fs::read_to_string(&lock_path).unwrap().replace(&sha256_hex(&shipped), &sha256_hex(old));
    std::fs::write(&lock_path, &lock).unwrap();
    std::fs::set_permissions(&lock_path, std::fs::Permissions::from_mode(0o444)).unwrap();

    let o = keel_in(p, &["init", "--codex-dsh"], "");
    let t = text(&o);
    assert!(o.status.success(), "the lock write must not end init: {t}");
    assert!(t.contains("updated   .claude/skills/keel-workflow/SKILL.md"), "{t}");
    assert!(t.contains("kept      .keel/skills.lock") && t.contains("not writable"), "the failed write is reported: {t}");
    assert!(t.contains("next:"), "init finished: {t}");
    assert!(p.join(".claude/skills/project-router/SKILL.md").exists() && p.join(".codex/hooks.json").exists(), "{t}");
    assert_eq!(std::fs::read_to_string(&lock_path).unwrap(), lock, "the old lock is kept");
}

/// A lock write that cannot start must leave the old lock and say so. The bytes go through a
/// temporary file and a rename, so nothing can truncate the lock and still report it "kept"
/// (E-SEED3 review round 1 nit: W5's cr note recorded this as fixed and it never landed).
#[test]
fn a_lock_write_that_cannot_start_leaves_the_old_lock() {
    let d = fresh_repo();
    let p = d.path();
    assert!(keel_in(p, &["init", "--codex-dsh"], "").status.success());
    let wf = p.join(".claude/skills/keel-workflow/SKILL.md");
    let shipped = std::fs::read(&wf).unwrap();
    let old = b"keel-workflow before the upgrade\n";
    std::fs::write(&wf, old).unwrap();
    let lock_path = p.join(".keel/skills.lock");
    let lock = std::fs::read_to_string(&lock_path).unwrap().replace(&sha256_hex(&shipped), &sha256_hex(old));
    std::fs::write(&lock_path, &lock).unwrap();
    // The write's temporary path is taken, so the write cannot start; the lock itself is untouched.
    std::fs::create_dir(p.join(".keel/skills.lock.tmp")).unwrap();

    let o = keel_in(p, &["init", "--codex-dsh"], "");
    let t = text(&o);
    assert!(o.status.success(), "a lock write that fails must not end init: {t}");
    assert!(t.contains("updated   .claude/skills/keel-workflow/SKILL.md"), "{t}");
    assert!(t.contains("kept      .keel/skills.lock") && t.contains("not writable"), "{t}");
    assert_eq!(std::fs::read_to_string(&lock_path).unwrap(), lock, "the old lock is kept");
}

/// The harness hooks, as installed, do nothing with a foreign keel first on PATH: exit 0, no verify-doc.
#[test]
fn harness_hooks_exit_0_and_never_call_verify_doc_on_a_foreign_keel() {
    let d = fresh_repo();
    let p = d.path();
    assert!(keel(p, &["hooks", "install"]).status.success());
    std::fs::create_dir_all(p.join("docs")).unwrap();
    std::fs::write(p.join("docs/x.html"), "<html></html>").unwrap();
    let tools = TempDir::new().unwrap();
    let log = tools.path().join("calls");
    let fake = bin_dir(tools.path(), &[], &[("keel", &format!("#!/bin/sh\necho \"$*\" >> '{}'\necho 'keel.so 1.2.3'\n", log.display()))]);
    let path = common::path_with(&fake);
    let home = TempDir::new().unwrap();
    let hooks = p.join(".git/keel-hooks");
    for (hook, stdin) in [("verify-doc-post", r#"{"tool_input":{"file_path":"docs/x.html"}}"#), ("verify-doc-stop", "{}")] {
        use std::io::Write;
        let mut c = common::cmd("sh")
            .arg(hooks.join(hook))
            .current_dir(p)
            .env("HOME", home.path())
            .env("PATH", &path)
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .spawn()
            .unwrap();
        c.stdin.take().unwrap().write_all(stdin.as_bytes()).unwrap();
        let o = c.wait_with_output().unwrap();
        assert_eq!(o.status.code(), Some(0), "{hook}: {}", text(&o));
        let calls = std::fs::read_to_string(&log).unwrap_or_default();
        assert!(calls.lines().all(|l| l == "--version"), "{hook} called the foreign keel with more than --version: {calls:?}");
        assert!(calls.lines().count() >= 1, "{hook} never checked the keel on PATH: {calls:?}");
        std::fs::remove_file(&log).unwrap();
    }
}

/// E-APPLIST.W3 (K4): the router skill, in both copies, says how the router writes the update log and
/// when. The stages are the router guard's own (`app_shapes` in scripts/router-guard.jq), each with
/// its row in commands.md's table and that row's moment; every router-app.sh command of the table,
/// its placeholders filled, is one the guard admits for the router. The header keys are the sender's
/// own (`HEADER` in scripts/notify-owner.py), and the skill's example header is one the sender reads.
#[test]
fn router_skill_names_each_stage_and_its_moment() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"));
    let guard = std::fs::read_to_string(root.join("scripts/router-guard.jq")).unwrap();
    let shapes = guard.lines().find(|l| l.starts_with("def app_shapes:")).expect("the guard has no app_shapes");
    let stages: Vec<String> = regex::Regex::new(r"stage E-\S+ \(([a-z|-]+)\)").unwrap().captures(shapes).expect("app_shapes holds no stage words")[1]
        .split('|')
        .map(str::to_string)
        .collect();
    assert!(stages.len() >= 5, "{stages:?}");
    // each command's moment: words its When cell must carry (a stage the guard gains needs a row here)
    let moment = |command: &str| -> &'static [&'static str] {
        match command {
            "start <router-name>" => &["first start", "restart", "compaction"],
            "stage <wu> plan-in-work" => &["planning worker", "dispatched"],
            "stage <wu> plan-to-read <tip>" => &["plan is verified", "ask"],
            "stage <wu> plan-approved <tip>" => &["owner approves the plan"],
            "stage <wu> building" => &["build worker", "dispatched"],
            "stage <wu> in-review <tip>" => &["review worker", "every round"],
            "del wu/<wu>/stage" => &["merged into its epic"],
            "del question/<id>" => &["answer", "default"],
            // E-APPHIST.W1: the three verbs the guard gained
            "show items" => &["catch-up", "read only"],
            "item note <code>" => &["each step", "Write", "note draft"],
            "item worker <code> <worker-name>" => &["start a worker", "item"],
            other => panic!("commands.md names a router-app.sh command with no expected moment: {other:?}"),
        }
    };
    let (keys, example_reads) = sender_reads_the_skills_header(root);
    for dir in ["skills/keel-router", ".claude/skills/keel-router"] {
        let skill = std::fs::read_to_string(root.join(dir).join("SKILL.md")).unwrap();
        let commands = std::fs::read_to_string(root.join(dir).join("references/commands.md")).unwrap();
        let mut rows = std::collections::BTreeMap::new();
        for line in commands.lines().filter(|l| l.starts_with("| ") && l.contains("| `keel router app ")) {
            let (when, command) = line.trim_end_matches(" |").rsplit_once(" | ").unwrap();
            let command = command.trim_matches('`').strip_prefix("keel router app ").unwrap();
            rows.insert(command.to_string(), when.trim_start_matches("| ").to_string());
        }
        let mut expected = vec!["start <router-name>".to_string(), "del wu/<wu>/stage".to_string(), "del question/<id>".to_string()];
        // E-APPHIST.W1: the guard's three added shapes, each with its row (admission is checked below)
        expected.extend(["show items", "item note <code>", "item worker <code> <worker-name>"].map(String::from));
        for stage in &stages {
            let row = rows
                .keys()
                .find(|c| c.starts_with(&format!("stage <wu> {stage}")))
                .unwrap_or_else(|| panic!("{dir}/references/commands.md has no row for the guard's stage {stage}"));
            expected.push(row.clone());
        }
        assert_eq!(rows.len(), expected.len(), "{dir}: the table's router-app.sh rows {:?} are not the guard's {expected:?}", rows.keys().collect::<Vec<_>>());
        for (command, when) in &rows {
            assert!(expected.contains(command), "{dir}: the table names {command:?}, not one of {expected:?}");
            for word in moment(command) {
                assert!(when.contains(word), "{dir}: the moment of `{command}` does not say {word:?}: {when:?}");
            }
            let filled = format!("keel router app {command}")
                .replace("<router-name>", "keel-1c")
                .replace("<wu>", "E-APPLIST.W3")
                .replace("<tip>", "477949f")
                .replace("<id>", "link-scheme")
                .replace("<code>", "e-apphist-w1")
                .replace("<worker-name>", "e-apphist-w1-build");
            assert!(router_guard_admits(root, &filled), "{dir}: the router guard denies the table's command {filled:?}");
        }
        // the watchdog's note (free text) and a bare note verb are never the router's
        for denied in [
            "keel router app note e-apphist-w1 watchdog text",
            "keel router app item note",
            "keel router app item worker e-apphist-w1",
            "keel router app show items extra",
        ] {
            assert!(!router_guard_admits(root, denied), "{dir}: the router guard admits {denied:?}");
        }
        for key in &keys {
            let line = format!("`{key}: <");
            assert!(skill.contains(&line) && commands.contains(&line), "{dir} does not teach the sender's header key {key:?}");
        }
        assert!(skill.contains("keel router app") && skill.contains("references/commands.md"), "{dir}/SKILL.md does not point at the update log's moments");
    }
    assert!(example_reads, "the sender does not read the skill's example header as a work unit and a question");
}

/// The router guard's verdict on one Bash command run by the router: true when admitted.
fn router_guard_admits(root: &Path, command: &str) -> bool {
    let event = serde_json::json!({"agent_type": "router", "tool_name": "Bash", "tool_input": {"command": command}, "cwd": "/r"});
    let mut p = common::cmd("jq")
        .args(["-c", "-f"])
        .arg(root.join("scripts/router-guard.jq"))
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .spawn()
        .unwrap();
    std::io::Write::write_all(&mut p.stdin.take().unwrap(), event.to_string().as_bytes()).unwrap();
    let o = p.wait_with_output().unwrap();
    assert!(o.status.success(), "the guard errored on {command:?}: {}", String::from_utf8_lossy(&o.stderr));
    o.stdout.iter().all(u8::is_ascii_whitespace)
}

/// The sender's header keys, read from its `HEADER` pattern, and whether it reads the shipped skill's
/// example header (commands.md's example block) as a work unit and a question.
fn sender_reads_the_skills_header(root: &Path) -> (Vec<String>, bool) {
    let commands = std::fs::read_to_string(root.join("skills/keel-router/references/commands.md")).unwrap();
    let at = commands.find("```\nwu: ").expect("commands.md has no example header block") + 4;
    let example = &commands[at..at + commands[at..].find("```").unwrap()];
    let drive = "import importlib.util, json, sys\nsys.dont_write_bytecode = True\nspec = importlib.util.spec_from_file_location('notify_owner', sys.argv[1])\nm = importlib.util.module_from_spec(spec)\nspec.loader.exec_module(m)\np = m.parse_body(sys.stdin.read())\nprint(json.dumps({'pattern': m.HEADER.pattern, 'wu': p['wu'], 'question': p['question']}))";
    let mut p = common::cmd("python3")
        .args(["-c", drive])
        .arg(root.join("scripts/notify-owner.py"))
        .env("PYTHONDONTWRITEBYTECODE", "1")
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .spawn()
        .unwrap();
    std::io::Write::write_all(&mut p.stdin.take().unwrap(), example.as_bytes()).unwrap();
    let o = p.wait_with_output().unwrap();
    assert!(o.status.success(), "the sender could not read the skill's example header: {}", String::from_utf8_lossy(&o.stderr));
    let got: serde_json::Value = serde_json::from_slice(&o.stdout).unwrap();
    let pattern = got["pattern"].as_str().unwrap();
    let keys: Vec<String> =
        regex::Regex::new(r"^\(([a-z|]+)\):").unwrap().captures(pattern).unwrap_or_else(|| panic!("the sender's HEADER is not (key|key):: {pattern}"))[1]
            .split('|')
            .map(str::to_string)
            .collect();
    assert!(keys.len() >= 2, "{keys:?}");
    (keys, got["wu"].is_string() && got["question"].is_string())
}

/// The self-hosted router skill is the shipped one: every file under skills/keel-router is
/// byte-equal to its copy under .claude/skills/keel-router, and neither has a file the other lacks.
#[test]
fn every_keel_router_file_equals_its_self_hosted_copy() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"));
    let (mut shipped, mut hosted) = (BTreeMap::new(), BTreeMap::new());
    files(&root.join("skills/keel-router"), &root.join("skills/keel-router"), &mut shipped);
    files(&root.join(".claude/skills/keel-router"), &root.join(".claude/skills/keel-router"), &mut hosted);
    assert!(shipped.len() >= 9, "the shipped router skill has {} files", shipped.len());
    assert_eq!(shipped.keys().collect::<Vec<_>>(), hosted.keys().collect::<Vec<_>>(), "the two copies hold different files");
    for (f, body) in &shipped {
        assert!(hosted.get(f) == Some(body), "skills/keel-router/{f} and .claude/skills/keel-router/{f} differ");
    }
}

/// project-router's rule-file list is the committed config's: every `rule_bearing` entry of
/// .keel/config.toml is named in its "WU with a rule-bearing file" line.
#[test]
fn project_router_names_every_rule_file() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"));
    let config: toml::Value = toml::from_str(&std::fs::read_to_string(root.join(".keel/config.toml")).unwrap()).unwrap();
    let rules: Vec<&str> = config["rule_bearing"].as_array().unwrap().iter().map(|v| v.as_str().unwrap()).collect();
    assert!(rules.len() >= 10, "{rules:?}");
    let skill = std::fs::read_to_string(root.join(".claude/skills/project-router/SKILL.md")).unwrap();
    let line = skill.lines().find(|l| l.starts_with("- **WU with a rule-bearing file**")).expect("project-router has no rule-file line");
    let missing: Vec<&&str> = rules.iter().filter(|r| !line.contains(&format!("`{r}`"))).collect();
    assert!(missing.is_empty(), "project-router's rule-file line omits {missing:?}");
}
