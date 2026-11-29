//! The data file's checks: the head, field shapes, types, sizes, WU summaries and test plans (split from verify_doc.rs, E-MODSPLIT.W2).

use crate::verify_doc::*;
use std::collections::HashSet;
use yaml_rust2::parser::{Event, Parser};
use yaml_rust2::{Yaml, YamlLoader};

/// What a data file tells a reader looking for a page (E-APPLIST.W12, `keel doc-roles`): its roles,
/// exactly as `data_roles` gives them, and the `id` and `page` of the document holding `artifact`,
/// each when it is text (trimmed, not empty).
#[derive(Debug, PartialEq, Eq)]
pub struct DataHead {
    pub roles: Vec<String>,
    pub id: Option<String>,
    pub page: Option<String>,
}

/// A data file's roles, id and page, loaded once; `Err` exactly when `data_roles` is one, and why.
pub fn data_head(src: impl AsRef<[u8]>) -> Result<DataHead, String> {
    let bytes = src.as_ref();
    if let Some(p) = size_problem(bytes.len() as u64) {
        return Err(p);
    }
    let src = std::str::from_utf8(bytes).map_err(|_| "the data file is not UTF-8 text".to_string())?;
    let docs = load_data(src)?;
    let Some(h) = holding_artifact(&docs).and_then(|d| d.as_hash()) else {
        return Err("no field \"artifact\"".into());
    };
    let get = |k: &str| h.get(&Yaml::String(k.into()));
    let a = get("artifact").ok_or_else(|| "no field \"artifact\"".to_string())?;
    let roles: Vec<String> = artifact_roles(a)
        .map_err(|other| format!("artifact {} is neither text nor a list", shown(other)))?
        .into_iter()
        .map(|r| r.map_err(|r| format!("artifact holds {}, not a role", shown(r))))
        .collect::<Result<_, _>>()?;
    if let Some(p) = role_problem(&roles) {
        return Err(p);
    }
    let text = |k: &str| get(k).and_then(Yaml::as_str).map(str::trim).filter(|s| !s.is_empty()).map(String::from);
    Ok(DataHead { roles, id: text("id"), page: text("page") })
}

/// A data file's text as YAML documents: a byte-order mark read past; its shape read first
/// (`shape_problem`: size, nesting, anchors). `Err` is the problem: a shape refusal, or "not valid
/// YAML".
pub(crate) fn load_data(src: &str) -> Result<Vec<Yaml>, String> {
    // A byte-order mark may open a YAML stream; the parser would read it as part of the first key.
    let src = src.strip_prefix('\u{feff}').unwrap_or(src);
    if let Some(p) = shape_problem(src) {
        return Err(p);
    }
    YamlLoader::load_from_str(src).map_err(|e| format!("not valid YAML: {e}"))
}

/// What a data file is: not one (no `artifact` field, no page beside it - another kind of data), a
/// draft (silent), or one to check: its roles (empty when unknown) and its problems.
#[derive(Debug, PartialEq)]
pub(crate) enum Data {
    None,
    Draft,
    Checked { roles: Vec<String>, problems: Vec<String> },
}

/// Reads one data file's text against its role's fields (DEC-69). `page` is the page file name the
/// data file must serve (its own name, ending `.html`); `page_exists`, whether that file is beside it.
pub(crate) fn read_data(src: &str, page: &str, page_exists: bool) -> Data {
    let docs = match load_data(src) {
        Ok(d) => d,
        Err(p) => return Data::Checked { roles: vec![], problems: vec![p] },
    };
    match docs.as_slice() {
        [d] => check_doc(d, page, page_exists),
        [] => unfit("the data file is empty: it needs its role's fields".into(), page_exists),
        _ => {
            // Several documents: a data file still when one of them holds `artifact`; that one is
            // checked as a single document would be, and the file is red for its several documents.
            let many = format!("the data file holds {} YAML documents; it is one", docs.len());
            let Some(d) = holding_artifact(&docs) else {
                return unfit(many, page_exists);
            };
            match check_doc(d, page, page_exists) {
                Data::Checked { roles, problems } => Data::Checked { roles, problems: std::iter::once(many).chain(problems).collect() },
                // A draft does not silence a file of several documents (it holds `artifact`, so never None).
                Data::None | Data::Draft => Data::Checked { roles: vec![], problems: vec![many] },
            }
        }
    }
}

