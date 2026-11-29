//! The gate's checks red and green: receipts, bare tips, holder names, tampered evidence, docs-only and infra exemptions, branch prefixes, code-path pathspecs, diff binding.

compiled!();

use super::*;

/// E-TESTOPT.W4: each test owns its copy. Its hooks are its own and its commits reach no other copy
/// and not the template, for every shape this file builds.
#[test]
fn each_fixture_copy_is_independent_of_its_template_and_its_siblings() {
    for (top, branches, epic, wu, epic_work) in [
        ("", "", "epic/e", "wu/e/a", false),
        ("", "", "epic/e", "wu/e/a", true),
        ("infra_paths = [\"docs/**\"]\n", "", "epic/e", "wu/e/a", false),
        ("", "epic_prefix = \"release/\"\nwu_prefix = \"task/\"\n", "release/e", "task/e/a", false),
    ] {
        let (a, b) = (build_fixture(top, branches, epic, wu, epic_work), build_fixture(top, branches, epic, wu, epic_work));
        let template = common::template(&fixture_key(top, branches, epic, wu, epic_work), |_| unreachable!("built above"));
        common::assert_independent(&template, a.path(), b.path());
    }
}

#[test]
fn green_wu_writes_a_parsable_receipt_and_preflight_is_green() {
    let d = fixture();
    let p = d.path();
    bless(p, WU_TESTS, "PASS");
    let pf = keel(p, &["preflight", "wu", "wu/e/a"]);
    assert!(pf.status.success(), "{}", text(&pf));
    sign(p, "wu", "docs/a.html");
    let o = keel(p, &["verify-dod", "wu", "wu/e/a"]);
    assert!(o.status.success(), "{}", text(&o));
    let dod = note(p, "dod", "wu/e/a");
    assert_eq!(dod["schema"], "dod/v1");
    assert_eq!(dod["level"], "wu");
    assert_eq!(dod["tip"].as_str().unwrap(), git(p, &["rev-parse", "wu/e/a"]));
    assert!(dod["checks"].as_array().unwrap().contains(&json!("diff-binding")));
    assert!(dod["checks"].as_array().unwrap().contains(&json!("manual-review")));
}

/// e-router-v2 R7: a WU tip given as a bare commit id names no branch, so the gate takes the epic its
/// WU branch holds. That is not main: the review base is the epic's commit. A tip no branch holds is
/// refused with a `--target` fix line instead of guessed.
#[test]
fn a_bare_wu_tip_is_measured_against_its_epic_or_refused_with_a_target() {
    let d = fixture_where_the_epic_has_work();
    let p = d.path();
    bless(p, WU_TESTS, "PASS");
    sign(p, "wu", "docs/a.html");
    let tip = git(p, &["rev-parse", "wu/e/a"]);
    let o = keel(p, &["verify-dod", "wu", &tip]);
    assert!(o.status.success(), "{}", text(&o));
    assert!(!text(&o).contains("4·review-base"), "{}", text(&o));
    let dod = note(p, "dod", &tip);
    assert_eq!(dod["base"].as_str().unwrap(), git(p, &["rev-parse", "epic/e"]), "the bare tip was measured from the wrong base");

    // A commit no local branch holds has no epic to resolve: refuse rather than fall back to main.
    git(p, &["switch", "-q", "--detach"]);
    write(p, "src/orphan.py", "def o():\n    return 2\n");
    commit(p, "detached");
    let orphan = git(p, &["rev-parse", "HEAD"]);
    let o = keel(p, &["verify-dod", "wu", &orphan]);
    let t = text(&o);
    assert!(!o.status.success() && t.contains("--target") && t.contains("fix ->"), "expected a --target refusal: {t}");
    assert!(!t.contains("4·review-base"), "the gate guessed main instead of asking: {t}");
}

/// The second grammar path: with `refs/tags/epic/e` beside `refs/heads/epic/e`, `%(refname:short)`
/// printed `heads/epic/e`, so an epic that alone holds the tip was invisible and the gate refused.
#[test]
fn a_tag_sharing_the_epic_holder_name_does_not_hide_the_epic() {
    let d = fixture_where_the_epic_has_work();
    let p = d.path();
    bless(p, WU_TESTS, "PASS");
    sign(p, "wu", "docs/a.html");
    let tip = git(p, &["rev-parse", "wu/e/a"]);
    // The epic alone holds the tip: a finished merge, then its branch removed.
    git(p, &["switch", "-q", "epic/e"]);
    git(p, &["merge", "-q", "--no-verify", "--no-ff", "-m", "merge wu a", "wu/e/a"]);
    git(p, &["branch", "-D", "wu/e/a"]);
    git(p, &["tag", "epic/e", "epic/e"]);
    let t = text(&keel(p, &["verify-dod", "wu", &tip]));
    assert!(!t.contains("no wu or epic branch holds it"), "a same-named tag must not hide the epic holder: {t}");
    assert!(t.contains("8·manual-review"), "the gate ran and judged the tip instead of refusing to find its target: {t}");
}

