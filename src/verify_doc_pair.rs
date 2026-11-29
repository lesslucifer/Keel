//! Doc pairs: a page and its data file found from either side, and the pair's check (split from verify_doc.rs, E-MODSPLIT.W2).

use crate::verify_doc::*;
use std::path::{Path, PathBuf};
use yaml_rust2::Yaml;

/// The first document that is a mapping holding `artifact`: the one a data file of several is read by.
pub(crate) fn holding_artifact(docs: &[Yaml]) -> Option<&Yaml> {
    docs.iter().find(|d| matches!(d, Yaml::Hash(h) if h.contains_key(&Yaml::String("artifact".into()))))
}

/// The roles an `artifact` value names (DEC-69): text split on white space, or a list's items, each
/// item that is not text kept as `Err(item)`; `Err(value)` when it is neither text nor a list.
pub(crate) fn artifact_roles(a: &Yaml) -> Result<Vec<Result<String, &Yaml>>, &Yaml> {
    match a {
        Yaml::String(s) => Ok(s.split_whitespace().map(|r| Ok(r.to_string())).collect()),
        Yaml::Array(l) => Ok(l.iter().map(|r| r.as_str().map(String::from).ok_or(r)).collect()),
        other => Err(other),
    }
}

/// The doc pages a list of changed paths names (DEC-69): each path's `pair_named` page - a page for
/// itself, a data file under docs.root (`in_docs`) for its page - each page once, in first-named
/// order; a path that names no pair is dropped. Whether the page is there is the caller's to ask.
pub fn pages_of(names: &[String], in_docs: impl Fn(&Path) -> bool) -> Vec<String> {
    let mut out: Vec<String> = vec![];
    for n in names {
        let Some(page) = pair_named(Path::new(n), &in_docs).map(|p| p.page.to_string_lossy().into_owned()) else { continue };
        if !out.contains(&page) {
            out.push(page);
        }
    }
    out
}

/// One problem: the file it is in, and what is wrong.
pub type Problem = (PathBuf, String);

/// One doc as DEC-69 pairs it: a page and, when it has one, the data file beside it.
#[derive(Debug, PartialEq)]
pub struct Pair {
    pub page: PathBuf,
    pub data: Option<PathBuf>,
}

/// Whether a path is under docs.root (`root`, as `[docs] root` writes it), component by component:
/// the one docs.root test, the `in_docs` the pairing helpers take for a repo-relative path, at a tip
/// or (keel verify-doc) on disk.
pub fn under_root(root: &str) -> impl Fn(&Path) -> bool {
    let root = PathBuf::from(root.trim_end_matches('/'));
    move |p: &Path| p.starts_with(&root)
}

/// The pair a path names, by name only (DEC-69): the one pairing rule, so it also works at a tip,
/// where no file is on disk. A page `<stem>.html` and its data file `<stem>.yaml`, side by side; a
/// `.yaml` is a data file only under docs.root (`in_docs`), else no doc (`None`), and its page is
/// `<stem>.html`. A `.html` page's data file is `<stem>.yaml` when that name is under docs.root,
/// there or not. Any other path names no pair (`None`).
pub fn pair_named(path: &Path, in_docs: impl Fn(&Path) -> bool) -> Option<Pair> {
    match path.extension().and_then(|e| e.to_str()) {
        Some("yaml") => in_docs(path).then(|| Pair { page: path.with_extension("html"), data: Some(path.to_owned()) }),
        Some("html") => {
            let data = path.with_extension("yaml");
            Some(Pair { page: path.to_owned(), data: in_docs(&data).then_some(data) })
        }
        _ => None,
    }
}

/// The other file of the doc a path names (`pair_named`): the data file's name for a page that has
/// one under docs.root, the page's for a data file; `None` for a page outside docs.root or any other
/// path.
pub fn partner_named(path: &Path, in_docs: impl Fn(&Path) -> bool) -> Option<PathBuf> {
    let Pair { page, data } = pair_named(path, in_docs)?;
    if page == path {
        data
    } else {
        Some(page)
    }
}

/// The pair a path names on disk (DEC-69): `pair_named`, with a page's data file only when that file
/// is there. A data file is named even when it is not there (it is read, and a missing one is
/// "cannot read file"). A `.yaml` outside docs.root is no doc (`None`); any other path is a page
/// alone. Two paths of one doc give one pair.
pub fn pair_of(path: &Path, in_docs: impl Fn(&Path) -> bool) -> Option<Pair> {
    let is_data = |pair: &Pair| pair.data.as_deref() == Some(path);
    match pair_named(path, in_docs) {
        Some(pair) if is_data(&pair) => Some(pair),
        Some(Pair { page, data }) => Some(Pair { page, data: data.filter(|d| d.is_file()) }),
        // No pair: a data file's name outside docs.root is no doc, any other path is a page alone.
        None if pair_named(path, |_| true).is_some_and(|p| is_data(&p)) => None,
        None => Some(Pair { page: path.to_owned(), data: None }),
    }
}

