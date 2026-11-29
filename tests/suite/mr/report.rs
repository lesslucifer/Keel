//! The report search and policy at sign-off: by role, page and data file, forged hashes, the epic report.

compiled!();

use super::*;

/// I1: `[mr] report` × a wu-result doc present / absent, at WU level.
#[test]
fn report_policy_matrix_at_wu_level() {
    for policy in ["required", "optional", "none"] {
        for present in [true, false] {
            let case = format!("{policy}, report {}", if present { "present" } else { "absent" });
            let (d, _k) = fixture();
            let p = d.path();
            if !present {
                drop_fixture_report(p);
            }
            set_policy(p, policy);
            notes(p, &["test", "doc", "cr"]);
            if policy == "none" && present {
                let o = keel(p, &["mr", "confirm", "wu", "--report", "docs/work/a-result.html"]);
                refused(&o, &["report = \"none\""]);
                assert!(mr_note(p, "HEAD").is_none(), "{case}: a refused confirm writes nothing");
            }
            let o = keel(p, &["mr", "confirm", "wu"]);
            if policy == "required" && !present {
                refused(&o, &["wu-result", "report = \"required\""]);
                assert!(mr_note(p, "HEAD").is_none(), "{case}: a refused confirm writes nothing");
                continue;
            }
            assert!(o.status.success(), "{case}: {}", text(&o));
            let n = mr_note(p, "HEAD").unwrap();
            let attests = present && policy != "none";
            assert_eq!(n.get("report").is_some(), attests, "{case}: {n}");
            assert_eq!(n.get("report_hash").is_some(), attests, "{case}: {n}");
            let o = keel(p, &["verify-dod", "wu", "wu/e/a"]);
            assert!(o.status.success(), "{case}: {}", text(&o));
        }
    }
}

/// I2, as DEC-69 reads it (E-DOCSPLIT.W3): the report is the page whose data file's `artifact`
/// carries the level's role, whatever its file name; a page tag alone makes no report.
#[test]
fn the_wu_report_is_found_by_role_not_by_file_name() {
    let (d, _k) = fixture();
    let p = d.path();
    drop_fixture_report(p);
    common::doc_pair(p, "docs/work/outcome.html", "wu-result", RESULT);
    write(p, "docs/work/x-result.html", "<p>an ungoverned doc named like a report</p>");
    write(p, "docs/work/tagged.html", "<html data-artifact=\"wu-result\" data-status=\"ready\"><p>a page tag, no data file</p></html>");
    common::doc_pair(p, "docs/work/a-plan.html", "wu-plan", "<p>a plan</p>");
    commit(p, "a report by role");
    notes(p, &["test", "doc", "cr"]);
    ok(keel(p, &["mr", "confirm", "wu"]));
    assert_eq!(mr_note(p, "HEAD").unwrap()["report"], "docs/work/outcome.html", "the page is attested, found through its data file");

    common::doc_pair(p, "docs/work/second.html", "wu-result", RESULT);
    commit(p, "a second wu-result");
    notes(p, &["test", "doc", "cr"]);
    let o = keel(p, &["mr", "confirm", "wu"]);
    refused(&o, &["docs/work/outcome.html", "docs/work/second.html", "--report"]);
    assert!(!text(&o).contains("tagged.html") && !text(&o).contains(".yaml"), "pages only, and no page tag: {}", text(&o));
    assert!(mr_note(p, "HEAD").is_none());
    let o = keel(p, &["mr", "confirm", "wu", "--report", "docs/work/second.yaml"]);
    refused(&o, &["names a data file", "--report docs/work/second.html"]);
    assert!(mr_note(p, "HEAD").is_none());
    ok(keel(p, &["mr", "confirm", "wu", "--report", "docs/work/second.html"]));
    assert_eq!(mr_note(p, "HEAD").unwrap()["report"], "docs/work/second.html");

    // A one-part epic's data file lists both roles: it is the WU's report.
    let (d, _k) = fixture();
    let p = d.path();
    write(p, "docs/work/a-result.html", "<html><p>one-WU epic</p></html>");
    write(p, "docs/work/a-result.yaml", "artifact:\n  - epic-result\n  - wu-result\nstatus: ready\n");
    commit(p, "collapsed result doc");
    notes(p, &["test", "doc", "cr"]);
    ok(keel(p, &["mr", "confirm", "wu"]));
    assert_eq!(mr_note(p, "HEAD").unwrap()["report"], "docs/work/a-result.html");
}

