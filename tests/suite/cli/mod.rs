compiled!();

mod check_cache;
mod commit_rules;
mod git_env;
mod hooks;
mod surface;
mod worktree_copy;

use std::path::Path;
use std::process::Output;
use tempfile::TempDir;

use crate::common;
use common::cmd;

fn path_with_keel() -> String {
    let bin = Path::new(env!("CARGO_BIN_EXE_keel")).parent().unwrap().to_owned();
    common::path_with(bin)
}

fn run(prog: &str, d: &Path, a: &[&str]) -> Output {
    cmd(prog).args(a).current_dir(d).env("PATH", path_with_keel()).output().unwrap()
}

fn git(d: &Path, a: &[&str]) {
    assert!(run("git", d, a).status.success(), "git {a:?}");
}

fn keel(d: &Path, a: &[&str]) -> Output {
    run(env!("CARGO_BIN_EXE_keel"), d, a)
}

fn text(o: &Output) -> String {
    format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr))
}

fn repo(with_config: bool) -> TempDir {
    let d = TempDir::new().unwrap();
    let p = d.path();
    git(p, &["init", "-q", "-b", "main"]);
    git(p, &["config", "user.email", "t@t"]);
    git(p, &["config", "user.name", "t"]);
    if with_config {
        std::fs::create_dir(p.join(".keel")).unwrap();
        // the test command appends a line to runs.log so we can count real runs
        std::fs::write(
            p.join(".keel/config.toml"),
            "[check]\nlint = \"true\"\ntest = \"echo x >> runs.log\"\n[branches]\nmain = \"main\"\n[docs]\nroot = \"docs/\"\n",
        )
        .unwrap();
        std::fs::write(p.join(".gitignore"), "runs.log\n").unwrap();
    }
    d
}

fn runs(p: &Path) -> usize {
    std::fs::read_to_string(p.join("runs.log")).unwrap().lines().count()
}

fn run_env(prog: &str, d: &Path, a: &[&str], envs: &[(&str, &str)], input: &str) -> Output {
    use std::io::Write;
    let mut c = cmd(prog);
    c.args(a).current_dir(d).env("PATH", path_with_keel()).envs(envs.iter().copied());
    let mut c = c.stdin(std::process::Stdio::piped()).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::piped()).spawn().unwrap();
    c.stdin.take().unwrap().write_all(input.as_bytes()).unwrap();
    c.wait_with_output().unwrap()
}

fn out(d: &Path, a: &[&str]) -> String {
    String::from_utf8(run("git", d, a).stdout).unwrap().trim().to_string()
}

// ── E-TESTOPT.W1: the tests run the real git ────────────────────────────────────────────────────

/// The inherited PATHs this machine can hand a test run: the session's, and each developer-tools git
/// first (a Mac with the Command Line Tools or Xcode selected, or both installed).
fn inherited_paths() -> Vec<String> {
    let inherited = common::inherited_path();
    let devs = ["/Library/Developer/CommandLineTools/usr/bin", "/Applications/Xcode.app/Contents/Developer/usr/bin"];
    let firsts = devs.iter().filter(|d| Path::new(d).join("git").is_file()).map(|d| format!("{d}:{inherited}"));
    std::iter::once(inherited.clone()).chain(firsts).collect()
}

/// `git <a>` exactly as a test child runs it: by name, on `path`.
fn git_on(path: &str, d: &Path, a: &[&str]) -> Output {
    cmd("git").args(a).current_dir(d).env("PATH", path).output().unwrap()
}

