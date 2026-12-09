//! The launcher `scripts/router-worker.sh`: spawn, stop, the committed worker policy, argv and modes.
compiled!();

use super::*;

/// E-TESTOPT.W4: each test owns its launcher and its watcher. No file of a copy names the template
/// (the worktrees' links, the watcher's origin), and a commit in one copy reaches no other.
#[test]
fn each_fixture_copy_is_independent_of_its_template_and_its_siblings() {
    let (a, b) = (launcher(), launcher());
    let t = common::template(LAUNCHER, |_| unreachable!("built above"));
    assert!(common::files_naming(a._d.path(), &common::rewrites(&[(t.clone(), t.clone())])).is_empty());
    common::assert_independent(&t.join("main"), &a.main, &b.main);
    let listed = String::from_utf8(git(&a.main, &["worktree", "list", "--porcelain"]).stdout).unwrap();
    let trees: Vec<&str> = listed.lines().filter_map(|l| l.strip_prefix("worktree ")).collect();
    assert_eq!(trees, [a.main.to_str().unwrap(), a.wt.to_str().unwrap(), a.wt2.to_str().unwrap()], "{listed}");
    let top = String::from_utf8(git(&a.wt, &["rev-parse", "--show-toplevel"]).stdout).unwrap();
    assert_eq!(top.trim(), a.wt.to_str().unwrap());
    assert!(git(&a.wt, &["status", "--porcelain"]).status.success());

    let (c, d) = (watcher(), watcher());
    let t = common::template(WATCHER, |_| unreachable!("built above"));
    assert!(common::files_naming(c._d.path(), &common::rewrites(&[(t.clone(), t.clone())])).is_empty());
    let origin = String::from_utf8(git(&c.main, &["remote", "get-url", "origin"]).stdout).unwrap();
    assert_eq!(origin.trim(), c.base.join("origin.git").to_str().unwrap());
    common::assert_independent(&t.join("main"), &c.main, &d.main);
}

/// The launcher's refusals (none had a test before the close review) and one live session per name
/// (E-ROUTER3.W10: any session the CLI lists under it, wherever it runs).
#[test]
fn launcher_refuses_unsafe_targets_and_runs_one_worker_per_name() {
    let l = launcher();
    let wt = l.wt.to_str().unwrap();
    let wt2 = l.wt2.to_str().unwrap();
    let main = l.main.to_str().unwrap();
    let brief = ".router/briefs/b.md";
    for (args, why) in [
        (vec!["spawn", "n", main, brief, "opus"], "may not run in"),
        (vec!["spawn", "n", "/tmp", brief, "opus"], "not a registered worktree"),
        (vec!["spawn", "-n", wt, brief, "opus"], "bad name"),
        (vec!["spawn", "n", wt, brief, "a b"], "model must be a plain model name"),
        (vec!["spawn", "n", wt, brief, "-x"], "model must be a plain model name"),
        (vec!["spawn", "n", wt, "scripts/router-worker.sh", "opus"], "file must be a .md under"),
    ] {
        let (ok, out) = l.run(&args);
        assert!(!ok && out.contains(why), "{args:?} not refused for {why}: {out}");
    }
    std::os::unix::fs::symlink(l.main.join(".router/briefs/b.md"), l.main.join(".router/briefs/s.md")).unwrap();
    let (ok, out) = l.run(&["spawn", "n", wt, ".router/briefs/s.md", "opus"]);
    assert!(!ok && out.contains("symlinks refused"), "{out}");

    let (ok, out) = l.run(&["spawn", "n", wt, brief, "opus"]);
    assert!(ok && out.starts_with("RUNNING"), "{out}");
    let copy = field(&out, "brief=").to_string();
    assert!(copy.starts_with(wt) && std::fs::read_to_string(&copy).unwrap() == "do the thing\n", "{out}");

    // a second run under a live name is refused
    let (ok, out) = l.run(&["spawn", "n", wt2, brief, "opus"]);
    assert!(!ok && out.contains("still running"), "{out}");
    l.stop("n");

    // any listed session holds its name, whatever its directory or kind: SendMessage addresses by name
    let elsewhere = serde_json::json!({"id": "e1", "sessionId": "e1", "name": "n", "cwd": "/elsewhere", "kind": "interactive", "status": "busy"});
    l.set_sessions(&[elsewhere]);
    let (ok, out) = l.run(&["spawn", "n", wt, brief, "opus"]);
    assert!(!ok && out.contains("still running"), "{out}");
    l.set_sessions(&[]);

    // E-SEED2.W7 (DEC-39): the policy is [router] in .keel/config.toml as committed at HEAD; anything
    // the launcher's narrow reader does not accept refuses the run and starts nothing
    let ok_policy = "[router]\nworker_model = \"opus\"\nworker_efforts = [\"low\", \"high\"]\nworker_default_effort = \"low\"\nplanner_effort = \"high\"\n";
    let mut policy_refusals = vec![(None, "absent".to_string())];
    for (bad, what) in [
        ("code_paths = [\"src/\"]\n", "no [router]"),
        ("[router]\nworker_model = \"opus\"\nworker_efforts = [\"low\", \"high\"]\nplanner_effort = \"high\"\n", "missing worker_default_effort"),
        ("[router]\nworker_model = \"opus\"\nworker_efforts = [\"low\", \"high\"]\nworker_default_effort = \"low\"\n", "missing planner_effort"),
        ("[router]\nworker_model = \"opus\"\nworker_efforts = [\"low\", \"high\"]\nworker_default_effort = \"max\"\nplanner_effort = \"high\"\n", "default not in list"),
        ("[router]\nworker_model = \"opus\"\nworker_efforts = [\"low\", \"high\"]\nworker_default_effort = \"low\"\nplanner_effort = \"max\"\n", "planner not in list"),
        ("[router]\nworker_model = \"opus\"\nworker_efforts = [\"low\", \"ultracode\"]\nworker_default_effort = \"low\"\nplanner_effort = \"low\"\n", "unknown level"),
        ("[router]\nworker_model = opus\nworker_efforts = [\"low\", \"high\"]\nworker_default_effort = \"low\"\nplanner_effort = \"high\"\n", "unquoted"),
        ("[router]\nworker_model = \"opus\"\nworker_efforts = [\"low\" \"high\"]\nworker_default_effort = \"low\"\nplanner_effort = \"high\"\n", "list without comma"),
        (&format!("{ok_policy}worker_model = \"opus\"\n"), "repeated key"),
        (&format!("{ok_policy}worker_extra = \"x\"\n"), "unknown key"),
        (
            "[router]\nworker_model = \"opus\"\n[other]\nworker_efforts = [\"low\", \"high\"]\nworker_default_effort = \"low\"\nplanner_effort = \"high\"\n",
            "key outside the section",
        ),
        (
            "[router]\nworker_model = \"opus\"\nworker_efforts = [\"low\", \"high\"]\n[other]\nworker_default_effort = \"low\"\nplanner_effort = \"high\"\n",
            "key after another section",
        ),
        (&ok_policy.replace('\n', "\r\n"), "CRLF"),
        (&ok_policy.replace("worker_model = ", "worker_model\t=\t"), "tabs around ="),
        (&ok_policy.replace("\"opus\"", "'opus'"), "single quotes"),
        ("[router]\nworker_model = \"opus\"\nworker_efforts = []\nworker_default_effort = \"low\"\nplanner_effort = \"high\"\n", "empty array"),
        (&ok_policy.replace("\"high\"]", "\"high\",]"), "trailing comma"),
        (&ok_policy.replace("[\"low\", \"high\"]", "[\n  \"low\",\n  \"high\",\n]"), "multi-line array"),
        (&format!("{ok_policy}[router.x]\ny = 1\n"), "[router.x]"),
        (&format!("{ok_policy}[[router]]\n"), "[[router]]"),
        (&format!("{ok_policy}[ router ]\n"), "spaced header"),
        (&format!("{ok_policy}[\"router\"]\n"), "quoted header"),
        (&format!("  {ok_policy}"), "indented header"),
        (&format!("{ok_policy}  [router]\n"), "indented second header"),
        (&format!("{ok_policy}[router]\n"), "duplicate section"),
        (
            "[router]\nworker_model = \"opus\"\n[review]\nx = 1\n[router]\nworker_efforts = [\"low\", \"high\"]\nworker_default_effort = \"low\"\nplanner_effort = \"high\"\n",
            "split section",
        ),
        (&ok_policy.replace("[router]\n", "[router]\t\n"), "trailing tab on header"),
        (&ok_policy.replace("[router]\n", "[router] \n"), "trailing space on header"),
        (&ok_policy.replace("\"opus\"", "\"--dangerously-skip-permissions\""), "model starting with -"),
        (&ok_policy.replace("\"opus\"", "\"4opus\""), "model starting with a digit"),
        (&ok_policy.replace("worker_default_effort = \"low\"", "worker_default_effort = \"-low\""), "effort starting with -"),
        ("[router]\nworker_efforts = [\"low\", \"high\"]\nworker_default_effort = \"low\"\nplanner_effort = \"high\"\n", "missing worker_model"),
        (&ok_policy.replace("[router]\n", "[router]# c\n"), "no space before the header's comment"),
        (&format!("{ok_policy}\t[router]\n"), "tab-indented second header"),
        (&format!("{ok_policy}[\trouter]\n"), "tab inside a second header"),
        (&format!("{ok_policy}[router\t]\n"), "tab before a second header's ]"),
        (&ok_policy.replace("worker_model", "  worker_model"), "indented worker_model"),
        (&ok_policy.replace("worker_default_effort", "  worker_default_effort"), "indented worker_default_effort"),
        (&ok_policy.replace("worker_efforts", "  worker_efforts"), "indented worker_efforts"),
        (&ok_policy.replace("planner_effort", "  planner_effort"), "indented planner_effort"),
        (&ok_policy.replace("\"opus\"", "\"opus\" x"), "junk after worker_model"),
        (&ok_policy.replace("= \"low\"\n", "= \"low\" x\n"), "junk after worker_default_effort"),
        (&ok_policy.replace("planner_effort = \"high\"\n", "planner_effort = \"high\" x\n"), "junk after planner_effort"),
        (&ok_policy.replace("\"high\"]", "\"high\"] x"), "junk after worker_efforts"),
        (&ok_policy.replace("worker_model = ", "worker_model  =  "), "two spaces around = (model)"),
        (&ok_policy.replace("worker_default_effort = ", "worker_default_effort  =  "), "two spaces around = (default)"),
        (&ok_policy.replace("planner_effort = ", "planner_effort  =  "), "two spaces around = (planner)"),
        (&ok_policy.replace("worker_efforts = ", "worker_efforts  =  "), "two spaces around = (efforts)"),
        (&ok_policy.replace("worker_efforts = ", "worker_efforts= "), "no space before = (efforts)"),
        (&format!("{ok_policy}worker_default_effort = \"low\"\n"), "repeated worker_default_effort"),
        (&format!("{ok_policy}planner_effort = \"high\"\n"), "repeated planner_effort"),
        (&format!("{ok_policy}worker_efforts = [\"low\", \"high\"]\n"), "repeated worker_efforts"),
        (&ok_policy.replace("\"opus\"", "\"opus x\""), "model with a space"),
        (&ok_policy.replace("\"opus\"", "\"opUs\""), "model with a capital"),
        (&ok_policy.replace("= \"low\"\n", "= \"low high\"\n"), "default with a space"),
        (&ok_policy.replace("[\"low\", \"high\"]", "[\"low high\"]"), "list entry with a space"),
        (&ok_policy.replace("\"high\"]", "\"high low\"]"), "later list entry with a space"),
        (&ok_policy.replace("\"low\", \"high\"", "\"low\",  \"high\""), "two spaces after a comma"),
        (&ok_policy.replace("\"high\"]", "\"below\"]"), "level word below"),
        (&ok_policy.replace("\"high\"]", "\"highest\"]"), "level word highest"),
    ] {
        policy_refusals.push((Some(bad.to_string()), what.to_string()));
    }
    for (config, what) in policy_refusals {
        l.commit_config(config.as_deref());
        let (ok, out) = l.run(&["spawn", "q", wt, brief, "opus"]);
        assert!(!ok && out.contains("the worker policy in .keel/config.toml at HEAD of"), "{what}: {out}");
        assert_eq!(l.starts("q"), 0, "{what}: started a worker");
    }

    // an uncommitted edit, even staged, cannot widen the committed policy
    l.commit_config(Some("[router]   # comment\nworker_model = \"opus\"  # trailing\n\nworker_efforts = [\"low\", \"high\"]\nworker_default_effort = \"low\"\nplanner_effort = \"high\"\n[next]\nx = 1\n"));
    std::fs::write(
        l.main.join(".keel/config.toml"),
        "[router]\nworker_model = \"sonnet\"\nworker_efforts = [\"max\"]\nworker_default_effort = \"max\"\nplanner_effort = \"max\"\n",
    )
    .unwrap();
    git(&l.main, &["add", ".keel"]);
    // E-RUNFIX.W7: the model is the router's pick, so a spawn starts on it; the committed default effort
    // (low) still governs, never the staged one (max)
    let (ok, out) = l.run(&["spawn", "q", wt, brief, "sonnet"]);
    assert!(ok && out.contains(" effort=low "), "the committed default, not the staged one: {out}");
    l.stop("q");
    let (ok, out) = l.run(&["spawn", "q", wt, brief, "opus", "--effort", "max"]);
    assert!(ok && out.contains(" effort=max "), "{out}");
    l.stop("q");

    // the launcher takes the model the router names, even when the policy names another
    l.commit_config(Some("[router]\nworker_model = \"sonnet\"\nworker_efforts = [\"high\"]\nworker_default_effort = \"high\"\nplanner_effort = \"high\"\n"));
    let (ok, out) = l.run(&["spawn", "q", wt, brief, "opus"]);
    assert!(ok && out.contains(" model=opus") && out.contains(" effort=high "), "{out}");
    l.stop("q");

    // any of Claude Code's five levels is accepted, whatever the profile lists
    let (ok, out) = l.run(&["spawn", "q", wt, brief, "sonnet", "--effort", "low"]);
    assert!(ok && out.contains(" effort=low "), "{out}");
    l.stop("q");
    assert_eq!(option(&worker_argv(&l.state, "q"), "--effort"), "low");

    // the worker's default is worker_default_effort, and a planner's is planner_effort, neither the
    // list's first entry, read from HEAD on a branch other than main
    git(&l.main, &["checkout", "-qb", "router"]);
    l.commit_config(Some(
        "[router]\nworker_model = \"sonnet\"\nworker_efforts = [\"high\", \"low\"]\nworker_default_effort = \"low\"\nplanner_effort = \"high\"\n",
    ));
    let (ok, out) = l.run(&["spawn", "q", wt, brief, "sonnet"]);
    assert!(ok && out.contains(" effort=low "), "{out}");
    l.stop("q");
    assert_eq!(option(&worker_argv(&l.state, "q"), "--effort"), "low");
    let (ok, out) = l.run(&["spawn", "q", wt, brief, "sonnet", "--role", "planner"]);
    assert!(ok && out.contains(" effort=high "), "{out}");
    l.stop("q");
    assert_eq!(option(&worker_argv(&l.state, "q"), "--effort"), "high");

    // every level word is accepted when committed: low and xhigh, as the default and as --effort (review r5 V1)
    l.commit_config(Some(
        "[router]\nworker_model = \"sonnet\"\nworker_efforts = [\"low\", \"xhigh\"]\nworker_default_effort = \"low\"\nplanner_effort = \"xhigh\"\n",
    ));
    for (extra, effort) in [(vec![], "low"), (vec!["--effort", "xhigh"], "xhigh")] {
        let mut args = vec!["spawn", "q", wt, brief, "sonnet"];
        args.extend(&extra);
        let (ok, out) = l.run(&args);
        assert!(ok && out.contains(&format!(" effort={effort} ")), "{out}");
        l.stop("q");
        assert_eq!(option(&worker_argv(&l.state, "q"), "--effort"), effort);
    }

    // the reader's accepted edges in one policy: a tab before the header's comment, a dotted and
    // hyphenated model, trailing blanks after a value, a three-entry list, and indented or similarly
    // named headers that end the section
    l.commit_config(Some("[router]\t# c\nworker_model = \"opus-4.5\" \t\nworker_efforts = [\"low\", \"medium\", \"xhigh\"]\nworker_default_effort = \"low\"\nplanner_effort = \"medium\"\n\t[next]\nx = 1\n  [routers]\ny = 2\n"));
    for effort in ["low", "medium", "xhigh"] {
        let (ok, out) = l.run(&["spawn", "q", wt, brief, "opus-4.5", "--effort", effort]);
        assert!(ok && out.contains(&format!(" effort={effort} ")), "{out}");
        l.stop("q");
    }
    // only Claude Code's five levels are accepted, whole (E-RUNFIX.W7)
    for part in ["med", "igh", "low medium", "ultracode"] {
        let (ok, out) = l.run(&["spawn", "q", wt, brief, "opus-4.5", "--effort", part]);
        assert!(!ok && out.contains("effort must be one of: low medium high xhigh max"), "{part}: {out}");
    }
}

