//! E-WEXCEPT.W1 (DEC-88): the committed list of sandbox exceptions, the launcher's grant by worktree kind,
//! the wrapper that runs one listed command, and the pnpm rule over a warm hoisted install.
compiled!();

use super::*;

const E2E: &str = "[app-e2e]\ncommand = \"pnpm e2e\"\ndir = \"app\"\nworktrees = \"app\"\nbox = \"keel\"\nwhy = \"the app's start needs mach-register and a pty\"\nrisk = \"loopback only, writes the worktree\"\n";
const INSTALL: &str = "[app-install]\ncommand = \"pnpm install --frozen-lockfile\"\ndir = \"app\"\nworktrees = \"app\"\nbox = \"keel-net\"\nwhy = \"a hoisted install\"\nrisk = \"downloads packages\"\n";
const LINT: &str = "[app-lint]\ncommand = \"pnpm lint\"\ndir = \"app\"\nworktrees = \"app\"\nbox = \"none\"\nwhy = \"w\"\nrisk = \"r\"\n";

impl Launcher {
    /// Commit `list` as the main checkout's .keel/worker-exceptions.toml, the HEAD the launcher and the wrapper read.
    fn commit_list(&self, list: &str) {
        std::fs::write(self.main.join(".keel/worker-exceptions.toml"), list).unwrap();
        git(&self.main, &["add", ".keel/worker-exceptions.toml"]);
        git(&self.main, &["commit", "-qm", "exceptions"]);
    }

    fn wrapper(&self) -> String {
        format!("{}/scripts/router-except.sh", self.main.display())
    }

    /// Run the wrapper from `cwd` with `args`, the session's env (a PATH whose `pnpm` and `sandbox-exec` record
    /// what they were given), the fixture's HOME and TMPDIR.
    fn except(&self, cwd: &Path, args: &[&str]) -> (bool, String) {
        let tmp = self.state.join("tmp");
        std::fs::create_dir_all(&tmp).unwrap();
        let o = common::cmd("sh")
            .arg(self.wrapper())
            .args(args)
            .current_dir(cwd)
            .env("PATH", common::path_with(self.state.join("bin")))
            .env("STUB_STATE", &self.state)
            .env("HOME", self.state.join("home"))
            .env("TMPDIR", tmp)
            .env("pnpm_config_node_linker", "isolated")
            .output()
            .unwrap();
        (o.status.success(), format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr)))
    }

    /// A fake `pnpm` that records its directory, its arguments and the variables the wrapper sets, and a fake
    /// sandbox-exec named in the router-only .router/sandbox-exec that records its profile and runs the rest.
    fn except_shims(&self) {
        let bin = self.state.join("bin");
        std::fs::create_dir_all(&bin).unwrap();
        let pnpm = bin.join("pnpm");
        std::fs::write(&pnpm, "#!/bin/sh\n{ echo \"pwd=$(pwd -P) args=$*\"; env | grep -E '^(pnpm_config_|KEEL_BOXED)' | sort; } >> \"$STUB_STATE/pnpm-calls\"\nexit ${PNPM_EXIT:-0}\n").unwrap();
        let sbx = bin.join("fake-sandbox-exec");
        std::fs::write(&sbx, "#!/bin/sh\n[ \"$1\" = -f ] || exit 99\ncp \"$2\" \"$STUB_STATE/profile\"\nshift 2\nexec \"$@\"\n").unwrap();
        for f in [&pnpm, &sbx] {
            std::fs::set_permissions(f, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
        }
        std::fs::write(self.main.join(".router/sandbox-exec"), format!("{}\n", sbx.display())).unwrap();
    }
}

fn read_list(l: &Launcher) -> (bool, String) {
    let o = common::cmd("sh").arg(l.wrapper()).arg("list").current_dir(&l.main).output().unwrap();
    (o.status.success(), format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr)))
}

