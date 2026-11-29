//! The sign-off: key-signed confirm, bare WU tips, refusals, tampered reports and tips, Reviewed-By trailers, sha256 hashes, the old short hash form.

compiled!();

use super::*;

/// E-TESTOPT.W4: each test owns its copy, the signing key included: keel.signingkey names the
/// copy's key, its hooks are its own, and its commits reach no other copy and not the template.
#[test]
fn each_fixture_copy_is_independent_of_its_template_and_its_siblings() {
    let ((a, ka), (b, _kb)) = (fixture(), fixture());
    let t = common::template(FIXTURE, |_| unreachable!("built above"));
    common::assert_independent(&t.join("repo"), a.path(), b.path());
    assert!(common::files_naming(ka.path(), &common::rewrites(&[(t.clone(), Default::default())])).is_empty());
    let key = git(a.path(), &["config", "--get", "keel.signingkey"]);
    assert!(Path::new(&key).starts_with(ka.path().canonicalize().unwrap()) || Path::new(&key).starts_with(ka.path()), "{key}");
    use std::os::unix::fs::PermissionsExt;
    assert_eq!(std::fs::metadata(&key).unwrap().permissions().mode() & 0o777, 0o600, "ssh-keygen refuses a key others can read");
    let (c, d) = (fixture_where_the_epic_has_work(), fixture_where_the_epic_has_work());
    common::assert_independent(&common::template(EPIC_WORK, |_| unreachable!("built above")), c.path(), d.path());
}

#[test]
fn key_signed_confirm_lets_the_merge_through() {
    let (d, _k) = fixture();
    let p = d.path();
    notes(p, &["test", "doc", "cr"]);
    ok(keel(p, &["mr", "confirm", "wu"]));
    let n = mr_note(p, "wu/e/a").unwrap();
    assert_eq!((n["schema"].as_str(), n["tier"].as_str(), n["signer"].as_str()), (Some("mr/v1"), Some("key"), Some("vu")));
    assert_eq!(n["report"], "docs/work/a-result.html");
    assert!(n["sig"].as_str().unwrap().contains("BEGIN SSH SIGNATURE"));

    ok(keel(p, &["hooks", "install"]));
    git(p, &["switch", "-q", "epic/e"]);
    // H3: git pull hides the merge head from the hook (GIT_REFLOG_ACTION="pull ..."): refused, not waved through.
    let o = run("git", p, &["pull", "--no-ff", "--no-rebase", "--no-edit", ".", "wu/e/a"]);
    assert!(!o.status.success() && text(&o).contains("cannot determine what is being merged"), "{}", text(&o));
    git(p, &["merge", "--abort"]);
    ok(run("git", p, &["merge", "--no-ff", "-m", "merge wu a", "wu/e/a"]));
    let dod = git(p, &["notes", "--ref=dod", "show", "wu/e/a"]);
    assert!(dod.contains("manual-review"), "{dod}");
}

/// e-router-v2 R7: a sign-off on a bare WU tip id takes the epic that holds it, not main, so the range
/// it signs is the range the review judged.
#[test]
fn a_sign_off_on_a_bare_wu_tip_measures_it_against_its_epic() {
    let d = fixture_where_the_epic_has_work();
    let p = d.path();
    notes(p, &["test", "doc", "cr"]);
    let tip = git(p, &["rev-parse", "wu/e/a"]);
    let o = keel(p, &["mr", "confirm", "wu", tip.as_str(), "--as", "t"]);
    assert!(o.status.success(), "{}", text(&o));
    let n = mr_note(p, &tip).unwrap();
    assert_eq!(n["base"].as_str().unwrap(), git(p, &["rev-parse", "epic/e"]));
    assert_ne!(n["base"].as_str().unwrap(), git(p, &["rev-parse", "main"]));
}

