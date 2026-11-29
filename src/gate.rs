//! `keel verify-dod` + `keel preflight`: the merge gate (UC-GATE-2/3/5, UC-DOC-3).
//! Ported from Trawler's xtask gate: same check ids, same `FAIL / fix ->` blocks, no cargo.
use crate::notes::{self, CrNote, DocNote, DodNote, TestNote};
use crate::{git, hooks_problem, mr, review, short, Config, HOOKS_FIX};
use serde::de::DeserializeOwned;
use std::path::Path;

#[derive(Clone, Copy, PartialEq)]
enum Level {
    Commit,
    Wu,
    Epic,
    /// A plain commit on an epic branch judged by the epic-range notes it carries (B20, B23).
    Close,
}

impl Level {
    fn name(self) -> &'static str {
        match self {
            Level::Commit => "commit",
            Level::Wu => "wu",
            Level::Epic => "epic",
            Level::Close => "close",
        }
    }
    /// The ids of the checks this level runs, as the gate prints them: the one list of checks.
    fn ids(self) -> &'static [&'static str] {
        match self {
            Level::Commit | Level::Close => &["1·notes", "2·manifest", "6·doc-note"],
            Level::Wu => &["1·notes", "2·manifest", "3·review", "4·review-base", "5·diff-binding", "6·doc-note", "8·manual-review"],
            Level::Epic => &["1·notes", "2·manifest", "3·review", "4·review-base", "5·diff-binding", "6·doc-note", "7·walk", "8·manual-review"],
        }
    }
    /// The receipt names of the checks this level runs: its ids without their numbers.
    fn checks(self) -> Vec<&'static str> {
        self.ids().iter().map(|id| check_name(id)).collect()
    }
}

struct Failure {
    check: String,
    what: String,
    fix: String,
}

