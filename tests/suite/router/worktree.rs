//! Worktree add, remove and prune, and the scratch-repo helper.
compiled!();

use super::*;

/// E-WSANDBOX.W4 (owner q5): the one shape a worker sets a scratch repo up with. `new` makes a
/// fresh mktemp dir, marks it, and initialises a git repo; its `keel init` step is the deferred
/// live proof, so this pins the dir and the marker only.
#[test]
fn the_scratch_helper_makes_a_fresh_repo_dir_and_marker() {
    let t = tempfile::tempdir().unwrap();
    let o = common::cmd("sh").arg(root().join("scripts/router-scratch.sh")).arg("new").env("TMPDIR", t.path()).output().unwrap();
    let shown = String::from_utf8(o.stdout).unwrap();
    assert!(o.status.success(), "{shown} {}", String::from_utf8_lossy(&o.stderr));
    let lines: Vec<&str> = shown.lines().collect();
    assert_eq!(lines.len(), 1, "one path, nothing else: {shown:?}");
    let d = Path::new(lines[0]);
    assert_eq!(d.parent(), Some(t.path()), "not a dir in the caller's TMPDIR: {d:?}");
    let name = d.file_name().unwrap().to_str().unwrap();
    assert!(name.starts_with("keel-scratch.") && name.len() == "keel-scratch.".len() + 8, "not a mktemp name: {name}");
    assert!(d.join(".keel-scratch").is_file(), "the helper's marker is missing");
    assert!(d.join(".git").is_dir(), "git was not initialised");
}

/// E-WSANDBOX.W4 (owner q5): `init` runs `keel init` in a fresh helper scratch dir and nowhere
/// else - not the temp folder, not a dir mktemp did not make, not one that is no longer fresh, not
/// through a symlink, not outside $TMPDIR; a refused path is never touched.
#[test]
fn the_scratch_helper_refuses_a_path_outside_a_fresh_scratch_dir() {
    let t = tempfile::tempdir().unwrap();
    let tmp = t.path();
    let helper = root().join("scripts/router-scratch.sh");
    let refuse = |path: &Path| {
        let o = common::cmd("sh").arg(&helper).arg("init").arg(path).env("TMPDIR", tmp).output().unwrap();
        assert!(!o.status.success(), "accepted {}", path.display());
        let err = String::from_utf8_lossy(&o.stderr).to_string();
        assert!(err.starts_with("router-scratch: "), "{err}");
        assert!(!path.join("AGENTS.md").exists() && !tmp.join("AGENTS.md").exists(), "a refused init ran keel init: {err}");
    };
    // the temp folder itself, and a plain dir mktemp did not make
    refuse(tmp);
    let plain = tmp.join("plain");
    std::fs::create_dir(&plain).unwrap();
    refuse(&plain);
    // a helper-shaped name with no marker, and a path that does not exist
    let fake = tmp.join("keel-scratch.12345678");
    std::fs::create_dir(&fake).unwrap();
    refuse(&fake);
    refuse(&tmp.join("keel-scratch.absent1"));
    // a marked dir that is no longer fresh
    let used = tmp.join("keel-scratch.abcdefgh");
    std::fs::create_dir(&used).unwrap();
    std::fs::write(used.join(".keel-scratch"), "").unwrap();
    std::fs::write(used.join("extra"), "x").unwrap();
    refuse(&used);
    // a symlink to a fresh marked dir
    std::fs::remove_file(used.join("extra")).unwrap();
    std::fs::create_dir(used.join(".git")).unwrap();
    let link = tmp.join("link");
    std::os::unix::fs::symlink(&used, &link).unwrap();
    refuse(&link);
    assert!(!used.join("AGENTS.md").exists(), "a refused init ran keel init in the symlink's target");
    // outside the temp folder
    let outside = tempfile::tempdir().unwrap();
    refuse(outside.path());
    // a helper-shaped name nested one level down: the name matches but the parent is not the temp folder
    let nested = tmp.join("sub/keel-scratch.abcdefgh");
    std::fs::create_dir_all(&nested).unwrap();
    std::fs::write(nested.join(".keel-scratch"), "").unwrap();
    std::fs::create_dir(nested.join(".git")).unwrap();
    refuse(&nested);
    // a marked dir whose .git is a live symlink to a real directory: `[ -d ]` alone would pass,
    // so only the `!-L` branch refuses it
    let linked = tmp.join("keel-scratch.11112222");
    std::fs::create_dir(&linked).unwrap();
    std::fs::write(linked.join(".keel-scratch"), "").unwrap();
    let elsewhere = tmp.join("elsewhere");
    std::fs::create_dir(&elsewhere).unwrap();
    std::os::unix::fs::symlink(&elsewhere, linked.join(".git")).unwrap();
    let o = common::cmd("sh").arg(&helper).arg("init").arg(&linked).env("TMPDIR", tmp).output().unwrap();
    let err = String::from_utf8_lossy(&o.stderr).to_string();
    assert!(!o.status.success() && err.contains("no real .git directory"), "a symlinked .git was accepted: {err}");
    assert!(!linked.join("AGENTS.md").exists(), "a refused init ran keel init");
}

/// E-WSANDBOX.W4 (nit 7 of the independent review): the accepted path really runs `keel init` - the
/// built binary, in the fresh temp repo the helper made, with nothing else in it.
#[test]
fn the_scratch_helper_runs_keel_init_in_a_fresh_dir() {
    let t = tempfile::tempdir().unwrap();
    let bin = t.path().join("bin");
    std::fs::create_dir(&bin).unwrap();
    std::os::unix::fs::symlink(env!("CARGO_BIN_EXE_keel"), bin.join("keel")).unwrap();
    let path = format!("{}:{}", bin.display(), common::path());
    let helper = root().join("scripts/router-scratch.sh");
    let run = |args: &[&str]| common::cmd("sh").arg(&helper).args(args).env("TMPDIR", t.path()).env("PATH", &path).output().unwrap();
    let new = run(&["new"]);
    assert!(new.status.success(), "{}", String::from_utf8_lossy(&new.stderr));
    let d = PathBuf::from(String::from_utf8(new.stdout).unwrap().trim());
    let o = run(&["init", d.to_str().unwrap()]);
    let out = format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr));
    assert!(o.status.success(), "{out}");
    assert!(d.join("CLAUDE.md").is_file() && d.join(".keel/config.toml").is_file(), "keel init did not run: {out}");
}

