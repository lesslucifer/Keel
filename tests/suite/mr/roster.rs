//! The roster: judged from the target, setup, and the removed github tier.

compiled!();

use super::*;

/// E-ROUTER3.W4 (R14 as filed): a session rewrites its checkout's `.mr-allowed`, the working
/// `.keel/mr-allowed` and `[check] test`, then runs `keel check` to sign as the owner. The target's
/// committed roster judges: nothing is signed, and a hand-written note is red naming that roster.
#[test]
fn a_session_that_rewrites_its_checkouts_roster_and_check_command_cannot_sign_as_the_owner() {
    let (d, k) = fixture();
    let p = d.path();
    let owner = std::fs::read_to_string(p.join(".keel/mr-allowed")).unwrap();
    git(p, &["switch", "-q", "epic/e"]);
    let cfg = std::fs::read_to_string(p.join(".keel/config.toml")).unwrap();
    write(p, ".keel/config.toml", &format!("{cfg}[mr]\ntiers = [\"key\"]\n"));
    git(p, &["add", "-A"]);
    git(p, &["commit", "-q", "--no-verify", "-m", "key-only policy"]);
    git(p, &["switch", "-q", "wu/e/a"]);
    notes(p, &["test", "doc", "cr"]);

    let w = TempDir::new().unwrap();
    let (wkey, wpub) = keygen(w.path(), "worker");
    std::fs::write(p.join(".mr-allowed"), format!("username: vu\nkey: vu {wpub}\n")).unwrap();
    write(p, ".keel/mr-allowed", &format!("key: vu {wpub}\nkey: worker {wpub}\n"));
    git(p, &["config", "keel.signingkey", &wkey]);
    let cfg = std::fs::read_to_string(p.join(".keel/config.toml")).unwrap();
    write(p, ".keel/config.toml", &cfg.replace("test = \"true\"", "test = \"keel mr confirm wu --as vu\""));
    let o = keel(p, &["check"]);
    assert!(!o.status.success() && text(&o).contains("epic/e:.keel/mr-allowed"), "{}", text(&o));
    assert!(mr_note(p, "wu/e/a").is_none(), "a refused confirm writes nothing");
    let o = keel(p, &["mr", "confirm", "wu", "--as", "worker"]);
    assert!(!o.status.success() && text(&o).contains("worker is not listed in epic/e:.keel/mr-allowed"), "{}", text(&o));
    assert!(mr_note(p, "wu/e/a").is_none());

    forge(p, "wu/e/a", "epic/e", "vu", "key", Some(&wkey));
    assert_red8(p, "signature by vu does not verify");
    assert_red8(p, "epic/e:.keel/mr-allowed");
    forge(p, "wu/e/a", "epic/e", "worker", "key", Some(&wkey));
    assert_red8(p, "whom epic/e:.keel/mr-allowed does not list");
    forge(p, "wu/e/a", "epic/e", "vu", "username", None);
    assert_red8(p, "carries no signature");

    git(p, &["checkout", "--", "."]);
    git(p, &["config", "keel.signingkey", k.path().join("id").to_str().unwrap()]);
    assert_eq!(std::fs::read_to_string(p.join(".keel/mr-allowed")).unwrap(), owner);
    ok(keel(p, &["mr", "confirm", "wu", "--as", "vu"]));
    git(p, &["switch", "-q", "epic/e"]);
    ok(run("git", p, &["merge", "--no-ff", "-m", "merge wu a", "wu/e/a"]));
}