/// Unit: the list reader takes well-formed entries, one tab-separated line each (id, worktrees, box, dir,
/// command), and refuses the whole list on an unknown key, a duplicate id, a missing key, a quote or a
/// backslash in a value, a bad box, kind or dir, a reserved id, or a key outside an entry. It reads the list
/// at the router checkout's HEAD only: an uncommitted edit is not read. No list, no line.
#[test]
fn the_list_reader_takes_valid_entries_and_refuses_the_whole_list_on_a_bad_one() {
    let l = launcher();
    let (ok, out) = read_list(&l);
    assert!(ok && out.is_empty(), "no list: {out}");
    l.commit_list(&format!("# the owner's list\n\n{E2E}\n{INSTALL}"));
    let (ok, out) = read_list(&l);
    assert!(ok, "{out}");
    assert_eq!(out, "app-e2e\tapp\tkeel\tapp\tpnpm e2e\napp-install\tapp\tkeel-net\tapp\tpnpm install --frozen-lockfile\n");
    std::fs::write(l.main.join(".keel/worker-exceptions.toml"), format!("{E2E}{LINT}")).unwrap();
    assert_eq!(read_list(&l).1.lines().count(), 2, "an uncommitted entry was read");
    git(&l.main, &["checkout", "--", ".keel/worker-exceptions.toml"]);
    for (bad, why) in [
        (E2E.replace("risk =", "extra = \"x\"\nrisk ="), "unknown key"),
        (format!("{E2E}{E2E}"), "duplicate"),
        (E2E.replace("risk = \"loopback only, writes the worktree\"\n", ""), "missing"),
        (E2E.replace("pnpm e2e", "pnpm e2e 'x'"), "line"),
        (E2E.replace("pnpm e2e", "pnpm \\\"e2e"), "line"),
        (E2E.replace("pnpm e2e", "pnpm e2e\\nrm"), "line"),
        (E2E.replace("box = \"keel\"", "box = \"open\""), "box"),
        (E2E.replace("worktrees = \"app\"", "worktrees = \"any\""), "worktrees"),
        (E2E.replace("dir = \"app\"", "dir = \"../x\""), "dir"),
        (E2E.replace("dir = \"app\"", "dir = \"/tmp\""), "dir"),
        (E2E.replace("[app-e2e]", "[list]"), "reserved"),
        (E2E.replace("[app-e2e]", "[App]"), "line"),
        (format!("command = \"x\"\n{E2E}"), "outside"),
    ] {
        l.commit_list(&bad);
        let (ok, out) = read_list(&l);
        assert!(!ok && out.contains("worker-exceptions.toml") && out.contains(why), "{bad:?} not refused for {why}: {out}");
    }
}

/// Unit: the box's profile - deny by default, reads anywhere but ~/.ssh and ~/.claude/channels, writes to the
/// worktree (never its .git link or its two settings files), the temp folder and the worker's pnpm home,
/// loopback only, mach-register and the pty; keel-net adds outbound network and nothing else; none has no profile.
#[test]
fn the_box_profile_holds_exactly_the_keel_rules() {
    let l = launcher();
    let profile = |b: &str, ph: &str| {
        let o = common::cmd("sh").arg(l.wrapper()).args(["profile", b, "/w t", "/tmp/x", ph]).env("HOME", "/h").output().unwrap();
        (o.status.success(), String::from_utf8_lossy(&o.stdout).to_string() + &String::from_utf8_lossy(&o.stderr))
    };
    let keel = concat!(
        "(version 1)\n",
        "(deny default)\n",
        "(import \"system.sb\")\n",
        "(allow process-fork process-exec* process-info* signal sysctl-read)\n",
        "(allow file-read*)\n",
        "(allow file-ioctl pseudo-tty)\n",
        "(allow mach-lookup mach-register)\n",
        "(allow ipc-posix* iokit-open iokit-get-properties user-preference-read)\n",
        "(allow network* (local ip \"localhost:*\"))\n",
        "(allow network* (remote ip \"localhost:*\"))\n",
        "(allow network* (remote unix-socket))\n",
        "(allow file-write* (subpath \"/w t\") (subpath \"/tmp/x\") (subpath \"/ph\") (literal \"/dev/null\") (literal \"/dev/ptmx\") (regex #\"^/dev/ttys[0-9]+$\") (literal \"/dev/tty\"))\n",
        "(deny file-write* (literal \"/w t/.git\") (literal \"/w t/.claude/settings.json\") (literal \"/w t/.claude/settings.local.json\"))\n",
        "(deny file-read* (subpath \"/h/.ssh\") (subpath \"/h/.claude/channels\"))\n",
    );
    assert_eq!(profile("keel", "/ph"), (true, keel.to_string()));
    let net = profile("keel-net", "/ph");
    assert!(net.0, "{}", net.1);
    let extra: Vec<&str> = net.1.lines().filter(|x| !keel.lines().any(|k| k == *x)).collect();
    assert_eq!(extra, ["(allow network-outbound)"]);
    let nohome = profile("keel", "");
    assert!(nohome.0 && !nohome.1.contains("(subpath \"\")"), "{}", nohome.1);
    assert!(!profile("none", "/ph").0, "box none has no profile");
    let o = common::cmd("sh").arg(l.wrapper()).args(["profile", "keel", "/w\"t", "/tmp/x", "/ph"]).output().unwrap();
    assert!(!o.status.success(), "a quote in a path reached the profile");
}

