//! The project's pin (E-APPBUNDLE.W2): `[keel] requires = "X.Y"` in `.keel/config.toml` names the lowest
//! Keel that reads every key of the policy. A keel older than the pin refuses to run and prints how to
//! upgrade; `keel init` and `keel mr commit` write or raise the pin to what the policy's keys need and
//! never lower it. The pin is read from the policy's text before `Config` is deserialized, so a keel
//! too old for a new key shows the pin line, not a parse error.
use crate::INSTALL_PAGE;
use serde::Deserialize;
use std::path::Path;

pub(crate) type Version = (u32, u32);

/// What a policy with no pin needs: any keel.
const FLOOR: Version = (0, 1);

/// Policy key path (dotted) -> the first Keel `X.Y` that reads it. A key not listed needs `FLOOR`.
pub(crate) const TABLE: &[(&str, &str)] = &[("keel.requires", "0.2"), ("router.worktree_pnpm", "0.2"), ("router.worktree_lean_target", "0.2")];

#[derive(Deserialize, Default)]
#[serde(deny_unknown_fields)]
pub(crate) struct KeelCfg {
    #[allow(dead_code)]
    requires: Option<String>,
}

fn parse_version(s: &str) -> Option<Version> {
    let (major, minor) = s.split_once('.')?;
    let part = |p: &str| {
        let canonical = !p.is_empty() && p.len() <= 4 && p.bytes().all(|c| c.is_ascii_digit()) && (p == "0" || !p.starts_with('0'));
        canonical.then(|| p.parse().ok()).flatten()
    };
    Some((part(major)?, part(minor)?))
}

fn show(v: Version) -> String {
    format!("{}.{}", v.0, v.1)
}

fn running() -> Version {
    let mut parts = env!("CARGO_PKG_VERSION").split('.').map(|p| p.parse().unwrap_or(0));
    (parts.next().unwrap_or(0), parts.next().unwrap_or(0))
}

fn parse(text: &str) -> Option<toml::Table> {
    text.parse().ok()
}

fn keel_table(doc: &toml::Table) -> Option<&toml::Table> {
    doc.get("keel").and_then(toml::Value::as_table)
}

fn has_key(doc: &toml::Table, path: &str) -> bool {
    let mut table = doc;
    let mut keys = path.split('.').peekable();
    while let Some(k) = keys.next() {
        match table.get(k) {
            Some(toml::Value::Table(t)) if keys.peek().is_some() => table = t,
            Some(_) => return keys.peek().is_none(),
            None => return false,
        }
    }
    false
}

/// The keel version the policy's keys need: the highest `table` entry whose key the policy sets, with
/// every key at that version; `FLOOR` and no keys when it sets none.
pub(crate) fn needed(text: &str, table: &[(&str, &str)]) -> (Version, Vec<String>) {
    let Some(doc) = parse(text) else { return (FLOOR, Vec::new()) };
    let mut best = FLOOR;
    let mut keys = Vec::new();
    for (key, version) in table {
        let Some(v) = parse_version(version).filter(|_| has_key(&doc, key)) else { continue };
        if v > best {
            best = v;
            keys = vec![key.to_string()];
        } else if v == best && v > FLOOR {
            keys.push(key.to_string());
        }
    }
    (best, keys)
}

/// The pin a policy sets: `Ok(None)` when it sets none, `Err(value)` when `requires` is no `X.Y`.
fn read_pin(doc: &toml::Table) -> Result<Option<Version>, String> {
    let Some(value) = keel_table(doc).and_then(|k| k.get("requires")) else { return Ok(None) };
    let shown = value.as_str().map_or_else(|| value.to_string(), str::to_string);
    value.as_str().and_then(parse_version).map(Some).ok_or(shown)
}

enum Refusal {
    BadVersion(String),
    UnknownKey(String),
    TooNew(Version),
}

/// Why `text` cannot be judged by a keel running `running`, if it cannot. A pin above the running
/// version wins over an unknown key: a key a newer keel added is that keel's to know.
fn judge(text: &str, running: Version) -> Option<Refusal> {
    let doc = parse(text)?;
    match read_pin(&doc) {
        Err(value) => return Some(Refusal::BadVersion(value)),
        Ok(Some(need)) if need > running => return Some(Refusal::TooNew(need)),
        Ok(_) => {}
    }
    keel_table(&doc)?.keys().find(|k| *k != "requires").map(|k| Refusal::UnknownKey(k.clone()))
}

