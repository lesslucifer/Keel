//! Waivers at sign-off: explicit acceptance, what the signature covers, the review history.

compiled!();

use super::*;

// E-CRCAP.W1: a waived review at sign-off (UC-REV-2, UC-MR-1).

fn accept_code(o: &Output) -> Option<String> {
    let re = regex::Regex::new(r"--accept-waiver ([0-9a-f]{12})").unwrap();
    re.captures(&text(o)).map(|c| c[1].to_string())
}

/// Accept the tip's tool-written waiver: the refused run shows it with a code, the re-run gives it back.
fn accept(p: &Path, extra: &[&str]) -> Output {
    let args = [&["mr", "confirm", "wu"][..], extra].concat();
    let preview = keel(p, &args);
    let code = accept_code(&preview).unwrap_or_else(|| panic!("no accept code: {}", text(&preview)));
    ok(keel(p, &[&args[..], &["--accept-waiver", &code]].concat()))
}

/// A tool's waiver on HEAD: a failed round made WAIVED by hand. The writer has no reasoned form
/// (B18) and the real cap needs max_rounds rounds (tests/suite/verify_dod/schedule.rs runs them); the sign-off reads the
/// same note either way.
fn plant_waiver(p: &Path, reason: &str) {
    ok(cr(p, &["--verdict", "FAIL", "--blockers", "1"]));
    edit_cr(p, |n| (n["verdict"], n["waiver"]) = (json!("WAIVED"), json!(reason)));
}

#[test]
fn a_waived_tip_is_signed_only_with_explicit_acceptance_after_the_history_is_shown() {
    let (d, _k) = fixture();
    let p = d.path();
    // Round 1 fails on the first commit; the owner waives the review of the fix.
    notes(p, &["test", "doc"]);
    ok(cr(p, &["--verdict", "FAIL", "--blockers", "1"]));
    let round1 = git(p, &["rev-parse", "HEAD"]);
    write(p, "src/a.py", "def a():\n    return 2\n");
    commit(p, "fix round 1");
    notes(p, &["test", "doc"]);
    plant_waiver(p, WAIVER);
    let tip = git(p, &["rev-parse", "HEAD"]);
    edit_cr(p, |n| {
        n["findings"] = json!([{"location": "src/a.py:2", "claim": "a() returns 2 where the contract says 1", "severity": "blocker", "evidence": "e"}])
    });

    let o = keel(p, &["mr", "confirm", "wu"]);
    refused(&o, &["WAIVED", WAIVER, "--accept-waiver", "blocker src/a.py:2: a() returns 2 where the contract says 1", &round1[..10], "FAIL", &tip[..10]]);
    assert!(mr_note(p, "HEAD").is_none(), "a refused confirm writes nothing");

    let o = accept(p, &["--as", "vu"]);
    assert!(text(&o).contains(WAIVER), "{}", text(&o));
    let m = mr_note(p, "HEAD").unwrap();
    let hash = m["waiver_hash"].as_str().unwrap();
    assert!(hash.starts_with("sha256:") && hash != sha256_of(WAIVER.as_bytes()), "B17: it covers more than the reason: {m}");
    assert!(m["sig"].as_str().unwrap().contains("BEGIN SSH SIGNATURE"));
    ok(keel(p, &["verify-dod", "wu", "wu/e/a"]));

    ok(keel(p, &["hooks", "install"]));
    git(p, &["switch", "-q", "epic/e"]);
    ok(run("git", p, &["merge", "--no-ff", "-m", "merge wu a", "wu/e/a"]));
    let dod: Value = serde_json::from_str(&git(p, &["notes", "--ref=dod", "show", "wu/e/a"])).unwrap();
    assert_eq!((dod["review"].as_str(), dod["waiver"].as_str()), (Some("WAIVED"), Some(WAIVER)), "{dod}");
}