/// A data file of the wrong shape: red beside its page, other data with none.
pub(crate) fn unfit(problem: String, page_exists: bool) -> Data {
    if page_exists {
        Data::Checked { roles: vec![], problems: vec![problem] }
    } else {
        Data::None
    }
}

/// (required, known) fields for these roles: the common ones, `epic` for a WU's own doc, and the
/// union of the roles' checklists, a shared field once.
pub(crate) fn fields(roles: &[&str]) -> (Vec<&'static str>, Vec<&'static str>) {
    let mut required = COMMON.to_vec();
    let add = |v: &mut Vec<&'static str>, f: &'static str| {
        if !v.contains(&f) {
            v.push(f);
        }
    };
    if !roles.is_empty() && roles.iter().all(|r| r.starts_with("wu-")) {
        add(&mut required, "epic");
    }
    for r in roles {
        for f in role_fields(r) {
            add(&mut required, f);
        }
    }
    let mut known = required.clone();
    for f in OPTIONAL {
        add(&mut known, f);
    }
    (required, known)
}

/// A role's own required checklist, beyond the common fields and `epic` (`ROLE_TABLE`); none for a
/// name that is no role.
pub(crate) fn role_fields(role: &str) -> &'static [&'static str] {
    ROLE_TABLE.iter().find(|(n, ..)| *n == role).map_or(&[], |(_, f, _)| f)
}

/// What reads a list field's entries: its value, its entries, the doc's `id`; its problems.
pub(crate) type EntryCheck = fn(&Yaml, &[&str], Option<&str>) -> Vec<String>;

/// The list fields whose entries the check reads, each with its entries and the checker that reads
/// them, in the order their problems come: an epic plan's `wu-summaries` and each WU's fields, a WU
/// plan's `test-plan` and each level. The one map from a field to its entries and its checker.
pub(crate) const LIST_FIELDS: &[(&str, &[&str], EntryCheck)] =
    &[("wu-summaries", WU_SUB, wu_summaries), ("test-plan", TEST_LEVELS, |t, levels, _| test_plan(t, levels))];

/// The cap a page with these roles holds (DEC-69): a one-part epic takes the larger, its epic's.
pub(crate) fn role_cap(roles: &[String]) -> Option<usize> {
    roles.iter().filter_map(|r| ROLE_TABLE.iter().find(|(n, ..)| n == r).map(|(.., c)| *c)).max()
}

/// How deep a data file's collections may nest, the root mapping counted as one level. The loader
/// recurses once per level, so a few thousand levels overflow the stack; a plan or result needs a
/// handful.
pub(crate) const MAX_DEPTH: usize = 64;
/// How many bytes a data file may hold; the largest of Keel's own is under 50 KB. Checked on the
/// file's size before it is read (`size_problem`).
pub(crate) const MAX_DATA_BYTES: usize = 1 << 20;

/// Why a data file of `len` bytes is not read at all, if it is not: over `MAX_DATA_BYTES`. Asked of
/// a file's size before its bytes are read (the doc check's metadata, the sign-off's `git cat-file
/// -s`), and again of the text in hand.
pub fn size_problem(len: u64) -> Option<String> {
    (len > MAX_DATA_BYTES as u64).then(|| format!("the data file is {len} bytes, over the {MAX_DATA_BYTES} a data file may hold"))
}

/// A data file's anchors and aliases are refused, not expanded: the loader copies an alias's value
/// at each use with no bound, so a few hundred bytes of nested ones (billion laughs) would hang.
pub(crate) const ANCHORS: &str = "the data file uses a YAML anchor or alias (&name, *name): write each value out";

