//! E-APPSIGN.W1: keel's two reads for the local app, on temp repos with Keel's hooks installed.
//! K1 `keel verify-dod <wu|epic> <tip> --no-receipt --json` gives the text gate's verdicts as one
//! `dod-checks/v1` document - red, green, waived and exempt - and writes nothing. K5 `keel mr staged`
//! names the rule-bearing paths among the staged ones by HEAD's committed rules, not the folder's,
//! and writes nothing. Both refuse an unknown argument before reading anything.
compiled!();

use std::collections::BTreeSet;
use std::path::Path;
use std::process::{Output, Stdio};
use tempfile::TempDir;

use crate::common;

fn run(prog: &str, d: &Path, a: &[&str], input: &str) -> Output {
    use std::io::Write;
    let bin = Path::new(env!("CARGO_BIN_EXE_keel")).parent().unwrap().to_owned();
    let mut c = common::cmd(prog)
        .args(a)
        .current_dir(d)
        .env("PATH", common::path_with(bin))
        .env_remove("SSH_AUTH_SOCK")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    c.stdin.take().unwrap().write_all(input.as_bytes()).unwrap();
    c.wait_with_output().unwrap()
}

fn text(o: &Output) -> String {
    format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr))
}

fn git(d: &Path, a: &[&str]) -> String {
    let o = run("git", d, a, "");
    assert!(o.status.success(), "git {a:?}: {}", text(&o));
    String::from_utf8(o.stdout).unwrap().trim().to_string()
}

fn keel(d: &Path, a: &[&str], input: &str) -> Output {
    run(env!("CARGO_BIN_EXE_keel"), d, a, input)
}

fn ok(o: Output) -> Output {
    assert!(o.status.success(), "{}", text(&o));
    o
}

fn write(d: &Path, rel: &str, body: &str) {
    let f = d.join(rel);
    std::fs::create_dir_all(f.parent().unwrap()).unwrap();
    std::fs::write(f, body).unwrap();
}

/// Everything a run could change: every ref (notes included), HEAD, the index and the folder.
fn state(p: &Path) -> String {
    [git(p, &["for-each-ref"]), git(p, &["rev-parse", "HEAD"]), git(p, &["ls-files", "-s"]), git(p, &["status", "--porcelain", "-uall"])].join("\n--\n")
}

const RULES: &str = "code_paths = [\"src/\", \"tests/\"]\nrule_bearing = [\"docs/rules.html\", \".keel/\"]\n[check]\nlint = \"true\"\ntest = \"true\"\n[branches]\nmain = \"main\"\n[docs]\nroot = \"docs/\"\n[mr]\ntiers = [\"username\"]\n";

fn project() -> TempDir {
    let d = TempDir::new().unwrap();
    let p = d.path();
    git(p, &["init", "-q", "-b", "main"]);
    git(p, &["config", "user.email", "t@t"]);
    git(p, &["config", "user.name", "t"]);
    write(p, ".keel/config.toml", RULES);
    write(p, ".keel/mr-allowed", "username: t\n");
    write(p, "docs/rules.html", "<p>the rules</p>");
    write(p, "README", "a project\n");
    git(p, &["add", "-A"]);
    git(p, &["commit", "-qm", "base: the rules and the roster"]);
    ok(keel(p, &["hooks", "install"], ""));
    git(p, &["switch", "-q", "-c", "epic/e"]);
    d
}

/// The text gate's answer: its exit, its overall word, the checks it printed FAIL and WAIVED for.
#[derive(Debug, PartialEq)]
struct Verdicts {
    code: i32,
    verdict: String,
    red: BTreeSet<String>,
    waived: BTreeSet<String>,
}

/// `7·walk·3·review` and `3·review: why` both name their top check: walk, review.
fn name_of(id: &str) -> String {
    id.split('·').nth(1).unwrap_or(id).split([' ', ':']).next().unwrap().to_string()
}