/// What a test child runs, on the test PATH built from each inherited PATH this machine can have: its
/// `git --exec-path` is the one the inherited PATH's git reports (that git's own installation, not
/// another's prefix a git started outside its install falls back to: round 1's blocker), a local push
/// runs that installation's receive-pack, stderr stays silent (no launcher cache error), and on macOS
/// the git found is never the xcrun launcher. The shared PATH, one with keel's directory first, and
/// one a test makes up all hold.
#[test]
fn a_test_child_runs_its_gits_own_installation_not_the_launcher() {
    let d = TempDir::new().unwrap();
    let keel_dir = Path::new(env!("CARGO_BIN_EXE_keel")).parent().unwrap();
    for inherited in inherited_paths() {
        let own = git_on(&inherited, d.path(), &["--exec-path"]);
        assert!(own.status.success(), "{}", text(&own));
        let own = String::from_utf8(own.stdout).unwrap();
        let shared = common::test_path_for(&inherited);
        let paths = [shared.clone(), common::test_path(&shared, Some(keel_dir)), common::test_path("/usr/bin:/bin", common::git_dir(&inherited).as_deref())];
        for path in paths {
            let o = git_on(&path, d.path(), &["--exec-path"]);
            let at = format!("inherited {inherited}\ntest PATH {path}");
            assert_eq!(String::from_utf8_lossy(&o.stdout), own, "{at}");
            assert!(o.status.success() && o.stderr.is_empty(), "{at}: {}", text(&o));
            if cfg!(target_os = "macos") {
                let found = cmd("sh").args(["-c", "command -v git"]).env("PATH", &path).output().unwrap();
                assert_ne!(String::from_utf8_lossy(&found.stdout).trim(), "/usr/bin/git", "the xcrun launcher on {path}");
            }
        }
        let r = TempDir::new().unwrap();
        let (bare, work) = (r.path().join("bare.git"), r.path().join("work"));
        for a in [vec!["init", "-q", "--bare", bare.to_str().unwrap()], vec!["init", "-q", work.to_str().unwrap()]] {
            assert!(git_on(&shared, r.path(), &a).status.success());
        }
        let commit = ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "c"];
        assert!(git_on(&shared, &work, &commit).status.success());
        let push = git_on(&shared, &work, &["push", "-q", bare.to_str().unwrap(), "HEAD:refs/heads/main"]);
        assert!(push.status.success() && push.stderr.is_empty(), "inherited {inherited}: {}", text(&push));
    }
}

/// E-WTCOPY.W1: a PATH `cp` shim in `dir`. "vscode" refuses any copy whose source is or holds a
/// `.vscode` path (a sandbox that will not create one); "none" refuses every recursive copy (no
/// copy-on-write at all); "gnu" acts as GNU cp with no reflink; "real" passes every call. Anything else goes to the real cp.
pub(crate) fn cp_shim(dir: &Path, kind: &str) -> String {
    std::fs::create_dir_all(dir).unwrap();
    let real = String::from_utf8(cmd("sh").args(["-c", "command -v cp"]).output().unwrap().stdout).unwrap();
    let test = match kind {
        "vscode" => "for a in \"$@\"; do case \"$a\" in */.vscode|*/.vscode/*) exit 1;; -*) ;; *) [ ! -d \"$a\" ] || [ -z \"$(find \"$a\" -name .vscode | head -n 1)\" ] || exit 1;; esac; done",
        // GNU coreutils on a file system with no reflink: --reflink=always fails, and -c is
        // --preserve=context, so `cp -c -pR` makes a full deep copy (epic review round 1).
        "gnu" => "for a in \"$@\"; do case \"$a\" in --reflink=always) exit 1;; esac; done; for a in \"$@\"; do shift; [ \"$a\" = -c ] || set -- \"$@\" \"$a\"; done",
        "real" => ":",
        _ => "for a in \"$@\"; do case \"$a\" in -*R*) exit 1;; esac; done",
    };
    if kind == "gnu" {
        let u = dir.join("uname");
        std::fs::write(
            &u,
            "#!/bin/sh
echo Linux
",
        )
        .unwrap();
        std::fs::set_permissions(&u, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
    }
    let p = dir.join("cp");
    std::fs::write(&p, format!("#!/bin/sh\n{test}\nexec {} \"$@\"\n", real.trim())).unwrap();
    std::fs::set_permissions(&p, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
    common::path_with(dir)
}

/// The files under `d` (relative, sorted) with their bytes and mtimes, directories excluded.
pub(crate) fn files_of(d: &Path) -> Vec<(String, Vec<u8>, std::time::SystemTime)> {
    fn walk(root: &Path, d: &Path, out: &mut Vec<(String, Vec<u8>, std::time::SystemTime)>) {
        for e in std::fs::read_dir(d).unwrap() {
            let p = e.unwrap().path();
            if p.is_dir() {
                walk(root, &p, out);
            } else {
                let m = std::fs::metadata(&p).unwrap().modified().unwrap();
                out.push((p.strip_prefix(root).unwrap().to_string_lossy().into_owned(), std::fs::read(&p).unwrap(), m));
            }
        }
    }
    let mut out = vec![];
    walk(d, d, &mut out);
    out.sort_by(|a, b| a.0.cmp(&b.0));
    out
}
