//! The check cache and stages: skipped reruns, cache keys, side-by-side stages, budgets, older configs.

compiled!();

use super::*;

#[test]
fn second_check_run_on_unchanged_tree_is_skipped() {
    let d = repo(true);
    let p = d.path();
    assert!(keel(p, &["check"]).status.success());
    let second = keel(p, &["check"]);
    assert!(text(&second).contains("skipped"), "{}", text(&second));
    assert_eq!(runs(p), 1);
    std::fs::write(p.join("new.txt"), "change").unwrap();
    keel(p, &["check"]);
    assert_eq!(runs(p), 2);
}

/// cr blocker 2: a tracked file that .gitignore matches is still part of the tree check vouches for.
#[test]
fn check_cache_key_covers_a_tracked_file_that_gitignore_matches() {
    let d = repo(true);
    let p = d.path();
    std::fs::write(
        p.join(".keel/config.toml"),
        "[check]\nlint = \"true\"\ntest = \"grep -q ok conf.txt\"\n[branches]\nmain = \"main\"\n[docs]\nroot = \"docs/\"\n",
    )
    .unwrap();
    std::fs::write(p.join(".gitignore"), "conf.txt\n").unwrap();
    std::fs::write(p.join("conf.txt"), "ok").unwrap();
    git(p, &["add", "-A"]);
    git(p, &["add", "-f", "conf.txt"]);
    git(p, &["commit", "-qm", "base"]);
    assert!(keel(p, &["check"]).status.success());
    std::fs::write(p.join("conf.txt"), "bad").unwrap();
    let o = keel(p, &["check"]);
    assert!(!o.status.success() && !text(&o).contains("skipped"), "{}", text(&o));
}

// ── E-APPCHECK.W2: stages side by side, each cached by the paths it reads ──────────────────────

/// A repo whose check has two stages: `rust` on everything but app/, `app` on app/ and docs/,
/// each appending its name to runs.log (ignored) and sleeping `secs`.
fn staged_repo(secs: &str, extra: &str) -> TempDir {
    let d = repo(false);
    let p = d.path();
    std::fs::create_dir_all(p.join(".keel")).unwrap();
    for f in ["src/a.rs", "app/a.ts", "docs/a.html"] {
        std::fs::create_dir_all(p.join(f).parent().unwrap()).unwrap();
        std::fs::write(p.join(f), "1\n").unwrap();
    }
    std::fs::write(p.join(".gitignore"), "runs.log\n").unwrap();
    std::fs::write(
        p.join(".keel/config.toml"),
        format!(
            "code_paths = [\"src/\", \"app/\"]\n[check]\nlint = \"true\"\n\
             [[check.stage]]\nname = \"rust\"\nrun = \"echo rust >> runs.log; sleep {secs}\"\npaths = [\":(exclude)app/\"]\n\
             [[check.stage]]\nname = \"app\"\nrun = \"echo app >> runs.log; sleep {secs}\"\npaths = [\"app/\", \"docs/\"]\n{extra}\
             [branches]\nmain = \"main\"\n[docs]\nroot = \"docs/\"\n"
        ),
    )
    .unwrap();
    git(p, &["add", "-A"]);
    git(p, &["commit", "-qm", "init", "--no-verify"]);
    d
}

fn ran(p: &Path) -> Vec<String> {
    let v = std::fs::read_to_string(p.join("runs.log")).unwrap_or_default().lines().map(String::from).collect();
    let _ = std::fs::remove_file(p.join("runs.log"));
    v
}

#[test]
fn two_stages_run_side_by_side_and_print_their_times() {
    let d = staged_repo("2", "");
    let p = d.path();
    let t = std::time::Instant::now();
    let o = keel(p, &["check"]);
    let took = t.elapsed().as_secs_f64();
    assert!(o.status.success(), "{}", text(&o));
    assert!(took < 3.5, "two 2 s stages took {took:.1} s: not side by side");
    for l in ["check lint: green", "check rust: green 2.", "check app: green 2.", "check green - cached"] {
        assert!(text(&o).contains(l), "{l} missing:\n{}", text(&o));
    }
}

