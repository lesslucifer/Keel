//! Docs in notes: code-path globs, doc tiers, T3 archives and their distillation lineage (split from notes.rs, E-MODSPLIT.W2).

use crate::notes::*;
use crate::{git, git_raw, ok_text, Config};
use std::collections::BTreeMap;
use std::path::Path;

/// UC-GATE-5 docs/infra-only: the range changes nothing under `code_paths` - git pathspecs, the very
/// diff cr binds (empty = every path is code) - and, when `infra_paths` is set, every changed path
/// matches one of its globs.
pub(crate) fn exempt(repo: &Path, cfg: &Config, base: &str, tip: &str, names: &[String]) -> Result<bool, String> {
    Ok(self::names(repo, base, tip, &cfg.code_paths)?.is_empty() && cfg.infra_paths.as_ref().is_none_or(|g| names.iter().all(|n| g.iter().any(|p| glob(p, n)))))
}

/// `*` = within one segment, `**` = any depth, `?` = one char.
pub(crate) fn glob(pattern: &str, path: &str) -> bool {
    glob_re(pattern).is_some_and(|r| r.is_match(path))
}

/// `glob`'s pattern compiled once, for a caller that matches it against many paths.
pub(crate) fn glob_re(pattern: &str) -> Option<regex::Regex> {
    let mut re = String::from("^");
    let mut chars = pattern.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '*' if chars.peek() == Some(&'*') => {
                chars.next();
                re.push_str(".*");
            }
            '*' => re.push_str("[^/]*"),
            '?' => re.push_str("[^/]"),
            c => re.push_str(&regex::escape(&c.to_string())),
        }
    }
    re.push('$');
    regex::Regex::new(&re).ok()
}

/// T0-T3 by `docs.tiers` globs (default: Trawler's layout under docs.root).
/// T3 is tried first: a broad T1 glob must never hide a working doc from the archive check.
pub(crate) fn tier_of(cfg: &Config, path: &str) -> Option<&'static str> {
    let r = format!("{}/", cfg.docs.root.trim_end_matches('/'));
    let default;
    let t = match &cfg.docs.tiers {
        Some(t) => t,
        None => {
            default = crate::Tiers {
                t0: vec!["AGENTS.md".into(), "CLAUDE.md".into()],
                t1: vec![format!("{r}*")],
                t2: ["use-cases", "decisions", "backlog"].map(|d| format!("{r}{d}/**")).to_vec(),
                t3: vec![format!("{r}work/**"), format!("{r}.archive/**")],
            };
            &default
        }
    };
    let tier =
        [("T3", &t.t3), ("T2", &t.t2), ("T1", &t.t1), ("T0", &t.t0)].into_iter().find(|(_, globs)| globs.iter().any(|g| glob(g, path))).map(|(name, _)| name);
    tier
}

/// Whether `path` is in the commit `tip` names: a file, a folder or a link (a submodule entry, whose
/// commit lives in another repository, is not). A full commit id is immutable, so its tree is
/// listed once per run and every later question is a lookup (E-CHECKFAST.W3, B26: the epic gate asked
/// this 543 times over 18 commits); a ref name can move, so it is asked of git each time.
pub(crate) fn at_tip(repo: &Path, tip: &str, path: &str) -> bool {
    if !is_full_id(tip) {
        return git(repo, &["cat-file", "-e", &format!("{tip}:{path}")], &[]).is_ok();
    }
    let path = path.trim_end_matches('/');
    let mut trees = TREES.lock().unwrap_or_else(|e| e.into_inner());
    let key = (repo.to_path_buf(), tip.to_string());
    if !trees.contains_key(&key) {
        let args = ["ls-tree", "-r", "-t", "-z", "--full-tree", tip];
        let listed = git_raw(repo, &args, None).ok().filter(|o| o.status.success()).map(|o| o.stdout);
        let Some(listed) = listed else {
            // An unreadable tree is not cached: git answers each question, as before.
            drop(trees);
            return git(repo, &["cat-file", "-e", &format!("{tip}:{path}")], &[]).is_ok();
        };
        trees.insert(key.clone(), tree_paths(&listed));
    }
    path.is_empty() || trees[&key].contains(path)
}

