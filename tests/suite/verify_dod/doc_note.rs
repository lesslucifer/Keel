//! The doc note and T3 archives: tiers from config globs, tracked T3 docs, pair archives, non-ASCII docs.

compiled!();

use super::*;

#[test]
fn doc_note_records_tiers_from_config_globs_and_refuses_an_unclassified_doc() {
    let d = fixture();
    let p = d.path();
    let cfg = std::fs::read_to_string(p.join(".keel/config.toml")).unwrap();
    write(p, ".keel/config.toml", &format!("{cfg}[docs.tiers]\nT1 = [\"docs/*\"]\nT2 = [\"docs/kb/**\"]\nT3 = [\"docs/scratch/**\"]\n"));
    write(p, "docs/kb/x.html", "x");
    write(p, "docs/scratch/y.html", "y");
    commit(p, "tiered docs");
    let o = keel(p, &["notes", "write", "doc"]);
    assert!(o.status.success(), "{}", text(&o));
    assert_eq!(
        note(p, "doc", "HEAD")["changes"],
        json!([
            {"path": "docs/a.html", "tier": "T1"},
            {"path": "docs/kb/x.html", "tier": "T2"},
            {"path": "docs/scratch/y.html", "tier": "T3"}
        ])
    );
    write(p, "docs/img/z.png", "z");
    commit(p, "an untiered doc");
    let o = keel(p, &["notes", "write", "doc"]);
    assert!(!o.status.success() && text(&o).contains("docs/img/z.png matches no docs.tiers"), "{}", text(&o));
}

#[test]
fn epic_tip_rejects_a_tracked_t3_doc_and_an_archive_without_lineage() {
    let d = fixture();
    let p = d.path();
    write(p, "docs/work/plan.html", "<p>plan</p>");
    commit(p, "wu plan");
    bless(p, WU_TESTS, "PASS");
    sign(p, "wu", "docs/a.html");
    git(p, &["switch", "-q", "epic/e"]);
    git(p, &["merge", "-q", "--no-ff", "-m", "merge wu a", "wu/e/a"]);
    write(p, "docs/result.html", "<p>result</p>");
    commit(p, "close epic");
    bless(p, EPIC_TESTS, "PASS");
    let o = keel(p, &["verify-dod", "epic", "epic/e"]);
    assert_red(&o, "6·doc-note");
    assert!(text(&o).contains("docs/work/plan.html is a T3 working doc still tracked"), "{}", text(&o));

    // Archive at the epic tip: created and deleted inside the range, so it nets out of the diff.
    git(p, &["rm", "-q", "docs/work/plan.html"]);
    write(p, "docs/decisions/d.html", "<p>why</p>");
    commit(p, "distill + archive the plan");
    for (args, input) in [(&["notes", "write", "test"][..], EPIC_TESTS), (&["notes", "write", "cr", "--verdict", "PASS"][..], "")] {
        assert!(run(env!("CARGO_BIN_EXE_keel"), p, args, input).status.success());
    }
    let o = keel(p, &["notes", "write", "doc"]);
    assert!(!o.status.success() && text(&o).contains("without distillation lineage"), "{}", text(&o));
    let o = keel(p, &["notes", "write", "doc", "--distill", "docs/work/plan.html=docs/decisions/d.html"]);
    assert!(o.status.success(), "{}", text(&o));
    sign(p, "epic", "docs/result.html");
    let o = keel(p, &["verify-dod", "epic", "epic/e"]);
    assert!(o.status.success(), "{}", text(&o));

    edit_note(p, "doc", "HEAD", |n| {
        let plan = n["changes"].as_array_mut().unwrap().iter_mut().find(|c| c["path"] == "docs/work/plan.html").unwrap();
        plan.as_object_mut().unwrap().remove("distilled_to");
    });
    assert_red(&keel(p, &["verify-dod", "epic", "epic/e"]), "6·doc-note");
}

