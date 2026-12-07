//! The worker sandbox and each worktree's pnpm home.
compiled!();

use super::*;

/// E-ROUTER3.W8 (DEC-46, points 9 and 13): the worker's shell runs in Claude Code's sandbox, which
/// writes its worktree, the shared git dir but its config and hooks, and cargo's cache, reads no ssh
/// key or push channel, and reaches the host base. What the sandbox does is probe P3's; this pins the JSON.
/// E-WSANDBOX.W2 (owner q1), corrected after the independent review: allowLocalBinding sits at its real
/// path, sandbox.network.allowLocalBinding (2.1.288's schema drops a top-level field), so the worker serves
/// any port and address; the cost is the ruling's - it binds every interface and reaches every local
/// listener. The worker's pnpm home is an allowWrite root, because the sandbox reaches only the cwd, its own
/// temp and allowWrite: the package tree outside the worktree must be writable.
#[test]
fn worker_sandbox_writes_only_its_worktree_the_git_dir_and_cargos_cache() {
    let l = launcher();
    let t = tempfile::tempdir().unwrap();
    let tmp = std::fs::canonicalize(t.path()).unwrap();
    std::fs::create_dir_all(l.wt.join("app")).unwrap();
    std::fs::create_dir_all(l.wt2.join("app")).unwrap();
    let g = l.main.join(".git");
    let g = g.to_str().unwrap();
    // E-WMODE round 2: ~/.cargo only where cargo writes (H3); the worktree's .git link, its two
    // settings files and its admin dir's link files are not the shell's (H2, M2); ~/.claude.json (M1)
    let want = |wt: &Path, admin: &str, other: &str| {
        let pnpm_home = pnpm_home_of(&tmp, wt);
        serde_json::json!({"sandbox": {
            "enabled": false, // E-NOSANDBOX
            "autoAllowBashIfSandboxed": true,
            "allowUnsandboxedCommands": false,
            "filesystem": {
                "allowWrite": [g, "~/.cargo/registry", "~/.cargo/git", "~/.cargo/.package-cache", "~/.cargo/.package-cache-mutate",
                    "~/.cargo/.global-cache", "~/.cargo/.global-cache-journal", "~/.cargo/.global-cache-wal", "~/.cargo/.global-cache-shm", pnpm_home.to_str().unwrap()],
                "denyWrite": [format!("{g}/config"), format!("{g}/hooks"), format!("{g}/keel-hooks"), format!("{g}/info"),
                    // backlog R33 (DEC-37): the git dir's commondir, then the worker's
                    // own admin link files, then every other worktree's
                    format!("{g}/commondir"), format!("{g}/config.worktree"),
                    format!("{g}/worktrees/{admin}/commondir"), format!("{g}/worktrees/{admin}/gitdir"), format!("{g}/worktrees/{admin}/config.worktree"),
                    format!("{g}/worktrees/{other}/commondir"), format!("{g}/worktrees/{other}/gitdir"), format!("{g}/worktrees/{other}/config.worktree"),
                    // by glob too, for an admin dir made after this spawn
                    format!("{g}/worktrees/*/commondir"), format!("{g}/worktrees/*/gitdir"), format!("{g}/worktrees/*/config.worktree"),
                    format!("{}/.git", wt.display()), format!("{}/.claude/settings.json", wt.display()),
                    format!("{}/.claude/settings.local.json", wt.display()), "~/.claude.json".to_string()],
                "denyRead": ["~/.ssh", "~/.claude/channels", l.main.join(".router/keys").to_str().unwrap(),
                    "~/.git-credentials", "~/.config/git/credentials", "~/.config/gh", "~/.netrc",
                    "~/.cargo/credentials", "~/.cargo/credentials.toml"]
            },
            "network": {"allowLocalBinding": true, "allowedDomains": ["htmldoc.wfomobile.com", "crates.io", "index.crates.io", "static.crates.io", "github.com", "registry.npmjs.org"]},
            // E-SANDTRIM.W1: every run but --review may run the one wrapper call "approved" outside the sandbox
            "excludedCommands": [format!("{}/scripts/router-except.sh approved", l.k.display())]
        }})
    };
    // a second worktree of the same repository shares its git dir
    for (name, wt, admin, other) in [("a", &l.wt, "wt", "wt2"), ("b", &l.wt2, "wt2", "wt")] {
        let (ok, out) = l.run_env(&["spawn", name, wt.to_str().unwrap(), ".router/briefs/b.md", "opus"], &[("TMPDIR", t.path().to_str().unwrap())]);
        assert!(ok, "{out}");
        let mut s: serde_json::Value = serde_json::from_str(&option(&worker_argv(&l.state, name), "--settings")).unwrap();
        s.as_object_mut().unwrap().remove("hooks");
        // the pnpm env object is pinned by launcher_puts_a_workers_pnpm_package_tree_outside_its_worktree
        s.as_object_mut().unwrap().remove("env");
        // the autoMode lines and the env of E-SANDBOXCLEAN.W1 are pinned in file_guard.rs
        s.as_object_mut().unwrap().remove("autoMode");
        assert_eq!(s, want(wt, admin, other), "{name}");
    }
}

