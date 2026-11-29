//! The review schedule: rounds, caps, fix-PASS, bad schedules, unreadable notes.

compiled!();

use super::*;

#[test]
fn every_round_finding_a_blocker_runs_up_to_max_rounds_scoped_by_whole_range_rounds_and_ends_in_the_caps_waiver() {
    let blocker = r#"[{"location": "src/a.py:2", "claim": "a() is wrong", "severity": "blocker", "evidence": "e"}]"#;
    for set in SCHEDULES {
        let d = fixture();
        let p = d.path();
        let s = on_target(p, set);
        test_note(p);
        doc_note(p);
        let b = base(p);
        let mut tips = vec![head(p)];
        for n in 1..=s.max {
            let (prev, tip) = round_pair(&tips, n);
            let t = text(&ok(preflight(p)));
            assert!(t.contains(&s.announce(n, &b, &prev, &tip)), "{s:?} round {n}: {t}");
            let o = ok(write_cr(p, &["--verdict", "FAIL", "--findings", blocker]));
            let rec = note(p, "cr", "HEAD");
            assert_eq!((rec["round"].as_u64(), rec["scope"].as_str()), (Some(n as u64), Some(s.scope(n, &prev).as_str())), "{s:?}: {rec}");
            if n < s.max {
                assert!(text(&o).contains(&format!("review round {}", n + 1)), "{s:?}: {}", text(&o));
                refused(&write_cr(p, &["--verdict", "WAIVED"]), &["review cap", &format!("round {n} of {}", s.max)]);
                assert_eq!(note(p, "cr", "HEAD")["verdict"], "FAIL", "below the cap no waiver is written");
                tips.push(step(p, n + 1));
                doc_note(p);
            } else {
                assert!(text(&o).contains("review cap reached") && text(&o).contains(&s.cap(1)), "{s:?}: {}", text(&o));
            }
        }
        ok(write_cr(p, &["--verdict", "WAIVED"]));
        let rec = note(p, "cr", "HEAD");
        assert_eq!((rec["waiver"].as_str(), rec["round"].as_u64()), (Some(s.cap(1).as_str()), Some(s.max as u64)), "{s:?}: {rec}");
        assert_eq!(rec["findings"][0]["claim"], "a() is wrong", "the round's findings stay on the waiver: {rec}");
        let o = keel(p, &["verify-dod", "wu", "wu/e/a"]);
        assert_red(&o, "8·manual-review");
        assert!(text(&o).contains(&format!("WAIVED 3·review: {}", s.cap(1))) && text(&o).contains("- 1 failed"), "{}", text(&o));
        let o = keel(p, &["mr", "confirm", "wu", "--as", "t", "--report", "docs/a.html"]);
        refused(&o, &[&s.cap(1), "--accept-waiver", "blocker src/a.py:2: a() is wrong"]);
        let t = text(&o);
        for n in 1..=s.max {
            let (prev, tip) = round_pair(&tips, n);
            assert!(row(&t, &tip).contains(&s.tag(n, &prev)), "{s:?} round {n}: {t}");
        }
        sign_waived(p, "wu", "docs/a.html");
        ok(keel(p, &["verify-dod", "wu", "wu/e/a"]));

        // No round past the cap, not even under settings the branch commits for itself.
        let cfg = std::fs::read_to_string(p.join(".keel/config.toml")).unwrap();
        let own = Sched { max: s.max + 5, whole: s.max + 5, from: s.max + 5, fb: None };
        write(p, ".keel/config.toml", &format!("{cfg}[review]\n{}", own.lines()));
        commit(p, "a schedule of the branch's own");
        step(p, s.max + 1);
        let o = preflight(p);
        assert_red(&o, "0·review-cap");
        assert!(text(&o).contains(&s.no_round(s.max)), "{s:?}: {}", text(&o));
        refused(&write_cr(p, &["--verdict", "FAIL", "--blockers", "1"]), &[&format!("round {}", s.max + 1)]);
        assert!(!has_note(p, "cr", "HEAD"));
    }
}

