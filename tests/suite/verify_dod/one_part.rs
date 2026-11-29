//! UC-REV-4 (E-ROUTERMERGE): a one-part epic's first WU merges with no review of its own; the epic
//! review covers it. A second WU, a plain epic and another epic's plan still need the WU review.

compiled!();

use super::*;

const ONE_PART: &str = "artifact: [epic-plan, wu-plan]\nstatus: ready\nid: e\n";

/// The fixture with `plan` committed on epic/e as docs/work/plan.yaml, HEAD back on wu/e/a.
fn epic_with_plan(plan: &str) -> TempDir {
    let d = fixture();
    let p = d.path();
    git(p, &["switch", "-q", "epic/e"]);
    write(p, "docs/work/plan.yaml", plan);
    commit(p, "the epic plan");
    git(p, &["switch", "-q", "wu/e/a"]);
    git(p, &["merge", "-q", "--no-edit", "epic/e"]);
    d
}

/// The test and doc notes on HEAD, no cr note.
fn bless_no_review(p: &Path, tests: &str) {
    for (args, input) in [(&["notes", "write", "test"][..], tests), (&["notes", "write", "doc"][..], "")] {
        let o = run(env!("CARGO_BIN_EXE_keel"), p, args, input);
        assert!(o.status.success(), "{args:?}: {}", text(&o));
    }
}

#[test]
fn a_one_part_epics_wu_passes_with_no_cr_note_and_says_why() {
    let d = epic_with_plan(ONE_PART);
    let p = d.path();
    bless_no_review(p, WU_TESTS);
    sign(p, "wu", "docs/a.html");
    let o = keel(p, &["verify-dod", "wu", "wu/e/a"]);
    assert!(o.status.success(), "{}", text(&o));
    assert!(text(&o).contains("one-part epic (docs/work/plan.yaml)"), "{}", text(&o));
    assert_eq!(note(p, "dod", "wu/e/a")["review"], "ONE-PART");
    // The merge gate agrees, and the walk of the epic does not ask for the WU's review.
    git(p, &["switch", "-q", "epic/e"]);
    let m = run("git", p, &["merge", "--no-ff", "--no-edit", "wu/e/a"], "");
    assert!(m.status.success(), "{}", text(&m));
    let e = keel(p, &["verify-dod", "epic", "epic/e"]);
    assert!(!text(&e).contains("7·walk·1·notes"), "{}", text(&e));
    assert!(text(&e).contains("one-part epic"), "{}", text(&e));

    // A second WU into the same epic needs its review.
    git(p, &["switch", "-q", "-c", "wu/e/b"]);
    write(p, "src/b.py", "def b():\n    return 2\n");
    write(p, "tests/test_b.py", "def test_b():\n    pass\n");
    commit(p, "wu b");
    bless_no_review(p, r#"{"integration":{"files":["tests/test_b.py"],"covers":"b"}}"#);
    assert_red(&keel(p, &["verify-dod", "wu", "wu/e/b"]), "1·notes");
}

#[test]
fn a_cr_note_present_in_a_one_part_epic_is_still_judged() {
    let d = epic_with_plan(ONE_PART);
    let p = d.path();
    bless(p, WU_TESTS, "FAIL");
    assert_red(&keel(p, &["verify-dod", "wu", "wu/e/a"]), "3·review");
}

#[test]
fn a_plain_epic_a_draft_or_another_epics_plan_still_needs_the_wu_review() {
    for plan in [
        "artifact: epic-plan\nstatus: ready\nid: e\n",
        "artifact: [epic-plan, wu-plan]\nstatus: draft\nid: e\n",
        "artifact: [epic-plan, wu-plan]\nstatus: ready\nid: other\n",
    ] {
        let d = epic_with_plan(plan);
        let p = d.path();
        bless_no_review(p, WU_TESTS);
        assert_red(&keel(p, &["verify-dod", "wu", "wu/e/a"]), "1·notes");
    }
}

#[test]
fn a_plan_only_on_the_wu_branch_or_beside_a_plain_epic_plan_exempts_nothing() {
    // the plan added on the WU branch alone: not the epic's committed fact
    let d = fixture();
    let p = d.path();
    write(p, "docs/work/plan.yaml", ONE_PART);
    commit(p, "plan on the wu");
    bless_no_review(p, WU_TESTS);
    assert_red(&keel(p, &["verify-dod", "wu", "wu/e/a"]), "1·notes");
    // a two-part epic's plain plan beside an extra one-part file: two epic plans, none exempts
    let d = epic_with_plan(ONE_PART);
    let p = d.path();
    git(p, &["switch", "-q", "epic/e"]);
    write(p, "docs/work/epic.yaml", "artifact: epic-plan\nstatus: ready\nid: e\n");
    commit(p, "the real plan");
    git(p, &["switch", "-q", "wu/e/a"]);
    git(p, &["merge", "-q", "--no-edit", "epic/e"]);
    bless_no_review(p, WU_TESTS);
    assert_red(&keel(p, &["verify-dod", "wu", "wu/e/a"]), "1·notes");
}

#[test]
fn a_plan_committed_after_the_first_wu_merged_exempts_no_later_wu() {
    let d = fixture();
    let p = d.path();
    bless(p, WU_TESTS, "PASS");
    sign(p, "wu", "docs/a.html");
    git(p, &["switch", "-q", "epic/e"]);
    git(p, &["merge", "-q", "--no-ff", "--no-edit", "wu/e/a"]);
    write(p, "docs/work/plan.yaml", ONE_PART);
    commit(p, "the plan, late");
    git(p, &["switch", "-q", "-c", "wu/e/b"]);
    write(p, "src/b.py", "def b():\n    return 2\n");
    write(p, "tests/test_b.py", "def test_b():\n    pass\n");
    commit(p, "wu b");
    bless_no_review(p, r#"{"integration":{"files":["tests/test_b.py"],"covers":"b"}}"#);
    assert_red(&keel(p, &["verify-dod", "wu", "wu/e/b"]), "1·notes");
}

#[test]
fn a_walk_seam_into_an_epic_whose_plan_names_another_epic_needs_its_review() {
    let d = epic_with_plan("artifact: [epic-plan, wu-plan]\nstatus: ready\nid: other\n");
    let p = d.path();
    bless_no_review(p, WU_TESTS);
    git(p, &["switch", "-q", "epic/e"]);
    // past the merge gate by hand: the walk must still judge the seam
    git(p, &["merge", "-q", "--no-ff", "--no-verify", "--no-edit", "wu/e/a"]);
    let o = keel(p, &["verify-dod", "epic", "epic/e"]);
    assert!(text(&o).contains("7·walk·1·notes"), "{}", text(&o));
}

#[test]
fn key_signed_needs_the_signers_roster_tier_to_be_key() {
    let d = fixture();
    let p = d.path();
    bless(p, WU_TESTS, "PASS");
    sign(p, "wu", "docs/a.html");
    assert!(keel(p, &["verify-dod", "wu", "wu/e/a", "--no-receipt"]).status.success());
    let o = keel(p, &["verify-dod", "wu", "wu/e/a", "--no-receipt", "--key-signed"]);
    assert_red(&o, "8·manual-review");
    assert!(text(&o).contains("not key"), "{}", text(&o));
}