#[test]
fn each_stage_reruns_only_when_its_paths_change() {
    let d = staged_repo("0", "");
    let p = d.path();
    assert!(keel(p, &["check"]).status.success());
    let mut both = ran(p);
    both.sort();
    assert_eq!(both, ["app", "rust"]);
    let o = keel(p, &["check"]);
    assert!(text(&o).contains("check skipped - tree unchanged"), "{}", text(&o));
    assert!(ran(p).is_empty());

    std::fs::write(p.join("app/a.ts"), "2\n").unwrap();
    assert!(keel(p, &["check"]).status.success());
    assert_eq!(ran(p), ["app"], "an app-only change reruns only the app stage");

    std::fs::write(p.join("src/a.rs"), "2\n").unwrap();
    assert!(keel(p, &["check"]).status.success());
    assert_eq!(ran(p), ["rust"], "a src change reruns only the rust stage");

    // The config file is in every key: editing it reruns both.
    let c = std::fs::read_to_string(p.join(".keel/config.toml")).unwrap();
    std::fs::write(p.join(".keel/config.toml"), format!("{c}# edited\n")).unwrap();
    assert!(keel(p, &["check"]).status.success());
    assert_eq!(ran(p).len(), 2);
}

#[test]
fn a_check_keys_its_stages_from_its_own_temp_index_never_another_runs() {
    // Another keel check on the same git dir (a second worktree shares it) holds its temp index
    // while this one runs. Stand in for it with a directory at the old fixed name, which this run
    // can neither delete nor use: a run that shared one fixed path went red ("match no file").
    let d = staged_repo("0", "");
    let p = d.path();
    let gd = p.join(".git");
    let held = gd.join("keel-tmp-index");
    std::fs::create_dir_all(held.join("other-run")).unwrap();
    let o = keel(p, &["check"]);
    assert!(o.status.success(), "{}", text(&o));
    let mut both = ran(p);
    both.sort();
    assert_eq!(both, ["app", "rust"]);
    assert!(held.join("other-run").is_dir(), "another run's file is left alone");
    let left: Vec<_> = std::fs::read_dir(&gd)
        .unwrap()
        .filter_map(|e| e.ok())
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|n| n.starts_with("keel-tmp-index."))
        .collect();
    assert!(left.is_empty(), "this run removes its own temp index: {left:?}");
}

#[test]
fn a_check_sweeps_a_killed_runs_stale_temp_index_and_keeps_a_live_runs() {
    // A run killed mid-key (SIGKILL, Ctrl-C) leaves its keel-tmp-index.<pid>.<nanos>; the next
    // check removes one older than an hour and leaves a fresh one, which a live run may hold.
    let d = staged_repo("0", "");
    let p = d.path();
    let gd = p.join(".git");
    let stale = gd.join("keel-tmp-index.1.1");
    let live = gd.join("keel-tmp-index.2.2");
    std::fs::write(&stale, "x").unwrap();
    std::fs::write(&live, "x").unwrap();
    let old = std::time::SystemTime::now() - std::time::Duration::from_secs(2 * 3600);
    std::fs::File::options().write(true).open(&stale).unwrap().set_modified(old).unwrap();
    let o = keel(p, &["check"]);
    assert!(o.status.success(), "{}", text(&o));
    assert!(!stale.exists(), "a killed run's stale temp index is swept");
    assert!(live.exists(), "a fresh temp index, perhaps a live run's, is kept");
}