#[test]
fn importants_earn_a_round_only_before_fix_importants_from_and_are_then_fixed_under_a_fix_pass() {
    for set in SCHEDULES {
        let d = fixture();
        let p = d.path();
        let s = on_target(p, set);
        test_note(p);
        let b = base(p);
        let mut tips = vec![head(p)];
        for n in 1..=s.from {
            let (prev, tip) = round_pair(&tips, n);
            let t = text(&ok(preflight(p)));
            assert!(t.contains(&s.announce(n, &b, &prev, &tip)), "{s:?} round {n}: {t}");
            ok(write_cr(p, &["--verdict", "FAIL", "--importants", "1"]));
            assert_eq!(note(p, "cr", "HEAD")["scope"].as_str(), Some(s.scope(n, &prev).as_str()), "{s:?} round {n}");
            tips.push(step(p, n + 1));
            if n < s.from {
                refused(&write_cr(p, &["--verdict", "PASS", "--fixes", &tip]), &[&format!("round {n}"), "importants"]);
                assert!(!has_note(p, "cr", "HEAD"), "a refused fix-PASS writes nothing");
            }
        }
        let (prev, rf) = round_pair(&tips, s.from);
        let o = preflight(p);
        assert_red(&o, "0·review-cap");
        assert!(text(&o).contains(&s.no_round(s.from)) && text(&o).contains(&format!("--fixes {rf}")), "{s:?}: {}", text(&o));
        refused(&write_cr(p, &["--verdict", "FAIL", "--blockers", "1"]), &[&format!("round {}", s.from + 1)]);
        assert!(!has_note(p, "cr", "HEAD"));
        if s.from > 1 {
            refused(&write_cr(p, &["--verdict", "PASS", "--fixes", &tips[0]]), &["latest"]);
        }
        ok(write_cr(p, &["--verdict", "PASS", "--fixes", &rf]));
        let rec = note(p, "cr", "HEAD");
        assert_eq!(
            (rec["fixes"].as_str(), rec["round"].as_u64(), rec["answers"]["importants"].as_u64()),
            (Some(rf.as_str()), Some(s.from as u64), Some(1)),
            "{rec}"
        );
        doc_note(p);
        let o = keel(p, &["verify-dod", "wu", "wu/e/a"]);
        assert_red(&o, "8·manual-review");
        assert!(text(&o).contains("- 1 failed"), "the merge check reads the fix-PASS as a PASS: {}", text(&o));
        let fix = head(p);
        let t = text(&ok(keel(p, &["mr", "confirm", "wu", "--as", "t", "--report", "docs/a.html"])));
        assert!(row(&t, &rf).contains(&s.tag(s.from, &prev)), "{s:?}: {t}");
        assert!(row(&t, &fix).contains(&format!("[fix-PASS of round {} on {}", s.from, &rf[..10])), "{s:?}: {t}");

        // A second fix has no round to go to.
        step(p, s.from + 2);
        refused(&write_cr(p, &["--verdict", "PASS", "--fixes", &rf]), &["second fix", "--waive-review"]);
        assert!(!has_note(p, "cr", "HEAD"));
        let o = preflight(p);
        assert_red(&o, "0·review-cap");
        assert!(text(&o).contains("--waive-review") && !text(&o).contains("--fixes"), "{s:?}: {}", text(&o));
    }
}

#[test]
fn a_fix_pass_after_a_nits_only_round_is_accepted_by_the_merge_check_and_listed_at_sign_off() {
    let d = fixture();
    let p = d.path();
    test_note(p);
    doc_note(p);
    let nits = r#"[{"location": "src/a.py:1", "finding": "a() could be named one()", "fixed": "renamed, in a fix-PASS"}]"#;
    ok(write_cr(p, &["--verdict", "PASS", "--nits", nits]));
    let c1 = head(p);
    assert_eq!(note(p, "cr", "HEAD")["nits"][0]["finding"], "a() could be named one()");
    write(p, "src/a.py", "def one():\n    return 1\n");
    write(p, "tests/test_a.py", "def test_one():\n    pass\n");
    commit(p, "fix the nit");
    test_note(p);
    doc_note(p);
    let c2 = head(p);
    refused(&write_cr(p, &["--verdict", "PASS", "--fixes", "HEAD"]), &["fixes"]);
    let o = ok(write_cr(p, &["--verdict", "PASS", "--fixes", &c1[..12]]));
    assert!(!text(&o).contains("review round"), "a fix-PASS is no round: {}", text(&o));
    let n = note(p, "cr", "HEAD");
    assert_eq!((n["verdict"].as_str(), n["fixes"].as_str(), n["round"].as_u64()), (Some("PASS"), Some(c1.as_str()), Some(1)), "{n}");
    assert_eq!((n["answers"]["importants"].as_u64(), n["answers"]["nits"].as_u64()), (Some(0), Some(1)), "{n}");
    let fix = git(p, &["diff", "--no-color", "--no-ext-diff", "--no-textconv", "--full-index", &c1, &c2, "--", "src/", "tests/"]);
    let hash = run("git", p, &["hash-object", "--stdin"], &fix);
    assert_eq!(n["fix_diff_hash"].as_str(), Some(String::from_utf8_lossy(&hash.stdout).trim()), "the fix's own code hash");

    let o = keel(p, &["verify-dod", "wu", "wu/e/a"]);
    assert_red(&o, "8·manual-review");
    assert!(text(&o).contains("- 1 failed"), "the merge check reads a fix-PASS as a PASS: {}", text(&o));
    let o = ok(keel(p, &["mr", "confirm", "wu", "--as", "t", "--report", "docs/a.html"]));
    let t = text(&o);
    assert!(row(&t, &c2).contains(&format!("[fix-PASS of round 1 on {}; no reviewers ran; changed: src/a.py, tests/test_a.py]", &c1[..10])), "{t}");
    assert!(row(&t, &c1).contains("[round 1, full]"), "{t}");
    ok(keel(p, &["verify-dod", "wu", "wu/e/a"]));
    git(p, &["switch", "-q", "epic/e"]);
    ok(run("git", p, &["merge", "--no-ff", "-m", "merge wu a", "wu/e/a"], ""));
}

