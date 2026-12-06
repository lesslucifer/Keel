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

    for rel in ["plugin/agents/router.md", "plugin/agents/worker.md"] {
        assert_eq!(
            std::fs::read(repo_file(&format!(".claude/agents/{}", rel.trim_start_matches("plugin/agents/")))).unwrap(),
            std::fs::read(bundle.join(rel)).unwrap(),
            "{rel}"
        );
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
