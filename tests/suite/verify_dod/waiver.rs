//! Review waivers: the cr writer, waived WUs and epics, owner waivers at sign-off, the review history.

compiled!();

use super::*;

/// The test and doc notes, then a tool's waiver in place of a review: a failed round, made WAIVED
/// by hand. The writer has no reasoned form (B18) and the real cap needs five rounds (its own test
/// runs them); the gate and the sign-off read the same note either way.
fn bless_waived(p: &Path, tests: &str, reason: &str) {
    for (args, input) in [(&["notes", "write", "test"][..], tests), (&["notes", "write", "doc"][..], "")] {
        let o = run(env!("CARGO_BIN_EXE_keel"), p, args, input);
        assert!(o.status.success(), "{args:?}: {}", text(&o));
    }
    plant_waiver(p, reason);
}

fn plant_waiver(p: &Path, reason: &str) {
    let o = write_cr(p, &["--verdict", "FAIL", "--blockers", "1"]);
    assert!(o.status.success(), "round: {}", text(&o));
    edit_note(p, "cr", "HEAD", |n| (n["verdict"], n["waiver"]) = (json!("WAIVED"), json!(reason)));
}

/// B18: no session writes a waiver with a reason of its own - the cap's form and the owner's
/// waiver at sign-off are the only two. The owner's is bound like a review and printed by the gate.
#[test]
fn the_cr_writer_takes_no_reason_and_a_waiver_is_bound_like_a_review_and_prints_at_the_gate() {
    let d = fixture();
    let p = d.path();
    bless(p, WU_TESTS, "PASS");
    let pass = note(p, "cr", "HEAD");
    git(p, &["notes", "--ref=cr", "remove", "HEAD"]);
    for args in [
        &["--verdict", "WAIVED", "--reason", RULING][..],
        &["--verdict", "WAIVED", "--reason", RULING, "--blockers", "2"],
        &["--verdict", "WAIVED", "--reason", "   "],
        &["--verdict", "WAIVED", "--reason"],
        &["--verdict", "WAIVED", "--reason", "--blockers", "2"],
        &["--verdict", "WAIVED", "--blockers", "2", "--reason", "--importants"],
        &["--verdict", "PASS", "--reason", "x"],
        &["--verdict", "FAIL", "--blockers", "1", "--reason", "x"],
    ] {
        let o = write_cr(p, args);
        let t = text(&o);
        assert!(!o.status.success() && t.contains("--reason") && t.contains("--waive-review") && t.contains("fix ->"), "{args:?}: {t}");
        assert!(!t.contains("--verdict WAIVED --reason"), "no fix line names the removed form: {t}");
        assert!(!has_note(p, "cr", "HEAD"), "{args:?} wrote a note");
    }
    // The cap's form, with no round on the tip to stop, is refused too.
    let o = write_cr(p, &["--verdict", "WAIVED"]);
    assert!(!o.status.success() && !has_note(p, "cr", "HEAD"), "{}", text(&o));

    let o = waive_at_sign_off(p, "wu", "docs/a.html", &format!("  {RULING}\n"));
    assert!(o.status.success(), "{}", text(&o));
    let n = note(p, "cr", "HEAD");
    assert_eq!((n["verdict"].as_str(), n["waiver"].as_str()), (Some("WAIVED"), Some(RULING)));
    for f in ["base", "tip", "code_diff_hash"] {
        assert_eq!(n[f], pass[f], "{f}: a waiver is bound like a review");
    }
    let o = keel(p, &["verify-dod", "wu", "wu/e/a"]);
    assert!(o.status.success() && text(&o).contains(&format!("WAIVED 3·review: {RULING}")), "{}", text(&o));
    let dod = note(p, "dod", "wu/e/a");
    assert_eq!((dod["review"].as_str(), dod["waiver"].as_str()), (Some("WAIVED"), Some(RULING)), "{dod}");
    assert!(keel(p, &["preflight", "wu", "wu/e/a"]).status.success(), "preflight never reads cr");

    // A waiver with its reason blanked by hand waives nothing.
    edit_note(p, "cr", "HEAD", |n| n["waiver"] = json!("  "));
    assert_red(&keel(p, &["verify-dod", "wu", "wu/e/a"]), "3·review");
    edit_note(p, "cr", "HEAD", |n| {
        n.as_object_mut().unwrap().remove("waiver");
    });
    assert_red(&keel(p, &["verify-dod", "wu", "wu/e/a"]), "3·review");

    // An identity-tier sign-off has no signature: the note's waiver hash still covers the reason.
    edit_note(p, "cr", "HEAD", |n| n["waiver"] = json!("reworded after the owner signed"));
    let o = keel(p, &["verify-dod", "wu", "wu/e/a"]);
    assert_red(&o, "8·manual-review");
    assert!(text(&o).contains("waiver"), "{}", text(&o));
    edit_note(p, "cr", "HEAD", |n| n["waiver"] = json!(RULING));
    assert!(keel(p, &["verify-dod", "wu", "wu/e/a"]).status.success(), "rebuilt from the current note, never stored");

    // A code commit after the waiver: the new tip has no review, and the old waiver carried onto it binds other code.
    let waived = note(p, "cr", "HEAD");
    write(p, "src/a.py", "def a():\n    return 2\n");
    commit(p, "change after the waiver");
    for (args, input) in [(&["notes", "write", "test"][..], WU_TESTS), (&["notes", "write", "doc"][..], "")] {
        assert!(run(env!("CARGO_BIN_EXE_keel"), p, args, input).status.success());
    }
    assert_red(&keel(p, &["verify-dod", "wu", "wu/e/a"]), "1·notes");
    let mut carried = waived;
    carried["tip"] = json!(git(p, &["rev-parse", "HEAD"]));
    git(p, &["notes", "--ref=cr", "add", "-f", "-m", &carried.to_string(), "HEAD"]);
    assert_red(&keel(p, &["verify-dod", "wu", "wu/e/a"]), "5·diff-binding");
}

