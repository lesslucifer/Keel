//! UC-REV-4 (E-ROUTERMERGE): a one-part epic's work unit needs no review of its own - the epic review
//! covers the same code. The fact is read from the epic branch's committed tree, never from a flag.
use crate::verify_doc_data::load_data;
use crate::{git, Config};
use std::path::Path;
use yaml_rust2::Yaml;

/// Why a WU merging into `target` needs no review of its own: the one-part plan's path, or `None`.
/// One-part: a ready data file under `docs.root`, added on the epic since it left main, whose artifact
/// is exactly [epic-plan, wu-plan] and whose id is the epic's (when `target` names an epic branch;
/// a bare commit - a walk seam - names none, so the plan the epic added is the epic's). Only the
/// epic's first WU is exempt: a WU merge already on `target`'s first-parent line ends it.
pub(crate) fn exemption(repo: &Path, cfg: &Config, target: &str) -> Result<Option<String>, String> {
    let main = cfg.branches.main.as_str();
    let Ok(mb) = git(repo, &["merge-base", main, target], &[]) else {
        return Ok(None);
    };
    let epic_id = epic_id(repo, cfg, target);
    // A WU seam already on the epic: the exemption is the first WU's alone.
    let seams = git(repo, &["rev-list", "--first-parent", "--parents", &format!("{mb}..{target}")], &[])?;
    for line in seams.lines() {
        if let [_, _, second] = line.split_whitespace().collect::<Vec<_>>().as_slice() {
            if git(repo, &["merge-base", "--is-ancestor", second, main], &[]).is_err() {
                return Ok(None);
            }
        }
    }
    let root = cfg.docs.root.trim_end_matches('/');
    let files = git(repo, &["ls-tree", "-r", "--name-only", target, "--", root], &[])?;
    for path in files.lines().filter(|f| f.ends_with(".yaml")) {
        if git(repo, &["cat-file", "-e", &format!("{mb}:{path}")], &[]).is_ok() {
            continue; // on main already: not this epic's plan
        }
        let Ok(src) = git(repo, &["show", &format!("{target}:{path}")], &[]) else { continue };
        if plan_is_one_part(&src, epic_id.as_deref()) {
            return Ok(Some(path.to_string()));
        }
    }
    Ok(None)
}

/// The epic id an epic branch name carries (`epic/E-X` -> `E-X`); `HEAD` is read as its branch.
fn epic_id(repo: &Path, cfg: &Config, target: &str) -> Option<String> {
    let name = if target == "HEAD" { git(repo, &["symbolic-ref", "--short", "-q", "HEAD"], &[]).ok()? } else { target.to_string() };
    let name = name.strip_prefix("refs/heads/").unwrap_or(&name);
    name.strip_prefix(cfg.branches.epic_prefix.as_str()).filter(|s| !s.is_empty()).map(String::from)
}

/// A data file's text is a ready one-part plan: artifact exactly [epic-plan, wu-plan] (either order),
/// `status: ready`, and its id `epic` when one is given.
pub(crate) fn plan_is_one_part(src: &str, epic: Option<&str>) -> bool {
    let Ok(docs) = load_data(src) else { return false };
    let [doc] = docs.as_slice() else { return false };
    let Some(h) = doc.as_hash() else { return false };
    let get = |k: &str| h.get(&Yaml::String(k.into()));
    let mut roles: Vec<&str> = match get("artifact") {
        Some(Yaml::Array(a)) => a.iter().filter_map(Yaml::as_str).map(str::trim).collect(),
        _ => return false,
    };
    roles.sort_unstable();
    let ready = get("status").and_then(Yaml::as_str).map(str::trim) == Some("ready");
    let id = get("id").and_then(Yaml::as_str).map(str::trim);
    roles == ["epic-plan", "wu-plan"] && ready && id.is_some_and(|i| !i.is_empty() && epic.is_none_or(|e| e == i))
}

#[cfg(test)]
mod tests {
    use super::plan_is_one_part as one;

    #[test]
    fn only_a_ready_plan_holding_both_plan_roles_under_the_epics_id_is_one_part() {
        let pair = "artifact: [epic-plan, wu-plan]\nstatus: ready\nid: E-X\n";
        assert!(one(pair, Some("E-X")));
        assert!(one(pair, None));
        assert!(one("artifact: [wu-plan, epic-plan]\nstatus: ready\nid: E-X\n", Some("E-X")));
        assert!(!one(pair, Some("E-Y")), "another epic's id");
        assert!(!one("artifact: epic-plan\nstatus: ready\nid: E-X\n", Some("E-X")), "a plain epic plan");
        assert!(!one("artifact: [wu-plan]\nstatus: ready\nid: E-X\n", Some("E-X")), "a WU plan");
        assert!(!one("artifact: [epic-plan, wu-plan]\nstatus: draft\nid: E-X\n", Some("E-X")), "a draft");
        assert!(!one("artifact: [epic-plan, wu-plan, wu-result]\nstatus: ready\nid: E-X\n", Some("E-X")));
        assert!(!one("artifact: [epic-plan, wu-plan]\nstatus: ready\n", None), "no id");
        assert!(!one("not: [valid\n", None));
    }
}
