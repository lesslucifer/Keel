//! `keel check` (UC-GATE-4): lint alone, then the named stages side by side, each cached by the
//! paths it reads (E-APPCHECK.W2); the push gate runs them one after the other (E-PUSHGATE.W1).

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use serde::Deserialize;

use crate::{git, git_dir, no_git_env, sh, Config};

#[derive(Deserialize)]
pub(crate) struct Check {
    pub(crate) lint: String,
    /// The pre-stage form: one test command, run as the stage `test` on the whole tree. Beside
    /// `[[check.stage]]` it is the fallback an older keel runs (it ignores the stages); this one runs the stages.
    pub(crate) test: Option<String>,
    pub(crate) lint_budget: Option<String>,
    #[serde(default, rename = "stage")]
    pub(crate) stages: Vec<StageCfg>,
}

#[derive(Deserialize, Clone)]
#[serde(deny_unknown_fields)]
pub(crate) struct StageCfg {
    pub(crate) name: String,
    pub(crate) run: String,
    pub(crate) budget: Option<String>,
    /// Git pathspecs the stage reads. Absent: the whole tree.
    pub(crate) paths: Option<Vec<String>>,
}

/// A stage ready to run: its budget parsed and its name checked.
#[derive(Debug, PartialEq)]
pub(crate) struct Stage {
    pub(crate) name: String,
    pub(crate) run: String,
    pub(crate) budget: Option<Duration>,
    pub(crate) paths: Option<Vec<String>>,
}

/// How the stages that need a run share the machine. The push gate runs while other work goes on (a
/// router, workers, the owner's apps) and two whole suites at once starve under that load; a commit,
/// a merge and `keel check` keep the faster side-by-side run.
#[derive(Clone, Copy, PartialEq, Debug)]
pub(crate) enum Order {
    SideBySide,
    OneByOne,
}

/// `"25s"`, `"1.5s"`, `"2m"`, `"500ms"` - a time budget.
pub(crate) fn parse_budget(s: &str) -> Result<Duration, String> {
    let s = s.trim();
    let bad = || format!("bad budget \"{s}\" (write e.g. \"25s\", \"2m\", \"500ms\")");
    let (num, mult) = if let Some(n) = s.strip_suffix("ms") {
        (n, 0.001)
    } else if let Some(n) = s.strip_suffix('s') {
        (n, 1.0)
    } else if let Some(n) = s.strip_suffix('m') {
        (n, 60.0)
    } else {
        return Err(bad());
    };
    let v: f64 = num.trim().parse().map_err(|_| bad())?;
    if !v.is_finite() || v <= 0.0 {
        return Err(bad());
    }
    Ok(Duration::from_secs_f64(v * mult))
}

/// The stages a `[check]` table names: its `[[check.stage]]` list, or its old `test` as one stage
/// named `test` on the whole tree. Both: the stages win, and `test` stays for older keel. Neither, a
/// duplicate or unsafe name, an empty path list or a bad budget: refused.
pub(crate) fn stages(c: &Check) -> Result<Vec<Stage>, String> {
    let list = match (&c.test, c.stages.is_empty()) {
        (None, true) => return Err("[check] has no test and no [[check.stage]] - set one".into()),
        (Some(t), true) => vec![StageCfg { name: "test".into(), run: t.clone(), budget: None, paths: None }],
        (_, false) => c.stages.clone(),
    };
    let mut out: Vec<Stage> = Vec::new();
    for s in list {
        let ok = !s.name.is_empty() && s.name != "lint" && s.name.chars().all(|ch| ch.is_ascii_alphanumeric() || ch == '-' || ch == '_');
        if !ok {
            return Err(format!("[[check.stage]] name \"{}\": use letters, digits, - or _ (and not \"lint\")", s.name));
        }
        if out.iter().any(|o| o.name == s.name) {
            return Err(format!("[[check.stage]] name \"{}\" is listed twice", s.name));
        }
        if s.paths.as_ref().is_some_and(|p| p.is_empty() || p.iter().any(|x| x.trim().is_empty())) {
            return Err(format!("[[check.stage]] \"{}\": paths is empty - drop it for the whole tree", s.name));
        }
        let budget = s.budget.as_deref().map(parse_budget).transpose().map_err(|e| format!("[[check.stage]] \"{}\": {e}", s.name))?;
        out.push(Stage { name: s.name, run: s.run, budget, paths: s.paths });
    }
    Ok(out)
}

/// A stage's cache key: what it reads (the whole tree's hash, or the hash of its paths' index
/// entries) plus its command plus the config file's hash. Pure, so the unit tests pin it.
pub(crate) fn stage_key(read: &str, run: &str, config_hash: &str) -> String {
    format!("{read}\n{run}\n{config_hash}")
}