/// A tag that shares a holder branch's short name must not hide the branch: with both refs,
/// `%(refname:short)` prints `heads/wu/e/a`, and the epic prefix then matches nothing, so the gate
/// refuses a tip whose holder branch is right there.
#[test]
fn a_tag_sharing_a_holder_branch_name_does_not_hide_the_branch() {
    let d = fixture_where_the_epic_has_work();
    let p = d.path();
    bless(p, WU_TESTS, "PASS");
    sign(p, "wu", "docs/a.html");
    let tip = git(p, &["rev-parse", "wu/e/a"]);
    git(p, &["tag", "wu/e/a", &tip]);
    let o = keel(p, &["verify-dod", "wu", &tip]);
    assert!(o.status.success(), "a same-named tag must not hide the holder branch: {}", text(&o));
    let dod = note(p, "dod", &tip);
    assert_eq!(dod["base"].as_str().unwrap(), git(p, &["rev-parse", "epic/e"]), "the bare tip was measured from the wrong base");
}

type Tamper = fn(&Path);

#[test]
fn each_missing_or_tampered_piece_of_evidence_is_red_with_its_check_id() {
    let cases: &[(&str, Tamper)] = &[
        ("1·notes", |p| {
            // the preflight already refuses a tip with no test note
            assert_red(&keel(p, &["preflight", "wu", "wu/e/a"]), "1·notes");
            bless(p, WU_TESTS, "PASS");
            git(p, &["notes", "--ref=cr", "remove", "HEAD"]);
        }),
        ("2·manifest", |p| bless(p, r#"{"unit":{"files":["tests/test_a.py"],"covers":"a"}}"#, "PASS")),
        ("3·review", |p| bless(p, WU_TESTS, "FAIL")),
        ("4·review-base", |p| {
            bless(p, WU_TESTS, "PASS");
            edit_note(p, "cr", "HEAD", |n| n["base"] = json!("0123456789012345678901234567890123456789"));
        }),
        ("5·diff-binding", |p| {
            bless(p, WU_TESTS, "PASS");
            edit_note(p, "cr", "HEAD", |n| n["code_diff_hash"] = json!("deadbeef"));
        }),
        ("6·doc-note", |p| {
            bless(p, WU_TESTS, "PASS");
            edit_note(p, "doc", "HEAD", |n| n["changes"] = json!([]));
        }),
        ("6·doc-note", |p| {
            // misclassified: docs/a.html is T1 by the default tiers
            bless(p, WU_TESTS, "PASS");
            edit_note(p, "doc", "HEAD", |n| n["changes"][0]["tier"] = json!("T3"));
        }),
    ];
    for (check, tamper) in cases {
        let d = fixture();
        tamper(d.path());
        let o = keel(d.path(), &["verify-dod", "wu", "wu/e/a"]);
        assert_red(&o, check);
        assert!(run("git", d.path(), &["notes", "--ref=dod", "show", "HEAD"], "").stdout.is_empty(), "no receipt on red");
    }
}

#[test]
fn docs_only_wu_is_exempt_but_still_needs_its_sign_off() {
    let d = fixture();
    let p = d.path();
    git(p, &["switch", "-q", "-c", "wu/e/docs", "epic/e"]);
    write(p, "docs/only.html", "<p>docs</p>");
    commit(p, "docs only");
    // UC-GATE-5: exempt from test/cr/doc evidence, never from the human sign-off.
    assert_red(&keel(p, &["verify-dod", "wu", "wu/e/docs"]), "8·manual-review");
    sign(p, "wu", "docs/only.html");
    let o = keel(p, &["verify-dod", "wu", "wu/e/docs"]);
    assert!(o.status.success() && text(&o).contains("exempt"), "{}", text(&o));
    assert!(!run("git", p, &["notes", "--ref=dod", "show", "HEAD"], "").status.success());
}

/// Branch `branch` off epic/e changing one `file`; the unsigned wu gate's output.
fn exempt_run(p: &Path, branch: &str, file: &str) -> String {
    git(p, &["switch", "-q", "-c", branch, "epic/e"]);
    write(p, file, "x");
    commit(p, file);
    let o = keel(p, &["verify-dod", "wu", branch]);
    assert!(!o.status.success(), "no sign-off yet: {}", text(&o));
    text(&o)
}

#[test]
fn infra_paths_narrows_the_exemption_and_unset_keeps_everything_outside_code_paths() {
    let d = fixture();
    let t = exempt_run(d.path(), "wu/e/mk", "Makefile");
    assert!(t.contains("8·manual-review") && !t.contains("1·notes"), "default: Makefile is infra: {t}");

    let d = fixture_with("infra_paths = [\"docs/**\"]\n", "", "epic/e", "wu/e/a");
    let t = exempt_run(d.path(), "wu/e/mk", "Makefile");
    assert!(t.contains("1·notes"), "narrowed: Makefile now needs evidence: {t}");
    let t = exempt_run(d.path(), "wu/e/docs", "docs/only.html");
    assert!(t.contains("8·manual-review") && !t.contains("1·notes"), "docs/** still exempt: {t}");
}

#[test]
fn custom_branch_prefixes_get_the_same_gating() {
    let d = fixture_with("", "epic_prefix = \"release/\"\nwu_prefix = \"task/\"\n", "release/e", "task/e/a");
    let p = d.path();
    // Move the epic ahead so a wrongly inferred target (main) would give a different base.
    git(p, &["switch", "-q", "release/e"]);
    write(p, "NOTES", "epic work");
    commit(p, "epic moves");
    git(p, &["switch", "-q", "task/e/a"]);
    git(p, &["rebase", "-q", "release/e"]);

    assert!(keel(p, &["hooks", "install"]).status.success());
    git(p, &["switch", "-q", "release/e"]);
    let m = run("git", p, &["merge", "--no-ff", "-m", "merge task", "task/e/a"], "");
    assert_red(&m, "1·notes"); // release/* is detected as an epic: the merge is wu-gated
    let _ = run("git", p, &["merge", "--abort"], "");

    git(p, &["switch", "-q", "task/e/a"]);
    bless(p, WU_TESTS, "PASS");
    sign(p, "wu", "docs/a.html");
    let o = keel(p, &["verify-dod", "wu", "task/e/a"]);
    assert!(o.status.success(), "{}", text(&o));
    let base = note(p, "dod", "task/e/a")["base"].as_str().unwrap().to_string();
    assert_eq!(base, git(p, &["rev-parse", "release/e"]), "task/e/* is measured against release/e");
    git(p, &["switch", "-q", "release/e"]);
    let m = run("git", p, &["merge", "--no-ff", "-m", "merge task", "task/e/a"], "");
    assert!(m.status.success(), "{}", text(&m));
}

/// cr blocker 3: a rename out of code_paths and a quoted non-ASCII path both still count as code.
#[test]
fn renamed_and_non_ascii_code_paths_are_not_docs_only() {
    let (d, e) = (fixture(), fixture());
    let moved = commit_gate(d.path(), None, |p| {
        git(p, &["mv", "src/a.py", "docs/a.py"]);
    });
    let quoted = commit_gate(e.path(), None, |p| write(p, "src/é.py", "def e():\n    pass\n"));
    let red = |o: &Output| !o.status.success() && text(o).contains("1·notes");
    assert!(red(&moved) && red(&quoted), "rename: {}\nnon-ASCII: {}", text(&moved), text(&quoted));
}

/// cr blocker 4: code_paths are git pathspecs for both the exemption and the cr binding.
#[test]
fn code_paths_pathspec_globs_gate_and_bind_the_same_files() {
    let cfg = "code_paths = [\"*.py\"]\n[check]\nlint = \"true\"\ntest = \"true\"\n[branches]\nmain = \"main\"\n[docs]\nroot = \"docs/\"\n";
    let d = fixture();
    let o = commit_gate(d.path(), Some(cfg), |p| write(p, "src/b.py", "def b():\n    return 2\n"));
    assert_red(&o, "1·notes");
}

/// cr important: the cr binding is the same bytes whatever the local diff config.
#[test]
fn diff_binding_ignores_local_diff_color_and_external_diff() {
    let d = fixture();
    let p = d.path();
    bless(p, WU_TESTS, "PASS");
    sign(p, "wu", "docs/a.html");
    git(p, &["config", "color.diff", "always"]);
    git(p, &["config", "diff.external", "false"]);
    let o = keel(p, &["verify-dod", "wu", "wu/e/a"]);
    assert!(o.status.success(), "{}", text(&o));
}
