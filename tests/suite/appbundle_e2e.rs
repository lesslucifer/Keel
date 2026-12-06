//! E-APPBUNDLE epic test (DEC-102), through the built binary, a temporary HOME and no network: a repository that holds only
//! Keel's policy, the signer roster and one CLAUDE.md line - none of Keel's skills, scripts, settings or personas - runs
//! a whole WU through the gate. The Keel folder (`keel bundle write`) is where everything else comes from: `keel link`
//! points ~/.keel at it, the plugin's doc hook refuses a red page at the write, a pin above this keel is refused with the
//! upgrade line, and the final tree holds no Keel file but the policy, the roster, the CLAUDE.md line and the docs.
compiled!();

use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Output, Stdio};
use tempfile::TempDir;

use crate::common;

const KEEL: &str = env!("CARGO_BIN_EXE_keel");

fn run(prog: &str, d: &Path, a: &[&str], stdin: &str, env: &[(&str, &Path)]) -> Output {
    let bin = Path::new(KEEL).parent().unwrap().to_owned();
    let mut c = common::cmd(prog);
    c.args(a).current_dir(d).env("PATH", common::path_with(bin)).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    for (k, v) in env {
        c.env(k, v);
    }
    let mut c = c.spawn().unwrap();
    c.stdin.take().unwrap().write_all(stdin.as_bytes()).unwrap();
    c.wait_with_output().unwrap()
}

fn text(o: &Output) -> String {
    format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr))
}

struct World {
    repo: PathBuf,
    home: PathBuf,
    folder: PathBuf,
    _d: TempDir,
}

impl World {
    fn git(&self, a: &[&str]) -> String {
        let o = run("git", &self.repo, a, "", &[]);
        assert!(o.status.success(), "git {a:?}: {}", text(&o));
        String::from_utf8(o.stdout).unwrap().trim().to_string()
    }

    /// keel as the Keel folder's own binary runs it: HOME the temporary one, KEEL_HOME the folder.
    fn keel(&self, a: &[&str], input: &str) -> Output {
        run(KEEL, &self.repo, a, input, &[("HOME", &self.home), ("KEEL_HOME", &self.folder)])
    }

    fn ok(&self, a: &[&str], input: &str) -> Output {
        let o = self.keel(a, input);
        assert!(o.status.success(), "keel {a:?}: {}", text(&o));
        o
    }

    fn put(&self, rel: &str, body: &str) {
        let f = self.repo.join(rel);
        std::fs::create_dir_all(f.parent().unwrap()).unwrap();
        std::fs::write(f, body).unwrap();
    }

    fn commit(&self, msg: &str) {
        self.git(&["add", "-A"]);
        self.git(&["commit", "-qm", msg]);
    }
}

fn page(title: &str) -> String {
    format!("<!DOCTYPE html>\n<html lang=\"en\">\n<head><meta charset=\"utf-8\"><title>{title}</title></head>\n<body><main><h2 id=\"what\">What happened</h2><p>{title}: done.</p></main></body>\n</html>\n")
}

/// A finished page the doc check turns red: its link points at nothing.
const RED: &str = r#"<html data-status="ready"><body><a href="nowhere.html">no target</a></body></html>"#;

const WU_PLAN: &str = r#"artifact: wu-plan
status: ready
id: E-X.W1
epic: E-X
title: What this part changes
date: "2026-12-06"
page: 2026-12-06-x-w1-plan.html
requirement: After W1, a returns one.
maps-to: E-X.W1
expected:
  - a returns one.
test-plan:
  unit: the function
  integration: the function through its test
  e2e: none, the epic's test covers it
"#;

const WU_RESULT: &str = r#"artifact: wu-result
status: ready
id: E-X.W1
epic: E-X
title: What this part changed
date: "2026-12-06"
page: 2026-12-06-x-w1-result.html
outcome: Delivered.
deviations: none
evidence:
  tests: tests/test_a.py
distillation: docs/decisions/x.html
follow-ups: none
"#;

/// The tree of tracked files, sorted.
fn tracked(w: &World) -> Vec<String> {
    w.git(&["ls-files"]).lines().map(String::from).collect()
}