fn fix_tail(source: &str) -> String {
    match source {
        "at HEAD" => format!("\n  fix -> {}", crate::HEAD_CONFIG_FIX),
        "staged" => "\n  fix -> correct .keel/config.toml, git add it, then commit again".into(),
        _ => String::new(),
    }
}

fn refusal_text(r: &Refusal, source: &str) -> String {
    match r {
        Refusal::BadVersion(value) => format!(
            "keel: bad .keel/config.toml {source}: [keel] requires = \"{value}\" is not a version like \"0.2\" (major.minor){}",
            fix_tail(source)
        ),
        Refusal::UnknownKey(key) => format!("keel: bad .keel/config.toml {source}: unknown key '{key}' in [keel] (known: requires){}", fix_tail(source)),
        Refusal::TooNew(need) => format!(
            "keel: refused - this project needs Keel {need} or newer ([keel] requires = \"{need}\" in .keel/config.toml {source}); this keel is {}, so it ran nothing\n  {}",
            env!("CARGO_PKG_VERSION"),
            upgrade(),
            need = show(*need)
        ),
    }
}

/// The refusal of a policy text a loader is about to deserialize: `source` is where the text came from
/// (`at HEAD`, `staged` or `in the folder`). A text that does not parse as TOML passes - `Config`'s own
/// error says so.
pub(crate) fn check(text: &str, source: &str) -> Result<(), String> {
    check_against(text, source, running())
}

fn check_against(text: &str, source: &str, running: Version) -> Result<(), String> {
    judge(text, running).map_or(Ok(()), |r| Err(refusal_text(&r, source)))
}

/// The refusal of a staged `.keel/config.toml` the commit must not land: one this keel cannot read, or a
/// pin below what its keys need (unless `raising`: `keel mr commit` raises it). Returns the whole message.
pub(crate) fn staged_refusal(text: &str, raising: bool) -> Option<String> {
    staged_refusal_against(text, running(), TABLE, raising)
}

fn staged_refusal_against(text: &str, running: Version, table: &[(&str, &str)], raising: bool) -> Option<String> {
    match judge(text, running) {
        Some(Refusal::TooNew(need)) => {
            return Some(format!(
                "keel: commit refused - the staged .keel/config.toml needs Keel {need} or newer ([keel] requires = \"{need}\"); this keel is {}\n  {}",
                env!("CARGO_PKG_VERSION"),
                upgrade(),
                need = show(need)
            ))
        }
        Some(other) => return Some(refusal_text(&other, "staged")),
        None => {}
    }
    let doc = parse(text)?;
    let have = read_pin(&doc).ok()?.unwrap_or(FLOOR);
    let (need, keys) = needed(text, table);
    (!raising && have < need).then(|| {
        format!(
            "keel: commit refused - the staged .keel/config.toml says [keel] requires = \"{}\", but its keys need Keel {} ({})\n  fix -> commit it with keel mr commit, which raises it, or set requires = \"{}\" and git add .keel/config.toml",
            show(have),
            show(need),
            keys.join(", "),
            show(need)
        )
    })
}

pub(crate) struct Raised {
    pub text: String,
    pub from: Version,
    pub to: Version,
    pub keys: Vec<String>,
}

impl Raised {
    pub(crate) fn line(&self) -> String {
        format!(
            "keel: raised [keel] requires from \"{}\" to \"{}\" in .keel/config.toml - its keys need Keel {} ({}); staged with this commit",
            show(self.from),
            show(self.to),
            show(self.to),
            self.keys.join(", ")
        )
    }
}

/// `text` with its pin raised to what its keys need, every other byte kept; None when the pin already
/// meets the need (never lowered), when the policy needs no pin, or when the pin cannot be edited in
/// place (the staged-pin refusal then says so).
pub(crate) fn raise(text: &str, table: &[(&str, &str)]) -> Option<Raised> {
    let doc = parse(text)?;
    let pin = read_pin(&doc).ok()?;
    let (to, keys) = needed(text, table);
    let from = pin.unwrap_or(FLOOR);
    if from >= to {
        return None;
    }
    let edited = edit_requires(text, to, pin.is_some())?;
    let after = parse(&edited)?;
    let same_but_pin = |d: &toml::Table| {
        let mut d = d.clone();
        if let Some(k) = d.get_mut("keel").and_then(toml::Value::as_table_mut) {
            k.remove("requires");
            if k.is_empty() {
                d.remove("keel");
            }
        }
        d
    };
    (read_pin(&after) == Ok(Some(to)) && same_but_pin(&after) == same_but_pin(&doc)).then_some(Raised { text: edited, from, to, keys })
}