pub(crate) fn sha256_hex(bytes: &[u8]) -> String {
    crate::notes::sha256(bytes).trim_start_matches("sha256:").to_string()
}

/// Seconds, as the report prints them.
pub(crate) fn secs(d: Duration) -> String {
    format!("{:.1} s", d.as_secs_f64())
}

/// A stage's report line, and its budget warning when it ran past it.
pub(crate) fn report(name: &str, green: bool, took: Duration, budget: Option<Duration>) -> Vec<String> {
    let b = budget.map(|b| format!(" (budget {})", secs(b))).unwrap_or_default();
    let mut lines = vec![format!("check {name}: {} {}{b}", if green { "green" } else { "RED" }, secs(took))];
    if let Some(b) = budget.filter(|b| took > *b) {
        lines.push(format!("check {name}: warning - {}, past its {} budget", secs(took), secs(b)));
    }
    lines
}

/// The whole working tree's hash (every tracked file plus the untracked, non-ignored ones) and, per
/// stage, the hash of what it reads - all from one copy of the real index, which stays untouched.
/// ponytail: untracked ignored files (build output, a local .env) are outside the key; a check that
/// reads one is not vouched for by its tree - track it (git add -f) to make it count.
fn keys(repo: &Path, stages: &[Stage], full: bool) -> Result<(String, Vec<Result<String, String>>), String> {
    // One name per run: two checks on one git dir (worktrees share it) never touch each other's index.
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    let gd = git_dir(repo)?;
    sweep_stale_indexes(&gd, STALE_INDEX_AGE);
    let idx = gd.join(format!("keel-tmp-index.{}.{nanos}", std::process::id()));
    let _ = std::fs::copy(repo.join(git(repo, &["rev-parse", "--git-path", "index"], &[])?), &idx);
    let e = [("GIT_INDEX_FILE", idx.as_path())];
    let built = (|| {
        git(repo, &["add", "-A"], &e)?;
        let tree = git(repo, &["write-tree"], &e)?;
        let per = stages
            .iter()
            .map(|s| match (&s.paths, full) {
                (Some(p), false) => {
                    let mut a = vec!["ls-files", "-s", "--"];
                    a.extend(p.iter().map(String::as_str));
                    let listed = git(repo, &a, &e)?;
                    if listed.is_empty() {
                        Err(format!("its paths {p:?} match no file - fix them in .keel/config.toml"))
                    } else {
                        Ok(format!("paths {}", sha256_hex(listed.as_bytes())))
                    }
                }
                _ => Ok(format!("tree {tree}")),
            })
            .collect();
        Ok((tree, per))
    })();
    let _ = std::fs::remove_file(&idx);
    built
}

/// A temp index untouched this long belongs to a run that was killed (a live one lives for its
/// `git add` and `ls-files`, seconds), so the next check removes it.
const STALE_INDEX_AGE: Duration = Duration::from_secs(3600);

/// Removes `keel-tmp-index.*` files in the git dir last written more than `age` ago; a younger
/// one may be a concurrent run's and is left alone.
fn sweep_stale_indexes(git_dir: &Path, age: Duration) {
    let Ok(entries) = std::fs::read_dir(git_dir) else { return };
    for e in entries.flatten() {
        let stale = e.file_name().to_string_lossy().starts_with("keel-tmp-index.")
            && e.metadata().and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).is_some_and(|el| el > age);
        if stale {
            let _ = std::fs::remove_file(e.path());
        }
    }
}

/// Per-stage caches, one file per stage. A new name: a keel built before the stages writes its own
/// cache as the file `<git dir>/keel-check-green`, and that name is never touched here, so both keels
/// keep working in one checkout.
fn cache_dir(repo: &Path) -> Result<PathBuf, String> {
    let dir = git_dir(repo)?.join("keel-check-cache");
    std::fs::create_dir_all(&dir).map_err(|e| format!("keel: cache dir: {e}"))?;
    Ok(dir)
}