/// DEC-39 (amended by E-WSANDBOX.W9, then by E-WHOST, DEC-91; owner ruling 2026-12-01, the plan's Q3): the
/// committed policy is a list of worker profiles; the default is Opus, high for a planner and medium for a
/// worker and a review; opengo takes workers and planners only, its provider from the owner's settings file.
/// E-REVMODEL (the owner's ruling of 2026-12-02): opengo also takes a review's finders and sonnet the review session,
/// both at medium; the default keeps every role as the stand-in on the owner's word.
/// E-WMODE.W1 (DEC-37 amended): Keel's workers start in auto mode, and project-router says so.
#[test]
fn committed_worker_policy_lists_the_default_and_opengo_profiles_in_auto_mode() {
    let config = std::fs::read_to_string(root().join(".keel/config.toml")).unwrap();
    let section: Vec<&str> = config
        .lines()
        .skip_while(|l| !l.starts_with("[router]"))
        .take_while(|l| !l.starts_with('[') || l.starts_with("[router"))
        .filter(|l| !l.trim().is_empty())
        .collect();
    assert_eq!(
        section,
        [
            "[router]   # read by scripts/router-worker.sh, not by the CLI (DEC-39); the worker profiles: E-WHOST, DEC-91; the finder role, the review role and the router's model pick: E-REVMODEL, E-RUNFIX.W7",
            "default_profile = \"default\"",
            "worker_permission_mode = \"auto\"",
            "watchdog_model = \"haiku\"",
            "reuse_max_context_cold = 200000",
            "reuse_max_context_warm = 400000",
            "worktree_pnpm = \"app\"            # E-APPBUNDLE.W4: a worktree add installs this folder's packages in the main checkout, and the post-checkout hook copies the warm node_modules (E-SANDBOXCLEAN.W2: no seed store, no per-worker pnpm home)",
            "worktree_lean_target = true      # E-APPBUNDLE.W4: a worktree add cleans the main checkout's target/ past 10,000 entries",
            "[router.profile.default]",
            "models = [\"opus\"]",
            "efforts = { worker = \"medium\", planner = \"high\", review = \"medium\", finder = \"medium\" }",
            "roles = [\"worker\", \"planner\", \"review\", \"finder\"]",
            "instruction = \"The default. Claude on Opus: high effort for a planner, medium for implementation. The router picks each worker's profile and model: a review's finders and its review session usually run on opengo, and Opus stands in only on the owner's word. A finder never runs on the builder's model.\"",
            "[router.profile.opengo]",
            "settings = \"~/.claude/opencode-go.settings.json\"",
            "models = [\"opencode-go/deepseek-v4.1-flash\", \"opencode-go/hy4-flash\"]",
            "efforts = { worker = \"low\", planner = \"high\", finder = \"medium\", review = \"medium\" }",
            "roles = [\"worker\", \"planner\", \"finder\", \"review\"]",
            "instruction = \"file:.keel/profiles/opengo.md\"",
            "[router.profile.sonnet]",
            "models = [\"sonnet\"]",
            "efforts = { review = \"medium\" }",
            "roles = [\"review\"]",
            "instruction = \"file:.keel/profiles/sonnet.md\"",
        ]
    );
    assert!(root().join(".keel/profiles/opengo.md").is_file() && root().join(".keel/profiles/sonnet.md").is_file());
    let project_router = std::fs::read_to_string(root().join(".claude/skills/project-router/SKILL.md")).unwrap();
    assert!(project_router.contains("`worker_permission_mode = \"auto\"`"), "project-router does not state the committed worker mode");
}

/// E-SANDTRIM.W2, narrowed by E-RUNFIX.W8: the committed opengo profile lists hy4-flash beside DeepSeek (DeepSeek
/// first: a resume with no model record takes the first), and a finder on opencode-go/hy4-flash starts at the
/// finder's level; the launcher pins no finder model against the builder's (the router's rule, plan v1).
#[test]
fn a_finder_on_the_committed_opengo_profile_starts_on_hy4_flash() {
    let config = std::fs::read_to_string(root().join(".keel/config.toml")).unwrap();
    let router: String = config
        .lines()
        .skip_while(|l| !l.starts_with("[router]"))
        .take_while(|l| !l.starts_with('[') || l.starts_with("[router"))
        .map(|l| l.replace("~/.claude/opencode-go.settings.json", "~/.claude/oc.settings.json") + "\n")
        .collect();
    assert!(router.contains("models = [\"opencode-go/deepseek-v4.1-flash\", \"opencode-go/hy4-flash\"]"), "{router}");
    let l = launcher();
    super::profiles::with_profiles(&l, &router);
    let wt = l.wt.to_str().unwrap();
    let (ok, out) = l.run(&["spawn", "g1", wt, ".router/briefs/b.md", "opencode-go/hy4-flash", "--profile", "opengo", "--role", "finder"]);
    assert!(ok && out.contains(" effort=medium ") && out.trim_end().ends_with(" profile=opengo model=opencode-go/hy4-flash"), "{out}");
    let a = super::profiles::last_bg(&l, "g1");
    assert_eq!(option(&a, "--model"), "opencode-go/hy4-flash");
    let (ok, out) =
        l.run(&["spawn", "d1", l.wt2.to_str().unwrap(), ".router/briefs/b.md", "opencode-go/deepseek-v4.1-flash", "--profile", "opengo", "--role", "finder"]);
    assert!(ok && out.trim_end().ends_with(" profile=opengo model=opencode-go/deepseek-v4.1-flash"), "{out}");
}

/// E-ROUTERFIX.W1: workers were refused cargo/keel, and the launcher hardcoded acceptEdits. The grant
/// travels on the launcher's argv only; the mode is a validated per-run option. E-ROUTER3.W10: the
/// worker is one `claude --bg` started in its worktree, with no print-mode, stream or budget flag.
/// E-WMODE.W1: the mode with no option is the committed policy's (Keel's: auto).
#[test]
fn launcher_starts_a_worker_as_a_background_session_with_the_grant_and_a_validated_mode() {
    let l = launcher();
    let wt = l.wt.to_str().unwrap();
    let brief = ".router/briefs/b.md";
    let mode_of = |name: &str| {
        l.stop(name);
        let a = worker_argv(&l.state, name);
        option(&a, "--permission-mode")
    };
    let run_dir = |name: &str, kind: &str, file: &str| {
        let runs = std::fs::read_dir(l.main.join(".router/runs")).unwrap();
        let mut values: Vec<String> = runs
            .map(|e| e.unwrap().path())
            .filter(|p| {
                let f = p.file_name().unwrap().to_str().unwrap();
                f.starts_with(&format!("{name}-")) && f.ends_with(&format!("-{kind}"))
            })
            .filter_map(|p| std::fs::read_to_string(p.join(file)).ok().map(|v| v.trim().to_string()))
            .collect();
        values.sort();
        values
    };
    let run_dir_mode = |name: &str, kind: &str| run_dir(name, kind, "permission-mode");
    let run_dir_effort = |name: &str, kind: &str| run_dir(name, kind, "effort");

    for (i, (extra, why)) in [
        (vec!["--permission-mode", "bypassPermissions"], "permission mode must be"),
        (vec!["--permission-mode", "dontAsk"], "permission mode must be"),
        (vec!["--permission-mode", "default"], "permission mode must be"),
        (vec!["--permission-mode", ""], "permission mode must be"),
        (vec!["--permission-mode"], "[--permission-mode plan|acceptEdits|auto]"),
        (vec!["--bogus", "x"], "[--permission-mode plan|acceptEdits|auto]"),
        (vec!["--permission-mode", "plan", "x"], "[--permission-mode plan|acceptEdits|auto]"),
        (vec!["--effort", "ultracode"], "effort must be one of: low medium high xhigh max"),
        (vec!["--effort", "medium high"], "effort must be one of: low medium high xhigh max"),
        (vec!["--effort", ""], "effort must be one of: low medium high xhigh max"),
        (vec!["--role", "bogus"], "role must be worker|planner"),
        (vec!["--role", "planner", "--effort", "low"], "give --role or --effort, not both"),
        (vec!["--effort"], "[--effort <level>]"),
        (vec!["--role"], "[--role worker|planner"),
        (vec!["--role", "worker", "--role", "planner"], "[--role worker|planner"),
        (vec!["--effort", "high", "--effort", "high"], "[--effort <level>]"),
        (vec!["--permission-mode", "plan", "--permission-mode", "plan"], "[--effort <level>]"),
        (vec!["--permission-mode", "plan", "--effort"], "[--effort <level>]"),
        (vec!["--effort", "high", "--permission-mode", "plan", "x", "y"], "[--effort <level>]"),
    ]
    .into_iter()
    .enumerate()
    {
        let name = format!("r{i}");
        let mut args = vec!["spawn", &name, wt, brief, "opus"];
        args.extend(&extra);
        let (ok, out) = l.run(&args);
        assert!(!ok && out.contains(why), "{extra:?} not refused for {why}: {out}");
        assert_eq!(l.starts(&name), 0, "{extra:?} started a worker");
    }

    // E-RUNFIX.W7: any of the five levels starts; the profile's list only gives the default
    for effort in ["medium", "max"] {
        let name = format!("e-{effort}");
        let (ok, out) = l.run(&["spawn", &name, wt, brief, "opus", "--effort", effort]);
        assert!(ok && out.contains(&format!(" effort={effort} ")), "{out}");
        l.stop(&name);
    }

    // E-WMODE.W1: with no option the mode is the committed policy's (the fixture copies Keel's: auto)
    let (ok, out) = l.run(&["spawn", "d", wt, brief, "opus"]);
    assert!(ok && out.contains("permission-mode=auto"), "{out}");
    let (dir, _) = calls(&l.state).into_iter().rfind(|(_, a)| a[0] == "--bg").unwrap();
    assert_eq!(dir, wt, "the worker runs in its worktree");
    assert!(field(&out, "brief=").starts_with(wt) && worker_argv(&l.state, "d").last().unwrap().contains(field(&out, "brief=")), "{out}");
    let (ok, out) = l.run(&["spawn", "p", wt, brief, "opus", "--permission-mode", "plan"]);
    assert!(ok && out.contains("permission-mode=plan"), "{out}");

    assert_eq!(mode_of("d"), "auto");
    assert_eq!(mode_of("p"), "plan");
    assert_eq!(run_dir_mode("d", "spawn"), ["auto"]);
    assert_eq!(run_dir_mode("p", "spawn"), ["plan"]);

    // E-SEED2.W7, E-WSANDBOX.W9: a worker takes the policy's low default, a planner its high, and an
    // explicit effort the level it names; each lands on the RUNNING line, in the run dir and after
    // --model on the argv
    let effort_of = |name: &str| {
        l.stop(name);
        let a = worker_argv(&l.state, name);
        assert_eq!(option(&a, "--model"), "opus");
        (option(&a, "--effort"), option(&a, "--permission-mode"))
    };
    for (name, extra, effort, mode) in [
        ("e1", vec![], "low", "auto"),
        ("e2", vec!["--effort", "high"], "high", "auto"),
        ("e3", vec!["--effort", "high", "--permission-mode", "plan"], "high", "plan"),
        ("e4", vec!["--permission-mode", "plan", "--effort", "high"], "high", "plan"),
        ("e5", vec!["--role", "planner"], "high", "auto"),
        ("e6", vec!["--role", "worker"], "low", "auto"),
        ("e7", vec!["--role", "planner", "--permission-mode", "plan"], "high", "plan"),
    ] {
        let mut args = vec!["spawn", name, wt, brief, "opus"];
        args.extend(&extra);
        let (ok, out) = l.run(&args);
        assert!(ok && out.contains(&format!(" permission-mode={mode} effort={effort} ")), "{extra:?}: {out}");
        assert_eq!(effort_of(name), (effort.to_string(), mode.to_string()), "{extra:?}");
        assert_eq!(run_dir_effort(name, "spawn"), [effort], "{extra:?}");
    }

    // router side: the guard admits the option on the launcher shape, and the grant never reaches it
    assert_eq!(bash("keel router worker spawn n /w .router/briefs/n.md opus --permission-mode plan"), None);
    assert_eq!(bash("keel router worker spawn n /w .router/briefs/n.md opus --effort high --permission-mode plan"), None);
    assert_eq!(bash("keel router worker spawn n /w .router/briefs/n.md opus --role planner"), None);
    for c in WORKER_GRANTS {
        assert!(bash(&format!("{c} x")).is_some(), "router may run {c}");
    }
}