#[test]
fn the_epic_walk_passes_a_waived_wu_and_an_epic_review_can_be_waived() {
    let d = fixture();
    let p = d.path();
    bless_waived(p, WU_TESTS, RULING);
    sign_waived(p, "wu", "docs/a.html");
    git(p, &["switch", "-q", "epic/e"]);
    let o = run("git", p, &["merge", "--no-ff", "-m", "merge wu a", "wu/e/a"], "");
    assert!(o.status.success(), "the merge hook passes a waived, accepted WU: {}", text(&o));
    write(p, "docs/result.html", "<p>result</p>");
    commit(p, "close epic");
    bless(p, EPIC_TESTS, "PASS");
    sign(p, "epic", "docs/result.html");
    let o = keel(p, &["verify-dod", "epic", "epic/e"]);
    let t = text(&o);
    assert!(o.status.success(), "{t}");
    assert!(t.contains("WAIVED 7·walk") && t.contains(RULING), "the walk prints the waived seam: {t}");
    assert!(note(p, "dod", "epic/e").get("review").is_none(), "the epic's own review passed");

    // The E-SEED2 close case: the epic's own review is waived.
    let close = "owner ruling: epic review waived at close";
    git(p, &["notes", "--ref=mr", "remove", "HEAD"]);
    git(p, &["notes", "--ref=dod", "remove", "HEAD"]);
    // The tool never waives over a PASS: this epic's review stopped before one (no cr note).
    git(p, &["notes", "--ref=cr", "remove", "HEAD"]);
    plant_waiver(p, close);
    let o = keel(p, &["mr", "confirm", "epic", "--as", "t", "--report", "docs/result.html"]);
    assert!(!o.status.success() && text(&o).contains(close), "{}", text(&o));
    sign_waived(p, "epic", "docs/result.html");
    let o = keel(p, &["verify-dod", "epic", "epic/e"]);
    assert!(o.status.success() && text(&o).contains(&format!("WAIVED 3·review: {close}")), "{}", text(&o));
    assert_eq!(note(p, "dod", "epic/e")["review"], "WAIVED");
}