/// E-DOCSPLIT.W3 (DEC-69): a page and its data file are one doc. At the epic close a plan pair and a
/// result pair archive under one --distill each, the key naming the page or the data file, and
/// check 6 and the epic gate are green. A pair archived by half - the result page git rm'd, its data
/// file still at the tip - is refused by the doc writer and red at check 6, naming the file left.
#[test]
fn a_pair_archives_under_one_distill_and_a_pair_archived_by_half_is_red() {
    let d = fixture();
    let p = d.path();
    common::doc_pair(p, "docs/work/a-plan.html", "wu-plan", "<p>plan</p>");
    common::doc_pair(p, "docs/work/a-result.html", "wu-result", "<p>result</p>");
    commit(p, "wu plan and result");
    bless(p, WU_TESTS, "PASS");
    let o = keel(p, &["mr", "confirm", "wu", "--as", "t"]);
    assert!(o.status.success(), "the report is found through its data file: {}", text(&o));
    assert_eq!(note(p, "mr", "HEAD")["report"], "docs/work/a-result.html");
    git(p, &["switch", "-q", "epic/e"]);
    git(p, &["merge", "-q", "--no-ff", "-m", "merge wu a", "wu/e/a"]);

    // The close, by half: the plan pair goes whole, the result page goes without its data file.
    git(p, &["rm", "-q", "docs/work/a-plan.html", "docs/work/a-plan.yaml", "docs/work/a-result.html"]);
    write(p, "docs/decisions/d.html", "<p>why</p>");
    write(p, "docs/result.html", "<p>epic result</p>");
    commit(p, "distill + archive, by half");
    for (args, input) in [(&["notes", "write", "test"][..], EPIC_TESTS), (&["notes", "write", "cr", "--verdict", "PASS"][..], "")] {
        assert!(run(env!("CARGO_BIN_EXE_keel"), p, args, input).status.success());
    }
    let left = "docs/work/a-result.html is archived but docs/work/a-result.yaml, the other half of its doc, is still at the tip";
    let o = keel(
        p,
        &["notes", "write", "doc", "--distill", "docs/work/a-plan.html=docs/decisions/d.html", "--distill", "docs/work/a-result.html=docs/decisions/d.html"],
    );
    assert!(
        !o.status.success() && text(&o).contains(left) && text(&o).contains("git rm docs/work/a-result.yaml too, in the archive commit itself"),
        "{}",
        text(&o)
    );
    // the same note written by hand is red at check 6, for the same reason
    let tip = git(p, &["rev-parse", "HEAD"]);
    let mut n = note(p, "doc", "wu/e/a");
    n["tip"] = json!(tip);
    n["base"] = json!(git(p, &["merge-base", "main", &tip]));
    n["branch"] = json!("epic/e");
    let to = json!(["docs/decisions/d.html"]);
    n["changes"] = json!([
        {"path": "docs/a.html", "tier": "T1"},
        {"path": "docs/decisions/d.html", "tier": "T2"},
        {"path": "docs/result.html", "tier": "T1"},
        {"path": "docs/work/a-result.yaml", "tier": "T3"},
        {"path": "docs/work/a-plan.html", "tier": "T3", "distilled_to": to},
        {"path": "docs/work/a-plan.yaml", "tier": "T3", "distilled_to": to},
        {"path": "docs/work/a-result.html", "tier": "T3", "distilled_to": to},
    ]);
    git(p, &["notes", "--ref=doc", "add", "-f", "-m", &n.to_string(), &tip]);
    let o = keel(p, &["verify-dod", "epic", "epic/e"]);
    assert_red(&o, "6·doc-note");
    assert!(text(&o).contains(left), "{}", text(&o));

    // Whole: the data file goes in the same archive commit (a later one would leave this seam red in
    // the epic walk). One --distill per pair, naming the plan's data file or the result's page,
    // gives both files of each pair the same lineage.
    git(p, &["rm", "-q", "docs/work/a-result.yaml"]);
    git(p, &["commit", "-q", "--amend", "-m", "distill + archive"]);
    for (args, input) in [(&["notes", "write", "test"][..], EPIC_TESTS), (&["notes", "write", "cr", "--verdict", "PASS"][..], "")] {
        assert!(run(env!("CARGO_BIN_EXE_keel"), p, args, input).status.success());
    }
    let o = keel(
        p,
        &[
            "notes",
            "write",
            "doc",
            "--distill",
            "docs/work/a-plan.yaml=docs/decisions/d.html",
            "--distill",
            "docs/work/a-result.html=none: the epic result says it",
        ],
    );
    assert!(o.status.success(), "{}", text(&o));
    let changes = note(p, "doc", "HEAD")["changes"].as_array().unwrap().clone();
    let lineage = |path: &str| changes.iter().find(|c| c["path"] == path).unwrap_or_else(|| panic!("{path} not in {changes:?}"))["distilled_to"].clone();
    assert_eq!(lineage("docs/work/a-plan.html"), json!(["docs/decisions/d.html"]), "the data file's line covers the page");
    assert_eq!(lineage("docs/work/a-plan.yaml"), json!(["docs/decisions/d.html"]));
    assert_eq!(lineage("docs/work/a-result.html"), json!("none: the epic result says it"));
    assert_eq!(lineage("docs/work/a-result.yaml"), json!("none: the epic result says it"), "the page's line covers the data file");
    sign(p, "epic", "docs/result.html");
    let o = keel(p, &["verify-dod", "epic", "epic/e"]);
    assert!(o.status.success(), "{}", text(&o));

    // a --distill naming a file of no archived doc is still refused
    let o = keel(p, &["notes", "write", "doc", "--distill", "docs/work/b-plan.yaml=docs/decisions/d.html"]);
    assert!(!o.status.success() && text(&o).contains("not a T3 doc archived in this range"), "{}", text(&o));
}