/// The worker policy with no `worker_permission_mode` line.
const MODELESS_POLICY: &str =
    "[router]\nworker_model = \"opus\"\nworker_efforts = [\"low\", \"high\"]\nworker_default_effort = \"low\"\nplanner_effort = \"high\"\n";

/// Spawn `name` with `extra`, expecting a start, and return its mode as the worker's argv, the
/// RUNNING line and the run dir all carry it. No stop: every call takes a fresh name, and the launcher
/// refuses only a second session under one name (E-CHECKFAST.W4, D).
fn spawned_mode(l: &Launcher, name: &str, extra: &[&str]) -> String {
    let mut args = vec!["spawn", name, l.wt.to_str().unwrap(), ".router/briefs/b.md", "opus"];
    args.extend(extra);
    let (ok, out) = l.run(&args);
    assert!(ok, "{extra:?}: {out}");
    let mode = option(&worker_argv(&l.state, name), "--permission-mode");
    assert!(out.contains(&format!(" permission-mode={mode} effort=")), "{extra:?}: {out}");
    assert_eq!(std::fs::read_to_string(run_dir(l, name).join("permission-mode")).unwrap(), format!("{mode}\n"));
    mode
}

/// E-WMODE.W1 (DEC-37 amended): a worker starts in `[router] worker_permission_mode` as committed at
/// the router checkout's HEAD, acceptEdits when the key is absent; `--permission-mode` only narrows
/// it (plan < acceptEdits < auto).
#[test]
fn worker_permission_mode_comes_from_the_committed_policy() {
    let l = launcher();
    let mut n = 0;
    let mut next = || {
        n += 1;
        format!("m{n}")
    };
    for (line, mode) in [
        ("", "acceptEdits"),
        ("worker_permission_mode = \"acceptEdits\"\n", "acceptEdits"),
        ("worker_permission_mode = \"auto\"\n", "auto"),
        ("worker_permission_mode = \"plan\"\n", "plan"),
        ("worker_permission_mode = \"auto\"  # Keel's\n", "auto"),
        ("worker_permission_mode = \"auto\"\nwatchdog_model = \"haiku\"\n", "auto"),
    ] {
        l.commit_config(Some(&format!("{MODELESS_POLICY}{line}")));
        assert_eq!(spawned_mode(&l, &next(), &[]), mode, "{line:?}");
    }
    // the key may come first in the section
    l.commit_config(Some(&MODELESS_POLICY.replace("[router]\n", "[router]\nworker_permission_mode = \"plan\"\n")));
    assert_eq!(spawned_mode(&l, &next(), &[]), "plan");

    // an option narrows the policy's mode, one step (auto to acceptEdits) or two (auto to plan), and
    // may repeat it; one of them after another option (E-CHECKFAST.W4, D; the epic review round 1 put
    // the one step back; the refusals are in the next test)
    for (policy, extra) in [
        ("auto", vec!["--effort", "high", "--permission-mode", "plan"]),
        ("acceptEdits", vec!["--permission-mode", "acceptEdits"]),
        ("auto", vec!["--permission-mode", "acceptEdits"]),
        ("plan", vec!["--permission-mode", "plan"]),
    ] {
        l.commit_config(Some(&format!("{MODELESS_POLICY}worker_permission_mode = \"{policy}\"\n")));
        let m = *extra.last().unwrap();
        assert_eq!(spawned_mode(&l, &next(), &extra), m, "{policy} asked {m}");
    }
    // with no key, acceptEdits is the policy an option narrows
    l.commit_config(Some(MODELESS_POLICY));
    assert_eq!(spawned_mode(&l, &next(), &["--permission-mode", "plan"]), "plan");

    // an uncommitted edit, even staged, cannot widen the committed mode
    l.commit_config(Some(&format!("{MODELESS_POLICY}worker_permission_mode = \"acceptEdits\"\n")));
    std::fs::write(l.main.join(".keel/config.toml"), format!("{MODELESS_POLICY}worker_permission_mode = \"auto\"\n")).unwrap();
    git(&l.main, &["add", ".keel"]);
    assert_eq!(spawned_mode(&l, &next(), &[]), "acceptEdits");
    let (ok, out) = l.run(&["spawn", "w", l.wt.to_str().unwrap(), ".router/briefs/b.md", "opus", "--permission-mode", "auto"]);
    assert!(!ok && out.contains("permission mode auto is wider than the policy's acceptEdits"), "{out}");
}

/// E-WMODE.W1: a mode outside plan|acceptEdits|auto, committed or asked for, and an asked mode wider
/// than the committed one are refused before anything starts: no session, no run dir, no brief copy.
#[test]
fn a_permission_mode_outside_the_accepted_set_or_wider_than_the_policy_is_refused_before_any_start() {
    let l = launcher();
    let mut n = 0;
    let mut refused = |extra: &[&str], why: &str| {
        n += 1;
        let name = format!("x{n}");
        let mut args = vec!["spawn", &name, l.wt.to_str().unwrap(), ".router/briefs/b.md", "opus"];
        args.extend(extra);
        let (ok, out) = l.run(&args);
        assert!(!ok && out.contains(why), "{extra:?} not refused for {why:?}: {out}");
        assert_eq!(l.starts(&name), 0, "{extra:?} started a worker");
        let runs = std::fs::read_dir(l.main.join(".router/runs")).map(|d| d.count()).unwrap_or(0);
        assert_eq!(runs, 0, "{extra:?} left a run dir or a lock");
        assert!(brief_copies(&l.wt).is_empty(), "{extra:?} left a brief copy");
    };
    let set = "worker_permission_mode must be one of: plan acceptEdits auto ([router] in .keel/config.toml)";
    let malformed = "the worker policy in .keel/config.toml at HEAD of";

    // a well-formed committed value outside the set: refused by name, whatever the option asks
    for bad in ["bypassPermissions", "dontAsk", "default", "Auto", "acceptedits", "AcceptEdits", "planning"] {
        l.commit_config(Some(&format!("{MODELESS_POLICY}worker_permission_mode = \"{bad}\"\n")));
        refused(&[], set);
        refused(&["--permission-mode", "plan"], set);
    }
    // a malformed line fails the whole policy, as any other [router] line does
    for bad in [
        "worker_permission_mode = auto",
        "worker_permission_mode = [\"auto\"]",
        "worker_permission_mode = \"auto\" x",
        "worker_permission_mode = \"\"",
        "worker_permission_mode = \"auto-x\"",
        "worker_permission_mode = \"accept edits\"",
        "worker_permission_mode = \"--dangerously-skip-permissions\"",
        "worker_permission_mode=\"auto\"",
        "  worker_permission_mode = \"auto\"",
        "worker_permission_mode = 'auto'",
        "worker_permission_mode = \"auto\"\nworker_permission_mode = \"auto\"",
        "worker_permission_mode = \"plan\"\nworker_permission_mode = \"auto\"",
    ] {
        l.commit_config(Some(&format!("{MODELESS_POLICY}{bad}\n")));
        refused(&[], malformed);
    }
    // the key outside [router] is not the policy's: a later section's line is refused like any key there
    l.commit_config(Some(&format!("{MODELESS_POLICY}[other]\nworker_permission_mode = \"auto\"\n")));
    let (ok, out) = l.run(&["spawn", "o", l.wt.to_str().unwrap(), ".router/briefs/b.md", "opus", "--permission-mode", "auto"]);
    assert!(!ok && out.contains("permission mode auto is wider than the policy's acceptEdits"), "{out}");

    // an asked mode outside the set, under the widest policy
    l.commit_config(Some(&format!("{MODELESS_POLICY}worker_permission_mode = \"auto\"\n")));
    for bad in ["bypassPermissions", "dontAsk", "default", "Auto", "", "auto plan"] {
        refused(&["--permission-mode", bad], "permission mode must be plan|acceptEdits|auto");
    }
    // an asked mode wider than the committed one
    for (policy, wider) in [("acceptEdits", vec!["auto"]), ("plan", vec!["acceptEdits", "auto"])] {
        l.commit_config(Some(&format!("{MODELESS_POLICY}worker_permission_mode = \"{policy}\"\n")));
        for m in wider {
            refused(
                &["--permission-mode", m],
                &format!("permission mode {m} is wider than the policy's {policy} ([router] worker_permission_mode in .keel/config.toml)"),
            );
        }
    }
    l.commit_config(Some(MODELESS_POLICY));
    refused(&["--permission-mode", "auto"], "permission mode auto is wider than the policy's acceptEdits");
}

/// E-ROUTER3.W10: a start the CLI refuses (an untrusted worktree: "Workspace not trusted") or one that
/// never shows in the session list is DEAD, with the CLI's own text, and exits 1.
#[test]
fn a_start_the_cli_refuses_is_reported_dead_with_its_reason() {
    let l = launcher();
    let wt = l.wt.to_str().unwrap();
    let why = "Workspace not trusted. Run `claude` in the worktree once and accept the trust prompt, then retry.";
    std::fs::write(l.state.join("refuse"), format!("{why}\n")).unwrap();
    let (ok, out) = l.run(&["spawn", "n", wt, ".router/briefs/b.md", "opus"]);
    assert!(!ok && out.starts_with("DEAD name=n exit=1 snapshot=") && out.contains(why), "{out}");
    std::fs::remove_file(l.state.join("refuse")).unwrap();

    // E-ROUTER3.W10 review r1 B1: a session list the CLI fails to give is no list, never "no sessions":
    // spawn must not take the name as free, nor stop report the worker gone
    std::fs::write(l.state.join("agents-ok"), "0").unwrap();
    let started = l.starts("n");
    for args in [vec!["spawn", "n", wt, ".router/briefs/b.md", "opus"], vec!["stop", "n"]] {
        let (ok, out) = l.run(&args);
        assert!(!ok && out.contains("cannot list sessions (claude agents --json)"), "{args:?}: {out}");
    }
    assert_eq!(l.starts("n"), started, "a failed listing started a worker");

    // review r2: a listing that fails once the session has started reports it as possibly running,
    // with its snapshot, never as refused before any start
    std::fs::write(l.state.join("agents-ok"), "1").unwrap();
    let (ok, out) = l.run(&["spawn", "n", wt, ".router/briefs/b.md", "opus"]);
    assert!(!ok && out.starts_with("UNLISTED name=n exit=0 snapshot=") && out.contains("backgrounded") && out.contains("the session may be running"), "{out}");
    std::fs::remove_file(l.state.join("agents-ok")).unwrap();
    assert!(l.sessions().iter().any(|r| r["name"] == "n"), "the stub did start it");
    l.set_sessions(&[]);

    // listed never: the launcher's polls run through an instant `sleep`
    std::fs::write(l.state.join("unlisted"), "").unwrap();
    let path = l.fast_path();
    let (ok, out) = l.run_env(&["spawn", "n", wt, ".router/briefs/b.md", "opus"], &[("PATH", &path)]);
    assert!(!ok && out.starts_with("DEAD name=n exit=0 ") && out.contains("backgrounded"), "{out}");
}