/// E-ROUTER3.W8 (DEC-46, points 2 and 3): the router creates a worktree for an epic or WU branch
/// only, off its fixed base (main, or the WU's epic), at the path derived from the branch; an
/// existing branch is checked out as it is. A refusal creates nothing.
#[test]
fn worktree_add_cuts_an_epic_or_wu_branch_off_its_base_at_the_derived_path() {
    let l = launcher();
    let m = l.main.to_str().unwrap();
    let tip = |r: &str| String::from_utf8(git(&l.main, &["rev-parse", r]).stdout).unwrap().trim().to_string();
    git(&l.main, &["commit", "-q", "--allow-empty", "-m", "main moves on"]);
    git(&l.main, &["branch", "wu/E-X/w2-b", "main"]);
    for (b, path, base, at) in [
        ("wu/E-X/w1-a", format!("{m}-E-X-w1-a"), "epic/E-X", tip("epic/E-X")),
        ("epic/E-Y", format!("{m}-E-Y"), "main", tip("main")),
        ("wu/E-X/w2-b", format!("{m}-E-X-w2-b"), "epic/E-X", tip("main")),
    ] {
        let (ok, out) = l.run(&["worktree", "add", b]);
        assert!(ok, "{out}");
        assert_eq!(out.lines().last().unwrap(), format!("WORKTREE path={path} branch={b} base={base} tip={at}"));
        assert_eq!(String::from_utf8(git(Path::new(&path), &["branch", "--show-current"]).stdout).unwrap().trim(), b);
        assert_eq!(tip(b), at, "{b}");
    }
    assert_ne!(tip("epic/E-X"), tip("main"));
    // E-GHREVERT.W1, keep 4: a task is cut off its WU branch; with no WU branch it is refused
    git(&l.main, &["commit", "-q", "--allow-empty", "-m", "the WU moves on", "--no-verify"]);
    git(&l.main, &["branch", "-f", "wu/E-X/w5-e", "HEAD"]);
    let (ok, out) = l.run(&["worktree", "add", "wu/E-X/w5-e_skill-line"]);
    assert!(ok, "{out}");
    assert_eq!(
        out.lines().last().unwrap(),
        format!("WORKTREE path={m}-E-X-w5-e_skill-line branch=wu/E-X/w5-e_skill-line base=wu/E-X/w5-e tip={}", tip("wu/E-X/w5-e"))
    );
    let (ok, out) = l.run(&["worktree", "add", "wu/E-X/w6-f_t"]);
    assert!(!ok && out.contains("base branch wu/E-X/w6-f does not exist"), "{out}");
    let (ok, out) = l.run(&["spawn", "n", &format!("{m}-E-X-w1-a"), ".router/briefs/b.md", "opus"]);
    assert!(ok && out.contains(" branch=wu/E-X/w1-a "), "{out}");

    git(&l.main, &["worktree", "add", "-q", "../elsewhere", "-b", "wu/E-X/w3-c"]);
    std::fs::create_dir_all(format!("{m}-E-X-w4-d")).unwrap();
    let shape = "branch must be epic/<E> or wu/<E>/<slug> in plain words";
    let snapshot = || {
        let mut d: Vec<String> = std::fs::read_dir(l.main.parent().unwrap()).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
        d.sort();
        (d, git(&l.main, &["worktree", "list", "--porcelain"]).stdout, git(&l.main, &["for-each-ref"]).stdout)
    };
    let before = snapshot();
    for (args, why) in [
        (vec!["feature/x"], shape.to_string()),
        (vec!["main"], shape.into()),
        (vec!["wu/E-X"], shape.into()),
        (vec!["wu/E-X/a/b"], shape.into()),
        (vec!["epic/E..X"], shape.into()),
        (vec!["epic/-x"], shape.into()),
        (vec!["epic/E X"], shape.into()),
        (vec!["epic/E-X\nwu/E-X/w9"], shape.into()),
        (vec!["epic/"], shape.into()),
        (vec!["epic/E-X.lock"], "not a valid branch name: epic/E-X.lock".into()),
        (vec!["wu/E-Z/w1"], "base branch epic/E-Z does not exist".into()),
        (vec!["wu/E-X/w3-c"], format!("branch wu/E-X/w3-c is checked out at {}", l.main.parent().unwrap().join("elsewhere").display())),
        (vec!["wu/E-X/w4-d"], format!("path {m}-E-X-w4-d exists")),
        (vec![], "worktree add|remove <branch>".into()),
        (vec!["epic/E-Q", "x"], "worktree add|remove <branch>".into()),
    ] {
        let mut a = vec!["worktree", "add"];
        a.extend(&args);
        let (ok, out) = l.run(&a);
        assert!(!ok && out.contains(&why), "{args:?} not refused for {why}: {out}");
    }
    let (ok, out) = l.run(&["worktree", "move", "epic/E-Q"]);
    assert!(!ok && out.contains("worktree add|remove <branch>"), "{out}");
    assert!(before == snapshot(), "a refused worktree add changed the repository or its parent dir");
}

/// E-ROUTER3.W8 (DEC-46, point 5): the router removes a clean worktree whose branch is merged into its
/// base and in which no session runs, never its own checkout or the main one; the branch stays.
/// E-WTCLEAN: its ignored files, docs/.archive/ included, go with it.
#[test]
fn worktree_remove_takes_only_a_clean_merged_worktree_with_no_session_in_it() {
    let l = launcher();
    let b = "wu/E-X/w1-a";
    let (ok, out) = l.run(&["worktree", "add", b]);
    assert!(ok, "{out}");
    let p = PathBuf::from(field(&out, "path="));
    let refused = |why: &str| {
        let (ok, out) = l.run(&["worktree", "remove", b]);
        assert!(!ok && out.contains(why), "not refused for {why}: {out}");
        assert!(p.join(".git").exists(), "{why}: the worktree is gone");
    };
    let (ok, out) = l.run(&["spawn", "n", p.to_str().unwrap(), ".router/briefs/b.md", "opus"]);
    assert!(ok, "{out}");
    refused(&format!("worktree remove {b} refused: a session runs in {}; override after the checks below, or ask the owner", p.display()));
    l.stop("n");
    std::fs::write(l.state.join("agents-ok"), "0").unwrap();
    refused("cannot list sessions (claude agents --json)");
    std::fs::remove_file(l.state.join("agents-ok")).unwrap();
    std::fs::write(p.join("new.txt"), "x").unwrap();
    refused("refused: uncommitted changes; override after");
    std::fs::remove_file(p.join("new.txt")).unwrap();
    git(&p, &["commit", "-q", "--allow-empty", "-m", "wu work"]);
    refused("refused: branch not merged into epic/E-X; override after");
    git(&l.main, &["branch", "-f", "epic/E-X", b]);
    let (ok, out) = l.run(&["worktree", "remove", "epic/E-X"]);
    assert!(!ok && out.contains("branch epic/E-X is checked out in no worktree"), "{out}");

    // the launcher's own checkout and the main one, with a router in a linked worktree
    git(&l.main, &["switch", "-q", "-c", "epic/E-M"]);
    git(&l.wt2, &["switch", "-q", "-c", "epic/E-R"]);
    for (branch, why) in [("epic/E-R", "may not remove the router's own checkout"), ("epic/E-M", "may not remove the repository's main checkout")] {
        let o = l.cmd(&["worktree", "remove", branch], &[]).current_dir(&l.wt2).output().unwrap();
        assert!(!o.status.success() && String::from_utf8_lossy(&o.stderr).contains(why), "{branch}: {o:?}");
    }

    // E-WTCLEAN (owner, 2026-11-29; turns 172a4ca1 around): an ignored archive of distilled docs goes
    // with the worktree
    let exclude = l.main.join(".git/info/exclude");
    let mut ex = std::fs::read_to_string(&exclude).unwrap_or_default();
    ex.push_str("\ndocs/.archive/\n");
    std::fs::write(&exclude, ex).unwrap();
    std::fs::create_dir_all(p.join("docs/.archive")).unwrap();
    std::fs::write(p.join("docs/.archive/plan.html"), "x").unwrap();

    // an ignored build dir does not block either
    std::fs::create_dir_all(p.join("target/debug")).unwrap();
    std::fs::write(p.join("target/debug/x"), "x").unwrap();
    let (ok, out) = l.run(&["worktree", "remove", b]);
    assert_eq!((ok, out.as_str()), (true, format!("REMOVED path={} branch={b}\n", p.display()).as_str()));
    assert!(!p.exists(), "the worktree or its archive is still there");
    assert!(!String::from_utf8(git(&l.main, &["worktree", "list"]).stdout).unwrap().contains(p.to_str().unwrap()));
    git(&l.main, &["rev-parse", "--verify", "-q", b]);
}