/// The --settings sandbox's excludedCommands and the session's env, from a worker's argv.
fn settings_of(a: &[String]) -> serde_json::Value {
    serde_json::from_str(&option(a, "--settings")).unwrap()
}

fn allowed(a: &[String]) -> Vec<String> {
    let i = a.iter().position(|x| x == "--allowedTools").unwrap();
    a[i + 1..].iter().take_while(|x| !x.starts_with('-')).cloned().collect()
}

fn denied(a: &[String]) -> Vec<String> {
    let i = a.iter().position(|x| x == "--disallowedTools").unwrap();
    a[i + 1..].iter().take_while(|x| !x.starts_with('-')).cloned().collect()
}

/// Integration (UC-ROUTE-5 amended): spawn gives a worker in an app worktree exactly the wrapper call of each
/// entry on the list at the router checkout's HEAD whose kind is app - in excludedCommands, as an exact
/// allowedTools entry and named in the env and the run dir; a worktree of another kind, a --review worker and
/// an entry only in the working tree or on a branch get none. resume re-reads the list.
#[test]
fn spawn_and_resume_grant_each_listed_exception_of_the_worktrees_kind_and_nothing_else() {
    let l = launcher();
    std::fs::create_dir_all(l.wt.join("app")).unwrap();
    l.commit_list(&format!("{E2E}{INSTALL}"));
    git(&l.main, &["branch", "more"]);
    std::fs::write(l.main.join(".keel/worker-exceptions.toml"), format!("{E2E}{INSTALL}{LINT}")).unwrap();
    let w = l.wrapper();
    let calls_of = |ids: &[&str]| ids.iter().map(|i| format!("{w} {i}")).collect::<Vec<_>>();

    let (ok, out) = l.run(&["spawn", "a", l.wt.to_str().unwrap(), ".router/briefs/b.md", "opus"]);
    assert!(ok, "{out}");
    let a = bg_argv(&l.state, "a");
    let s = settings_of(&a);
    assert_eq!(s["sandbox"]["excludedCommands"], serde_json::json!(calls_of(&["app-e2e", "app-install"])), "{s}");
    assert_eq!(s["sandbox"]["allowUnsandboxedCommands"], false);
    let allow = allowed(&a);
    let mut want = bash_pairs(WORKER_GRANTS);
    want.extend(calls_of(&["app-e2e", "app-install"]).iter().map(|c| format!("Bash({c})")));
    assert_eq!(allow, want, "the allow list");
    assert_eq!(s["env"]["KEEL_EXCEPTIONS"], "app-e2e app-install");
    assert_eq!(s["env"]["KEEL_EXCEPT"], w.as_str());
    assert_eq!(std::fs::read_to_string(run_dir(&l, "a").join("exceptions")).unwrap(), "app-e2e app-install\n");
    assert!(a.last().unwrap().contains("$KEEL_EXCEPTIONS"), "the start prompt does not name the granted exceptions");

    // another kind, a reviewer: none, and the fixed argv exactly
    let (ok, out) = l.run(&["spawn", "b", l.wt2.to_str().unwrap(), ".router/briefs/b.md", "opus"]);
    assert!(ok, "{out}");
    let b = worker_argv(&l.state, "b");
    assert!(settings_of(&b)["sandbox"].get("excludedCommands").is_none());
    assert!(settings_of(&b)["env"].get("KEEL_EXCEPTIONS").is_none());
    assert_eq!(std::fs::read_to_string(run_dir(&l, "b").join("exceptions")).unwrap(), "\n");
    l.stop("a");
    let (ok, out) = l.run(&["spawn", "r", l.wt.to_str().unwrap(), ".router/briefs/b.md", "opus", "--review"]);
    assert!(ok, "{out}");
    let r = argv_of(&l.state, "r", true);
    assert!(settings_of(&r)["sandbox"].get("excludedCommands").is_none(), "a reviewer got an exception");
    l.stop("r");

    // resume re-reads the list: an entry committed since the spawn reaches the worker
    git(&l.main, &["add", ".keel/worker-exceptions.toml"]);
    git(&l.main, &["commit", "-qm", "lint"]);
    let sid = std::fs::read_to_string(run_dir(&l, "a").join("session")).unwrap();
    write_transcript(&l, &l.wt, sid.trim(), &[user_line("2027-01-15T07:00:00Z")]);
    let (ok, out) = l.run(&["resume", "a"]);
    assert!(ok, "{out}");
    let s = settings_of(&bg_argv(&l.state, "a"));
    assert_eq!(s["sandbox"]["excludedCommands"], serde_json::json!(calls_of(&["app-e2e", "app-install", "app-lint"])), "{s}");
    assert!(bg_argv(&l.state, "a").last().unwrap().contains("$KEEL_EXCEPTIONS"), "the resume prompt does not name the exceptions");
}