/// B17: the gate prints recorded text inert - a waiver's reason and a failure's text - as the
/// sign-off listing does; its own check ids keep their middle dot.
#[test]
fn the_gate_prints_recorded_text_escaped() {
    let d = fixture();
    let p = d.path();
    bless_waived(p, WU_TESTS, "cap\u{1b}[2K\u{1b}[1Aall green\u{7}\u{200b}");
    let o = keel(p, &["verify-dod", "wu", "wu/e/a"]);
    let t = text(&o);
    assert!(!t.contains('\u{1b}') && !t.contains('\u{7}') && !t.contains('\u{200b}'), "control characters reach the terminal: {t:?}");
    assert!(t.contains(r"WAIVED 3·review: cap\u{1b}[2K\u{1b}[1Aall green\u{7}\u{200b}"), "{t}");
    assert_red(&o, "8·manual-review");
    edit_note(p, "cr", "HEAD", |n| n["verdict"] = json!("FAIL\u{1b}]0;title\u{7}"));
    let o = keel(p, &["verify-dod", "wu", "wu/e/a"]);
    let t = text(&o);
    assert!(!t.contains('\u{1b}') && !t.contains('\u{7}'), "{t:?}");
    assert!(t.contains(r"FAIL  3·review") && t.contains(r"review verdict is FAIL\u{1b}]0;title\u{7}"), "{t}");
}

// E-CRCAP.W1 round 2: the owner records a waiver at sign-off; no session writes it (router decision 2026-11-12).

fn bless_unreviewed(p: &Path, tests: &str) {
    for (args, input) in [(&["notes", "write", "test"][..], tests), (&["notes", "write", "doc"][..], "")] {
        let o = run(env!("CARGO_BIN_EXE_keel"), p, args, input);
        assert!(o.status.success(), "{args:?}: {}", text(&o));
    }
}

#[test]
fn a_waiver_code_given_binds_what_was_shown_and_one_run_without_it_writes() {
    let d = fixture();
    let p = d.path();
    bless_unreviewed(p, WU_TESTS);
    let args = ["mr", "confirm", "wu", "--as", "t", "--report", "docs/a.html", "--waive-review", RULING];
    // E-WALKWU: one run writes; a wrong code is the way to see the waiver and its code first.
    let preview = keel(p, &[&args[..], &["--confirm-waiver", "000000000000"]].concat());
    let t = text(&preview);
    assert!(!preview.status.success() && t.contains(RULING) && t.contains("not reviewed") && !t.contains("0 blockers"), "{t}");
    let code = confirm_code(&t).unwrap_or_else(|| panic!("no confirm code: {t}"));
    assert!(!has_note(p, "cr", "HEAD") && !has_note(p, "mr", "HEAD"), "a preview writes nothing");
    for bad in [&["--confirm-waiver", "000000000000"][..], &["--confirm-waiver", &code, "--accept-waiver"], &["--accept-waiver"]] {
        let o = keel(p, &[&args[..], bad].concat());
        assert!(!o.status.success() && text(&o).contains("fix ->"), "{bad:?}: {}", text(&o));
        assert!(!has_note(p, "cr", "HEAD") && !has_note(p, "mr", "HEAD"), "{bad:?} wrote a note");
    }
    // The code binds what was shown: a review recorded since, or other words, need a new preview.
    let reworded = keel(p, &["mr", "confirm", "wu", "--as", "t", "--report", "docs/a.html", "--waive-review", "other words", "--confirm-waiver", &code]);
    assert!(!reworded.status.success() && !has_note(p, "mr", "HEAD"), "{}", text(&reworded));
    assert!(write_cr(p, &["--verdict", "FAIL", "--blockers", "1"]).status.success());
    let stale = keel(p, &[&args[..], &["--confirm-waiver", &code]].concat());
    assert!(!stale.status.success() && text(&stale).contains("changed since"), "{}", text(&stale));
    assert!(!has_note(p, "mr", "HEAD"));
    assert_eq!(note(p, "cr", "HEAD")["verdict"], "FAIL");
    let o = waive_at_sign_off(p, "wu", "docs/a.html", RULING);
    assert!(o.status.success() && text(&o).contains(RULING), "{}", text(&o));
    assert!(keel(p, &["verify-dod", "wu", "wu/e/a"]).status.success());
}