/// A target that sets only max_rounds: the other two keys keep their default values, lowered to the
/// cap where they are above it.
#[test]
fn max_rounds_alone_on_the_target_moves_the_cap_and_the_other_keys_keep_their_default_values() {
    for max in [DEFAULTS.max + 3, 1] {
        let s = DEFAULTS.capped(max);
        let d = fixture();
        let p = d.path();
        git(p, &["switch", "-q", "epic/e"]);
        let cfg = std::fs::read_to_string(p.join(".keel/config.toml")).unwrap();
        write(p, ".keel/config.toml", &format!("{cfg}[review]\nmax_rounds = {max}\n"));
        commit(p, "the target's cap");
        git(p, &["switch", "-q", "wu/e/a"]);
        test_note(p);
        let b = base(p);
        let mut tips = vec![head(p)];
        for n in 1..=max {
            let (prev, tip) = round_pair(&tips, n);
            assert!(text(&ok(preflight(p))).contains(&s.announce(n, &b, &prev, &tip)), "{s:?} round {n}");
            let o = ok(write_cr(p, &["--verdict", "FAIL", "--blockers", "1"]));
            if n < max {
                tips.push(step(p, n + 1));
            } else {
                assert!(text(&o).contains("review cap reached"), "{}", text(&o));
            }
        }
        ok(write_cr(p, &["--verdict", "WAIVED"]));
        assert_eq!(note(p, "cr", "HEAD")["waiver"], s.cap(1).as_str());

        // Code review round 2, N5: a target git names another way still reads its committed settings.
        let o = ok(keel(p, &["preflight", "wu", "wu/e/a", "--target", ":/the target's cap"]));
        assert!(text(&o).contains(&format!("review round {max} of {max}")), "a re-run on the tip is its round again: {}", text(&o));
        // B16: a target naming no commit is an error that names it (here the merge-base meets it first;
        // the policy reader's own rule is pinned by its unit test, the_policy_of_a_target_naming_no_commit_is_an_error).
        let o = keel(p, &["preflight", "wu", "wu/e/a", "--target", "no-such-ref"]);
        assert!(!o.status.success() && !text(&o).contains("review round") && text(&o).contains("no-such-ref"), "{}", text(&o));
    }
}

#[test]
fn a_bad_schedule_on_the_target_is_red_naming_its_key_and_blocks_the_review_never_the_sign_off() {
    for (lines, want) in [("modules = [\"src/*\"]\nrubric = \"r.md\"\n".to_string(), DEFAULTS.max), (Sched { max: 2, whole: 2, from: 1, fb: None }.lines(), 2)]
    {
        let d = fixture();
        let p = d.path();
        target_schedule(p, &lines);
        test_note(p);
        assert!(text(&ok(preflight(p))).contains(&format!("review round 1 of {want}")), "{lines}");
    }
    for (lines, key) in [
        ("max_rounds = 0\n", "max_rounds = 0"),
        ("max_rounds = -1\n", "max_rounds = -1"),
        ("whole_range_rounds = \"3\"\n", "whole_range_rounds = \"3\""),
        ("fix_importants_from = 2.5\n", "fix_importants_from = 2.5"),
        ("max_rounds = 99999999999\n", "max_rounds = 99999999999"),
        ("max_rounds = 3\nwhole_range_rounds = 4\n", "whole_range_rounds = 4"),
        ("max_rounds = 3\nfix_importants_from = 5\n", "fix_importants_from = 5"),
        ("max_round = 3\n", "max_round"),
    ] {
        let d = fixture();
        let p = d.path();
        target_schedule(p, lines);
        test_note(p);
        let o = preflight(p);
        assert_red(&o, "0·review-cap");
        assert!(text(&o).contains(key) && !text(&o).contains("review round 1"), "{lines}: {}", text(&o));
        refused(&write_cr(p, &["--verdict", "PASS"]), &[key]);
        assert!(!has_note(p, "cr", "HEAD"), "{lines}");
        if lines == "max_rounds = 0\n" {
            // It blocks the review, never the owner's sign-off: the history then tags by the default values.
            doc_note(p);
            let o = ok(waive_at_sign_off(p, "wu", "docs/a.html", RULING));
            assert!(text(&o).contains("max_rounds = 0") && text(&o).contains("tags its rounds by the default schedule"), "{}", text(&o));
            ok(keel(p, &["verify-dod", "wu", "wu/e/a"]));
        }
    }
}

