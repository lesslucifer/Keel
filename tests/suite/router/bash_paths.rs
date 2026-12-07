//! The path extraction of the worker file guard's Bash check (E-SANDBOXCLEAN.W1): `scripts/router-bash-paths.jq`
//! reads a command's text and says which word names a protected path. Run on its own, as the guard runs it.
compiled!();

use super::*;

/// What the program prints for one input object.
fn output(input: &serde_json::Value) -> serde_json::Value {
    let mut c = common::cmd("jq");
    c.args(["-c", "-f"]).arg(root().join("scripts/router-bash-paths.jq")).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = c.spawn().unwrap();
    std::io::Write::write_all(child.stdin.as_mut().unwrap(), input.to_string().as_bytes()).unwrap();
    let o = child.wait_with_output().unwrap();
    assert!(o.status.success(), "jq failed on {input}: {}", String::from_utf8_lossy(&o.stderr));
    serde_json::from_slice(&o.stdout).unwrap()
}

/// What the program prints for `command` run in `cwd`: {paths, deny}. Home is /Users/u, the shared git dir /m/.git.
fn read(command: &str, cwd: &str) -> serde_json::Value {
    output(&serde_json::json!({
        "command": command, "cwd": cwd, "home": "/Users/u", "gitdir": "/m/.git",
        "protected": [
            {"path": "/Users/u/.ssh", "why": "ssh"},
            {"path": "/Users/u/.netrc", "why": "netrc"},
            {"path": "/m/.router", "why": "router"},
            {"path": "/w/wt/.git", "why": "wtgit"},
        ]
    }))
}

fn denied(command: &str) -> Option<String> {
    read(command, "/w/wt")["deny"].as_str().map(str::to_string)
}

fn paths(command: &str, cwd: &str) -> Vec<String> {
    read(command, cwd)["paths"].as_array().unwrap().iter().map(|p| p.as_str().unwrap().to_string()).collect()
}

/// Every word is opened and made absolute: `~`, $HOME and ${HOME}, quotes and backslashes dropped, NAME=value
/// assignments of the same text, relative words against the cwd, `..` folded, a `cd` moving the later words,
/// the case folded, and macOS's /private spellings folded to the plain ones.
#[test]
fn the_words_of_a_command_are_opened_and_made_absolute() {
    let has = |cmd: &str, cwd: &str, want: &str| {
        let p = paths(cmd, cwd);
        assert!(p.iter().any(|x| x == want), "{cmd:?} in {cwd}: want {want} in {p:?}");
    };
    has("cat ~/.ssh/id", "/w/wt", "/users/u/.ssh/id");
    has("cat $HOME/.netrc", "/w/wt", "/users/u/.netrc");
    has("cat ${HOME}/.netrc", "/w/wt", "/users/u/.netrc");
    has("cat \"$HOME\"/.net\"rc\"", "/w/wt", "/users/u/.netrc");
    has("cat '~'/x ~/y", "/w/wt", "/users/u/y");
    has("cat .s\\sh/id", "/users/u", "/users/u/.ssh/id");
    has("cat a/../b/./c", "/w/wt", "/w/wt/b/c");
    has("cat ../x", "/w/wt", "/w/x");
    has("d=~/.ssh; cat $d/id", "/w/wt", "/users/u/.ssh/id");
    has("a=/x b=$a/y; cat $b", "/w/wt", "/x/y");
    has("cd /m && cat .git/config", "/w/wt", "/m/.git/config");
    has("pushd sub; cat f", "/w/wt", "/w/wt/sub/f");
    has("cat /M/.GIT/CONFIG", "/w/wt", "/m/.git/config");
    has("cat /private/var/folders/x", "/w/wt", "/var/folders/x");
    has("cat --file=/etc/x", "/w/wt", "/etc/x");
    has("scp host:~/f g", "/w/wt", "/users/u/f");
    has("cat a;cat b|cat c", "/w/wt", "/w/wt/c");
}