fn text_gate(p: &Path, tip: &str) -> Verdicts {
    let o = keel(p, &["verify-dod", "wu", tip, "--no-receipt"], "");
    let out = text(&o);
    let lines = |pre: &str| out.lines().filter_map(|l| l.strip_prefix(pre)).map(|r| name_of(r.split_whitespace().next().unwrap())).collect();
    let verdict = ["red", "exempt", "green"].into_iter().find(|w| out.contains(&format!("verify-dod wu {w} on"))).unwrap_or("none");
    Verdicts { code: o.status.code().unwrap(), verdict: verdict.into(), red: lines("FAIL  "), waived: lines("WAIVED ") }
}

/// K1's answer for the same tip, checking it wrote nothing; and its parsed document.
fn json_gate(p: &Path, tip: &str) -> (Verdicts, serde_json::Value) {
    let before = state(p);
    let o = keel(p, &["verify-dod", "wu", tip, "--no-receipt", "--json"], "");
    assert_eq!(state(p), before, "the JSON read wrote nothing: {}", text(&o));
    assert!(o.stderr.is_empty(), "the JSON read prints only its document: {}", text(&o));
    let j: serde_json::Value = serde_json::from_slice(&o.stdout).unwrap_or_else(|e| panic!("{e}: {}", text(&o)));
    assert_eq!(j["schema"], "dod-checks/v1");
    assert_eq!(j["receipt"], false);
    let with = |v: &str| j["checks"].as_array().unwrap().iter().filter(|c| c["verdict"] == v).map(|c| c["name"].as_str().unwrap().to_string()).collect();
    let v = Verdicts { code: o.status.code().unwrap(), verdict: j["verdict"].as_str().unwrap().into(), red: with("red"), waived: with("waived") };
    (v, j)
}

/// The JSON and the text gate agree on the tip; the agreed answer.
fn agree(p: &Path, tip: &str) -> (Verdicts, serde_json::Value) {
    let (json, doc) = json_gate(p, tip);
    assert_eq!(json, text_gate(p, tip), "K1 and the text gate on {tip}");
    (json, doc)
}

fn commit(p: &Path, msg: &str) -> String {
    ok(run("git", p, &["commit", "-qm", msg], ""));
    git(p, &["rev-parse", "HEAD"])
}