/// A WU that commits its own signer is judged by the target's roster; the owner's confirm shows the
/// added line and signs only with --roster-change; once merged, the new signer counts.
#[test]
fn a_roster_change_inside_a_branch_is_judged_by_the_target_and_needs_the_signers_ack() {
    let (d, k) = fixture();
    let p = d.path();
    let owner_key = k.path().join("id").to_str().unwrap().to_string();
    let (two_key, two_pub) = keygen(k.path(), "two");
    let roster = std::fs::read_to_string(p.join(".keel/mr-allowed")).unwrap();
    write(p, ".keel/mr-allowed", &format!("{roster}key: two {two_pub}\n"));
    git(p, &["add", "-A"]);
    git(p, &["commit", "-qm", "add a signer\n\nReviewed-By: key vu"]);
    notes(p, &["test", "doc", "cr"]);

    git(p, &["config", "keel.signingkey", &two_key]);
    let o = keel(p, &["mr", "confirm", "wu", "--as", "two", "--roster-change"]);
    assert!(!o.status.success() && text(&o).contains("two is not listed in epic/e:.keel/mr-allowed"), "{}", text(&o));
    forge(p, "wu/e/a", "epic/e", "two", "key", Some(&two_key));
    assert_red8(p, "whom epic/e:.keel/mr-allowed does not list");

    git(p, &["notes", "--ref=mr", "remove", "wu/e/a"]);
    git(p, &["config", "keel.signingkey", &owner_key]);
    let o = keel(p, &["mr", "confirm", "wu", "--as", "vu"]);
    refused(&o, &[&format!("+ key: two {two_pub}"), "--roster-change"]);
    assert!(mr_note(p, "wu/e/a").is_none(), "a refused confirm writes nothing");
    ok(keel(p, &["mr", "confirm", "wu", "--as", "vu", "--roster-change"]));
    git(p, &["switch", "-q", "epic/e"]);
    ok(run("git", p, &["merge", "--no-ff", "-m", "merge wu a", "wu/e/a"]));

    git(p, &["switch", "-q", "-c", "wu/e/b"]);
    write(p, "src/b.py", "def b():\n    return 2\n");
    write(p, "tests/test_b.py", "def test_b():\n    pass\n");
    common::doc_pair(p, "docs/work/b-result.html", "wu-result", RESULT);
    commit(p, "wu b");
    notes_with(p, &["test", "doc", "cr"], r#"{"integration":{"files":["tests/test_b.py"],"covers":"b works"}}"#);
    git(p, &["config", "keel.signingkey", &two_key]);
    ok(keel(p, &["mr", "confirm", "wu", "--as", "two"]));
    git(p, &["switch", "-q", "epic/e"]);
    ok(run("git", p, &["merge", "--no-ff", "-m", "merge wu b", "wu/e/b"]));
}

/// Bootstrap: a target with no committed roster is judged by the one the change carries, and keel
/// says so; with none on either side nobody may sign. A leftover `.mr-allowed` changes nothing.
#[test]
fn a_target_without_a_roster_is_judged_by_the_one_the_change_carries_and_says_so() {
    let (d, _k) = fixture();
    let p = d.path();
    let roster = std::fs::read_to_string(p.join(".keel/mr-allowed")).unwrap();
    git(p, &["switch", "-q", "epic/e"]);
    git(p, &["rm", "-q", ".keel/mr-allowed"]);
    git(p, &["commit", "-q", "--no-verify", "-m", "no roster on the target"]);
    std::fs::write(p.join(".mr-allowed"), "username: ghost\nusername: vu\n").unwrap();

    git(p, &["switch", "-q", "-c", "wu/e/c"]);
    write(p, "src/a.py", "def a():\n    return 1\n");
    write(p, "tests/test_a.py", "def test_a():\n    pass\n");
    common::doc_pair(p, "docs/work/a-result.html", "wu-result", RESULT);
    commit(p, "wu c, no roster");
    notes(p, &["test", "doc", "cr"]);
    let o = keel(p, &["mr", "confirm", "wu", "--as", "vu"]);
    refused(&o, &["nobody is listed", "keel mr setup --as <identity>", "a local .mr-allowed is no longer read"]);
    forge(p, "wu/e/c", "epic/e", "vu", "username", None);
    assert_red8_on(p, "wu/e/c", "nobody is listed");

    write(p, ".keel/mr-allowed", &roster);
    git(p, &["add", "-A"]);
    git(p, &["commit", "-q", "--no-verify", "-m", "wu c carries the roster"]);
    notes(p, &["test", "doc", "cr"]);
    let bootstrap = "epic/e commits no .keel/mr-allowed - bootstrap";
    let o = keel(p, &["mr", "confirm", "wu", "--as", "vu"]);
    refused(&o, &[bootstrap, "+ key: vu", "--roster-change"]);
    let o = ok(keel(p, &["mr", "confirm", "wu", "--as", "vu", "--roster-change"]));
    assert!(text(&o).contains(bootstrap), "{}", text(&o));
    git(p, &["switch", "-q", "epic/e"]);
    let o = ok(run("git", p, &["merge", "--no-ff", "-m", "merge wu c", "wu/e/c"]));
    assert!(text(&o).contains("HEAD commits no .keel/mr-allowed - bootstrap"), "{}", text(&o));
}

/// The commit level: HEAD's committed roster judges a rule-bearing commit, so a commit cannot name
/// itself into the roster it edits; only with no roster at HEAD does the staged one count.
#[test]
fn the_commit_hook_reads_the_roster_from_head_never_from_the_working_tree() {
    let (d, _k) = fixture();
    let p = d.path();
    let roster = std::fs::read_to_string(p.join(".keel/mr-allowed")).unwrap();
    write(p, ".keel/mr-allowed", &format!("{roster}username: ghost\n"));
    write(p, "docs/rules.html", "<p>a rule</p>");
    git(p, &["add", "docs/rules.html"]);
    let o = run("git", p, &["commit", "-qm", "loosen a rule\n\nReviewed-By: username ghost"]);
    assert!(!o.status.success() && text(&o).contains("docs/rules.html"), "a working-copy roster admits nobody: {}", text(&o));

    git(p, &["reset", "-q"]);
    git(p, &["add", ".keel/mr-allowed"]);
    let o = run("git", p, &["commit", "-qm", "add ghost"]);
    assert!(!o.status.success() && text(&o).contains(".keel/mr-allowed"), "the roster is rule-bearing whatever rule_bearing lists: {}", text(&o));
    let o = run("git", p, &["commit", "-qm", "add ghost\n\nReviewed-By: username ghost"]);
    assert!(!o.status.success(), "a staged roster edit is judged by HEAD's roster: {}", text(&o));
    ok(run("git", p, &["commit", "-qm", "add ghost\n\nReviewed-By: key vu"]));

    git(p, &["checkout", "-q", "--orphan", "fresh"]);
    git(p, &["rm", "-q", "--cached", ".keel/mr-allowed"]);
    write(p, ".keel/mr-allowed", "username: newbie\n");
    git(p, &["add", "-A"]);
    let o = run("git", p, &["commit", "-qm", "first\n\nReviewed-By: key vu"]);
    assert!(!o.status.success(), "with no roster at HEAD the staged one judges, and it lists no vu: {}", text(&o));
    let o = ok(run("git", p, &["commit", "-qm", "first\n\nReviewed-By: username newbie"]));
    assert!(text(&o).contains("bootstrap"), "{}", text(&o));
}

/// pre-push re-judges each pushed merge by the roster its own first parent committed, so a merge
/// forced in before its signer was listed stays red after the roster later lists them.
#[test]
fn pre_push_judges_each_merge_by_the_roster_of_its_own_first_parent() {
    let (d, k) = fixture();
    let p = d.path();
    let remote = TempDir::new().unwrap();
    git(remote.path(), &["init", "-q", "--bare"]);
    git(p, &["remote", "add", "origin", remote.path().to_str().unwrap()]);
    ok(run("git", p, &["push", "-q", "origin", "main", "epic/e"]));

    let (two_key, two_pub) = keygen(k.path(), "two");
    notes(p, &["test", "doc", "cr"]);
    forge(p, "wu/e/a", "epic/e", "two", "key", Some(&two_key));
    git(p, &["switch", "-q", "epic/e"]);
    git(p, &["merge", "-q", "--no-ff", "--no-verify", "-m", "merge wu a, signed by a signer not yet listed", "wu/e/a"]);
    let forced = git(p, &["rev-parse", "--short=10", "wu/e/a"]);

    let roster = std::fs::read_to_string(p.join(".keel/mr-allowed")).unwrap();
    write(p, ".keel/mr-allowed", &format!("{roster}key: two {two_pub}\n"));
    git(p, &["add", "-A"]);
    git(p, &["commit", "-qm", "add two\n\nReviewed-By: key vu"]);

    git(p, &["switch", "-q", "-c", "wu/e/b"]);
    write(p, "src/b.py", "def b():\n    return 2\n");
    write(p, "tests/test_b.py", "def test_b():\n    pass\n");
    common::doc_pair(p, "docs/work/b-result.html", "wu-result", RESULT);
    commit(p, "wu b");
    notes_with(p, &["test", "doc", "cr"], r#"{"integration":{"files":["tests/test_b.py"],"covers":"b works"}}"#);
    git(p, &["config", "keel.signingkey", &two_key]);
    ok(keel(p, &["mr", "confirm", "wu", "--as", "two"]));
    git(p, &["switch", "-q", "epic/e"]);
    ok(run("git", p, &["merge", "--no-ff", "-m", "merge wu b", "wu/e/b"]));
    let signed = git(p, &["rev-parse", "--short=10", "wu/e/b"]);

    let o = run("git", p, &["push", "origin", "epic/e"]);
    let t = text(&o);
    assert!(!o.status.success() && t.contains("8·manual-review") && t.contains("two, whom"), "{t}");
    assert!(t.contains(&format!("red on {forced}")) && !t.contains(&format!("red on {signed}")), "{t}");
}

/// setup writes the line into the tracked roster file and names the commit that lands it; it
/// writes no local roster and no exclude entry.
#[test]
fn setup_writes_the_tracked_roster_and_touches_no_local_file() {
    let (d, k) = (TempDir::new().unwrap(), TempDir::new().unwrap());
    let p = d.path();
    let (key, public) = keygen(k.path(), "id");
    git(p, &["init", "-q", "-b", "main"]);
    write(
        p,
        ".keel/config.toml",
        "code_paths = [\"src/\"]\n[check]\nlint = \"true\"\ntest = \"true\"\n[branches]\nmain = \"main\"\n[docs]\nroot = \"docs/\"\n[mr]\ntiers = [\"key\"]\n",
    );
    let exclude = std::fs::read_to_string(p.join(".git/info/exclude")).unwrap_or_default();

    let o = keel(p, &["mr", "setup", "--as", "vu"]);
    assert!(!o.status.success() && text(&o).contains("tier 'username' is not accepted"), "{}", text(&o));
    let o = ok(keel(p, &["mr", "setup", "--as", "vu", "--key", &key]));
    assert!(text(&o).contains("probe signature verified"), "{}", text(&o));
    assert!(text(&o).contains("git add .keel/mr-allowed && keel mr commit"), "{}", text(&o));
    assert_eq!(std::fs::read_to_string(p.join(".keel/mr-allowed")).unwrap(), format!("key: vu {public}\n"));
    assert!(!p.join(".mr-allowed").exists());
    assert_eq!(std::fs::read_to_string(p.join(".git/info/exclude")).unwrap_or_default(), exclude);
    assert!(git(p, &["status", "--porcelain"]).contains(".keel/"), "the roster is a file git sees, to be committed");
}

/// W4 review round 1 blocker: a roster setup cannot read is refused, never rewritten as if empty.
#[test]
fn setup_refuses_an_unreadable_roster_and_leaves_its_signers_in_place() {
    let d = TempDir::new().unwrap();
    let p = d.path();
    git(p, &["init", "-q", "-b", "main"]);
    write(
        p,
        ".keel/config.toml",
        "code_paths = [\"src/\"]\n[check]\nlint = \"true\"\ntest = \"true\"\n[branches]\nmain = \"main\"\n[docs]\nroot = \"docs/\"\n",
    );
    let bytes = b"username: owner\n\xff\n";
    std::fs::write(p.join(".keel/mr-allowed"), bytes).unwrap();

    let o = keel(p, &["mr", "setup", "--as", "vu"]);
    assert!(!o.status.success() && text(&o).contains("cannot read .keel/mr-allowed"), "{}", text(&o));
    assert_eq!(std::fs::read(p.join(".keel/mr-allowed")).unwrap(), bytes);
}

/// Commit `path` = `body` on epic/e, hooks skipped as a hand edit would, then merge epic/e into
/// wu/e/a: the target, and the tip, now carry it. HEAD back on wu/e/a.
fn land_on_epic(p: &Path, path: &str, body: &str) {
    git(p, &["switch", "-q", "epic/e"]);
    write(p, path, body);
    git(p, &["add", "-A"]);
    git(p, &["commit", "-q", "--no-verify", "-m", "a hand edit of the target"]);
    git(p, &["switch", "-q", "wu/e/a"]);
    git(p, &["merge", "-q", "--no-ff", "--no-verify", "-m", "sync", "epic/e"]);
}

/// E-KEELFIX.W3: a committed roster holding the old `github: <user id> <login>` line on line 2 is
/// refused by every reader, each naming line 2 - a sign-off, a typed commit, a rule-file commit
/// with a trailer, setup on the working file and check 8 - and nothing is written.
#[test]
fn a_roster_with_a_github_line_is_refused_by_its_line_number() {
    let d = typed_fixture();
    let p = d.path();
    let roster = "username: vu\ngithub: 5499546 lesslucifer\n";
    land_on_epic(p, ".keel/mr-allowed", roster);
    notes(p, &["test", "doc", "cr"]);
    let head = git(p, &["rev-parse", "HEAD"]);
    let o = keel(p, &["mr", "confirm", "wu", "--as", "vu"]);
    let t = text(&o);
    assert!(!o.status.success() && t.contains("epic/e:.keel/mr-allowed line 2") && !t.contains("github"), "{t}");
    assert!(mr_note(p, "wu/e/a").is_none());
    write(p, ".keel/mr-allowed", &format!("{roster}# touched\n"));
    git(p, &["add", "-A"]);
    let o = keel(p, &["mr", "commit", "-m", "x", "--as", "vu"]);
    assert!(!o.status.success() && text(&o).contains("HEAD:.keel/mr-allowed line 2"), "{}", text(&o));
    let o = run("git", p, &["commit", "-q", "-m", "x\n\nReviewed-By: username vu"]);
    assert!(!o.status.success() && text(&o).contains("HEAD:.keel/mr-allowed line 2"), "a rule-file commit with a trailer: {}", text(&o));
    assert_eq!(git(p, &["rev-parse", "HEAD"]), head, "no commit written");
    let o = keel(p, &["mr", "setup", "--as", "other"]);
    assert!(!o.status.success() && text(&o).contains(".keel/mr-allowed line 2"), "{}", text(&o));
    assert_eq!(std::fs::read_to_string(p.join(".keel/mr-allowed")).unwrap(), format!("{roster}# touched\n"), "setup wrote nothing");
    git(p, &["reset", "-q", "--hard"]);
    forge(p, "wu/e/a", "epic/e", "vu", "username", None);
    assert_red8(p, "epic/e:.keel/mr-allowed line 2");
}

/// E-KEELFIX.W3: a committed policy naming github is refused as an unknown tier - by a sign-off,
/// which writes nothing, and by check 8.
#[test]
fn a_policy_naming_github_is_refused_as_an_unknown_tier() {
    let d = typed_fixture();
    let p = d.path();
    let cfg = std::fs::read_to_string(p.join(".keel/config.toml")).unwrap().replace("[\"username\", \"key\"]", "[\"username\", \"key\", \"github\"]");
    assert!(cfg.contains("\"github\""));
    land_on_epic(p, ".keel/config.toml", &cfg);
    notes(p, &["test", "doc", "cr"]);
    let o = keel(p, &["mr", "confirm", "wu", "--as", "vu"]);
    assert!(!o.status.success() && text(&o).contains("unknown mr tier 'github'"), "{}", text(&o));
    assert!(mr_note(p, "wu/e/a").is_none());
    forge(p, "wu/e/a", "epic/e", "vu", "username", None);
    assert_red8(p, "unknown mr tier 'github'");
}

/// E-KEELFIX.W3: an approval-era sign-off under the github tier (signer 5499546, as 14 tips on
/// main carry) on a clean roster is red at check 8 as any unlisted signer is, never "github tier
/// only".
#[test]
fn an_old_sign_off_under_the_github_tier_is_red_at_check_8() {
    let d = typed_fixture();
    let p = d.path();
    notes(p, &["test", "doc", "cr"]);
    forge(p, "wu/e/a", "epic/e", "5499546", "github", None);
    assert_red8(p, "signed off by 5499546, whom epic/e:.keel/mr-allowed does not list");
    let t = text(&keel(p, &["verify-dod", "wu", "wu/e/a"]));
    assert!(!t.contains("github tier only"), "{t}");
}