#[test]
fn router_guard_admits_the_two_worktree_shapes_in_plain_words_only() {
    for ok in [
        "keel router worker worktree add epic/E-X",
        "keel router worker worktree add wu/E-X/w1-a",
        "keel router worker worktree remove epic/E-X",
        "keel router worker worktree remove wu/E-X/w1-a",
        // E-GHREVERT.W1, keep 4: a task, which the guard admits as it did on 15 November
        "keel router worker worktree add wu/E-X/w1-a_skill-line",
        "keel router worker worktree remove wu/E-X/w1-a_skill-line",
    ] {
        assert_eq!(bash(ok), None, "guard denied {ok:?}");
    }
    for no in [
        "keel router worker worktree add",
        "keel router worker worktree remove",
        "keel router worker worktree add epic/E-X wu/E-X/w1-a",
        "keel router worker worktree add feature/x",
        "keel router worker worktree add main",
        "keel router worker worktree add wu/../x",
        "keel router worker worktree add epic/E..X",
        "keel router worker worktree add -b epic/E-X",
        "keel router worker worktree add \"epic/E-X\"",
        "keel router worker worktree add epic/$USER",
        "keel router worker worktree add epic/E-X; id",
        "keel router worker worktree prune",
        "keel router worker worktree list",
        "keel router worker worktree move epic/E-X",
        "keel router worker worktreex add epic/E-X",
    ] {
        assert!(bash(no).is_some(), "guard allowed {no:?}");
    }
    assert!(bash("keel router worker worktree prune").unwrap().contains("worktree add|remove <epic/E or wu/E/slug>"));
}

/// E-ROUTER3.W8 (DEC-46, point 2): the launcher's branch words are the committed branch policy, and
/// whatever name it accepts derives a path beside the main checkout, never into or above another dir.
#[test]
fn worktree_branches_follow_the_committed_branch_policy() {
    let sh = std::fs::read_to_string(root().join("scripts/router-worker.sh")).unwrap();
    let line = sh.lines().find(|l| l.starts_with("main_b=")).unwrap();
    let launcher_words: Vec<&str> = line.split(' ').map(|w| w.split_once('=').unwrap().1).collect();
    let config = std::fs::read_to_string(root().join(".keel/config.toml")).unwrap();
    let value = |k: &str| {
        config
            .lines()
            .skip_while(|l| !l.starts_with("[branches]"))
            .find_map(|l| l.strip_prefix(&format!("{k} = \"")))
            .map(|v| v.split('"').next().unwrap())
            .unwrap()
    };
    assert_eq!(launcher_words, [value("main"), value("epic_prefix"), value("wu_prefix")]);

    let l = launcher();
    let parent = l.main.parent().unwrap();
    let mut rng = Rng(0x5eed_0008);
    let mut accepted = 0;
    for _ in 0..40 {
        let head = ["epic/", "wu/E-X/", "wu/", "Epic/", "", "-"][rng.next() as usize % 6];
        let body: String = (0..1 + rng.next() % 6).map(|_| ["a", "Z", "0", ".", "-", "_", "/"][rng.next() as usize % 7]).collect();
        let name = format!("{head}{body}");
        let (ok, out) = l.run(&["worktree", "add", &name]);
        if name.contains("..") || name.matches('/').count() > 2 {
            assert!(!ok, "{name:?} accepted: {out}");
        }
        if ok {
            accepted += 1;
            let path = PathBuf::from(field(&out, "path="));
            assert_eq!(path.parent(), Some(parent), "{name:?}: {out}");
            assert!(path.file_name().unwrap().to_str().unwrap().starts_with("main-"), "{name:?}: {out}");
        }
    }
    assert!(accepted > 0, "no generated name was accepted");
}