/// A stage: stdout and stderr both into one spool file (their order kept, nothing held in memory),
/// streamed to the terminal whole when the stage ends, so two stages' lines never mix.
fn run_stage(repo: &Path, s: &Stage, spool: &Path) -> Result<bool, String> {
    use std::io::Write;
    let fail = |e: std::io::Error| format!("keel: stage {}: `{}`: {e}", s.name, s.run);
    let file = std::fs::File::create(spool).map_err(fail)?;
    let err = file.try_clone().map_err(fail)?;
    let t = Instant::now();
    let status = no_git_env(Command::new("sh"), false).args(["-c", &s.run]).current_dir(repo).stdin(Stdio::null()).stdout(file).stderr(err).status();
    let took = t.elapsed();
    let mut out = std::io::stdout().lock();
    let _ = writeln!(out, "── check {} output ──", s.name);
    if let Ok(mut f) = std::fs::File::open(spool) {
        let _ = std::io::copy(&mut f, &mut out);
    }
    let _ = std::fs::remove_file(spool);
    let ok = status.map_err(fail)?.success();
    report(&s.name, ok, took, s.budget).iter().for_each(|l| {
        let _ = writeln!(out, "{l}");
    });
    let _ = out.flush();
    Ok(ok)
}

/// `keel check`: lint alone, then every stage whose key is not cached green, in `order`. `full`
/// (the merge into main, an epic's preflight) keys every stage on the whole tree, so a wrong path
/// list can skip a stage on a branch but never on main.
pub(crate) fn check(repo: &Path, cfg: &Config, full: bool, order: Order) -> Result<i32, String> {
    use std::io::Write;
    let stages = stages(&cfg.check).map_err(|e| format!("keel: bad .keel/config.toml: {e}"))?;
    let lint_budget =
        cfg.check.lint_budget.as_deref().map(parse_budget).transpose().map_err(|e| format!("keel: bad .keel/config.toml: [check] lint_budget: {e}"))?;
    let config_hash = sha256_hex(&std::fs::read(repo.join(".keel/config.toml")).unwrap_or_default());
    let (tree, per) = keys(repo, &stages, full)?;
    let dir = cache_dir(repo)?;
    let cached = |file: &str, key: &str| std::fs::read_to_string(dir.join(file)).ok().as_deref() == Some(key);
    let save = |file: &str, key: &str| std::fs::write(dir.join(file), key).map_err(|e| format!("keel: write cache: {e}"));
    let mut ran = false;
    if cfg.check.test.is_some() && !cfg.check.stages.is_empty() {
        println!("check: running the [[check.stage]] list; [check] test is the fallback for older keel, not run here");
    }

    let lint_key = stage_key(&format!("tree {tree}"), &cfg.check.lint, &config_hash);
    if cached("lint", &lint_key) {
        println!("check lint: skipped - tree unchanged since green");
    } else {
        ran = true;
        let t = Instant::now();
        let ok = sh(repo, &cfg.check.lint)?;
        report("lint", ok, t.elapsed(), lint_budget).iter().for_each(|l| println!("{l}"));
        if !ok {
            eprintln!("check red - lint; not cached");
            return Ok(1);
        }
        save("lint", &lint_key)?;
    }

    let mut red: Vec<String> = Vec::new();
    let mut todo = Vec::new();
    for (s, read) in stages.iter().zip(per) {
        // A path-scoped stage keeps its whole-tree key in its own file, so neither mode evicts the other.
        let file = if full && s.paths.is_some() { format!("{}.full", s.name) } else { s.name.clone() };
        match read {
            Err(e) => {
                eprintln!("check {}: RED - {e}", s.name);
                red.push(s.name.clone());
            }
            Ok(read) => {
                let key = stage_key(&read, &s.run, &config_hash);
                if cached(&file, &key) {
                    let why = if s.paths.is_some() && !full { "its paths" } else { "tree" };
                    println!("check {}: skipped - {why} unchanged since green", s.name);
                } else {
                    println!("check {}: running", s.name);
                    todo.push((s, file, key));
                }
            }
        }
    }
    let _ = std::io::stdout().flush();
    ran |= !todo.is_empty();
    let spool = |s: &Stage| dir.join(format!("{}.out", s.name));
    let results: Vec<_> = match order {
        Order::OneByOne => todo.iter().map(|(s, _, _)| run_stage(repo, s, &spool(s))).collect(),
        Order::SideBySide => std::thread::scope(|sc| {
            let handles: Vec<_> = todo
                .iter()
                .map(|(s, _, _)| {
                    let spool = spool(s);
                    sc.spawn(move || run_stage(repo, s, &spool))
                })
                .collect();
            handles.into_iter().map(|h| h.join().unwrap_or_else(|_| Err("keel: a stage thread panicked".into()))).collect()
        }),
    };
    for ((s, file, key), r) in todo.iter().zip(results) {
        match r {
            Ok(true) => save(file, key)?,
            Ok(false) => red.push(s.name.clone()),
            Err(e) => {
                eprintln!("check {}: RED - {e}", s.name);
                red.push(s.name.clone());
            }
        }
    }
    if !red.is_empty() {
        eprintln!("check red - {}; not cached", red.join(", "));
        Ok(1)
    } else if ran {
        println!("check green - cached");
        Ok(0)
    } else {
        println!("check skipped - tree unchanged since last green");
        Ok(0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse(s: &str) -> Result<Vec<Stage>, String> {
        #[derive(Deserialize)]
        struct W {
            check: Check,
        }
        let w: W = toml::from_str(s).map_err(|e| e.to_string())?;
        stages(&w.check)
    }

    #[test]
    fn an_old_lint_and_test_config_is_one_whole_tree_stage_named_test() {
        let s = parse("[check]\nlint = \"true\"\ntest = \"cargo test\"\n").unwrap();
        assert_eq!(s, vec![Stage { name: "test".into(), run: "cargo test".into(), budget: None, paths: None }]);
    }

    #[test]
    fn stages_parse_with_and_without_paths_and_budget() {
        let s = parse(
            "[check]\nlint = \"true\"\n[[check.stage]]\nname = \"rust\"\nrun = \"cargo test\"\nbudget = \"25s\"\npaths = [\":(exclude)app/\"]\n[[check.stage]]\nname = \"app\"\nrun = \"node --test\"\n",
        )
        .unwrap();
        assert_eq!(s[0].budget, Some(Duration::from_secs(25)));
        assert_eq!(s[0].paths.as_deref(), Some(&[":(exclude)app/".to_string()][..]));
        assert_eq!((s[1].name.as_str(), s[1].budget, s[1].paths.is_none()), ("app", None, true));
    }

    #[test]
    fn bad_stage_configs_are_refused() {
        let st = |body: &str| format!("[check]\nlint = \"true\"\n{body}");
        for (body, want) in [
            ("", "no test and no"),
            ("[[check.stage]]\nname = \"a\"\nrun = \"x\"\n[[check.stage]]\nname = \"a\"\nrun = \"y\"\n", "listed twice"),
            ("[[check.stage]]\nname = \"a b\"\nrun = \"x\"\n", "letters, digits"),
            ("[[check.stage]]\nname = \"lint\"\nrun = \"x\"\n", "not \"lint\""),
            ("[[check.stage]]\nname = \"a\"\nrun = \"x\"\nbudget = \"fast\"\n", "bad budget"),
            ("[[check.stage]]\nname = \"a\"\nrun = \"x\"\npaths = []\n", "paths is empty"),
            ("[[check.stage]]\nname = \"a\"\nrun = \"x\"\npath = [\"a/\"]\n", "unknown field"),
        ] {
            let e = parse(&st(body)).unwrap_err();
            assert!(e.contains(want), "{body:?} -> {e}");
        }
    }

    #[test]
    fn stages_win_over_test_which_stays_as_the_older_keels_fallback() {
        let s = parse("[check]\nlint = \"true\"\ntest = \"serial\"\n[[check.stage]]\nname = \"a\"\nrun = \"x\"\n").unwrap();
        assert_eq!(s, vec![Stage { name: "a".into(), run: "x".into(), budget: None, paths: None }]);
    }

    #[test]
    fn budgets_parse_in_ms_s_and_m() {
        assert_eq!(parse_budget("500ms"), Ok(Duration::from_millis(500)));
        assert_eq!(parse_budget("1.5s"), Ok(Duration::from_millis(1500)));
        assert_eq!(parse_budget("2m"), Ok(Duration::from_secs(120)));
        for bad in ["", "5", "0s", "-1s", "xs", "nans"] {
            assert!(parse_budget(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn a_stage_key_changes_with_what_it_reads_its_command_and_the_config() {
        let k = stage_key("paths abc", "cargo test", "c1");
        assert_ne!(k, stage_key("paths abd", "cargo test", "c1"));
        assert_ne!(k, stage_key("paths abc", "cargo test -q", "c1"));
        assert_ne!(k, stage_key("paths abc", "cargo test", "c2"));
        assert_eq!(k, stage_key("paths abc", "cargo test", "c1"));
    }

    #[test]
    fn the_report_warns_past_the_budget_and_never_otherwise() {
        let b = Some(Duration::from_secs(2));
        assert_eq!(report("app", true, Duration::from_millis(1500), b), vec!["check app: green 1.5 s (budget 2.0 s)"]);
        assert_eq!(
            report("app", true, Duration::from_millis(3100), b),
            vec!["check app: green 3.1 s (budget 2.0 s)".to_string(), "check app: warning - 3.1 s, past its 2.0 s budget".into()]
        );
        assert_eq!(report("rust", false, Duration::from_secs(1), None), vec!["check rust: RED 1.0 s"]);
    }
}