#[test]
fn k1_the_json_gives_the_text_gates_verdicts_red_green_waived_exempt_and_writes_nothing() {
    let d = project();
    let p = d.path();

    // ── red: code with no notes ──────────────────────────────────────────────────────────────
    git(p, &["switch", "-q", "-c", "wu/e/a"]);
    write(p, "src/a.py", "def a():\n    return 1\n");
    write(p, "tests/test_a.py", "def test_a():\n    assert 1\n");
    common::doc_pair(p, "docs/work/2026-11-29-e-a-result.html", "wu-result", "<html><p>a: done</p></html>");
    git(p, &["add", "-A"]);
    let tip = commit(p, "feat(e.W1): a returns one");
    let (v, j) = agree(p, "wu/e/a");
    assert_eq!((v.code, v.verdict.as_str()), (1, "red"));
    assert!(v.red.contains("notes") && v.red.contains("manual-review"), "{v:?}");
    assert_eq!((j["tip"].as_str(), j["target"].as_str(), j["level"].as_str()), (Some(tip.as_str()), Some("epic/e"), Some("wu")));
    let notes = j["checks"].as_array().unwrap().iter().find(|c| c["id"] == "1·notes").unwrap();
    assert!(notes["failures"][0]["fix"].as_str().unwrap().contains("keel notes write test"), "keel's fix line: {notes}");

    // ── green: noted, reviewed, signed; still no receipt ─────────────────────────────────────
    ok(keel(p, &["notes", "write", "test"], r#"{"integration":{"files":["tests/test_a.py"],"covers":"a returns one"}}"#));
    ok(keel(p, &["notes", "write", "doc"], ""));
    ok(keel(p, &["notes", "write", "cr", "--verdict", "PASS"], ""));
    ok(keel(p, &["mr", "confirm", "wu", "--as", "t"], ""));
    let (v, j) = agree(p, "wu/e/a");
    assert_eq!((v.code, v.verdict.as_str(), v.red.len(), v.waived.len()), (0, "green", 0, 0), "{j}");
    assert_eq!(j["checks"].as_array().unwrap().len(), 7, "the wu level's seven checks: {j}");
    assert!(run("git", p, &["notes", "--ref=dod", "show", &tip], "").status.code() != Some(0), "no dod receipt");

    // ── waived: the tip's review waived on its cr note, by the owner's hand ──────────────────
    let cr = git(p, &["notes", "--ref=cr", "show", &tip]);
    let mut c: serde_json::Value = serde_json::from_str(&cr).unwrap();
    c["verdict"] = "WAIVED".into();
    c["waiver"] = "the owner ruled the review unneeded".into();
    git(p, &["notes", "--ref=cr", "add", "-f", "-m", &c.to_string(), &tip]);
    let (v, j) = agree(p, "wu/e/a");
    assert!(v.waived.contains("review"), "{j}");
    let review = j["checks"].as_array().unwrap().iter().find(|c| c["id"] == "3·review").unwrap();
    assert_eq!(review["verdict"], "waived");
    assert!(review["waivers"][0].as_str().unwrap().contains("the owner ruled the review unneeded"), "{review}");

    // ── exempt: a docs-only WU, signed ───────────────────────────────────────────────────────
    git(p, &["switch", "-q", "epic/e"]);
    git(p, &["switch", "-q", "-c", "wu/e/b"]);
    common::doc_pair(p, "docs/work/2026-11-29-e-b-result.html", "wu-result", "<html><p>b: done</p></html>");
    git(p, &["add", "-A"]);
    commit(p, "docs(e.W2): b");
    ok(keel(p, &["mr", "confirm", "wu", "--as", "t", "--report", "docs/work/2026-11-29-e-b-result.html"], ""));
    let (v, j) = agree(p, "wu/e/b");
    assert_eq!((v.code, v.verdict.as_str()), (0, "exempt"), "{j}");
    let ex = j["checks"].as_array().unwrap().iter().filter(|c| c["verdict"] == "exempt").count();
    assert_eq!(ex, 6, "the six evidence checks are exempt, the sign-off is judged: {j}");
}

/// Review round 1, finding 2: a docs-only WU that archives a T3 doc is exempt, but the gate still
/// reads its doc note (1·notes) and judges the distillation (6·doc-note): those two read green, not exempt.
#[test]
fn k1_an_archive_wus_doc_checks_ran_so_they_are_not_called_exempt() {
    let d = project();
    let p = d.path();
    git(p, &["switch", "-q", "-c", "wu/e/b"]);
    let b = "docs/work/2026-11-29-e-b-result.html";
    common::doc_pair(p, b, "wu-result", "<html><p>b: done</p></html>");
    git(p, &["add", "-A"]);
    commit(p, "docs(e.W2): b");
    ok(keel(p, &["mr", "confirm", "wu", "--as", "t", "--report", b], ""));
    git(p, &["switch", "-q", "epic/e"]);
    ok(run("git", p, &["merge", "-q", "--no-ff", "-m", "Merge e.W2", "wu/e/b"], ""));

    git(p, &["switch", "-q", "-c", "wu/e/c"]);
    git(p, &["rm", "-q", b, &b.replace(".html", ".yaml")]);
    write(p, "docs/decisions/b.html", "<p>what b taught</p>");
    let c = "docs/work/2026-11-29-e-c-result.html";
    common::doc_pair(p, c, "wu-result", "<html><p>c: archived b</p></html>");
    git(p, &["add", "-A"]);
    commit(p, "docs(e.W3): archive b");
    ok(keel(p, &["notes", "write", "doc", "--distill", &format!("{b}=docs/decisions/b.html")], ""));
    ok(keel(p, &["mr", "confirm", "wu", "--as", "t", "--report", c], ""));
    let (v, j) = agree(p, "wu/e/c");
    assert_eq!((v.code, v.verdict.as_str()), (0, "exempt"), "{j}");
    let of = |id: &str| j["checks"].as_array().unwrap().iter().find(|c| c["id"] == id).unwrap()["verdict"].as_str().unwrap().to_string();
    assert_eq!((of("1·notes"), of("6·doc-note")), ("green".into(), "green".into()), "they ran: {j}");
    assert_eq!(of("3·review"), "exempt", "{j}");
}

#[test]
fn k1_and_k5_refuse_an_unknown_or_unpaired_flag_before_reading_anything() {
    let d = project();
    let p = d.path();
    git(p, &["switch", "-q", "-c", "wu/e/a"]);
    write(p, "src/a.py", "x = 1\n");
    git(p, &["add", "-A"]);
    commit(p, "feat(e.W1): a");
    let before = state(p);
    for (args, needle) in [
        (&["verify-dod", "wu", "wu/e/a", "--json"][..], "--json needs --no-receipt"),
        (&["verify-dod", "wu", "wu/e/a", "--no-receipt", "--jsn"], "unknown argument '--jsn'"),
        (&["verify-dod", "wu", "wu/e/a", "--no-receipt", "--json", "--json"], "--json given twice"),
        (&["preflight", "wu", "wu/e/a", "--json"], "unknown argument '--json'"),
        (&["mr", "staged", "--json"], "unknown argument '--json'"),
        (&["mr", "staged", "docs"], "unknown argument 'docs'"),
    ] {
        let o = keel(p, args, "");
        assert!(!o.status.success() && text(&o).contains(needle) && o.stdout.is_empty(), "{args:?}: {}", text(&o));
    }
    assert_eq!(state(p), before, "a refusal writes nothing");
}

#[test]
fn k5_names_the_staged_rule_files_by_heads_committed_rules_not_the_folders() {
    let d = project();
    let p = d.path();
    let staged = |p: &Path| -> serde_json::Value {
        let before = state(p);
        let o = ok(keel(p, &["mr", "staged"], ""));
        assert_eq!(state(p), before, "the read wrote nothing");
        serde_json::from_slice(&o.stdout).unwrap_or_else(|e| panic!("{e}: {}", text(&o)))
    };
    let empty = staged(p);
    assert_eq!(empty, serde_json::json!({"schema": "rule-files/v1", "staged": [], "rule_bearing": []}));

    // The folder's rules (unstaged) call src/ and README rule-bearing; the staged config adds README too.
    let widened = RULES.replace("rule_bearing = [\"docs/rules.html\", \".keel/\"]", "rule_bearing = [\"docs/rules.html\", \".keel/\", \"src/\", \"README\"]");
    write(p, ".keel/config.toml", &widened);
    git(p, &["add", ".keel/config.toml"]);
    write(p, "src/a.py", "x = 1\n");
    write(p, "README", "a project, amended\n");
    write(p, "docs/rules.html", "<p>the rules, amended</p>");
    write(p, "docs/other.html", "<p>other</p>");
    git(p, &["add", "src/a.py", "README", "docs/rules.html"]);
    git(p, &["rm", "-q", "--cached", ".keel/mr-allowed"]);
    let j = staged(p);
    let set = |k: &str| j[k].as_array().unwrap().iter().map(|v| v.as_str().unwrap().to_string()).collect::<BTreeSet<_>>();
    assert_eq!(set("staged"), [".keel/config.toml", ".keel/mr-allowed", "README", "docs/rules.html", "src/a.py"].map(String::from).into());
    assert_eq!(set("rule_bearing"), [".keel/config.toml", ".keel/mr-allowed", "docs/rules.html"].map(String::from).into(), "HEAD's rules judge: {j}");

    // Once committed, the widened rules are HEAD's and judge the next staged set.
    git(p, &["reset", "-q"]);
    git(p, &["add", ".keel/config.toml"]);
    ok(keel(p, &["mr", "commit", "-m", "rules: widen", "--as", "t"], ""));
    git(p, &["add", "src/a.py", "README"]);
    let j = staged(p);
    assert_eq!(j["rule_bearing"], serde_json::json!(["README", "src/a.py"]), "{j}");
}

/// E-APPSIGN epic review round 2: `keel mr roster` answers who may sign, and with which tier, exactly as `keel mr
/// confirm` (the target's roster, else the tip's; the folder's config) and `keel mr commit` (HEAD's roster, else the
/// staged one; HEAD's committed config) would judge it - the app asks keel instead of copying its rules. A read.
#[test]
fn mr_roster_answers_who_may_sign_as_confirm_and_commit_judge_it() {
    let d = project();
    let p = d.path();
    let roster = |p: &Path, a: &[&str]| -> serde_json::Value {
        let before = state(p);
        let mut args = vec!["mr", "roster"];
        args.extend_from_slice(a);
        let o = ok(keel(p, &args, ""));
        assert_eq!(state(p), before, "the read wrote nothing");
        serde_json::from_slice(&o.stdout).unwrap_or_else(|e| panic!("{e}: {}", text(&o)))
    };
    let tip = git(p, &["rev-parse", "HEAD"]);
    assert_eq!(
        roster(p, &["confirm", &tip, "--target", "main"]),
        serde_json::json!({"schema": "roster/v1", "source": "main:.keel/mr-allowed", "signers": [{"identity": "t", "tier": "username", "key": false}]})
    );
    assert_eq!(roster(p, &["commit"])["source"], "HEAD:.keel/mr-allowed");

    // A key line for t and a second username on the epic: [mr] tiers = ["username"] (committed) leaves the key out.
    write(p, ".keel/mr-allowed", "username: t\nusername: u\nkey: t ssh-ed25519 AAAA t@mac\n");
    git(p, &["add", "-A"]);
    ok(keel(p, &["mr", "commit", "-m", "roster: u and t's key", "--as", "t"], ""));
    let ids = |j: &serde_json::Value| {
        j["signers"]
            .as_array()
            .unwrap()
            .iter()
            .map(|s| (s["identity"].as_str().unwrap().to_string(), s["tier"].as_str().unwrap().to_string(), s["key"].as_bool().unwrap()))
            .collect::<Vec<_>>()
    };
    let epic_tip = git(p, &["rev-parse", "HEAD"]);
    assert_eq!(
        ids(&roster(p, &["confirm", &epic_tip, "--target", "epic/e"])),
        [("t".into(), "username".into(), false), ("u".into(), "username".into(), false)]
    );
    // confirm reads the folder's config, as keel mr confirm does: the working copy's tiers count, uncommitted.
    write(p, ".keel/config.toml", &RULES.replace("tiers = [\"username\"]", "tiers = [\"username\", \"key\"]"));
    assert_eq!(
        ids(&roster(p, &["confirm", &epic_tip, "--target", "epic/e"])),
        [("t".into(), "key".into(), true), ("u".into(), "username".into(), false)],
        "the key wins for t"
    );
    // commit judges by HEAD's committed config, as keel mr commit does: the uncommitted widening does not count.
    assert_eq!(ids(&roster(p, &["commit"])), [("t".into(), "username".into(), false), ("u".into(), "username".into(), false)]);
    git(p, &["checkout", "-q", "--", ".keel/config.toml"]);

    // A bad line refuses the whole roster, naming it, as keel mr confirm would; nothing on stdout.
    git(p, &["switch", "-q", "-c", "side"]);
    write(p, ".keel/mr-allowed", "username: t\ngithub: 5499546 lesslucifer\n");
    git(p, &["add", "-A"]);
    ok(keel(p, &["mr", "commit", "-m", "roster: broken", "--as", "t"], ""));
    let side = git(p, &["rev-parse", "HEAD"]);
    let o = keel(p, &["mr", "roster", "confirm", &side, "--target", "side"], "");
    assert!(!o.status.success() && o.stdout.is_empty() && text(&o).contains("side:.keel/mr-allowed line 2"), "{}", text(&o));

    // A target with no roster: keel falls back to the one the signed tip carries.
    git(p, &["switch", "-q", "epic/e"]);
    git(p, &["rm", "-q", ".keel/mr-allowed"]);
    ok(keel(p, &["mr", "commit", "-m", "roster: removed", "--as", "t"], ""));
    assert_eq!(roster(p, &["confirm", &epic_tip, "--target", "epic/e"])["source"], serde_json::json!(format!("{epic_tip}:.keel/mr-allowed")));

    // An unknown or missing argument is refused before reading anything.
    for (args, needle) in [
        (&["mr", "roster"][..], "usage: keel mr roster"),
        (&["mr", "roster", "confirm", &epic_tip], "--target"),
        (&["mr", "roster", "commit", "--x"], "unknown argument '--x'"),
    ] {
        let o = keel(p, args, "");
        assert!(!o.status.success() && o.stdout.is_empty() && text(&o).contains(needle), "{args:?}: {}", text(&o));
    }
}