/// E-WSANDBOX.W3 (owner q3), corrected in review round 1: the whole pnpm package tree lives outside
/// the worker's worktree, not just the content store. The launcher gives the session a per-worktree pnpm
/// home whose virtual store holds the package files, so a package's .vscode path is never materialised
/// under the worktree, where the sandbox denies it. A real install is left alone, and the sandbox
/// allowWrite gains nothing for any of it.
#[test]
fn launcher_puts_a_workers_pnpm_package_tree_outside_its_worktree() {
    let l = launcher();
    let t = tempfile::tempdir().unwrap();
    let tmp = std::fs::canonicalize(t.path()).unwrap();
    let real = l.wt.join("app/node_modules");
    std::fs::create_dir_all(&real).unwrap();
    std::fs::write(real.join("keep.txt"), "keep").unwrap();
    let (ok, out) = l.run_env(&["spawn", "a", l.wt.to_str().unwrap(), ".router/briefs/b.md", "opus"], &[("TMPDIR", t.path().to_str().unwrap())]);
    assert!(ok, "{out}");
    assert!(!std::fs::symlink_metadata(&real).unwrap().file_type().is_symlink(), "a real node_modules was replaced");
    assert_eq!(std::fs::read_to_string(real.join("keep.txt")).unwrap(), "keep");
    l.stop("a");
    std::fs::remove_dir_all(&real).unwrap();
    let (ok, out) = l.run_env(&["spawn", "b", l.wt.to_str().unwrap(), ".router/briefs/b.md", "opus"], &[("TMPDIR", t.path().to_str().unwrap())]);
    assert!(ok, "{out}");
    // E-WSANDBOX.W10: what the session sees comes from --settings alone (the stub models the daemon)
    let env = std::fs::read_to_string(l.state.join("pnpm-env")).unwrap_or_default();
    let home = pnpm_home_of(&tmp, &l.wt);
    let hs = home.to_str().unwrap();
    assert!(env.lines().any(|l| l == format!("PNPM_HOME={hs}")), "the worker's session does not get PNPM_HOME through --settings: {env:?}");
    assert!(env.lines().any(|l| l == format!("pnpm_config_store_dir={hs}/store")), "the content store is not under the pnpm home: {env:?}");
    assert!(env.lines().any(|l| l == format!("pnpm_config_virtual_store_dir={hs}/vstore")), "the virtual store is not under the pnpm home: {env:?}");
    assert!(env.lines().all(|l| !l.starts_with("pnpm_config_modules_dir=")), "a global modules dir redirects a package command run outside app/: {env:?}");
    let meta = std::fs::symlink_metadata(&home).unwrap_or_else(|e| panic!("the launcher did not create the pnpm home {home:?}: {e}"));
    assert!(meta.is_dir() && !meta.file_type().is_symlink(), "the pnpm home is not a real directory: {home:?}");
    assert!(!home.join("modules").exists(), "the launcher still makes a modules dir: {home:?}");
    // no link: pnpm writes a real node_modules of its own, which Node and Vite resolve through
    assert!(!l.wt.join("app/node_modules").exists(), "the launcher made an app/node_modules link pnpm cannot install through");
    let a = worker_argv(&l.state, "b");
    let settings: serde_json::Value = serde_json::from_str(&option(&a, "--settings")).unwrap();
    let allow = &settings["sandbox"]["filesystem"]["allowWrite"];
    assert!(allow.as_array().unwrap().iter().any(|v| v.as_str() == Some(hs)), "the pnpm home is not an allowWrite root: {allow}");
    let want = serde_json::json!({"PNPM_HOME": hs, "pnpm_config_store_dir": format!("{hs}/store"),
        "pnpm_config_virtual_store_dir": format!("{hs}/vstore"), "pnpm_config_node_linker": "isolated",
        "pnpm_config_verify_deps_before_run": "false", "KEEL_WORKER": "1", "SSH_AUTH_SOCK": "", "GH_TOKEN": "", "GITHUB_TOKEN": ""});
    // E-SANDTRIM.W1: the approval grant travels in the same env object (a fresh token per run)
    let except = format!("{}/scripts/router-except.sh", l.k.display());
    let mut env = settings["env"].as_object().unwrap().clone();
    let token = env["KEEL_EXCEPT_TOKEN"].as_str().unwrap().to_string();
    assert_eq!(token.len(), 32, "no approval token: {settings}");
    assert_eq!(env["KEEL_EXCEPT"], except);
    // review round 1 (blocker): the wrapper takes the router's checkout from here, never from the caller's working directory
    assert_eq!(env["KEEL_EXCEPT_ROOT"].as_str(), l.main.canonicalize().unwrap().to_str(), "{settings}");
    assert_eq!(env["KEEL_APPROVED"], format!("{except} approved"));
    assert_eq!(env["KEEL_EXCEPTIONS"], "");
    let want = want.as_object().unwrap().clone();
    for k in ["KEEL_EXCEPTIONS", "KEEL_EXCEPT", "KEEL_EXCEPT_TOKEN", "KEEL_EXCEPT_ROOT", "KEEL_APPROVED"] {
        assert!(env.remove(k).is_some(), "{k} missing: {settings}");
    }
    assert_eq!(serde_json::Value::Object(env), serde_json::Value::Object(want.clone()), "the session's env object");
    // a resume rebuilds the same env object
    l.stop("b");
    write_transcript(&l, &l.wt, field(&out, "session="), &[user_line("2027-01-15T07:00:00Z")]);
    let (ok, out) = l.run_env(&["resume", "b"], &[("TMPDIR", t.path().to_str().unwrap())]);
    assert!(ok, "{out}");
    let resumed: serde_json::Value = serde_json::from_str(&option(&bg_argv(&l.state, "b"), "--settings")).unwrap();
    let mut renv = resumed["env"].as_object().unwrap().clone();
    assert!(renv["KEEL_EXCEPT_TOKEN"].as_str().map(|x| x.len() == 32).unwrap_or(false), "{resumed}");
    for k in ["KEEL_EXCEPTIONS", "KEEL_EXCEPT", "KEEL_EXCEPT_TOKEN", "KEEL_EXCEPT_ROOT", "KEEL_APPROVED"] {
        renv.remove(k);
    }
    assert_eq!(serde_json::Value::Object(renv), serde_json::Value::Object(want), "the resumed session's env object");
    l.stop("b");
    // a worktree without an app gets no pnpm home, only pnpm's pre-run install turned off (E-WEXCEPT.W1)
    let (ok, out) = l.run_env(&["spawn", "c", l.wt2.to_str().unwrap(), ".router/briefs/b.md", "opus"], &[("TMPDIR", t.path().to_str().unwrap())]);
    assert!(ok, "{out}");
    let plain: serde_json::Value = serde_json::from_str(&option(&worker_argv(&l.state, "c"), "--settings")).unwrap();
    let mut penv = plain["env"].as_object().unwrap().clone();
    let approved = format!("{except} approved");
    assert_eq!(penv["KEEL_APPROVED"].as_str(), Some(approved.as_str()), "{plain}");
    for k in ["KEEL_EXCEPTIONS", "KEEL_EXCEPT", "KEEL_EXCEPT_TOKEN", "KEEL_EXCEPT_ROOT", "KEEL_APPROVED"] {
        penv.remove(k);
    }
    assert_eq!(
        serde_json::Value::Object(penv),
        serde_json::json!({"pnpm_config_verify_deps_before_run": "false", "KEEL_WORKER": "1", "SSH_AUTH_SOCK": "", "GH_TOKEN": "", "GITHUB_TOKEN": ""}),
        "a worktree without app got a pnpm home: {plain}"
    );
}

