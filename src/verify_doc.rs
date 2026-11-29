//! `keel verify-doc`: a plan's or result's data file against its role's fields, and every page's
//! relative links, quoted diagram labels and word cap (UC-DOC-1/2/4, DEC-69).
//! ponytail: hand-rolled tag scanner, not an HTML parser; fine for htmldoc's
//! well-formed output, swap in a real parser if docs start using odd markup.
pub(crate) use crate::verify_doc_data::*;
pub(crate) use crate::verify_doc_page::*;
pub(crate) use crate::verify_doc_pair::*;
use yaml_rust2::Yaml;

const EPIC_PLAN: &[&str] =
    &["intent", "owner-changes", "use-cases", "expected", "non-goals", "wu-summaries", "e2e-plan", "distillation-plan", "open-questions"];
const WU_PLAN: &[&str] = &["requirement", "maps-to", "expected", "test-plan"];
const WU_RESULT: &[&str] = &["outcome", "deviations", "evidence", "distillation", "follow-ups"];
const EPIC_RESULT: &[&str] = &["outcome", "wu-rollup", "deviations", "evidence", "distillation", "follow-ups"];
/// Every data file's own fields (DEC-69): what it is, whether it is done, and which page it serves.
pub(crate) const COMMON: &[&str] = &["artifact", "status", "id", "title", "date", "page"];
/// Known in every data file, required only where a role lists it; `details` is free and never checked.
pub(crate) const OPTIONAL: &[&str] = &["owner-changes", "details"];
/// Each entry of an epic plan's `wu-summaries`, one per WU.
pub(crate) const WU_SUB: &[&str] = &["wu", "wu-summary", "wu-maps-to", "wu-expected", "wu-deps"];
/// The levels a WU plan's `test-plan` names; other keys under it are free.
pub(crate) const TEST_LEVELS: &[&str] = &["unit", "integration", "e2e"];
const WU_RESULT_ROLE: &str = "wu-result";
const EPIC_RESULT_ROLE: &str = "epic-result";
/// The one table of roles (DEC-69): each role, its own required fields (beyond the common ones and
/// `epic`), and the words a ready page with that role may hold; a one-part epic takes the epic cap.
pub(crate) const ROLE_TABLE: &[(&str, &[&str], usize)] =
    &[("epic-plan", EPIC_PLAN, 700), ("wu-plan", WU_PLAN, 500), (WU_RESULT_ROLE, WU_RESULT, 500), (EPIC_RESULT_ROLE, EPIC_RESULT, 700)];
/// The role names, in the table's order.
const ROLES: [&str; ROLE_TABLE.len()] = {
    let mut names = [""; ROLE_TABLE.len()];
    let mut i = 0;
    while i < ROLE_TABLE.len() {
        names[i] = ROLE_TABLE[i].0;
        i += 1;
    }
    names
};
/// Words allowed in an epic plan page's top: its main content above the heading with id `work`.
pub(crate) const TOP_CAP: usize = 300;
/// The id that marks where an epic plan page's top ends: the heading of its parts.
pub(crate) const WORK_ID: &str = "work";

pub(crate) fn root<'a, 'b>(ts: &'b [Tag<'a>]) -> Option<&'b Tag<'a>> {
    ts.iter().find(|t| t.name == "html" && !t.closing)
}

/// The result role a sign-off at this level attests.
pub fn result_role(epic: bool) -> &'static str {
    if epic {
        EPIC_RESULT_ROLE
    } else {
        WU_RESULT_ROLE
    }
}

/// The roles a data file's `artifact` gives its page (DEC-69, E-DOCSPLIT.W3), read as the doc check
/// reads them (`load_data`, `holding_artifact`, `artifact_roles`, `role_problem`): its text split on
/// white space, or its list. A file of several YAML documents gives the one holding `artifact`. `Err`
/// names why there are none: the bytes are too many or not UTF-8 text, the text is no YAML, is too
/// deeply nested, holds an anchor, has no `artifact`, one that is neither text nor a list, or roles
/// the doc check refuses. `src` is the file's bytes as they are - never trimmed, never decoded
/// lossily - so the sign-off reads a committed data file as the doc check reads it on disk.
pub fn data_roles(src: impl AsRef<[u8]>) -> Result<Vec<String>, String> {
    data_head(src).map(|h| h.roles)
}