/// Problems with one doc - a page and the data file beside it, either one possibly absent; empty =
/// green. `data` is the data file to read, when there is one (`pair_of` finds it). `path_cap` is the `[docs.caps]` glob and cap that match the page's path,
/// used when no ready data file gives the page a role. A data file marked draft silences the pair; a
/// page with no data file is silenced by its own `data-status="draft"`.
pub fn verify_pair(page: &Path, data: Option<&Path>, path_cap: Option<(&str, usize)>) -> Vec<Problem> {
    let mut out = vec![];
    let name = page.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let mut roles = None;
    if let Some(d) = data {
        if let Some(p) = std::fs::metadata(d).ok().and_then(|m| size_problem(m.len())) {
            return vec![(d.to_owned(), p)];
        }
        let Ok(src) = std::fs::read_to_string(d) else {
            return vec![(d.to_owned(), "cannot read file".into())];
        };
        match read_data(&src, &name, page.is_file()) {
            Data::None => {}
            Data::Draft => return out,
            Data::Checked { roles: r, problems } => {
                out.extend(problems.into_iter().map(|p| (d.to_owned(), p)));
                roles = Some(r);
            }
        }
    }
    if data.is_some() && !page.is_file() {
        return out; // read_data named the missing page, or the file is other data with no page
    }
    out.extend(page_problems(page, roles.as_deref(), path_cap).into_iter().map(|p| (page.to_owned(), p)));
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    #[test]
    fn pair_named_pairs_by_name_alone_under_docs_root_only() {
        // Nothing is on disk: the names alone decide, as at a tip.
        let in_docs = under_root("docs/");
        let pair = |page: &str, data: Option<&str>| Some(Pair { page: page.into(), data: data.map(Into::into) });
        assert_eq!(pair_named(Path::new("docs/w/a.html"), &in_docs), pair("docs/w/a.html", Some("docs/w/a.yaml")), "named, there or not");
        assert_eq!(pair_named(Path::new("docs/w/a.yaml"), &in_docs), pair("docs/w/a.html", Some("docs/w/a.yaml")));
        assert_eq!(pair_named(Path::new("notes/a.html"), &in_docs), pair("notes/a.html", None), "a page outside docs.root has no data file");
        assert_eq!(pair_named(Path::new("notes/a.yaml"), &in_docs), None, "a .yaml outside docs.root is no doc");
        assert_eq!(pair_named(Path::new("docsx/a.yaml"), &in_docs), None, "docs.root by component, not by prefix");
        for none in ["docs/a.md", "docs/a.yml", "docs/.yaml", "docs/.html"] {
            assert_eq!(pair_named(Path::new(none), &in_docs), None, "{none}");
        }
        assert_eq!(partner_named(Path::new("docs/a.html"), &in_docs), Some("docs/a.yaml".into()));
        assert_eq!(partner_named(Path::new("docs/a.yaml"), &in_docs), Some("docs/a.html".into()));
        assert_eq!(partner_named(Path::new("notes/a.html"), &in_docs), None);
        assert_eq!(partner_named(Path::new("notes/a.yaml"), &in_docs), None);
        assert!(under_root("docs")(Path::new("docs/a.html")) && !under_root("docs")(Path::new("src/docs/a.html")));
    }

    #[test]
    fn pages_of_maps_changed_paths_to_doc_pages_each_once() {
        let names: Vec<String> =
            ["docs/work/a-plan.yaml", "docs/work/a-plan.html", "docs/work/b-result.yaml", "docs/x.css", "src/c.yaml", "docs/d.html", "README"]
                .map(String::from)
                .to_vec();
        let in_docs = |p: &Path| p.starts_with("docs");
        assert_eq!(pages_of(&names, in_docs), ["docs/work/a-plan.html", "docs/work/b-result.html", "docs/d.html"]);
        assert!(pages_of(&[], in_docs).is_empty());
        assert_eq!(pages_of(&["src/c.yaml".to_string()], |_: &Path| true), ["src/c.html"], "in_docs decides what a .yaml is");
    }

    #[test]
    fn pages_of_and_pair_of_follow_pair_named_odd_names_too() {
        // pair_named is the one pairing rule: pages_of gives each name's pair page, and pair_of its
        // pair, a data file named there or not, a page's data file only when it is on disk.
        let d = tempfile::TempDir::new().unwrap();
        std::fs::create_dir(d.path().join("docs")).unwrap();
        std::fs::write(d.path().join("docs/a.yaml"), "").unwrap();
        let in_docs = |p: &Path| p.starts_with(d.path().join("docs"));
        let names = [
            "docs/a.html",
            "docs/a.yaml",
            "docs/b.html",
            "docs/b.yaml",
            "docs/.html",
            "docs/.yaml",
            "docs/a.yml",
            "docs/a.HTML",
            "docs/a.YAML",
            "notes/a.html",
            "notes/a.yaml",
            "notes/a.md",
            "README",
        ];
        for n in names.map(|n| d.path().join(n)) {
            let named = pair_named(&n, in_docs);
            let s = n.to_string_lossy().into_owned();
            let want: Vec<String> = named.iter().map(|p| p.page.to_string_lossy().into_owned()).collect();
            assert_eq!(pages_of(std::slice::from_ref(&s), in_docs), want, "{s}");
            let on_disk = match named {
                Some(Pair { page, data }) if page == n => Some(Pair { page, data: data.filter(|x| x.is_file()) }),
                Some(data_file) => Some(data_file),
                None if n.extension().is_some_and(|e| e == "yaml") => None,
                None => Some(Pair { page: n.clone(), data: None }),
            };
            assert_eq!(pair_of(&n, in_docs), on_disk, "{s}");
        }
        let p = |n: &str| pair_of(&d.path().join(n), in_docs);
        assert_eq!(p("docs/b.yaml").and_then(|x| x.data), Some(d.path().join("docs/b.yaml")), "a data file is named, there or not");
        assert_eq!(p("docs/b.html").and_then(|x| x.data), None, "a page's data file only when it is there");
        assert_eq!(p("notes/a.yaml"), None, "a .yaml outside docs.root is no doc");
        assert_eq!(p("docs/a.yml").map(|x| x.page), Some(d.path().join("docs/a.yml")), "any other path is a page alone");
    }

    #[test]
    fn pages_of_names_each_page_once_whatever_the_order_of_its_paths() {
        let mut seed: u64 = 7;
        let mut next = |n: usize| {
            seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            (seed >> 33) as usize % n
        };
        let stems = ["docs/work/a", "docs/work/b", "docs/c"];
        for _ in 0..200 {
            let names: Vec<String> = (0..next(8)).map(|_| format!("{}.{}", stems[next(3)], ["html", "yaml"][next(2)])).collect();
            let pages = pages_of(&names, |p: &Path| p.starts_with("docs"));
            let mut want: Vec<String> = names.iter().map(|n| format!("{}.html", n.rsplit_once('.').unwrap().0)).collect();
            want.dedup();
            let mut seen = vec![];
            want.retain(|w| {
                if seen.contains(w) {
                    false
                } else {
                    seen.push(w.clone());
                    true
                }
            });
            assert_eq!(pages, want, "{names:?}");
        }
    }

    #[test]
    fn pair_of_pairs_a_page_with_the_data_file_beside_it_under_docs_root_only() {
        let d = tempfile::TempDir::new().unwrap();
        let (docs, out) = (d.path().join("docs"), d.path().join("out"));
        for dir in [&docs, &out] {
            std::fs::create_dir(dir).unwrap();
            std::fs::write(dir.join("a.yaml"), "").unwrap();
        }
        let in_docs = |p: &Path| p.starts_with(&docs);
        let pair = |page: &Path, data: Option<&Path>| Some(Pair { page: page.to_owned(), data: data.map(Path::to_owned) });
        let (page, data) = (docs.join("a.html"), docs.join("a.yaml"));
        assert_eq!(pair_of(&page, in_docs), pair(&page, Some(&data)), "a page finds its data file, there or not");
        assert_eq!(pair_of(&data, in_docs), pair(&page, Some(&data)), "a data file finds its page: one pair");
        assert_eq!(pair_of(&docs.join("gone.yaml"), in_docs), pair(&docs.join("gone.html"), Some(&docs.join("gone.yaml"))), "named, to be read");
        assert_eq!(pair_of(&docs.join("b.html"), in_docs), pair(&docs.join("b.html"), None), "no data file beside it");
        assert_eq!(pair_of(&out.join("a.yaml"), in_docs), None, "a .yaml outside docs.root is no doc");
        assert_eq!(pair_of(&out.join("a.html"), in_docs), pair(&out.join("a.html"), None), "a page outside docs.root has no data file");
        assert_eq!(pair_of(&docs.join("a.md"), in_docs), pair(&docs.join("a.md"), None));
    }
}