#[test]
fn the_sign_off_covers_the_waiver_it_accepted_and_only_that() {
    let (d, _k) = fixture();
    let p = d.path();
    notes(p, &["test", "doc"]);
    plant_waiver(p, WAIVER);
    accept(p, &[]);
    ok(keel(p, &["verify-dod", "wu", "wu/e/a"]));
    let (accepted, accepted_hash) = (git(p, &["notes", "--ref=cr", "show", "HEAD"]), mr_note(p, "HEAD").unwrap()["waiver_hash"].clone());
    // Reworded after signing: red. The signed wording again: green - the line is rebuilt from the note.
    edit_cr(p, |n| n["waiver"] = json!("owner ruling: waived (softer wording)"));
    assert_red8(p, "waiver");
    edit_cr(p, |n| n["waiver"] = json!(WAIVER));
    ok(keel(p, &["verify-dod", "wu", "wu/e/a"]));
    // A signed waiver whose note later says PASS: the owner accepted something no longer there.
    ok(cr(p, &["--verdict", "PASS"]));
    assert_red8(p, "waiver");
    // A signed PASS turned into a waiver by hand (the writer never waives over a PASS): the owner never saw it.
    ok(keel(p, &["mr", "confirm", "wu"]));
    ok(keel(p, &["verify-dod", "wu", "wu/e/a"]));
    git(p, &["notes", "--ref=cr", "add", "-f", "-m", &accepted, "HEAD"]);
    assert_red8(p, "waiver");
    // Forged: the accepted waiver's hash copied into the PASS sign-off by hand still fails the signature.
    let mut m = mr_note(p, "HEAD").unwrap();
    m["waiver_hash"] = accepted_hash;
    put_note(p, "HEAD", &m);
    assert_red8(p, "does not verify");
}

#[test]
fn a_tip_without_a_waiver_signs_byte_for_byte_as_today() {
    let (d, k) = fixture();
    let p = d.path();
    notes(p, &["test", "doc", "cr"]);
    ok(keel(p, &["mr", "confirm", "wu", "--accept-waiver"])); // nothing to accept: ignored
    let m = mr_note(p, "HEAD").unwrap();
    assert!(m.get("waiver_hash").is_none(), "{m}");
    // The signature verifies over today's exact keel-mr/v2 payload, with no review line.
    let (base, tip) = (m["base"].as_str().unwrap(), m["tip"].as_str().unwrap());
    let payload = format!(
        "keel-mr/v2\nlevel: wu\nbase: {base}\ntip: {tip}\nchange: {}\nreport: {}\nreport_hash: {}\n",
        m["change_hash"].as_str().unwrap(),
        m["report"].as_str().unwrap(),
        m["report_hash"].as_str().unwrap()
    );
    let pubkey = std::fs::read_to_string(k.path().join("id.pub")).unwrap();
    let v = TempDir::new().unwrap();
    std::fs::write(v.path().join("signers"), format!("vu {}\n", pubkey.split_whitespace().take(2).collect::<Vec<_>>().join(" "))).unwrap();
    std::fs::write(v.path().join("sig"), m["sig"].as_str().unwrap()).unwrap();
    std::fs::write(v.path().join("payload"), &payload).unwrap();
    let sh = "ssh-keygen -Y verify -f signers -I vu -n keel-mr -s sig < payload";
    ok(run("sh", v.path(), &["-c", sh]));
    // And a note signed over today's payload by the key holder is accepted by check 8.
    forge(p, "wu/e/a", "epic/e", "vu", "key", Some(k.path().join("id").to_str().unwrap()));
    ok(keel(p, &["verify-dod", "wu", "wu/e/a"]));
}