/// Checks one YAML document of a data file against its role's fields (DEC-69); `page` and
/// `page_exists` as in `read_data`.
pub(crate) fn check_doc(doc: &Yaml, page: &str, page_exists: bool) -> Data {
    let Yaml::Hash(h) = doc else {
        return unfit("the data file is not a mapping of fields".into(), page_exists);
    };
    let get = |k: &str| h.get(&Yaml::String(k.into()));
    if get("artifact").is_none() && !page_exists {
        return Data::None;
    }
    if get("status").and_then(Yaml::as_str) == Some("draft") {
        return Data::Draft;
    }
    let mut problems = vec![];
    let roles: Vec<String> = match get("artifact") {
        None => return Data::Checked { roles: vec![], problems: vec!["missing field \"artifact\"".into()] },
        Some(a) => match artifact_roles(a) {
            Ok(rs) => rs.into_iter().map(|r| r.unwrap_or_else(|r| format!("{r:?}"))).collect(),
            Err(other) => vec![format!("{other:?}")],
        },
    };
    if let Some(p) = role_problem(&roles) {
        problems.push(p);
        return Data::Checked { roles: vec![], problems };
    }
    let rs: Vec<&str> = roles.iter().map(String::as_str).collect();
    let (required, known) = fields(&rs);
    for k in h.keys() {
        let key = k.as_str().map_or_else(|| format!("{k:?}"), String::from);
        if !known.contains(&key.as_str()) {
            problems.push(format!("unknown field \"{key}\" (typo? expected one of: {})", known.join(", ")));
        }
    }
    for f in known.iter().filter(|f| **f != "details") {
        match get(f) {
            None if required.contains(f) => problems.push(format!("missing field \"{f}\"")),
            Some(v) if empty(v) => problems.push(format!("field \"{f}\" is empty")),
            _ => {}
        }
    }
    let wu_doc = rs.iter().all(|r| r.starts_with("wu-"));
    for (f, like) in [("status", Some("ready")), ("id", Some(if wu_doc { WU_ID } else { EPIC_ID })), ("epic", Some(EPIC_ID)), ("title", None)] {
        if let Some(p) = get(f).and_then(|v| wrong_type(f, v, like)) {
            problems.push(p);
        }
    }
    let text = |k: &str| get(k).and_then(Yaml::as_str).map(str::trim).filter(|s| !s.is_empty());
    if let Some(s) = text("status").filter(|s| *s != "ready") {
        problems.push(format!("status \"{s}\" is neither draft nor ready"));
    }
    if let Some(d) = get("date").filter(|d| !empty(d)) {
        if !d.as_str().is_some_and(is_date) {
            problems.push(format!("date {} is not a quoted \"YYYY-MM-DD\"", shown(d)));
        }
    }
    if let Some(p) = get("page").filter(|p| !empty(p)) {
        if p.as_str() != Some(page) {
            problems.push(format!("page {} is not this data file's page: write \"{page}\"", shown(p)));
        } else if !page_exists {
            problems.push(format!("page {page} is not beside the data file"));
        }
    }
    let id = text("id");
    if wu_doc {
        if let (Some(id), Some(epic)) = (id, text("epic")) {
            if !is_wu_of(id, epic) {
                problems.push(format!("id \"{id}\" is not a WU of epic \"{epic}\": write {epic}.W<n>"));
            }
        }
    }
    for (f, entries, check) in LIST_FIELDS.iter().filter(|(f, ..)| required.contains(f)) {
        if let Some(v) = get(f).filter(|v| !empty(v)) {
            problems.extend(check(v, entries, id));
        }
    }
    Data::Checked { roles, problems }
}

/// Why these `artifact` roles give a page no role, if they do not: none, a name that is no role, or
/// roles that cannot share one doc. The one rule the doc check and the sign-off's finder share.
pub(crate) fn role_problem(roles: &[String]) -> Option<String> {
    if roles.is_empty() {
        return Some("field \"artifact\" is empty".into());
    }
    if let Some(r) = roles.iter().find(|r| !ROLES.contains(&r.as_str())) {
        return Some(format!("unknown artifact \"{r}\" (expected one of: {})", ROLES.join(", ")));
    }
    combination_problem(&roles.iter().map(String::as_str).collect::<Vec<_>>())
}

/// A one-part epic pairs an epic role with the WU role of the same kind; nothing else shares a doc.
fn combination_problem(roles: &[&str]) -> Option<String> {
    let mut set = roles.to_vec();
    set.sort();
    set.dedup();
    match set.as_slice() {
        [_] | ["epic-plan", "wu-plan"] | ["epic-result", "wu-result"] => None,
        _ => Some(format!("artifact {} cannot share one doc: a one-part epic pairs epic-plan with wu-plan, or epic-result with wu-result", set.join(" and "))),
    }
}

#[cfg(test)]
mod tests {
    use super::{data_roles, decode, fields, page_words, read_data, result_role, role_cap, role_fields, tags, unquoted_labels, Data, LIST_FIELDS, ROLES};

    #[test]
    fn the_result_role_a_sign_off_attests_is_one_the_data_file_knows() {
        for epic in [false, true] {
            let role = result_role(epic);
            assert!(ROLES.contains(&role), "{role}");
            let (required, _) = fields(&[role]);
            assert!(required.contains(&"outcome") && required.contains(&"follow-ups"), "{role}: {required:?}");
        }
    }

    #[test]
    fn data_roles_reads_artifact_as_text_or_a_list() {
        assert_eq!(data_roles("artifact: wu-result\nstatus: ready\n"), Ok(vec!["wu-result".to_string()]));
        let both = Ok(vec!["epic-result".to_string(), "wu-result".to_string()]);
        assert_eq!(data_roles("artifact: epic-result wu-result\n"), both);
        assert_eq!(data_roles("artifact: [epic-result, wu-result]\n"), both);
        assert_eq!(data_roles("artifact:\n  - epic-result\n  - wu-result\n"), both);
        assert_eq!(data_roles("\u{feff}artifact: wu-plan\n"), Ok(vec!["wu-plan".to_string()]), "a byte-order mark is read past");
        assert_eq!(data_roles("x: 1\n---\nartifact: wu-result\n"), Ok(vec!["wu-result".to_string()]), "the document holding artifact");
    }

    /// Epic review round 1 (E-DOCSPLIT close, important): each role has its fields and its cap from
    /// one table, so a role cannot be known to the check without both.
    #[test]
    fn every_role_has_its_own_fields_and_a_cap() {
        for role in ROLES {
            assert!(!role_fields(role).is_empty(), "{role} has no fields of its own");
            assert!(role_cap(&[role.to_string()]).is_some_and(|c| c > 0), "{role} has no cap");
            assert_eq!(data_roles(format!("artifact: {role}\n")), Ok(vec![role.to_string()]), "{role} is a role data_roles accepts");
        }
    }