/// Why a data file's text must not reach the loader, if it must not: over `MAX_DATA_BYTES`, nested
/// deeper than `MAX_DEPTH`, or holding an anchor or an alias (`ANCHORS`). Read from the parser's
/// events one at a time, in a loop with a depth count: no recursion, and no alias expanded. Text that
/// does not parse stops the walk; the loader names it.
pub(crate) fn shape_problem(src: &str) -> Option<String> {
    if let Some(p) = size_problem(src.len() as u64) {
        return Some(p);
    }
    let mut parser = Parser::new_from_str(src);
    let mut depth = 0usize;
    loop {
        match parser.next_token() {
            Err(_) | Ok((Event::StreamEnd, _)) => return None,
            Ok((Event::Alias(_), _)) => return Some(ANCHORS.into()),
            Ok((Event::Scalar(_, _, a, _), _)) if a > 0 => return Some(ANCHORS.into()),
            Ok((Event::SequenceStart(a, _) | Event::MappingStart(a, _), _)) => {
                if a > 0 {
                    return Some(ANCHORS.into());
                }
                depth += 1;
                if depth > MAX_DEPTH {
                    return Some(format!("the data file nests deeper than {MAX_DEPTH} levels: write it flatter"));
                }
            }
            Ok((Event::SequenceEnd | Event::MappingEnd, _)) => depth = depth.saturating_sub(1),
            Ok(_) => {}
        }
    }
}

pub(crate) const WU_ID: &str = "E-<CODE>.W<n>";
pub(crate) const EPIC_ID: &str = "E-<CODE>";

/// A field that must be text but holds another non-empty type (`true`, `7`, a list): its problem.
pub(crate) fn wrong_type(field: &str, v: &Yaml, like: Option<&str>) -> Option<String> {
    if v.as_str().is_some() || empty(v) {
        return None;
    }
    let what = match v {
        Yaml::Array(_) => "a list".to_string(),
        Yaml::Hash(_) => "a mapping".to_string(),
        other => shown(other),
    };
    let like = like.map(|l| format!(", such as \"{l}\"")).unwrap_or_default();
    Some(format!("field \"{field}\" is the wrong type ({what}): write it as text{like}"))
}

/// Empty: null, blank text, or a list or mapping holding nothing but empty values.
pub(crate) fn empty(y: &Yaml) -> bool {
    match y {
        Yaml::Null | Yaml::BadValue => true,
        Yaml::String(s) => s.trim().is_empty(),
        Yaml::Array(a) => a.iter().all(empty),
        Yaml::Hash(h) => h.values().all(empty),
        _ => false,
    }
}

/// A value as a problem line shows it: text quoted, anything else as YAML would read it.
pub(crate) fn shown(y: &Yaml) -> String {
    match y {
        Yaml::String(s) => format!("\"{s}\""),
        Yaml::Integer(i) => i.to_string(),
        Yaml::Real(r) => r.clone(),
        Yaml::Boolean(b) => b.to_string(),
        other => format!("{other:?}"),
    }
}

pub(crate) fn is_date(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 10 && b.iter().enumerate().all(|(i, c)| if i == 4 || i == 7 { *c == b'-' } else { c.is_ascii_digit() })
}

/// `wu` is `<epic>.W<n>`.
pub(crate) fn is_wu_of(wu: &str, epic: &str) -> bool {
    wu.strip_prefix(epic).and_then(|r| r.strip_prefix(".W")).is_some_and(|n| !n.is_empty() && n.bytes().all(|c| c.is_ascii_digit()))
}