/// B17 (open point 2): the signed line covers the whole waiver - its reason, counts, open findings,
/// walk waivers and whether a review ran. Each changed after signing is red; restored, green.
#[test]
fn the_signed_waiver_covers_its_counts_open_findings_walk_waivers_and_review_state() {
    let (d, _k) = fixture();
    let p = d.path();
    notes(p, &["test", "doc"]);
    plant_waiver(p, WAIVER);
    edit_cr(p, |n| {
        n["findings"] = json!([{"location": "src/a.py:2", "claim": "open", "severity": "blocker", "evidence": "e"},
            {"location": "src/a.py:1", "claim": "closed", "severity": "important", "evidence": "e", "waived": "owner: fine"}]);
        n["walk_waivers"] = json!([{"seam": "abc", "why": "safe"}]);
    });
    accept(p, &["--as", "vu"]);
    ok(keel(p, &["verify-dod", "wu", "wu/e/a"]));
    let signed: Value = serde_json::from_str(&git(p, &["notes", "--ref=cr", "show", "HEAD"])).unwrap();
    type Edit = (&'static str, fn(&mut Value));
    let edits: [Edit; 7] = [
        ("blockers", |n| n["blockers"] = json!(0)),
        ("importants", |n| n["importants"] = json!(3)),
        ("an open finding reworded", |n| n["findings"][0]["claim"] = json!("softer")),
        ("an open finding closed", |n| n["findings"][0]["waived"] = json!("closed after signing")),
        ("a walk waiver", |n| n["walk_waivers"][0]["why"] = json!("other")),
        ("a walk waiver added", |n| n["walk_waivers"].as_array_mut().unwrap().push(json!({"seam": "def", "why": "w"}))),
        ("unreviewed", |n| n["unreviewed"] = json!(true)),
    ];
    for (what, f) in edits {
        edit_cr(p, f);
        let o = keel(p, &["verify-dod", "wu", "wu/e/a"]);
        assert!(!o.status.success() && text(&o).contains("8·manual-review") && text(&o).contains("waiver"), "{what}: {}", text(&o));
        git(p, &["notes", "--ref=cr", "add", "-f", "-m", &signed.to_string(), "HEAD"]);
        ok(keel(p, &["verify-dod", "wu", "wu/e/a"]));
    }
    // What the owner did not sign stays free: a closed finding's text, the refuted list.
    edit_cr(p, |n| {
        n["findings"][1]["claim"] = json!("closed, reworded");
        n["refuted"] = json!([{"claim": "r"}]);
    });
    ok(keel(p, &["verify-dod", "wu", "wu/e/a"]));
    // A sign-off whose hash covers the reason only was made by an older keel: check 8 says so.
    git(p, &["notes", "--ref=cr", "add", "-f", "-m", &signed.to_string(), "HEAD"]);
    let mut m = mr_note(p, "HEAD").unwrap();
    m["waiver_hash"] = json!(sha256_of(WAIVER.as_bytes()));
    put_note(p, "HEAD", &m);
    assert_red8(p, "older keel");
}

// E-CRCAP.W1 round 2: the owner's waiver at sign-off, key tier.

#[test]
fn an_owner_waiver_at_sign_off_is_key_signed_and_a_failed_signing_writes_neither_note() {
    let (d, _k) = fixture();
    let p = d.path();
    notes(p, &["test", "doc"]);
    // No signing key configured: the sign-off fails before anything is written.
    let key = git(p, &["config", "keel.signingkey"]);
    git(p, &["config", "--unset", "keel.signingkey"]);
    // A wrong code refuses and prints the waiver's own (E-WALKWU: with no code, one run writes).
    let preview = keel(p, &["mr", "confirm", "wu", "--waive-review", WAIVER, "--confirm-waiver", "000000000000"]);
    let re = regex::Regex::new(r"--confirm-waiver ([0-9a-f]{12})").unwrap();
    let code = re.captures(&text(&preview)).unwrap_or_else(|| panic!("no code: {}", text(&preview)))[1].to_string();
    let o = keel(p, &["mr", "confirm", "wu", "--waive-review", WAIVER, "--confirm-waiver", &code]);
    assert!(!o.status.success() && text(&o).contains("no signing key"), "{}", text(&o));
    assert!(mr_note(p, "HEAD").is_none() && !run("git", p, &["notes", "--ref=cr", "show", "HEAD"]).status.success(), "nothing written");
    git(p, &["config", "keel.signingkey", &key]);

    let o = ok(keel(p, &["mr", "confirm", "wu", "--waive-review", WAIVER, "--confirm-waiver", &code]));
    assert!(text(&o).contains(WAIVER), "{}", text(&o));
    assert!(mr_note(p, "HEAD").unwrap()["waiver_hash"].as_str().unwrap().starts_with("sha256:"));
    ok(keel(p, &["verify-dod", "wu", "wu/e/a"]));
    // The signature covers the owner's words: a session rewording them is caught.
    edit_cr(p, |n| n["waiver"] = json!("owner ruling: waived (softer wording)"));
    assert_red8(p, "waiver");
    edit_cr(p, |n| n["waiver"] = json!(WAIVER));
    ok(keel(p, &["verify-dod", "wu", "wu/e/a"]));
    ok(keel(p, &["hooks", "install"]));
    git(p, &["switch", "-q", "epic/e"]);
    ok(run("git", p, &["merge", "--no-ff", "-m", "merge wu a", "wu/e/a"]));
}

// E-CRCAP.W1 code review round 1, I1: --accept-waiver signs the waiver it showed.

#[test]
fn accept_waiver_signs_the_waiver_it_shows_and_a_code_given_must_match() {
    let (d, _k) = fixture();
    let p = d.path();
    notes(p, &["test", "doc"]);
    plant_waiver(p, WAIVER);
    let preview = keel(p, &["mr", "confirm", "wu"]);
    let code = accept_code(&preview).unwrap_or_else(|| panic!("no accept code: {}", text(&preview)));
    assert!(mr_note(p, "HEAD").is_none());
    let wrong = keel(p, &["mr", "confirm", "wu", "--accept-waiver", "000000000000"]);
    assert!(!wrong.status.success() && text(&wrong).contains("fix ->"), "{}", text(&wrong));
    assert!(mr_note(p, "HEAD").is_none(), "a wrong code signed");
    // The note changes between the refused run and the accepting one: the old code no longer signs.
    let reworded = "review cap: reworded after the preview";
    edit_cr(p, |n| n["waiver"] = json!(reworded));
    let stale = keel(p, &["mr", "confirm", "wu", "--accept-waiver", &code]);
    assert!(!stale.status.success() && text(&stale).contains("changed since"), "{}", text(&stale));
    assert!(mr_note(p, "HEAD").is_none());
    // E-WALKWU: the bare flag is the acceptance; it signs the waiver it shows now.
    ok(keel(p, &["mr", "confirm", "wu", "--accept-waiver"]));
    ok(keel(p, &["verify-dod", "wu", "wu/e/a"]));
    edit_cr(p, |n| n["waiver"] = json!(WAIVER));
    assert_red8(p, "waiver");
}

// E-CRCAP.W1 code review round 3: the review history is read the same whatever the user's log config.

#[test]
fn the_review_history_keeps_every_row_when_git_log_shows_signatures() {
    let (d, k) = fixture();
    let p = d.path();
    let (key, public) = keygen(k.path(), "commit-signer");
    std::fs::write(k.path().join("signers"), format!("t@t {public}\n")).unwrap();
    // The repo's own config (never the user's): signed commits, and git log showing their signatures.
    for (k_, v) in [("gpg.format", "ssh"), ("user.signingkey", key.as_str()), ("gpg.ssh.allowedSignersFile", k.path().join("signers").to_str().unwrap())] {
        git(p, &["config", k_, v]);
    }
    // Round 1 fails on a signed commit; the owner's waiver sits on the unsigned fix above it.
    write(p, "src/a.py", "def a():\n    return 3\n");
    git(p, &["add", "-A"]);
    git(p, &["commit", "-q", "-S", "-m", "signed round 1"]);
    notes(p, &["test", "doc"]);
    ok(cr(p, &["--verdict", "FAIL", "--blockers", "1"]));
    let round1 = git(p, &["rev-parse", "HEAD"]);
    write(p, "src/a.py", "def a():\n    return 1\n");
    commit(p, "fix");
    notes(p, &["test", "doc"]);
    plant_waiver(p, WAIVER);
    let tip = git(p, &["rev-parse", "HEAD"]);
    git(p, &["config", "log.showSignature", "true"]);
    let shown = git(p, &["log", "-1", &round1]);
    assert!(shown.to_lowercase().contains("signature"), "the setting makes git log print signature lines: {shown}");
    let o = keel(p, &["mr", "confirm", "wu"]);
    let t = text(&o);
    for (sha, verdict) in [(&tip, "WAIVED"), (&round1, "FAIL")] {
        assert!(t.lines().any(|l| l.trim_start().starts_with(&format!("{} {verdict}", &sha[..10]))), "history row {} {verdict} missing: {t}", &sha[..10]);
    }
}