struct Report {
    level: Level,
    tip_ref: String,
    tip: String,
    base: String,
    exempt: bool,
    /// The checks `judge` skipped because the range is exempt (UC-GATE-5), as ids; empty otherwise.
    skipped: Vec<&'static str>,
    failures: Vec<Failure>,
    waived: Vec<String>,
    /// The tip's own review was waived: its reason, for the dod receipt.
    review_waiver: Option<String>,
    /// The tip's cr note as checks 3-5 read it, for check 8's waiver binding (read once).
    tip_cr: Option<CrNote>,
    /// UC-REV-4: a WU merging into a one-part epic - the plan that makes it one, so no review of its own.
    one_part: Option<String>,
    /// The target the range was measured against, for the one-part lookup (read only when needed).
    target: String,
    /// A walk seam's epic: where it left main (the target alone cannot tell once the epic is on main).
    epic_base: Option<String>,
    /// The epic a WU merges into, by its id: from the target's branch name, or a walk seam's subject.
    epic_id: Option<String>,
    /// Notes already read from the tip (kind, as `notes::raw` gave it): check 1 reads them from here.
    seen: Vec<(&'static str, Result<Option<String>, String>)>,
}

impl Report {
    fn fail(&mut self, check: &str, what: String, fix: impl Into<String>) {
        self.failures.push(Failure { check: check.into(), what, fix: fix.into() });
    }
}

fn is_ancestor(repo: &Path, commit: &str, of: &str) -> bool {
    git(repo, &["merge-base", "--is-ancestor", commit, of], &[]).is_ok()
}

fn open(repo: &Path, cfg: &Config, level: Level, tip_ref: &str, target: &str) -> Result<(Report, Vec<String>), String> {
    let tip = git(repo, &["rev-parse", &format!("{tip_ref}^{{commit}}")], &[])?;
    let base = git(repo, &["merge-base", target, &tip], &[])?;
    let names = notes::names(repo, &base, &tip, &[])?;
    let exempt = notes::exempt(repo, cfg, &base, &tip, &names)?;
    let r = Report {
        level,
        tip_ref: tip_ref.into(),
        tip,
        base,
        exempt,
        skipped: vec![],
        failures: vec![],
        waived: vec![],
        review_waiver: None,
        tip_cr: None,
        one_part: None,
        target: target.into(),
        epic_base: None,
        epic_id: if level == Level::Wu { crate::one_part::id_of_ref(repo, cfg, target) } else { None },
        seen: vec![],
    };
    Ok((r, names))
}

/// Check 1 for one note: present (when required), JSON, declaring `<kind>/v1`.
fn read<T: DeserializeOwned>(repo: &Path, r: &mut Report, kind: &str, required: bool) -> Option<T> {
    let schema = format!("{kind}/v1");
    let seen = r.seen.iter().find(|(k, _)| *k == kind).map(|(_, raw)| raw.clone());
    let stored = match seen.unwrap_or_else(|| notes::raw(repo, kind, &r.tip)) {
        Ok(stored) => stored,
        Err(e) => {
            r.fail(
                "1·notes",
                format!("the {kind} note on {} cannot be read: {e}", short(&r.tip)),
                format!("repair refs/notes/{kind} (git fsck names what is broken), then re-run"),
            );
            return None;
        }
    };
    let Some(raw) = stored else {
        if required {
            // A standalone commit's range is its parent, not the branch's target.
            let t = if r.level == Level::Commit { format!(" --target {}^", short(&r.tip)) } else { String::new() };
            let fix = match kind {
                "test" => format!("keel notes write test{t} < judgment.json   (on {})", short(&r.tip)),
                "doc" => format!("keel notes write doc{t}   (on {})", short(&r.tip)),
                _ => format!("run the code review on {}, then keel notes write cr --verdict PASS   (or {})", short(&r.tip), notes::OWNER_WAIVES),
            };
            r.fail("1·notes", format!("no {schema} note on {}", short(&r.tip)), fix);
        }
        return None;
    };
    let parsed = serde_json::from_str::<serde_json::Value>(&raw).map_err(|e| e.to_string()).and_then(|v| match v["schema"].as_str() {
        Some(s) if s == schema => serde_json::from_value::<T>(v).map_err(|e| e.to_string()),
        other => Err(format!("declares schema {}, expected {schema}", other.unwrap_or("none"))),
    });
    match parsed {
        Ok(n) => Some(n),
        Err(e) => {
            r.fail("1·notes", format!("{kind} note on {} is not valid {schema}: {e}", short(&r.tip)), format!("rewrite it with keel notes write {kind}"));
            None
        }
    }
}

/// Checks 1-2 (paperwork, all the preflight reads) or 1-6 on the tip itself. `own_review`: false
/// only when the signer is about to waive the tip's review, so its cr note is neither required nor judged.
fn check_tip(repo: &Path, cfg: &Config, r: &mut Report, names: &[String], full: bool, own_review: bool) -> Result<(), String> {
    let review = full && own_review && matches!(r.level, Level::Wu | Level::Epic);
    let docs = notes::doc_paths(repo, cfg, &r.base, &r.tip, names)?;
    let test = read::<TestNote>(repo, r, "test", true);
    // UC-REV-4: a one-part epic's WU needs no cr note; one present is judged as any other.
    // Looked up only when the tip has no cr note, so a reviewed tip costs no extra git run.
    if review && r.level == Level::Wu && matches!(notes::raw(repo, "cr", &r.tip), Ok(None)) {
        let epic = crate::one_part::Epic { target: &r.target, base: r.epic_base.as_deref(), id: r.epic_id.clone() };
        let plan = crate::one_part::exemption(repo, cfg, &epic)?;
        r.one_part = plan;
    }
    let cr = if review { read::<CrNote>(repo, r, "cr", r.one_part.is_none()) } else { None };
    if review && cr.is_none() {
        if let Some(plan) = &r.one_part {
            r.waived.push(format!("3·review: not required - {}", one_part_why(plan)));
        }
    }
    let doc = if full { read::<DocNote>(repo, r, "doc", r.level != Level::Commit || !docs.is_empty()) } else { None };

    // 2·manifest: the level's layer, and every note bound to this very commit.
    if let Some(t) = &test {
        let (layer, have) = match r.level {
            Level::Commit => ("unit", &t.unit),
            Level::Wu => ("integration", &t.integration),
            Level::Epic | Level::Close => ("e2e", &t.e2e),
        };
        if have.is_none() {
            r.fail(
                "2·manifest",
                format!("level {} needs the {layer} layer - the test note has none", r.level.name()),
                format!("add {layer} tests and rewrite the note, or record {{\"{layer}\":{{\"waived\":\"<why>\"}}}}"),
            );
        }
    }
    let tips = [test.as_ref().map(|n| &n.id.tip), cr.as_ref().map(|n| &n.id.tip), doc.as_ref().map(|n| &n.id.tip)];
    if tips.iter().flatten().any(|t| **t != r.tip) {
        r.fail(
            "2·manifest",
            format!("a note on {} names a different tip (copied from another commit?)", short(&r.tip)),
            "rewrite the notes on this tip with keel notes write",
        );
    }

    // 3-5: the review verdict, its base, its binding to the code diff.
    if let Some(cr) = &cr {
        match review_verdict(cr) {
            Ok(None) => {}
            Ok(Some(why)) => {
                r.waived.push(format!("3·review: {why}"));
                r.review_waiver = Some(why);
            }
            Err((what, fix)) => r.fail("3·review", what, fix),
        }
        if cr.id.base != r.base {
            r.fail(
                "4·review-base",
                format!("review base {} != current merge-base {}", short(&cr.id.base), short(&r.base)),
                "the target moved since the review - re-run the review against the current base",
            );
        }
        if !notes::code_binds(repo, cfg, &r.base, &r.tip, &cr.code_diff_hash)? {
            r.fail(
                "5·diff-binding",
                "reviewed code is not byte-identical to the code this tip changes".into(),
                "the tip changed after review - re-run the review on this exact tip",
            );
        }
    }

    if let Some(doc) = &doc {
        doc_note(repo, cfg, r, &docs, doc);
    }
    r.tip_cr = cr;
    Ok(())
}

/// 3·review's rule: PASS passes; WAIVED passes with a reason the one reason rule accepts
/// (notes::waiver_reason, `Ok(Some)`), never without one.
fn review_verdict(cr: &CrNote) -> Result<Option<String>, (String, String)> {
    match (cr.verdict.as_str(), cr.waiver()) {
        ("PASS", _) => Ok(None),
        (_, Some(why)) => notes::waiver_reason(Some(why))
            .map(Some)
            .map_err(|_| ("review verdict is WAIVED with no reason".into(), format!("a waiver needs its reason in words: {}", notes::OWNER_WAIVES))),
        (v, None) => Err((format!("review verdict is {v}"), "fix the verified findings and re-run the review until PASS".into())),
    }
}

/// 6·doc-note: every doc listed with its config tier, nothing phantom, archived T3 with lineage.
fn doc_note(repo: &Path, cfg: &Config, r: &mut Report, docs: &[String], doc: &DocNote) {
    for (what, fix) in notes::doc_problems(repo, cfg, &r.tip, docs, &doc.changes) {
        r.fail("6·doc-note", what, fix);
    }
}

/// 6·doc-note at an epic tip (UC-DOC-3): nothing tracked under docs.root outside T0-T2.
fn tracked_layout(repo: &Path, cfg: &Config, r: &mut Report) -> Result<(), String> {
    let root = cfg.docs.root.trim_end_matches('/');
    for p in notes::zpaths(&git(repo, &["ls-tree", "-r", "-z", "--name-only", &r.tip, "--", root], &[])?) {
        match notes::tier_of(cfg, &p) {
            Some("T3") => r.fail(
                "6·doc-note",
                format!("{p} is a T3 working doc still tracked at the epic tip"),
                format!("distill it, git rm it (keep the file in {root}/.archive/, gitignored), then keel notes write doc --distill {p}=<T1/T2 doc>"),
            ),
            None => r.fail(
                "6·doc-note",
                format!("{p} is tracked under {root}/ but matches no docs.tiers pattern"),
                "add a glob for it under [docs.tiers] in .keel/config.toml, or move or archive it",
            ),
            _ => {}
        }
    }
    Ok(())
}

fn verify(repo: &Path, cfg: &Config, level: Level, tip_ref: &str, target: &str) -> Result<Report, String> {
    verify_with(repo, cfg, level, tip_ref, target, true)
}

/// A WU seam `m` (second parent `wu`, first `first`) of an epic named by `epic_ref` (its branch, else
/// the merge's subject names it) that left main at `epic_base` (`None`: still off main).
fn verify_seam(repo: &Path, cfg: &Config, wu: &str, first: &str, epic_base: Option<&str>, epic_ref: &str, m: &str) -> Result<Report, String> {
    let (mut seam, names) = open(repo, cfg, Level::Wu, wu, first)?;
    seam.epic_base = epic_base.map(String::from);
    seam.epic_id = crate::one_part::id_of_ref(repo, cfg, epic_ref).or_else(|| crate::one_part::id_of_merge(repo, cfg, m));
    judge(repo, cfg, seam, &names, first, true)
}

fn verify_with(repo: &Path, cfg: &Config, level: Level, tip_ref: &str, target: &str, own_review: bool) -> Result<Report, String> {
    let (r, names) = open(repo, cfg, level, tip_ref, target)?;
    judge(repo, cfg, r, &names, target, own_review)
}

fn judge(repo: &Path, cfg: &Config, mut r: Report, names: &[String], target: &str, own_review: bool) -> Result<Report, String> {
    let level = r.level;
    // UC-GATE-5 never exempts W8's archive/tier-layout checks (below). W4's 8·manual-review runs in
    // `run()` instead - this fn is re-entered per walk seam and by mr confirm, neither of which may judge it.
    if !r.exempt {
        check_tip(repo, cfg, &mut r, names, true, own_review)?;
    } else {
        // check_tip's checks (1-6) are skipped, and recorded as skipped for the JSON read (K1).
        r.skipped = level.ids().iter().copied().filter(|id| !["7·walk", "8·manual-review"].contains(id)).collect();
        // An archive commit is docs-only by nature; exempting it would leave distillation unchecked.
        let docs = notes::doc_paths(repo, cfg, &r.base, &r.tip, names)?;
        if notes::archives_t3(repo, cfg, &r.tip, &docs) {
            r.skipped.retain(|id| !["1·notes", "6·doc-note"].contains(id));
            if let Some(doc) = read::<DocNote>(repo, &mut r, "doc", true) {
                doc_note(repo, cfg, &mut r, &docs, &doc);
            }
        }
    }
    // The tracked-doc layout is the epic tip's alone: a close commit before the archive still tracks T3.
    if level == Level::Epic {
        tracked_layout(repo, cfg, &mut r)?;
        walk(repo, cfg, &mut r, target)?;
    }
    r.exempt &= r.failures.is_empty();
    Ok(r)
}

/// The note kinds a seam's gate reads: `verify` (via `check_tip`) reads all three, `verify_plain` the
/// first two. The walk reads them ahead, so a kind added to the gate goes here.
const SEAM_NOTES: [&str; 3] = ["test", "doc", "cr"];

/// 7·walk: every first-parent seam since the base must pass its own gate.
fn walk(repo: &Path, cfg: &Config, r: &mut Report, target: &str) -> Result<(), String> {
    let waivers = notes::cr_note(repo, &r.tip).map(|n| n.walk_waivers).unwrap_or_default();
    let lines = git(repo, &["rev-list", "--first-parent", "--parents", &format!("{}..{}", r.base, r.tip)], &[])?;
    // Parent 2 already reachable from the mainline or the target: a back-merge, not a seam.
    let back_merge = |p: &[&str]| matches!(p, [_, main, wu] if is_ancestor(repo, wu, main) || is_ancestor(repo, wu, target));
    let lines: Vec<Vec<&str>> = lines.lines().map(|l| l.split_whitespace().collect()).filter(|p: &Vec<&str>| !back_merge(p)).collect();
    // Every seam's notes are read below; read them all now in three git runs, not two per note (B26).
    let seams: Vec<&str> = lines.iter().flat_map(|p| p.iter().take(3).copied()).collect();
    notes::prefetch(repo, &SEAM_NOTES, &seams);
    for p in &lines {
        let (seam, failures, level) = match p.as_slice() {
            [m, main, wu] => {
                // The seam's epic is this one: its base, and its id from the epic's name or the merge's subject.
                let seam = verify_seam(repo, cfg, wu, main, Some(&r.base), &r.tip_ref, m)?;
                if seam.failures.is_empty() {
                    r.waived.extend(seam.waived.iter().map(|w| format!("7·walk [wu {}] {w}", short(m))));
                }
                (*m, seam.failures, "wu")
            }
            [c, _] if *c == r.tip => continue, // the epic's own checks cover its tip
            [c, first] => {
                let seam = verify_plain(repo, cfg, c, first, target, false)?;
                (*c, seam.failures, seam.level.name())
            }
            [m, ..] if p.len() > 3 => {
                let what = format!("{} is an octopus merge - parents beyond the second were never gated", short(m));
                (*m, vec![Failure { check: String::new(), what, fix: "merge one WU per --no-ff merge commit".into() }], "merge")
            }
            _ => continue,
        };
        if failures.is_empty() {
            continue;
        }
        let why = waivers.iter().find(|w| !w.seam.is_empty() && !w.why.trim().is_empty() && (seam.starts_with(&w.seam) || w.seam.starts_with(seam)));
        if let Some(w) = why {
            r.waived.push(format!("7·walk seam {} waived: {}", short(seam), w.why.trim()));
            continue;
        }
        let hint = format!(
            "; or, if this seam is safe, waive it on the record: git notes --ref=cr edit {} and add \"walk_waivers\":[{{\"seam\":\"{}\",\"why\":\"<why safe>\"}}] - never --no-verify, which skips every gate",
            short(&r.tip),
            short(seam)
        );
        for f in failures {
            let check = if f.check.is_empty() { "7·walk".to_string() } else { format!("7·walk·{}", f.check) };
            r.fail(&check, format!("[{level} {}] {}", short(seam), f.what), format!("{}{hint}", f.fix));
        }
    }
    Ok(())
}

/// Recorded text made inert for a terminal by the sign-off listing's rule (`mr::printable`), keeping
/// the middle dot of the check ids. `lines`: a fix keeps its own line breaks, each line escaped.
fn inert(s: &str, lines: bool) -> String {
    let one = |l: &str| l.split('·').map(mr::printable).collect::<Vec<_>>().join("·");
    if lines {
        s.split('\n').map(one).collect::<Vec<_>>().join("\n")
    } else {
        one(s)
    }
}

fn print(r: &Report, what: &str) {
    for w in &r.waived {
        println!("WAIVED {}", inert(w, false));
    }
    if r.exempt {
        println!("{what} {} exempt on {} - docs/infra-only, test/cr/doc evidence not required", r.level.name(), short(&r.tip));
    } else if r.failures.is_empty() {
        println!("{what} {} green on {} (checks: {})", r.level.name(), short(&r.tip), r.level.checks().join(", "));
    } else {
        for f in &r.failures {
            eprintln!("FAIL  {:<24} {}\n      fix -> {}", inert(&f.check, false), inert(&f.what, false), inert(&f.fix, true));
        }
        eprintln!("{what} {} red on {} - {} failed", r.level.name(), short(&r.tip), r.failures.len());
    }
}

/// Guard D (UC-GATE-6), first in the report: a gate command run where git is not running Keel's hooks.
fn guard_hooks(repo: &Path, r: &mut Report) {
    if let Some(what) = hooks_problem(repo) {
        r.failures.insert(0, Failure { check: "0·hooks".into(), what, fix: HOOKS_FIX.into() });
        r.exempt = false;
    }
}

/// How `run` runs. `guard`: run guard D (verify-dod wu|epic by hand; the hook, range and commit gates
/// run from Keel's hooks by construction). `out`: `Out::Dry` for `--no-receipt` (K2), which runs the
/// same gate and writes nothing; `Out::Json` (K1, never a receipt): the same gate printed as one
/// `dod-checks/v1` document on stdout instead of the text lines, so the local app reads keel's own
/// verdicts. `key`: `--key-signed` - check 8 also needs the signer's tier in the target's roster to be `key`.
#[derive(Clone, Copy)]
struct RunOpts {
    guard: bool,
    out: Out,
    key: bool,
}

/// Verify, print, and on a full green wu/epic write the dod/v1 receipt.
fn run(repo: &Path, cfg: &Config, level: Level, tip_ref: &str, target: &str, o: RunOpts) -> Result<i32, String> {
    let RunOpts { guard, out, key } = o;
    let (receipt, json) = (out == Out::Receipt, out == Out::Json);
    let mut r = verify(repo, cfg, level, tip_ref, target)?;
    if guard {
        guard_hooks(repo, &mut r);
    }
    // 8·manual-review: never exempt (UC-GATE-5), and only at the merge boundary - the walk never
    // re-judges a seam's sign-off against the epic's roster (Trawler DEC-9/10; DEC-48 names the gap).
    let mut attested = None;
    if level != Level::Commit {
        match mr::manual_review(repo, cfg, level.name(), &r.tip, &r.base, target, r.tip_cr.as_ref()) {
            Ok(a) => attested = a,
            Err((what, fix)) => r.fail("8·manual-review", what, fix),
        }
        if key && r.failures.is_empty() {
            let tier = mr::signer_tier(repo, cfg, &r.tip, target)?;
            if tier.as_deref() != Some("key") {
                let t = tier.unwrap_or_else(|| "none".into());
                r.fail(
                    "8·manual-review",
                    format!("--key-signed: the sign-off on {} is of tier {t} in {target}'s roster, not key", short(&r.tip)),
                    "a key-backed sign-off: keel mr confirm by a signer with a key line in the target's roster",
                );
            }
        }
        r.exempt &= r.failures.is_empty();
    }
    if json {
        println!("{}", checks_json(&r, target));
        return Ok(if r.failures.is_empty() { 0 } else { 1 });
    }
    print(&r, "verify-dod");
    if !r.failures.is_empty() {
        return Ok(1);
    }
    if !r.exempt && level != Level::Commit {
        if !receipt {
            println!("no receipt written (--no-receipt)");
            return Ok(0);
        }
        let diff_hash = notes::diff_hash(repo, &r.base, &r.tip, &[])?;
        let branch = (r.tip_ref != r.tip).then(|| r.tip_ref.clone());
        let note = DodNote {
            schema: "dod/v1".into(),
            id: notes::identity(repo, r.tip.clone(), r.base.clone(), branch)?,
            level: level.name().into(),
            checks: level.checks().iter().map(|c| c.to_string()).collect(),
            diff_hash,
            report: attested.as_ref().map(|(r, _)| r.clone()),
            report_hash: attested.map(|(_, h)| h),
            review: match (&r.review_waiver, one_part_reason(&r)) {
                (Some(_), _) => Some("WAIVED".into()),
                (None, Some(_)) => Some("ONE-PART".into()),
                _ => None,
            },
            waiver: r.review_waiver.clone().or_else(|| one_part_reason(&r)),
        };
        notes::store(repo, "dod", &r.tip, &note)?;
    }
    Ok(0)
}

/// A check's name in a failure or waiver id: `3·review` -> `review`, `7·walk·3·review` -> `walk`.
fn check_name(id: &str) -> &str {
    id.split('·').nth(1).unwrap_or(id).split(&[' ', ':'][..]).next().unwrap_or("")
}

/// A failure's own check id, its first two parts: `7·walk·3·review` -> `7·walk`, `0·tree` -> `0·tree`.
fn top_id(id: &str) -> String {
    id.splitn(3, '·').take(2).collect::<Vec<_>>().join("·")
}

/// K1: the gate's verdict per check as `dod-checks/v1` - each check red (its failures, each with
/// keel's fix line), waived (its waivers' text), exempt or green - judged by the same `Report` the
/// text gate prints. A failure under a check the level does not list (guard D) is listed first.
fn checks_json(r: &Report, target: &str) -> serde_json::Value {
    let level = r.level.checks();
    let mut ids: Vec<String> = r.failures.iter().filter(|f| !level.contains(&check_name(&f.check))).map(|f| top_id(&f.check)).collect();
    ids.dedup();
    ids.extend(r.level.ids().iter().map(|id| id.to_string()));
    let checks: Vec<serde_json::Value> = ids
        .iter()
        .map(|id| {
            let name = &check_name(id);
            let failures: Vec<serde_json::Value> = r
                .failures
                .iter()
                .filter(|f| check_name(&f.check) == *name)
                .map(|f| serde_json::json!({ "check": f.check, "what": f.what, "fix": f.fix }))
                .collect();
            let waivers: Vec<&String> = r.waived.iter().filter(|w| check_name(w) == *name).collect();
            let verdict = if !failures.is_empty() {
                "red"
            } else if r.skipped.contains(&id.as_str()) {
                "exempt"
            } else if !waivers.is_empty() {
                "waived"
            } else {
                "green"
            };
            serde_json::json!({ "id": id, "name": name, "verdict": verdict, "failures": failures, "waivers": waivers })
        })
        .collect();
    let verdict = if !r.failures.is_empty() {
        "red"
    } else if r.exempt {
        "exempt"
    } else {
        "green"
    };
    serde_json::json!({
        "schema": "dod-checks/v1", "level": r.level.name(), "tip": r.tip, "base": r.base, "target": target,
        "verdict": verdict, "receipt": false, "checks": checks,
    })
}

/// UC-REV-4's one reason, printed by check 3 and recorded in the dod receipt.
fn one_part_why(plan: &str) -> String {
    format!("one-part epic ({plan}): the epic review covers this work unit (UC-REV-4)")
}

/// The tip passed with no review of its own because its epic is one-part: the reason, else `None`.
fn one_part_reason(r: &Report) -> Option<String> {
    r.one_part.as_deref().filter(|_| r.tip_cr.is_none()).map(one_part_why)
}

/// The range a sign-off signs, once checks 1-7 are green on it.
pub(crate) struct Ready {
    pub tip: String,
    pub base: String,
    pub target: String,
    /// The tip's cr note as checks 3-5 read it; `None` when the signer waives the review (not read).
    pub cr: Option<CrNote>,
}

/// mr confirm's sign-last rule (Trawler DEC-27): checks 1-7 must already be green on the tip.
/// Red -> the failures are printed and `None`; green -> the range to sign and the cr note read.
/// `waive`: the signer waives the tip's own review in this sign-off (UC-REV-2), so its review - the
/// cr note and checks 3-5 on it - is the one thing not yet required; everything else still is.
pub(crate) fn sign_ready(repo: &Path, cfg: &Config, epic: bool, tip_ref: &str, rest: &[&str], waive: bool) -> Result<Option<Ready>, String> {
    let level = if epic { Level::Epic } else { Level::Wu };
    let target = target_of(repo, cfg, level, tip_ref, rest)?;
    let r = verify_with(repo, cfg, level, tip_ref, &target, !waive)?;
    if !r.failures.is_empty() {
        print(&r, "mr confirm");
        return Ok(None);
    }
    Ok(Some(Ready { tip: r.tip, base: r.base, target, cr: r.tip_cr }))
}

/// pre-merge-commit: tip = the merge head, target = HEAD, level from HEAD's branch.
/// `cfg` is HEAD's committed config (main.rs `load_config_at_head`), not the merged tree's.
fn hook(repo: &Path, cfg: &Config) -> Result<i32, String> {
    let branch = git(repo, &["symbolic-ref", "--short", "-q", "HEAD"], &[]).unwrap_or_default();
    let level = if branch == cfg.branches.main {
        Level::Epic
    } else if branch.starts_with(cfg.branches.epic_prefix.as_str()) {
        Level::Wu
    } else {
        return Ok(0); // merges into other branches are ungated
    };
    let mut heads: Vec<String> = std::fs::read_to_string(repo.join(git(repo, &["rev-parse", "--git-path", "MERGE_HEAD"], &[])?))
        .unwrap_or_default()
        .lines()
        .filter(|l| !l.trim().is_empty())
        .map(String::from)
        .collect();
    if heads.is_empty() {
        // An automatic merge runs pre-merge-commit before MERGE_HEAD exists; the revs are in the reflog action.
        let action = std::env::var("GIT_REFLOG_ACTION").unwrap_or_default();
        for rev in action.strip_prefix("merge ").unwrap_or("").split_whitespace() {
            heads.push(git(repo, &["rev-parse", &format!("{rev}^{{commit}}")], &[])?);
        }
    }
    match heads.as_slice() {
        // Fail closed: e.g. `git pull` sets GIT_REFLOG_ACTION to "pull ...", so the heads are unknowable.
        [] => {
            eprintln!(
                "merge refused - cannot determine what is being merged into {branch} (no MERGE_HEAD, GIT_REFLOG_ACTION={:?}), so the gate cannot judge it\n  fix -> git merge --abort, then merge the branch directly: git merge --no-ff <branch>   (fetch first instead of git pull)",
                std::env::var("GIT_REFLOG_ACTION").unwrap_or_default()
            );
            Ok(1)
        }
        [tip] if level == Level::Wu && is_ancestor(repo, tip, &cfg.branches.main) => {
            println!("back-merge of landed history {} - not a WU seam, gate not required", short(tip));
            Ok(0)
        }
        [tip] => {
            let code = run(repo, cfg, level, tip, "HEAD", RunOpts { guard: false, out: Out::Receipt, key: false })?;
            if code != 0 || level == Level::Wu {
                return Ok(code);
            }
            let code = crate::check::check(repo, cfg, true)?; // the merged tree, before it lands on main: every stage on the whole tree
            if code != 0 {
                eprintln!("merge refused - the merged tree fails keel check; git merge --abort, fix it on the epic, merge again");
            }
            Ok(code)
        }
        _ => {
            eprintln!("octopus merge refused - the gate verifies one branch per merge; merge WUs one at a time");
            Ok(1)
        }
    }
}

/// pre-push: every first-parent seam in old..new of `branch` passes its own gate - a plain commit
/// the commit gate, a merge its level's gate (into main: epic, else wu) and sign-off. A `--no-commit`
/// merge never ran pre-merge-commit and a `--ff-only` one made no merge commit, so this is the last gate.
pub(crate) fn range(repo: &Path, cfg: &Config, old: &str, new: &str, branch: &str) -> Result<i32, String> {
    let merges = if branch == cfg.branches.main { Level::Epic } else { Level::Wu };
    let main = cfg.branches.main.as_str();
    let tip = git(repo, &["rev-parse", &format!("{new}^{{commit}}")], &[])?;
    let mut list = vec!["rev-list".to_string(), "--first-parent".into(), "--parents".into(), format!("{old}..{new}")];
    // On an epic branch, what is already on main landed through a gated epic merge (B23): not walked.
    if merges == Level::Wu && git(repo, &["rev-parse", "--verify", "-q", &format!("{main}^{{commit}}")], &[]).is_ok() {
        list.push(format!("^{main}"));
    }
    let mut red = false;
    for line in git(repo, &list.iter().map(String::as_str).collect::<Vec<_>>(), &[])?.lines() {
        let p: Vec<&str> = line.split_whitespace().collect();
        let r = match p.as_slice() {
            [c, first] if merges == Level::Epic => verify(repo, cfg, Level::Commit, c, first)?,
            [c, first] => verify_plain(repo, cfg, c, first, main, *c == tip)?,
            // Already landed on the remote branch, or a back-merge of main into an epic: not a seam.
            [_, first, wu] if is_ancestor(repo, wu, first) || is_ancestor(repo, wu, old) || (merges == Level::Wu && is_ancestor(repo, wu, main)) => continue,
            [m, first, wu] => {
                let mut r = if merges == Level::Wu { verify_seam(repo, cfg, wu, first, None, branch, m)? } else { verify(repo, cfg, merges, wu, first)? };
                if let Err((what, fix)) = mr::manual_review(repo, cfg, merges.name(), &r.tip, &r.base, first, r.tip_cr.as_ref()) {
                    r.fail("8·manual-review", what, fix);
                }
                r
            }
            [m, ..] if p.len() > 3 => {
                eprintln!("push refused - {} is an octopus merge; parents beyond the second were never gated", short(m));
                red = true;
                continue;
            }
            _ => continue,
        };
        if !r.failures.is_empty() {
            print(&r, "verify-dod");
            red = true;
        }
    }
    Ok(red as i32)
}

/// Which range a plain commit's test and doc notes were written for. Every note names its range's
/// base: the epic's when it equals where the branch left main and that is not the commit's own parent
/// (there the two ranges are one commit, judged as a commit).
#[derive(Clone, Copy, PartialEq, Debug)]
enum NoteRange {
    Commit,
    Epic,
}

fn note_range(bases: &[&str], parent: &str, epic_base: &str) -> NoteRange {
    if epic_base != parent && !bases.is_empty() && bases.iter().all(|b| *b == epic_base) {
        NoteRange::Epic
    } else {
        NoteRange::Commit
    }
}

/// B23, B20: epic-range notes judge a plain commit over the epic when it is the pushed tip or changes
/// no code (the archive commit). A code commit inside the range stays a commit (owner, 2026-11-13).
fn judged_as(notes: NoteRange, pushed_tip: bool, changes_code: bool) -> Level {
    if notes == NoteRange::Epic && (pushed_tip || !changes_code) {
        Level::Close
    } else {
        Level::Commit
    }
}

/// Judge a plain first-parent commit `c` (parent `parent`) of an epic branch: over the epic (`close`)
/// or alone (`commit`), by `judged_as`. `main`: what the epic merges into. Its test and doc notes are
/// read once, here, and judged from what was read. A note present but unreadable names no base, so the
/// commit gate judges it and reports why.
fn verify_plain(repo: &Path, cfg: &Config, c: &str, parent: &str, main: &str, pushed_tip: bool) -> Result<Report, String> {
    let epic_base = git(repo, &["merge-base", main, c], &[])?;
    let seen: Vec<(&'static str, Result<Option<String>, String>)> = SEAM_NOTES[..2].iter().copied().map(|kind| (kind, notes::raw(repo, kind, c))).collect();
    let bases: Vec<String> = seen
        .iter()
        .filter_map(|(_, raw)| raw.as_ref().map(Option::as_deref).transpose())
        .map(|raw| {
            let v = raw.ok().and_then(|s| serde_json::from_str::<serde_json::Value>(s).ok());
            v.and_then(|v| v["base"].as_str().map(String::from)).unwrap_or_default()
        })
        .collect();
    let range = note_range(&bases.iter().map(String::as_str).collect::<Vec<_>>(), parent, &epic_base);
    let changes_code = range == NoteRange::Epic && !pushed_tip && !notes::names(repo, parent, c, &cfg.code_paths)?.is_empty();
    let level = judged_as(range, pushed_tip, changes_code);
    let target = if level == Level::Close { main } else { parent };
    let (mut r, names) = open(repo, cfg, level, c, target)?;
    r.seen = seen;
    judge(repo, cfg, r, &names, target, true)
}

/// Before a review starts: right checkout, clean tree, check green, checks 1-2 on the test note, and
/// the review schedule: the round about to run and its scope, or 0·review-cap (UC-REV-3).
fn preflight(repo: &Path, cfg: &Config, level: Level, tip_ref: &str, target: &str) -> Result<i32, String> {
    let (mut r, names) = open(repo, cfg, level, tip_ref, target)?;
    guard_hooks(repo, &mut r);
    if r.exempt {
        print(&r, "preflight");
        return Ok(0);
    }
    if git(repo, &["rev-parse", "HEAD"], &[])? != r.tip {
        r.fail("0·tree", format!("the checkout is not on the tip {}", short(&r.tip)), format!("git checkout {tip_ref}, then preflight again"));
    } else if !git(repo, &["status", "--porcelain", "--untracked-files=no"], &[])?.is_empty() {
        r.fail("0·tree", "the working tree has uncommitted changes".into(), "commit or stash them, then preflight again");
    } else if crate::check::check(repo, cfg, level != Level::Wu)? != 0 {
        r.fail("0·tree", "keel check is red on the tip".into(), "get lint and tests green before the review runs");
    }
    check_tip(repo, cfg, &mut r, &names, false, true)?;
    match review::Schedule::read(repo, &r.base, &r.tip, target, &cfg.branches.main, &cfg.code_paths).and_then(|s| s.next()) {
        Ok(next) => {
            let (commands, changed) = match &next.since {
                Some(since) => {
                    let diffs = notes::own_diffs(repo, since, &r.tip)?;
                    (
                        notes::own_diff_commands(&diffs, &cfg.code_paths),
                        notes::changed_text(Ok(notes::diff_names(repo, &diffs, &cfg.code_paths)?), &format!("{since}..{}", r.tip)),
                    )
                }
                None => (String::new(), String::new()),
            };
            println!("{}", next.announce(&r.base, &r.tip, &commands, &changed));
        }
        Err((what, fix)) => r.fail("0·review-cap", what, fix),
    }
    print(&r, "preflight");
    Ok(!r.failures.is_empty() as i32)
}

pub(crate) const USAGE: &str =
    "usage: keel verify-dod <wu|epic> <tip> [--target R] [--no-receipt [--json]] [--key-signed] | commit <sha> | hook | range <old> <new>\n       keel preflight <wu|epic> <tip> [--target R]";

/// What a gate run gives: the receipt on green, a dry run (`--no-receipt`), or K1's JSON read.
#[derive(Clone, Copy, PartialEq, Debug)]
enum Out {
    Receipt,
    Dry,
    Json,
}

/// The gate's options after `<level> <tip>` (K2), checked before anything runs: `--target R` on both,
/// `--no-receipt` on `verify-dod` (`receipt_ok`); the strict reader is `notes::args_problem`, so a
/// typo is refused and never writes. `--json` (K1) only beside `--no-receipt`: the JSON read never
/// writes.
fn opts(cmd: &str, tip: &str, rest: &[&str], receipt_ok: bool) -> Result<Out, String> {
    let bare: &[&str] = if receipt_ok { &["--no-receipt", "--json", "--key-signed"] } else { &[] };
    let (receipt, json) = (!rest.contains(&"--no-receipt"), rest.contains(&"--json"));
    let problem = if tip.starts_with('-') {
        Some(format!("'{tip}' is not a tip: give the WU or epic tip before any option"))
    } else {
        notes::args_problem(rest, &[notes::TARGET], bare, &[])
            .or_else(|| (json && receipt).then(|| "--json needs --no-receipt: the JSON read writes nothing".to_string()))
    };
    match problem {
        Some(what) => Err(format!("keel: {cmd} refused - {what}\n{USAGE}")),
        None if json => Ok(Out::Json),
        None if receipt => Ok(Out::Receipt),
        None => Ok(Out::Dry),
    }
}

fn level_of(s: &str) -> Result<Level, String> {
    match s {
        "wu" => Ok(Level::Wu),
        "epic" => Ok(Level::Epic),
        _ => Err(USAGE.into()),
    }
}

/// Whether `name` is a local branch, so its name alone decides a WU's target.
fn is_local_branch(repo: &Path, name: &str) -> bool {
    git(repo, &["rev-parse", "--verify", "-q", &format!("refs/heads/{name}")], &[]).is_ok()
}

/// The local branches whose history holds `sha`, as their names without `refs/heads/`.
/// `%(refname:short)` disambiguates against tags, so a tag named like a holder turns
/// `epic/e` into `heads/epic/e` and the prefix match below finds nothing (E-SEED3 review
/// round 1, I1); a full refname stripped here cannot be renamed by another ref.
fn holders(repo: &Path, sha: &str) -> Result<Vec<String>, String> {
    let args = ["for-each-ref", "--contains", sha, "--format=%(refname)", "refs/heads"];
    Ok(git(repo, &args, &[])?.lines().map(|l| l.strip_prefix("refs/heads/").unwrap_or(l).to_string()).collect())
}

fn unresolved_target(cfg: &Config, sha: &str, why: &str) -> String {
    format!(
        "keel: cannot tell which branch judges {} - {why}\n  fix -> name it: --target <the branch the WU is measured against>, e.g. --target {}<name>",
        short(sha),
        cfg.branches.epic_prefix
    )
}

/// Epic default target is main; a WU's is inferred from its branch (notes::target). A tip that names
/// no local branch - a bare commit id, `HEAD` on a detached checkout - is resolved from the branches
/// that hold it, or refused: main is never a guess (e-router-v2 R7). The grammar itself lives in
/// `notes`, so the writer and this gate read one rule.
fn target_of(repo: &Path, cfg: &Config, level: Level, tip: &str, rest: &[&str]) -> Result<String, String> {
    if level == Level::Epic || notes::target_flag(rest).is_some() || is_local_branch(repo, tip) {
        return Ok(notes::target(cfg, if level == Level::Epic { "" } else { tip }, rest));
    }
    let sha = git(repo, &["rev-parse", &format!("{tip}^{{commit}}")], &[])?;
    let target = notes::target_from_holders(cfg, &holders(repo, &sha)?).map_err(|why| unresolved_target(cfg, &sha, &why))?;
    if !is_local_branch(repo, &target) {
        return Err(unresolved_target(cfg, &sha, &format!("{target} is not a local branch, so the range cannot be measured")));
    }
    Ok(target)
}

pub fn verify_dod(repo: &Path, cfg: &Config, args: &[&str]) -> Result<i32, String> {
    match args {
        ["commit", sha] => run(repo, cfg, Level::Commit, sha, &format!("{sha}^"), RunOpts { guard: false, out: Out::Receipt, key: false }),
        ["hook"] => hook(repo, cfg),
        ["range", old, new] => range(repo, cfg, old, new, new),
        [lvl, tip, rest @ ..] => {
            let level = level_of(lvl)?;
            let out = opts("verify-dod", tip, rest, true)?;
            let key = rest.contains(&"--key-signed");
            run(repo, cfg, level, tip, &target_of(repo, cfg, level, tip, rest)?, RunOpts { guard: true, out, key })
        }
        _ => Err(USAGE.into()),
    }
}

pub fn preflight_cmd(repo: &Path, cfg: &Config, args: &[&str]) -> Result<i32, String> {
    match args {
        [lvl, tip, rest @ ..] => {
            let level = level_of(lvl)?;
            opts("preflight", tip, rest, false)?;
            preflight(repo, cfg, level, tip, &target_of(repo, cfg, level, tip, rest)?)
        }
        _ => Err(USAGE.into()),
    }
}

#[cfg(test)]
mod tests {
    use super::inert;
    use super::review_verdict as review;
    use super::{check_name, checks_json, judged_as, note_range, opts, top_id, Failure, Level, NoteRange, Out, Report};
    use crate::notes::CrNote;

    #[test]
    fn notes_are_the_epics_only_when_every_one_names_the_epic_base_and_that_is_not_the_parent() {
        let pool = ["parent", "epic", "other", ""];
        let mut sets: Vec<Vec<&str>> = vec![vec![]];
        sets.extend(pool.iter().map(|b| vec![*b]));
        sets.extend(pool.iter().flat_map(|a| pool.iter().map(move |b| vec![*a, *b])));
        for (parent, epic) in [("parent", "epic"), ("epic", "epic")] {
            for bases in &sets {
                let want = parent != epic && !bases.is_empty() && bases.iter().all(|b| *b == epic);
                let got = note_range(bases, parent, epic);
                assert_eq!(got == NoteRange::Epic, want, "bases {bases:?}, parent {parent}, epic base {epic}");
            }
        }
    }

    #[test]
    fn epic_notes_judge_the_pushed_tip_or_a_commit_without_code_over_the_epic_and_nothing_else() {
        for notes in [NoteRange::Commit, NoteRange::Epic] {
            for tip in [false, true] {
                for code in [false, true] {
                    let want = if notes == NoteRange::Epic && (tip || !code) { Level::Close } else { Level::Commit };
                    assert!(judged_as(notes, tip, code) == want, "{notes:?} tip={tip} code={code}");
                }
            }
        }
    }

    fn cr(verdict: &str, waiver: Option<&str>) -> CrNote {
        let mut j = serde_json::json!({"schema": "cr/v1", "tip": "t", "base": "b", "branch": null, "committer": "c",
            "timestamp": 0, "verdict": verdict, "blockers": 0, "importants": 0, "code_diff_hash": "h"});
        if let Some(w) = waiver {
            j["waiver"] = w.into();
        }
        serde_json::from_value(j).unwrap()
    }

    /// B17: recorded text reaches the terminal inert; the check ids' middle dot and a fix's own
    /// line breaks stay.
    #[test]
    fn the_printout_escapes_recorded_text_and_keeps_its_own_layout() {
        assert_eq!(inert("WAIVED 3·review: cap", false), "WAIVED 3·review: cap");
        assert_eq!(inert("r\u{1b}[2K\u{7}\u{200b}\\", false), r"r\u{1b}[2K\u{7}\u{200b}\\");
        assert_eq!(inert("a\nFAIL  fake", false), r"a\u{a}FAIL  fake", "a recorded line break cannot start a line");
        assert_eq!(inert("one\n      two\u{1b}", true), "one\n      two\\u{1b}", "a fix keeps its lines, each escaped");
        assert_eq!(inert("7·walk·3·review", false), "7·walk·3·review");
        assert_eq!(inert("café 日本", true), "café 日本");
    }

    #[test]
    fn check_3_passes_a_pass_and_a_reasoned_waiver_only() {
        assert_eq!(review(&cr("PASS", None)), Ok(None));
        assert_eq!(review(&cr("PASS", Some("stray"))), Ok(None));
        assert_eq!(review(&cr("WAIVED", Some("  owner ruling  "))), Ok(Some("owner ruling".to_string())));
        for (v, w, needle) in [
            ("WAIVED", None, "no reason"),
            ("WAIVED", Some(" \n"), "no reason"),
            ("FAIL", None, "verdict is FAIL"),
            ("FAIL", Some("a reason on a FAIL waives nothing"), "verdict is FAIL"),
            ("CAPPED", Some("unknown verdict"), "verdict is CAPPED"),
            ("WAIVED", Some("--blockers"), "no reason"),
        ] {
            let (what, fix) = review(&cr(v, w)).unwrap_err();
            assert!(what.contains(needle) && !fix.is_empty(), "{v} {w:?}: {what}");
            assert!(!fix.contains("--verdict WAIVED"), "no fix line tells an agent to write a waiver: {fix}");
        }
    }

    #[test]
    fn opts_take_a_target_and_no_receipt_once_each_in_either_order() {
        let ok = |rest: &[&str], receipt_ok| opts("verify-dod", "wu/e/a", rest, receipt_ok).unwrap();
        assert_eq!(ok(&[], true), Out::Receipt);
        assert_eq!(ok(&["--no-receipt"], true), Out::Dry);
        assert_eq!(ok(&["--target", "epic/e", "--no-receipt"], true), Out::Dry);
        assert_eq!(ok(&["--no-receipt", "--target", "epic/e"], true), Out::Dry);
        assert_eq!(ok(&["--target", "epic/e"], false), Out::Receipt, "preflight takes --target");
        assert_eq!(ok(&["--no-receipt", "--json"], true), Out::Json, "K1");
        assert_eq!(ok(&["--json", "--target", "epic/e", "--no-receipt"], true), Out::Json, "K1, any order");
    }

    #[test]
    fn opts_refuse_anything_else_naming_it_with_the_usage() {
        for (tip, rest, receipt_ok, needle) in [
            ("wu/e/a", &["--no-reciept"][..], true, "unknown argument '--no-reciept'"),
            ("wu/e/a", &["stray"], true, "unknown argument 'stray'"),
            ("wu/e/a", &["--target=epic/e"], true, "unknown argument '--target=epic/e'"),
            ("wu/e/a", &["--target"], true, "--target needs a value"),
            ("wu/e/a", &["--target", "--no-receipt"], true, "--target needs a value"),
            ("wu/e/a", &["--target", "a", "--target", "b"], true, "--target given twice"),
            ("wu/e/a", &["--no-receipt", "--no-receipt"], true, "--no-receipt given twice"),
            ("wu/e/a", &["--no-receipt"], false, "unknown argument '--no-receipt'"),
            ("--target", &["epic/e"], true, "'--target' is not a tip"),
            ("wu/e/a", &["--json"], true, "--json needs --no-receipt"),
            ("wu/e/a", &["--json", "--target", "epic/e"], true, "--json needs --no-receipt"),
            ("wu/e/a", &["--no-receipt", "--json", "--json"], true, "--json given twice"),
            ("wu/e/a", &["--no-receipt", "--json=1"], true, "unknown argument '--json=1'"),
            ("wu/e/a", &["--no-receipt", "--json"], false, "unknown argument '--no-receipt'"),
        ] {
            let e = opts("verify-dod", tip, rest, receipt_ok).unwrap_err();
            assert!(e.starts_with("keel: verify-dod refused - ") && e.contains(needle) && e.ends_with(super::USAGE), "{rest:?}: {e}");
        }
    }

    fn report(level: Level, exempt: bool, failures: &[(&str, &str)], waived: &[&str]) -> Report {
        Report {
            level,
            tip_ref: "wu/e/a".into(),
            tip: "t".repeat(40),
            base: "b".repeat(40),
            exempt,
            skipped: if exempt { level.ids().iter().copied().filter(|id| !id.starts_with('7') && !id.starts_with('8')).collect() } else { vec![] },
            failures: failures.iter().map(|(c, w)| Failure { check: c.to_string(), what: w.to_string(), fix: format!("fix {c}") }).collect(),
            waived: waived.iter().map(|w| w.to_string()).collect(),
            review_waiver: None,
            tip_cr: None,
            one_part: None,
            target: "epic/e".into(),
            epic_base: None,
            epic_id: None,
            seen: vec![],
        }
    }

    /// The merge of main into E-APPSIGN: a one-part WU's waived review (E-ROUTERMERGE) reads waived
    /// in the K1 JSON, and `--key-signed` rides beside `--no-receipt --json`.
    #[test]
    fn a_one_part_wus_review_reads_waived_and_key_signed_takes_the_json_read() {
        use super::{one_part_reason, one_part_why};
        let w = format!("3·review: not required - {}", one_part_why("docs/work/e/plan.yaml"));
        let mut r = report(Level::Wu, false, &[], &[&w]);
        r.one_part = Some("docs/work/e/plan.yaml".into());
        let j = checks_json(&r, "epic/e");
        assert_eq!(j["verdict"], "green");
        assert!(verdicts(&j).contains(&("3·review".into(), "waived".into())), "{j}");
        assert_eq!(one_part_reason(&r).as_deref(), Some(w.trim_start_matches("3·review: not required - ")));
        let ok = |rest: &[&str]| opts("verify-dod", "wu/e/a", rest, true).unwrap();
        assert_eq!(ok(&["--no-receipt", "--json", "--key-signed"]), Out::Json);
        assert_eq!(ok(&["--key-signed", "--no-receipt"]), Out::Dry);
        assert_eq!(ok(&["--key-signed"]), Out::Receipt);
        assert!(opts("verify-dod", "wu/e/a", &["--key-signed"], false).is_err(), "preflight refuses --key-signed");
    }

    fn verdicts(j: &serde_json::Value) -> Vec<(String, String)> {
        j["checks"].as_array().unwrap().iter().map(|c| (c["id"].as_str().unwrap().into(), c["verdict"].as_str().unwrap().into())).collect()
    }

    #[test]
    fn a_check_name_is_the_word_after_its_number_in_a_failure_or_a_waiver() {
        for (id, name) in [
            ("1·notes", "notes"),
            ("0·hooks", "hooks"),
            ("7·walk·3·review", "walk"),
            ("3·review: owner ruling", "review"),
            ("7·walk seam abc waived: safe", "walk"),
            ("7·walk [wu abc] 3·review: x", "walk"),
            ("8·manual-review", "manual-review"),
        ] {
            assert_eq!(check_name(id), name, "{id}");
        }
    }

    /// K1: one entry per check of the level, in the gate's order, each with its own verdict.
    #[test]
    fn the_json_gives_each_check_of_the_level_its_verdict_and_keels_fix_line() {
        let green = checks_json(&report(Level::Wu, false, &[], &[]), "epic/e");
        assert_eq!(green["schema"], "dod-checks/v1");
        assert_eq!((green["verdict"].as_str(), green["level"].as_str(), green["target"].as_str()), (Some("green"), Some("wu"), Some("epic/e")));
        assert_eq!(green["receipt"], false);
        let ids: Vec<String> = verdicts(&green).into_iter().map(|(i, v)| format!("{i}={v}")).collect();
        assert_eq!(
            ids,
            ["1·notes", "2·manifest", "3·review", "4·review-base", "5·diff-binding", "6·doc-note", "8·manual-review"].map(|i| format!("{i}=green"))
        );

        let red = checks_json(&report(Level::Epic, false, &[("1·notes", "no test"), ("7·walk·3·review", "[wu x] bad")], &["3·review: ruled"]), "main");
        assert_eq!(red["verdict"], "red");
        let v = verdicts(&red);
        assert!(v.contains(&("1·notes".into(), "red".into())) && v.contains(&("7·walk".into(), "red".into())), "{v:?}");
        assert!(v.contains(&("3·review".into(), "waived".into())) && v.contains(&("2·manifest".into(), "green".into())), "{v:?}");
        let walk = red["checks"].as_array().unwrap().iter().find(|c| c["name"] == "walk").unwrap();
        assert_eq!(walk["failures"][0]["fix"], "fix 7·walk·3·review");
        assert_eq!(walk["failures"][0]["check"], "7·walk·3·review");
        let review = red["checks"].as_array().unwrap().iter().find(|c| c["name"] == "review").unwrap();
        assert_eq!(review["waivers"][0], "3·review: ruled");
    }

    #[test]
    fn an_exempt_diff_exempts_the_evidence_checks_only_and_guard_d_comes_first() {
        let ex = checks_json(&report(Level::Epic, true, &[], &[]), "main");
        assert_eq!(ex["verdict"], "exempt");
        for (id, v) in verdicts(&ex) {
            let want = if id == "7·walk" || id == "8·manual-review" { "green" } else { "exempt" };
            assert_eq!(v, want, "{id}");
        }
        let hooks = checks_json(&report(Level::Wu, false, &[("0·hooks", "core.hooksPath unset")], &[]), "epic/e");
        assert_eq!(verdicts(&hooks)[0], ("0·hooks".into(), "red".into()));
        assert_eq!(verdicts(&hooks).len(), 8);
    }

    /// Review round 1, finding 1: a check's id is the gate's own, never rebuilt from a second list.
    #[test]
    fn every_check_id_in_the_json_is_the_one_the_text_gate_prints() {
        for (id, top) in [("0·tree", "0·tree"), ("0·review-cap", "0·review-cap"), ("0·hooks", "0·hooks"), ("7·walk·3·review", "7·walk"), ("1·notes", "1·notes")]
        {
            assert_eq!(top_id(id), top);
        }
        for (check, want) in [("0·tree", "0·tree"), ("0·review-cap", "0·review-cap")] {
            let j = checks_json(&report(Level::Wu, false, &[(check, "x")], &[]), "epic/e");
            assert_eq!(j["checks"][0]["id"], want, "{j}");
            assert_eq!(j["checks"][0]["failures"][0]["check"], check);
        }
        for level in [Level::Commit, Level::Close, Level::Wu, Level::Epic] {
            let names: Vec<String> = level.ids().iter().map(|id| id.split('·').nth(1).unwrap().to_string()).collect();
            assert_eq!(level.checks(), names, "the receipt names are the ids' names");
        }
    }

    /// Review round 1, finding 2: "exempt" is what judge skipped, nothing else - an archive's doc-note ran.
    #[test]
    fn only_the_checks_judge_skipped_read_exempt() {
        let mut r = report(Level::Wu, true, &[], &[]);
        r.skipped.retain(|id| !["1·notes", "6·doc-note"].contains(id));
        let j = checks_json(&r, "epic/e");
        let v = verdicts(&j);
        assert!(v.contains(&("6·doc-note".into(), "green".into())) && v.contains(&("1·notes".into(), "green".into())), "{v:?}");
        assert!(v.contains(&("3·review".into(), "exempt".into())), "{v:?}");
    }

    #[test]
    fn recorded_text_in_the_json_stays_text() {
        let j = checks_json(&report(Level::Wu, false, &[("6·doc-note", "a\u{1b}[2K\n<b>\"x\"")], &[]), "epic/e");
        let out = j.to_string();
        assert!(!out.contains('\u{1b}') && !out.contains('\n'), "{out}");
        let back: serde_json::Value = serde_json::from_str(&out).unwrap();
        assert_eq!(back["checks"][5]["failures"][0]["what"], "a\u{1b}[2K\n<b>\"x\"");
    }
}