/// C10 (owner, 2026-11-28; Q3 ruled: leftovers only): prune clears what dead workers and removed worktrees
/// leave - git's record of a worktree whose directory is gone, the brief copies of sessions no longer
/// listed, and launch locks older than 10 minutes - and keeps a live worker's brief, a fresh lock, every
/// worktree directory and every branch.
#[test]
fn prune_clears_only_the_leftovers_of_gone_workers_and_worktrees() {
    let l = launcher();
    let brief = ".router/briefs/b.md";
    assert!(l.run(&["spawn", "gone", l.wt.to_str().unwrap(), brief, "opus"]).0);
    assert!(l.run(&["spawn", "live", l.wt2.to_str().unwrap(), brief, "opus"]).0);
    let rows: Vec<serde_json::Value> = l.sessions().into_iter().filter(|r| r["name"] != "gone").collect();
    l.set_sessions(&rows);
    assert_eq!((brief_copies(&l.wt).len(), brief_copies(&l.wt2).len()), (1, 1));
    git(&l.main, &["worktree", "add", "-q", "../wt3", "-b", "w3"]);
    let wt3 = l.main.parent().unwrap().join("wt3");
    std::fs::remove_dir_all(&wt3).unwrap();
    let runs = l.main.join(".router/runs");
    let (old, fresh) = (runs.join(".lock-old"), runs.join(".lock-fresh"));
    std::fs::create_dir_all(&old).unwrap();
    std::fs::create_dir_all(&fresh).unwrap();
    std::fs::File::open(&old).unwrap().set_modified(std::time::SystemTime::now() - Duration::from_secs(11 * 60)).unwrap();

    let (ok, out) = l.run(&["prune"]);
    assert!(ok, "{out}");
    assert_eq!(out, "PRUNED worktrees=1 briefs=1 locks=1\n");
    assert!(brief_copies(&l.wt).is_empty() && brief_copies(&l.wt2).len() == 1, "{out}");
    assert!(!old.exists() && fresh.exists());
    let listed = String::from_utf8(git(&l.main, &["worktree", "list", "--porcelain"]).stdout).unwrap();
    assert!(!listed.contains("wt3") && listed.contains(l.wt.to_str().unwrap()), "{listed}");
    assert!(git(&l.main, &["show-ref", "--verify", "-q", "refs/heads/w3"]).status.success(), "prune deleted a branch");
    assert!(calls(&l.state).iter().all(|(_, c)| c[0] != "stop" && c[0] != "rm"), "prune stopped a session");

    let (ok, out) = l.run(&["prune"]);
    assert!(ok && out == "PRUNED worktrees=0 briefs=0 locks=0\n", "{out}");
    let (ok, out) = l.run(&["prune", "x"]);
    assert!(!ok && out.contains("prune takes no argument"), "{out}");
}

// ---- E-WSANDBOX.W5: resume a stopped worker by name, read the fleet's context and cache, one reuse rule ----

/// Blocker :646: prune reads the run dirs once. With every run dir's session gone it costs one pass, not
/// a walk of every run dir per session (about D squared forks: minutes on a real router's 563 run dirs).
#[test]
fn prune_reads_the_run_dirs_once() {
    let l = launcher();
    let runs = l.main.join(".router/runs");
    let n = 120;
    for i in 0..n {
        let r = runs.join(format!("w{i}-20261128000000-{i}-spawn"));
        std::fs::create_dir_all(&r).unwrap();
        let copy = l.wt.join(format!(".router-brief.a{i:05}"));
        std::fs::create_dir_all(&copy).unwrap();
        std::fs::write(r.join("session"), format!("{}\n", sid(1000 + i))).unwrap();
        std::fs::write(r.join("name"), format!("w{i}\n")).unwrap();
        std::fs::write(r.join("worktree"), format!("{}\n", l.wt.display())).unwrap();
        std::fs::write(r.join("brief-copy"), format!("{}\n", copy.display())).unwrap();
    }
    let t0 = Instant::now();
    let (ok, out) = l.run(&["prune"]);
    let took = t0.elapsed();
    assert!(ok && out == format!("PRUNED worktrees=0 briefs={n} locks=0\n"), "{out}");
    assert!(brief_copies(&l.wt).is_empty());
    assert!(took < Duration::from_secs(15), "prune took {took:?} over {n} run dirs");
}

/// Important :649: a session list prune cannot read (not an array, a banner before it) stops prune before
/// it cleans anything, as every other mode stops (nolist); it never reads as "no session listed".
#[test]
fn prune_stops_on_a_session_list_it_cannot_read() {
    let l = launcher();
    assert!(l.run(&["spawn", "live", l.wt.to_str().unwrap(), ".router/briefs/b.md", "opus"]).0);
    let rows = std::fs::read_to_string(l.state.join("sessions.json")).unwrap();
    for bad in ["{\"error\": \"supervisor down\"}".to_string(), format!("Claude Code is updating\n{rows}")] {
        std::fs::write(l.state.join("sessions.json"), &bad).unwrap();
        let (ok, out) = l.run(&["prune"]);
        assert!(!ok && out.contains("cannot list sessions"), "{bad}: {out}");
        assert_eq!(brief_copies(&l.wt).len(), 1, "{bad}: prune deleted a live worker's brief");
    }
}

/// Important :642: prune globs the run dirs before it reads the session list, so a worker that starts and
/// seals its run dir right after the list was read is not taken for a gone one.
#[test]
fn prune_never_takes_a_worker_started_after_its_list_for_a_gone_one() {
    let l = launcher();
    let r = l.main.join(".router/runs/late-20261128000000-1-spawn");
    let copy = l.wt.join(".router-brief.late01");
    let s = sid(77);
    let script = format!(
        "mkdir -p '{r}' '{copy}'\nprintf '%s\\n' '{s}' > '{r}/session'\nprintf '%s\\n' late > '{r}/name'\nprintf '%s\\n' '{wt}' > '{r}/worktree'\nprintf '%s\\n' '{copy}' > '{r}/brief-copy'\njq --arg s '{s}' --arg c '{wt}' '. + [{{id: \"late0\", sessionId: $s, name: \"late\", cwd: $c, kind: \"background\", status: \"busy\"}}]' \"$STUB_STATE/sessions.json\" > \"$STUB_STATE/s.tmp\" && mv \"$STUB_STATE/s.tmp\" \"$STUB_STATE/sessions.json\"\n",
        r = r.display(),
        copy = copy.display(),
        wt = l.wt.display()
    );
    std::fs::write(l.state.join("after-agents"), script).unwrap();
    let (ok, out) = l.run(&["prune"]);
    assert!(ok, "{out}");
    assert!(!l.state.join("after-agents").exists(), "the stub never listed sessions");
    assert!(r.join("session").exists() && copy.is_dir(), "prune deleted the brief of a worker that started after its list: {out}");
}