    #[test]
    fn a_page_tag_gives_no_role() {
        // DEC-69's clean cut: a page is never read as a data file, whatever tag it carries.
        assert!(data_roles(r#"<html data-artifact="wu-result"><p>done</p></html>"#).is_err());
    }

    fn labels(src: &str) -> Vec<String> {
        unquoted_labels(src).into_iter().map(|(found, _)| found).collect()
    }

    #[test]
    fn every_node_shape_is_scanned_and_a_quoted_label_passes() {
        for shape in ["[x]", "(x)", "([x])", "[[x]]", "[(x)]", "((x))", "{x}", "{{x}}", ">x]", "[/x/]", "[\\x\\]", "[/x\\]"] {
            let open = &shape[..shape.find('x').unwrap()];
            let close = &shape[shape.find('x').unwrap() + 1..];
            assert_eq!(labels(&format!("flowchart LR\n  A{shape} --> B")), vec![shape.to_string()], "{shape}");
            assert!(labels(&format!("flowchart LR\n  A{open}\"x\"{close} --> B")).is_empty(), "{shape} quoted");
        }
        assert_eq!(unquoted_labels("graph TD\n  A[Build step]"), vec![("[Build step]".into(), "[\"Build step\"]".into())]);
    }

    #[test]
    fn both_edge_label_forms_are_scanned_and_plain_arrows_are_not_labels() {
        assert_eq!(labels("flowchart LR\n  A -->|yes| B -.->|no| C"), ["|yes|", "|no|"]);
        assert_eq!(
            labels("flowchart LR\n  A -- yes --> B\n  B == go ==> C\n  C -. later .-> D\n  D <-- back --> A"),
            ["-- yes -->", "== go ==>", "-. later .->", "-- back -->"]
        );
        assert_eq!(unquoted_labels("flowchart LR\n  A -- yes --> B")[0].1, "-- \"yes\" -->");
        let quoted = "flowchart LR\n  A -->|\"yes\"| B -- \"no\" --> C == \"go\" ==> D -. \"x\" .-> E\n  A --> B --- C -.-> D ==> E <--> F --x G --o H";
        assert!(labels(quoted).is_empty(), "{:?}", labels(quoted));
    }

    /// Epic code review round 2, blocker 1: a `<` that opens a tag ends the arrow.
    #[test]
    fn a_tag_after_an_arrow_is_edge_text() {
        assert_eq!(super::link_run(b"--<b>x", 0), 2);
        assert_eq!(super::link_run(b"<-->B", 0), 4);
        assert_eq!(super::link_run(b"--></b>", 0), 3);
        assert_eq!(unquoted_labels("flowchart LR\n  A--<b>x</b>-->B"), vec![("--<b>x</b>-->".into(), "-- \"<b>x</b>\" -->".into())]);
        assert!(labels("flowchart LR\n  A--\"<b>x</b>\"-->B").is_empty());
    }

    #[test]
    fn an_unspaced_edge_label_is_scanned_and_a_cross_or_circle_end_is_not_a_label() {
        assert_eq!(labels("flowchart LR\n  A--yes-->B\n  B==go==>C\n  C-.later.->D\n  D<--back-->A"), ["--yes-->", "==go==>", "-.later.->", "--back-->"]);
        assert_eq!(unquoted_labels("flowchart LR\n  A--yes-->B")[0].1, "-- \"yes\" -->");
        let fine = "flowchart LR\n  A--\"yes\"-->B\n  A--xB\n  A--oB\n  A==xB\n  A--x C\n  A--o C\n  A--well-known-->B";
        assert_eq!(labels(fine), ["--well-known-->"]);
    }

    #[test]
    fn quoted_text_hides_delimiters_and_non_label_lines_are_skipped() {
        let src = "---\ntitle: A[x]\n---\nflowchart TD;  A[\"a [b] | c -- d\"] --> B\n  %% C[comment]\n  classDef hot fill:#f96\n  style A fill:#f9f\n  class A hot\n  click A \"https://x.io\" \"tip (x)\"\n  linkStyle 0 stroke:#f00\n  direction LR\n  N@{ shape: rect, label: \"x [y]\" }\n  end";
        assert!(labels(src).is_empty(), "{:?}", labels(src));
        assert_eq!(labels("flowchart LR; A[raw]"), ["[raw]"]);
        assert_eq!(labels("flowchart LR\n  subgraph S [Title]\n  A\n  end"), ["[Title]"]);
        assert_eq!(labels("flowchart LR\n  A[W1 · the skill]"), ["[W1 · the skill]"]);
    }

    /// Code review round 1, blocker 1: a quoted edge text hides the link-like dots inside it.
    #[test]
    fn a_quoted_edge_text_hides_its_dots_from_the_link_search() {
        assert!(
            labels("flowchart LR\n  A -- \"wait...\" --> B(\"retry (3x)\")").is_empty(),
            "{:?}",
            labels("flowchart LR\n  A -- \"wait...\" --> B(\"retry (3x)\")")
        );
        assert_eq!(labels("flowchart LR\n  A -- \"wait...\" --> B(retry)"), ["(retry)"]);
    }

    /// Code review round 1, blocker 2: Mermaid's own multi-line quoted label.
    #[test]
    fn a_quoted_label_runs_across_lines() {
        let src = "flowchart LR\n  A[\"first line\n  second (x) line\"] --> B[raw]";
        assert_eq!(labels(src), ["[raw]"]);
    }

    /// Code review round 1, blocker 3: a whole accDescr block is skipped, spaced or not.
    #[test]
    fn an_acc_descr_block_is_skipped_whole_spaced_or_not() {
        for open in ["accDescr {", "accDescr{"] {
            let src =
                format!("flowchart LR\n  {open}\n    a diagram (x) of [y]\n    and more {{z}}\n  }}\n  accTitle: the [t]\n  accDescr: one (line)\n  A[raw]");
            assert_eq!(labels(&src), ["[raw]"], "{open}");
        }
        assert_eq!(labels("flowchart LR\n  accDescr{ one (x) }\n  A[raw]"), ["[raw]"]);
    }

    /// Code review round 1, blocker 4: Mermaid 11 parses `flowchart-elk` as a flowchart.
    #[test]
    fn a_flowchart_elk_diagram_is_scanned() {
        assert_eq!(labels("flowchart-elk TD\n  A[x] --> B"), ["[x]"]);
        assert_eq!(labels("%% lead\nflowchart-elk\n  A[x]"), ["[x]"]);
    }

    /// Code review round 1, important 5: a label ends at its shape's matching bracket.
    #[test]
    fn a_label_ends_at_its_matching_bracket_and_the_hint_quotes_all_of_it() {
        assert_eq!(unquoted_labels("flowchart LR\n  A[foo (bar)] --> B"), vec![("[foo (bar)]".into(), "[\"foo (bar)\"]".into())]);
        assert_eq!(unquoted_labels("flowchart LR\n  A([a {b} c]) --> B"), vec![("([a {b} c])".into(), "([\"a {b} c\"])".into())]);
        assert_eq!(labels("flowchart LR\n  A[/a (b)/] --> B{c [d]}"), ["[/a (b)/]", "{c [d]}"]);
    }

    /// Code review round 1, important 6: comments and quoted attribute values hide their `>`.
    #[test]
    fn a_comment_or_attribute_value_hides_its_angle_bracket_from_the_word_count() {
        assert_eq!(top("<main><!-- x > y z --><p title=\"b > c d\">one</p></main>"), 1);
        assert_eq!(top("<main><p data-x='a > b'>one two</p></main>"), 2);
    }

    /// Code review round 1, important 7: numeric entities and the named ones docs use decode;
    /// a decoded punctuation mark is not a word.
    #[test]
    fn entities_decode_numeric_and_named_and_punctuation_is_no_word() {
        assert_eq!(decode("&#x22;hi&#34;&quot; &mdash;&#8212;&#x2014; &rarr; &amp;lt; &bogus; &"), "\"hi\"\" ——— → &lt; &bogus; &");
        assert_eq!(top("<main>a &mdash; b &rarr; c &#8212; d &hellip;</main>"), 4);
        assert!(labels(&decode("flowchart LR\n  A[&#x22;hi&#x22;] --> B[&#34;b&#34;]")).is_empty());
    }

    /// Code review round 2, B3: a `%%{…}%%` directive is skipped whole, multi-line or inline.
    #[test]
    fn a_directive_is_skipped_whole_multi_line_or_inline() {
        assert_eq!(labels("%%{\n  init: {'theme': 'dark'}\n}%%\nflowchart LR\n  A[\"a\"] --> B[\"b\"]\n  B --> C[c]"), ["[c]"]);
        assert_eq!(labels("%%{init: {'theme': 'dark'}}%% flowchart LR\n  A[x]"), ["[x]"]);
        assert_eq!(labels("flowchart LR\n  %%{init: {'theme': 'dark'}}%%\n  A[a]\n  %%{\n  init: {'x': 'y'}\n  }%%\n  B[\"b\"] --> C[c]"), ["[a]", "[c]"]);
    }

    /// Code review round 2, B6: inline tags join the words around them; block tags separate.
    #[test]
    fn inline_tags_join_words_and_block_tags_separate_them() {
        assert_eq!(top("<main><p>non-<code>.md</code> <b>re</b>use <a href=\"x\">li</a>nk</p></main>"), 3);
        assert_eq!(top("<main><p>one</p><p>two</p><ul><li>three</li></ul><table><tr><td>four</td><th>five</th></tr></table><h2>six</h2><div>seven</div>eight<br>nine<pre>ten</pre></main>"), 10);
    }

    /// Code review round 2, B7: an unknown named entity is one symbol, like its numeric form.
    #[test]
    fn an_unknown_named_entity_is_no_word() {
        assert_eq!(top("<main>a &copy; b &#169; c &reg;</main>"), 3);
    }

    /// Code review round 2, B1, B2, B8 (known limits made trivial): `class`, `click` and `end`
    /// end at `;`; indented front matter; CDATA is skipped whole.
    #[test]
    fn a_class_click_or_end_statement_ends_at_a_semicolon_front_matter_may_be_indented_and_cdata_is_skipped() {
        assert_eq!(labels("flowchart LR\n  class A hot; B[x]\n  click A cb \"t;ip\"; C[y]\n  end; D[z]"), ["[x]", "[y]", "[z]"]);
        assert_eq!(labels("  ---\n  title: t\n  ---\n  flowchart LR\n  A[x]"), ["[x]"]);
        assert_eq!(top("<main><svg><![CDATA[ a > b c ]]></svg>one</main>"), 1);
    }

    #[test]
    fn only_flowcharts_are_scanned() {
        for src in ["sequenceDiagram\n  A->>B: hi [x]", "stateDiagram-v2\n  A --> B: go [x]", "pie\n  \"a\" : 1", "", "flowchartX\n  A[x]"] {
            assert!(labels(src).is_empty(), "{src}");
        }
    }

    fn top(html: &str) -> usize {
        let ts = tags(html);
        page_words(html, &ts).1
    }

    #[test]
    fn the_top_runs_from_main_or_body_to_the_work_heading_and_counts_words_with_a_letter_or_digit() {
        assert_eq!(top("<body><header>one two</header><main><p>three four</p><h2 id=\"work\">five</h2><p>six</p></main></body>"), 2);
        assert_eq!(top("<body><header>one two</header><p>three</p><h2 id=\"work\">four</h2></body>"), 3);
        assert_eq!(top("<main><p>a · b — c --> | 1</p></main>"), 4);
        assert_eq!(top("<main><td>a</td><td>b</td>x&amp;y A &lt;-- B</main>"), 5);
        assert_eq!(top("<main><pre>A <-- B</pre></main>"), 2);
        assert_eq!(top("<main><!-- hidden words --><p>shown</p></main>"), 1);
        assert_eq!(top("<p>no main nor body</p><h2 id=\"work\">x</h2>"), 4);
        assert_eq!(top("<main><p>one</p><div data-wu=\"W1\">two</div></main>"), 2, "a data-wu tag no longer ends the top");
    }

    #[test]
    fn the_caps_are_dec_69s_and_a_one_part_epic_takes_the_epic_cap() {
        let cap = |r: &[&str]| role_cap(&r.iter().map(|s| s.to_string()).collect::<Vec<_>>());
        assert_eq!(cap(&["epic-plan"]), Some(700));
        assert_eq!(cap(&["wu-plan"]), Some(500));
        assert_eq!(cap(&["wu-result"]), Some(500));
        assert_eq!(cap(&["epic-result"]), Some(700));
        assert_eq!(cap(&["epic-plan", "wu-plan"]), Some(700));
        assert_eq!(cap(&["wu-result", "epic-result"]), Some(700));
        assert_eq!(cap(&[]), None);
        assert_eq!(super::TOP_CAP, 300);
    }

    /// The entries LIST_FIELDS gives `field`, none for a field it does not hold.
    fn list_entries(field: &str) -> &'static [&'static str] {
        LIST_FIELDS.iter().find(|(f, ..)| *f == field).map_or(&[], |(_, e, _)| e)
    }

    /// E-DOCSPLIT.W4: each row of the one map from a list field to its entries and its checker is
    /// a role's own field, listed once, with entries for its checker to read.
    #[test]
    fn each_list_field_is_a_roles_field_listed_once_with_entries() {
        for (n, (f, entries, _)) in LIST_FIELDS.iter().enumerate() {
            assert!(!entries.is_empty(), "{f} has a checker and no entries");
            assert!(ROLES.iter().any(|r| role_fields(r).contains(f)), "{f} is no role's field");
            assert!(LIST_FIELDS[..n].iter().all(|(g, ..)| g != f), "{f} is listed twice");
        }
    }

    /// The text of the skill's section that starts with `head` (`## 3 ·`), up to the next `## `.
    fn section<'a>(skill: &'a str, head: &str) -> &'a str {
        let at = skill.find(head).unwrap_or_else(|| panic!("skill keel-plan has no section {head:?}"));
        let rest = &skill[at..];
        rest[1..].find("\n## ").map_or(rest, |n| &rest[..n + 1])
    }

    /// What skill keel-plan teaches `role` with in §3: the paragraph that opens with its bold head
    /// (`**WU plan**` for wu-plan), and each paragraph right after it that opens with one of its
    /// fields `own` that `entries` gives entries for, in backticks (`` `wu-summaries` is a list ``).
    fn taught(skill: &str, role: &str, own: &[&str], entries: fn(&str) -> &'static [&'static str]) -> String {
        let head = role.replace('-', " ");
        let opens = |p: &str| p.strip_prefix("**").and_then(|p| p.split_once("**")).is_some_and(|(h, _)| h.eq_ignore_ascii_case(&head));
        let lists = |p: &&str| own.iter().any(|f| !entries(f).is_empty() && p.starts_with(&format!("`{f}` ")));
        let mut paras = section(skill, "## 3 ·").split("\n\n").map(str::trim).skip_while(|p| !opens(p));
        let Some(first) = paras.next() else { return String::new() };
        std::iter::once(first).chain(paras.take_while(lists)).collect::<Vec<_>>().join("\n\n")
    }

    /// The field-like names in backticks in `text`: lowercase words and `-` (not `UC-*` or `<epic>.W<n>`).
    fn named(text: &str) -> Vec<&str> {
        let field = |t: &&str| t.starts_with(|c: char| c.is_ascii_lowercase()) && t.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-');
        text.split('`').skip(1).step_by(2).filter(field).collect()
    }

    /// Where skill keel-plan and the check disagree on `role`: a field of its own checklist `own`, or
    /// an entry `entries` gives for one, that its §3 text does not name; any other field it knows
    /// (`known`) that is not a row of §2's table; and back, a name in its §3 text the check does not
    /// read for it.
    fn unnamed(skill: &str, role: &str, own: &[&str], known: &[&str], entries: fn(&str) -> &'static [&'static str]) -> Vec<String> {
        let para = taught(skill, role, own, entries);
        let table = section(skill, "## 2 ·");
        let read: Vec<&str> = own.iter().flat_map(|f| std::iter::once(*f).chain(entries(f).iter().copied())).collect();
        let mut out = Vec::new();
        for f in &read {
            if !para.contains(&format!("`{f}`")) {
                out.push(format!("{role}: `{f}` is not in its §3 paragraph"));
            }
        }
        for f in known.iter().filter(|f| !own.contains(f)) {
            if !table.contains(&format!("| `{f}` |")) {
                out.push(format!("{role}: `{f}` is not in the §2 table"));
            }
        }
        for f in named(&para) {
            let gone = format!("{role}: `{f}` is in its §3 paragraph, which the check does not read");
            if !read.contains(&f) && !known.contains(&f) && !out.contains(&gone) {
                out.push(gone);
            }
        }
        out
    }

    /// E-DOCSPLIT.W4: skill keel-plan names every field the check reads for a role where that role
    /// is taught - its own checklist, with the entries list_entries() gives for a list field, in its
    /// §3 paragraph; the rest of what fields() knows for it in §2's table - and names no field there
    /// the check does not read, so a field added to the check, moved to another role or dropped from
    /// it, without the skill, is red.
    #[test]
    fn keel_plan_names_every_field_the_check_reads() {
        let skill = include_str!("../skills/keel-plan/SKILL.md");
        for role in ROLES {
            let (_, known) = fields(&[role]);
            let missing = unnamed(skill, role, role_fields(role), &known, list_entries);
            assert!(missing.is_empty(), "skill keel-plan does not name {missing:?}");
            assert!(skill.contains(&format!("`{role}`")), "skill keel-plan does not name the role {role}");
        }
        // a field moved between roles is red in the role it moved to, though another role names it
        let (_, known) = fields(&["wu-plan"]);
        let own: Vec<&str> = role_fields("wu-plan").iter().copied().chain(["outcome"]).collect();
        assert_eq!(unnamed(skill, "wu-plan", &own, &known, list_entries), ["wu-plan: `outcome` is not in its §3 paragraph"]);
        let (_, known) = fields(&["wu-result"]);
        let own: Vec<&str> = role_fields("wu-result").iter().copied().chain(["expected"]).collect();
        assert_eq!(unnamed(skill, "wu-result", &own, &known, list_entries), ["wu-result: `expected` is not in its §3 paragraph"]);
        // a field fields() knows outside a role's checklist must be a §2 row
        let known: Vec<&str> = fields(&["epic-result"]).1.into_iter().chain(["x"]).collect();
        assert_eq!(unnamed(skill, "epic-result", role_fields("epic-result"), &known, list_entries), ["epic-result: `x` is not in the §2 table"]);
        // an entry of a list field is named in its role's paragraph
        let cut = skill.replace("`unit`, `integration`", "`integration`");
        assert_ne!(cut, skill);
        let (_, known) = fields(&["wu-plan"]);
        assert_eq!(unnamed(&cut, "wu-plan", role_fields("wu-plan"), &known, list_entries), ["wu-plan: `unit` is not in its §3 paragraph"]);
        // a new list field whose entries the check reads is red until the skill names its entries
        fn more(f: &str) -> &'static [&'static str] {
            if f == "e2e-plan" {
                &["smoke"]
            } else {
                list_entries(f)
            }
        }
        let (_, known) = fields(&["epic-plan"]);
        assert_eq!(unnamed(skill, "epic-plan", role_fields("epic-plan"), &known, more), ["epic-plan: `smoke` is not in its §3 paragraph"]);
        // the last paragraph ends where §3's prose starts: a field named only there is not taught
        let cut = skill.replace("archived) · `follow-ups`.\n\nEvery follow-up", "archived).\n\nEvery `follow-ups` entry");
        assert_ne!(cut, skill);
        let (_, known) = fields(&["epic-result"]);
        assert_eq!(unnamed(&cut, "epic-result", role_fields("epic-result"), &known, list_entries), ["epic-result: `follow-ups` is not in its §3 paragraph"]);
        // nor is one named only in prose that opens with a backticked name that is not a list field
        let cut =
            skill.replace("archived) · `follow-ups`.\n\nEvery follow-up, in either report,", "archived).\n\n`follow-ups`: every follow-up, in either report,");
        assert_ne!(cut, skill);
        assert_eq!(unnamed(&cut, "epic-result", role_fields("epic-result"), &known, list_entries), ["epic-result: `follow-ups` is not in its §3 paragraph"]);
        // and back: a field the check no longer reads is red while the skill still teaches it
        let own: Vec<&str> = role_fields("wu-plan").iter().copied().filter(|f| *f != "requirement").collect();
        let known: Vec<&str> = fields(&["wu-plan"]).1.into_iter().filter(|f| *f != "requirement").collect();
        assert_eq!(unnamed(skill, "wu-plan", &own, &known, list_entries), ["wu-plan: `requirement` is in its §3 paragraph, which the check does not read"]);
    }

    fn problems(yaml: &str) -> Vec<String> {
        match read_data(yaml, "x.html", true) {
            Data::Checked { problems, .. } => problems,
            other => panic!("not checked: {other:?}"),
        }
    }

    const WU_PLAN: &str = "artifact: wu-plan\nstatus: ready\nid: E-X.W1\nepic: E-X\ntitle: t\ndate: \"2026-11-18\"\npage: x.html\nrequirement: r\nmaps-to: m\nexpected: [e]\ntest-plan: {unit: u, integration: i, e2e: none}\n";

    #[test]
    fn a_complete_wu_plan_is_green_and_each_missing_or_empty_field_is_named() {
        assert_eq!(problems(WU_PLAN), Vec::<String>::new());
        for f in ["artifact", "status", "id", "epic", "title", "date", "page", "requirement", "maps-to", "expected", "test-plan"] {
            let gone: String = WU_PLAN.lines().filter(|l| !l.starts_with(&format!("{f}:"))).map(|l| format!("{l}\n")).collect();
            let p = problems(&gone);
            assert_eq!(p, vec![format!("missing field \"{f}\"")], "{f}");
        }
        let p = problems(&WU_PLAN.replace("requirement: r", "requirement: \"  \"").replace("expected: [e]", "expected: []"));
        assert_eq!(p, ["field \"requirement\" is empty", "field \"expected\" is empty"]);
    }

    #[test]
    fn a_misspelt_field_is_named_with_the_known_ones_and_details_is_free() {
        let p = problems(&WU_PLAN.replace("expected:", "expcted:"));
        assert!(p.iter().any(|e| e.starts_with("unknown field \"expcted\" (typo? expected one of: ") && e.contains("owner-changes")), "{p:?}");
        assert!(p.contains(&"missing field \"expected\"".to_string()), "{p:?}");
        assert!(problems(&format!("{WU_PLAN}details:\n  files: [a]\n  anything: {{}}\n")).is_empty());
        assert!(problems(&format!("{WU_PLAN}details:\n")).is_empty(), "details is never checked");
        let p = problems(&format!("{WU_PLAN}intent: i\n"));
        assert!(p.iter().any(|e| e.starts_with("unknown field \"intent\"")), "a field of another role is unknown: {p:?}");
    }

    #[test]
    fn status_date_and_page_are_checked_by_value() {
        let p = problems(&WU_PLAN.replace("status: ready", "status: final").replace("\"2026-11-18\"", "18 Nov").replace("page: x.html", "page: y.html"));
        assert_eq!(
            p,
            [
                "status \"final\" is neither draft nor ready",
                "date \"18 Nov\" is not a quoted \"YYYY-MM-DD\"",
                "page \"y.html\" is not this data file's page: write \"x.html\""
            ]
        );
        assert!(problems(&WU_PLAN.replace("\"2026-11-18\"", "2026-11-18")).is_empty(), "a bare date reads as text here");
        let gone = match read_data(WU_PLAN, "x.html", false) {
            Data::Checked { problems, .. } => problems,
            other => panic!("{other:?}"),
        };
        assert_eq!(gone, ["page x.html is not beside the data file"]);
    }

    #[test]
    fn a_wu_id_must_belong_to_its_epic_and_test_plan_names_each_level() {
        let p = problems(&WU_PLAN.replace("id: E-X.W1", "id: E-Y.W1"));
        assert_eq!(p, ["id \"E-Y.W1\" is not a WU of epic \"E-X\": write E-X.W<n>"]);
        let p = problems(&WU_PLAN.replace("test-plan: {unit: u, integration: i, e2e: none}", "test-plan: {unit: u, e2e: \"\", checks: [a]}"));
        assert_eq!(p, ["test-plan: missing level \"integration\" (its tests, or \"none: <why>\")", "test-plan: level \"e2e\" is empty"]);
        let p = problems(&WU_PLAN.replace("test-plan: {unit: u, integration: i, e2e: none}", "test-plan: all of them"));
        assert_eq!(p, ["field \"test-plan\" is not a mapping: give each level, unit, integration, e2e"]);
    }

    const EPIC_PLAN: &str = "artifact: epic-plan\nstatus: ready\nid: E-X\ntitle: t\ndate: \"2026-11-18\"\npage: x.html\nintent: i\nowner-changes: [{when: a, today: b, after: c}]\nuse-cases: none\nexpected: [e]\nnon-goals: [n]\nwu-summaries:\n  - {wu: E-X.W1, wu-summary: s, wu-maps-to: m, wu-expected: e, wu-deps: none}\n  - {wu: E-X.W2, wu-summary: s, wu-maps-to: m, wu-expected: e, wu-deps: [E-X.W1]}\ne2e-plan: p\ndistillation-plan: d\nopen-questions: none\n";

    #[test]
    fn an_epic_plan_needs_its_wus_listed_once_each_with_five_fields_and_deps_that_resolve() {
        assert_eq!(problems(EPIC_PLAN), Vec::<String>::new());
        let p = problems(&EPIC_PLAN.replace("owner-changes: [{when: a, today: b, after: c}]\n", ""));
        assert_eq!(p, ["missing field \"owner-changes\""]);
        let p = problems(&EPIC_PLAN.replace(", wu-deps: [E-X.W1]}", "}"));
        assert_eq!(p, ["wu-summaries entry 2 (E-X.W2): missing field \"wu-deps\""]);
        let p = problems(&EPIC_PLAN.replace("wu-deps: [E-X.W1]", "wu-deps: [E-X.W9, E-X.W2]"));
        assert_eq!(
            p,
            [
                "wu-deps of E-X.W2 names \"E-X.W9\", which is not a WU of this plan (write \"none\" when it waits for none)",
                "wu-deps of E-X.W2 names E-X.W2 itself"
            ]
        );
        let p = problems(&EPIC_PLAN.replace("{wu: E-X.W2,", "{wu: E-X.W1,").replace("wu-deps: [E-X.W1]", "wu-deps: none"));
        assert_eq!(p, ["wu-summaries entry 2 (E-X.W1): wu \"E-X.W1\" is listed twice"]);
        let p = problems(
            &EPIC_PLAN
                .replace("{wu: E-X.W2,", "{wu: E-Y.W2,")
                .replace("wu-deps: [E-X.W1]", "wu-deps: none")
                .replace("wu-expected: e, wu-deps: none}\n  -", "wu-expectd: e, wu-deps: none}\n  -"),
        );
        assert_eq!(
            p,
            [
                "wu-summaries entry 1 (E-X.W1): unknown field \"wu-expectd\" (typo? expected one of: wu, wu-summary, wu-maps-to, wu-expected, wu-deps)",
                "wu-summaries entry 1 (E-X.W1): missing field \"wu-expected\"",
                "wu-summaries entry 2 (E-Y.W2): wu \"E-Y.W2\" is not a WU of this epic: write E-X.W<n>"
            ]
        );
        assert_eq!(problems(&EPIC_PLAN.replace("wu-summaries:\n", "wu-summaries: x\nold:\n")).first().map(String::as_str), Some("unknown field \"old\" (typo? expected one of: artifact, status, id, title, date, page, intent, owner-changes, use-cases, expected, non-goals, wu-summaries, e2e-plan, distillation-plan, open-questions, details)"));
    }

    #[test]
    fn a_one_part_epic_needs_both_roles_fields_and_only_matching_roles_share_a_doc() {
        let p = problems(&EPIC_PLAN.replace("artifact: epic-plan", "artifact: [epic-plan, wu-plan]"));
        assert_eq!(p, ["missing field \"requirement\"", "missing field \"maps-to\"", "missing field \"test-plan\""]);
        let both = format!(
            "{}requirement: r\nmaps-to: m\ntest-plan: {{unit: u, integration: i, e2e: e}}\n",
            EPIC_PLAN.replace("artifact: epic-plan", "artifact: epic-plan wu-plan")
        );
        assert_eq!(problems(&both), Vec::<String>::new());
        // a list field's entry problems come in one order, wu-summaries then test-plan, whichever role it lists first
        let bad = both.replace(", wu-deps: [E-X.W1]}", "}").replace(", e2e: e}", "}");
        for listed in ["artifact: epic-plan wu-plan", "artifact: [wu-plan, epic-plan]"] {
            let p = problems(&bad.replace("artifact: epic-plan wu-plan", listed));
            assert_eq!(
                p,
                ["wu-summaries entry 2 (E-X.W2): missing field \"wu-deps\"", "test-plan: missing level \"e2e\" (its tests, or \"none: <why>\")"],
                "{listed}"
            );
        }
        let p = problems(&EPIC_PLAN.replace("artifact: epic-plan", "artifact: [epic-plan, wu-result]"));
        assert_eq!(p, ["artifact epic-plan and wu-result cannot share one doc: a one-part epic pairs epic-plan with wu-plan, or epic-result with wu-result"]);
        let p = problems(&EPIC_PLAN.replace("artifact: epic-plan", "artifact: epic-plna"));
        assert_eq!(p, ["unknown artifact \"epic-plna\" (expected one of: epic-plan, wu-plan, wu-result, epic-result)"]);
    }

    #[test]
    fn a_text_field_of_another_type_is_named_wrong_type_never_green() {
        let p = problems(&WU_PLAN.replace("status: ready", "status: true"));
        assert_eq!(p, ["field \"status\" is the wrong type (true): write it as text, such as \"ready\""]);
        let p = problems(&WU_PLAN.replace("id: E-X.W1", "id: 7"));
        assert_eq!(p, ["field \"id\" is the wrong type (7): write it as text, such as \"E-<CODE>.W<n>\""]);
        let p = problems(&WU_PLAN.replace("epic: E-X", "epic: [E-X]"));
        assert_eq!(p, ["field \"epic\" is the wrong type (a list): write it as text, such as \"E-<CODE>\""]);
        let p = problems(&WU_PLAN.replace("title: t", "title: {a: b}"));
        assert_eq!(p, ["field \"title\" is the wrong type (a mapping): write it as text"]);
        let p = problems(&EPIC_PLAN.replace("id: E-X\n", "id: [E-X]\n"));
        assert_eq!(p, ["field \"id\" is the wrong type (a list): write it as text, such as \"E-<CODE>\""]);
        let p = problems(&EPIC_PLAN.replace("{wu: E-X.W1,", "{wu: 1.5,").replace("wu-deps: [E-X.W1]", "wu-deps: none"));
        assert_eq!(p, ["wu-summaries entry 1 (no wu): field \"wu\" is the wrong type (1.5): write it as text, such as \"E-<CODE>.W<n>\""]);
    }

    #[test]
    fn a_data_file_with_anchors_or_aliases_is_refused_before_it_is_expanded() {
        let want = ["the data file uses a YAML anchor or alias (&name, *name): write each value out"];
        assert_eq!(problems(&format!("{WU_PLAN}details: {{a: &x [1], b: *x}}\n")), want);
        assert_eq!(problems(&WU_PLAN.replace("requirement: r", "requirement: &r r")), want, "an anchor alone");
        // Billion laughs: ten levels of ten aliases each, 10^10 nodes once expanded; refused at once.
        let mut lol = String::from("artifact: wu-plan\na0: &a0 [lol]\n");
        for i in 1..=10 {
            let refs = vec![format!("*a{}", i - 1); 10].join(", ");
            lol.push_str(&format!("a{i}: &a{i} [{refs}]\n"));
        }
        let t = std::time::Instant::now();
        assert_eq!(problems(&lol), want);
        assert!(t.elapsed() < std::time::Duration::from_secs(2), "took {:?}", t.elapsed());
    }

    /// Its problems when the page is not there.
    fn pageless(yaml: &str) -> Vec<String> {
        match read_data(yaml, "x.html", false) {
            Data::Checked { problems, .. } => problems,
            other => panic!("not checked: {other:?}"),
        }
    }

    /// E-DOCSPLIT.W2 review round 2: a leading UTF-8 byte-order mark (legal at a YAML stream's start)
    /// is not glued to the first key, so a valid data file is green beside its page and red without it.
    #[test]
    fn a_leading_byte_order_mark_is_not_part_of_the_first_key() {
        let bom = format!("\u{feff}{WU_PLAN}");
        assert_eq!(problems(&bom), Vec::<String>::new());
        assert_eq!(pageless(&bom), ["page x.html is not beside the data file"]);
        assert_eq!(read_data("\u{feff}rows: [a]\n", "x.html", false), Data::None, "other data stays other data");
    }

    /// E-DOCSPLIT.W2 review round 2: a data file whose YAML documents hold an `artifact` is a data
    /// file, red with or without its page; pageless data of several documents with none is other data.
    #[test]
    fn a_second_yaml_document_after_an_artifact_is_red_with_or_without_its_page() {
        let two = format!("{WU_PLAN}---\nx: 1\n");
        let want = "the data file holds 2 YAML documents; it is one";
        assert_eq!(problems(&two), [want]);
        assert_eq!(pageless(&two), [want, "page x.html is not beside the data file"]);
        assert_eq!(pageless(&format!("{WU_PLAN}---\n")), [want, "page x.html is not beside the data file"]);
        assert_eq!(pageless(&format!("x: 1\n---\n{WU_PLAN}")), [want, "page x.html is not beside the data file"]);
        assert_eq!(read_data("rows: [a]\n---\nx: 1\n", "x.html", false), Data::None);
        assert_eq!(read_data("- a\n---\n- b\n", "x.html", false), Data::None);
    }

    /// E-DOCSPLIT.W2 review round 3: a data file of several documents checks the one holding
    /// `artifact` as a single document would be checked, so both name a missing or wrong page alike.
    #[test]
    fn several_documents_name_a_missing_or_wrong_page_as_one_document_does() {
        let many = "the data file holds 2 YAML documents; it is one".to_string();
        for one in [WU_PLAN.to_string(), WU_PLAN.replace("page: x.html", "page: y.html"), WU_PLAN.replace("id: E-X.W1", "id: E-Y.W1")] {
            for (two, page_exists) in [(format!("{one}---\nx: 1\n"), false), (format!("x: 1\n---\n{one}"), false), (format!("{one}---\nx: 1\n"), true)] {
                let single = match read_data(&one, "x.html", page_exists) {
                    Data::Checked { problems, .. } => problems,
                    other => panic!("{other:?}"),
                };
                let want: Vec<String> = std::iter::once(many.clone()).chain(single).collect();
                match read_data(&two, "x.html", page_exists) {
                    Data::Checked { problems, .. } => assert_eq!(problems, want, "{two}"),
                    other => panic!("{other:?}"),
                }
            }
        }
        let gone = pageless(&format!("{}---\nx: 1\n", WU_PLAN.replace("page: x.html", "page: y.html")));
        assert_eq!(gone, [many.as_str(), "page \"y.html\" is not this data file's page: write \"x.html\""]);
        assert_eq!(pageless(&format!("{}---\nx: 1\n", WU_PLAN.replace("status: ready", "status: draft"))), [many.as_str()], "a draft does not silence it");
    }

    #[test]
    fn broken_yaml_and_odd_shapes_are_named_never_a_panic() {
        assert!(problems("a: [\n")[0].starts_with("not valid YAML: "));
        assert!(problems("a: 1\na: 2\n")[0].starts_with("not valid YAML: "), "a duplicated key");
        assert_eq!(problems("--- \na: 1\n---\nb: 2\n"), ["the data file holds 2 YAML documents; it is one"]);
        assert_eq!(problems("- a\n"), ["the data file is not a mapping of fields"]);
        assert_eq!(problems(""), ["the data file is empty: it needs its role's fields"]);
        let p = problems(&EPIC_PLAN.replace("wu-summaries:\n  - {wu: E-X.W1", "wu-summaries:\n  - 5\n  - {wu: E-X.W1"));
        assert_eq!(p, ["wu-summaries entry 1 is not a mapping of wu, wu-summary, wu-maps-to, wu-expected, wu-deps"]);
        let p = problems(&WU_PLAN.replace("artifact: wu-plan", "artifact: 7"));
        assert_eq!(p, ["unknown artifact \"Integer(7)\" (expected one of: epic-plan, wu-plan, wu-result, epic-result)"]);
    }
}