/// E-WSANDBOX close, review round 1 findings 1 and 3: one pnpm home per worktree, named from its path.
/// The launcher creates it with the owner's rights, so what it finds at that name must be a real
/// directory this user owns - a symlink or a file planted there is refused before any session starts.
#[test]
fn launcher_refuses_a_pnpm_home_that_is_not_a_real_directory() {
    let l = launcher();
    std::fs::create_dir_all(l.wt.join("app")).unwrap();
    for (i, plant) in ["link", "file"].into_iter().enumerate() {
        let t = tempfile::tempdir().unwrap();
        let tmp = std::fs::canonicalize(t.path()).unwrap();
        let home = pnpm_home_of(&tmp, &l.wt);
        let elsewhere = tempfile::tempdir().unwrap();
        match plant {
            "link" => std::os::unix::fs::symlink(elsewhere.path(), &home).unwrap(),
            _ => std::fs::write(&home, "x").unwrap(),
        }
        let name = format!("m{i}");
        let (ok, out) = l.run_env(&["spawn", &name, l.wt.to_str().unwrap(), ".router/briefs/b.md", "opus"], &[("TMPDIR", t.path().to_str().unwrap())]);
        assert!(!ok && out.contains("pnpm home"), "{plant}: the launcher accepted a planted pnpm home: {out}");
        assert_eq!(l.starts(&name), 0, "{plant}: a worker started");
        assert!(std::fs::read_dir(elsewhere.path()).unwrap().next().is_none(), "{plant}: the launcher wrote through the link");
    }
}