#[test]
fn epic_a_repository_with_only_keels_policy_runs_a_whole_wu_through_the_gate_from_the_apps_keel_folder() {
    let d = TempDir::new().unwrap();
    let base = d.path().canonicalize().unwrap();
    let (repo, home, folder) = (base.join("repo"), base.join("home"), base.join("keel-folder"));
    std::fs::create_dir_all(&repo).unwrap();
    std::fs::create_dir_all(&home).unwrap();
    let w = World { repo, home, folder, _d: d };

    // ── the app's Keel folder, and its link: what the packaged app writes and runs at every start ────────
    let o = run(KEEL, &base, &["bundle", "write", w.folder.to_str().unwrap()], "", &[("HOME", &w.home)]);
    assert!(o.status.success(), "{}", text(&o));
    let bundled = w.folder.join("bin/keel");
    assert!(bundled.is_file());
    // The packaged app runs <Resources>/keel/bin/keel link with no KEEL_HOME: the folder is two levels above the binary.
    let o = run(bundled.to_str().unwrap(), &base, &["link"], "", &[("HOME", &w.home)]);
    assert!(o.status.success(), "{}", text(&o));
    assert_eq!(std::fs::read_link(w.home.join(".keel/bin/keel")).unwrap(), bundled);
    assert_eq!(std::fs::read_link(w.home.join(".keel/app")).unwrap(), w.folder);

    // ── Add project on a draft: no Keel file at all, so keel init, which writes the minimum ───────────────
    w.git(&["init", "-q", "-b", "main"]);
    w.git(&["config", "user.email", "t@t"]);
    w.git(&["config", "user.name", "t"]);
    w.put("README", "a project keel adopted\n");
    w.ok(&["init"], "");
    let written = w.git(&["status", "--porcelain", "--untracked-files=all"]);
    for expected in [".keel/config.toml", ".gitignore", "CLAUDE.md", "README"] {
        assert!(written.contains(expected), "{expected} missing from {written}");
    }
    for never in [".claude", ".agents", ".codex", "AGENTS.md", "skills.lock", "scripts"] {
        assert!(!written.contains(never), "init wrote {never}: {written}");
    }
    assert!(std::fs::read_to_string(w.repo.join("CLAUDE.md")).unwrap().lines().any(|l| l == "@~/.keel/app/keel.md"));
    // The owner adjusts the check commands, registers as signer and commits the policy and the roster.
    let cfg = std::fs::read_to_string(w.repo.join(".keel/config.toml")).unwrap();
    let cfg: String = cfg
        .lines()
        .map(|l| {
            if l.starts_with("code_paths") {
                "code_paths = [\"src/\", \"tests/\"]".to_string()
            } else if l.starts_with("lint = ") || l.starts_with("test = ") {
                format!("{} = \"true\"", l.split(' ').next().unwrap())
            } else {
                l.to_string()
            }
        })
        .collect::<Vec<_>>()
        .join("\n");
    w.put(".keel/config.toml", &format!("{cfg}\n"));
    w.ok(&["mr", "setup", "--as", "t"], "");
    w.git(&["add", "-A"]);
    w.git(&["commit", "-q", "--no-verify", "-m", "base: the policy, the roster and the CLAUDE.md line"]);
    w.git(&["switch", "-q", "-c", "epic/E-X"]);

    // ── the plugin's doc hook, from the Keel folder, refuses a red page at the write ──────────────────────
    let post = w.folder.join("plugin/hooks/verify-doc-post.sh");
    assert!(post.is_file(), "the plugin carries the doc check");
    w.put("docs/work/2026-12-06-x-red.html", RED);
    let payload = format!(r#"{{"tool_input":{{"file_path":"{}"}}}}"#, w.repo.join("docs/work/2026-12-06-x-red.html").display());
    let o = run("sh", &w.repo, &[post.to_str().unwrap()], &payload, &[("HOME", &w.home)]);
    assert_eq!(o.status.code(), Some(2), "the red page passed the plugin's hook: {}", text(&o));
    assert!(text(&o).contains("nowhere.html"), "{}", text(&o));
    std::fs::remove_file(w.repo.join("docs/work/2026-12-06-x-red.html")).unwrap();

    // ── a WU: its plan pair, code, test and result pair, noted, signed with the test key and merged ───────
    w.git(&["switch", "-q", "-c", "wu/E-X/w1"]);
    let (plan, plan_data) = ("docs/work/2026-12-06-x-w1-plan.html", "docs/work/2026-12-06-x-w1-plan.yaml");
    let (result, result_data) = ("docs/work/2026-12-06-x-w1-result.html", "docs/work/2026-12-06-x-w1-result.yaml");
    w.put(plan, &page("E-X.W1 plan"));
    w.put(plan_data, WU_PLAN);
    w.put(result, &page("E-X.W1 result"));
    w.put(result_data, WU_RESULT);
    w.put("src/a.py", "def a():\n    return 1\n");
    w.put("tests/test_a.py", "def test_a():\n    assert 1\n");
    w.ok(&["verify-doc", plan, plan_data, result, result_data], "");
    w.commit("feat(E-X.W1): a returns one");
    w.ok(&["notes", "write", "test"], r#"{"integration":{"files":["tests/test_a.py"],"covers":"a returns one"}}"#);
    w.ok(&["notes", "write", "doc"], "");
    w.ok(&["notes", "write", "cr", "--verdict", "PASS"], "");
    let o = w.ok(&["mr", "confirm", "wu", "--as", "t"], "");
    assert!(text(&o).contains(result), "the sign-off names the result page: {}", text(&o));
    w.git(&["switch", "-q", "epic/E-X"]);
    let o =
        run("git", &w.repo, &["merge", "-q", "--no-ff", "-m", "Merge E-X.W1: a returns one", "wu/E-X/w1"], "", &[("HOME", &w.home), ("KEEL_HOME", &w.folder)]);
    assert!(o.status.success(), "the WU did not pass the merge gate: {}", text(&o));

    // ── the final tree: no Keel file beyond the policy, the roster, the CLAUDE.md line and the docs ───────
    let files = tracked(&w);
    for f in &files {
        let known = [".keel/config.toml", ".keel/mr-allowed", "CLAUDE.md", ".gitignore", "README", "src/a.py", "tests/test_a.py"].contains(&f.as_str())
            || f.starts_with("docs/work/");
        assert!(known, "a file Keel should carry in the app is in the project: {f}\n{files:?}");
    }
    for never in [".claude/", ".agents", ".codex", "AGENTS.md", ".keel/skills.lock", "scripts/"] {
        assert!(!files.iter().any(|f| f.starts_with(never) || f == never), "{never} is tracked: {files:?}");
    }

    // ── a pin above this keel: the next commit is refused, and keel prints both versions and the upgrade line ──
    let cfg = std::fs::read_to_string(w.repo.join(".keel/config.toml")).unwrap();
    let pinned: String =
        cfg.lines().map(|l| if l.starts_with("requires = ") { "requires = \"9.9\"".to_string() } else { l.to_string() }).collect::<Vec<_>>().join("\n");
    assert_ne!(pinned.trim(), cfg.trim(), "init wrote no [keel] requires to raise");
    w.put(".keel/config.toml", &format!("{pinned}\n"));
    w.git(&["add", ".keel/config.toml"]);
    w.git(&["commit", "-q", "--no-verify", "-m", "pin a newer keel"]);
    w.put("src/b.py", "def b():\n    return 2\n");
    w.git(&["add", "src/b.py"]);
    let o = run("git", &w.repo, &["commit", "-qm", "the next commit"], "", &[("HOME", &w.home), ("KEEL_HOME", &w.folder)]);
    assert!(!o.status.success(), "a commit passed under a pin above keel: {}", text(&o));
    let refusal = text(&o);
    assert!(refusal.contains("needs Keel 9.9 or newer") && refusal.contains(env!("CARGO_PKG_VERSION")), "both versions: {refusal}");
    assert!(
        refusal.to_ascii_lowercase().contains("upgrade") || refusal.contains("cargo install") || refusal.contains("pnpm make"),
        "the upgrade line: {refusal}"
    );
    // Add project reads the same refusal through a read that writes nothing.
    let o = w.keel(&["mr", "roster", "commit"], "");
    assert_eq!(o.status.code(), Some(1), "{}", text(&o));
    assert!(text(&o).contains("keel: refused - this project needs Keel 9.9 or newer"), "{}", text(&o));
}