/// E-WTCOPY.W1: a stub `pnpm` and a stub `cargo` in `<state>/bin`, each appending one line per call to
/// `<state>/<name>.log`: `<cwd> | <args> | store=<pnpm_config_store_dir> | wt=<yes when the new worktree
/// exists>`. pnpm writes a file named after its cwd into the store it was given; it fails while
/// `<state>/pnpm-fail` exists. `cargo clean` removes `target/` (--manifest-path's folder).
fn wtcopy_stubs(l: &Launcher, wt: &Path) -> String {
    let bin = l.state.join("bin");
    std::fs::create_dir_all(&bin).unwrap();
    let log = |n: &str| {
        format!(
        "#!/bin/sh\nw=no; [ ! -e '{}' ] || w=yes\nprintf '%s | %s | store=%s | wt=%s\\n' \"$PWD\" \"$*\" \"${{pnpm_config_store_dir-}}\" \"$w\" >> \"$STUB_STATE/{n}.log\"\n",
        wt.display()
    )
    };
    let pnpm = format!("{}[ ! -e \"$STUB_STATE/pnpm-hang\" ] || {{ sleep 30 & echo $! >> \"$STUB_STATE/hang-pids\"; echo $$ >> \"$STUB_STATE/hang-pids\"; wait; }}\n[ ! -e \"$STUB_STATE/pnpm-fail\" ] || exit 1\n[ -z \"${{pnpm_config_store_dir-}}\" ] || {{ mkdir -p \"$pnpm_config_store_dir\" && echo pkg > \"$pnpm_config_store_dir/$(basename \"$PWD\").pkg\"; }}\n", log("pnpm"));
    let cargo = format!("{}if [ \"$1\" = clean ]; then rm -rf \"$(dirname \"$3\")/target\"; fi\n", log("cargo"));
    for (n, body) in [("pnpm", pnpm), ("cargo", cargo)] {
        std::fs::write(bin.join(n), body).unwrap();
        std::fs::set_permissions(bin.join(n), std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
    }
    common::path_with(bin)
}

fn stub_log(l: &Launcher, n: &str) -> Vec<String> {
    std::fs::read_to_string(l.state.join(format!("{n}.log"))).unwrap_or_default().lines().map(String::from).collect()
}

#[test]
fn worktree_add_refreshes_the_main_packages_and_the_seed_then_seeds_the_workers_store() {
    let l = launcher();
    let tmp = l.state.join("tmp");
    std::fs::create_dir_all(&tmp).unwrap();
    let tmp = tmp.canonicalize().unwrap();
    std::fs::create_dir_all(l.main.join("app")).unwrap();
    std::fs::write(l.main.join("app/pnpm-lock.yaml"), "lockfileVersion: '9.0'\n").unwrap();
    std::fs::write(l.main.join("app/package.json"), "{}\n").unwrap();
    let wt = l.main.parent().unwrap().join("main-E-X-v");
    let path = wtcopy_stubs(&l, &wt);
    let env = [("PATH", path.as_str()), ("TMPDIR", tmp.to_str().unwrap()), ("pnpm_config_store_dir", "")];

    let (ok, out) = l.run_env(&["worktree", "add", "wu/E-X/v"], &env);
    assert!(ok, "{out}");
    assert_eq!(field(&out, "path="), wt.to_str().unwrap());
    let seed = tmp.join("keel-worker-pnpm-seed");
    let calls = stub_log(&l, "pnpm");
    assert_eq!(calls.len(), 2, "{calls:?}");
    // (7) the main install, then the seed fill in a scratch copy, both before git worktree add
    assert_eq!(calls[0], format!("{} | --dir {}/app install --frozen-lockfile | store= | wt=no", l.main.display(), l.main.display()));
    assert!(
        calls[1].contains(" install --frozen-lockfile --ignore-scripts | ") && calls[1].contains(&format!("store={} | wt=no", seed.display())),
        "{calls:?}"
    );
    assert!(calls[1].contains("/keel-seed-fill."), "{calls:?}");
    assert_eq!(
        std::fs::read_dir(&tmp).unwrap().filter(|e| e.as_ref().unwrap().file_name().to_string_lossy().starts_with("keel-seed-fill.")).count(),
        0,
        "scratch removed"
    );
    // (8) the worker's home store is a copy of the seed, and its own writes never reach the seed
    let sum =
        String::from_utf8(common::cmd("sh").args(["-c", "printf '%s\\n' \"$1\" | cksum | cut -d' ' -f1", "-", wt.to_str().unwrap()]).output().unwrap().stdout)
            .unwrap();
    let store = tmp.join(format!("keel-worker-pnpm-{}/store", sum.trim()));
    let names = |d: &Path| {
        let mut v: Vec<_> = std::fs::read_dir(d).unwrap().map(|e| e.unwrap().file_name()).collect();
        v.sort();
        v
    };
    assert_eq!(names(&store), names(&seed));
    assert!(!names(&seed).is_empty());
    let o = common::cmd("pnpm")
        .args(["--dir", "app", "install", "--frozen-lockfile"])
        .current_dir(&wt)
        .env("PATH", &path)
        .env("STUB_STATE", &l.state)
        .env("pnpm_config_store_dir", &store)
        .output()
        .unwrap();
    assert!(o.status.success());
    assert!(store.join(format!("{}.pkg", wt.file_name().unwrap().to_string_lossy())).exists());
    assert_ne!(names(&store), names(&seed), "the seed is unchanged by the worker's install");
    assert!(stub_log(&l, "cargo").is_empty(), "no target/: nothing cleaned");

    // an unchanged lockfile skips both installs
    std::fs::create_dir_all(l.main.join("app/node_modules")).unwrap(); // what the real install made
    let (ok, out) = l.run_env(&["worktree", "add", "wu/E-X/u"], &env);
    assert!(ok, "{out}");
    assert_eq!(stub_log(&l, "pnpm").len(), 3, "only the worker's own install was added");

    // a failing install and refresh (after a lockfile change) still make the worktree, with one line each
    std::fs::write(l.main.join("app/pnpm-lock.yaml"), "lockfileVersion: '9.0'\n# changed\n").unwrap();
    std::fs::write(l.state.join("pnpm-fail"), "").unwrap();
    let (ok, out) = l.run_env(&["worktree", "add", "wu/E-X/w"], &env);
    assert!(ok, "{out}");
    assert!(out.contains("router-worker: pnpm install in the main checkout failed"), "{out}");
    assert!(out.contains("router-worker: the seed store ") && out.contains(" was not refreshed"), "{out}");
    assert!(PathBuf::from(field(&out, "path=")).is_dir());
}

#[test]
fn worktree_add_cleans_a_main_target_past_ten_thousand_entries_and_leaves_a_small_one() {
    let l = launcher();
    std::fs::write(l.main.join("Cargo.toml"), "[package]\nname = \"x\"\n").unwrap();
    let wt = l.main.parent().unwrap().join("main-E-X-a");
    let path = wtcopy_stubs(&l, &wt);
    let tmp = l.state.join("tmp");
    std::fs::create_dir_all(&tmp).unwrap();
    let env = [("PATH", path.as_str()), ("TMPDIR", tmp.to_str().unwrap()), ("pnpm_config_store_dir", "")];
    // small: left alone
    std::fs::create_dir_all(l.main.join("target/debug")).unwrap();
    for i in 0..50 {
        std::fs::write(l.main.join(format!("target/debug/f{i}")), "").unwrap();
    }
    let (ok, out) = l.run_env(&["worktree", "add", "wu/E-X/a"], &env);
    assert!(ok, "{out}");
    assert!(stub_log(&l, "cargo").is_empty() && l.main.join("target/debug/f0").exists(), "{out}");
    // past the limit: cleaned, then rebuilt in the background
    for i in 50..10_001 {
        std::fs::write(l.main.join(format!("target/debug/f{i}")), "").unwrap();
    }
    let (ok, out) = l.run_env(&["worktree", "add", "wu/E-X/b"], &env);
    assert!(ok, "{out}");
    assert!(out.contains("router-worker: the main's target/ held over 10,000 entries: cleaned; rebuilding it in the background"), "{out}");
    assert!(!l.main.join("target").exists());
    let want = [
        format!("{} | clean --manifest-path {}/Cargo.toml | store= | wt=yes", l.main.display(), l.main.display()),
        format!("{} | test --no-run | store= | wt=yes", l.main.display()),
    ];
    let t = std::time::Instant::now();
    while stub_log(&l, "cargo").len() < 2 && t.elapsed() < std::time::Duration::from_secs(10) {
        std::thread::sleep(std::time::Duration::from_millis(20));
    }
    assert_eq!(stub_log(&l, "cargo"), want);
}

#[test]
fn worktree_add_kills_a_hung_pnpm_past_its_bound_and_still_makes_the_worktree() {
    let l = launcher();
    let tmp = l.state.join("tmp");
    std::fs::create_dir_all(&tmp).unwrap();
    std::fs::create_dir_all(l.main.join("app")).unwrap();
    std::fs::write(l.main.join("app/pnpm-lock.yaml"), "lockfileVersion: '9.0'\n").unwrap();
    let wt = l.main.parent().unwrap().join("main-E-X-h");
    let path = wtcopy_stubs(&l, &wt);
    // B54: a fresh script pays the host's first-exec scan, seconds under the suite's parallel tests, so
    // a bound ends before the stub writes its pids. Pay that scan before the bound starts (as warm_scripts
    // does for the watch), so the test-only bound stays short and the budget pays only the two hangs.
    for n in ["pnpm", "cargo"] {
        let o = common::cmd(l.state.join("bin").join(n))
            .env("PATH", &path)
            .env("STUB_STATE", &l.state)
            .env("TMPDIR", tmp.to_str().unwrap())
            .env("pnpm_config_store_dir", "")
            .output()
            .unwrap();
        assert!(o.status.success(), "{n} stub: {}", String::from_utf8_lossy(&o.stderr));
    }
    std::fs::write(l.state.join("pnpm-hang"), "").unwrap();
    // B54: the stub must start within the bound (under load it was killed before it wrote its pids).
    let env = [("PATH", path.as_str()), ("TMPDIR", tmp.to_str().unwrap()), ("pnpm_config_store_dir", ""), ("KEEL_LAUNCHER_BOUND", "1")];
    let t = Instant::now();
    let (ok, out) = l.run_env(&["worktree", "add", "wu/E-X/h"], &env);
    assert!(ok, "{out}");
    // B54: hang guard, not the behaviour.
    assert!(t.elapsed() < Duration::from_secs(60), "{:?}", t.elapsed());
    assert!(out.contains("router-worker: pnpm install in the main checkout timed out after 1 s; skipped"), "{out}");
    assert!(out.contains("router-worker: the seed store refresh timed out after 1 s; skipped"), "{out}");
    assert!(!out.contains("failed"), "{out}");
    assert!(wt.is_dir());
    let pids = std::fs::read_to_string(l.state.join("hang-pids")).unwrap();
    assert_eq!(pids.lines().count(), 4, "{pids}");
    for p in pids.lines() {
        let alive = common::cmd("kill").args(["-0", p]).output().unwrap().status.success();
        assert!(!alive, "process {p} the launcher started is still running");
    }
}

/// The fixture's policy with `[router]` as `KEYS_ROUTER` less its two E-APPBUNDLE.W4 switches plus `extra`, committed.
fn commit_router_switches(l: &Launcher, extra: &str) {
    let keys = KEYS_ROUTER.replace("worktree_pnpm = \"app\"\nworktree_lean_target = true\n", "");
    assert_ne!(keys, KEYS_ROUTER, "the fixture's worker keys carry the two switches");
    l.commit_config(Some(&config_with_router(&format!("{keys}{extra}"))));
}

/// E-APPBUNDLE.W4: the pnpm and cargo steps of a worktree add (the main's install, the seed store, the worker's pnpm
/// home, the lean target) are Keel's own, switched on by two `[router]` keys. A project that sets neither - any other
/// project - has none of them run, whatever its tree holds, and its workers get no pnpm home.
#[test]
fn worktree_add_runs_no_pnpm_or_cargo_step_when_the_project_does_not_switch_them_on() {
    let l = launcher();
    commit_router_switches(&l, "");
    std::fs::create_dir_all(l.main.join("app")).unwrap();
    std::fs::write(l.main.join("app/pnpm-lock.yaml"), "lockfileVersion: '9.0'\n").unwrap();
    std::fs::write(l.main.join("app/package.json"), "{}\n").unwrap();
    std::fs::write(l.main.join("Cargo.toml"), "[package]\nname = \"x\"\n").unwrap();
    std::fs::create_dir_all(l.main.join("target/debug")).unwrap();
    for i in 0..10_001 {
        std::fs::write(l.main.join(format!("target/debug/f{i}")), "").unwrap();
    }
    let wt = l.main.parent().unwrap().join("main-E-X-n");
    let path = wtcopy_stubs(&l, &wt);
    let tmp = l.state.join("tmp");
    std::fs::create_dir_all(&tmp).unwrap();
    let env = [("PATH", path.as_str()), ("TMPDIR", tmp.to_str().unwrap()), ("pnpm_config_store_dir", "")];
    let (ok, out) = l.run_env(&["worktree", "add", "wu/E-X/n"], &env);
    assert!(ok && wt.is_dir(), "{out}");
    assert!(stub_log(&l, "pnpm").is_empty() && stub_log(&l, "cargo").is_empty(), "a step ran: {:?} {:?}", stub_log(&l, "pnpm"), stub_log(&l, "cargo"));
    assert!(l.main.join("target/debug/f0").exists(), "the main's target/ was cleaned");
    assert!(!tmp.join("keel-worker-pnpm-seed").exists(), "a seed store was made");
    // a worker in a worktree that holds an app/ folder gets no pnpm home and no pnpm settings
    std::fs::create_dir_all(wt.join("app")).unwrap();
    let (ok, out) = l.run_env(&["spawn", "n1", wt.to_str().unwrap(), ".router/briefs/b.md", "opus"], &[("TMPDIR", tmp.to_str().unwrap())]);
    assert!(ok, "{out}");
    let a = worker_argv(&l.state, "n1");
    let env_of = settings_of(&a)["env"].clone();
    assert!(env_of.get("PNPM_HOME").is_none() && env_of.get("pnpm_config_store_dir").is_none(), "{env_of}");
    assert_eq!(std::fs::read_to_string(run_dir(&l, "n1").join("pnpm-home")).unwrap().trim(), "", "the run dir names a pnpm home");
}

/// E-APPBUNDLE.W4: `worktree_pnpm = "<folder>"` names the pnpm app's folder (not a hard-coded `app`), and
/// `worktree_lean_target = false` is off like an absent key; a worker spawned in a worktree holding that folder gets a pnpm home.
#[test]
fn worktree_pnpm_names_the_folder_and_a_false_lean_target_is_off() {
    let l = launcher();
    commit_router_switches(&l, "worktree_pnpm = \"web/ui\"\nworktree_lean_target = false\n");
    std::fs::create_dir_all(l.main.join("web/ui")).unwrap();
    std::fs::write(l.main.join("web/ui/pnpm-lock.yaml"), "lockfileVersion: '9.0'\n").unwrap();
    std::fs::write(l.main.join("web/ui/package.json"), "{}\n").unwrap();
    std::fs::write(l.main.join("Cargo.toml"), "[package]\nname = \"x\"\n").unwrap();
    std::fs::create_dir_all(l.main.join("target/debug")).unwrap();
    for i in 0..10_001 {
        std::fs::write(l.main.join(format!("target/debug/f{i}")), "").unwrap();
    }
    let wt = l.main.parent().unwrap().join("main-E-X-f");
    let path = wtcopy_stubs(&l, &wt);
    let tmp = l.state.join("tmp");
    std::fs::create_dir_all(&tmp).unwrap();
    let tmp = tmp.canonicalize().unwrap();
    let env = [("PATH", path.as_str()), ("TMPDIR", tmp.to_str().unwrap()), ("pnpm_config_store_dir", "")];
    let (ok, out) = l.run_env(&["worktree", "add", "wu/E-X/f"], &env);
    assert!(ok, "{out}");
    let calls = stub_log(&l, "pnpm");
    assert_eq!(calls.len(), 2, "{calls:?}");
    assert!(calls[0].contains(&format!("--dir {}/web/ui install --frozen-lockfile", l.main.display())), "{calls:?}");
    assert!(stub_log(&l, "cargo").is_empty() && l.main.join("target/debug/f0").exists(), "lean target ran with the key false");
    // a spawn in a worktree with that folder: the worker's pnpm home, env and the run dir's record
    std::fs::create_dir_all(wt.join("web/ui")).unwrap();
    let (ok, out) = l.run_env(&["spawn", "f1", wt.to_str().unwrap(), ".router/briefs/b.md", "opus"], &[("TMPDIR", tmp.to_str().unwrap())]);
    assert!(ok, "{out}");
    let env_of = settings_of(&worker_argv(&l.state, "f1"))["env"].clone();
    let home = env_of["PNPM_HOME"].as_str().unwrap_or_else(|| panic!("no PNPM_HOME: {env_of}")).to_string();
    assert!(home.starts_with(tmp.to_str().unwrap()) && Path::new(&home).is_dir(), "{home}");
    assert_eq!(std::fs::read_to_string(run_dir(&l, "f1").join("pnpm-home")).unwrap().trim(), home);
}

/// E-APPBUNDLE.W4: a value the launcher cannot take for either switch, or a `[branches]` name other than the three the
/// guard and the skills know (`main`, `epic/`, `wu/`), is refused in every mode by one line naming the key; the
/// refusal creates nothing. The committed Keel policy itself passes.
#[test]
fn a_bad_switch_or_a_foreign_branch_policy_is_refused_in_every_mode_naming_the_key() {
    let l = launcher();
    let modes: [&[&str]; 4] = [&["status"], &["prune"], &["worktree", "add", "wu/E-X/r"], &["spawn", "r1", "/w", ".router/briefs/b.md", "opus"]];
    for (extra, branches, key) in [
        ("worktree_pnpm = \"/abs\"\n", None, "worktree_pnpm"),
        ("worktree_pnpm = \"../up\"\n", None, "worktree_pnpm"),
        ("worktree_pnpm = \"a/../b\"\n", None, "worktree_pnpm"),
        ("worktree_pnpm = \"\"\n", None, "worktree_pnpm"),
        ("worktree_pnpm = \"app\"\nworktree_pnpm = \"app\"\n", None, "worktree_pnpm"),
        ("worktree_pnpm = app\n", None, "worktree_pnpm"),
        ("worktree_lean_target = \"yes\"\n", None, "worktree_lean_target"),
        ("worktree_lean_target = true\nworktree_lean_target = true\n", None, "worktree_lean_target"),
        ("", Some(("main = \"main\"", "main = \"trunk\"")), "[branches] main = trunk"),
        ("", Some(("epic_prefix = \"epic/\"", "epic_prefix = \"feature/\"")), "[branches] epic_prefix = feature/"),
        ("", Some(("wu_prefix = \"wu/\"", "wu_prefix = \"work/\"")), "[branches] wu_prefix = work/"),
    ] {
        let mut config = config_with_router(&format!("{}{extra}", KEYS_ROUTER.replace("worktree_pnpm = \"app\"\nworktree_lean_target = true\n", "")));
        if let Some((from, to)) = branches {
            assert!(config.contains(from), "{from}");
            config = config.replace(from, to);
        }
        l.commit_config(Some(&config));
        for mode in modes {
            let (ok, out) = l.run(mode);
            assert!(!ok && out.starts_with("router-worker: ") && out.contains(key), "{key} {mode:?}: {out}");
            assert_eq!(out.trim_end().lines().count(), 1, "one line: {out}");
        }
        assert!(!l.main.parent().unwrap().join("main-E-X-r").exists());
    }
    // the good values pass, in the table or not
    l.commit_config(Some(&keys_config()));
    let (ok, out) = l.run(&["status"]);
    assert!(ok, "{out}");
    // the watchdog's facts never fail on it: they say what they cannot read
    l.commit_config(Some(&config_with_router(&format!("{}worktree_pnpm = \"/abs\"\n", KEYS_ROUTER))));
    let (ok, out) = l.run(&["watchdog", "facts", "r1"]);
    assert!(ok, "{out}");
}

/// E-APPBUNDLE.W4 review round 1 (finding 2): `[router]` is read by two awk programs of the launcher - read_project
/// (the branch names and the two switches, every mode; `prune` reaches only this one) and read_policy (the worker
/// policy; `status` reaches both) - which take their header and switch grammar from the same five patterns. One set of
/// header and switch lines goes through both: `prune` and `status` accept or refuse it together (the one reader
/// that refuses decides, so a line one accepts and the other refuses fails here), whatever an accepted line is is also
/// what TOML reads as that key (src/pin.rs's `has_key` sees it, so the pin that gates the key gates every line the
/// launcher takes), and every switch the grammar names is in src/pin.rs's table.
#[test]
fn both_router_readers_take_the_same_header_and_switch_lines_and_the_pin_knows_every_switch() {
    let l = launcher();
    let base = KEYS_ROUTER.replace("worktree_pnpm = \"app\"\nworktree_lean_target = true\n", "");
    assert_ne!(base, KEYS_ROUTER);
    let pnpm = |v: &str| format!("worktree_pnpm = {v}\n");
    let lean = |v: &str| format!("worktree_lean_target = {v}\n");
    // (the lines after the policy keys, the header, accepted)
    let mut cases: Vec<(String, &str, bool)> = vec![
        (String::new(), "[router]", true),
        (pnpm("\"app\""), "[router]", true),
        (pnpm("\"app\" # the app"), "[router]", true),
        (format!("{}   \n", pnpm("\"app\"").trim_end()), "[router]", true),
        (pnpm("\"app/sub\""), "[router]", true),
        (pnpm("\"_a.b-c/d\""), "[router]", true),
        (lean("true"), "[router]", true),
        (lean("false # off"), "[router]", true),
        (format!("{}{}", pnpm("\"app\""), lean("true")), "[router]", true),
        (pnpm("\"app\""), "[router] # the table", true),
        (pnpm("\"app\""), "[router]#glued", false),
        (pnpm("\"app\""), " [router]", false),
        (pnpm("\"app\""), "[ router ]", false),
        (pnpm("\"app\""), "[\"router\"]", false),
    ];
    for bad in ["\"\"", "app", "'app'", "\"app\" x", "\"a b\"", "\"app/\"", "\"-app\"", "\"/abs\"", "\"../up\"", "\"a//b\"", "\"a\\\\b\"", "[\"app\"]", "true"]
    {
        cases.push((pnpm(bad), "[router]", false));
    }
    for bad in ["True", "\"true\"", "yes", "1", "true x", "'true'", ""] {
        cases.push((lean(bad), "[router]", false));
    }
    for line in [
        "worktree_pnpm=\"app\"\n",
        "  worktree_pnpm = \"app\"\n",
        "\tworktree_pnpm = \"app\"\n",
        "worktree_lean_target=true\n",
        " worktree_lean_target = true\n",
    ] {
        cases.push((line.to_string(), "[router]", false));
    }
    cases.push((format!("{}{}", pnpm("\"app\""), pnpm("\"app\"")), "[router]", false));
    cases.push((format!("{}{}", lean("true"), lean("true")), "[router]", false));
    let mut accepted = 0;
    for (extra, header, accept) in &cases {
        let router = format!("{}{extra}", base.replacen("[router]", header, 1));
        l.commit_config(Some(&config_with_router(&router)));
        let (project_ok, project_out) = l.run(&["prune"]);
        let (both_ok, both_out) = l.run(&["status"]);
        // a header that is not exactly [router] is no table to read_project, which leaves its lines and the refusal to
        // read_policy (spawn, status, resume, watchdog): its switches are then off, never half-read
        if *header == "[router]" || *header == "[router] # the table" {
            assert_eq!(project_ok, *accept, "read_project on {header:?} {extra:?}: {project_out}");
        } else {
            assert!(!project_out.contains("worktree_pnpm"), "{header:?}: {project_out}");
        }
        assert!(!both_ok || project_ok, "read_policy took what read_project refused: {header:?} {extra:?}");
        assert!(
            !project_ok || !both_out.contains("unaccepted [router]") && !both_out.contains("bad [router]"),
            "read_project took what read_policy refuses ({header:?} {extra:?}): {both_out}"
        );
        assert_eq!(both_ok, *accept, "read_policy on {header:?} {extra:?}: {both_out}");
        if *accept {
            accepted += 1;
            // the same line as TOML: the key the pin looks for, with the value the launcher took
            let doc: toml::Table = router.parse().unwrap_or_else(|e| panic!("an accepted line is not TOML ({header:?} {extra:?}): {e}"));
            let table = doc["router"].as_table().unwrap();
            if let Some(v) = table.get("worktree_pnpm") {
                assert!(
                    v.as_str().is_some_and(|x| !x.is_empty() && !x.starts_with('/') && !x.starts_with('-') && !x.ends_with('/') && !x.contains("..")),
                    "{v}"
                );
            }
            if let Some(v) = table.get("worktree_lean_target") {
                assert!(v.is_bool(), "{v}");
            }
        }
    }
    assert!(accepted >= 9, "{accepted} accepted cases");
    // every worktree_* switch the grammar names has its pin
    let script = std::fs::read_to_string(root().join("scripts/router-worker.sh")).unwrap();
    let pins = std::fs::read_to_string(root().join("src/pin.rs")).unwrap();
    let switches: Vec<&str> = script
        .lines()
        .filter_map(|x| x.strip_prefix("sw_"))
        .filter_map(|x| x.split_once("='^worktree_").map(|(_, r)| r))
        .filter_map(|r| r.split(' ').next())
        .collect();
    assert_eq!(switches, ["pnpm", "lean_target"], "the launcher's switch patterns changed: pin them in src/pin.rs and list them here");
    for key in switches {
        assert!(pins.contains(&format!("(\"router.worktree_{key}\", \"0.2\")")), "worktree_{key} is read by the launcher but not pinned in src/pin.rs");
    }
    // and neither reader keeps a copy of the grammar: both take it from the shared patterns
    assert_eq!(script.matches("ENVIRON[\"SW_PNPM\"]").count(), 2, "a reader keeps its own pnpm pattern");
    assert_eq!(script.matches("ENVIRON[\"SW_LEAN\"]").count(), 2, "a reader keeps its own lean pattern");
    assert_eq!(script.matches("ENVIRON[\"SW_ROUTER_HDR\"]").count(), 2);
}

/// E-APPBUNDLE review round 1 (finding 3): `keel init` writes `[branches] main = "master"` for a master-only repository, so
/// the launcher takes `master` as the main branch (no other name but `main`): every mode runs, and an epic worktree is cut
/// off master, which is the base `worktree add` and the merge modes read.
#[test]
fn a_master_only_project_runs_the_launcher_with_master_as_its_main_branch() {
    let l = launcher();
    git(&l.main, &["branch", "master"]);
    let config = keys_config().replace("main = \"main\"", "main = \"master\"");
    assert!(config.contains("main = \"master\""), "{config}");
    l.commit_config(Some(&config));
    let (ok, out) = l.run(&["status"]);
    assert!(ok, "status in a master project: {out}");
    let (ok, out) = l.run(&["worktree", "add", "epic/E-M"]);
    assert!(ok, "{out}");
    let rev = |b: &str| String::from_utf8(git(&l.main, &["rev-parse", b]).stdout).unwrap();
    assert_eq!(rev("epic/E-M"), rev("master"), "the epic is cut off master");
    assert_ne!(rev("master"), rev("main"), "the config commit moved main, not master: the epic was not cut off main");
}