/// E-WSANDBOX close, review round 2 (blocker): the app pins `nodeLinker: hoisted` in its own
/// pnpm-workspace.yaml, and under hoisted pnpm materialises the package tree in `<worktree>/app/node_modules`,
/// where the sandbox's hard-coded cwd-anchored `**/.vscode/**` deny refuses a package that ships one
/// (xmlbuilder 15.1.1), so a granted `pnpm install` fails. The session env pins the isolated linker with
/// an external virtual store instead, which pnpm 11.18.0 honours over the workspace file, so the package
/// files stay outside the worktree and the install succeeds. Skipped, loudly, only where pnpm is absent.
#[test]
fn a_hoisted_app_install_with_the_sessions_env_keeps_the_vscode_path_outside() {
    let pnpm = common::cmd("pnpm").arg("--version").output();
    if !pnpm.map(|o| o.status.success()).unwrap_or(false) {
        eprintln!("skipped: pnpm is not installed, so the hoisted-app install cannot be run here");
        return;
    }
    let l = launcher();
    let t = tempfile::tempdir().unwrap();
    let tmp = std::fs::canonicalize(t.path()).unwrap();
    let pkg = l.wt.join("pkg");
    std::fs::create_dir_all(pkg.join(".vscode")).unwrap();
    std::fs::write(pkg.join("package.json"), "{\"name\":\"wsb-vscode\",\"version\":\"1.0.0\"}\n").unwrap();
    std::fs::write(pkg.join(".vscode/launch.json"), "{}\n").unwrap();
    let app = l.wt.join("app");
    std::fs::create_dir_all(&app).unwrap();
    std::fs::write(app.join("package.json"), "{\"name\":\"wsb-app\",\"version\":\"1.0.0\",\"dependencies\":{\"wsb-vscode\":\"file:../pkg\"}}\n").unwrap();
    std::fs::write(app.join("pnpm-workspace.yaml"), "nodeLinker: hoisted\n").unwrap();
    let (ok, out) = l.run_env(&["spawn", "a", l.wt.to_str().unwrap(), ".router/briefs/b.md", "opus"], &[("TMPDIR", t.path().to_str().unwrap())]);
    assert!(ok, "{out}");
    let settings: serde_json::Value = serde_json::from_str(&option(&worker_argv(&l.state, "a"), "--settings")).unwrap();
    let env = settings["env"].as_object().expect("the session has no pnpm env");
    let mut c = common::cmd("pnpm");
    c.arg("install").current_dir(&app);
    for (k, v) in env {
        c.env(k, v.as_str().unwrap());
    }
    let o = c.output().unwrap();
    assert!(o.status.success(), "{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr));
    let find = |root: &Path| -> Vec<String> {
        let o = common::cmd("find").arg(root).args(["-name", "launch.json"]).output().unwrap();
        String::from_utf8_lossy(&o.stdout).lines().map(str::to_string).collect()
    };
    assert!(find(&app).is_empty(), "a package's .vscode landed inside the worktree: {:?}", find(&app));
    let home = pnpm_home_of(&tmp, &l.wt);
    assert!(!find(&home).is_empty(), "the package files are not in the session's home: {home:?}");
}

/// E-WSANDBOX close, review round 2 (important): `reclaim_pnpm` runs after git has already removed the
/// worktree, so its failure must never turn a completed removal into a reported failure. The worker can
/// leave its own allowWrite home unemptiable; the warning names what is left for the owner, and a later
/// attempt finishes it.
#[test]
fn a_failed_pnpm_reclaim_does_not_report_a_failed_worktree_removal() {
    let l = launcher();
    let t = tempfile::tempdir().unwrap();
    let tmp = std::fs::canonicalize(t.path()).unwrap();
    let (ok, out) = l.run_env(&["worktree", "add", "wu/E-X/w1"], &[("TMPDIR", t.path().to_str().unwrap())]);
    assert!(ok, "{out}");
    let wt = PathBuf::from(field(&out, "path="));
    let home = pnpm_home_of(&tmp, &wt);
    std::fs::create_dir_all(home.join("store")).unwrap();
    std::fs::write(home.join("store/x"), "x").unwrap();
    let mode = |p: &Path, m: u32| std::fs::set_permissions(p, std::os::unix::fs::PermissionsExt::from_mode(m)).unwrap();
    // the worker's own trick: it cannot remove through the parent it does not control
    mode(&tmp, 0o500);
    let (ok, out) = l.run_env(&["worktree", "remove", "wu/E-X/w1"], &[("TMPDIR", t.path().to_str().unwrap())]);
    mode(&tmp, 0o700);
    assert!(ok, "a completed removal was reported as a failure: {out}");
    assert!(out.contains("REMOVED path="), "the REMOVED line is missing: {out}");
    assert!(out.contains("could not reclaim"), "the reclaim failure is not named: {out}");
    assert!(home.is_dir(), "the home is gone though the reclaim could not run");
    std::fs::remove_dir_all(&home).unwrap();
}

/// E-WSANDBOX.W3 (security, independent review round 2): the launcher must never write through a
/// worker-planted symlinked `app` - it creates node_modules with the owner's rights, so a link to
/// another worktree's app would poison that worktree's package tree. `app` must be a real directory
/// inside the worktree, and the refusal comes before anything is created.
#[test]
fn launcher_refuses_a_symlinked_app_before_linking_node_modules() {
    let l = launcher();
    let t = tempfile::tempdir().unwrap();
    let elsewhere = tempfile::tempdir().unwrap();
    let other_app = elsewhere.path().join("app");
    std::fs::create_dir(&other_app).unwrap();
    std::os::unix::fs::symlink(&other_app, l.wt.join("app")).unwrap();
    let (ok, out) = l.run_env(&["spawn", "a", l.wt.to_str().unwrap(), ".router/briefs/b.md", "opus"], &[("TMPDIR", t.path().to_str().unwrap())]);
    assert!(!ok && out.contains("not a real directory"), "the launcher accepted a symlinked app: {out}");
    assert!(!other_app.join("node_modules").exists(), "the launcher wrote node_modules through the symlinked app");
    let tmp = std::fs::canonicalize(t.path()).unwrap();
    assert!(!pnpm_home_of(&tmp, &l.wt).exists(), "the launcher created the pnpm home before refusing");
}

/// E-WSANDBOX close, review round 1 finding 1: one pnpm home per worktree. A shared home was an
/// allowWrite root for every worker, so a worker in one worktree could overwrite another's package
/// tree or store, and that other worktree's granted `pnpm test` then ran the poisoned code.
#[test]
fn each_worktree_gets_its_own_pnpm_home_and_no_shared_root() {
    let l = launcher();
    let t = tempfile::tempdir().unwrap();
    let tmp = std::fs::canonicalize(t.path()).unwrap();
    std::fs::create_dir_all(l.wt.join("app")).unwrap();
    std::fs::create_dir_all(l.wt2.join("app")).unwrap();
    let mut homes = Vec::new();
    for (name, wt) in [("a", &l.wt), ("b", &l.wt2)] {
        let (ok, out) = l.run_env(&["spawn", name, wt.to_str().unwrap(), ".router/briefs/b.md", "opus"], &[("TMPDIR", t.path().to_str().unwrap())]);
        assert!(ok, "{out}");
        let settings: serde_json::Value = serde_json::from_str(&option(&worker_argv(&l.state, name), "--settings")).unwrap();
        let home = pnpm_home_of(&tmp, wt);
        let hs = home.to_str().unwrap();
        assert_eq!(settings["env"]["PNPM_HOME"], hs, "{name}: its session does not get its own home");
        let allow = settings["sandbox"]["filesystem"]["allowWrite"].as_array().unwrap();
        assert!(allow.iter().any(|v| v.as_str() == Some(hs)), "{name}: its own home is not writable: {allow:?}");
        let other = if name == "a" { pnpm_home_of(&tmp, &l.wt2) } else { pnpm_home_of(&tmp, &l.wt) };
        assert!(!allow.iter().any(|v| v.as_str() == Some(other.to_str().unwrap())), "{name}: the other worktree's home is writable: {allow:?}");
        assert!(!allow.iter().any(|v| v.as_str() == Some(tmp.join("keel-worker-pnpm").to_str().unwrap())), "{name}: a shared pnpm root is writable: {allow:?}");
        assert!(home.is_dir(), "{name}: the launcher did not create its home");
        homes.push(home);
    }
    assert_ne!(homes[0], homes[1], "two worktrees share one pnpm home");
}

/// E-WSANDBOX close, review round 1 finding 3: the home is named from the worktree path, so removing
/// the worktree through the launcher reclaims it - and the old shared layout's `modules-<cksum>` with
/// it - instead of leaving a full package tree under the temp folder for every retired worktree.
#[test]
fn removing_a_worktree_reclaims_its_pnpm_home() {
    let l = launcher();
    let t = tempfile::tempdir().unwrap();
    let tmp = std::fs::canonicalize(t.path()).unwrap();
    let (ok, out) = l.run_env(&["worktree", "add", "wu/E-X/w1"], &[("TMPDIR", t.path().to_str().unwrap())]);
    assert!(ok, "{out}");
    let wt = PathBuf::from(field(&out, "path="));
    let home = pnpm_home_of(&tmp, &wt);
    let cksum = home.file_name().unwrap().to_str().unwrap().rsplit_once('-').unwrap().1.to_string();
    let legacy = tmp.join("keel-worker-pnpm").join(format!("modules-{cksum}"));
    let keep = pnpm_home_of(&tmp, &l.wt2);
    for h in [&home, &legacy, &keep] {
        std::fs::create_dir_all(h.join("store")).unwrap();
        std::fs::write(h.join("store/x"), "x").unwrap();
    }
    let (ok, out) = l.run_env(&["worktree", "remove", "wu/E-X/w1"], &[("TMPDIR", t.path().to_str().unwrap())]);
    assert!(ok, "{out}");
    assert!(!home.exists(), "the removed worktree's pnpm home is still there: {home:?}");
    assert!(!legacy.exists(), "the old shared layout's modules dir is still there: {legacy:?}");
    assert!(keep.is_dir(), "another worktree's pnpm home was removed: {keep:?}");
}

/// E-WSANDBOX close, review round 1 finding 2: no absolute modules dir in the session env - it is what
/// redirected a granted package command run outside `app/` into the app's tree, printing success with no
/// node_modules in the target - and the launcher clears the old link so pnpm writes a real node_modules
/// of its own, which Node and Vite resolve through.
#[test]
fn launcher_sets_no_modules_dir_and_clears_the_old_node_modules_link() {
    let l = launcher();
    let t = tempfile::tempdir().unwrap();
    let tmp = std::fs::canonicalize(t.path()).unwrap();
    let app = l.wt.join("app");
    std::fs::create_dir_all(&app).unwrap();
    std::os::unix::fs::symlink(tmp.join("old-tree"), app.join("node_modules")).unwrap();
    let (ok, out) = l.run_env(&["spawn", "a", l.wt.to_str().unwrap(), ".router/briefs/b.md", "opus"], &[("TMPDIR", t.path().to_str().unwrap())]);
    assert!(ok, "{out}");
    let settings: serde_json::Value = serde_json::from_str(&option(&worker_argv(&l.state, "a"), "--settings")).unwrap();
    assert_eq!(settings["env"].get("pnpm_config_modules_dir"), None, "a global modules dir is still set: {settings}");
    let link = std::fs::symlink_metadata(app.join("node_modules")).map(|m| m.file_type().is_symlink()).unwrap_or(false);
    assert!(!link, "the old app/node_modules link is still there, so pnpm cannot install through it");
}