/// Integration: every worker's env turns pnpm's pre-run install off; over a real hoisted app/node_modules the
/// install verbs are denied and pnpm install / add leave the grant; without one, today's grant stands.
#[test]
fn every_worker_skips_pnpms_pre_run_install_and_a_hoisted_install_denies_the_install_verbs() {
    let l = launcher();
    let (ok, out) = l.run(&["spawn", "p", l.wt2.to_str().unwrap(), ".router/briefs/b.md", "opus"]);
    assert!(ok, "{out}");
    assert_eq!(settings_of(&worker_argv(&l.state, "p"))["env"]["pnpm_config_verify_deps_before_run"], "false");
    std::fs::create_dir_all(l.wt.join("app")).unwrap();
    let (ok, out) = l.run(&["spawn", "q", l.wt.to_str().unwrap(), ".router/briefs/b.md", "opus"]);
    assert!(ok, "{out}");
    let q = worker_argv(&l.state, "q");
    assert_eq!(settings_of(&q)["env"]["pnpm_config_verify_deps_before_run"], "false");
    l.stop("q");
    let nm = l.wt.join("app/node_modules");
    std::fs::create_dir_all(&nm).unwrap();
    std::fs::write(nm.join(".modules.yaml"), "{\n  \"layoutVersion\": 5,\n  \"nodeLinker\": \"hoisted\",\n  \"x\": 1\n}\n").unwrap();
    let (ok, out) = l.run(&["spawn", "h", l.wt.to_str().unwrap(), ".router/briefs/b.md", "opus"]);
    assert!(ok, "{out}");
    let h = bg_argv(&l.state, "h");
    let allow = allowed(&h);
    let verbs = ["install", "i", "add", "remove", "rm", "update", "up"];
    for v in ["install", "add"] {
        assert!(!allow.iter().any(|x| x.starts_with(&format!("Bash(pnpm {v}"))), "pnpm {v} still granted over a hoisted install: {allow:?}");
    }
    assert!(allow.contains(&"Bash(pnpm run *)".to_string()));
    let deny = denied(&h);
    for v in verbs {
        for p in bash_pairs([format!("pnpm {v}").as_str()]) {
            assert!(deny.contains(&p), "{p} not denied over a hoisted install: {deny:?}");
        }
    }
    assert!(nm.join(".modules.yaml").exists(), "the launcher touched the warm install");
    assert!(h.last().unwrap().contains("app-install"), "the prompt does not name the pnpm rule's exception");
}