/// DEC-69's clean cut (E-DOCSPLIT.W3): a page carrying the role as a tag, with no data file beside
/// it, is no report: a required sign-off is refused, naming the data file it looks for.
#[test]
fn a_page_tag_with_no_data_file_is_no_report() {
    let (d, _k) = fixture();
    let p = d.path();
    drop_fixture_report(p);
    write(p, "docs/work/a-result.html", "<html data-artifact=\"wu-result\" data-status=\"ready\"><p>done</p></html>");
    commit(p, "a result page the old way");
    notes(p, &["test", "doc", "cr"]);
    refused(&keel(p, &["mr", "confirm", "wu"]), &["required", "a page with a data file whose artifact is wu-result", "--report <path>"]);
    assert!(mr_note(p, "HEAD").is_none());
}

/// Epic review round 2 (E-DOCSPLIT close, important): the sign-off reads a data file's committed
/// bytes as the doc check reads the file - untrimmed, strict UTF-8, size first - so a data file the
/// doc check refuses (not UTF-8, indented into no valid YAML, over its size bound) is never the report.
#[test]
fn a_data_file_the_doc_check_refuses_is_no_report() {
    let big = format!("artifact: wu-result\nstatus: ready\nx: \"{}\"\n", "a".repeat(1 << 20));
    let cases: [(&str, Vec<u8>); 3] = [
        ("not UTF-8", b"artifact: wu-result\nstatus: ready\ntitle: caf\xe9\n".to_vec()),
        ("indented", b"  x: 1\nartifact: wu-result\nstatus: ready\n".to_vec()),
        ("over 1 MiB", big.into_bytes()),
    ];
    for (what, bytes) in cases {
        let (d, _k) = fixture();
        let p = d.path();
        drop_fixture_report(p);
        write(p, "docs/work/a-result.html", "<html><p>done</p></html>");
        std::fs::write(p.join("docs/work/a-result.yaml"), &bytes).unwrap();
        let o = keel(p, &["verify-doc", "docs/work/a-result.yaml"]);
        assert_eq!(o.status.code(), Some(1), "{what}: the doc check refuses it: {}", text(&o));
        commit(p, what);
        notes(p, &["test", "doc", "cr"]);
        refused(&keel(p, &["mr", "confirm", "wu"]), &["required", "--report <path>"]);
        assert!(mr_note(p, "HEAD").is_none(), "{what}: signed as the report");
    }
}

/// A range that changes only the data file of a report still finds its page (E-DOCSPLIT.W3), and a
/// data file whose role is not the level's is no candidate.
#[test]
fn a_range_changing_only_the_data_file_finds_its_page() {
    let d = fixture_where_the_epic_has_work();
    let p = d.path();
    // the page lands on the epic first, so the WU's range holds the data file alone
    git(p, &["switch", "-q", "epic/e"]);
    write(p, "docs/work/b-result.html", "<html><p>wu b: done</p></html>");
    write(p, "docs/work/c-result.html", "<html><p>c</p></html>");
    git(p, &["add", "-A"]);
    git(p, &["commit", "-q", "--no-verify", "-m", "pages on the epic"]);
    git(p, &["switch", "-q", "wu/e/a"]);
    git(p, &["rm", "-q", "docs/work/a-result.html", "docs/work/a-result.yaml"]);
    git(p, &["commit", "-q", "--amend", "--no-edit"]);
    git(p, &["rebase", "-q", "epic/e"]);
    write(p, "docs/work/b-result.yaml", "artifact: wu-result\nstatus: ready\n");
    write(p, "docs/work/c-result.yaml", "artifact: wu-plan\nstatus: ready\n");
    commit(p, "the data files");
    notes(p, &["test", "doc", "cr"]);
    ok(keel(p, &["mr", "confirm", "wu", "wu/e/a", "--as", "t", "--target", "epic/e"]));
    assert_eq!(mr_note(p, "HEAD").unwrap()["report"], "docs/work/b-result.html");
}