/// UC-GATE-1: a bad schedule never lands through a commit keel judges.
#[test]
fn a_bad_schedule_staged_is_refused_by_the_pre_commit_hook_and_keel_mr_commit() {
    let d = fixture();
    let p = d.path();
    git(p, &["switch", "-q", "epic/e"]);
    let cfg = std::fs::read_to_string(p.join(".keel/config.toml")).unwrap();
    let before = head(p);
    for (lines, key) in [
        ("max_rounds = 0\n", "max_rounds = 0"),
        ("max_rounds = 3\nwhole_range_rounds = 4\n", "whole_range_rounds = 4"),
        ("max_rounds = 4\nfix_importants_from = 5\n", "fix_importants_from = 5"),
        ("whole_range = 2\n", "whole_range"),
    ] {
        write(p, ".keel/config.toml", &format!("{cfg}[review]\n{lines}"));
        git(p, &["add", "-A"]);
        let o = run("git", p, &["commit", "-qm", "a bad schedule"], "");
        assert!(!o.status.success() && text(&o).contains("the staged .keel/config.toml is refused") && text(&o).contains(key), "{lines}: {}", text(&o));
        let o = keel(p, &["mr", "commit", "-m", "a bad schedule", "--as", "t"]);
        assert!(!o.status.success() && text(&o).contains(key) && text(&o).contains("fix ->"), "{lines}: {}", text(&o));
        assert_eq!(head(p), before, "{lines}: nothing landed");
    }
    write(p, ".keel/config.toml", &format!("{cfg}[review]\n{}", Sched { max: 4, whole: 3, from: 3, fb: None }.lines()));
    git(p, &["add", "-A"]);
    ok(run("git", p, &["commit", "-qm", "a good schedule"], ""));
}

/// Old notes stay as written: rounds recorded under another schedule (here each one's scope `full`)
/// are counted on the target's current settings, and the gate never reads round or scope.
#[test]
fn rounds_recorded_under_another_schedule_count_on_the_targets_settings_and_still_pass_the_gate() {
    for set in SCHEDULES {
        let d = fixture();
        let p = d.path();
        let s = on_target(p, set);
        test_note(p);
        let mut tips = vec![head(p)];
        for n in 1..=s.max {
            ok(write_cr(p, &["--verdict", "FAIL", "--blockers", "1"]));
            edit_note(p, "cr", &tips[n as usize - 1], |x| x["scope"] = json!("full"));
            tips.push(step(p, n + 1));
        }
        doc_note(p);
        let o = preflight(p);
        assert_red(&o, "0·review-cap");
        let t = text(&o);
        assert!(t.contains(&s.no_round(s.max)) && t.contains("--waive-review") && !t.contains("--fixes"), "{s:?}: {t}");
        let preview = text(&keel(p, &["mr", "confirm", "wu", "--as", "t", "--report", "docs/a.html", "--waive-review", RULING]));
        for n in 1..=s.max {
            let (prev, tip) = round_pair(&tips, n);
            let want =
                if n <= s.whole { format!("[round {n}, full]") } else { format!("[round {n}, since {}; the note records round {n}, full]", &prev[..10]) };
            assert!(row(&preview, &tip).contains(&want), "{s:?} round {n}: {preview}");
        }
        ok(waive_at_sign_off(p, "wu", "docs/a.html", RULING));
        ok(keel(p, &["verify-dod", "wu", "wu/e/a"]));
    }
}