/// A commit id in full (40 or 64 hex digits): what names one commit for good.
pub(crate) fn is_full_id(s: &str) -> bool {
    matches!(s.len(), 40 | 64) && s.bytes().all(|b| b.is_ascii_hexdigit())
}

pub(crate) type Trees = std::collections::HashMap<(std::path::PathBuf, String), std::collections::HashSet<String>>;
/// Each listed commit's paths, for this run (`at_tip`).
pub(crate) static TREES: std::sync::LazyLock<std::sync::Mutex<Trees>> = std::sync::LazyLock::new(Default::default);

/// `git ls-tree -r -t -z` output as the set of its paths: every file, link and folder. A submodule
/// entry is left out - its commit lives in another repository.
pub(crate) fn tree_paths(listed: &[u8]) -> std::collections::HashSet<String> {
    listed
        .split(|&b| b == 0)
        .filter_map(|entry| {
            let entry = std::str::from_utf8(entry).ok()?;
            let (meta, path) = entry.split_once('\t')?;
            (meta.split(' ').nth(1) != Some("commit")).then(|| path.to_string())
        })
        .collect()
}

pub(crate) fn archived(repo: &Path, cfg: &Config, tip: &str, path: &str) -> bool {
    tier_of(cfg, path) == Some("T3") && !at_tip(repo, tip, path)
}

/// The docs doc/v1 must account for: changed paths under docs.root or in T0, plus T3
/// docs deleted anywhere in the range - one created and archived inside it nets out
/// of the endpoint diff, but its lineage is still owed. Shared by the writer and check 6.
pub(crate) fn doc_paths(repo: &Path, cfg: &Config, base: &str, tip: &str, names: &[String]) -> Result<Vec<String>, String> {
    let mut v: Vec<String> = names.iter().filter(|n| n.starts_with(&cfg.docs.root) || tier_of(cfg, n) == Some("T0")).cloned().collect();
    // Plumbing (rev-list into diff-tree), so no display config can add a line: git log under
    // log.showSignature prints signature text into the very listing read as paths.
    let commits = git(repo, &["rev-list", &format!("{base}..{tip}")], &[])?;
    let args = ["diff-tree", "--stdin", "-r", "--no-renames", "-z", "--diff-filter=D", "--name-only", "--no-commit-id"];
    let gone = ok_text(&args, git_raw(repo, &args, Some(format!("{commits}\n").as_bytes()))?)?;
    for p in zpaths(&gone) {
        if !v.contains(&p) && archived(repo, cfg, tip, &p) {
            v.push(p);
        }
    }
    Ok(v)
}

pub(crate) fn archives_t3(repo: &Path, cfg: &Config, tip: &str, docs: &[String]) -> bool {
    docs.iter().any(|p| archived(repo, cfg, tip, p))
}

/// The other file of the doc a path names, by name (`verify_doc::partner_named`, docs.root's
/// `in_docs`): the data file for a page under docs.root, the page for a data file; `None` for a page
/// outside docs.root or any other path.
pub(crate) fn partner(path: &str, in_docs: impl Fn(&Path) -> bool) -> Option<String> {
    crate::verify_doc::partner_named(Path::new(path), in_docs).map(|q| q.to_string_lossy().into_owned())
}

/// A doc archived by half (E-DOCSPLIT.W3): the other file of the archived `path`'s pair (`partner`)
/// when it is still at the tip (`at_tip`), named so it can be git rm'd too; `None` when the pair went
/// whole, or the path has no partner.
pub(crate) fn half_archived(path: &str, in_docs: impl Fn(&Path) -> bool, at_tip: impl Fn(&str) -> bool) -> Option<String> {
    partner(path, in_docs).filter(|q| at_tip(q))
}