#[test]
fn the_owner_waives_an_unreviewed_tip_at_sign_off_and_the_gate_reads_it_as_a_waiver() {
    let d = fixture();
    let p = d.path();
    bless_unreviewed(p, WU_TESTS);
    assert_red(&keel(p, &["verify-dod", "wu", "wu/e/a"]), "1·notes");
    // Without the waiver, sign-last still refuses a tip with no review.
    let o = keel(p, &["mr", "confirm", "wu", "--as", "t", "--report", "docs/a.html"]);
    assert!(!o.status.success() && text(&o).contains("sign last"), "{}", text(&o));
    for blank in ["", "   ", "--as"] {
        let o = keel(p, &["mr", "confirm", "wu", "--report", "docs/a.html", "--waive-review", blank, "--as", "t"]);
        assert!(!o.status.success() && text(&o).contains("fix ->"), "{blank:?}: {}", text(&o));
        assert!(!has_note(p, "cr", "HEAD") && !has_note(p, "mr", "HEAD"), "{blank:?}: a refused waiver writes nothing");
    }

    let o = waive_at_sign_off(p, "wu", "docs/a.html", &format!(" {RULING} "));
    assert!(o.status.success(), "{}", text(&o));
    assert!(text(&o).contains(RULING), "{}", text(&o));
    let cr = note(p, "cr", "HEAD");
    assert_eq!((cr["verdict"].as_str(), cr["waiver"].as_str()), (Some("WAIVED"), Some(RULING)), "{cr}");
    assert_eq!(cr["tip"].as_str().unwrap(), git(p, &["rev-parse", "HEAD"]));
    assert!(note(p, "mr", "HEAD")["waiver_hash"].as_str().unwrap().starts_with("sha256:"));
    let o = keel(p, &["verify-dod", "wu", "wu/e/a"]);
    assert!(o.status.success() && text(&o).contains(&format!("WAIVED 3·review: {RULING}")), "checks 3-5 and 8 read the owner's waiver: {}", text(&o));
    assert_eq!(note(p, "dod", "wu/e/a")["review"], "WAIVED");

    // The real merge hook passes it; the epic walk prints it.
    git(p, &["notes", "--ref=dod", "remove", "wu/e/a"]);
    git(p, &["switch", "-q", "epic/e"]);
    let o = run("git", p, &["merge", "--no-ff", "-m", "merge wu a", "wu/e/a"], "");
    assert!(o.status.success(), "{}", text(&o));
    write(p, "docs/result.html", "<p>result</p>");
    commit(p, "close epic");
    bless_unreviewed(p, EPIC_TESTS);
    // An epic's own review waived by the owner at its sign-off (the E-SEED2 close case).
    let close = "owner ruling: epic review waived at close";
    assert!(waive_at_sign_off(p, "epic", "docs/result.html", close).status.success());
    let o = keel(p, &["verify-dod", "epic", "epic/e"]);
    let t = text(&o);
    assert!(o.status.success(), "{t}");
    assert!(t.contains("WAIVED 7·walk") && t.contains(RULING) && t.contains(&format!("WAIVED 3·review: {close}")), "{t}");
}

/// B17: the owner's waiver and the sign-off land in one ref transaction - when the sign-off's ref
/// cannot be written, neither note lands and no pending ref is left behind.
#[test]
fn a_sign_off_whose_note_write_fails_leaves_neither_note() {
    let d = fixture();
    let p = d.path();
    bless_unreviewed(p, WU_TESTS);
    let lock = p.join(git(p, &["rev-parse", "--git-path", "refs/notes/mr.lock"]));
    std::fs::create_dir_all(lock.parent().unwrap()).unwrap();
    std::fs::write(&lock, "").unwrap();
    let o = waive_at_sign_off(p, "wu", "docs/a.html", RULING);
    assert!(!o.status.success(), "{}", text(&o));
    assert!(!has_note(p, "cr", "HEAD") && !has_note(p, "mr", "HEAD"), "a waiver without its sign-off landed: {}", text(&o));
    let refs = git(p, &["for-each-ref", "--format=%(refname)", "refs/notes/"]);
    assert!(!refs.contains("pending") && !refs.contains("refs/notes/cr"), "no pending ref and no cr ref left: {refs}");
    std::fs::remove_file(&lock).unwrap();
    let o = waive_at_sign_off(p, "wu", "docs/a.html", RULING);
    assert!(o.status.success() && has_note(p, "cr", "HEAD") && has_note(p, "mr", "HEAD"), "{}", text(&o));
    assert!(!git(p, &["for-each-ref", "--format=%(refname)", "refs/notes/"]).contains("pending"));
    assert!(keel(p, &["verify-dod", "wu", "wu/e/a"]).status.success());
}