/// E-ROUTER3.W10: `stop` closes the named idle worker of this repository by its id, `claude stop` then
/// `claude rm`, and refuses everything else before calling the CLI: a busy worker (stopping cuts its
/// turn), an unlisted name, a session outside this repository's worktrees, an interactive session, an
/// ambiguous name.
#[test]
fn stop_stops_then_removes_this_repositorys_idle_worker_by_id() {
    let l = launcher();
    let brief = ".router/briefs/b.md";
    assert!(l.run(&["spawn", "a", l.wt.to_str().unwrap(), brief, "opus"]).0);
    assert!(l.run(&["spawn", "b", l.wt2.to_str().unwrap(), brief, "opus"]).0);
    let mut rows = l.sessions();
    let id = |n: &str| rows.iter().find(|r| r["name"] == n).unwrap()["id"].as_str().unwrap().to_string();
    let (a, b) = (id("a"), id("b"));
    rows.iter_mut().find(|r| r["name"] == "b").unwrap()["status"] = "busy".into();
    let wt = l.wt.to_str().unwrap();
    rows.push(serde_json::json!({"id": "c0", "sessionId": "c0-x", "name": "c", "cwd": "/elsewhere", "kind": "background", "status": "idle"}));
    rows.push(serde_json::json!({"id": "d0", "sessionId": "d0-x", "name": "d", "cwd": wt, "kind": "interactive", "status": "idle"}));
    rows.push(serde_json::json!({"id": "e0", "sessionId": "e0-x", "name": "e", "cwd": wt, "kind": "background", "status": "idle"}));
    rows.push(serde_json::json!({"id": "e1", "sessionId": "e1-x", "name": "e", "cwd": wt, "kind": "background", "status": "idle"}));
    l.set_sessions(&rows);
    let before = calls(&l.state).len();
    let path = l.fast_path();
    for (name, why) in [
        (
            "b",
            "stop b refused: worker b is still busy (quiet ?m): stopping it would cut its turn; override after the checks below, or ask the owner".to_string(),
        ),
        ("z", "worker z is not running".to_string()),
        ("c", "c runs outside this repository's worktrees (/elsewhere)".to_string()),
        ("d", "d is not a background session".to_string()),
        ("e", "more than one session is named e".to_string()),
    ] {
        let (ok, out) = l.run_env(&["stop", name], &[("PATH", &path)]);
        assert!(!ok && out.contains(&why), "{name}: {out}");
    }
    assert!(calls(&l.state)[before..].iter().all(|(_, c)| c[0] == "agents"), "a refused stop called the CLI");

    let (ok, out) = l.run(&["stop", "a"]);
    assert!(ok, "{out}");
    let sid = rows.iter().find(|r| r["name"] == "a").unwrap()["sessionId"].as_str().unwrap().to_string();
    assert_eq!(out, format!("STOPPED name=a id={a} session={sid}\n"));
    let tail: Vec<Vec<String>> = calls(&l.state).into_iter().map(|(_, c)| c).filter(|c| c[0] != "agents").collect();
    assert_eq!(tail[tail.len() - 2..], [vec!["stop".to_string(), a.clone()], vec!["rm".to_string(), a]]);
    assert!(l.sessions().iter().all(|r| r["name"] != "a") && l.sessions().iter().any(|r| r["name"] == "b"));

    // review r2: Claude Code lists a blocked session (rate-limited, or waiting on its user) with a
    // state and no status. E-WSANDBOX.W7 C9 (owner, 2026-11-28): such a dead worker is stopped and
    // removed at once, without the busy wait, and its STOPPED line names the state; busy stays the owner's
    let mut more = rows.clone();
    more.push(serde_json::json!({"id": "f0", "sessionId": "f0-x", "name": "f", "cwd": wt, "kind": "background", "state": "blocked"}));
    more.push(serde_json::json!({"id": "g0", "sessionId": "g0-x", "name": "g", "cwd": wt, "kind": "background", "status": "waiting", "waitingFor": "permission prompt", "state": "blocked"}));
    l.set_sessions(&more);
    for (name, state, id) in [("f", "blocked", "f0"), ("g", "waiting", "g0")] {
        let n0 = calls(&l.state).len();
        let (ok, out) = l.run_env(&["stop", name], &[("PATH", &path)]);
        assert!(ok && out.starts_with(&format!("STOPPED name={name} id={id} session={id}-x state={state}")), "{name}: {out}");
        let new: Vec<Vec<String>> = calls(&l.state)[n0..].iter().map(|(_, c)| c.clone()).collect();
        assert_eq!(new.iter().filter(|c| c[0] == "agents").count(), 1, "{name}: stop waited on a session that is not busy");
        assert_eq!(
            new.iter().filter(|c| c[0] != "agents").cloned().collect::<Vec<_>>(),
            [vec!["stop".to_string(), id.into()], vec!["rm".to_string(), id.into()]],
            "{name}"
        );
    }
    // E-ROUTER3.W5 (W8 result): a finished review worker listed idle with state blocked is stopped
    more.push(serde_json::json!({"id": "h0", "sessionId": "h0-x", "name": "h", "cwd": wt, "kind": "background", "status": "idle", "state": "blocked"}));
    l.set_sessions(&more);
    let (ok, out) = l.run_env(&["stop", "h"], &[("PATH", &path)]);
    assert!(ok && out.starts_with("STOPPED name=h id=h0 "), "{out}");
    let tail: Vec<Vec<String>> = calls(&l.state).into_iter().map(|(_, c)| c).filter(|c| c[0] != "agents").collect();
    assert_eq!(tail[tail.len() - 2..], [vec!["stop".to_string(), "h0".into()], vec!["rm".to_string(), "h0".into()]]);
    l.set_sessions(&rows);

    // review r2: the busy wait follows the worker's id, never another session that takes its name,
    // and a listing that fails inside the wait stops it
    std::fs::write(l.state.join("swap"), "").unwrap();
    let (ok, out) = l.run_env(&["stop", "b"], &[("PATH", &path)]);
    assert!(!ok && out.contains("worker b left the session list while busy; nothing to stop"), "{out}");
    assert!(calls(&l.state).iter().all(|(_, c)| c[0] != "stop" || c[1] != "new0"), "stop closed the session that took the name");
    std::fs::remove_file(l.state.join("swap")).unwrap();
    l.set_sessions(&rows);
    std::fs::write(l.state.join("agents-ok"), "1").unwrap();
    let (ok, out) = l.run_env(&["stop", "b"], &[("PATH", &path)]);
    assert!(!ok && out.contains("cannot list sessions (claude agents --json)"), "{out}");
    std::fs::remove_file(l.state.join("agents-ok")).unwrap();

    // review r1 I1: a busy worker whose session ends while stop waits is gone, said at once, not after 30s
    std::fs::write(l.state.join("vanish"), "").unwrap();
    let n0 = calls(&l.state).len();
    let (ok, out) = l.run_env(&["stop", "b"], &[("PATH", &path)]);
    assert!(!ok && out.contains("worker b left the session list while busy; nothing to stop"), "{out}");
    assert_eq!(calls(&l.state).len() - n0, 2, "stop kept polling a gone session");
    std::fs::remove_file(l.state.join("vanish")).unwrap();
    l.set_sessions(&rows);

    // live run 2026-11-11: a worker's report arrives while its turn is still ending, so the router's
    // stop right after it finds the worker busy; stop waits (bounded) for the turn to end
    std::fs::write(l.state.join("settle"), "").unwrap();
    let (ok, out) = l.run_env(&["stop", "b"], &[("PATH", &path)]);
    assert!(ok && out.starts_with(&format!("STOPPED name=b id={b} ")), "{out}");
}

/// E-ROUTER3.W10 (owner ruling 2026-11-11): `wait` and `send` are gone, with every file under
/// .router/out: a spawn and a stop leave only the brief and its run dir. E-ROUTER3.W8 (owner ruling
/// 2026-11-11, probe P3 i): the old `resume <name> <sid> <worktree> <brief>` is gone. E-WSANDBOX.W5:
/// `resume <name>` and `status [<name>]` are modes again, taking nothing but a name.
#[test]
fn launcher_has_only_its_modes_and_writes_no_out_dir() {
    let l = launcher();
    for args in [vec!["wait", "n"], vec!["send", "n", ".router/briefs/b.md"], vec!["brief", "n", ".router/briefs/b.md"]] {
        let o = l.cmd(&args, &[]).output().unwrap();
        assert_eq!(o.status.code(), Some(2), "{args:?}");
        assert!(String::from_utf8_lossy(&o.stderr).contains("spawn|stop|resume|status|prune|worktree|watchdog"), "{args:?}: {o:?}");
    }
    let o = l.cmd(&["resume", "n", "0b8a4f4e-1c2d-4e5f-8a9b-0c1d2e3f4a5b", l.wt.to_str().unwrap(), ".router/briefs/b.md"], &[]).output().unwrap();
    assert_eq!(o.status.code(), Some(2));
    assert!(String::from_utf8_lossy(&o.stderr).contains("resume <name>"), "{o:?}");
    assert_eq!(calls(&l.state).len(), 0, "an unknown mode called the CLI");
    assert!(l.run(&["spawn", "n", l.wt.to_str().unwrap(), ".router/briefs/b.md", "opus"]).0);
    l.stop("n");
    let mut entries: Vec<String> = std::fs::read_dir(l.main.join(".router")).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
    entries.sort();
    assert_eq!(entries, ["briefs", "runs"]);
    assert_eq!(std::fs::read_dir(l.main.join(".router/runs")).unwrap().count(), 1);
}

/// Unit (E-TESTOPT.W5 round 2): the shim runs from a checkout whose path holds a quote, a space or a `$`.
#[test]
fn the_git_shim_runs_from_a_path_with_quotes_and_spaces() {
    let d = TempDir::new().unwrap();
    let dir = d.path().join("Bob's $HOME dir");
    std::fs::create_dir_all(&dir).unwrap();
    let config = dir.join("gitconfig");
    std::fs::write(&config, "[maintenance]\n\tauto = false\n").unwrap();
    let real = String::from_utf8(common::cmd("sh").args(["-c", "command -v git"]).output().unwrap().stdout).unwrap();
    let shim = dir.join("git");
    std::fs::write(&shim, common::git_shim_script(real.trim(), config.to_str().unwrap())).unwrap();
    let o = common::cmd("sh").arg(&shim).args(["config", "--global", "--list"]).env_remove("GIT_CONFIG_GLOBAL").output().unwrap();
    assert_eq!(String::from_utf8_lossy(&o.stdout), "maintenance.auto=false\n", "{}", String::from_utf8_lossy(&o.stderr));
    assert_eq!(common::sh_quote("it's"), "'it'\\''s'");
}

/// E-ROUTER3.W8 (DEC-46, points 6 and 7): a worker loads the project's and its worktree's local
/// settings only and no MCP server (probe P1: the user source brought 42 allow entries, the user's
/// plugins and the connectors); its prompt opens with the GIT_ check and asks every network command
/// for a timeout (probe P3: a host outside the local network makes the call wait).
#[test]
fn launcher_starts_a_worker_on_project_settings_alone_with_no_mcp_server() {
    let l = launcher();
    let wt = l.wt.to_str().unwrap();
    for (name, extra) in [("a", vec![]), ("p", vec!["--permission-mode", "plan"])] {
        let mut args = vec!["spawn", name, wt, ".router/briefs/b.md", "opus"];
        args.extend(&extra);
        let (ok, out) = l.run(&args);
        assert!(ok && out.contains(" branch=w snapshot="), "{out}");
        let a = worker_argv(&l.state, name);
        for once in ["--setting-sources", "--strict-mcp-config", "--settings", "--plugin-dir"] {
            assert_eq!(a.iter().filter(|x| *x == once).count(), 1, "{once} in {a:?}");
        }
        for no in ["--mcp-config", "--add-dir", "--resume", "--dangerously-skip-permissions"] {
            assert!(!a.iter().any(|x| x == no), "{no} in {a:?}");
        }
        let prompt = a.last().unwrap();
        // the launcher drops every inherited GIT_* itself, so the check is where git resolves, not an
        // empty environment (E-ROUTER3.W8 live run)
        assert!(
            prompt.contains(&format!("First action: git rev-parse --show-toplevel must print {} (", l.wt.canonicalize().unwrap().display()))
                && prompt.contains("(if it prints anything else, report that and stop)")
                && !prompt.contains("grep ^GIT_"),
            "{prompt}"
        );
        assert!(prompt.contains("Give every network command a timeout"), "{prompt}");
        // E-SANDBOXCLEAN.W2: a blocked command is reported, not approved; the request file and the literal
        // approval line are gone from the prompt
        assert!(
            prompt.contains("report the exact command and why to the router; the owner or the router runs it")
                && !prompt.contains("requests/<n>.cmd")
                && !prompt.contains("router-except.sh")
                && !prompt.contains("$KEEL_APPROVED"),
            "the prompt still carries the request sentence: {prompt}"
        );
    }
}

/// E-ROUTER3.W8 (DEC-46, point 4): the review runs in a fresh `--review` worker, the only one granted
/// the cr note; it gets no edit tool, no `git add` and no `git commit`. Every other worker is denied
/// the cr note.
#[test]
fn only_a_review_worker_is_granted_the_cr_note_and_it_gets_no_edit_tools() {
    let l = launcher();
    let wt = l.wt.to_str().unwrap();
    let brief = ".router/briefs/b.md";
    for (i, extra) in
        [vec!["--review", "--review"], vec!["--review", "yes"], vec!["--review=yes"], vec!["--review", "--effort", "high", "--review"]].into_iter().enumerate()
    {
        let name = format!("r{i}");
        let mut args = vec!["spawn", name.as_str(), wt, brief, "opus"];
        args.extend(&extra);
        let (ok, out) = l.run(&args);
        assert!(!ok && out.contains("[--review [--candidates <finder>]]"), "{extra:?}: {out}");
        assert_eq!(l.starts(&name), 0, "{extra:?} started a worker");
    }
    let (ok, out) = l.run(&["spawn", "author", wt, brief, "opus"]);
    assert!(ok, "{out}");
    let (ok, out) = l.run(&["spawn", "reviewer", wt, brief, "opus", "--review", "--effort", "high"]);
    assert!(ok, "{out}");
    argv_of(&l.state, "author", false);
    assert_eq!(option(&argv_of(&l.state, "reviewer", true), "--effort"), "high");
    let review = |name: &str| std::fs::read_to_string(run_dir(&l, name).join("review")).unwrap();
    assert_eq!((review("author"), review("reviewer")), ("no\n".to_string(), "yes\n".to_string()));
}