/// The words that name a protected path, under every spelling the sh text can give them, are denied with the
/// path's reason; a glob that could match one is denied too.
#[test]
fn a_word_that_is_or_lies_under_a_protected_path_is_denied() {
    for (cmd, why) in [
        ("cat ~/.ssh/id_ed25519", "ssh"),
        ("ls ~/.ssh", "ssh"),
        ("cat $HOME/.netrc", "netrc"),
        ("head ../../m/.router/keys/approve.key", "router"),
        ("printf x > .git/hooks/pre-commit", "wtgit"),
        ("cat /m/.git/hooks/pre-commit", "git dir"),
        ("cat /m/.git/config", "git dir"),
        ("cat /m/.git/keel-hooks/pre-commit", "git dir"),
        ("cat /m/.git/worktrees/wt/commondir", "git dir"),
        ("cat /M/.GIT/CONFIG", "git dir"),
        ("d=~/.s\"s\"h; cat $d/id", "ssh"),
        ("cd ~/.ssh && cat id", "ssh"),
        ("cd /m/.git; cat hooks/x", "git dir"),
        ("cat ~/.ss*/id*", "can match"),
        ("cat ~/.s[s]h/id", "can match"),
        ("cat ~/.ss?/id", "can match"),
        ("cat /*/u/.netrc", "can match"),
    ] {
        let r = denied(cmd).unwrap_or_else(|| panic!("{cmd:?} was not denied"));
        assert!(r.contains(why) || (why == "git dir" && r.contains("shared git dir")), "{cmd:?}: {r}");
    }
}

/// The ordinary work names no protected path: it is read, and passes.
#[test]
fn ordinary_work_names_no_protected_path() {
    for cmd in [
        "cargo test",
        "cargo test -- --nocapture some_test",
        "pnpm --dir app test",
        "pnpm -C app design --since epic/E-X",
        "git status",
        "git log --oneline -6",
        "git rev-parse --show-toplevel",
        "git rev-parse --git-common-dir",
        "keel notes write cr",
        "node shots/run.ts",
        "cd app && node shots/run.ts",
        "ls .gitignore .github",
        "cat ../README.md",
        "grep -rn sandbox scripts/ docs/",
        "scripts/router-scratch.sh new",
        "echo hello > out.txt",
    ] {
        assert_eq!(denied(cmd), None, "{cmd:?}");
    }
}

/// One form the text check catches on purpose: the git dir asked of git inside a command substitution. The forms
/// it cannot see are the decision's known limits, pinned here so a change to them is deliberate.
#[test]
fn the_git_dir_asked_of_git_is_denied_and_the_run_time_forms_are_the_known_limits() {
    for cmd in [
        "cp a \"$(git rev-parse --git-common-dir)/config\"",
        "cp a `git rev-parse --absolute-git-dir`/hooks/x",
        "echo x > $(git rev-parse --git-dir)/hooks/pre-commit",
    ] {
        let r = denied(cmd).unwrap_or_else(|| panic!("{cmd:?} was not denied"));
        assert!(r.contains("command substitution"), "{cmd:?}: {r}");
    }
    // known limits (DEC-104): a path built at run time, and a word that only contains a protected directory
    for cmd in ["cat \"$(echo ~)/.ssh/id\"", "cat $(printf %s /Users/u)/.ssh/id", "cat ~/.s{s,x}h/id", "grep -r secret ~", "find ~ -name id_rsa"] {
        assert_eq!(denied(cmd), None, "{cmd:?}: a known limit now denied; update DEC-104");
    }
    // the limits E-SANDBOXCLEAN.W2 wrote down: ~+, $PWD and $OLDPWD are not opened, and zsh's own forms are not read
    for cmd in ["cat ~+/.ssh/id", "cat $PWD/../.ssh/id", "cat $OLDPWD/.ssh/id", "cat ~/.(ssh|x)/id", "cat ~/.[[=s=]]sh/id", "cat ~/.[[.s.]]sh/id"] {
        assert_eq!(denied(cmd), None, "{cmd:?}: a known limit now denied; update DEC-104");
    }
}