#[test]
fn a_docs_only_change_reruns_no_path_scoped_stage_but_a_stage_without_paths_reruns() {
    // docs/ belongs to app here, so use a stage set where docs/ is outside every path list.
    let d = staged_repo("0", "[[check.stage]]\nname = \"all\"\nrun = \"echo all >> runs.log\"\n");
    let p = d.path();
    let c = std::fs::read_to_string(p.join(".keel/config.toml")).unwrap();
    std::fs::write(p.join(".keel/config.toml"), c.replace("[\"app/\", \"docs/\"]", "[\"app/\"]").replace(":(exclude)app/", "src/")).unwrap();
    assert!(keel(p, &["check"]).status.success());
    ran(p);
    std::fs::write(p.join("docs/a.html"), "2\n").unwrap();
    let o = keel(p, &["check"]);
    assert!(o.status.success(), "{}", text(&o));
    assert_eq!(ran(p), ["all"], "{}", text(&o));
    assert!(text(&o).contains("check rust: skipped - its paths unchanged"), "{}", text(&o));
}

#[test]
fn a_red_stage_names_itself_and_is_not_cached_while_the_green_one_is() {
    let d = staged_repo("0", "");
    let p = d.path();
    let c = std::fs::read_to_string(p.join(".keel/config.toml")).unwrap();
    std::fs::write(p.join(".keel/config.toml"), c.replace("echo app >> runs.log; sleep 0", "echo app >> runs.log; echo boom; exit 3")).unwrap();
    let o = keel(p, &["check"]);
    assert_eq!(o.status.code(), Some(1), "{}", text(&o));
    assert!(text(&o).contains("check app: RED") && text(&o).contains("boom") && text(&o).contains("check red - app"), "{}", text(&o));
    ran(p);
    assert_eq!(keel(p, &["check"]).status.code(), Some(1));
    assert_eq!(ran(p), ["app"], "the green rust stage stays cached");
}

#[test]
fn a_stage_past_its_budget_warns_and_stays_green() {
    let d = staged_repo("0", "");
    let p = d.path();
    let c = std::fs::read_to_string(p.join(".keel/config.toml")).unwrap();
    std::fs::write(p.join(".keel/config.toml"), c.replace("sleep 0\"\npaths = [\"app/\"", "sleep 1.2\"\nbudget = \"500ms\"\npaths = [\"app/\"")).unwrap();
    let o = keel(p, &["check"]);
    assert!(o.status.success(), "{}", text(&o));
    assert!(text(&o).contains("check app: warning - 1."), "{}", text(&o));
    assert!(text(&o).contains("past its 0.5 s budget"), "{}", text(&o));
}

#[test]
fn a_stage_whose_paths_match_no_file_is_red() {
    let d = staged_repo("0", "");
    let p = d.path();
    let c = std::fs::read_to_string(p.join(".keel/config.toml")).unwrap();
    std::fs::write(p.join(".keel/config.toml"), c.replace("[\"app/\", \"docs/\"]", "[\"ap/\"]")).unwrap();
    let o = keel(p, &["check"]);
    assert_eq!(o.status.code(), Some(1), "{}", text(&o));
    assert!(text(&o).contains("check app: RED - its paths [\"ap/\"] match no file"), "{}", text(&o));
}

#[test]
fn an_epic_preflight_keys_every_stage_on_the_whole_tree() {
    let d = staged_repo("0", "");
    let p = d.path();
    git(p, &["checkout", "-qb", "epic/x"]);
    std::fs::write(p.join("app/a.ts"), "2\n").unwrap();
    git(p, &["commit", "-qam", "app", "--no-verify"]);
    assert!(keel(p, &["check"]).status.success());
    ran(p);
    // An app-only change: the scoped check reruns only the app stage.
    std::fs::write(p.join("app/a.ts"), "3\n").unwrap();
    git(p, &["commit", "-qam", "app 3", "--no-verify"]);
    assert!(keel(p, &["check"]).status.success());
    assert_eq!(ran(p), ["app"]);
    // The epic's preflight ignores path lists: both stages run on the whole-tree key.
    let o = keel(p, &["preflight", "epic", "epic/x"]);
    let mut both = ran(p);
    both.sort();
    assert_eq!(both, ["app", "rust"], "{}", text(&o));
}