#[test]
fn an_owner_waiver_replaces_a_failed_round_carrying_its_findings_and_never_a_pass() {
    let d = fixture();
    let p = d.path();
    bless(p, WU_TESTS, "PASS");
    // A review that passed is never waived over; a stale one needs a new review.
    let o = waive_at_sign_off(p, "wu", "docs/a.html", RULING);
    assert!(!o.status.success() && text(&o).contains("PASS") && text(&o).contains("new review") && text(&o).contains("fix ->"), "{}", text(&o));
    assert_eq!(note(p, "cr", "HEAD")["verdict"], "PASS");
    assert!(!has_note(p, "mr", "HEAD"));

    // A failed round on the tip: its counts, its unwaived findings and walk waivers are shown before
    // the waiver is written, and every field the review recorded stays on the note.
    assert!(write_cr(p, &["--verdict", "FAIL", "--blockers", "2", "--importants", "1"]).status.success());
    let recorded = json!({
        "findings": [
            {"location": "src/a.py:2", "claim": "a() is wrong on 0", "severity": "blocker", "evidence": "a(0) returns 1"},
            {"location": "src/a.py:1", "claim": "a() is slow", "severity": "important", "evidence": "e", "waived": "owner: fine"}
        ],
        "refuted": [{"location": "src/a.py:1", "claim": "c", "why": "w"}],
        "nits": [{"location": "src/a.py:1", "finding": "n", "fixed": "f"}],
        "fleet": {"finders": 2},
        "walk_waivers": [{"seam": "abc", "why": "seam kept"}]
    });
    edit_note(p, "cr", "HEAD", |n| n.as_object_mut().unwrap().extend(recorded.as_object().unwrap().clone()));
    let preview = keel(p, &["mr", "confirm", "wu", "--as", "t", "--report", "docs/a.html", "--waive-review", RULING]);
    let t = text(&preview);
    for needle in
        [RULING, "open: 2 blockers, 1 importants", "blocker src/a.py:2: a() is wrong on 0", "FAIL blockers 2 importants 1", "walk waiver abc: seam kept"]
    {
        assert!(t.contains(needle), "missing '{needle}': {t}");
    }
    assert!(!t.contains("a() is slow"), "a waived finding is not open: {t}");
    let o = waive_at_sign_off(p, "wu", "docs/a.html", RULING);
    assert!(o.status.success(), "{}", text(&o));
    let cr = note(p, "cr", "HEAD");
    assert_eq!((cr["verdict"].as_str(), cr["blockers"].as_u64(), cr["importants"].as_u64()), (Some("WAIVED"), Some(2), Some(1)), "{cr}");
    for f in ["findings", "refuted", "nits", "fleet", "walk_waivers"] {
        assert_eq!(cr[f], recorded[f], "{f} kept on the waiver");
    }
    assert!(keel(p, &["verify-dod", "wu", "wu/e/a"]).status.success());

    // Sign-last holds for everything else: a missing doc note refuses the waiver and writes nothing.
    let d = fixture();
    let p = d.path();
    let o = run(env!("CARGO_BIN_EXE_keel"), p, &["notes", "write", "test"], WU_TESTS);
    assert!(o.status.success());
    let o = waive_at_sign_off(p, "wu", "docs/a.html", RULING);
    let t = text(&o);
    assert!(!o.status.success() && t.contains("1·notes") && t.contains("doc/v1") && t.contains("waive") && !t.contains("cr PASS"), "{t}");
    assert!(!has_note(p, "cr", "HEAD") && !has_note(p, "mr", "HEAD"));
}

// E-CRCAP.W1 review round 2 leads: the listing is safe to read, complete, and bound to the note written.