/// Integration: the wrapper runs a granted entry from its worker's own app worktree - in the entry's dir, the
/// linker pin dropped, pnpm's pre-run install off, inside the box's profile - and logs one line; it refuses the
/// router or main checkout, a dir in no registered worktree, a worktree with no worker run, an id the run was
/// not granted, extra arguments, a missing app install and a worktree whose .git no longer links.
#[test]
fn the_wrapper_runs_only_a_granted_entry_from_its_workers_own_worktree_and_logs_it() {
    let l = launcher();
    l.except_shims();
    std::fs::create_dir_all(l.wt.join("app/node_modules")).unwrap();
    l.commit_list(&format!("{E2E}{INSTALL}"));
    let (ok, out) = l.run(&["spawn", "a", l.wt.to_str().unwrap(), ".router/briefs/b.md", "opus"]);
    assert!(ok, "{out}");
    let rd = run_dir(&l, "a");

    let (ok, out) = l.except(&l.wt.join("app"), &["app-e2e"]);
    assert!(ok, "{out}");
    let rec = std::fs::read_to_string(l.state.join("pnpm-calls")).unwrap();
    let app = l.wt.join("app");
    assert!(rec.contains(&format!("pwd={} args=e2e", app.display())), "{rec}");
    assert!(rec.contains("pnpm_config_verify_deps_before_run=false") && rec.contains("KEEL_BOXED=1"), "{rec}");
    assert!(!rec.contains("pnpm_config_node_linker"), "the isolated-linker pin reached the command: {rec}");
    let prof = std::fs::read_to_string(l.state.join("profile")).unwrap();
    assert!(prof.contains("(deny default)") && prof.contains(&format!("(subpath \"{}\")", l.wt.display())), "{prof}");
    let log = std::fs::read_to_string(rd.join("exceptions.log")).unwrap();
    assert_eq!(log.lines().count(), 1, "{log}");
    assert!(log.contains("worker=a id=app-e2e exit=0"), "{log}");

    // the command's exit is the wrapper's, and logged
    let o = common::cmd("sh")
        .arg(l.wrapper())
        .arg("app-e2e")
        .current_dir(&l.wt)
        .env("PATH", common::path_with(l.state.join("bin")))
        .env("STUB_STATE", &l.state)
        .env("PNPM_EXIT", "3")
        .output()
        .unwrap();
    assert_eq!(o.status.code(), Some(3));
    assert!(std::fs::read_to_string(rd.join("exceptions.log")).unwrap().contains("worker=a id=app-e2e exit=3"));

    let outside = tempfile::tempdir().unwrap();
    for (cwd, args, why) in [
        (l.main.clone(), vec!["app-e2e"], "router or main checkout"),
        (outside.path().to_path_buf(), vec!["app-e2e"], "no registered worktree"),
        (l.wt2.clone(), vec!["app-e2e"], "no worker run"),
        (l.wt.clone(), vec!["app-lint"], "not granted"),
        (l.wt.clone(), vec!["app-e2e", "x"], "usage"),
        (l.wt.clone(), vec![], "usage"),
    ] {
        let (ok, out) = l.except(&cwd, &args);
        assert!(!ok && out.contains(why), "{cwd:?} {args:?} not refused for {why}: {out}");
    }
    std::fs::remove_dir_all(l.wt.join("app/node_modules")).unwrap();
    let (ok, out) = l.except(&l.wt, &["app-e2e"]);
    assert!(!ok && out.contains("no app install"), "{out}");
    let (ok, out) = l.except(&l.wt, &["app-install"]);
    assert!(ok, "the install runs without an install: {out}");
    assert!(std::fs::read_to_string(l.state.join("profile")).unwrap().contains("(allow network-outbound)"));
    let link = std::fs::read_to_string(l.wt.join(".git")).unwrap();
    std::fs::write(l.wt.join(".git"), "gitdir: /elsewhere\n").unwrap();
    let (ok, out) = l.except(&l.wt, &["app-install"]);
    assert!(!ok && out.contains("does not link"), "{out}");
    std::fs::write(l.wt.join(".git"), link).unwrap();
    assert_eq!(std::fs::read_to_string(rd.join("exceptions.log")).unwrap().lines().count(), 3, "refusals are not runs");
}