#[test]
fn confirm_refuses_before_cr_and_for_an_unlisted_signer() {
    let (d, _k) = fixture();
    let p = d.path();
    notes(p, &["test", "doc"]);
    let o = keel(p, &["mr", "confirm", "wu"]);
    assert!(!o.status.success() && text(&o).contains("sign last") && text(&o).contains("1·notes"), "{}", text(&o));
    assert!(mr_note(p, "HEAD").is_none(), "a refused confirm writes nothing");

    notes(p, &["cr"]);
    let o = keel(p, &["mr", "confirm", "wu", "--as", "ghost"]);
    assert!(!o.status.success() && text(&o).contains("ghost is not listed"), "{}", text(&o));
    assert!(mr_note(p, "HEAD").is_none());

    // Signed by vu, then the target's committed roster stops listing vu: check 8 names that roster.
    ok(keel(p, &["mr", "confirm", "wu", "--as", "vu"]));
    ok(keel(p, &["verify-dod", "wu", "wu/e/a"]));
    // vu listed, but with a different key: the signature is not vu's.
    let other = TempDir::new().unwrap();
    let (_, pubkey) = keygen(other.path(), "o");
    land_roster(p, &format!("key: vu {pubkey}\n"));
    assert_red8(p, "does not verify");
    assert_red8(p, "epic/e:.keel/mr-allowed");
    land_roster(p, "username: someone-else\n");
    assert_red8(p, "does not list");
    // Re-listed as an identity tier: listed is all that tier proves, so it is green again.
    land_roster(p, "username: vu\n");
    ok(keel(p, &["verify-dod", "wu", "wu/e/a"]));
}

#[test]
fn a_branch_cannot_weaken_the_policy_that_judges_its_own_merge() {
    let (d, _k) = fixture();
    let p = d.path();
    // vu holds a key, and the target also lists vu as a plain username.
    let roster = std::fs::read_to_string(p.join(".keel/mr-allowed")).unwrap();
    land_roster(p, &format!("{roster}username: vu\n"));
    // The WU drops `key` from the accepted tiers, so its own working tree lets vu sign off unsigned.
    let cfg = std::fs::read_to_string(p.join(".keel/config.toml")).unwrap();
    write(p, ".keel/config.toml", &format!("{cfg}[mr]\ntiers = [\"username\"]\n"));
    commit(p, "weaken the mr policy");
    notes(p, &["test", "doc", "cr"]);
    ok(keel(p, &["mr", "confirm", "wu"]));
    assert!(mr_note(p, "wu/e/a").unwrap().get("sig").is_none(), "signed off on the username tier");
    ok(keel(p, &["verify-dod", "wu", "wu/e/a"])); // green under the branch's own policy

    // The merge hook judges by the target's committed policy, where vu is key-backed.
    ok(keel(p, &["hooks", "install"]));
    git(p, &["switch", "-q", "epic/e"]);
    let o = run("git", p, &["merge", "--no-ff", "-m", "merge wu a", "wu/e/a"]);
    assert!(!o.status.success() && text(&o).contains("carries no signature"), "{}", text(&o));
}