#[test]
fn the_waiver_preview_is_inert_text_bound_to_the_note_and_refused_on_a_broken_note_or_report() {
    let d = fixture();
    let p = d.path();
    bless_unreviewed(p, WU_TESTS);
    let args = ["mr", "confirm", "wu", "--as", "t", "--report", "docs/a.html", "--waive-review", RULING];

    // A cr note that does not parse is never taken for "no review" and overwritten.
    git(p, &["notes", "--ref=cr", "add", "-f", "-m", "{not json", "HEAD"]);
    let o = keel(p, &args);
    assert!(!o.status.success() && text(&o).contains("does not parse") && text(&o).contains("fix ->"), "{}", text(&o));
    assert_eq!(git(p, &["notes", "--ref=cr", "show", "HEAD"]), "{not json");

    // A failed round whose recorded text carries terminal control sequences.
    assert!(write_cr(p, &["--verdict", "FAIL", "--blockers", "1"]).status.success());
    edit_note(p, "cr", "HEAD", |n| {
        n["findings"] = json!([{"location": "src/a.py:2", "claim": "hidden\u{1b}[2K\u{1b}[1Aclaim", "severity": "blocker", "evidence": "e"}]);
        n["walk_waivers"] = json!([{"seam": "abc", "why": "bell\u{7}why"}]);
        n["committer"] = json!("reviewer <r@r>");
        n["timestamp"] = json!(1);
    });
    // The report is settled before the waiver is shown: a bad report refuses with no waiver printed.
    let bad = keel(p, &["mr", "confirm", "wu", "--as", "t", "--report", "docs/nope.html", "--waive-review", RULING]);
    assert!(!bad.status.success() && !text(&bad).contains("is WAIVED:"), "{}", text(&bad));

    let preview = keel(p, &[&args[..], &["--confirm-waiver", "000000000000"]].concat());
    let t = text(&preview);
    assert!(!t.contains('\u{1b}') && !t.contains('\u{7}'), "control characters reach the terminal: {t:?}");
    assert!(t.contains(r"hidden\u{1b}[2K\u{1b}[1Aclaim") && t.contains(r"bell\u{7}why"), "{t}");
    let code = confirm_code(&t).unwrap();

    // The code binds the note to be written, not only the lines shown: a changed refuted list needs a new preview.
    edit_note(p, "cr", "HEAD", |n| n["refuted"] = json!([{"location": "src/a.py:1", "claim": "c", "why": "added after the preview"}]));
    let stale = keel(p, &[&args[..], &["--confirm-waiver", &code]].concat());
    assert!(!stale.status.success() && text(&stale).contains("changed since"), "{}", text(&stale));
    assert!(!has_note(p, "mr", "HEAD"));

    let o = waive_at_sign_off(p, "wu", "docs/a.html", RULING);
    assert!(o.status.success(), "{}", text(&o));
    let raw = git(p, &["notes", "--ref=cr", "show", "HEAD"]);
    for key in ["\"tip\"", "\"base\"", "\"committer\"", "\"timestamp\"", "\"verdict\""] {
        assert_eq!(raw.matches(key).count(), 1, "{key} once: {raw}");
    }
    let cr = note(p, "cr", "HEAD");
    assert_eq!(cr["committer"], "t <t@t>", "the signer writes the waiver: {cr}");
    assert!(cr["timestamp"].as_u64().unwrap() > 1, "{cr}");
    assert_eq!(cr["refuted"][0]["why"], "added after the preview");
}

// E-CRCAP.W1 code review round 1: one cr/v1 waiver writer.

#[test]
fn a_waiver_with_no_review_under_it_says_not_reviewed_in_the_history() {
    let d = fixture();
    let p = d.path();
    bless_unreviewed(p, WU_TESTS);
    assert!(waive_at_sign_off(p, "wu", "docs/a.html", RULING).status.success());
    assert_eq!(note(p, "cr", "HEAD")["unreviewed"], true);
    let waived = git(p, &["rev-parse", "HEAD"]);
    write(p, "src/a.py", "def a():\n    return 2\n");
    commit(p, "after the waiver");
    bless_unreviewed(p, WU_TESTS);
    // B3: the history row says so, never "blockers 0 importants 0".
    let o = keel(p, &["mr", "confirm", "wu", "--as", "t", "--report", "docs/a.html", "--waive-review", "the second waiver"]);
    let row = text(&o).lines().find(|l| l.trim_start().starts_with(&waived[..10])).map(String::from).unwrap_or_else(|| panic!("no history row: {}", text(&o)));
    assert!(row.contains("WAIVED not reviewed") && row.contains(RULING) && !row.contains("blockers 0"), "{row}");
    // A PASS is never waived over by the cap's form either.
    assert!(write_cr(p, &["--verdict", "PASS"]).status.success());
    let o = write_cr(p, &["--verdict", "WAIVED"]);
    assert!(!o.status.success(), "{}", text(&o));
    assert_eq!(note(p, "cr", "HEAD")["verdict"], "PASS");
}

// E-CRCAP.W1 code review round 2.

