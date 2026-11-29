//! Git's short hashes: bindings hold after git lengthens them (the helpers stay in mod.rs for crate::verify_dod's callers).

compiled!();

use super::*;

/// The diff text a keel before E-APPLIST.W14 hashed, at git's short-hash length `n` (B29): trimmed, as keel reads it.
fn legacy_diff(p: &Path, n: usize, base: &str, tip: &str, paths: &[&str]) -> String {
    let abbrev = format!("--abbrev={n}");
    let a = [&["diff", "--no-color", "--no-ext-diff", "--no-textconv", abbrev.as_str(), base, tip, "--"][..], paths].concat();
    let o = run("git", p, &a, "");
    assert!(o.status.success(), "{}", text(&o));
    String::from_utf8(o.stdout).unwrap().trim().to_string() // keel hashes git's output trimmed
}

/// The cr binding (a git blob hash of the code paths' diff) and the mr binding (SHA-256 of the
/// full diff) of the texts `code` and `full`.
fn legacy_hashes(p: &Path, code: &str, full: &str) -> (String, String) {
    use sha2::{Digest, Sha256};
    let o = run("git", p, &["hash-object", "--stdin"], code);
    assert!(o.status.success(), "{}", text(&o));
    let blob = String::from_utf8(o.stdout).unwrap().trim().to_string();
    (blob, format!("sha256:{}", Sha256::digest(full.as_bytes()).iter().map(|x| format!("{x:02x}")).collect::<String>()))
}

/// E-APPLIST.W14 (B29): a review and a sign-off written below 2^14 objects bind the same diff after
/// the store passes 2^14 and git's short hashes grow from 7 to 8 characters.
#[test]
fn a_review_and_sign_off_still_bind_after_git_lengthens_its_short_hashes() {
    let d = fixture();
    let p = d.path();
    bless(p, WU_TESTS, "PASS");
    sign(p, "wu", "docs/a.html");
    let (base, tip) = (git(p, &["merge-base", "epic/e", "wu/e/a"]), git(p, &["rev-parse", "wu/e/a"]));
    assert_eq!(short_hash_len(p, &base, &tip), 7, "a small store: git's 7-character short hashes");
    let green = keel(p, &["verify-dod", "wu", "wu/e/a", "--no-receipt"]);
    assert!(green.status.success(), "{}", text(&green));

    grow_past_2_14(p);
    assert_eq!(short_hash_len(p, &base, &tip), 8, "past 2^14 objects git prints 8 characters: the store really crossed");
    let o = keel(p, &["verify-dod", "wu", "wu/e/a", "--no-receipt"]);
    assert!(o.status.success(), "nothing changed but the store's size: {}", text(&o));
}

/// E-APPLIST.W14 (B29): a note a keel before W14 wrote hashes git's short form at the length its
/// store had then. The binding accepts that form at every length from git's floor, 7, to 12 (2^24
/// objects) and at none outside it, and a hash of another diff still fails.
#[test]
fn a_binding_in_git_s_old_short_form_holds_from_7_to_12_characters_and_no_other_diff_passes() {
    let d = fixture();
    let p = d.path();
    bless(p, WU_TESTS, "PASS");
    sign(p, "wu", "docs/a.html");
    grow_past_2_14(p);
    let (base, tip) = (git(p, &["merge-base", "epic/e", "wu/e/a"]), git(p, &["rev-parse", "wu/e/a"]));
    let set = |n: usize, base: &str, tip: &str| {
        let (cr, mr) = legacy_hashes(p, &legacy_diff(p, n, base, tip, &["src/", "tests/"]), &legacy_diff(p, n, base, tip, &[]));
        edit_note(p, "cr", "wu/e/a", |j| j["code_diff_hash"] = json!(cr));
        edit_note(p, "mr", "wu/e/a", |j| j["change_hash"] = json!(mr));
    };
    for n in 7..=12 {
        set(n, &base, &tip);
        let o = keel(p, &["verify-dod", "wu", "wu/e/a", "--no-receipt"]);
        assert!(o.status.success(), "the {n}-character form binds: {}", text(&o));
    }
    for n in [6, 13] {
        set(n, &base, &tip);
        let o = keel(p, &["verify-dod", "wu", "wu/e/a", "--no-receipt"]);
        assert_red(&o, "5·diff-binding");
        assert_red(&o, "8·manual-review");
    }
    // The 7-character form of another range (the WU's diff without its last commit's code) never binds this one.
    set(7, &base, &tip);
    write(p, "src/a.py", "def a():\n    return 2\n");
    commit(p, "a code change after the notes");
    let moved = git(p, &["rev-parse", "HEAD"]);
    for (kind, from) in [("cr", &tip), ("mr", &tip)] {
        let mut n = note(p, kind, from);
        n["tip"] = json!(moved);
        git(p, &["notes", &format!("--ref={kind}"), "add", "-f", "-m", &n.to_string(), "HEAD"]);
    }
    for (args, input) in [(&["notes", "write", "test"][..], WU_TESTS), (&["notes", "write", "doc"][..], "")] {
        assert!(run(env!("CARGO_BIN_EXE_keel"), p, args, input).status.success());
    }
    let o = keel(p, &["verify-dod", "wu", "wu/e/a", "--no-receipt"]);
    assert_red(&o, "5·diff-binding");
    assert_red(&o, "8·manual-review");
}