/// E-ROUTER3.W8 (DEC-46, point 12; probe P1: a `--bg` session takes the launching shell's
/// environment, and a leaked GIT_DIR silenced the doc hooks). Run with GIT_* naming another
/// repository, every mode acts on its own repository, that one stays byte-identical, and the CLI the
/// launcher runs sees no GIT_* at all.
#[test]
fn launcher_ignores_inherited_git_variables() {
    let l = launcher();
    let other = l.main.parent().unwrap().join("other");
    decoy(&other);
    let before = decoy_state(&other);
    let hostile = hostile_git_env(&other);
    let env: Vec<(&str, &str)> = hostile.iter().map(|(k, v)| (*k, v.as_str())).collect();
    let run = |args: &[&str]| {
        let (ok, out) = l.run_env(args, &env);
        assert!(ok, "{args:?}: {out}");
        out
    };
    let wt = l.wt.to_str().unwrap();
    let out = run(&["spawn", "n", wt, ".router/briefs/b.md", "opus"]);
    assert!(out.contains(" branch=w ") && out.contains(&format!(" worktree={wt}")), "{out}");
    let mut rows = l.sessions();
    rows.push(router_row(&l));
    l.set_sessions(&rows);
    let out = run(&["watchdog", "facts", "r1"]);
    assert!(out.contains("n: DONE · quiet ? · w · "), "{out}");
    assert!(run(&["stop", "n"]).starts_with("STOPPED name=n "));
    let p = format!("{}-E-X-w1-a", l.main.display());
    assert!(run(&["worktree", "add", "wu/E-X/w1-a"]).starts_with(&format!("WORKTREE path={p} branch=wu/E-X/w1-a base=epic/E-X ")));
    assert_eq!(run(&["worktree", "remove", "wu/E-X/w1-a"]), format!("REMOVED path={p} branch=wu/E-X/w1-a\n"));
    assert_eq!(decoy_state(&other), before, "the other repository changed");
    let seen = std::fs::read_to_string(l.state.join("git-env")).unwrap_or_default();
    assert!(seen.is_empty(), "the CLI saw {seen}");
    assert!(calls(&l.state).iter().any(|(_, a)| a[0] == "--bg"), "no session started");
}

/// E-ROUTER3.W8 (W3 absorbed, backlog R1), E-APPBUNDLE.W4: the worker's persona is the Keel folder's, passed as
/// `--agents`, so a worktree needs none of its own and a folder with no worker persona starts nothing. Refused
/// before any run dir or brief copy exists; so is a detached worktree (DEC-46 point 15).
#[test]
fn spawn_refuses_a_keel_folder_without_the_worker_persona_and_a_detached_worktree() {
    let l = launcher();
    assert!(!l.wt.join(".claude").exists(), "the worktree holds no persona, and the fixture spawns from it");
    let agents = l.k.join("settings/agents.json");
    let line = format!("no worker persona in {}: run keel bundle write, or open the Keel app", agents.display());
    let good = std::fs::read_to_string(&agents).unwrap();
    for bad in [None, Some("{\"router\": {\"description\": \"r\", \"prompt\": \"p\"}}"), Some("not json"), Some("{\"worker\": \"words\"}")] {
        match bad {
            Some(b) => std::fs::write(&agents, b).unwrap(),
            None => std::fs::remove_file(&agents).unwrap(),
        }
        let (ok, out) = l.run(&["spawn", "n", l.wt.to_str().unwrap(), ".router/briefs/b.md", "opus"]);
        assert!(!ok && out.contains(&line), "{bad:?}: {out}");
        assert_eq!(l.starts("n"), 0);
    }
    std::fs::write(&agents, good).unwrap();
    git(&l.wt2, &["checkout", "-q", "--detach"]);
    let (ok, out) = l.run(&["spawn", "n", l.wt2.to_str().unwrap(), ".router/briefs/b.md", "opus"]);
    assert!(!ok && out.contains("has a detached HEAD: a worker runs on a branch"), "{out}");
    assert_eq!(l.starts("n"), 0);
    assert!(!l.main.join(".router/runs").exists(), "a refused spawn left a run dir");
    assert!(brief_copies(&l.wt).is_empty() && brief_copies(&l.wt2).is_empty());
}

/// E-APPBUNDLE.W4 review round 1 (finding 3): the Keel folder holds the launcher's scripts and the worker's file
/// guard, so a folder inside any worktree a worker may edit - the target's or another worker's - starts nothing, on
/// spawn and on resume. One inside the router's or the main checkout is how this repository runs itself and is
/// allowed. Nothing is made before the refusal.
#[test]
fn a_keel_folder_inside_a_worktree_starts_nothing_on_spawn_or_resume() {
    let l = launcher();
    let brief = ".router/briefs/b.md";
    let copy = |into: &Path| -> String {
        let k = into.join("keel-copy");
        assert!(common::cmd("cp").arg("-R").arg(&l.k).arg(&k).status().unwrap().success());
        k.to_str().unwrap().to_string()
    };
    let (in_wt, in_wt2) = (copy(&l.wt), copy(&l.wt2));
    for (k, whose) in [(&in_wt, "the target's"), (&in_wt2, "another worker's")] {
        let (ok, out) = l.run_env(&["spawn", "n", l.wt.to_str().unwrap(), brief, "opus"], &[("KEEL_HOME", k)]);
        assert!(!ok && out.contains("the Keel folder") && out.contains("lies inside the worktree") && out.contains("KEEL_HOME"), "{whose}: {out}");
        assert_eq!(l.starts("n"), 0, "{whose}");
        assert!(!l.main.join(".router/runs").exists(), "{whose}: a refused spawn left a run dir");
        assert!(brief_copies(&l.wt).is_empty() && brief_copies(&l.wt2).is_empty(), "{whose}");
    }
    // inside the main checkout is the project's own way: it starts
    let in_main = copy(&l.main);
    let (ok, out) = l.run_env(&["spawn", "n", l.wt.to_str().unwrap(), brief, "opus"], &[("KEEL_HOME", &in_main)]);
    assert!(ok && out.starts_with("RUNNING name=n "), "{out}");
    // a resume from a folder inside a worktree is refused the same way
    l.stop("n");
    write_transcript(&l, &l.wt, field(&out, "session="), &[user_line("2027-01-15T07:00:00Z")]);
    let before = l.starts("n");
    let (ok, out) = l.run_env(&["resume", "n"], &[("KEEL_HOME", &in_wt)]);
    assert!(!ok && out.contains("lies inside the worktree"), "{out}");
    assert_eq!(l.starts("n"), before, "a refused resume started a session");
    let (ok, out) = l.run_env(&["resume", "n"], &[("KEEL_HOME", &in_main)]);
    assert!(ok && out.starts_with("RESUMED name=n "), "{out}");
}

/// E-ROUTER3.W8 (W3 absorbed, backlog R6 row 3): two launches of one name in the same second both
/// passed the live check. The lock covers the live check and the start; no lock outlives a launch,
/// whatever its outcome, and another name is not held up.
#[test]
fn a_name_whose_launch_is_in_progress_is_refused_and_no_lock_outlives_a_launch() {
    let l = launcher();
    let (wt, wt2, brief) = (l.wt.to_str().unwrap(), l.wt2.to_str().unwrap(), ".router/briefs/b.md");
    let runs = l.main.join(".router/runs");
    let lock = runs.join(".lock-n");
    std::fs::create_dir_all(&lock).unwrap();
    let (ok, out) = l.run(&["spawn", "n", wt, brief, "opus"]);
    assert!(!ok && out.contains(&format!("a launch of n is in progress ({})", lock.display())), "{out}");
    assert_eq!(l.starts("n"), 0);
    assert!(lock.exists(), "a refused launch removed the lock it did not take");
    let locks = || std::fs::read_dir(&runs).unwrap().filter(|e| e.as_ref().unwrap().file_name().to_str().unwrap().starts_with(".lock-")).count();
    // RUNNING, while n's launch holds its lock
    let (ok, out) = l.run(&["spawn", "m", wt, brief, "opus"]);
    assert!(ok && out.starts_with("RUNNING name=m "), "{out}");
    std::fs::remove_dir(&lock).unwrap();
    assert_eq!(locks(), 0, "RUNNING");
    // refused inside the lock: the name is live
    let (ok, out) = l.run(&["spawn", "m", wt2, brief, "opus"]);
    assert!(!ok && out.contains("still running"), "{out}");
    assert_eq!(locks(), 0, "refused");
    // DEAD
    std::fs::write(l.state.join("refuse"), "no\n").unwrap();
    let (ok, out) = l.run(&["spawn", "d", wt, brief, "opus"]);
    assert!(!ok && out.starts_with("DEAD name=d "), "{out}");
    assert_eq!(locks(), 0, "DEAD");
    std::fs::remove_file(l.state.join("refuse")).unwrap();
    // UNLISTED: the live check reads the list, the look after the start cannot
    std::fs::write(l.state.join("agents-ok"), "1").unwrap();
    let (ok, out) = l.run(&["spawn", "u", wt, brief, "opus"]);
    assert!(!ok && out.starts_with("UNLISTED name=u "), "{out}");
    assert_eq!(locks(), 0, "UNLISTED");
}

/// E-ROUTER3.W8 (W3 absorbed, backlog R6 row 2; DEC-46 point 15): stop removes the brief copies its
/// session's run dir records, only a real `.router-brief.XXXXXX` dir directly under that worktree, and
/// leaves another session's; `drift=` names the branch the worktree moved to since the spawn.
#[test]
fn stop_removes_that_sessions_brief_copies_and_reports_branch_drift() {
    let l = launcher();
    let (wt, wt2, brief) = (l.wt.to_str().unwrap(), l.wt2.to_str().unwrap(), ".router/briefs/b.md");
    let copy = |name: &str, wt: &str| {
        let (ok, out) = l.run(&["spawn", name, wt, brief, "opus"]);
        assert!(ok, "{out}");
        PathBuf::from(field(&out, "brief=")).parent().unwrap().to_path_buf()
    };
    let (a, b) = (copy("a", wt), copy("b", wt));
    let (ok, out) = l.run(&["stop", "a"]);
    assert!(ok && !out.contains("drift="), "{out}");
    assert!(!a.exists() && b.join("brief.md").exists(), "a's copy {a:?}, b's copy {b:?}");

    git(&l.wt, &["switch", "-q", "-c", "other"]);
    let (ok, out) = l.run(&["stop", "b"]);
    assert!(ok && out.ends_with(" drift=other\n"), "{out}");
    assert!(!b.exists());
    assert!(brief_copies(&l.wt).is_empty(), "{:?}", brief_copies(&l.wt));

    // a recorded copy swapped for a symlink is not followed
    let victim = l.main.parent().unwrap().join("victim");
    std::fs::create_dir_all(&victim).unwrap();
    std::fs::write(victim.join("keep"), "x").unwrap();
    let c = copy("c", wt2);
    std::fs::remove_dir_all(&c).unwrap();
    std::os::unix::fs::symlink(&victim, &c).unwrap();
    l.stop("c");
    assert!(victim.join("keep").exists(), "stop followed a symlinked copy");
    // a recorded path outside the worktree is not removed
    let outside = l.main.parent().unwrap().join(".router-brief.ABCDEF");
    std::fs::create_dir_all(&outside).unwrap();
    copy("e", wt2);
    let rd = run_dir(&l, "e");
    let set_mode = |p: &Path, m: u32| std::fs::set_permissions(p, std::os::unix::fs::PermissionsExt::from_mode(m)).unwrap();
    set_mode(&rd, 0o755);
    set_mode(&rd.join("brief-copy"), 0o644);
    std::fs::write(rd.join("brief-copy"), format!("{}\n", outside.display())).unwrap();
    l.stop("e");
    assert!(outside.exists(), "stop removed a path outside the worktree");
}

/// Independent review HIGH: a worker listed only as `state: working` is busy (as the watchdog reads it),
/// so stop gives it the busy wait and then leaves it to the owner (Q2, owner 2026-11-28); C9 stops only a
/// dead worker.
#[test]
fn stop_holds_a_worker_listed_only_as_working() {
    let l = launcher();
    let wt = l.wt.to_str().unwrap();
    l.set_sessions(&[serde_json::json!({"id": "w0", "sessionId": "w0-x", "name": "w", "cwd": wt, "kind": "background", "state": "working"})]);
    let path = l.fast_path();
    let (ok, out) = l.run_env(&["stop", "w"], &[("PATH", &path)]);
    assert!(
        !ok && out.contains("worker w is still busy (quiet ?m): stopping it would cut its turn; override after the checks below, or ask the owner"),
        "{out}"
    );
    assert!(calls(&l.state).iter().all(|(_, c)| c[0] == "agents"), "stop closed a working worker");
}

