//! UC-REV-4 (E-ROUTERMERGE): a one-part epic's work unit needs no review of its own - the epic review
//! covers the same code. The fact is read from the epic branch's committed tree, never from a flag.
use crate::verify_doc_data::load_data;
use crate::{git, Config};
use std::path::Path;
use yaml_rust2::Yaml;

/// Where a WU merges: the epic's tip before the merge (`target`), where the epic left main (`base`;
/// `None`: the merge-base of main and `target`, right while the epic is not yet on main) and the epic's
/// id when known (`None`: unknown, then nothing is exempt).
pub(crate) struct Epic<'a> {
    pub target: &'a str,
    pub base: Option<&'a str>,
    pub id: Option<String>,
}

/// Why a WU merging into `e` needs no review of its own: the one-part plan's path, or `None`.
/// One-part: of the data files under `docs.root` the epic added since `base`, exactly one holds the
/// `epic-plan` role, and it is ready, its artifact exactly [epic-plan, wu-plan], its id the epic's.
/// Only the epic's first WU is exempt: a WU merge already on the epic's first-parent line ends it.
pub(crate) fn exemption(repo: &Path, cfg: &Config, e: &Epic) -> Result<Option<String>, String> {
    let Some(id) = e.id.as_deref() else { return Ok(None) };
    let main = cfg.branches.main.as_str();
    let base = match e.base {
        Some(b) => b.to_string(),
        None => match git(repo, &["merge-base", main, e.target], &[]) {
            Ok(b) => b,
            Err(_) => return Ok(None),
        },
    };
    // A WU seam already on the epic (a merge whose second parent is not landed history): not the first.
    // Not landed = among the epic's own commits (base..target), one rev-list for all seams.
    let own: std::collections::HashSet<String> = git(repo, &["rev-list", &format!("{base}..{}", e.target)], &[])?.lines().map(String::from).collect();
    let seams = git(repo, &["rev-list", "--first-parent", "--parents", &format!("{base}..{}", e.target)], &[])?;
    for line in seams.lines() {
        if let [_, _, second] = line.split_whitespace().collect::<Vec<_>>().as_slice() {
            if own.contains(*second) {
                return Ok(None);
            }
        }
    }
    // Only the files the epic added: the cost is the epic's, never the whole docs tree's.
    let root = cfg.docs.root.trim_end_matches('/');
    let added = git(repo, &["diff", "--name-only", "--no-renames", "--diff-filter=A", &base, e.target, "--", root], &[])?;
    let paths: Vec<&str> = added.lines().filter(|f| f.ends_with(".yaml")).collect();
    let names: Vec<String> = paths.iter().map(|p| format!("{}:{p}", e.target)).collect();
    // one cat-file --batch for every added data file, never one git show each
    let texts = crate::notes_read::read_blobs(repo, &names.iter().map(String::as_str).collect::<Vec<_>>())?;
    let mut plans = vec![];
    for (path, src) in paths.iter().zip(texts) {
        let Ok(src) = src else { continue };
        if let Some(one) = epic_plan(&src, id) {
            plans.push((path.to_string(), one));
        }
    }
    Ok(match plans.as_slice() {
        [(path, true)] => Some(path.clone()),
        _ => None, // no epic plan, a plain or another epic's one, or two
    })
}

/// The epic id an epic branch name carries (`epic/E-X` -> `E-X`); `HEAD` is read as its branch.
pub(crate) fn id_of_ref(repo: &Path, cfg: &Config, r: &str) -> Option<String> {
    let name = if r == "HEAD" { git(repo, &["symbolic-ref", "--short", "-q", "HEAD"], &[]).ok()? } else { r.to_string() };
    let name = name.strip_prefix("refs/heads/").unwrap_or(&name);
    name.strip_prefix(cfg.branches.epic_prefix.as_str()).filter(|s| !s.is_empty() && !s.contains('/')).map(String::from)
}

/// The epic id a WU merge commit's subject names (`Merge branch '...' into epic/E-X`, as git and the
/// launcher write it): how a walk seam, a bare commit, knows its epic.
pub(crate) fn id_of_merge(repo: &Path, cfg: &Config, merge: &str) -> Option<String> {
    let subject = git(repo, &["log", "-1", "--format=%s", merge], &[]).ok()?;
    let into = subject.strip_prefix("Merge ")?.rsplit_once(" into ")?.1.trim();
    id_of_ref(repo, cfg, into.trim_matches('\''))
}

/// A data file's text, when it is an epic plan (its artifact holds `epic-plan`): `Some(true)` for a
/// ready one-part plan of `epic` (artifact exactly [epic-plan, wu-plan], either order), `Some(false)`
/// for any other epic plan, `None` for any other file.
pub(crate) fn epic_plan(src: &str, epic: &str) -> Option<bool> {
    let docs = load_data(src).ok()?;
    let [doc] = docs.as_slice() else { return None };
    let h = doc.as_hash()?;
    let get = |k: &str| h.get(&Yaml::String(k.into()));
    let mut roles: Vec<&str> = match get("artifact")? {
        Yaml::Array(a) => a.iter().filter_map(Yaml::as_str).map(str::trim).collect(),
        Yaml::String(s) => vec![s.trim()],
        _ => return None,
    };
    if !roles.contains(&"epic-plan") {
        return None;
    }
    roles.sort_unstable();
    let ready = get("status").and_then(Yaml::as_str).map(str::trim) == Some("ready");
    let id = get("id").and_then(Yaml::as_str).map(str::trim);
    Some(roles == ["epic-plan", "wu-plan"] && ready && id == Some(epic))
}

#[cfg(test)]
mod tests {
    use super::epic_plan as plan;

    #[test]
    fn only_a_ready_plan_holding_both_plan_roles_under_the_epics_id_is_one_part() {
        let pair = "artifact: [epic-plan, wu-plan]\nstatus: ready\nid: E-X\n";
        assert_eq!(plan(pair, "E-X"), Some(true));
        assert_eq!(plan("artifact: [wu-plan, epic-plan]\nstatus: ready\nid: E-X\n", "E-X"), Some(true));
        assert_eq!(plan(pair, "E-Y"), Some(false), "another epic's id");
        assert_eq!(plan("artifact: epic-plan\nstatus: ready\nid: E-X\n", "E-X"), Some(false), "a plain epic plan");
        assert_eq!(plan("artifact: [epic-plan, wu-plan]\nstatus: draft\nid: E-X\n", "E-X"), Some(false), "a draft");
        assert_eq!(plan("artifact: [epic-plan, wu-plan, wu-result]\nstatus: ready\nid: E-X\n", "E-X"), Some(false));
        assert_eq!(plan("artifact: [epic-plan, wu-plan]\nstatus: ready\n", "E-X"), Some(false), "no id");
        assert_eq!(plan("artifact: [wu-plan]\nstatus: ready\nid: E-X\n", "E-X"), None, "a WU plan is no epic plan");
        assert_eq!(plan("not: [valid\n", "E-X"), None);
    }
}
