//! The Keel folder (E-APPBUNDLE.W1): `keel bundle write`, `keel link`, `keel guide`, and the git
//! hook shim that calls the link before PATH.

compiled!();

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::process::Output;
use tempfile::TempDir;

use crate::common;

fn keel(dir: &Path, args: &[&str]) -> Output {
    common::cmd(env!("CARGO_BIN_EXE_keel")).args(args).current_dir(dir).output().unwrap()
}

fn text(o: &Output) -> String {
    format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr))
}

/// path -> bytes, "<dir>" or the link's target; `.git` excluded.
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
            out.insert(rel, std::fs::read_to_string(&p).unwrap_or_default());
        }
    }
}

fn snapshot(p: &Path) -> BTreeMap<String, String> {
    let mut m = BTreeMap::new();
    tree(p, p, &mut m);
    m
}

fn repo_file(rel: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join(rel)
}

fn write_bundle(d: &Path) -> PathBuf {
    let bundle = d.join("keel");
    let o = keel(d, &["bundle", "write", bundle.to_str().unwrap()]);
    assert!(o.status.success(), "{}", text(&o));
    bundle
}

#[test]
fn bundle_write_writes_the_embedded_tree_and_reruns_unchanged() {
    let d = TempDir::new().unwrap();
    let bundle = write_bundle(d.path());
    assert_eq!(std::fs::read(bundle.join("bin/keel")).unwrap(), std::fs::read(env!("CARGO_BIN_EXE_keel")).unwrap(), "bin/keel is the running binary");

    // Every skill the program embeds, byte for byte.
    let mut skills = 0;
    let mut stack = vec![repo_file("skills")];
    while let Some(dir) = stack.pop() {
        for e in std::fs::read_dir(&dir).unwrap() {
            let p = e.unwrap().path();
            if p.is_dir() {
                stack.push(p);
                continue;
            }
            let rel = p.strip_prefix(repo_file("skills")).unwrap();
            assert_eq!(std::fs::read(&p).unwrap(), std::fs::read(bundle.join("plugin/skills").join(rel)).unwrap(), "skill {rel:?}");
            skills += 1;
        }
    }
    assert_eq!(skills, 17, "Keel embeds 17 skill files");

    // E-APPBUNDLE.W5 review H2: the personas are in settings/agents.json only; a plugin agent would give the router
    // persona (`keel claude --agent keel:router`) with no router settings and no guard.
    assert!(!bundle.join("plugin/agents").exists(), "the plugin carries no agents");
    let agents: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(bundle.join("settings/agents.json")).unwrap()).unwrap();
    for (name, file) in [("router", "templates/agents/router.md"), ("worker", "templates/agents/worker.md")] {
        let persona = std::fs::read_to_string(repo_file(file)).unwrap();
        let body = persona.split_once("\n---\n").unwrap().1.trim();
        assert_eq!(agents[name]["prompt"].as_str().unwrap().trim(), body, "{name}'s persona is the file's body");
    }
    for name in ["router-app.sh", "router-guard.jq", "router-worker.sh", "notify-owner.py"] {
        assert_eq!(std::fs::read(repo_file(&format!("scripts/{name}"))).unwrap(), std::fs::read(bundle.join("scripts").join(name)).unwrap(), "script {name}");
    }
    assert_eq!(std::fs::read(repo_file("templates/router-settings.json")).unwrap(), std::fs::read(bundle.join("settings/router.json")).unwrap());
    assert_eq!(std::fs::read(repo_file("templates/worker-settings.json")).unwrap(), std::fs::read(bundle.join("settings/worker.json")).unwrap());
    for must in ["keel.md", "plugin/.claude-plugin/plugin.json", "plugin/hooks/hooks.json", "plugin/hooks/verify-doc-post.sh", "settings/router.json"] {
        assert!(bundle.join(must).is_file(), "the bundle misses {must}");
    }

    // The manifest names every skill and every other file but itself, one shasum line each.
    let manifest = std::fs::read_to_string(bundle.join("manifest.txt")).unwrap();
    let lines: Vec<&str> = manifest.lines().collect();
    let files = snapshot(&bundle).into_iter().filter(|(k, v)| k != "manifest.txt" && v != "<dir>").count();
    assert_eq!(lines.len(), files, "one manifest line per file: {manifest}");
    for skill in ["keel-plan/SKILL.md", "keel-router/SKILL.md", "keel-write/references/example.html"] {
        assert!(lines.iter().any(|l| l.ends_with(&format!("  plugin/skills/{skill}"))), "the manifest misses {skill}: {manifest}");
    }
    assert!(lines.iter().all(|l| l.as_bytes().get(64..66) == Some(&b"  "[..])), "{manifest}");

    let before = snapshot(&bundle);
    let again = keel(d.path(), &["bundle", "write", bundle.to_str().unwrap()]);
    assert!(again.status.success(), "{}", text(&again));
    assert!(!text(&again).contains("created "), "a second run creates nothing: {}", text(&again));
    assert!(text(&again).contains("unchanged bin/keel"), "{}", text(&again));
    assert_eq!(before, snapshot(&bundle), "a second run changes nothing");
}

