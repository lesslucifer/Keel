//! The shapes of keel's notes: test, doc, cr, mr and dod notes and their parts (split from notes.rs, E-MODSPLIT.W2).

use crate::notes::*;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// Shared identity block: what was judged (tip over base), on which branch, by whom, when.
#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct Identity {
    pub tip: String,
    pub base: String,
    pub branch: Option<String>,
    pub committer: String,
    /// unix seconds
    pub timestamp: u64,
}

impl Identity {
    /// An identity with every field empty: a placeholder the writer replaces before storing.
    pub(crate) fn blank() -> Identity {
        Identity { tip: String::new(), base: String::new(), branch: None, committer: String::new(), timestamp: 0 }
    }

    /// The JSON keys the identity block flattens into every note, from the type itself: whoever
    /// strips the identity from a note (the waiver code) never keeps its own copy of the list.
    pub(crate) fn keys() -> Vec<String> {
        serde_json::to_value(Identity::blank()).ok().and_then(|v| v.as_object().map(|m| m.keys().cloned().collect())).unwrap_or_default()
    }
}

/// How every fix line names the owner's waiver: the owner's own act, never an agent's.
pub(crate) const OWNER_WAIVES: &str =
    "the owner waives a review at sign-off (keel mr confirm ... --waive-review \"<reason>\", typed by the owner, never staged)";

#[derive(Serialize, Deserialize, Debug)]
#[serde(untagged)]
pub enum Layer {
    Counted { count: u32, covers: String, files: Vec<String>, languages: BTreeMap<String, u32> },
    Waived { waived: String },
}

#[derive(Serialize, Deserialize, Debug)]
pub struct TestNote {
    pub schema: String, // "test/v1"
    #[serde(flatten)]
    pub id: Identity,
    pub unit: Option<Layer>,
    pub integration: Option<Layer>,
    pub e2e: Option<Layer>,
}

#[derive(Serialize, Deserialize, Debug)]
pub struct DocNote {
    pub schema: String, // "doc/v1"
    #[serde(flatten)]
    pub id: Identity,
    /// One entry per path of `doc_paths` (UC-DOC-3).
    pub changes: Vec<DocChange>,
}

#[derive(Serialize, Deserialize, Debug)]
pub struct DocChange {
    pub path: String,
    pub tier: String,
    /// Archived T3 docs only: the T1/T2 docs that absorbed it, or "none: <why>".
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub distilled_to: Option<DistilledTo>,
}