#[test]
fn a_merged_wus_rounds_do_not_count_for_its_epic() {
    let s = DEFAULTS;
    let d = fixture();
    let p = d.path();
    test_note(p);
    doc_note(p);
    for n in 1..s.max {
        ok(write_cr(p, &["--verdict", "FAIL", "--blockers", "1"]));
        step(p, n + 1);
        doc_note(p);
    }
    ok(write_cr(p, &["--verdict", "PASS"]));
    assert_eq!(note(p, "cr", "HEAD")["round"], s.max);
    sign(p, "wu", "docs/a.html");
    git(p, &["switch", "-q", "epic/e"]);
    ok(run("git", p, &["merge", "--no-ff", "-m", "merge wu a", "wu/e/a"], ""));
    write(p, "docs/result.html", "<p>result</p>");
    commit(p, "close epic");
    ok(run(env!("CARGO_BIN_EXE_keel"), p, &["notes", "write", "test"], EPIC_TESTS));
    let o = ok(keel(p, &["preflight", "epic", "epic/e"]));
    assert!(text(&o).contains(&whole(1, s.max, &git(p, &["merge-base", "main", "HEAD"]), &head(p))), "{}", text(&o));
    ok(write_cr(p, &["--verdict", "PASS"]));
    assert_eq!(note(p, "cr", "HEAD")["round"], 1);
}