#[test]
fn link_points_the_fixed_paths_and_repairs_a_broken_one() {
    let d = TempDir::new().unwrap();
    let bundle = write_bundle(d.path());
    let home = d.path().join("home");
    let linked = || {
        let o = common::cmd(bundle.join("bin/keel")).arg("link").env("HOME", &home).output().unwrap();
        assert!(o.status.success(), "{}", text(&o));
        text(&o)
    };
    let first = linked();
    assert!(first.contains("linked"), "{first}");
    let bin = std::fs::read_link(home.join(".keel/bin/keel")).unwrap();
    let app = std::fs::read_link(home.join(".keel/app")).unwrap();
    assert_eq!(bin, bundle.join("bin/keel").canonicalize().unwrap());
    assert_eq!(app, bundle.canonicalize().unwrap());
    assert!(linked().contains("unchanged"), "the same links are left alone");
    assert_eq!(std::fs::read_link(home.join(".keel/bin/keel")).unwrap(), bin);

    // A link moved or broken by a moved app is repaired by the next run.
    std::fs::remove_file(home.join(".keel/bin/keel")).unwrap();
    std::os::unix::fs::symlink(d.path().join("gone/bin/keel"), home.join(".keel/bin/keel")).unwrap();
    std::fs::remove_file(home.join(".keel/app")).unwrap();
    std::os::unix::fs::symlink(d.path().join("elsewhere"), home.join(".keel/app")).unwrap();
    let repaired = linked();
    assert!(repaired.contains("linked"), "{repaired}");
    assert_eq!(std::fs::read_link(home.join(".keel/bin/keel")).unwrap(), bundle.join("bin/keel").canonicalize().unwrap());
    assert_eq!(std::fs::read_link(home.join(".keel/app")).unwrap(), bundle.canonicalize().unwrap());
}

#[test]
fn link_honours_keel_home() {
    let d = TempDir::new().unwrap();
    let bundle = write_bundle(d.path());
    let home = d.path().join("home");
    let o = common::cmd(env!("CARGO_BIN_EXE_keel")).arg("link").env("HOME", &home).env("KEEL_HOME", &bundle).output().unwrap();
    assert!(o.status.success(), "{}", text(&o));
    assert_eq!(std::fs::read_link(home.join(".keel/bin/keel")).unwrap(), bundle.join("bin/keel").canonicalize().unwrap(), "KEEL_HOME names the source folder");
    assert_eq!(std::fs::read_link(home.join(".keel/app")).unwrap(), bundle.canonicalize().unwrap());
}

#[test]
fn guide_prints_the_index_and_every_skill_path_in_it_exists() {
    let d = TempDir::new().unwrap();
    let o = keel(d.path(), &["guide"]);
    assert!(o.status.success(), "{}", text(&o));
    let guide = String::from_utf8(o.stdout).unwrap();
    assert_eq!(guide, std::fs::read_to_string(repo_file("templates/keel.md")).unwrap(), "guide prints the shipped index");
    assert!(guide.contains("keel verify-doc"), "the index reminds the session to check a doc");

    let bundle = write_bundle(d.path());
    let mut found = 0;
    for part in guide.split("~/.keel/app/plugin/skills/").skip(1) {
        let rel: String = part.chars().take_while(|c| c.is_ascii_alphanumeric() || ['/', '-', '_', '.'].contains(c)).collect();
        if rel.is_empty() {
            continue;
        }
        assert!(bundle.join("plugin/skills").join(&rel).is_file(), "the index names {rel}, which the bundle does not hold");
        found += 1;
    }
    assert_eq!(found, 6, "the index names all six Keel skills");
}