/// E-DOCSPLIT.W3 review round 1: a page and a `.yaml` beside it pair only under docs.root
/// (`verify_doc::pair_of`). A T3 page outside docs.root (`T3 = ["notes/**"]`) archived with a
/// same-stem `.yaml` left at the tip is a doc archived whole, not by half: the doc writer takes it.
#[test]
fn a_t3_page_outside_docs_root_has_no_data_file_to_archive_with_it() {
    let d = fixture();
    let p = d.path();
    let cfg = std::fs::read_to_string(p.join(".keel/config.toml")).unwrap();
    write(p, ".keel/config.toml", &format!("{cfg}[docs.tiers]\nT1 = [\"docs/*\"]\nT3 = [\"docs/work/**\", \"notes/**\"]\n"));
    write(p, "notes/x.html", "<p>x</p>");
    write(p, "notes/x.yaml", "artifact: wu-plan\n");
    commit(p, "notes");
    git(p, &["rm", "-q", "notes/x.html"]);
    commit(p, "archive the notes page");
    let o = keel(p, &["notes", "write", "doc", "--distill", "notes/x.html=docs/a.html"]);
    assert!(o.status.success(), "{}", text(&o));
    let changes = note(p, "doc", "HEAD")["changes"].clone();
    assert!(changes.as_array().unwrap().iter().all(|c| c["path"] != "notes/x.yaml"), "{changes}");
}

/// cr blocker 5a: a non-ASCII T3 doc created and archived inside the range still owes its lineage.
#[test]
fn a_non_ascii_archived_t3_doc_needs_distillation_lineage() {
    let d = fixture();
    let p = d.path();
    write(p, "docs/work/plán.html", "<p>plan</p>");
    commit(p, "plan");
    git(p, &["rm", "-q", "docs/work/plán.html"]);
    write(p, "docs/decisions/d.html", "<p>why</p>");
    commit(p, "distill + archive the plan");
    for (args, input) in [(&["notes", "write", "test"][..], WU_TESTS), (&["notes", "write", "cr", "--verdict", "PASS"][..], "")] {
        assert!(run(env!("CARGO_BIN_EXE_keel"), p, args, input).status.success());
    }
    let o = keel(p, &["notes", "write", "doc"]);
    assert!(!o.status.success() && text(&o).contains("docs/work/plán.html is archived without distillation lineage"), "{}", text(&o));
    let o = keel(p, &["notes", "write", "doc", "--distill", "docs/work/plán.html=docs/decisions/d.html"]);
    assert!(o.status.success(), "{}", text(&o));
    edit_note(p, "doc", "HEAD", |n| {
        let plan = n["changes"].as_array_mut().unwrap().iter_mut().find(|c| c["path"] == "docs/work/plán.html").unwrap();
        plan.as_object_mut().unwrap().remove("distilled_to");
    });
    assert_red(&keel(p, &["verify-dod", "wu", "wu/e/a"]), "6·doc-note");
}

/// cr blocker 5b: a non-ASCII T1 doc tracked at the epic tip is a T1 doc, not an untiered one.
#[test]
fn a_non_ascii_t1_doc_at_the_epic_tip_is_green() {
    let d = fixture();
    let p = d.path();
    bless(p, WU_TESTS, "PASS");
    sign(p, "wu", "docs/a.html");
    git(p, &["switch", "-q", "epic/e"]);
    git(p, &["merge", "-q", "--no-ff", "-m", "merge wu a", "wu/e/a"]);
    write(p, "docs/résultat.html", "<p>result</p>");
    commit(p, "close epic");
    bless(p, EPIC_TESTS, "PASS");
    sign(p, "epic", "docs/résultat.html");
    let o = keel(p, &["verify-dod", "epic", "epic/e"]);
    assert!(o.status.success(), "{}", text(&o));
}