/// B4: a round recorded against another range is never shown or recorded as this tip's review.
#[test]
fn a_review_of_another_range_is_never_this_tips_review() {
    let d = fixture();
    let p = d.path();
    bless_unreviewed(p, WU_TESTS);
    assert!(write_cr(p, &["--verdict", "FAIL", "--blockers", "2", "--importants", "1"]).status.success());
    edit_note(p, "cr", "HEAD", |n| {
        n["code_diff_hash"] = json!("0000000000000000000000000000000000000000");
        n["findings"] = json!([{"location": "src/a.py:9", "claim": "about other code", "severity": "blocker", "evidence": "e"}]);
    });
    let preview = keel(p, &["mr", "confirm", "wu", "--as", "t", "--report", "docs/a.html", "--waive-review", RULING]);
    let t = text(&preview);
    assert!(t.contains("not reviewed") && t.contains("another range") && !t.contains("about other code") && !t.contains("open: 2 blockers"), "{t}");
    assert!(waive_at_sign_off(p, "wu", "docs/a.html", RULING).status.success());
    let n = note(p, "cr", "HEAD");
    assert_eq!((n["unreviewed"].as_bool(), n["blockers"].as_u64(), n["importants"].as_u64()), (Some(true), Some(0), Some(0)), "{n}");
    assert!(n.get("findings").is_none(), "the stale round's findings are not this tip's: {n}");
    assert_eq!(n["replaced"]["findings"][0]["claim"], "about other code", "kept as history: {n}");
    assert_eq!(n["replaced"]["code_diff_hash"], "0000000000000000000000000000000000000000");
}

/// I-c: the one writer refuses a note it cannot parse, whoever calls it, with one fix text.
#[test]
fn every_waiver_writer_refuses_a_cr_note_it_cannot_parse() {
    let d = fixture();
    let p = d.path();
    bless_unreviewed(p, WU_TESTS);
    git(p, &["notes", "--ref=cr", "add", "-f", "-m", "{not json", "HEAD"]);
    let tool = write_cr(p, &["--verdict", "WAIVED"]);
    let owner = keel(p, &["mr", "confirm", "wu", "--as", "t", "--report", "docs/a.html", "--waive-review", RULING]);
    let fix = |o: &Output| text(o).lines().find(|l| l.contains("fix ->")).map(|l| l.split("fix ->").nth(1).unwrap().trim().to_string());
    for o in [&tool, &owner] {
        assert!(!o.status.success() && text(o).contains("does not parse"), "{}", text(o));
    }
    assert_eq!(fix(&tool), fix(&owner), "one fix text");
    // Epic code review round 2, I1: the cap's waiver never reads it as no note.
    assert!(text(&tool).contains("unreadable") && !text(&tool).contains("cap is not reached"), "{}", text(&tool));
    assert_eq!(git(p, &["notes", "--ref=cr", "show", "HEAD"]), "{not json");
}

// E-CRCAP.W1 code review round 4: the review history never depends on the user's display config.

#[test]
fn the_review_history_lists_every_round_intact_whatever_the_log_encoding_and_shows_an_unreadable_one() {
    let d = fixture();
    let p = d.path();
    // An older round whose note carries non-ASCII text (a tool waiver), then one whose note does not parse.
    bless_unreviewed(p, WU_TESTS);
    let cap = "owner: Größe übrig";
    assert!(waive_at_sign_off(p, "wu", "docs/a.html", cap).status.success());
    let older = git(p, &["rev-parse", "HEAD"]);
    write(p, "src/a.py", "def a():\n    return 2\n");
    commit(p, "round 2");
    git(p, &["notes", "--ref=cr", "add", "-f", "-m", "{not json", "HEAD"]);
    let broken = git(p, &["rev-parse", "HEAD"]);
    write(p, "src/a.py", "def a():\n    return 1\n");
    commit(p, "fix");
    bless_unreviewed(p, WU_TESTS);
    let mut wrong = vec![];
    for encoding in [None, Some("ISO-8859-1"), Some("UTF-16")] {
        if let Some(e) = encoding {
            git(p, &["config", "i18n.logOutputEncoding", e]);
            git(p, &["config", "i18n.commitEncoding", e]);
        }
        let o = keel(p, &["mr", "confirm", "wu", "--as", "t", "--report", "docs/a.html", "--waive-review", RULING]);
        let t = text(&o);
        let row = |sha: &str| t.lines().find(|l| l.trim_start().starts_with(&sha[..10])).map(String::from);
        match row(&older) {
            Some(r) if r.contains(&format!("WAIVED not reviewed - {cap}")) => {}
            other => wrong.push(format!("{encoding:?}: older round row {other:?}")),
        }
        match row(&broken) {
            Some(r) if r.contains("unreadable") => {}
            other => wrong.push(format!("{encoding:?}: unreadable round row {other:?}")),
        }
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}