/// E-SANDBOXCLEAN.W2 (the W1 review's finding): a `cd` or `pushd` into a glob that can reach a protected path is
/// denied, whether or not a later word is read through it - `cd ~/.s*; cat id_ed25519` names no literal `.ssh` - and
/// a later relative word is judged on the path it lands on. A glob that cannot reach a protected path still passes.
#[test]
fn a_cd_or_pushd_into_a_glob_that_can_reach_a_protected_path_is_denied() {
    for cmd in [
        "cd ~/.s*; cat id_ed25519",
        "cd ~/.ss?; cat id",
        "pushd ~/.ss*; cat id",
        "cd ~; cd .ss*; cat id",
        "cd -P ~/.s*; cat id",
        "cd -- ~/.s*; cat id",
        "cd ~/.s*/id*",
        "pushd ~; pushd .s*; cat id",
    ] {
        let r = denied(cmd).unwrap_or_else(|| panic!("{cmd:?} was not denied"));
        assert!(r.contains("can match"), "{cmd:?}: {r}");
    }
    for cmd in ["cd src/*; ls", "cd target/deb*", "pushd src/*; ls", "cd app && node shots/run.ts"] {
        assert_eq!(denied(cmd), None, "{cmd:?}");
    }
}

/// Review round 1 of E-SANDBOXCLEAN.W1: a `cd` with no directory (bare, before `;` or `&&`, or only options), `cd -`,
/// and `cd -P dir` / `cd -- dir` each move the later relative words to the right place: home for the first kinds,
/// the named directory for the last two.
#[test]
fn a_cd_with_no_directory_or_with_options_moves_the_later_words_to_the_right_place() {
    for cmd in [
        "cd && cat .ssh/id",
        "cd; cat .ssh/id",
        "cd - && cat .ssh/id",
        "cd -P && cat .ssh/id",
        "cd -P ~ && cat .ssh/id",
        "cd -- ~; cat .ssh/id",
        "(cd) && cat .ssh/id",
        "cd\ncat .ssh/id",
    ] {
        let r = denied(cmd).unwrap_or_else(|| panic!("{cmd:?} was not denied"));
        assert!(r.contains("ssh"), "{cmd:?}: {r}");
    }
    assert!(paths("cd -P /m && cat x", "/w/wt").contains(&"/m/x".to_string()));
    assert!(paths("cd -- sub; cat x", "/w/wt").contains(&"/w/wt/sub/x".to_string()));
    assert_eq!(denied("cd app && node shots/run.ts"), None);
    assert_eq!(denied("cdrom -x; cat .ssh/id"), None, "a word that only starts with cd is no cd");
}

/// Review round 1: a glob class negated with `!` or `^` matches what it says, so it can match a protected name; and a
/// `~name` that is the home's own owner is the home.
#[test]
fn a_negated_glob_class_and_the_owners_own_tilde_name_are_read() {
    for cmd in ["cat ~/.[!x]sh/id", "cat ~/.[^x]sh/id", "cat ~/.[a-z]sh/id", "cat ~/.[!a]sh/id", "cat ~u/.ssh/id", "cat ~u/.s*/id"] {
        assert!(denied(cmd).is_some(), "{cmd:?} was not denied");
    }
    // a class that excludes the protected letter, and another user's home, name nothing protected
    for cmd in ["cat ~/.[!s]sh/id", "cat ~/.[^s]sh/id", "cat ~other/.ssh/id", "cat ~/x[!a]y"] {
        assert_eq!(denied(cmd), None, "{cmd:?}");
    }
}

/// Review round 2: macOS reads `~NAME` for any case of the owner's name, and a POSIX class (`[[:alpha:]]`) holds
/// colons the word splitter would cut: both are read, so neither names a protected path unseen.
#[test]
fn the_owners_tilde_name_in_any_case_and_posix_classes_are_read() {
    for cmd in ["cat ~U/.ssh/id", "cat ~u/.ssh/id", "cat ~U/.s*/id"] {
        assert!(denied(cmd).is_some(), "{cmd:?} was not denied");
    }
    for cmd in [
        "cat ~/.s[[:alpha:]]h/id",
        "cat ~/.s[[:lower:]]h/id",
        "cat ~/.s[[:alnum:]]h/id",
        "cat ~/.s[![:digit:]]h/id",
        "cat ~/.s[^[:digit:]]h/id",
        "cat ~/.s[[:alnum:][:punct:]]h/id",
    ] {
        let r = denied(cmd);
        assert!(r.is_some_and(|r| r.contains("can match")), "{cmd:?} was not denied as a pattern");
    }
    for cmd in ["cat ~/.s[[:digit:]]h/id", "cat ~/.s[[:upper:]]h/id", "cat ~/.s[[:space:]]h/id", "scp host:~/f g"] {
        assert_eq!(denied(cmd), None, "{cmd:?}");
    }
}