/// An epic plan's `wu-summaries`: a list, one entry per WU, each with its fields `subs`; each `wu`
/// is `<id>.W<n>` and listed once; each `wu-deps` is "none" or names other WUs of this list.
pub(crate) fn wu_summaries(w: &Yaml, subs: &[&str], epic: Option<&str>) -> Vec<String> {
    let mut out = vec![];
    let Yaml::Array(entries) = w else {
        return vec!["field \"wu-summaries\" is not a list: write one entry per WU".into()];
    };
    let key = |k: &str| Yaml::String(k.into());
    let mut ids: HashSet<&str> = HashSet::new();
    for (n, e) in entries.iter().enumerate() {
        let n = n + 1;
        let Yaml::Hash(h) = e else {
            out.push(format!("wu-summaries entry {n} is not a mapping of {}", subs.join(", ")));
            continue;
        };
        let wu = h.get(&key("wu")).and_then(Yaml::as_str).map(str::trim).filter(|s| !s.is_empty());
        let at = format!("wu-summaries entry {n} ({})", wu.unwrap_or("no wu"));
        if let Some(p) = h.get(&key("wu")).and_then(|v| wrong_type("wu", v, Some(WU_ID))) {
            out.push(format!("{at}: {p}"));
        }
        for k in h.keys() {
            let name = k.as_str().map_or_else(|| format!("{k:?}"), String::from);
            if !subs.contains(&name.as_str()) {
                out.push(format!("{at}: unknown field \"{name}\" (typo? expected one of: {})", subs.join(", ")));
            }
        }
        for f in subs {
            match h.get(&key(f)) {
                None => out.push(format!("{at}: missing field \"{f}\"")),
                Some(v) if empty(v) => out.push(format!("{at}: field \"{f}\" is empty")),
                _ => {}
            }
        }
        if let Some(wu) = wu {
            if epic.is_some_and(|e| !is_wu_of(wu, e)) {
                out.push(format!("{at}: wu \"{wu}\" is not a WU of this epic: write {}.W<n>", epic.unwrap_or_default()));
            }
            if !ids.insert(wu) {
                out.push(format!("{at}: wu \"{wu}\" is listed twice"));
            }
        }
    }
    for e in entries {
        let Yaml::Hash(h) = e else { continue };
        let Some(wu) = h.get(&key("wu")).and_then(Yaml::as_str).map(str::trim) else { continue };
        let deps: Vec<&Yaml> = match h.get(&key("wu-deps")) {
            Some(Yaml::String(s)) if s.trim().eq_ignore_ascii_case("none") => vec![],
            Some(Yaml::Array(a)) => a.iter().collect(),
            Some(d) if !empty(d) => vec![d],
            _ => vec![],
        };
        for d in deps {
            match d.as_str().map(str::trim) {
                Some(d) if d == wu => out.push(format!("wu-deps of {wu} names {wu} itself")),
                Some(d) if ids.contains(&d) => {}
                _ => out.push(format!("wu-deps of {wu} names {}, which is not a WU of this plan (write \"none\" when it waits for none)", shown(d))),
            }
        }
    }
    out
}