#[test]
fn the_git_hook_shim_calls_the_linked_keel_and_refuses_a_broken_link() {
    let d = TempDir::new().unwrap();
    let repo = d.path().join("repo");
    assert!(common::cmd("git").args(["init", "-q", "-b", "main"]).arg(&repo).status().unwrap().success());
    let installed = keel(&repo, &["hooks", "install"]);
    assert!(installed.status.success(), "{}", text(&installed));
    let shim = repo.join(".git/keel-hooks/pre-commit");
    let home = d.path().join("home");
    std::fs::create_dir_all(home.join(".keel/bin")).unwrap();
    let empty_path = d.path().join("bin");
    std::fs::create_dir_all(&empty_path).unwrap();
    let bare = format!("{}:/usr/bin:/bin", empty_path.display());
    let run = || common::cmd(&shim).env("HOME", &home).env("PATH", &bare).output().unwrap();

    // The link is broken: the hook refuses and says how to repair it, without falling through to PATH.
    std::os::unix::fs::symlink(d.path().join("moved/keel"), home.join(".keel/bin/keel")).unwrap();
    let broken = run();
    assert_eq!(broken.status.code(), Some(1), "{}", text(&broken));
    let err = String::from_utf8_lossy(&broken.stderr).into_owned();
    assert!(err.contains("is a broken link"), "{err}");
    assert!(err.contains("open the Keel app to repair it"), "{err}");

    // A working link is exec'd with the hook's own arguments - PATH never consulted.
    let log = d.path().join("argv.log");
    std::fs::remove_file(home.join(".keel/bin/keel")).unwrap();
    std::fs::write(
        home.join(".keel/bin/keel"),
        format!(
            "#!/bin/sh\nif [ \"$1\" = \"--version\" ]; then echo \"keel 9.9.9\"; echo \"Keel: merge-gate workflow CLI (not keel.so)\"; exit 0; fi\nprintf '%s\\n' \"$*\" >> '{}'\n",
            log.display()
        ),
    )
    .unwrap();
    std::fs::set_permissions(home.join(".keel/bin/keel"), std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
    let good = run();
    assert!(good.status.success(), "{}", text(&good));
    assert_eq!(std::fs::read_to_string(&log).unwrap_or_default(), "hook pre-commit\n");
}

#[test]
fn a_command_with_no_repository_does_not_need_one() {
    let d = TempDir::new().unwrap();
    let k = d.path().join("k");
    let kw = k.to_str().unwrap();
    let wrote = keel(d.path(), &["bundle", "write", kw]);
    assert!(wrote.status.success(), "{}", text(&wrote));
    let guide = keel(d.path(), &["guide"]);
    assert!(guide.status.success(), "{}", text(&guide));
    let link = common::cmd(env!("CARGO_BIN_EXE_keel")).arg("link").current_dir(d.path()).env("HOME", d.path().join("h")).env("KEEL_HOME", &k).output().unwrap();
    assert!(link.status.success(), "{}", text(&link));
    assert!(!d.path().join(".git").exists(), "no repository was created");
}

/// A Keel folder whose six tool scripts are recorders: each prints its own path, its arguments one per line in
/// brackets, its stdin and the working directory, and exits with the code in $FAKE_EXIT.
fn recorder_folder(k: &Path) {
    std::fs::create_dir_all(k.join("scripts")).unwrap();
    for f in ["router-worker.sh", "router-app.sh", "router-watch.sh", "router-inbox.sh", "notify-owner.py", "router-scratch.sh"] {
        let p = k.join("scripts").join(f);
        std::fs::write(
            &p,
            "#!/bin/sh\necho \"self=$0\"\nfor a in \"$@\"; do echo \"[$a]\"; done\necho \"cwd=$PWD\"\necho \"stdin=$(cat)\"\nexit ${FAKE_EXIT:-0}\n",
        )
        .unwrap();
        std::fs::set_permissions(&p, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
    }
}

/// `keel router <tool> <args>` (E-APPBUNDLE.W4) runs that tool's script from the Keel folder (`KEEL_HOME`) in the
/// working directory, with every argument as given (an empty one, one with spaces, an option that is keel's own
/// word), the caller's stdin, and the script's own exit code; each of the six tools reaches its own file.
#[test]
fn keel_router_runs_the_tools_script_from_the_keel_folder_with_its_arguments_untouched() {
    let d = TempDir::new().unwrap();
    let k = d.path().join("keel");
    recorder_folder(&k);
    let cwd = d.path().join("proj");
    std::fs::create_dir_all(&cwd).unwrap();
    let (k, cwd) = (k.canonicalize().unwrap(), cwd.canonicalize().unwrap());
    for (tool, file) in [
        ("worker", "router-worker.sh"),
        ("app", "router-app.sh"),
        ("watch", "router-watch.sh"),
        ("inbox", "router-inbox.sh"),
        ("notify", "notify-owner.py"),
        ("scratch", "router-scratch.sh"),
    ] {
        let o = common::cmd(env!("CARGO_BIN_EXE_keel"))
            .args(["router", tool, "a b", "", "--override", "x'y", "$HOME", "--help-not"])
            .current_dir(&cwd)
            .env("KEEL_HOME", &k)
            .env("FAKE_EXIT", "7")
            .output()
            .unwrap();
        let out = text(&o);
        assert_eq!(o.status.code(), Some(7), "{tool}: the script's exit code is keel's: {out}");
        assert_eq!(
            out,
            format!("self={}/scripts/{file}\n[a b]\n[]\n[--override]\n[x'y]\n[$HOME]\n[--help-not]\ncwd={}\nstdin=\n", k.display(), cwd.display()),
            "{tool}"
        );
    }
    // stdin passes through
    let mut c = common::cmd(env!("CARGO_BIN_EXE_keel"))
        .args(["router", "app", "put"])
        .current_dir(&cwd)
        .env("KEEL_HOME", &k)
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .spawn()
        .unwrap();
    std::io::Write::write_all(&mut c.stdin.take().unwrap(), b"the body").unwrap();
    let o = c.wait_with_output().unwrap();
    assert!(String::from_utf8_lossy(&o.stdout).contains("stdin=the body"), "{}", text(&o));
}

/// The script is of the folder the running keel belongs to: without `KEEL_HOME`, two levels above the binary
/// (`<folder>/bin/keel`), so a script is always the version of the keel that calls it. A tool that does not exist, none
/// at all and a folder with no script exit 2 with one line naming what to do.
#[test]
fn keel_router_finds_its_folder_from_the_binary_and_refuses_what_it_cannot_run() {
    let d = TempDir::new().unwrap();
    let k = d.path().join("keel");
    recorder_folder(&k);
    std::fs::create_dir_all(k.join("bin")).unwrap();
    std::fs::copy(env!("CARGO_BIN_EXE_keel"), k.join("bin/keel")).unwrap();
    let k = k.canonicalize().unwrap();
    let cwd = d.path().join("proj");
    std::fs::create_dir_all(&cwd).unwrap();
    let o = common::cmd(k.join("bin/keel")).args(["router", "worker", "status"]).current_dir(&cwd).env_remove("KEEL_HOME").output().unwrap();
    assert!(o.status.success() && text(&o).starts_with(&format!("self={}/scripts/router-worker.sh\n[status]\n", k.display())), "{}", text(&o));
    // another word, and none
    for args in [&["router", "nope", "x"][..], &["router"], &["router", "router-worker.sh"], &["router", "guard"]] {
        let o = common::cmd(k.join("bin/keel")).args(args).current_dir(&cwd).env_remove("KEEL_HOME").output().unwrap();
        let said = text(&o);
        assert_eq!(o.status.code(), Some(2), "{args:?}: {said}");
        assert_eq!(said.lines().count(), 1, "{args:?}: one line: {said}");
        assert!(said.contains("the tools are worker, app, watch, inbox, notify, scratch"), "{said}");
    }
    // a folder with no such script
    std::fs::remove_file(k.join("scripts/router-watch.sh")).unwrap();
    let o = common::cmd(k.join("bin/keel")).args(["router", "watch", "signed", "x"]).current_dir(&cwd).env_remove("KEEL_HOME").output().unwrap();
    let said = text(&o);
    assert_eq!(o.status.code(), Some(2), "{said}");
    assert!(said.contains("router-watch.sh does not exist: run keel bundle write, or open the Keel app"), "{said}");
    // it needs no repository and loads no policy: the working directory above is none
    assert!(!cwd.join(".git").exists());
}

/// Review finding 11: the router loads the plugin (`--plugin-dir`) and its own settings (`--settings`), so the doc check is
/// registered in the plugin alone; a second registration in the router's settings would run `verify-doc` twice at every
/// write and every stop, and block twice on a red doc.
#[test]
fn the_doc_check_is_registered_once_for_a_router_that_loads_the_plugin_and_the_router_settings() {
    let d = TempDir::new().unwrap();
    let bundle = write_bundle(d.path());
    let read = |rel: &str| -> serde_json::Value { serde_json::from_str(&std::fs::read_to_string(bundle.join(rel)).unwrap()).unwrap() };
    let (plugin, router) = (read("plugin/hooks/hooks.json"), read("settings/router.json"));
    for event in ["PostToolUse", "Stop"] {
        let doc_hooks = |v: &serde_json::Value| {
            v["hooks"][event].as_array().map_or(0, |groups| {
                groups.iter().flat_map(|g| g["hooks"].as_array().unwrap().iter()).filter(|h| h["command"].as_str().unwrap().contains("verify-doc")).count()
            })
        };
        assert_eq!((doc_hooks(&plugin), doc_hooks(&router)), (1, 0), "{event}: the plugin registers the doc check, the router settings do not");
    }
}

/// E-APPBUNDLE review round 1 (finding 4): `keel link` from a keel that is not in a Keel folder (cargo install puts one at
/// `~/.cargo/bin/keel`, so the folder two levels above it is `~/.cargo`) leaves a good `~/.keel/app` link where it is, says
/// why, and links nothing; a `KEEL_HOME` that lacks files is refused the same way.
#[test]
fn link_from_a_folder_that_is_not_a_whole_keel_folder_keeps_the_good_links() {
    let d = TempDir::new().unwrap();
    let bundle = write_bundle(d.path());
    let home = d.path().join("home");
    let link = |exe: &Path, keel_home: Option<&Path>| {
        let mut c = common::cmd(exe);
        c.arg("link").env("HOME", &home).env_remove("KEEL_HOME");
        if let Some(k) = keel_home {
            c.env("KEEL_HOME", k);
        }
        c.output().unwrap()
    };
    assert!(link(&bundle.join("bin/keel"), None).status.success());
    let (bin, app) = (std::fs::read_link(home.join(".keel/bin/keel")).unwrap(), std::fs::read_link(home.join(".keel/app")).unwrap());

    let cargo_bin = d.path().join(".cargo/bin");
    std::fs::create_dir_all(&cargo_bin).unwrap();
    std::fs::copy(bundle.join("bin/keel"), cargo_bin.join("keel")).unwrap();
    let o = link(&cargo_bin.join("keel"), None);
    assert_eq!(o.status.code(), Some(1), "{}", text(&o));
    let t = text(&o);
    assert!(t.contains("not a complete Keel folder") && t.contains("MISSING keel.md") && t.contains(" more)"), "{t}");
    assert_eq!(std::fs::read_link(home.join(".keel/bin/keel")).unwrap(), bin, "the keel link is kept");
    assert_eq!(std::fs::read_link(home.join(".keel/app")).unwrap(), app, "the app link is kept");

    let partial = d.path().join("partial");
    std::fs::create_dir_all(partial.join("bin")).unwrap();
    std::fs::copy(bundle.join("bin/keel"), partial.join("bin/keel")).unwrap();
    std::fs::remove_file(bundle.join("keel.md")).unwrap();
    for k in [&partial, &bundle] {
        let o = link(&bundle.join("bin/keel"), Some(k));
        assert_eq!(o.status.code(), Some(1), "{}", text(&o));
        assert!(text(&o).contains("not a complete Keel folder"), "{}", text(&o));
    }
    assert_eq!(std::fs::read_link(home.join(".keel/app")).unwrap(), app);
}

/// E-APPBUNDLE review round 1 (finding 5): the plugin's hook commands quote `${CLAUDE_PLUGIN_ROOT}`, so a Keel folder whose
/// path holds a space still finds its hook scripts. Each command runs through `sh -c` as Claude Code runs it.
#[test]
fn the_plugin_hook_commands_run_from_a_folder_whose_path_has_a_space() {
    let d = TempDir::new().unwrap();
    let dir = d.path().join("Keel App");
    let o = keel(d.path(), &["bundle", "write", dir.to_str().unwrap()]);
    assert!(o.status.success(), "{}", text(&o));
    let hooks: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(dir.join("plugin/hooks/hooks.json")).unwrap()).unwrap();
    let mut ran = 0;
    for (event, stdin) in [("PostToolUse", r#"{"tool_input":{"file_path":"x.txt"}}"#), ("Stop", "{}")] {
        let command = hooks["hooks"][event][0]["hooks"][0]["command"].as_str().unwrap();
        let mut p = common::cmd("sh")
            .args(["-c", command])
            .current_dir(d.path())
            .env("HOME", d.path().join("home"))
            .env("CLAUDE_PLUGIN_ROOT", dir.join("plugin"))
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .spawn()
            .unwrap();
        std::io::Write::write_all(&mut p.stdin.take().unwrap(), stdin.as_bytes()).unwrap();
        let o = p.wait_with_output().unwrap();
        assert!(o.status.success() && o.stderr.is_empty(), "{event} hook through a path with a space: {}", text(&o));
        ran += 1;
    }
    assert_eq!(ran, 2);
}