/// Epic review round 1 (the `..` bypass): a glob word's `.` and `..` components are folded before the glob is
/// compared, as a plain word's are, so `../*/.router` from a worktree beside the main checkout is a hit, and a
/// climb above the root lands where the shell lands. A glob that reaches nothing protected still passes.
#[test]
fn a_glob_words_dot_and_dot_dot_components_are_folded_before_it_is_matched() {
    let input = |command: &str| {
        serde_json::json!({
            "command": command, "cwd": "/Users/u/proj/misc/Keel-E-SANDBOXCLEAN", "home": "/Users/u",
            "gitdir": "/Users/u/proj/misc/Keel/.git",
            "protected": [
                {"path": "/Users/u/.ssh", "why": "ssh"},
                {"path": "/Users/u/proj/misc/Keel/.router", "why": "router"},
            ]
        })
    };
    for (cmd, why) in [
        ("cat ../*/.router/keys/x", "router"),
        ("ls ../*/.router", "router"),
        ("cat ../Keel*/.router/keys/x", "router"),
        ("cat ../../../../../../Users/*/.ssh/id_rsa", "ssh"),
        ("cat ./../*/.router/keys/x", "router"),
        ("cat ../*/../*/.router/keys/x", "router"),
        ("printf x > ../*/.router/f", "router"),
    ] {
        let r = output(&input(cmd))["deny"].as_str().map(str::to_string).unwrap_or_else(|| panic!("{cmd:?} was not denied"));
        assert!(r.contains("can match") && r.contains(why), "{cmd:?}: {r}");
    }
    for cmd in ["cat ../*/.gitignore", "cat ../*/.ssh.old", "cd src/*; ls", "cargo test"] {
        assert_eq!(output(&input(cmd))["deny"], serde_json::Value::Null, "{cmd:?}");
    }
}

/// Epic review round 2 (the important): a glob component that can be the parent step is read as one, so `.?`, `.*`,
/// `.[.]` and `[.][.]`, which a shell may expand to `..`, reach the sibling like a literal `..` does.
#[test]
fn a_glob_component_that_can_expand_to_dot_dot_is_folded_as_the_parent_step() {
    let input = |command: &str| {
        serde_json::json!({
            "command": command, "cwd": "/Users/u/proj/misc/Keel-E-SANDBOXCLEAN", "home": "/Users/u",
            "gitdir": "/Users/u/proj/misc/Keel/.git",
            "protected": [
                {"path": "/Users/u/.ssh", "why": "ssh"},
                {"path": "/Users/u/proj/misc/Keel/.router", "why": "router"},
            ]
        })
    };
    for (cmd, why) in [
        ("cat .?/*/.router/keys/x", "router"),
        ("cat .[.]/*/.router/x", "router"),
        ("cat [.][.]/*/.router/x", "router"),
        ("cat .*/*/.router/x", "router"),
        ("cat .?/.?/.?/.?/.?/.?/Users/*/.ssh/id_rsa", "ssh"),
        ("echo x > .?/*/.router/f", "router"),
    ] {
        let r = output(&input(cmd))["deny"].as_str().map(str::to_string).unwrap_or_else(|| panic!("{cmd:?} was not denied"));
        assert!(r.contains("can match") && r.contains(why), "{cmd:?}: {r}");
    }
    for cmd in ["cat .?/README", "ls .*", "cat src/*.rs", "cd src/*; ls", "cargo test", "ls ../*/.gitignore"] {
        assert_eq!(output(&input(cmd))["deny"], serde_json::Value::Null, "{cmd:?}");
    }
}