#[test]
fn an_old_lint_and_test_config_still_runs_as_one_stage_and_caches() {
    let d = repo(true);
    let p = d.path();
    let o = keel(p, &["check"]);
    assert!(o.status.success() && text(&o).contains("check test: green"), "{}", text(&o));
    assert!(text(&keel(p, &["check"])).contains("check skipped - tree unchanged since last green"));
    assert_eq!(runs(p), 1);
}

#[test]
fn with_both_test_and_stages_the_stages_run_and_test_is_left_for_older_keel() {
    let d = staged_repo("0", "");
    let p = d.path();
    let c = std::fs::read_to_string(p.join(".keel/config.toml")).unwrap();
    std::fs::write(p.join(".keel/config.toml"), c.replace("lint = \"true\"\n", "lint = \"true\"\ntest = \"echo serial >> runs.log\"\n")).unwrap();
    let o = keel(p, &["check"]);
    assert!(o.status.success() && text(&o).contains("[check] test is the fallback for older keel, not run here"), "{}", text(&o));
    let mut r = ran(p);
    r.sort();
    assert_eq!(r, ["app", "rust"], "{}", text(&o));
}

/// W2 review: a keel built before the stages writes its cache as the file <git dir>/keel-check-green.
/// A stage-era check must leave that name alone, so an older keel's check keeps working beside it.
#[test]
fn a_stage_check_leaves_the_older_keels_cache_file_writable_and_untouched() {
    let d = staged_repo("0", "");
    let p = d.path();
    let gd = String::from_utf8(run("git", p, &["rev-parse", "--absolute-git-dir"]).stdout).unwrap();
    let old = Path::new(gd.trim()).join("keel-check-green");
    assert!(keel(p, &["check"]).status.success());
    // the older keel's writer: std::fs::write(<git dir>/keel-check-green, key)
    std::fs::write(&old, "older keel's key").expect("an older keel can no longer write its cache");
    std::fs::write(p.join("src/a.rs"), "3\n").unwrap();
    assert!(keel(p, &["check"]).status.success());
    assert_eq!(std::fs::read_to_string(&old).unwrap(), "older keel's key", "the stage check touched the older keel's cache");
}

/// W2 review: a stage's stdout and stderr go to one spool file (their order kept) and stream out whole
/// when it ends - a large output passes through in full and the spool is gone after.
#[test]
fn a_stage_output_keeps_its_stdout_stderr_order_streams_in_full_and_leaves_no_spool() {
    let d = staged_repo("0", "");
    let p = d.path();
    let c = std::fs::read_to_string(p.join(".keel/config.toml")).unwrap();
    let big = "echo app >> runs.log; echo first; echo second >&2; echo third; yes 0123456789abcdef | head -n 400000; echo last >&2";
    std::fs::write(p.join(".keel/config.toml"), c.replace("echo app >> runs.log; sleep 0", big)).unwrap();
    let o = keel(p, &["check"]);
    assert!(o.status.success(), "{}", String::from_utf8_lossy(&o.stderr));
    let t = String::from_utf8_lossy(&o.stdout);
    let at = |s: &str| t.find(s).unwrap_or_else(|| panic!("{s} missing"));
    assert!(at("── check app output ──") < at("first\nsecond\nthird\n"), "stdout and stderr lost their order");
    assert_eq!(t.matches("0123456789abcdef\n").count(), 400_000, "the output did not stream in full");
    assert!(at("0123456789abcdef") < at("last\n") && at("last\n") < at("check app: green"));
    let gd = String::from_utf8(run("git", p, &["rev-parse", "--absolute-git-dir"]).stdout).unwrap();
    let spools: Vec<_> = std::fs::read_dir(Path::new(gd.trim()).join("keel-check-cache"))
        .unwrap()
        .filter_map(|e| e.ok())
        .filter(|e| e.file_name().to_string_lossy().ends_with(".out"))
        .collect();
    assert!(spools.is_empty(), "a spool file was left behind");
}