#[test]
fn the_writer_records_the_rounds_lists_and_takes_the_counts_from_its_findings() {
    let d = fixture();
    let p = d.path();
    // Two rounds are run below: a schedule that has them, set on the target.
    target_schedule(p, &Sched { max: 2, whole: 1, from: 2, fb: None }.lines());
    test_note(p);
    let findings = r#"[{"location": "src/a.py:2", "claim": "wrong", "severity": "blocker", "evidence": "e"},
        {"location": "src/a.py:1", "claim": "costly", "severity": "important", "evidence": "e", "waived": "owner: tracked as B9"}]"#;
    let refuted = r#"[{"location": "src/a.py:1", "claim": "slow", "why": "src/a.py:1 is O(1)"}]"#;
    let nits = r#"[{"location": "src/a.py:1", "finding": "naming", "waived": "taste"}]"#;
    let fleet = r#"{"dimensions": ["correctness", "efficiency"], "finders": 2}"#;
    for (args, needle) in [
        (&["--verdict", "PASS", "--findings", findings][..], "blocker"),
        (&["--verdict", "FAIL", "--findings", findings, "--blockers", "0"], "--blockers"),
        (&["--verdict", "FAIL", "--findings", findings, "--importants", "1"], "--importants"),
        (&["--verdict", "FAIL", "--findings", "\"prose\""], "--findings"),
        (&["--verdict", "FAIL", "--refuted", "{}"], "--refuted"),
        (&["--verdict", "FAIL", "--nits", "[1"], "--nits"),
        (&["--verdict", "FAIL", "--fleet", "[]"], "--fleet"),
        (&["--verdict", "FAIL", "--findings", r#"[{"claim": "x", "severity": "nit"}]"#], "severity"),
        (&["--verdict", "FAIL", "--findings", "--nits", "[]"], "--findings"),
    ] {
        let o = write_cr(p, args);
        assert!(!o.status.success() && text(&o).contains(needle), "{args:?}: {}", text(&o));
        assert!(!has_note(p, "cr", "HEAD"), "{args:?} wrote a note");
    }
    ok(write_cr(p, &["--verdict", "FAIL", "--findings", findings, "--refuted", refuted, "--nits", nits, "--fleet", fleet, "--blockers", "1"]));
    let n = note(p, "cr", "HEAD");
    assert_eq!((n["blockers"].as_u64(), n["importants"].as_u64()), (Some(1), Some(0)), "a waived important is not open: {n}");
    assert_eq!(
        (n["findings"][1]["waived"].as_str(), n["refuted"][0]["why"].as_str(), n["nits"][0]["finding"].as_str(), n["fleet"]["finders"].as_u64()),
        (Some("owner: tracked as B9"), Some("src/a.py:1 is O(1)"), Some("naming"), Some(2)),
        "{n}"
    );

    // A fix-PASS ran no reviewers: it records none of the lists.
    step(p, 2);
    ok(write_cr(p, &["--verdict", "PASS"]));
    let c2 = head(p);
    step(p, 3);
    for list in ["--findings", "--refuted", "--nits"] {
        refused(&write_cr(p, &["--verdict", "PASS", "--fixes", &c2, list, "[]"]), &[list]);
    }
    refused(&write_cr(p, &["--verdict", "PASS", "--fixes", &c2, "--fleet", "{}"]), &["--fleet"]);
}

#[test]
fn an_unreadable_earlier_note_stops_the_schedule_and_shows_in_the_history() {
    let d = fixture();
    let p = d.path();
    test_note(p);
    git(p, &["notes", "--ref=cr", "add", "-f", "-m", "{not json", "HEAD"]);
    let c1 = head(p);
    step(p, 2);
    let o = preflight(p);
    assert_red(&o, "0·review-cap");
    assert!(text(&o).contains(&c1[..10]) && text(&o).contains("unreadable"), "{}", text(&o));
    refused(&write_cr(p, &["--verdict", "PASS"]), &[&c1[..10], "unreadable"]);
    assert!(!has_note(p, "cr", "HEAD"));

    // A note git lists but cannot print (its blob is gone) is an unreadable row, never dropped.
    git(p, &["notes", "--ref=cr", "add", "-f", "-m", r#"{"lost": true}"#, &c1]);
    let blob = git(p, &["notes", "--ref=cr", "list", &c1]);
    std::fs::remove_file(p.join(".git/objects").join(&blob[..2]).join(&blob[2..])).unwrap();
    doc_note(p);
    let o = keel(p, &["mr", "confirm", "wu", "--as", "t", "--report", "docs/a.html", "--waive-review", RULING]);
    assert!(row(&text(&o), &c1).contains("unreadable"), "{}", text(&o));
}

#[test]
fn a_cr_note_whose_fixes_names_no_full_commit_is_unreadable_and_never_reaches_git() {
    // Code review round 1, B1: a note's `fixes` went unchecked into `git diff`, so `--output=<path>`
    // made every sign-off create or truncate that file.
    for bad in ["--output=.keel/config.toml", "HEAD~1", " "] {
        let d = fixture();
        let p = d.path();
        test_note(p);
        let c1 = head(p);
        let forged = json!({"schema": "cr/v1", "tip": c1, "base": base(p), "branch": null, "committer": "x", "timestamp": 0,
            "verdict": "PASS", "blockers": 0, "importants": 0, "code_diff_hash": "h", "fixes": bad});
        git(p, &["notes", "--ref=cr", "add", "-f", "-m", &forged.to_string(), &c1]);
        step(p, 2);
        doc_note(p);
        let cfg = std::fs::read_to_string(p.join(".keel/config.toml")).unwrap();
        let o = keel(p, &["mr", "confirm", "wu", "--as", "t", "--report", "docs/a.html", "--waive-review", RULING]);
        assert_eq!(std::fs::read_to_string(p.join(".keel/config.toml")).unwrap(), cfg, "fixes {bad:?} reached git: {}", text(&o));
        assert!(row(&text(&o), &c1).contains("unreadable"), "fixes {bad:?}: {}", text(&o));
        let o = preflight(p);
        assert_red(&o, "0·review-cap");
        assert!(text(&o).contains(&c1[..10]) && text(&o).contains("unreadable"), "fixes {bad:?}: {}", text(&o));
    }
}

#[test]
fn no_fix_line_names_a_round_the_schedule_refuses() {
    for set in SCHEDULES {
        // Code review round 1, B2: after a blocker in the last round a fix-PASS named a round past
        // the cap, which never runs.
        let d = fixture();
        let p = d.path();
        let s = on_target(p, set);
        test_note(p);
        let mut tips = vec![head(p)];
        for n in 1..=s.max {
            ok(write_cr(p, &["--verdict", "FAIL", "--blockers", "1"]));
            tips.push(step(p, n + 1));
        }
        let last = tips[s.max as usize - 1].clone();
        let o = write_cr(p, &["--verdict", "PASS", "--fixes", &last]);
        refused(&o, &["--verdict WAIVED", &last[..10], "--waive-review"]);
        assert!(!text(&o).contains(&format!("round {} on the fix", s.max + 1)), "{s:?}: {}", text(&o));

        // B3: a FAIL with nothing counted in round fix_importants_from. No round follows it and no
        // fix-PASS answers it, so every refusal names the owner's waiver.
        let d = fixture();
        let p = d.path();
        let s = on_target(p, set);
        test_note(p);
        for n in 1..s.from {
            ok(write_cr(p, &["--verdict", "FAIL", "--blockers", "1"]));
            step(p, n + 1);
        }
        let o = ok(write_cr(p, &["--verdict", "FAIL"]));
        assert!(text(&o).contains("--waive-review"), "{s:?}: {}", text(&o));
        let rf = head(p);
        step(p, s.from + 1);
        doc_note(p);
        let o = preflight(p);
        assert_red(&o, "0·review-cap");
        assert!(text(&o).contains("--waive-review") && !text(&o).contains("--fixes"), "{s:?}: {}", text(&o));
        let o = write_cr(p, &["--verdict", "PASS", "--fixes", &rf]);
        refused(&o, &["--waive-review"]);
        assert!(!text(&o).contains(&format!("round {} on the fix", s.from + 1)), "{s:?}: {}", text(&o));
    }
}

#[test]
fn a_fix_pass_answers_a_failed_round_only_with_a_code_fix_and_never_replaces_a_reviewed_note() {
    // And a schedule whose fix_importants_from is 1, where no round follows a round 1 without a blocker.
    for set in SCHEDULES.into_iter().chain([Some(Sched { max: 3, whole: 1, from: 1, fb: None })]) {
        // Code review round 2, B1: a docs-only commit after a FAIL with importants in round
        // fix_importants_from fixed nothing.
        let d = fixture();
        let p = d.path();
        let s = on_target(p, set);
        test_note(p);
        for n in 1..s.from {
            ok(write_cr(p, &["--verdict", "FAIL", "--blockers", "1"]));
            step(p, n + 1);
        }
        ok(write_cr(p, &["--verdict", "FAIL", "--importants", "2"]));
        let rf = head(p);
        write(p, "docs/a.html", "<p>a, reworded</p>");
        commit(p, "docs only");
        test_note(p);
        refused(&write_cr(p, &["--verdict", "PASS", "--fixes", &rf]), &["no code path changed", &rf[..10]]);
        assert!(!has_note(p, "cr", "HEAD"), "a refused fix-PASS writes nothing");
        step(p, s.from + 1);
        ok(write_cr(p, &["--verdict", "PASS", "--fixes", &rf]));

        // B2: the tip's own reviewed note is the latest round; a fix-PASS never overwrites it. It
        // needs a round 2 after a round 1 that found no blocker.
        if !s.follows(1, 0) {
            continue;
        }
        let d = fixture();
        let p = d.path();
        on_target(p, set);
        test_note(p);
        ok(write_cr(p, &["--verdict", "PASS", "--nits", r#"[{"location": "src/a.py:1", "finding": "n"}]"#]));
        let r1 = head(p);
        let t = step(p, 2);
        ok(write_cr(p, &["--verdict", "FAIL", "--blockers", "1"]));
        refused(&write_cr(p, &["--verdict", "PASS", "--fixes", &r1]), &[&t[..10], "round 2"]);
        let n = note(p, "cr", "HEAD");
        assert_eq!((n["verdict"].as_str(), n["blockers"].as_u64()), (Some("FAIL"), Some(1)), "the reviewed note stays: {n}");
    }
}

#[test]
fn a_notes_ref_git_cannot_list_is_an_error_never_no_note() {
    let d = fixture();
    let p = d.path();
    test_note(p);
    doc_note(p);
    let blob = run("git", p, &["hash-object", "-w", "--stdin"], "not a notes tree");
    let blob = String::from_utf8_lossy(&blob.stdout).trim().to_string();
    git(p, &["update-ref", "refs/notes/cr", &blob]);
    let o = keel(p, &["mr", "confirm", "wu", "--as", "t", "--report", "docs/a.html", "--waive-review", RULING]);
    let t = text(&o);
    assert!(!o.status.success() && !t.contains("is WAIVED:") && t.contains("notes --ref=cr list"), "{t}");
    let o = keel(p, &["verify-dod", "wu", "wu/e/a"]);
    let t = text(&o);
    assert!(!o.status.success() && t.contains("1·notes") && t.contains("cannot be read") && !t.contains("no cr/v1 note"), "{t}");
}

#[test]
fn the_archived_doc_list_ignores_the_signature_lines_git_log_would_print() {
    let d = fixture();
    let p = d.path();
    let k = TempDir::new().unwrap();
    ok(run("ssh-keygen", k.path(), &["-q", "-t", "ed25519", "-N", "", "-f", "signer"], ""));
    let key = k.path().join("signer");
    let public = std::fs::read_to_string(k.path().join("signer.pub")).unwrap();
    std::fs::write(k.path().join("signers"), format!("t@t {}\n", public.split_whitespace().take(2).collect::<Vec<_>>().join(" "))).unwrap();
    for (k_, v) in
        [("gpg.format", "ssh"), ("user.signingkey", key.to_str().unwrap()), ("gpg.ssh.allowedSignersFile", k.path().join("signers").to_str().unwrap())]
    {
        git(p, &["config", k_, v]);
    }
    write(p, "docs/work/plan.html", "<p>plan</p>");
    commit(p, "wu plan");
    git(p, &["rm", "-q", "docs/work/plan.html"]);
    write(p, "docs/decisions/d.html", "<p>why</p>");
    git(p, &["add", "-A"]);
    git(p, &["commit", "-q", "-S", "-m", "signed: distill + archive the plan"]);
    git(p, &["config", "log.showSignature", "true"]);
    let shown = git(p, &["log", "-1"]);
    assert!(shown.to_lowercase().contains("signature"), "git log prints signature lines here: {shown}");
    ok(keel(p, &["notes", "write", "doc", "--distill", "docs/work/plan.html=docs/decisions/d.html"]));
    let n = note(p, "doc", "HEAD");
    let paths: Vec<&str> = n["changes"].as_array().unwrap().iter().map(|c| c["path"].as_str().unwrap()).collect();
    assert_eq!(paths, ["docs/a.html", "docs/decisions/d.html", "docs/work/plan.html"], "{n}");
}

/// Independent text review round 1, I: a later commit that changes no code path since the last cr
/// note needs no round: the fix-PASS carries over it, even on top of a fix-PASS; a code change does not.
#[test]
fn a_commit_that_changes_no_code_since_the_last_cr_note_gets_a_fix_pass_even_on_a_fix_pass() {
    let d = fixture();
    let p = d.path();
    test_note(p);
    ok(write_cr(p, &["--verdict", "PASS", "--nits", r#"[{"location": "src/a.py:1", "finding": "naming", "fixed": "renamed"}]"#]));
    let c1 = head(p);
    step(p, 2);
    ok(write_cr(p, &["--verdict", "PASS", "--fixes", &c1]));
    write(p, "docs/a.html", "<p>a, with its result</p>");
    commit(p, "the result report, after the fix-PASS");
    test_note(p);
    doc_note(p);
    ok(write_cr(p, &["--verdict", "PASS", "--fixes", &c1]));
    let n = note(p, "cr", "HEAD");
    assert_eq!((n["fixes"].as_str(), n["round"].as_u64()), (Some(c1.as_str()), Some(1)), "{n}");
    assert_red(&keel(p, &["verify-dod", "wu", "wu/e/a"]), "8·manual-review");
    sign(p, "wu", "docs/a.html");
    ok(keel(p, &["verify-dod", "wu", "wu/e/a"]));

    // A code change after it is a second fix: it needs a round.
    step(p, 3);
    refused(&write_cr(p, &["--verdict", "PASS", "--fixes", &c1]), &["fix-PASS", "second fix"]);
    assert!(!has_note(p, "cr", "HEAD"));
}

/// A failed round stays failed: a docs-only commit after it fixes nothing, so it gets no PASS.
#[test]
fn a_commit_that_changes_no_code_after_a_failed_round_gets_no_fix_pass_it_could_not_get_anyway() {
    for set in SCHEDULES {
        let d = fixture();
        let p = d.path();
        let s = on_target(p, set);
        test_note(p);
        ok(write_cr(p, &["--verdict", "FAIL", "--importants", "1"]));
        let c1 = head(p);
        write(p, "docs/a.html", "<p>a, reworded</p>");
        commit(p, "docs only");
        test_note(p);
        // Before fix_importants_from the importants need a round; from it, a fix in code.
        let why = if s.from > 1 { "importants" } else { "no code path changed" };
        refused(&write_cr(p, &["--verdict", "PASS", "--fixes", &c1]), &["round 1", why]);
    }
}

/// Independent text review round 2, I1: from `fix_importants_from` a second code fix after a
/// fix-PASS has no round to go to, so the refusal names the owner's waiver, never a round preflight
/// would refuse.
#[test]
fn a_second_code_fix_after_a_fix_pass_from_fix_importants_from_points_at_the_owners_waiver_not_a_refused_round() {
    for set in SCHEDULES {
        let d = fixture();
        let p = d.path();
        let s = on_target(p, set);
        test_note(p);
        for n in 1..s.from {
            ok(write_cr(p, &["--verdict", "FAIL", "--blockers", "1"]));
            step(p, n + 1);
        }
        ok(write_cr(p, &["--verdict", "FAIL", "--importants", "1"]));
        let rf = head(p);
        step(p, s.from + 1);
        ok(write_cr(p, &["--verdict", "PASS", "--fixes", &rf]));
        step(p, s.from + 2);
        let o = write_cr(p, &["--verdict", "PASS", "--fixes", &rf]);
        refused(&o, &["second fix", "--waive-review"]);
        assert!(!text(&o).contains(&format!("run review round {}", s.from + 1)), "{s:?}: no such round: {}", text(&o));
        // Preflight's refusal names the same way out, never the fix-PASS the writer refuses here.
        let o = preflight(p);
        assert_red(&o, "0·review-cap");
        assert!(text(&o).contains("--waive-review") && !text(&o).contains("--fixes"), "{s:?}: {}", text(&o));
    }
}