/// E-CHECKFAST.W4 (G), narrowed by E-SANDBOXCLEAN.W2: a launcher run reads the fixture's TMPDIR, never the
/// caller's: a worktree add's main install records its stamp under the fixture's temp root.
#[test]
fn every_launcher_run_takes_the_fixtures_own_temp_root() {
    let l = launcher();
    let tmp = l.state.join("tmp");
    std::fs::create_dir_all(l.main.join("app")).unwrap();
    std::fs::write(l.main.join("app/pnpm-lock.yaml"), "lockfileVersion: '9.0'\n").unwrap();
    let bin = l.state.join("bin");
    std::fs::create_dir_all(&bin).unwrap();
    let pnpm = bin.join("pnpm");
    std::fs::write(&pnpm, "#!/bin/sh\nexit 0\n").unwrap();
    std::fs::set_permissions(&pnpm, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
    let path = common::path_with(&bin);
    let (ok, out) = l.run_env(&["worktree", "add", "wu/E-X/w1"], &[("PATH", &path)]);
    assert!(ok, "{out}");
    let main = l.main.canonicalize().unwrap();
    let sum = String::from_utf8(
        common::cmd("sh").args(["-c", "printf '%s\\n' \"$1\" | cksum | cut -d' ' -f1", "-", main.to_str().unwrap()]).output().unwrap().stdout,
    )
    .unwrap();
    let stamp = tmp.join(format!("keel-main-install-{}", sum.trim()));
    assert!(stamp.is_file(), "the add recorded no stamp under the fixture's temp root: {out}");
}

/// E-WTCOPY.W1 review round 1: the launcher's cow() and the post-checkout hook's clone() are one rule
/// (copy-on-write only, reflink then clonefile); a change to one must reach the other.
#[test]
fn the_launchers_cow_is_the_post_checkout_hooks_clone() {
    let body = |text: &str, name: &str| -> String {
        let l = text.lines().find(|l| l.starts_with(&format!("{name}() {{"))).unwrap_or_else(|| panic!("no {name}()"));
        l[name.len()..].to_string()
    };
    let launcher = std::fs::read_to_string(root().join("scripts/router-worker.sh")).unwrap();
    let main = std::fs::read_to_string(root().join("src/main.rs")).unwrap();
    assert_eq!(body(&launcher, "cow"), body(&main, "clone"));
}

/// E-ROUTERMERGE integration, on a temp repository with a local bare origin, a stub claude (no session)
/// and a stub keel whose verify-dod is green: each refusal writes nothing; a signed WU merges --no-ff
/// into its epic, a key-signed epic into main; sync merges main into the epic; a conflict leaves no
/// MERGE_HEAD and names its paths; push sends an epic branch and main and refuses a wu branch and a
/// main that adds a commit no key-signed merge carries.
#[test]
fn merge_sync_and_push_act_only_on_the_exact_signed_tip_and_leave_nothing_half_done() {
    let t = TempDir::new().unwrap();
    let d = t.path().canonicalize().unwrap();
    let (repo, epic_wt, origin) = (d.join("r"), d.join("r-epic"), d.join("origin.git"));
    std::fs::create_dir_all(repo.join("scripts")).unwrap();
    std::fs::copy(root().join("scripts/router-worker.sh"), repo.join("scripts/router-worker.sh")).unwrap();
    let stub = |p: &Path, body: &str| {
        std::fs::write(p, body).unwrap();
        std::fs::set_permissions(p, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
    };
    stub(&d.join("claude"), "#!/bin/sh\n[ \"$1 $2\" = \"agents --json\" ] && { cat \"$(dirname \"$0\")/agents.json\" 2>/dev/null || echo '[]'; }\n");
    // verify-dod is red on a note whose sig is FORGED (keel's real check 8 refuses a bad signature)
    // --key-signed: keel's tier rule, here the roster's one key line (k); the real rule is keel's (tests/suite/verify_dod/one_part.rs key_signed_needs_the_signers_roster_tier_to_be_key)
    stub(
        &d.join("keel"),
        "#!/bin/sh\ngit notes --ref=mr show \"$3\" 2>/dev/null | grep -q FORGED && exit 1\ncase \"$*\" in *--key-signed*) git notes --ref=mr show \"$3\" | grep -q '\"signer\":\"k\"' || exit 1;; esac\nexit 0\n",
    );
    let g = |dir: &Path, a: &[&str]| -> String {
        let o =
            common::cmd("git").args(["-c", "user.name=t", "-c", "user.email=t@t", "-c", "core.hooksPath=/dev/null"]).args(a).current_dir(dir).output().unwrap();
        assert!(o.status.success(), "git {a:?}: {}", String::from_utf8_lossy(&o.stderr));
        String::from_utf8_lossy(&o.stdout).trim().to_string()
    };
    g(&d, &["init", "-q", "-b", "main", repo.to_str().unwrap()]);
    std::fs::write(repo.join("f"), "a\n").unwrap();
    std::fs::create_dir_all(repo.join(".keel")).unwrap();
    std::fs::write(repo.join(".keel/mr-allowed"), "username: u\nkey: k ssh-ed25519 AAAA\n").unwrap();
    std::fs::write(repo.join(".keel/config.toml"), format!("[push]\norigin = \"{}\"\n", origin.display())).unwrap();
    g(&repo, &["add", "-A"]);
    g(&repo, &["commit", "-qm", "init"]);
    g(&d, &["init", "-q", "--bare", origin.to_str().unwrap()]);
    g(&repo, &["remote", "add", "origin", origin.to_str().unwrap()]);
    g(&repo, &["push", "-q", "origin", "main"]);
    g(&repo, &["branch", "epic/E-X"]);
    g(&repo, &["worktree", "add", "-q", epic_wt.to_str().unwrap(), "epic/E-X"]);
    g(&repo, &["branch", "wu/E-X/a", "epic/E-X"]);
    let wu_wt = d.join("r-wu");
    g(&repo, &["worktree", "add", "-q", wu_wt.to_str().unwrap(), "wu/E-X/a"]);
    std::fs::write(wu_wt.join("g"), "b\n").unwrap();
    g(&wu_wt, &["add", "g"]);
    g(&wu_wt, &["commit", "-qm", "wu"]);
    let tip = g(&repo, &["rev-parse", "wu/E-X/a"]);
    let run = |a: &[&str]| -> (i32, String, String) {
        let o = common::cmd("sh")
            .arg(repo.join("scripts/router-worker.sh"))
            .args(a)
            .current_dir(&repo)
            .env("ROUTER_CLAUDE", d.join("claude"))
            .env("ROUTER_KEEL", d.join("keel"))
            .env("GIT_AUTHOR_NAME", "t")
            .env("GIT_AUTHOR_EMAIL", "t@t")
            .env("GIT_COMMITTER_NAME", "t")
            .env("GIT_COMMITTER_EMAIL", "t@t")
            .env("KEEL_LAUNCHER_BOUND", "30")
            .output()
            .unwrap();
        (o.status.code().unwrap_or(-1), String::from_utf8_lossy(&o.stdout).into_owned(), String::from_utf8_lossy(&o.stderr).into_owned())
    };
    let epic_before = g(&repo, &["rev-parse", "epic/E-X"]);
    // no sign-off, a moved tip, a dirty target: refused, nothing written
    let (c, _, e) = run(&["merge", "wu/E-X/a", &tip]);
    assert!(c == 2 && e.contains("no mr note"), "{e}");
    g(&repo, &["notes", "--ref=mr", "add", "-m", r#"{"tier":"username","sig":null}"#, &tip]);
    let (c, _, e) = run(&["merge", "wu/E-X/a", "0123456789abcdef0123456789abcdef01234567"]);
    assert!(c == 2 && e.contains("sign the new tip"), "{e}");
    std::fs::write(epic_wt.join("junk"), "x").unwrap();
    let (c, _, e) = run(&["merge", "wu/E-X/a", &tip]);
    assert!(c == 2 && e.contains("dirty folder"), "{e}");
    std::fs::remove_file(epic_wt.join("junk")).unwrap();
    assert_eq!(g(&repo, &["rev-parse", "epic/E-X"]), epic_before, "a refusal moved the epic");
    // a busy worker in the target folder: refused; an idle one is named in the result line
    let row = |st: &str| serde_json::json!([{"name": "w-epic", "id": "i", "sessionId": "s", "cwd": epic_wt, "status": st, "kind": "background"}]).to_string();
    std::fs::write(d.join("agents.json"), row("busy")).unwrap();
    let (c, _, e) = run(&["merge", "wu/E-X/a", &tip]);
    assert!(c == 2 && e.contains("busy") && e.contains("w-epic"), "{e}");
    assert_eq!(g(&repo, &["rev-parse", "epic/E-X"]), epic_before, "a busy target was merged into");
    std::fs::write(d.join("agents.json"), row("idle")).unwrap();
    // signed: merged --no-ff, the tip its second parent; again: nothing to merge
    let (c, o, e) = run(&["merge", "wu/E-X/a", &tip]);
    assert!(c == 0 && o.starts_with("MERGED target=epic/E-X tip=") && o.contains("idle=w-epic"), "{o}{e}");
    std::fs::remove_file(d.join("agents.json")).unwrap();
    assert_eq!(g(&repo, &["rev-parse", "epic/E-X^2"]), tip);
    let (c, _, e) = run(&["merge", "wu/E-X/a", &tip]);
    assert!(c == 2 && e.contains("already in epic/E-X"), "{e}");
    let (c, o, e) = run(&["push", "epic/E-X"]);
    assert!(c == 0 && o.starts_with("PUSHED branch=epic/E-X old=none"), "{o}{e}");
    // sync, then a planted conflict: aborted and named
    std::fs::write(repo.join("h"), "c\n").unwrap();
    g(&repo, &["add", "h"]);
    g(&repo, &["commit", "-qm", "main2"]);
    let (c, o, e) = run(&["sync", "epic/E-X"]);
    assert!(c == 0 && o.starts_with("SYNCED epic=epic/E-X main="), "{o}{e}");
    std::fs::write(repo.join("f"), "m\n").unwrap();
    g(&repo, &["commit", "-qam", "mainf"]);
    std::fs::write(epic_wt.join("f"), "e\n").unwrap();
    g(&epic_wt, &["commit", "-qam", "epicf"]);
    let (c, o, _) = run(&["sync", "epic/E-X"]);
    assert!(c == 1 && o.starts_with("CONFLICT target=epic/E-X") && o.contains("paths=f"), "{o}");
    assert!(!epic_wt.join(".git").is_dir() && g(&epic_wt, &["status", "--porcelain"]).is_empty(), "a conflict left a half merge");
    // an epic signed by name does not reach main; a key-signed one does; main pushes only key-signed merges
    g(&epic_wt, &["merge", "-q", "--no-edit", "-X", "ours", "main"]);
    let et = g(&repo, &["rev-parse", "epic/E-X"]);
    g(&repo, &["notes", "--ref=mr", "add", "-m", r#"{"signer":"u","tier":"username","sig":null}"#, &et]);
    let (c, _, e) = run(&["merge", "epic/E-X", &et]);
    assert!(c == 2 && e.contains("not key-backed"), "{e}");
    // a note that only claims the key tier: a signer the roster lists by name, or a forged signature
    for forged in [r#"{"signer":"u","tier":"key","sig":"S"}"#, r#"{"signer":"k","tier":"key","sig":"FORGED"}"#] {
        g(&repo, &["notes", "--ref=mr", "add", "-f", "-m", forged, &et]);
        let (c, _, e) = run(&["merge", "epic/E-X", &et]);
        assert!(c == 2, "{forged}: {e}");
    }
    let (c, _, e) = run(&["push", "main"]);
    assert!(c == 2 && e.contains("not a merge"), "main adds two direct commits: {e}");
    g(&repo, &["push", "-q", "origin", "main"]);
    g(&repo, &["notes", "--ref=mr", "add", "-f", "-m", r#"{"signer":"k","tier":"key","sig":"S"}"#, &et]);
    let (c, o, e) = run(&["merge", "epic/E-X", &et]);
    assert!(c == 0 && o.starts_with("MERGED target=main"), "{o}{e}");
    // main's push verifies each merge's sign-off: a note forged after the merge is refused
    g(&repo, &["notes", "--ref=mr", "add", "-f", "-m", r#"{"signer":"k","tier":"key","sig":"FORGED"}"#, &et]);
    let (c, _, e) = run(&["push", "main"]);
    assert!(c == 2 && e.contains("no sign-off the gate accepts"), "{e}");
    g(&repo, &["notes", "--ref=mr", "add", "-f", "-m", r#"{"signer":"k","tier":"key","sig":"S"}"#, &et]);
    // origin must be the pinned URL, with no pushurl and no insteadOf rewrite
    let other = d.join("other.git");
    g(&d, &["init", "-q", "--bare", other.to_str().unwrap()]);
    g(&repo, &["remote", "set-url", "origin", other.to_str().unwrap()]);
    let (c, _, e) = run(&["push", "main"]);
    assert!(c == 2 && e.contains("pinned"), "{e}");
    g(&repo, &["remote", "set-url", "origin", origin.to_str().unwrap()]);
    g(&repo, &["config", "remote.origin.pushurl", other.to_str().unwrap()]);
    let (c, _, e) = run(&["push", "main"]);
    assert!(c == 2 && e.contains("pushurl"), "{e}");
    g(&repo, &["config", "--unset", "remote.origin.pushurl"]);
    g(&repo, &["config", &format!("url.{}.pushInsteadOf", other.display()), origin.to_str().unwrap()]);
    let (c, _, e) = run(&["push", "main"]);
    assert!(c == 2 && e.contains("insteadOf"), "{e}");
    g(&repo, &["config", "--remove-section", &format!("url.{}", other.display())]);
    // the repository's core.sshCommand is never run
    g(&repo, &["config", "core.sshCommand", &format!("touch {}", d.join("ran").display())]);
    let (c, o, e) = run(&["push", "main"]);
    assert!(c == 0 && o.starts_with("PUSHED branch=main"), "{o}{e}");
    assert!(!d.join("ran").exists(), "core.sshCommand ran");
    assert_eq!(g(&origin, &["rev-parse", "main"]), g(&repo, &["rev-parse", "main"]));
    assert!(g(&other, &["for-each-ref"]).is_empty(), "the other remote got a push");
    let (c, _, e) = run(&["push", "wu/E-X/a"]);
    assert!(c == 2 && e.contains("never a wu branch"), "{e}");
    // a merge whose tree is not git's plain merge of its parents (a change made by hand inside it) is
    // never pushed, and a local origin/main moved onto it changes nothing: origin is asked (ls-remote)
    let landed = g(&repo, &["rev-parse", "main"]);
    g(&repo, &["branch", "side", "main"]);
    g(&repo, &["switch", "-q", "side"]);
    std::fs::write(repo.join("s"), "s\n").unwrap();
    g(&repo, &["add", "s"]);
    g(&repo, &["commit", "-qm", "side"]);
    let side = g(&repo, &["rev-parse", "HEAD"]);
    g(&repo, &["notes", "--ref=mr", "add", "-f", "-m", r#"{"signer":"k","tier":"key","sig":"S"}"#, &side]);
    g(&repo, &["switch", "-q", "main"]);
    g(&repo, &["merge", "-q", "--no-ff", "--no-commit", "side"]);
    std::fs::write(repo.join("f"), "slipped in\n").unwrap();
    g(&repo, &["add", "f"]);
    g(&repo, &["commit", "-qm", "hand-made merge"]);
    g(&repo, &["update-ref", "refs/remotes/origin/main", "HEAD"]);
    let (c, _, e) = run(&["push", "main"]);
    assert!(c == 2 && e.contains("not the plain merge"), "{e}");
    assert_eq!(g(&origin, &["rev-parse", "main"]), landed, "a hand-made merge reached origin");
    // a transport setting that re-routes or unverifies the push: refused
    g(&repo, &["config", "http.proxy", "http://127.0.0.1:9"]);
    let (c, _, e) = run(&["push", "main"]);
    assert!(c == 2 && e.contains("transport"), "{e}");
    g(&repo, &["config", "--unset", "http.proxy"]);
    assert!(!g(&origin, &["for-each-ref", "refs/tags"]).contains("refs/"), "a tag was pushed");
}

/// E-ROUTERMERGE epic review round 1 (the blocker): push sends the tip it checked, never the branch as it is
/// when git runs. A git on PATH moves the local branch, or origin's, right after the launcher's ls-remote:
/// a moved local branch still pushes the checked sha (and says so); a moved origin refuses (the lease).
#[test]
fn push_sends_the_checked_tip_and_a_moved_origin_refuses() {
    let t = TempDir::new().unwrap();
    let d = t.path().canonicalize().unwrap();
    let (repo, origin, bin) = (d.join("r"), d.join("origin.git"), d.join("bin"));
    std::fs::create_dir_all(repo.join("scripts")).unwrap();
    std::fs::create_dir_all(&bin).unwrap();
    std::fs::copy(root().join("scripts/router-worker.sh"), repo.join("scripts/router-worker.sh")).unwrap();
    let exe = |p: &Path, body: &str| {
        std::fs::write(p, body).unwrap();
        std::fs::set_permissions(p, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
    };
    let g = |dir: &Path, a: &[&str]| -> String {
        let o =
            common::cmd("git").args(["-c", "user.name=t", "-c", "user.email=t@t", "-c", "core.hooksPath=/dev/null"]).args(a).current_dir(dir).output().unwrap();
        assert!(o.status.success(), "git {a:?}: {}", String::from_utf8_lossy(&o.stderr));
        String::from_utf8_lossy(&o.stdout).trim().to_string()
    };
    let real = format!("{}/git", g(&d, &["--exec-path"]));
    // the git the launcher finds first: runs the real one, then after an ls-remote moves what MOVE_* name
    exe(
        &bin.join("git"),
        &format!(
            "#!/bin/sh\n\"{real}\" \"$@\"; r=$?\ncase \" $* \" in *\" ls-remote \"*)\n  [ -z \"$MOVE_LOCAL\" ] || \"{real}\" -C \"{r}\" update-ref refs/heads/epic/E-X \"$MOVE_LOCAL\"\n  [ -z \"$MOVE_REMOTE\" ] || \"{real}\" -C \"{o}\" update-ref refs/heads/epic/E-X \"$MOVE_REMOTE\";;\nesac\nexit $r\n",
            r = repo.display(),
            o = origin.display()
        ),
    );
    // the session list is read after the target's tip is checked: MOVE_TARGET moves the epic right there
    exe(
        &d.join("claude"),
        &format!("#!/bin/sh\n[ -z \"$MOVE_TARGET\" ] || \"{real}\" -C \"{}\" update-ref refs/heads/epic/E-X \"$MOVE_TARGET\"\necho '[]'\n", repo.display()),
    );
    exe(&d.join("keel"), "#!/bin/sh\nexit 0\n");
    g(&d, &["init", "-q", "-b", "main", repo.to_str().unwrap()]);
    std::fs::create_dir_all(repo.join(".keel")).unwrap();
    std::fs::write(repo.join(".keel/config.toml"), format!("[push]\norigin = \"{}\"\n", origin.display())).unwrap();
    g(&repo, &["add", "-A"]);
    g(&repo, &["commit", "-qm", "init"]);
    g(&d, &["init", "-q", "--bare", origin.to_str().unwrap()]);
    g(&repo, &["remote", "add", "origin", origin.to_str().unwrap()]);
    g(&repo, &["push", "-q", "origin", "main"]);
    g(&repo, &["branch", "epic/E-X"]);
    let checked = g(&repo, &["commit-tree", "-p", "main", "-m", "checked", "main^{tree}"]);
    g(&repo, &["update-ref", "refs/heads/epic/E-X", &checked]);
    let unchecked = g(&repo, &["commit-tree", "-p", &checked, "-m", "slipped in", "main^{tree}"]);
    let run = |envs: &[(&str, &str)]| -> (i32, String, String) {
        let mut c = common::cmd("sh");
        let args: Vec<&str> = envs.iter().find(|(k, _)| *k == "ARGS").map(|(_, v)| v.split(' ').collect()).unwrap_or(vec!["push", "epic/E-X"]);
        c.arg(repo.join("scripts/router-worker.sh")).args(args).current_dir(&repo).env("PATH", common::path_with(&bin));
        c.env("ROUTER_CLAUDE", d.join("claude")).env("ROUTER_KEEL", d.join("keel")).env("KEEL_LAUNCHER_BOUND", "30");
        for (k, v) in envs {
            c.env(k, v);
        }
        let o = c.output().unwrap();
        (o.status.code().unwrap_or(-1), String::from_utf8_lossy(&o.stdout).into_owned(), String::from_utf8_lossy(&o.stderr).into_owned())
    };
    // the local branch moves after the check: the checked tip is sent, and the line says the branch moved
    let (c, o, e) = run(&[("MOVE_LOCAL", &unchecked)]);
    assert!(c == 0 && o.contains(&format!("new={checked}")) && o.contains("moved"), "{o}{e}");
    assert_eq!(g(&origin, &["rev-parse", "epic/E-X"]), checked, "an unchecked tip reached origin");
    // origin's branch moves after the check: refused (the lease), origin keeps what it moved to
    let other = g(&repo, &["commit-tree", "-p", &checked, "-m", "theirs", "main^{tree}"]);
    g(&repo, &["push", "-q", "origin", &format!("{other}:refs/heads/side")]);
    let next = g(&repo, &["commit-tree", "-p", &checked, "-m", "ours", "main^{tree}"]);
    g(&repo, &["update-ref", "refs/heads/epic/E-X", &next]);
    let before = g(&origin, &["rev-parse", "epic/E-X"]);
    let (c, _, e) = run(&[("MOVE_REMOTE", &other)]);
    assert!(c == 2 && e.contains("failed"), "a push over a moved origin: {e}");
    assert_eq!(g(&origin, &["rev-parse", "epic/E-X"]), other, "the push overwrote origin's moved branch (was {before})");
    // review round 1 nit 1: the target moves after its check and before git merges: refused, nothing merged
    let wt = d.join("r-epic");
    g(&repo, &["worktree", "add", "-q", wt.to_str().unwrap(), "epic/E-X"]);
    let wu = g(&repo, &["commit-tree", "-p", &next, "-m", "wu", "main^{tree}"]);
    g(&repo, &["update-ref", "refs/heads/wu/E-X/a", &wu]);
    g(&repo, &["notes", "--ref=mr", "add", "-m", "{}", &wu]);
    let moved = g(&repo, &["commit-tree", "-p", &next, "-m", "moved", "main^{tree}"]);
    let a = format!("merge wu/E-X/a {wu}");
    let (c, _, e) = run(&[("ARGS", &a), ("MOVE_TARGET", &moved)]);
    assert!(c == 2 && e.contains("moved") && e.contains("nothing merged"), "{e}");
    assert_eq!(g(&repo, &["rev-parse", "epic/E-X"]), moved, "a merge landed on a target that moved after its check");
}

/// A repo with a local bare origin that holds main, `.keel/config.toml` with `[push]` origin plus `push_extra`
/// and a check of one stage `stage`, and an epic/E-X one commit ahead whose tree is not HEAD's; `hook`
/// installs the real keel as the pre-push hook. The launcher runs with a stub claude and keel, a 2 s
/// ls-remote bound and `KEEL_PROBE` set to `<base>/probe`.
struct PushFixture {
    _t: TempDir,
    d: PathBuf,
    repo: PathBuf,
    origin: PathBuf,
}

impl PushFixture {
    fn new(stage: &str, push_extra: &str, hook: bool) -> Self {
        let t = TempDir::new().unwrap();
        let d = t.path().canonicalize().unwrap();
        let (repo, origin) = (d.join("r"), d.join("origin.git"));
        std::fs::create_dir_all(repo.join("scripts")).unwrap();
        std::fs::copy(root().join("scripts/router-worker.sh"), repo.join("scripts/router-worker.sh")).unwrap();
        let exe = |p: &Path, body: &str| {
            std::fs::write(p, body).unwrap();
            std::fs::set_permissions(p, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
        };
        exe(&d.join("claude"), "#!/bin/sh\necho '[]'\n");
        // verify-dod is red on a FORGED note, and --key-signed (the rule before 2026-12-08) on any signer but k
        exe(
            &d.join("keel"),
            "#!/bin/sh\ngit notes --ref=mr show \"$3\" 2>/dev/null | grep -q FORGED && exit 1\ncase \"$*\" in *--key-signed*) git notes --ref=mr show \"$3\" | grep -q '\"signer\":\"k\"' || exit 1;; esac\nexit 0\n",
        );
        let f = PushFixture { _t: t, d, repo, origin };
        f.g(&f.d, &["init", "-q", "-b", "main", f.repo.to_str().unwrap()]);
        std::fs::create_dir_all(f.repo.join(".keel")).unwrap();
        std::fs::write(
            f.repo.join(".keel/config.toml"),
            format!(
                "[check]\nlint = \"true\"\n[[check.stage]]\nname = \"slow\"\nrun = '{stage}'\n[branches]\nmain = \"main\"\n[docs]\nroot = \"docs/\"\n[push]\norigin = \"{}\"\n{push_extra}",
                f.origin.display()
            ),
        )
        .unwrap();
        f.g(&f.repo, &["add", "-A"]);
        f.g(&f.repo, &["commit", "-qm", "init"]);
        f.g(&f.d, &["init", "-q", "--bare", f.origin.to_str().unwrap()]);
        f.g(&f.repo, &["remote", "add", "origin", f.origin.to_str().unwrap()]);
        f.g(&f.repo, &["push", "-q", "origin", "main"]);
        f.g(&f.repo, &["branch", "epic/E-X"]);
        let next = f.g(&f.repo, &["commit-tree", "-p", "main", "-m", "epic", &f.g(&f.repo, &["write-tree"])]);
        std::fs::write(f.repo.join("e"), "e\n").unwrap();
        f.g(&f.repo, &["add", "e"]);
        let tree = f.g(&f.repo, &["write-tree"]);
        f.g(&f.repo, &["rm", "-q", "--cached", "e"]);
        std::fs::remove_file(f.repo.join("e")).unwrap();
        let epic = f.g(&f.repo, &["commit-tree", "-p", &next, "-m", "epic file", &tree]);
        f.g(&f.repo, &["update-ref", "refs/heads/epic/E-X", &epic]);
        if hook {
            exe(&f.repo.join(".git/hooks/pre-push"), &format!("#!/bin/sh\nexec \"{}\" hook pre-push \"$@\"\n", env!("CARGO_BIN_EXE_keel")));
        }
        f
    }

    fn g(&self, dir: &Path, a: &[&str]) -> String {
        let o =
            common::cmd("git").args(["-c", "user.name=t", "-c", "user.email=t@t", "-c", "core.hooksPath=/dev/null"]).args(a).current_dir(dir).output().unwrap();
        assert!(o.status.success(), "git {a:?}: {}", String::from_utf8_lossy(&o.stderr));
        String::from_utf8_lossy(&o.stdout).trim().to_string()
    }

    fn run(&self, a: &[&str]) -> (i32, String, String) {
        let o = common::cmd("sh")
            .arg(self.repo.join("scripts/router-worker.sh"))
            .args(a)
            .current_dir(&self.repo)
            .env("ROUTER_CLAUDE", self.d.join("claude"))
            .env("ROUTER_KEEL", self.d.join("keel"))
            .env("KEEL_LAUNCHER_BOUND", "5")
            .env("KEEL_PROBE", self.d.join("probe"))
            .env("GIT_AUTHOR_NAME", "t")
            .env("GIT_AUTHOR_EMAIL", "t@t")
            .env("GIT_COMMITTER_NAME", "t")
            .env("GIT_COMMITTER_EMAIL", "t@t")
            .output()
            .unwrap();
        (o.status.code().unwrap_or(-1), String::from_utf8_lossy(&o.stdout).into_owned(), String::from_utf8_lossy(&o.stderr).into_owned())
    }

    fn origin_has(&self, b: &str) -> Option<String> {
        let o = common::cmd("git").args(["rev-parse", "-q", "--verify", &format!("refs/heads/{b}")]).current_dir(&self.origin).output().unwrap();
        o.status.success().then(|| String::from_utf8_lossy(&o.stdout).trim().to_string())
    }
}

/// E-PUSHGATE.W1 d: the push waits as long as `[push] wait_seconds` says, not the fixture's 5 s ls-remote bound:
/// a gate of 7 s ends PUSHED under a 300 s wait (room for a slow machine; the test ends with the gate).
#[test]
fn push_waits_for_its_gate_as_long_as_the_wait_seconds_key_says() {
    let f = PushFixture::new("sleep 7", "wait_seconds = 300\n", true);
    let (c, o, e) = f.run(&["push", "epic/E-X"]);
    assert!(c == 0 && o.starts_with("PUSHED branch=epic/E-X old=none"), "{o}{e}");
    assert_eq!(f.origin_has("epic/E-X"), Some(f.g(&f.repo, &["rev-parse", "epic/E-X"])));
}

/// E-PUSHGATE.W1 d: a gate that outlasts the wait is stopped with its whole process group, its scratch
/// checkout is removed and unregistered, the line says so, and origin is untouched.
#[test]
fn a_push_past_its_wait_is_killed_with_its_gate_and_leaves_no_scratch_behind() {
    let f = PushFixture::new("echo $$ > \"$KEEL_PROBE\"; exec sleep 600", "  wait_seconds = 20   # indented, as TOML allows\n", true);
    let gd = PathBuf::from(f.g(&f.repo, &["rev-parse", "--absolute-git-dir"]));
    // a dead push's scratch name planted as a link to another worktree: the sweep unlinks it, never follows it
    let victim = f.d.join("victim");
    f.g(&f.repo, &["worktree", "add", "-q", "--detach", victim.to_str().unwrap(), "main"]);
    std::fs::write(victim.join("keep"), "k").unwrap();
    // a pid that is dead now: spawned and reaped, and checked free (ps finds no process) just before use
    let dead_pid = || loop {
        let mut gone = common::cmd("true").spawn().unwrap();
        gone.wait().unwrap();
        let pid = gone.id().to_string();
        if !common::cmd("ps").args(["-p", &pid]).stdout(Stdio::null()).status().unwrap().success() {
            break pid;
        }
    };
    let dead = format!("keel-push-proof.{}", dead_pid());
    std::os::unix::fs::symlink(&victim, gd.join(&dead)).unwrap();
    std::fs::write(gd.join(format!("{dead}.lock")), "").unwrap();
    let t = Instant::now();
    let (c, _, e) = f.run(&["push", "epic/E-X"]);
    assert!(t.elapsed() < Duration::from_secs(120), "the wait was not the key's 20 s (the default is 900)");
    assert!(c == 2 && e.contains("timed out after 20 s") && e.contains("scratch"), "{e}");
    // the stage's probe is the proof it started; 20 s leaves a 5x slower keel start and scratch add room
    let pid = std::fs::read_to_string(f.d.join("probe")).expect("the gate's stage never started within the push's 20 s wait").trim().to_string();
    let alive = || common::cmd("ps").args(["-o", "stat=", "-p", &pid]).output().unwrap().stdout.iter().any(|b| !b.is_ascii_whitespace() && *b != b'Z');
    let since = Instant::now();
    while alive() && since.elapsed() < Duration::from_secs(60) {
        std::thread::sleep(Duration::from_millis(100));
    }
    assert!(!alive(), "the gate's stage {pid} outlived the push");
    assert!(victim.join("keep").exists() && f.g(&f.repo, &["worktree", "list"]).contains("victim"), "the sweep followed a link into another worktree");
    let left: Vec<_> =
        std::fs::read_dir(&gd).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).filter(|n| n.starts_with("keel-push-proof")).collect();
    assert!(left.is_empty(), "the killed push left {left:?}");
    assert!(!f.g(&f.repo, &["worktree", "list", "--porcelain"]).contains("keel-push-proof"), "the scratch is still a registered worktree");
    assert_eq!(f.origin_has("epic/E-X"), None, "a killed push moved origin");
}

/// E-PUSHGATE.W1 d: a wait_seconds that is not a whole number of seconds from 1 to 7200 is refused before anything runs.
#[test]
fn a_push_wait_that_is_not_a_whole_number_of_seconds_is_refused() {
    for bad in ["wait_seconds = \"300\"\n", "wait_seconds = 2.5\n", "wait_seconds = 0\n", "wait_seconds = 7201\n"] {
        let f = PushFixture::new("true", bad, false);
        let (c, _, e) = f.run(&["push", "epic/E-X"]);
        assert!(c == 2 && e.contains("wait_seconds"), "{bad}: {e}");
        assert_eq!(f.origin_has("epic/E-X"), None);
    }
}

/// E-PUSHGATE.W1 e (the owner's ruling of 2026-12-08, replacing ruling 1): main is pushed over a merge whose
/// tip carries any sign-off the gate accepts - a plain username one too, as when the owner merges by hand -
/// and never over a merge whose tip has no sign-off or one the gate refuses.
#[test]
fn push_main_takes_a_plain_signed_merge_and_refuses_an_unsigned_or_refused_one() {
    let f = PushFixture::new("true", "", false);
    let r = &f.repo;
    let epic = f.g(r, &["rev-parse", "epic/E-X"]);
    f.g(r, &["notes", "--ref=mr", "add", "-m", r#"{"signer":"u","tier":"username","sig":null}"#, &epic]);
    f.g(r, &["merge", "-q", "--no-ff", "--no-edit", "epic/E-X"]);
    let (c, o, e) = f.run(&["push", "main"]);
    assert!(c == 0 && o.starts_with("PUSHED branch=main"), "a plain-signed merge: {o}{e}");
    assert_eq!(f.origin_has("main"), Some(f.g(r, &["rev-parse", "main"])));

    let pushed = f.g(r, &["rev-parse", "main"]);
    f.g(r, &["switch", "-q", "-c", "epic/E-Y"]);
    std::fs::write(r.join("y"), "y\n").unwrap();
    f.g(r, &["add", "y"]);
    f.g(r, &["commit", "-qm", "y"]);
    let y = f.g(r, &["rev-parse", "HEAD"]);
    f.g(r, &["switch", "-q", "main"]);
    f.g(r, &["merge", "-q", "--no-ff", "--no-edit", "epic/E-Y"]);
    let (c, _, e) = f.run(&["push", "main"]);
    assert!(c == 2 && e.contains("no mr note"), "an unsigned merge: {e}");
    f.g(r, &["notes", "--ref=mr", "add", "-m", r#"{"signer":"u","tier":"username","sig":"FORGED"}"#, &y]);
    let (c, _, e) = f.run(&["push", "main"]);
    assert!(c == 2 && e.contains("no sign-off the gate accepts"), "a sign-off the gate refuses: {e}");
    assert_eq!(f.origin_has("main"), Some(pushed), "main reached origin over an ungated merge");
}

/// E-PUSHGATE.W1 review round 1: `push main` through the real keel, never a stub. The owner's hand merge of an
/// epic signed by name (username tier) reaches origin, and the gate run leaves no receipt note; a merge whose tip
/// has no sign-off, or whose sign-off sits on another commit, is refused and origin keeps what it had.
#[test]
fn push_main_runs_the_real_gate_on_a_by_name_sign_off_and_writes_no_receipt() {
    let t = TempDir::new().unwrap();
    let d = t.path().canonicalize().unwrap();
    let (repo, origin) = (d.join("r"), d.join("origin.git"));
    std::fs::create_dir_all(repo.join("scripts")).unwrap();
    std::fs::copy(root().join("scripts/router-worker.sh"), repo.join("scripts/router-worker.sh")).unwrap();
    std::fs::write(d.join("claude"), "#!/bin/sh\necho '[]'\n").unwrap();
    std::fs::set_permissions(d.join("claude"), std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
    let path = common::path_with(Path::new(env!("CARGO_BIN_EXE_keel")).parent().unwrap());
    let run = |prog: &str, dir: &Path, a: &[&str]| -> Output {
        common::cmd(prog)
            .args(a)
            .current_dir(dir)
            .env("PATH", &path)
            .env("ROUTER_CLAUDE", d.join("claude"))
            .env("ROUTER_KEEL", env!("CARGO_BIN_EXE_keel"))
            .env("KEEL_LAUNCHER_BOUND", "30")
            .env("HOME", d.join("home"))
            .env("GIT_AUTHOR_NAME", "t")
            .env("GIT_AUTHOR_EMAIL", "t@t")
            .env("GIT_COMMITTER_NAME", "t")
            .env("GIT_COMMITTER_EMAIL", "t@t")
            .stdin(Stdio::null())
            .output()
            .unwrap()
    };
    let g = |dir: &Path, a: &[&str]| -> String {
        let o = run("git", dir, &[&["-c", "core.hooksPath=/dev/null"][..], a].concat());
        assert!(o.status.success(), "git {a:?}: {}", String::from_utf8_lossy(&o.stderr));
        String::from_utf8_lossy(&o.stdout).trim().to_string()
    };
    let keel = |a: &[&str]| {
        let o = run(env!("CARGO_BIN_EXE_keel"), &repo, a);
        assert!(o.status.success(), "keel {a:?}: {}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr));
    };
    let push_main = || {
        let o = run("sh", &repo, &[repo.join("scripts/router-worker.sh").to_str().unwrap(), "push", "main"]);
        (o.status.code().unwrap_or(-1), String::from_utf8_lossy(&o.stdout).into_owned(), String::from_utf8_lossy(&o.stderr).into_owned())
    };
    g(&d, &["init", "-q", "-b", "main", repo.to_str().unwrap()]);
    g(&repo, &["config", "user.name", "t"]);
    g(&repo, &["config", "user.email", "t@t"]);
    std::fs::create_dir_all(repo.join(".keel")).unwrap();
    std::fs::write(
        repo.join(".keel/config.toml"),
        format!(
            "code_paths = [\"src/\"]\n[check]\nlint = \"true\"\ntest = \"true\"\n[branches]\nmain = \"main\"\n[docs]\nroot = \"docs/\"\n[mr]\ntiers = [\"username\", \"key\"]\nreport = \"none\"\n[push]\norigin = \"{}\"\n",
            origin.display()
        ),
    )
    .unwrap();
    std::fs::write(repo.join(".keel/mr-allowed"), "username: t\n").unwrap();
    g(&repo, &["add", "-A"]);
    g(&repo, &["commit", "-qm", "base"]);
    g(&d, &["init", "-q", "--bare", origin.to_str().unwrap()]);
    g(&repo, &["remote", "add", "origin", origin.to_str().unwrap()]);
    g(&repo, &["push", "-q", "origin", "main"]);
    // the gate is off without keel's hooks; HOME is empty, so they run this build's keel, never an installed one
    std::fs::create_dir_all(d.join("home")).unwrap();
    keel(&["hooks", "install"]);
    let epic = |name: &str, file: &str| -> String {
        g(&repo, &["switch", "-q", "-c", name, "main"]);
        std::fs::write(repo.join(file), "x\n").unwrap();
        g(&repo, &["add", file]);
        g(&repo, &["commit", "-qm", file]);
        g(&repo, &["rev-parse", "HEAD"])
    };
    let merge = |name: &str| {
        g(&repo, &["switch", "-q", "main"]);
        g(&repo, &["merge", "-q", "--no-ff", "--no-edit", name]);
    };

    // the owner signs epic/E-A by name and merges it by hand; the router's push runs the real gate and lands it
    // a code change (a docs-only one is exempt and never gets a receipt), with its notes, as at an epic's close
    std::fs::create_dir_all(repo.join("src")).unwrap();
    let a = epic("epic/E-A", "src/a.py");
    let keel_in = |a: &[&str], input: &str| {
        use std::io::Write;
        let mut c = common::cmd(env!("CARGO_BIN_EXE_keel"))
            .args(a)
            .current_dir(&repo)
            .env("PATH", &path)
            .env("HOME", d.join("home"))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        c.stdin.take().unwrap().write_all(input.as_bytes()).unwrap();
        let o = c.wait_with_output().unwrap();
        assert!(o.status.success(), "keel {a:?}: {}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr));
    };
    keel_in(&["notes", "write", "test"], r#"{"e2e":{"waived":"the fixture has no e2e harness"}}"#);
    keel_in(&["notes", "write", "doc"], "");
    keel_in(&["notes", "write", "cr", "--verdict", "PASS"], "");
    keel(&["mr", "confirm", "epic", "--as", "t"]);
    assert!(g(&repo, &["notes", "--ref=mr", "show", &a]).contains("\"tier\":\"username\""));
    merge("epic/E-A");
    let (c, o, e) = push_main();
    assert!(c == 0 && o.starts_with("PUSHED branch=main"), "a by-name sign-off: {o}{e}");
    assert_eq!(g(&origin, &["rev-parse", "main"]), g(&repo, &["rev-parse", "main"]));
    let receipts = run("git", &repo, &["notes", "--ref=dod", "list"]);
    assert!(String::from_utf8_lossy(&receipts.stdout).trim().is_empty(), "the push's gate run wrote a receipt");
    let pushed = g(&repo, &["rev-parse", "main"]);

    // an epic merged with no sign-off: refused
    epic("epic/E-B", "b.txt");
    merge("epic/E-B");
    let (c, _, e) = push_main();
    assert!(c == 2 && e.contains("no mr note"), "an unsigned merge: {e}");

    // a sign-off on another commit (the tip's parent), copied onto the merged tip: the real gate refuses it
    let note = g(&repo, &["notes", "--ref=mr", "show", &a]);
    let b = g(&repo, &["rev-parse", "main^2"]);
    g(&repo, &["notes", "--ref=mr", "add", "-m", &note, &b]);
    let (c, _, e) = push_main();
    assert!(c == 2 && e.contains("no sign-off the gate accepts"), "a sign-off bound to another tip: {e}");
    assert_eq!(g(&origin, &["rev-parse", "main"]), pushed, "an ungated merge reached origin");
}