#[test]
fn an_epic_report_edited_after_signing_is_rehashed_and_red() {
    let (d, _k) = fixture();
    let p = d.path();
    // The walk sees "wu a" as a direct commit below the tip: commit-level notes.
    notes_with(p, &["test", "doc"], r#"{"unit":{"files":["tests/test_a.py"],"covers":"a works"}}"#);
    // Epic close (W8, UC-DOC-3): no T3 doc tracked at the tip, so the WU report is distilled + archived...
    git(p, &["rm", "-q", "docs/work/a-result.html", "docs/work/a-result.yaml"]);
    write(p, "docs/decisions/a.html", "<p>why a</p>");
    commit(p, "distill + archive wu a's report");
    // ...and the epic report is archived out of git by gate time: an untracked local file.
    write(p, "docs/work/e-result.html", "<p>epic e: done</p>");
    notes_with(p, &["test", "cr"], r#"{"e2e":{"files":["tests/test_a.py"],"covers":"a works"}}"#);
    ok(keel(p, &["notes", "write", "doc", "--distill", "docs/work/a-result.html=docs/decisions/a.html"]));
    let epic = ["verify-dod", "epic", "wu/e/a"];
    ok(keel(p, &["mr", "confirm", "epic", "--report", "docs/work/e-result.html"]));
    ok(keel(p, &epic));

    write(p, "docs/work/e-result.html", "<p>epic e: done (and something the signer never read)</p>");
    let o = keel(p, &epic);
    let t = text(&o);
    assert!(!o.status.success() && t.contains("8·manual-review") && t.contains("differs from the bytes"), "{t}");
}

#[test]
fn tampered_report_or_amended_tip_turns_check_8_red() {
    let (d, _k) = fixture();
    let p = d.path();
    notes(p, &["test", "doc", "cr"]);
    ok(keel(p, &["mr", "confirm", "wu"]));
    ok(keel(p, &["verify-dod", "wu", "wu/e/a"]));
    let signed = mr_note(p, "HEAD").unwrap();

    // The note's attested report hash is forged: the signature no longer verifies.
    let mut forged = signed.clone();
    forged["report_hash"] = json!(git(p, &["rev-parse", "HEAD:README"]));
    put_note(p, "HEAD", &forged);
    assert_red8(p, "does not verify");
    // The signature is stripped: a key-backed signer's note must be signed.
    let mut bare = signed.clone();
    bare.as_object_mut().unwrap().remove("sig");
    put_note(p, "HEAD", &bare);
    assert_red8(p, "carries no signature");
    put_note(p, "HEAD", &signed);
    ok(keel(p, &["verify-dod", "wu", "wu/e/a"]));

    // The report is edited and the tip amended: the new tip carries no sign-off...
    let old = git(p, &["rev-parse", "HEAD"]);
    write(p, "docs/work/a-result.html", "<p>wu a: done (and something the signer never read)</p>");
    git(p, &["add", "-A"]);
    git(p, &["commit", "-q", "--amend", "--no-edit"]);
    notes(p, &["test", "doc", "cr"]);
    assert_red8(p, "has no mr/v1 note");
    // ...and copying the old sign-off over does not help.
    git(p, &["notes", "--ref=mr", "copy", &old, "HEAD"]);
    assert_red8(p, "copied onto an amended");
}

#[test]
fn rule_bearing_commit_needs_a_listed_reviewed_by_trailer() {
    let (d, _k) = fixture();
    let p = d.path();
    ok(keel(p, &["hooks", "install"]));
    write(p, "src/b.py", "def b():\n    return 2\n");
    git(p, &["add", "-A"]);
    ok(run("git", p, &["commit", "-qm", "plain code, no trailer needed"]));

    write(p, "docs/rules.html", "<p>a rule</p>");
    git(p, &["add", "-A"]);
    let o = run("git", p, &["commit", "-qm", "loosen a rule"]);
    assert!(!o.status.success() && text(&o).contains("docs/rules.html"), "{}", text(&o));
    let o = run("git", p, &["commit", "-qm", "loosen a rule\n\nReviewed-By: key ghost"]);
    assert!(!o.status.success(), "an unlisted trailer is refused: {}", text(&o));
    ok(keel(p, &["mr", "commit", "-m", "tighten a rule", "--as", "vu"]));
    assert!(git(p, &["log", "-1", "--format=%B"]).contains("Reviewed-By: key vu"));

    // A plain listing quotes a non-ASCII path; the hook must still see it as docs/*.html.
    write(p, "docs/règle.html", "<p>a rule</p>");
    git(p, &["add", "-A"]);
    let o = run("git", p, &["commit", "-qm", "loosen a rule"]);
    assert!(!o.status.success() && text(&o).contains("docs/règle.html"), "{}", text(&o));

    // W13: from a linked worktree (absolute GIT_DIR), `commit -a` and a pathspec commit stage into a
    // temporary index (GIT_INDEX_FILE) the real index never sees - the hook must judge that one.
    let wt = TempDir::new().unwrap();
    let w = wt.path().join("w");
    git(p, &["worktree", "add", "-q", "-b", "side", w.to_str().unwrap(), "HEAD"]);
    write(&w, "docs/rules.html", "<p>a looser rule</p>");
    for a in [&["commit", "-a", "-qm", "loosen a rule"][..], &["commit", "-qm", "loosen a rule", "docs/rules.html"]] {
        let o = run("git", &w, a);
        assert!(!o.status.success() && text(&o).contains("docs/rules.html"), "{a:?}: {}", text(&o));
    }
}

/// W13: a tip its target already contains has an empty range; signing it would bind base = tip and
/// the empty diff over the note that attests the real change - refused, nothing written.
#[test]
fn confirm_refuses_a_tip_already_in_its_target_and_keeps_the_note() {
    let (d, _k) = fixture();
    let p = d.path();
    notes(p, &["test", "doc", "cr"]);
    ok(keel(p, &["mr", "confirm", "wu"]));
    git(p, &["switch", "-q", "epic/e"]);
    ok(run("git", p, &["merge", "--no-ff", "-m", "merge wu a", "wu/e/a"]));
    let signed = git(p, &["notes", "--ref=mr", "show", "wu/e/a"]);

    let o = keel(p, &["mr", "confirm", "wu", "wu/e/a", "--as", "vu", "--target", "epic/e", "--report", "docs/work/a-result.html"]);
    refused(&o, &["already contained in epic/e", "nothing to sign"]);
    assert_eq!(git(p, &["notes", "--ref=mr", "show", "wu/e/a"]), signed);

    git(p, &["branch", "epic/f", "main"]);
    let o = keel(p, &["mr", "confirm", "epic", "epic/f", "--as", "vu"]);
    refused(&o, &["already contained in main"]);
    assert!(mr_note(p, "epic/f").is_none());
}

/// I6: sign-off hashes are SHA-256; a pre-W2 note (keel-mr/v1 payload, git blob-id hashes) has no
/// legacy reader, so it is red at verify-dod wu and at the WU merge hook, naming the old format as the cause.
#[test]
fn sign_off_hashes_are_sha256_and_a_pre_w2_note_is_red() {
    let (d, k) = fixture();
    let p = d.path();
    notes(p, &["test", "doc", "cr"]);
    ok(keel(p, &["mr", "confirm", "wu"]));
    let mut n = mr_note(p, "HEAD").unwrap();
    let sha256 = regex::Regex::new(r"^sha256:[0-9a-f]{64}$").unwrap();
    for f in ["change_hash", "report_hash"] {
        assert!(sha256.is_match(n[f].as_str().unwrap()), "{f}: {n}");
    }

    let (base, tip) = (n["base"].as_str().unwrap().to_string(), git(p, &["rev-parse", "HEAD"]));
    let diff = k.path().join("diff");
    std::fs::write(&diff, git(p, &["diff", "--no-color", "--no-ext-diff", "--no-textconv", &base, &tip, "--"])).unwrap();
    let change = git(p, &["hash-object", diff.to_str().unwrap()]);
    let report = git(p, &["rev-parse", "HEAD:docs/work/a-result.html"]);
    let v1 = k.path().join("payload");
    std::fs::write(&v1, format!("keel-mr/v1\nlevel: wu\nbase: {base}\ntip: {tip}\nchange: {change}\nreport: docs/work/a-result.html\nreport_hash: {report}\n"))
        .unwrap();
    ok(run("ssh-keygen", k.path(), &["-Y", "sign", "-n", "keel-mr", "-f", "id", "payload"]));
    n["change_hash"] = json!(change);
    n["report_hash"] = json!(report);
    n["sig"] = json!(std::fs::read_to_string(k.path().join("payload.sig")).unwrap());
    put_note(p, "HEAD", &n);
    assert_red8(p, "signed by a keel older than the SHA-256 sign-off format");
    assert!(!text(&keel(p, &["verify-dod", "wu", "wu/e/a"])).contains("changed since the sign-off"));

    ok(keel(p, &["hooks", "install"]));
    git(p, &["switch", "-q", "epic/e"]);
    let o = run("git", p, &["merge", "--no-ff", "-m", "merge wu a", "wu/e/a"]);
    assert!(!o.status.success() && text(&o).contains("8·manual-review"), "{}", text(&o));
}

/// I7: the dod/v1 receipt of a green WU merge names the report its sign-off attested, if any.
#[test]
fn the_dod_receipt_names_the_attested_report() {
    for policy in ["required", "none"] {
        let (d, _k) = fixture();
        let p = d.path();
        if policy == "none" {
            git(p, &["switch", "-q", "epic/e"]);
            set_policy(p, policy);
            git(p, &["switch", "-q", "wu/e/a"]);
            git(p, &["merge", "-q", "--no-ff", "--no-edit", "epic/e"]);
        }
        notes(p, &["test", "doc", "cr"]);
        ok(keel(p, &["mr", "confirm", "wu"]));
        let mr = mr_note(p, "wu/e/a").unwrap();
        ok(keel(p, &["hooks", "install"]));
        git(p, &["switch", "-q", "epic/e"]);
        ok(run("git", p, &["merge", "--no-ff", "-m", "merge wu a", "wu/e/a"]));
        let dod: Value = serde_json::from_str(&git(p, &["notes", "--ref=dod", "show", "wu/e/a"])).unwrap();
        for f in ["report", "report_hash"] {
            assert_eq!(dod.get(f), mr.get(f), "{policy}: {f} in dod {dod} vs mr {mr}");
        }
        assert_eq!(dod.get("report").is_some(), policy == "required", "{policy}: {dod}");
    }
}

/// The git blob hash of `base..tip`'s code-path diff at git's short-hash length `n`: the cr binding
/// a keel before E-APPLIST.W14 wrote in a store of that size (B29).
fn legacy_code_hash(p: &Path, n: usize, base: &str, tip: &str) -> String {
    let abbrev = format!("--abbrev={n}");
    let diff = ok(run("git", p, &["diff", "--no-color", "--no-ext-diff", "--no-textconv", &abbrev, base, tip, "--", "src/", "tests/"]));
    let mut c = common::cmd("git");
    c.current_dir(p).args(["hash-object", "--stdin"]).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut ch = c.spawn().unwrap();
    use std::io::Write;
    ch.stdin.take().unwrap().write_all(String::from_utf8_lossy(&diff.stdout).trim().as_bytes()).unwrap(); // keel hashes git's output trimmed
    let o = ch.wait_with_output().unwrap();
    assert!(o.status.success());
    String::from_utf8(o.stdout).unwrap().trim().to_string()
}

/// E-APPLIST.W14 (B29): a key-signed sign-off a keel before W14 made binds git's 7-character short
/// form of the diff, and its signature signs that hash. After the store passes 2^14 objects (git
/// prints 8 characters) the sign-off still verifies, signature included.
#[test]
fn a_key_signed_sign_off_in_the_7_character_form_verifies_after_the_store_grows() {
    let (d, k) = fixture();
    let p = d.path();
    notes(p, &["test", "doc", "cr"]);
    let (base, tip) = (git(p, &["merge-base", "epic/e", "wu/e/a"]), git(p, &["rev-parse", "wu/e/a"]));
    assert_eq!(crate::verify_dod::short_hash_len(p, &base, &tip), 7, "a small store: git prints the 7-character form, what a keel before W14 signed");
    forge_as(p, "wu/e/a", "epic/e", "vu", "key", Some(k.path().join("id").to_str().unwrap()), "--abbrev=7");
    ok(keel(p, &["verify-dod", "wu", "wu/e/a", "--no-receipt"]));
    crate::verify_dod::grow_past_2_14(p);
    assert_eq!(crate::verify_dod::short_hash_len(p, &base, &tip), 8, "the store crossed 2^14 objects");
    ok(keel(p, &["verify-dod", "wu", "wu/e/a", "--no-receipt"]));
    // The signature signs the hash it was made over, never any form the rule accepts: the stable
    // (--full-index) hash of this very range binds the diff, but nobody signed it, so the signature fails.
    let stable = sha256_of(git(p, &["diff", "--no-color", "--no-ext-diff", "--no-textconv", "--full-index", &base, &tip, "--"]).as_bytes());
    let mut n = mr_note(p, "wu/e/a").unwrap();
    assert_ne!(n["change_hash"].as_str(), Some(stable.as_str()), "the signed hash is the 7-character form's");
    n["change_hash"] = json!(stable);
    put_note(p, "wu/e/a", &n);
    assert_red8(p, "signature by vu does not verify");
    let t = text(&keel(p, &["verify-dod", "wu", "wu/e/a", "--no-receipt"]));
    assert!(!t.contains("changed since the sign-off"), "the rule accepts the stable hash; only the signature refuses it: {t}");
}

/// E-APPLIST.W14 (B29): the owner's waiver keeps a failed round of this very range when the round's
/// binding is git's old 7-character form, after the store has grown past it: the round's counts are
/// kept, never shown as "not reviewed".
#[test]
fn an_owner_waiver_keeps_a_failed_round_bound_in_the_old_short_form() {
    let (d, _k) = fixture();
    let p = d.path();
    notes(p, &["test", "doc"]);
    ok(cr(p, &["--verdict", "FAIL", "--blockers", "1"]));
    let (base, tip) = (git(p, &["merge-base", "epic/e", "wu/e/a"]), git(p, &["rev-parse", "wu/e/a"]));
    let seven = legacy_code_hash(p, 7, &base, &tip);
    edit_cr(p, |n| n["code_diff_hash"] = json!(seven));
    crate::verify_dod::grow_past_2_14(p);
    let preview = keel(p, &["mr", "confirm", "wu", "--waive-review", WAIVER]);
    let t = text(&preview);
    assert!(t.contains("open: 1 blockers, 0 importants") && !t.contains("not reviewed") && !t.contains("replaces a"), "{t}");
}