/// A WU plan's `test-plan`: a mapping that gives each level of `levels` its tests, or "none" or a
/// waiver with why.
pub(crate) fn test_plan(t: &Yaml, levels: &[&str]) -> Vec<String> {
    let Yaml::Hash(h) = t else {
        return vec![format!("field \"test-plan\" is not a mapping: give each level, {}", levels.join(", "))];
    };
    let mut out = vec![];
    for l in levels {
        match h.get(&Yaml::String((*l).into())) {
            None => out.push(format!("test-plan: missing level \"{l}\" (its tests, or \"none: <why>\")")),
            Some(v) if empty(v) => out.push(format!("test-plan: level \"{l}\" is empty")),
            _ => {}
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Epic review round 1 (E-DOCSPLIT close, important): the sign-off's report finder reads the
    /// roles the doc check accepts, or none - a data file red at the doc check is never a report.
    /// Epic review round 1 (E-APPLIST, docs.ts:79): the app's Open reads a data file's roles too, so
    /// both readers run one case table, tests/data/data-roles.json; app/test/integration/doc-roles.test.ts
    /// reads the same file through keel doc-roles. An empty list is no role (an Err here).
    #[test]
    fn data_roles_gives_each_shared_case_its_roles() {
        let table: serde_json::Value = serde_json::from_str(include_str!("../tests/data/data-roles.json")).expect("the case table is JSON");
        let cases = table["cases"].as_array().expect("cases");
        assert!(cases.len() >= 20, "{} cases", cases.len());
        for case in cases {
            let src = case["src"].as_str().expect("src");
            let roles: Vec<String> = case["roles"].as_array().expect("roles").iter().map(|r| r.as_str().expect("a role").to_string()).collect();
            match data_roles(src) {
                Ok(got) => assert_eq!(got, roles, "{src:?} ({})", case["why"]),
                Err(e) => assert!(roles.is_empty(), "{src:?} ({}): no role ({e}), the table says {roles:?}", case["why"]),
            }
        }
    }

    #[test]
    fn data_roles_gives_no_role_where_the_doc_check_finds_a_role_problem() {
        let err = |src: &str| data_roles(src).unwrap_err();
        assert!(err("artifact: notes\n").starts_with("unknown artifact \"notes\""), "{}", err("artifact: notes\n"));
        assert!(err("artifact: wu-result bogus\n").starts_with("unknown artifact \"bogus\""), "{}", err("artifact: wu-result bogus\n"));
        assert!(err("artifact: [wu-result, bogus]\n").starts_with("unknown artifact \"bogus\""));
        assert!(err("artifact: wu-result epic-plan\n").contains("cannot share one doc"), "{}", err("artifact: wu-result epic-plan\n"));
        for src in ["artifact: notes\n", "artifact: wu-result bogus\n", "artifact: wu-result epic-plan\n"] {
            let Data::Checked { roles, problems } = read_data(src, "a.html", true) else { panic!("{src:?} is checked") };
            assert!(roles.is_empty() && problems.iter().any(|p| p == &err(src)), "{src:?}: {problems:?} vs {}", err(src));
        }
    }

    /// Epic review round 1 (E-DOCSPLIT close, blocker): the YAML loader recurses once per nesting
    /// level, so a deeply nested data file overflowed the stack (exit 134) in the doc check and the
    /// sign-off. Its shape is read first, without recursion, and refused past the bounds.
    #[test]
    fn a_deeply_nested_or_oversized_data_file_is_refused_before_it_is_loaded() {
        let deep = format!("artifact: wu-result\nx:\n{}a\n", "- ".repeat(5000));
        let nested = |e: &str| e.contains("nests deeper than") && e.contains(&MAX_DEPTH.to_string());
        assert!(data_roles(&deep).is_err_and(|e| nested(&e)), "{:?}", data_roles(&deep));
        let Data::Checked { roles, problems } = read_data(&deep, "a.html", true) else { panic!("checked") };
        assert!(roles.is_empty() && problems.len() == 1 && nested(&problems[0]), "{problems:?}");
        // flow collections nest too; and the bound counts levels, not lines
        let flow = format!("artifact: wu-result\nx: {}a{}\n", "[".repeat(MAX_DEPTH + 1), "]".repeat(MAX_DEPTH + 1));
        assert!(data_roles(&flow).is_err_and(|e| nested(&e)), "{:?}", data_roles(&flow));
        // the root mapping is level 1: MAX_DEPTH levels in all pass, one more is refused
        let at = |n: usize| format!("artifact: wu-result\nx:\n{}a\n", "- ".repeat(n));
        assert_eq!(data_roles(at(MAX_DEPTH - 1)), Ok(vec!["wu-result".to_string()]));
        assert!(data_roles(at(MAX_DEPTH)).is_err_and(|e| nested(&e)));
        let big = format!("artifact: wu-result\nx: \"{}\"\n", "a".repeat(MAX_DATA_BYTES));
        assert!(data_roles(&big).is_err_and(|e| e.contains("bytes") && e.contains(&MAX_DATA_BYTES.to_string())), "{:?}", data_roles(&big).map_err(|e| e.len()));
        // an anchor is still named, wherever it sits
        assert_eq!(data_roles("artifact: wu-result\nx:\n  - &a [1]\n"), Err(ANCHORS.to_string()));
    }

    /// Epic review round 2 (E-DOCSPLIT close, important): `data_roles` takes the file's bytes as they
    /// are - no trim, no lossy decoding - so it refuses what the doc check refuses.
    #[test]
    fn data_roles_reads_the_bytes_as_the_doc_check_reads_the_file() {
        let not_utf8: &[u8] = b"artifact: wu-result\ntitle: caf\xe9\n";
        assert!(data_roles(not_utf8).is_err_and(|e| e.contains("UTF-8")), "{:?}", data_roles(not_utf8));
        let indented = "  x: 1\nartifact: wu-result\n";
        assert!(data_roles(indented).is_err_and(|e| e.starts_with("not valid YAML")), "{:?}", data_roles(indented));
        assert!(matches!(read_data(indented, "a.html", true), Data::Checked { ref roles, .. } if roles.is_empty()));
        assert_eq!(data_roles("artifact: wu-result\n".as_bytes()), Ok(vec!["wu-result".to_string()]));
        assert_eq!(size_problem(MAX_DATA_BYTES as u64), None);
        assert!(size_problem(MAX_DATA_BYTES as u64 + 1).is_some_and(|e| e.contains("bytes")));
    }

    #[test]
    fn data_roles_names_a_data_file_that_gives_no_role() {
        let err = |src: &str| data_roles(src).unwrap_err();
        assert!(err("artifact: [wu-result\n").starts_with("not valid YAML"), "{}", err("artifact: [wu-result\n"));
        assert_eq!(err("status: ready\n"), "no field \"artifact\"");
        assert_eq!(err("- artifact\n"), "no field \"artifact\"", "a list is no mapping");
        assert_eq!(err(""), "no field \"artifact\"");
        assert_eq!(err("artifact: \"\"\n"), "field \"artifact\" is empty");
        assert_eq!(err("artifact: []\n"), "field \"artifact\" is empty");
        assert_eq!(err("artifact: 3\n"), "artifact 3 is neither text nor a list");
        assert_eq!(err("artifact: [wu-result, 3]\n"), "artifact holds 3, not a role");
        assert_eq!(err("a: &x wu-result\nartifact: *x\n"), ANCHORS);
    }

    /// Review round 1 (E-DOCSPLIT.W3): the doc check and `data_roles` read `artifact` through one
    /// loader and one roles reading, so a data file gives its page the same roles in both.
    #[test]
    fn the_doc_check_and_data_roles_read_the_same_roles() {
        for src in [
            "artifact: wu-result\n",
            "artifact: \"  wu-plan \"\n",
            "artifact: [epic-plan]\n",
            "\u{feff}artifact: wu-result\n",
            "x: 1\n---\nartifact: epic-result\n",
        ] {
            let Data::Checked { roles, .. } = read_data(src, "a.html", true) else { panic!("{src:?} is checked") };
            assert_eq!(Ok(roles), data_roles(src), "{src:?}");
        }
        for src in ["artifact: 3\n", "artifact: [wu-result, 3]\n", "a: &x wu-result\nartifact: *x\n", "artifact: [wu-result\n"] {
            let Data::Checked { roles, problems } = read_data(src, "a.html", true) else { panic!("{src:?} is checked") };
            assert!(roles.is_empty() && !problems.is_empty() && data_roles(src).is_err(), "{src:?}: {problems:?}");
        }
    }

    #[test]
    fn the_fields_per_role_are_the_checklists_plus_the_common_ones() {
        let common = ["artifact", "status", "id", "title", "date", "page"];
        for (roles, own) in [
            (
                &["epic-plan"][..],
                &["intent", "owner-changes", "use-cases", "expected", "non-goals", "wu-summaries", "e2e-plan", "distillation-plan", "open-questions"][..],
            ),
            (&["wu-plan"], &["epic", "requirement", "maps-to", "expected", "test-plan"]),
            (&["wu-result"], &["epic", "outcome", "deviations", "evidence", "distillation", "follow-ups"]),
            (&["epic-result"], &["outcome", "wu-rollup", "deviations", "evidence", "distillation", "follow-ups"]),
        ] {
            let (required, known) = fields(roles);
            let want: Vec<&str> = common.iter().chain(own).copied().collect();
            assert_eq!(required, want, "{roles:?}");
            assert!(known.contains(&"details") && known.contains(&"owner-changes"), "{roles:?}: {known:?}");
        }
        let (required, _) = fields(&["epic-plan", "wu-plan"]);
        assert!(!required.contains(&"epic"), "a one-part epic is its own epic");
        assert_eq!(required.iter().filter(|f| **f == "expected").count(), 1, "a shared field once");
        assert!(required.contains(&"test-plan") && required.contains(&"wu-summaries"), "the union: {required:?}");
    }

    #[test]
    fn a_draft_is_silent_and_a_yaml_with_no_artifact_and_no_page_is_no_data_file() {
        assert_eq!(read_data("artifact: wu-plan\nstatus: draft\nexpcted: x\n", "x.html", true), Data::Draft);
        assert_eq!(read_data("rows: [a, b]\n", "x.html", false), Data::None);
        assert_eq!(read_data("- a\n- b\n", "x.html", false), Data::None);
        assert_eq!(read_data("", "x.html", false), Data::None);
        assert!(matches!(read_data("rows: [a]\n", "x.html", true), Data::Checked { .. }), "beside a page it is that page's data file");
        assert!(matches!(read_data("a: [\n", "x.html", false), Data::Checked { .. }), "broken YAML is named");
    }
}