fn is_table_header(line: &str) -> bool {
    line.trim_start().starts_with('[')
}

fn is_keel_header(line: &str) -> bool {
    let rest = line.trim_start().strip_prefix('[').map(str::trim_start);
    let rest = rest.and_then(|r| r.strip_prefix("keel")).map(str::trim_start);
    rest.and_then(|r| r.strip_prefix(']')).is_some_and(|r| {
        let r = r.trim();
        r.is_empty() || r.starts_with('#')
    })
}

/// The `requires = "..."` line of the `[keel]` table, as (line index, byte range of its string value).
fn requires_value(lines: &[&str]) -> Option<(usize, std::ops::Range<usize>)> {
    let mut in_keel = false;
    for (i, line) in lines.iter().enumerate() {
        if is_table_header(line) {
            in_keel = is_keel_header(line);
        } else if in_keel {
            let body = line.trim_start();
            let Some(after) = body.strip_prefix("requires").map(str::trim_start).and_then(|r| r.strip_prefix('=')) else { continue };
            let value = after.trim_start();
            let quote = value.chars().next().filter(|c| *c == '"' || *c == '\'')?;
            let len = value[1..].find(quote)? + 2;
            let start = line.len() - value.len();
            return Some((i, start..start + len));
        }
    }
    None
}

fn edit_requires(text: &str, to: Version, has_pin: bool) -> Option<String> {
    let lines: Vec<&str> = text.split_inclusive('\n').collect();
    let entry = format!("requires = \"{}\"\n", show(to));
    if has_pin {
        let (i, range) = requires_value(&lines)?;
        let mut line = lines[i].to_string();
        line.replace_range(range, &format!("\"{}\"", show(to)));
        let mut out: Vec<&str> = lines.clone();
        out[i] = &line;
        return Some(out.concat());
    }
    let mut out = String::new();
    if let Some(i) = lines.iter().position(|l| is_keel_header(l)) {
        out.extend(lines[..=i].iter().copied());
        if !lines[i].ends_with('\n') {
            out.push('\n');
        }
        out.push_str(&entry);
        out.extend(lines[i + 1..].iter().copied());
    } else if let Some(i) = lines.iter().position(|l| is_table_header(l)) {
        out.extend(lines[..i].iter().copied());
        out.push_str(&format!("[keel]\n{entry}\n"));
        out.extend(lines[i..].iter().copied());
    } else {
        out.push_str(text);
        if !out.is_empty() {
            if !out.ends_with('\n') {
                out.push('\n');
            }
            out.push('\n');
        }
        out.push_str(&format!("[keel]\n{entry}"));
    }
    Some(out)
}

fn quote(p: &Path) -> String {
    format!("'{}'", p.display().to_string().replace('\'', "'\\''"))
}

fn cargo_install() -> String {
    format!("upgrade -> cargo install --locked --force --git https://github.com/lesslucifer/Keel keel\n  prebuilt binaries, npm and Homebrew: {INSTALL_PAGE}")
}

/// How to get a newer keel, by how this one was installed: `exe` is the canonical path of the running
/// binary, `checkout` the source tree it was built from, `arch` `std::env::consts::ARCH`.
pub(crate) fn upgrade_command(exe: &Path, checkout: &Path, arch: &str) -> String {
    let Some(bundle) = crate::bundle::app_bundle(exe) else { return cargo_install() };
    let electron = match arch {
        "aarch64" => "arm64",
        "x86_64" => "x64",
        _ => return cargo_install(),
    };
    if !checkout.is_dir() {
        return format!(
            "upgrade -> build the new Keel.app from a Keel checkout as {INSTALL_PAGE} says\n  this keel was built from {}, which is gone",
            checkout.display()
        );
    }
    let parent = bundle.parent().unwrap_or(Path::new("/"));
    format!(
        "upgrade -> cd {c} && git pull --ff-only && cd app && pnpm install --frozen-lockfile && pnpm make && rm -rf {b} && cp -R out/Keel-darwin-{electron}/Keel.app {p}\n  quit Keel before you run it, then open Keel again; this keel was built from {}",
        checkout.display(),
        c = quote(checkout),
        b = quote(&bundle),
        p = quote(&parent.join(""))
    )
}