/// I3: the merge hook judges the sign-off by the target's committed policy, not the WU's own.
#[test]
fn a_wu_cannot_drop_the_report_requirement_that_judges_its_merge() {
    let (d, _k) = fixture();
    let p = d.path();
    set_policy(p, "none");
    notes(p, &["test", "doc", "cr"]);
    ok(keel(p, &["mr", "confirm", "wu"]));
    assert!(mr_note(p, "HEAD").unwrap().get("report").is_none());
    ok(keel(p, &["verify-dod", "wu", "wu/e/a"]));

    ok(keel(p, &["hooks", "install"]));
    git(p, &["switch", "-q", "epic/e"]);
    let o = run("git", p, &["merge", "--no-ff", "-m", "merge wu a", "wu/e/a"]);
    let t = text(&o);
    assert!(!o.status.success() && t.contains("8·manual-review") && t.contains("attests no result report"), "{t}");
    assert!(t.contains("fix ->"), "{t}");
}

/// I4: under "optional" an attested report is still bound: a forged hash is red.
#[test]
fn a_forged_report_hash_is_red_under_optional() {
    let (d, _k) = fixture();
    let p = d.path();
    set_policy(p, "optional");
    notes(p, &["test", "doc", "cr"]);
    ok(keel(p, &["mr", "confirm", "wu"]));
    let mut forged = mr_note(p, "HEAD").unwrap();
    forged["report_hash"] = json!(git(p, &["rev-parse", "HEAD:README"]));
    put_note(p, "HEAD", &forged);
    assert_red8(p, "does not verify");
    // An identity-tier roster takes the signature out of play: the re-hash alone catches it.
    land_roster(p, "username: vu\n");
    assert_red8(p, "differs from the bytes");
}

/// I5 (owner ruling 2026-11-10): an epic's report is `--report <path>` or a result doc committed in
/// the epic's own diff - never an untracked or archived file found by search.
#[test]
fn the_epic_report_is_named_or_committed_never_searched_for() {
    const EPIC: &str = "<html><p>epic e: done</p></html>";
    let (d, _k) = fixture();
    let p = d.path();
    notes_with(p, &["test", "doc"], r#"{"unit":{"files":["tests/test_a.py"],"covers":"a works"}}"#);
    git(p, &["rm", "-q", "docs/work/a-result.html", "docs/work/a-result.yaml"]);
    write(p, "docs/decisions/a.html", "<p>why a</p>");
    write(p, ".gitignore", "docs/.archive/\n");
    commit(p, "distill + archive wu a's report");
    common::doc_pair(p, "docs/.archive/e-result.html", "epic-result", EPIC);
    common::doc_pair(p, "docs/work/f-result.html", "epic-result", EPIC);
    notes_with(p, &["test", "cr"], r#"{"e2e":{"files":["tests/test_a.py"],"covers":"a works"}}"#);
    ok(keel(p, &["notes", "write", "doc", "--distill", "docs/work/a-result.html=docs/decisions/a.html"]));
    refused(&keel(p, &["mr", "confirm", "epic"]), &["required", "epic-result", "--report <path>"]);
    assert!(mr_note(p, "HEAD").is_none(), "an archived or untracked epic-result is never picked");

    ok(keel(p, &["mr", "confirm", "epic", "--report", "docs/.archive/e-result.html"]));
    assert_eq!(mr_note(p, "HEAD").unwrap()["report"], "docs/.archive/e-result.html");
    ok(keel(p, &["verify-dod", "epic", "wu/e/a"]));

    let (d, _k) = fixture();
    let p = d.path();
    // An epic tip tracks no T3 doc (check 6), so a committed epic report sits outside docs/work/.
    git(p, &["rm", "-q", "docs/work/a-result.html", "docs/work/a-result.yaml"]);
    common::doc_pair(p, "docs/e-result.html", "epic-result", EPIC);
    git(p, &["add", "-A"]);
    git(p, &["commit", "-q", "--amend", "-m", "wu a\n\nReviewed-By: key vu"]);
    common::doc_pair(p, "docs/work/f-result.html", "epic-result", EPIC);
    notes_with(p, &["test", "doc", "cr"], r#"{"e2e":{"files":["tests/test_a.py"],"covers":"a works"}}"#);
    ok(keel(p, &["mr", "confirm", "epic"]));
    assert_eq!(mr_note(p, "HEAD").unwrap()["report"], "docs/e-result.html");
}
