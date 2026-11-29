//! Back-merges of the epic: never a fix of the WU and never its own change.

compiled!();

use super::*;

/// Code that reached the epic from another branch, by itself, without this WU's commits.
fn epic_code(p: &Path, file: &str) {
    git(p, &["switch", "-q", "epic/e"]);
    write(p, file, "def other():\n    return 0\n");
    commit(p, &format!("another WU's reviewed {file}"));
    git(p, &["switch", "-q", "wu/e/a"]);
}

/// Epic code review round 1, B1: a WU that back-merges its epic (DEC-29) did not change what the
/// merge brought. "Code changed since a round" and a round's scope past whole_range_rounds count only the branch's
/// own changes: its first-parent commits, a merge only for what it resolved itself.
#[test]
fn a_back_merge_of_the_epic_is_no_fix_of_this_wu_and_no_part_of_its_last_fix() {
    // A fix-PASS carries over a back-merge, and the sign-off lists only the WU's own files.
    let d = fixture();
    let p = d.path();
    test_note(p);
    doc_note(p);
    ok(write_cr(p, &["--verdict", "PASS", "--nits", r#"[{"location": "src/a.py:1", "finding": "naming", "fixed": "renamed"}]"#]));
    let c1 = head(p);
    write(p, "src/a.py", "def one():\n    return 1\n");
    commit(p, "fix the nit");
    test_note(p);
    doc_note(p);
    ok(write_cr(p, &["--verdict", "PASS", "--fixes", &c1]));
    epic_code(p, "src/b.py");
    git(p, &["merge", "-q", "--no-ff", "-m", "back-merge the epic", "epic/e"]);
    test_note(p);
    doc_note(p);
    let m = head(p);
    ok(write_cr(p, &["--verdict", "PASS", "--fixes", &c1]));
    assert_eq!(note(p, "cr", "HEAD")["fixes"].as_str(), Some(c1.as_str()));
    let t = text(&ok(keel(p, &["mr", "confirm", "wu", "--as", "t", "--report", "docs/a.html"])));
    assert!(row(&t, &m).contains(&format!("[fix-PASS of round 1 on {}; no reviewers ran; changed: src/a.py]", &c1[..10])), "{t}");

    // What a merge resolves itself is the branch's own change: a second fix.
    epic_code(p, "src/c.py");
    git(p, &["merge", "-q", "--no-ff", "--no-commit", "epic/e"]);
    write(p, "src/a.py", "def one():\n    return 2\n");
    commit(p, "back-merge the epic, changing a.py in the merge");
    test_note(p);
    refused(&write_cr(p, &["--verdict", "PASS", "--fixes", &c1]), &["second fix"]);

    // Past whole_range_rounds the scope names only the branch's own changes since the last reviewed
    // commit.
    for set in SCHEDULES {
        let d = fixture();
        let p = d.path();
        let s = on_target(p, set);
        test_note(p);
        let mut last = String::new();
        for n in 1..=s.whole {
            ok(write_cr(p, &["--verdict", "FAIL", "--blockers", "1"]));
            last = head(p);
            step(p, n + 1);
        }
        epic_code(p, "src/b.py");
        git(p, &["merge", "-q", "--no-ff", "-m", "back-merge the epic", "epic/e"]);
        test_note(p);
        let tip = head(p);
        let t = text(&ok(preflight(p)));
        assert!(t.contains(&last_fix(s.whole + 1, s.max, &last, &tip)), "{s:?}: {t}");
        assert!(t.contains("changed: src/a.py") && !t.contains("src/b.py"), "the scope is the WU's own fix, never the merged code: {t}");
        let fix = git(p, &["rev-parse", "HEAD^1"]);
        assert!(
            t.contains(&format!(
                "git diff-tree -r --no-renames -p --end-of-options {last} {fix} -- src/ tests/ ; git diff-tree -r --no-renames -p --end-of-options "
            )),
            "{t}"
        );
        assert!(t.contains(&format!(" {tip} -- src/ tests/; changed: src/a.py (")), "{t}");
        // The printed commands, run as printed, show exactly the listed files.
        let commands = t.split("its parents: ").nth(1).and_then(|r| r.split("; changed:").next()).unwrap();
        let shown = String::from_utf8(run("sh", p, &["-c", commands], "").stdout).unwrap();
        let files: Vec<&str> = shown.lines().filter_map(|l| l.strip_prefix("diff --git a/")).map(|l| l.split(' ').next().unwrap()).collect();
        assert_eq!(files, ["src/a.py"], "{shown}");
    }
}

/// A 20-line code file both the epic and the WU hold: put on the epic, back-merged into the WU.
fn shared_file(p: &Path) {
    git(p, &["switch", "-q", "epic/e"]);
    write(p, "src/shared.py", &(1..=20).map(|i| format!("x{i} = {i}\n")).collect::<String>());
    commit(p, "a shared file");
    git(p, &["switch", "-q", "wu/e/a"]);
    git(p, &["merge", "-q", "--no-ff", "-m", "back-merge the shared file", "epic/e"]);
}

/// Line `n` of the shared file set to `v`, on the current branch.
fn edit_shared(p: &Path, n: usize, v: &str) {
    let body: String = (1..=20).map(|i| if i == n { format!("x{i} = {v}\n") } else { format!("x{i} = {i}\n") }).collect();
    let current = std::fs::read_to_string(p.join("src/shared.py")).unwrap();
    let merged: String =
        current.lines().zip(body.lines()).enumerate().map(|(i, (c, b))| if i + 1 == n { format!("{b}\n") } else { format!("{c}\n") }).collect();
    write(p, "src/shared.py", &merged);
}

/// The epic changes another hunk of the shared file; the WU back-merges it cleanly.
fn epic_edits_shared_and_back_merge(p: &Path) {
    git(p, &["switch", "-q", "epic/e"]);
    edit_shared(p, 19, "\"epic\"");
    commit(p, "the epic changes line 19 of the shared file");
    git(p, &["switch", "-q", "wu/e/a"]);
    git(p, &["merge", "-q", "--no-ff", "-m", "back-merge the epic", "epic/e"]);
}

/// Epic code review round 2, B1: a clean back-merge whose epic and WU edited different hunks of one
/// code file changed nothing of the WU's own: the merge matches git's automatic merge of its parents.
#[test]
fn a_clean_back_merge_into_a_file_the_wu_also_changed_is_no_change_of_its_own() {
    // After a fix-PASS, the fix-PASS carries over such a back-merge.
    let d = fixture();
    let p = d.path();
    let c1 = fix_passed_wu_on_shared_file(p, "", 2);
    epic_edits_shared_and_back_merge(p);
    test_note(p);
    doc_note(p);
    ok(write_cr(p, &["--verdict", "PASS", "--fixes", &c1]));

    // Past whole_range_rounds the scope's files are those of the diff it prints: the WU's fix, not the merge.
    let d = fixture();
    let p = d.path();
    let s = on_target(p, Some(Sched { max: 4, whole: 2, from: 3, fb: None }));
    shared_file(p);
    edit_shared(p, 2, "\"wu\"");
    commit(p, "the WU changes line 2 of the shared file");
    test_note(p);
    for n in 1..=s.whole {
        ok(write_cr(p, &["--verdict", "FAIL", "--blockers", "1"]));
        step(p, n + 1);
    }
    epic_edits_shared_and_back_merge(p);
    test_note(p);
    let t = text(&ok(preflight(p)));
    assert!(t.contains("changed: src/a.py (") && !t.contains("src/shared.py"), "the merged hunk is the epic's, not the WU's: {t}");
}

/// A WU whose round 1 passed with a nit and whose fix carries a fix-PASS, both on top of the shared
/// file (with `attrs` as .gitattributes on the epic) and the WU's own edit of line `wu_line`.
/// Returns the round-1 commit.
fn fix_passed_wu_on_shared_file(p: &Path, attrs: &str, wu_line: usize) -> String {
    if !attrs.is_empty() {
        git(p, &["switch", "-q", "epic/e"]);
        write(p, ".gitattributes", attrs);
        commit(p, "attributes");
        git(p, &["switch", "-q", "wu/e/a"]);
    }
    shared_file(p);
    edit_shared(p, wu_line, "\"wu\"");
    commit(p, "the WU changes the shared file");
    test_note(p);
    doc_note(p);
    ok(write_cr(p, &["--verdict", "PASS", "--nits", r#"[{"location": "src/a.py:1", "finding": "naming", "fixed": "renamed"}]"#]));
    let c1 = head(p);
    write(p, "src/a.py", "def one():\n    return 1\n");
    commit(p, "fix the nit");
    test_note(p);
    doc_note(p);
    ok(write_cr(p, &["--verdict", "PASS", "--fixes", &c1]));
    c1
}

/// The epic changes line `n` of the shared file to `v`, back on the WU branch; the caller merges.
fn epic_edits_shared(p: &Path, n: usize, v: &str) {
    git(p, &["switch", "-q", "epic/e"]);
    edit_shared(p, n, v);
    commit(p, &format!("the epic changes line {n} of the shared file"));
    git(p, &["switch", "-q", "wu/e/a"]);
}

/// Epic code review round 3, B1 and B2 (owner ruling 2026-11-13, the exact rule): a merge is the
/// branch's own change only where the real merge differs from git's automatic merge of its parents.
#[test]
fn a_clean_back_merge_of_edits_two_lines_apart_is_no_change_of_the_wus_own() {
    // --cc joins edits within 3 lines into one hunk; git's automatic merge resolves them cleanly.
    let d = fixture();
    let p = d.path();
    let c1 = fix_passed_wu_on_shared_file(p, "", 10);
    epic_edits_shared(p, 12, "\"epic\"");
    git(p, &["merge", "-q", "--no-ff", "-m", "back-merge the epic", "epic/e"]);
    test_note(p);
    doc_note(p);
    ok(write_cr(p, &["--verdict", "PASS", "--fixes", &c1]));
}

/// Epic code review round 3, B2: a code file git diffs as binary (-diff), where --cc has no hunk filter.
#[test]
fn a_clean_back_merge_of_a_file_marked_minus_diff_is_no_change_of_the_wus_own() {
    let d = fixture();
    let p = d.path();
    let c1 = fix_passed_wu_on_shared_file(p, "src/shared.py -diff\n", 2);
    epic_edits_shared(p, 19, "\"epic\"");
    git(p, &["merge", "-q", "--no-ff", "-m", "back-merge the epic", "epic/e"]);
    test_note(p);
    doc_note(p);
    ok(write_cr(p, &["--verdict", "PASS", "--fixes", &c1]));
}

/// The exact rule still counts what a merge resolved by hand: a second fix.
#[test]
fn a_merge_that_resolves_a_conflict_by_hand_is_the_branchs_own_change() {
    let d = fixture();
    let p = d.path();
    let c1 = fix_passed_wu_on_shared_file(p, "", 5);
    epic_edits_shared(p, 5, "\"epic\"");
    assert!(!run("git", p, &["merge", "-q", "--no-ff", "-m", "back-merge the epic", "epic/e"], "").status.success(), "a conflict");
    edit_shared(p, 5, "\"both\"");
    git(p, &["add", "-A"]);
    git(p, &["commit", "-qm", "back-merge the epic, resolving line 5"]);
    test_note(p);
    let o = write_cr(p, &["--verdict", "PASS", "--fixes", &c1]);
    refused(&o, &["second fix"]);
}

/// Epic code review round 4, B-1: git's automatic merge reads the attributes the real merge read (the
/// first parent's, the checkout it was made on), never the tip's worktree. The epic marks the shared
/// file `-merge` and edits line 19, the WU edits line 2: the real back-merge, on the WU's checkout,
/// was clean.
#[test]
fn the_automatic_merge_reads_the_attributes_of_the_merges_first_parent_not_the_checkout() {
    let d = fixture();
    let p = d.path();
    let c1 = fix_passed_wu_on_shared_file(p, "", 2);
    git(p, &["switch", "-q", "epic/e"]);
    write(p, ".gitattributes", "src/shared.py -merge\n");
    edit_shared(p, 19, "\"epic\"");
    commit(p, "the epic marks the shared file -merge and changes line 19");
    git(p, &["switch", "-q", "wu/e/a"]);
    git(p, &["merge", "-q", "--no-ff", "-m", "back-merge the epic", "epic/e"]);
    let merged = std::fs::read_to_string(p.join("src/shared.py")).unwrap();
    assert!(merged.contains("x2 = \"wu\"\n") && merged.contains("x19 = \"epic\"\n"), "the real merge was clean, both sides kept: {merged}");
    test_note(p);
    doc_note(p);
    ok(write_cr(p, &["--verdict", "PASS", "--fixes", &c1]));
}