fn upgrade() -> String {
    let exe = std::env::current_exe().and_then(|e| e.canonicalize()).unwrap_or_default();
    upgrade_command(&exe, Path::new(env!("CARGO_MANIFEST_DIR")), std::env::consts::ARCH)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    #[test]
    fn a_version_is_major_dot_minor_and_nothing_else() {
        assert_eq!(parse_version("0.2"), Some((0, 2)));
        assert_eq!(parse_version("10.3"), Some((10, 3)));
        for bad in ["0.2.0", "v0.2", "", "0.2-rc", "0", ".2", "0.", "00.2", "0.02", "-1.2", "1.+2", "1.2 "] {
            assert_eq!(parse_version(bad), None, "{bad:?}");
        }
    }

    #[test]
    fn the_table_holds_only_versions_keel_can_be_and_none_above_the_running_one() {
        for (key, version) in TABLE {
            let v = parse_version(version).unwrap_or_else(|| panic!("{key}: {version}"));
            assert!(v <= running(), "{key} needs {version}, above this keel {:?}", running());
        }
    }

    #[test]
    fn the_running_version_is_the_cargo_major_and_minor() {
        let v = env!("CARGO_PKG_VERSION");
        assert!(v.starts_with(&show(running())), "{v}");
    }

    /// E-APPBUNDLE.W4: the launcher's two project switches are pinned like any key a keel must be new enough to read.
    #[test]
    fn the_router_keys_are_pinned() {
        for key in ["router.worktree_pnpm", "router.worktree_lean_target"] {
            let (_, version) = TABLE.iter().find(|(k, _)| *k == key).unwrap_or_else(|| panic!("{key} is not in the pin table"));
            assert_eq!(*version, "0.2", "{key}");
            assert!(parse_version(version).unwrap() <= running(), "{key} needs a keel above this one");
        }
        let policy = "[router]\nworktree_pnpm = \"app\"\nworktree_lean_target = true\n";
        let (v, keys) = needed(policy, TABLE);
        assert_eq!(v, (0, 2));
        assert_eq!(keys, ["router.worktree_pnpm", "router.worktree_lean_target"]);
    }

    #[test]
    fn needed_follows_the_table() {
        assert_eq!(needed("code_paths = []\n", TABLE), (FLOOR, vec![]), "no [keel]: any keel");
        assert_eq!(needed("[keel]\nrequires = \"0.1\"\n", TABLE), ((0, 2), vec!["keel.requires".to_string()]));
        assert_eq!(needed("[keel]\n", TABLE), (FLOOR, vec![]), "a [keel] with no requires sets no key");
        let fake = [("keel.requires", "0.2"), ("review.wu", "0.5")];
        assert_eq!(needed("[review.wu]\nmax_rounds = 1\n", &fake), ((0, 5), vec!["review.wu".to_string()]));
        assert_eq!(needed("[review]\nmax_rounds = 1\n", &fake).0, FLOOR, "absent: 0.1");
        assert_eq!(needed("[review.wu]\n[keel]\nrequires = \"0.1\"\n", &fake).1, vec!["review.wu".to_string()], "only the keys at the top version");
        assert_eq!(needed("this is = not toml [", &fake), (FLOOR, vec![]));
    }

    const POLICY: &str = "code_paths = [\"src/\"]\n\n[keel]\nrequires = \"0.1\"  # kept\n\n[check]\nlint = \"true\"\n";

    #[test]
    fn raise_replaces_only_the_requires_line() {
        let r = raise(POLICY, TABLE).expect("0.1 is below 0.2");
        assert_eq!(r.text, POLICY.replace("\"0.1\"", "\"0.2\""));
        assert_eq!((r.from, r.to), ((0, 1), (0, 2)));
        assert_eq!(r.keys, vec!["keel.requires".to_string()]);
        assert!(r.line().contains("from \"0.1\" to \"0.2\""), "{}", r.line());
        let single = "[keel]\nrequires = '0.1'\n";
        assert_eq!(raise(single, TABLE).unwrap().text, "[keel]\nrequires = \"0.2\"\n");
        let no_newline = "[keel]\nrequires = \"0.1\"";
        assert_eq!(raise(no_newline, TABLE).unwrap().text, "[keel]\nrequires = \"0.2\"");
    }

    #[test]
    fn raise_never_lowers_and_ignores_the_running_version() {
        assert!(raise("[keel]\nrequires = \"0.2\"\n", TABLE).is_none(), "equal");
        assert!(raise("[keel]\nrequires = \"3.0\"\n", TABLE).is_none(), "above");
        let table = [("review.wu", "0.5")];
        assert!(raise("[keel]\nrequires = \"0.6\"\n[review.wu]\na = 1\n", &table).is_none(), "a pin of 0.6 stays whatever the running keel is");
        assert!(raise("[keel]\nrequires = \"0.4\"\n[review.wu]\na = 1\n", &table).is_some());
        assert!(raise("code_paths = []\n", TABLE).is_none(), "no [keel] and nothing needing one: no pin is written");
        assert!(raise("[keel]\nrequires = \"x\"\n", TABLE).is_none(), "a bad pin is the refusal's to name");
    }

    #[test]
    fn raise_inserts_a_missing_pin_before_the_first_table_with_top_keys_above() {
        let table = [("review.wu", "0.5")];
        let text = "code_paths = [\"src/\"]\nrule_bearing = []\n\n# the check\n[check]\nlint = \"true\"\n\n[review.wu]\nmax_rounds = 1\n";
        let r = raise(text, &table).unwrap();
        assert_eq!(r.text, "code_paths = [\"src/\"]\nrule_bearing = []\n\n# the check\n[keel]\nrequires = \"0.5\"\n\n[check]\nlint = \"true\"\n\n[review.wu]\nmax_rounds = 1\n");
        assert_eq!((r.from, r.to), ((0, 1), (0, 5)));
        let parsed: toml::Table = r.text.parse().unwrap();
        assert_eq!(keel_table(&parsed).unwrap()["requires"].as_str(), Some("0.5"));
        assert_eq!(parsed["code_paths"].as_array().unwrap().len(), 1, "a top-level key stays top-level");
        let only_top = raise("[review.wu]\nmax_rounds = 1", &table).unwrap().text;
        assert!(only_top.starts_with("[keel]\nrequires = \"0.5\"\n\n[review.wu]"), "{only_top}");
        let no_tables = "a = 1";
        let t = [("a", "0.5")];
        assert_eq!(raise(no_tables, &t).unwrap().text, "a = 1\n\n[keel]\nrequires = \"0.5\"\n");
        let bare = "[keel]\n[check]\nlint = \"true\"\n[review.wu]\nx = 1\n";
        assert_eq!(
            raise(bare, &table).unwrap().text,
            "[keel]\nrequires = \"0.5\"\n[check]\nlint = \"true\"\n[review.wu]\nx = 1\n",
            "an empty [keel] gets the line"
        );
    }

    #[test]
    fn raise_refuses_an_edit_it_cannot_make_in_place() {
        assert!(raise("keel.requires = \"0.1\"\n", TABLE).is_none(), "dotted key at the root");
        assert!(raise("keel = { requires = \"0.1\" }\n", TABLE).is_none(), "inline table");
    }

    #[test]
    fn a_pin_above_the_running_keel_refuses_and_names_both_versions_and_the_source() {
        let text = "[keel]\nrequires = \"99.0\"\n";
        let e = check_against(text, "at HEAD", (0, 2)).unwrap_err();
        assert!(e.contains("needs Keel 99.0 or newer") && e.contains("in .keel/config.toml at HEAD") && e.contains(env!("CARGO_PKG_VERSION")), "{e}");
        assert!(e.contains("\n  upgrade -> "), "{e}");
        assert!(check_against(text, "staged", (0, 2)).unwrap_err().contains("config.toml staged"));
        assert!(check_against(text, "in the folder", (0, 2)).unwrap_err().contains("config.toml in the folder"));
        assert!(check_against("[keel]\nrequires = \"0.2\"\n", "at HEAD", (0, 2)).is_ok(), "equal passes");
        assert!(check_against("[keel]\nrequires = \"0.1\"\n", "at HEAD", (0, 2)).is_ok(), "below passes");
        assert!(check_against("code_paths = []\n", "at HEAD", (0, 2)).is_ok(), "no pin passes");
    }

    #[test]
    fn a_bad_version_or_an_unknown_key_is_named() {
        let e = check("[keel]\nrequires = \"0.2.0\"\n", "at HEAD").unwrap_err();
        assert!(e.contains("requires = \"0.2.0\" is not a version like \"0.2\"") && e.contains("fix -> undo the commit"), "{e}");
        assert!(check("[keel]\nrequires = 2\n", "in the folder").unwrap_err().contains("requires = \"2\""));
        let e = check("[keel]\nfoo = 1\n", "staged").unwrap_err();
        assert!(e.contains("unknown key 'foo' in [keel] (known: requires)") && e.contains("fix -> correct .keel/config.toml"), "{e}");
        let folder = check("[keel]\nfoo = 1\n", "in the folder").unwrap_err();
        assert!(!folder.contains("fix ->"), "{folder}");
        assert!(check_against("[keel]\nrequires = \"99.0\"\nfoo = 1\n", "at HEAD", (0, 2)).unwrap_err().contains("needs Keel 99.0"), "the pin line wins");
    }

    #[test]
    fn the_pin_is_read_before_config_so_a_policy_a_config_cannot_parse_still_shows_it() {
        let text = "[keel]\nrequires = \"99.0\"\n[check]\nlint = [1, 2, 3]\ntest = {}\nfuture_key = 1\n";
        assert!(toml::from_str::<crate::Config>(text).is_err(), "the old Config cannot read it");
        let e = check(text, "at HEAD").unwrap_err();
        assert!(e.contains("needs Keel 99.0") && !e.contains("invalid type"), "{e}");
        assert!(check("not toml [", "at HEAD").is_ok(), "an unparsable file is Config's error to name");
    }

    #[test]
    fn a_staged_policy_is_refused_when_too_new_or_pinned_below_its_keys() {
        let too_new = staged_refusal_against("[keel]\nrequires = \"99.0\"\n", (0, 2), TABLE, false).unwrap();
        assert!(
            too_new.starts_with("keel: commit refused - the staged .keel/config.toml needs Keel 99.0 or newer") && too_new.contains("upgrade ->"),
            "{too_new}"
        );
        let low = staged_refusal_against(POLICY, (0, 2), TABLE, false).unwrap();
        assert!(low.contains("says [keel] requires = \"0.1\", but its keys need Keel 0.2 (keel.requires)") && low.contains("keel mr commit"), "{low}");
        assert!(staged_refusal_against("[keel]\nrequires = \"0.2\"\n", (0, 2), TABLE, false).is_none());
        assert!(staged_refusal_against("code_paths = []\n", (0, 2), TABLE, false).is_none(), "no [keel] stays unpinned");
        assert!(staged_refusal_against("[keel]\nfoo = 1\n", (0, 2), TABLE, false).unwrap().contains("unknown key 'foo'"));
        assert!(staged_refusal_against(POLICY, (0, 2), TABLE, true).is_none(), "keel mr commit raises a low pin, so it is not refused there");
        assert!(staged_refusal_against("[keel]\nrequires = \"99.0\"\n", (0, 2), TABLE, true).is_some(), "a pin above this keel is refused even there");
        let fake = [("review.wu", "0.5")];
        assert!(
            staged_refusal_against("[review.wu]\na = 1\n", (0, 5), &fake, false).unwrap().contains("keys need Keel 0.5 (review.wu)"),
            "no pin at all is below what the keys need"
        );
    }

    #[test]
    fn the_upgrade_line_follows_how_this_keel_was_installed() {
        let checkout = tempfile::TempDir::new().unwrap();
        let c = checkout.path();
        let app = Path::new("/Applications/Keel.app/Contents/Resources/keel/bin/keel");
        let l = upgrade_command(app, c, "aarch64");
        assert!(l.starts_with(&format!("upgrade -> cd '{}' && git pull --ff-only && cd app && pnpm install --frozen-lockfile && pnpm make && rm -rf '/Applications/Keel.app' && cp -R out/Keel-darwin-arm64/Keel.app '/Applications/'", c.display())), "{l}");
        assert!(l.ends_with(&format!("\n  quit Keel before you run it, then open Keel again; this keel was built from {}", c.display())), "{l}");
        assert!(upgrade_command(app, c, "x86_64").contains("out/Keel-darwin-x64/Keel.app"));
        let gone = upgrade_command(app, &c.join("missing"), "aarch64");
        assert!(
            gone.starts_with("upgrade -> build the new Keel.app from a Keel checkout as https://github.com/lesslucifer/Keel/blob/main/docs/install.html says"),
            "{gone}"
        );
        assert!(gone.contains("which is gone"), "{gone}");
        for other in ["/usr/local/bin/keel", "/Users/x/.cargo/bin/keel", "/Applications/Keel.app/Contents/MacOS/keel", "keel"] {
            let l = upgrade_command(Path::new(other), c, "aarch64");
            assert!(l.starts_with("upgrade -> cargo install --locked --force --git https://github.com/lesslucifer/Keel keel"), "{other}: {l}");
        }
        assert!(upgrade_command(app, c, "riscv64").starts_with("upgrade -> cargo install"), "an arch the app is not built for");
        let quoted = upgrade_command(Path::new("/A b/It's.app/Contents/Resources/keel/bin/keel"), c, "aarch64");
        assert!(quoted.contains("rm -rf '/A b/It'\\''s.app'") && quoted.contains("'/A b/'"), "{quoted}");
    }

    /// The upgrade line states nothing the app's build does not: the bundle is found by `bundle::app_bundle` (the folder
    /// `layout` names, `Contents/Resources/keel` in the app), the folder's name in the app is the build's `KEEL_RESOURCE`,
    /// the bundle's name is the packager's, and `pnpm make` is the app's own script.
    #[test]
    fn the_upgrade_line_names_what_the_app_build_names() {
        let app = |rel: &str| std::fs::read_to_string(Path::new(env!("CARGO_MANIFEST_DIR")).join("app").join(rel)).unwrap();
        assert!(app("src/build/keel-bundle.ts").contains("export const KEEL_RESOURCE = 'keel';"), "the folder's name in Resources");
        assert!(app("src/build/package-options.ts").contains("name: 'Keel',"), "the packager's bundle name");
        assert!(app("package.json").contains("\"make\": \"electron-forge make\""), "the app's make script");
        let exe = Path::new("/Applications/Keel.app/Contents/Resources/keel/bin/keel");
        assert_eq!(crate::bundle::app_bundle(exe), Some(PathBuf::from("/Applications/Keel.app")));
        let checkout = tempfile::TempDir::new().unwrap();
        assert!(upgrade_command(exe, checkout.path(), "aarch64").contains("pnpm make && rm -rf '/Applications/Keel.app'"));
    }

    /// The field names a `Deserialize` struct asks for, read off `deserialize_struct` (serde passes them) with no value built.
    fn fields_of<T: serde::de::DeserializeOwned>() -> Vec<&'static str> {
        use serde::de::{self, Visitor};
        #[derive(Debug)]
        struct Stop;
        impl std::fmt::Display for Stop {
            fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                f.write_str("stop")
            }
        }
        impl std::error::Error for Stop {}
        impl de::Error for Stop {
            fn custom<M: std::fmt::Display>(_: M) -> Self {
                Stop
            }
        }
        struct Probe<'a>(&'a mut Vec<&'static str>);
        impl<'de> de::Deserializer<'de> for Probe<'_> {
            type Error = Stop;
            fn deserialize_any<V: Visitor<'de>>(self, _: V) -> Result<V::Value, Stop> {
                Err(Stop)
            }
            fn deserialize_struct<V: Visitor<'de>>(self, _: &'static str, fields: &'static [&'static str], _: V) -> Result<V::Value, Stop> {
                self.0.extend(fields);
                Err(Stop)
            }
            serde::forward_to_deserialize_any! {
                bool i8 i16 i32 i64 i128 u8 u16 u32 u64 u128 f32 f64 char str string bytes byte_buf option unit unit_struct
                newtype_struct seq tuple tuple_struct map enum identifier ignored_any
            }
        }
        let mut out = Vec::new();
        let _ = T::deserialize(Probe(&mut out));
        out
    }

    fn launcher_script() -> String {
        std::fs::read_to_string(Path::new(env!("CARGO_MANIFEST_DIR")).join("scripts/router-worker.sh")).unwrap()
    }

    /// The policy keys the router launcher reads, from its three readers: `read_project` (`rt && k == "<key>"` in the `[router]`
    /// reader), `read_policy` (a `/^<key> = .../` line of its `[router]` block, and of its `[router.profile.<id>]` block after
    /// `pf != "" {`) and the `[push]` origin line of the push mode.
    fn launcher_policy_keys() -> Vec<String> {
        let script = launcher_script();
        let mut keys: Vec<String> =
            script.lines().filter_map(|l| l.trim().strip_prefix("rt && k == \"")).filter_map(|l| l.split('"').next()).map(|k| format!("router.{k}")).collect();
        let policy = script.split("\nread_policy() {").nth(1).and_then(|r| r.split("\n}\n").next()).expect("the launcher's read_policy was not found");
        let mut in_profile = false;
        for line in policy.lines().map(str::trim) {
            if line.starts_with("pf != \"\" {") {
                in_profile = true;
            } else if line.starts_with("!on { next }") {
                in_profile = false;
            }
            let Some(rest) = line.strip_prefix("if (").unwrap_or(line).strip_prefix("/^") else { continue };
            let key: String = rest.chars().take_while(|c| c.is_ascii_lowercase() || *c == '_').collect();
            if !key.is_empty() && rest[key.len()..].starts_with(" = ") {
                keys.push(format!("router.{}{key}", if in_profile { "profile." } else { "" }));
            }
        }
        assert!(script.lines().any(|l| l.contains("/^origin = \"")), "the launcher's [push] origin reader was not found");
        keys.push("push.origin".to_string());
        keys
    }

    /// Review round 1 (finding 7): no policy key is read by a keel without a decision about its pin. Every key `Config` and its
    /// sections ask for, and every key the launcher's three readers take (`launcher_policy_keys`), is either a key the first keel read (`SINCE_FLOOR`, a fixed list) or a
    /// row of `TABLE`; and every row of `TABLE` is a key something reads. A key added to `Config` or the launcher fails here until
    /// it has a row (the keel that introduced it) - an older keel would otherwise ignore it instead of refusing.
    #[test]
    fn every_key_the_policy_reads_is_in_the_pin_table_or_among_the_first_keel_s() {
        const SINCE_FLOOR: &[&str] = &[
            "code_paths",
            "rule_bearing",
            "infra_paths",
            "check",
            "branches",
            "docs",
            "tests",
            "mr",
            "keel",
            "check.lint",
            "check.test",
            "check.lint_budget",
            "check.stage",
            "check.stage.name",
            "check.stage.run",
            "check.stage.budget",
            "check.stage.paths",
            "branches.main",
            "branches.epic_prefix",
            "branches.wu_prefix",
            "docs.root",
            "docs.tiers",
            "docs.caps",
            "docs.tiers.T0",
            "docs.tiers.T1",
            "docs.tiers.T2",
            "docs.tiers.T3",
            "tests.adapter",
            "tests.pattern",
            "mr.tiers",
            "mr.report",
            "router.worker_model",
            "router.worker_default_effort",
            "router.planner_effort",
            "router.worker_efforts",
            "router.watchdog_model",
            "router.worker_permission_mode",
            "router.reuse_max_context_cold",
            "router.reuse_max_context_warm",
            "router.default_profile",
            "router.profile.instruction",
            "router.profile.settings",
            "router.profile.models",
            "router.profile.roles",
            "router.profile.efforts",
            "push.origin",
        ];
        let section = |prefix: &str, fields: Vec<&'static str>| {
            fields.into_iter().map(|f| if prefix.is_empty() { f.to_string() } else { format!("{prefix}.{f}") }).collect::<Vec<_>>()
        };
        let mut read: Vec<String> = [
            section("", fields_of::<crate::Config>()),
            section("keel", fields_of::<KeelCfg>()),
            section("check", fields_of::<crate::check::Check>()),
            section("check.stage", fields_of::<crate::check::StageCfg>()),
            section("branches", fields_of::<crate::Branches>()),
            section("docs", fields_of::<crate::Docs>()),
            section("docs.tiers", fields_of::<crate::Tiers>()),
            section("tests", fields_of::<crate::TestsCfg>()),
            section("mr", fields_of::<crate::MrCfg>()),
        ]
        .concat();
        assert!(
            read.iter().any(|k| k == "keel.requires") && read.iter().any(|k| k == "check.stage.paths") && read.iter().any(|k| k == "docs.tiers.T0"),
            "the probe found no fields: {read:?}"
        );
        let launcher = launcher_policy_keys();
        for key in ["router.worktree_pnpm", "router.watchdog_model", "router.default_profile", "router.profile.efforts", "push.origin"] {
            assert!(launcher.iter().any(|k| k == key), "the launcher's readers were not scraped for {key}: {launcher:?}");
        }
        read.extend(launcher.iter().cloned());
        let pinned: Vec<&str> = TABLE.iter().map(|(k, _)| *k).collect();
        for key in read.iter().map(String::as_str) {
            assert!(SINCE_FLOOR.contains(&key) || pinned.contains(&key), "{key} is read by a keel but has no row in pin::TABLE (and is not a first-keel key)");
        }
        for key in &pinned {
            assert!(read.iter().any(|k| k == key), "pin::TABLE names {key}, which nothing reads");
        }
        for key in SINCE_FLOOR {
            assert!(!pinned.contains(key), "{key} is both a first-keel key and a TABLE row");
        }
    }
}