/// The `--distill` value an archived doc takes (DEC-69, E-DOCSPLIT.W3): its own, else the one its
/// pair's other file (`partner`) names when that file is archived too (`gone`), so one line covers a
/// page and its data file; each keeps its own when both are named.
pub(crate) fn distill_of<'a>(path: &str, in_docs: impl Fn(&Path) -> bool, gone: &[String], distill: &BTreeMap<&str, &'a str>) -> Option<&'a str> {
    distill.get(path).or_else(|| partner(path, in_docs).filter(|q| gone.contains(q)).and_then(|q| distill.get(q.as_str()))).copied()
}

pub(crate) const REWRITE: &str = "keel notes write doc   (on the tip)";

/// Check 6 and the doc writer's refusals: (what, fix) per problem; empty = green.
pub(crate) fn doc_problems(repo: &Path, cfg: &Config, tip: &str, docs: &[String], changes: &[DocChange]) -> Vec<(String, String)> {
    let mut out = vec![];
    for p in docs.iter().filter(|p| !changes.iter().any(|c| &c.path == *p)) {
        out.push((format!("{p} changed in the range but is not in doc/v1"), REWRITE.into()));
    }
    for c in changes {
        let p = &c.path;
        if !docs.contains(p) {
            out.push((format!("doc/v1 lists {p} but the range does not touch it"), REWRITE.into()));
            continue;
        }
        let Some(tier) = tier_of(cfg, p) else {
            out.push((format!("{p} matches no docs.tiers pattern"), "add a glob for it under [docs.tiers] in .keel/config.toml, or move it".into()));
            continue;
        };
        if c.tier != tier {
            out.push((format!("{p} is tier {tier} by docs.tiers, doc/v1 says {}", c.tier), REWRITE.into()));
        }
        if tier != "T3" || at_tip(repo, tip, p) {
            continue;
        }
        if let Some(left) = half_archived(p, crate::verify_doc::under_root(&cfg.docs.root), |q| at_tip(repo, tip, q)) {
            out.push((
                format!("{p} is archived but {left}, the other half of its doc, is still at the tip"),
                format!("git rm {left} too, in the archive commit itself (git commit --amend, before its notes): a page and its data file are one doc, archived together (DEC-69); a later commit leaves this one red in the epic walk"),
            ));
        }
        let why = match &c.distilled_to {
            Some(DistilledTo::DeadEnd(s)) if s.strip_prefix("none:").is_some_and(|w| !w.trim().is_empty()) => None,
            Some(DistilledTo::Paths(ts)) if !ts.is_empty() => ts
                .iter()
                .find(|t| !matches!(tier_of(cfg, t), Some("T1" | "T2")) || !at_tip(repo, tip, t))
                .map(|t| format!("with distilled_to {t}, which is not a T1/T2 doc tracked at the tip")),
            _ => Some("without distillation lineage (distilled_to)".into()),
        };
        if let Some(why) = why {
            out.push((
                format!("{p} is archived {why}"),
                format!("distill it into a T1/T2 doc, then keel notes write doc --distill {p}=<doc>[,<doc>]   (or =none: <why nothing survives>)"),
            ));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_tree_listing_keeps_files_folders_and_links_and_drops_submodules() {
        let out = b"040000 tree aaa\ta\x00100644 blob bbb\ta/b c.txt\x00120000 blob ccc\tl\x00160000 commit ddd\tsub\x00";
        let got = tree_paths(out);
        let want: std::collections::HashSet<String> = ["a", "a/b c.txt", "l"].map(String::from).into();
        assert_eq!(got, want);
    }

    #[test]
    fn a_full_commit_id_is_40_or_64_hex_digits_and_nothing_else() {
        assert!(is_full_id(&"a".repeat(40)) && is_full_id(&"0".repeat(64)));
        for s in ["HEAD", "main", &"a".repeat(39), &"g".repeat(40), &"a".repeat(41), "abc1234"] {
            assert!(!is_full_id(s), "{s}");
        }
    }
}