#[derive(Serialize, Deserialize, Debug)]
#[serde(untagged)]
pub enum DistilledTo {
    Paths(Vec<String>),
    DeadEnd(String),
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct CrNote {
    pub schema: String, // "cr/v1"
    #[serde(flatten)]
    pub id: Identity,
    pub verdict: String, // PASS | FAIL | WAIVED
    /// WAIVED only: why no review passed - the owner's ruling, or the review cap's reason (UC-REV-2).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub waiver: Option<String>,
    /// On WAIVED: the findings left open.
    pub blockers: u32,
    pub importants: u32,
    /// git blob hash of `git diff base tip -- <code_paths>`: binds the verdict to the code reviewed.
    pub code_diff_hash: String,
    /// Epic tips only: seams of the epic walk waived on the record (edited in by hand).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub walk_waivers: Vec<WalkWaiver>,
    /// The review schedule's fields (UC-REV-3), keel's own: typed here, so the writer and every reader
    /// read them one way. Declared before `extra`, which keeps only what no typed field took.
    #[serde(flatten)]
    pub schedule: ScheduleFields,
    /// Every other field the review skill records (`findings`, `refuted`, `nits`, `fleet`, ...): kept
    /// as read, so a note rewritten in place (a waiver at sign-off) never drops what a round recorded.
    #[serde(flatten)]
    pub extra: serde_json::Map<String, serde_json::Value>,
}

/// What keel writes for the schedule: `round` and `scope` on a reviewed note; `fixes`, `round` (the
/// round it answers), `fix_diff_hash` and `answers` on a fix-PASS. A note whose field has another type,
/// or whose `fixes` is not a full commit name, does not parse: it is unreadable, never half-read, and a
/// note's text never reaches git as anything but a commit (code review round 1, B1).
#[derive(Serialize, Deserialize, Debug, Default, Clone)]
pub struct ScheduleFields {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub round: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scope: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none", deserialize_with = "full_commit")]
    pub fixes: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fix_diff_hash: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub answers: Option<Answers>,
}

/// The findings a fix-PASS answers.
#[derive(Serialize, Deserialize, Debug, PartialEq, Clone)]
pub struct Answers {
    pub importants: u32,
    pub nits: usize,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct WalkWaiver {
    pub seam: String,
    pub why: String,
}

/// The human sign-off (W4, `keel mr confirm`). Check 8 rebuilds the signed payload from the repo;
/// only `signer`, `report` and the signed `report_hash` are taken from here.
#[derive(Serialize, Deserialize, Debug)]
pub struct MrNote {
    pub schema: String, // "mr/v1"
    #[serde(flatten)]
    pub id: Identity,
    pub level: String, // wu | epic
    pub signer: String,
    /// Informational: authority is re-derived from the target's committed .keel/mr-allowed at check time.
    pub tier: String,
    /// The attested result report; absent when `[mr] report` asked for none and none was attested.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub report: Option<String>,
    /// `sha256:<hex>` of the attested report's bytes.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub report_hash: Option<String>,
    /// `sha256:<hex>` of the waiver the signer accepted (`CrNote::waiver_hash`: its reason, counts, open
    /// findings, walk waivers and review state); absent when the review was not waived. Check 8
    /// rebuilds it from the tip's current cr note.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub waiver_hash: Option<String>,
    /// `sha256:<hex>` of the full `git diff base tip`.
    pub change_hash: String,
    /// Armored SSH SIGNATURE (namespace keel-mr), key-backed signers only.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sig: Option<String>,
}

/// The merge gate's receipt, written on green.
#[derive(Serialize, Deserialize, Debug)]
pub struct DodNote {
    pub schema: String, // "dod/v1"
    #[serde(flatten)]
    pub id: Identity,
    pub level: String,
    pub checks: Vec<String>,
    /// git blob hash of the full `git diff base tip`.
    pub diff_hash: String,
    /// The report the verified mr/v1 sign-off attested, copied from it; absent when it attested none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub report: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub report_hash: Option<String>,
    /// "WAIVED" when the tip's own review was waived; absent after a reviewed PASS.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub review: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub waiver: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Judgment {
    pub(crate) unit: Option<JLayer>,
    pub(crate) integration: Option<JLayer>,
    pub(crate) e2e: Option<JLayer>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct JLayer {
    #[serde(default)]
    pub(crate) files: Vec<String>,
    pub(crate) covers: Option<String>,
    pub(crate) waived: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_waiver_is_read_only_from_a_waived_verdict() {
        let note = |v: &str, w: Option<&str>| -> CrNote {
            let mut j = serde_json::json!({"schema": "cr/v1", "tip": "t", "base": "b", "branch": null, "committer": "c",
                "timestamp": 0, "verdict": v, "blockers": 0, "importants": 0, "code_diff_hash": "h"});
            if let Some(w) = w {
                j["waiver"] = w.into();
            }
            serde_json::from_value(j).unwrap()
        };
        assert_eq!(note("WAIVED", Some("r")).waiver(), Some("r"));
        assert_eq!(note("WAIVED", None).waiver(), Some(""), "a hand-stripped reason reads blank, never absent");
        assert_eq!(note("PASS", Some("r")).waiver(), None, "a stray field on a PASS waives nothing");
        assert_eq!(note("FAIL", None).waiver(), None);
        let n = note("WAIVED", Some("r"));
        let back = serde_json::to_value(&n).unwrap();
        assert!(back.get("walk_waivers").is_none() && back.get("findings").is_none(), "{back}");
    }

    #[test]
    fn a_cr_note_keeps_the_fields_it_does_not_know_and_reads_its_open_findings() {
        let raw = serde_json::json!({"schema": "cr/v1", "tip": "t", "base": "b", "branch": null, "committer": "c", "timestamp": 0,
            "verdict": "FAIL", "blockers": 1, "importants": 1, "code_diff_hash": "h",
            "findings": [{"claim": "open", "severity": "blocker"}, {"claim": "waived", "severity": "important", "waived": "r"}],
            "refuted": [{"claim": "x"}], "nits": [], "fleet": {"finders": 2}});
        let n: CrNote = serde_json::from_value(raw.clone()).unwrap();
        assert_eq!(n.open_findings().iter().map(|f| f["claim"].as_str().unwrap()).collect::<Vec<_>>(), ["open"]);
        assert_eq!(serde_json::to_value(&n).unwrap(), raw, "a round trip keeps every field");
        let bare: CrNote = serde_json::from_value(serde_json::json!({"schema": "cr/v1", "tip": "t", "base": "b", "branch": null,
            "committer": "c", "timestamp": 0, "verdict": "PASS", "blockers": 0, "importants": 0, "code_diff_hash": "h", "findings": "prose"}))
        .unwrap();
        assert!(bare.open_findings().is_empty(), "a non-array findings field lists nothing");
    }

    #[test]
    fn the_identity_keys_come_from_the_type() {
        let mut k = Identity::keys();
        k.sort();
        assert_eq!(k, ["base", "branch", "committer", "timestamp", "tip"], "Identity changed: every place that strips it follows Identity::keys");
    }

    /// B5: a blank or non-string `waived` waives nothing, as everywhere else.
    #[test]
    fn a_finding_is_waived_only_by_a_waiver_in_words() {
        let n: CrNote = serde_json::from_value(serde_json::json!({"schema": "cr/v1", "tip": "t", "base": "b", "branch": null, "committer": "c",
            "timestamp": 0, "verdict": "FAIL", "blockers": 5, "importants": 0, "code_diff_hash": "h",
            "findings": [{"claim": "null", "waived": null}, {"claim": "false", "waived": false}, {"claim": "blank", "waived": "  "},
                {"claim": "none"}, {"claim": "words", "waived": "owner: fine"}]}))
        .unwrap();
        let open: Vec<_> = n.open_findings().iter().map(|f| f["claim"].as_str().unwrap()).collect();
        assert_eq!(open, ["null", "false", "blank", "none"]);
    }
}
