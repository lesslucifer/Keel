//! E-APPBUNDLE.W4: the router scripts find their project through git from the working directory, so a test that runs
//! one without a working directory of its own would reach whatever repository the test run sits in - the real
//! checkout's `.router/` store. These two tests hold the line: no script resolves its project from its own folder,
//! and no test source spawns a router script or `keel router` without a `current_dir`.
compiled!();

use super::*;

/// A script of a Keel folder that sits inside a repository, run with a working directory outside any checkout, refuses
/// and creates nothing in that repository: the folder a script lives in is never where its project is looked for.
#[test]
fn a_script_run_outside_a_checkout_refuses_and_never_falls_back_to_the_repository_holding_its_folder() {
    let d = TempDir::new().unwrap();
    let base = d.path().canonicalize().unwrap();
    let repo = base.join("repo");
    std::fs::create_dir_all(&repo).unwrap();
    git(&repo, &["init", "-q", "-b", "main"]);
    let k = repo.join("keel-folder");
    keel_folder(&k);
    let outside = base.join("outside");
    std::fs::create_dir_all(&outside).unwrap();
    let home = base.join("home");
    std::fs::create_dir_all(&home).unwrap();
    for (script, args) in [
        ("router-app.sh", vec!["show", "items"]),
        ("router-app.sh", vec!["start", "r1"]),
        ("router-inbox.sh", vec!["status"]),
        ("router-watch.sh", vec!["signed", "abc1234"]),
        ("router-worker.sh", vec!["status"]),
        ("router-worker.sh", vec!["watchdog", "facts", "r1"]),
        ("router-except.sh", vec!["list"]),
    ] {
        let o = common::cmd("sh")
            .arg(k.join("scripts").join(script))
            .args(&args)
            .current_dir(&outside)
            .env("HOME", &home)
            .env("GIT_CEILING_DIRECTORIES", &base)
            .env_remove("ROUTER_INBOX_DIR")
            .output()
            .unwrap();
        let said = format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr));
        // the watchdog's facts never fail by design: they print the reason instead
        let is_facts = args.first() == Some(&"watchdog");
        assert!(is_facts || !o.status.success(), "{script} {args:?} ran outside any checkout: {said}");
        assert!(said.contains("not inside a git checkout"), "{script} {args:?}: {said}");
        assert!(!repo.join(".router").exists(), "{script} {args:?} wrote into the repository holding its folder");
    }
}

/// Every statement of every test source that runs a router script or `keel router` names the working directory it runs
/// in: an inherited one is the real checkout, whose `.router/` store a script would then write.
#[test]
fn no_test_spawns_a_router_script_or_keel_router_without_a_working_directory() {
    fn sources(dir: &Path, out: &mut Vec<PathBuf>) {
        for e in std::fs::read_dir(dir).unwrap() {
            let p = e.unwrap().path();
            if p.is_dir() {
                sources(&p, out);
            } else if p.extension().is_some_and(|x| x == "rs") {
                out.push(p);
            }
        }
    }
    // the scripts that find a project, and the way a test names one
    let scripts = ["router-app.sh", "router-inbox.sh", "router-watch.sh", "router-worker.sh", "router-except.sh", "notify-owner.py"];
    let mut files = Vec::new();
    sources(&root().join("tests/suite"), &mut files);
    let mut bad = Vec::new();
    for f in files {
        if f.ends_with("router/isolation.rs") {
            continue;
        }
        let text = std::fs::read_to_string(&f).unwrap();
        for stmt in text.split(';') {
            let spawns = stmt.contains("cmd(") || stmt.contains("Command::new");
            let runs = stmt.contains(".output()") || stmt.contains(".spawn()") || stmt.contains(".status()");
            let names_script = scripts.iter().any(|s| stmt.contains(&format!("scripts/{s}\"")) || stmt.contains(&format!("{s}\"")))
                && !stmt.contains("read_to_string")
                && !stmt.contains("fs::copy")
                && !stmt.contains("fs::write");
            // a python driver imports notify-owner.py as a module: it runs no repository code
            let imports = stmt.contains("cmd(\"python3\")");
            let keel_router =
                stmt.contains("\"router\", \"worker\"") || stmt.contains("[\"router\", ") || stmt.contains("wrapper()") || stmt.contains(".wrapper(");
            if spawns && runs && !imports && (names_script || keel_router) && !stmt.contains("current_dir") && !stmt.contains("cmd_at(") {
                bad.push(format!("{}: {}", f.display(), stmt.trim().lines().next().unwrap_or("")));
            }
        }
    }
    assert!(bad.is_empty(), "spawned with no current_dir:\n{}", bad.join("\n"));
}
