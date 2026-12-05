//! The router's items (E-APPHIST.W1, item/v2): `scripts/router-app.sh item put|del|note|worker <code>`, `note`, `show items`
//! and `sync begin|end`, run as the router runs them. The router writes a draft `.router/app/items/<code>.json`; put
//! writes the checked copy into `store.db`'s items table only when every field passes item/v2 and the store's items allow
//! it (docs/app-contract.html). Every case copies the shipped script into its own temp repo, with one linked worktree,
//! runs it as a process and reads the rows back with the sqlite3 CLI.
compiled!();
use std::path::{Path, PathBuf};
use tempfile::TempDir;

use crate::common;

fn root() -> &'static Path {
    Path::new(env!("CARGO_MANIFEST_DIR"))
}

/// item/v2's keys, as docs/app-contract.html's field table lists them.
const FIELDS: [&str; 13] = ["schema", "code", "type", "parent", "name", "description", "status", "badges", "links", "actions", "needs-user", "deps", "alert"];
/// The predefined kinds, the tones and the statuses, as the page lists them.
const KINDS: [&str; 10] = ["sign-off", "merge", "rule-commit", "push", "open", "answer", "terminal", "attach", "keel", "run"];
const TONES: [&str; 5] = ["neutral", "info", "good", "warn", "bad"];
const STATUSES: [&str; 12] =
    ["planning", "to-read", "approved", "building", "in-review", "to-sign", "merged", "waiting", "blocked", "failed", "done", "closed"];
const TIP: &str = "0123456789abcdef0123456789abcdef01234567";

/// A temp main checkout holding a copy of the shipped script, one linked worktree beside it.
struct Store {
    d: TempDir,
}

fn git(dir: &Path, path: &str, args: &[&str]) -> String {
    let o = common::cmd("git").args(args).current_dir(dir).env("PATH", path).envs(common::TESTER).output().unwrap();
    assert!(o.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&o.stderr));
    String::from_utf8(o.stdout).unwrap()
}

impl Store {
    fn new() -> Self {
        let d = TempDir::new().unwrap();
        let main = d.path().join("main");
        std::fs::create_dir_all(main.join("scripts")).unwrap();
        std::fs::copy(root().join("scripts/router-app.sh"), main.join("scripts/router-app.sh")).unwrap();
        common::git_shim(&d.path().join("shim"));
        let s = Store { d };
        let path = s.path();
        git(&main, &path, &["init", "-q", "-b", "main"]);
        // E-APPRUN.W2: main's committed run list, the shipped one, so a run action can name app-e2e.
        std::fs::create_dir_all(main.join(".keel")).unwrap();
        std::fs::write(main.join(".keel/runs.json"), std::fs::read(root().join(".keel/runs.json")).unwrap()).unwrap();
        git(&main, &path, &["add", ".keel/runs.json"]);
        git(&main, &path, &["commit", "-q", "-m", "init"]);
        git(&main, &path, &["worktree", "add", "-q", "-b", "wu/E-X/w1", "../wt"]);
        s
    }

    fn path(&self) -> String {
        common::path_with(self.d.path().join("shim"))
    }

    fn main(&self) -> PathBuf {
        self.d.path().join("main").canonicalize().unwrap()
    }

    fn dir(&self) -> PathBuf {
        self.main().join(".router/app")
    }

    fn db(&self) -> PathBuf {
        self.dir().join("store.db")
    }

    /// The paths git worktree list names: the main checkout, then the worktree.
    fn folders(&self) -> Vec<String> {
        git(&self.main(), &self.path(), &["worktree", "list", "--porcelain"]).lines().filter_map(|l| l.strip_prefix("worktree ")).map(String::from).collect()
    }

    fn run_at(&self, checkout: &Path, args: &[&str]) -> (Option<i32>, String) {
        let o = common::cmd("sh").arg(checkout.join("scripts/router-app.sh")).args(args).env("PATH", self.path()).current_dir(self.d.path()).output().unwrap();
        (o.status.code(), format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr)))
    }

    fn run(&self, args: &[&str]) -> (Option<i32>, String) {
        self.run_at(&self.main(), args)
    }

    fn ok(&self, args: &[&str]) -> String {
        let (code, out) = self.run(args);
        assert_eq!(code, Some(0), "{args:?}: {out}");
        assert!(out.starts_with("OK run="), "{args:?}: {out}");
        out
    }

    /// A refusal: exit 2, its words, and the store byte for byte as it was.
    fn refused(&self, args: &[&str]) -> String {
        let before = self.bytes();
        let (code, out) = self.run(args);
        assert_eq!(code, Some(2), "{args:?} was not refused: {out}");
        assert_eq!(self.bytes(), before, "{args:?} was refused but wrote: {out}");
        out
    }

    fn bytes(&self) -> Option<Vec<u8>> {
        std::fs::read(self.db()).ok()
    }

    fn draft_path(&self, code: &str) -> PathBuf {
        self.dir().join("items").join(format!("{code}.json"))
    }

    fn write_draft(&self, code: &str, body: &[u8]) {
        std::fs::create_dir_all(self.dir().join("items")).unwrap();
        let p = self.draft_path(code);
        let _ = std::fs::remove_file(&p);
        std::fs::write(p, body).unwrap();
    }

    fn draft(&self, item: &serde_json::Value) {
        self.write_draft(item["code"].as_str().unwrap(), item.to_string().as_bytes());
    }

    fn put(&self, item: &serde_json::Value) -> String {
        self.draft(item);
        self.ok(&["item", "put", item["code"].as_str().unwrap()])
    }

    fn put_refused(&self, item: &serde_json::Value) -> String {
        self.draft(item);
        self.refused(&["item", "put", item["code"].as_str().unwrap()])
    }

    fn note_path(&self, code: &str) -> PathBuf {
        self.dir().join("notes").join(format!("{code}.json"))
    }

    fn write_note(&self, code: &str, body: &[u8]) {
        std::fs::create_dir_all(self.dir().join("notes")).unwrap();
        let p = self.note_path(code);
        let _ = std::fs::remove_file(&p);
        std::fs::write(p, body).unwrap();
    }

    fn rows(&self, sql: &str) -> Vec<serde_json::Value> {
        common::sqlite_rows(&self.db(), sql)
    }

    /// Every change row's line, parsed, in order.
    fn lines(&self) -> Vec<serde_json::Value> {
        self.rows("SELECT line FROM changes ORDER BY seq").iter().map(|r| serde_json::from_str(r["line"].as_str().unwrap()).unwrap()).collect()
    }

    /// The router_state row: its n, run and seq, and the catching-up mark.
    fn state(&self) -> serde_json::Value {
        self.rows("SELECT seq, run, n, sync_since FROM router_state")[0].clone()
    }

    /// The codes on Items (removed_at empty), sorted.
    fn codes(&self) -> Vec<String> {
        if !self.db().exists() {
            return Vec::new();
        }
        self.rows("SELECT code FROM items WHERE removed_at IS NULL ORDER BY code").iter().map(|r| r["code"].as_str().unwrap().to_string()).collect()
    }

    /// An items row by code.
    fn row(&self, code: &str) -> serde_json::Value {
        let r = self.rows(&format!("SELECT * FROM items WHERE code = '{code}'"));
        assert_eq!(r.len(), 1, "{code}: {} rows", r.len());
        r[0].clone()
    }

    fn badges(&self, code: &str) -> Vec<serde_json::Value> {
        self.rows(&format!("SELECT text, tone FROM item_badges WHERE item_id = (SELECT id FROM items WHERE code = '{code}') ORDER BY pos"))
    }

    /// The item's changelog rows' `changes`, parsed, oldest first.
    fn changelog(&self, code: &str) -> Vec<serde_json::Value> {
        self.rows(&format!("SELECT changes FROM item_changelog WHERE item_id = (SELECT id FROM items WHERE code = '{code}') ORDER BY id"))
            .iter()
            .map(|r| serde_json::from_str(r["changes"].as_str().unwrap()).unwrap())
            .collect()
    }

    /// The item's history rows as (kind, by, text), oldest first.
    fn history(&self, code: &str) -> Vec<(String, String, String)> {
        self.rows(&format!("SELECT kind, by, text FROM item_history WHERE item_id = (SELECT id FROM items WHERE code = '{code}') ORDER BY id"))
            .iter()
            .map(|r| (r["kind"].as_str().unwrap().into(), r["by"].as_str().unwrap().into(), r["text"].as_str().unwrap().into()))
            .collect()
    }

    /// The item's ties as (worker, from_seq, to_seq), oldest first.
    fn ties(&self, code: &str) -> Vec<(String, i64, Option<i64>)> {
        self.rows(&format!("SELECT worker, from_seq, to_seq FROM item_workers WHERE item_id = (SELECT id FROM items WHERE code = '{code}') ORDER BY from_seq"))
            .iter()
            .map(|r| (r["worker"].as_str().unwrap().into(), r["from_seq"].as_i64().unwrap(), r["to_seq"].as_i64()))
            .collect()
    }

    /// `show items`: its lines, parsed.
    fn show(&self) -> Vec<serde_json::Value> {
        let (code, out) = self.run(&["show", "items"]);
        assert_eq!(code, Some(0), "{out}");
        out.lines().map(|l| serde_json::from_str(l).unwrap_or_else(|e| panic!("{e}: {l:?}"))).collect()
    }

    /// How many rows every table of the store holds (a refusal or a read adds none).
    fn counts(&self) -> Vec<(String, i64)> {
        ["changes", "runs", "items", "item_badges", "item_history", "item_changelog", "item_workers", "router_state"]
            .iter()
            .map(|t| (t.to_string(), self.rows(&format!("SELECT count(*) AS n FROM {t}"))[0]["n"].as_i64().unwrap()))
            .collect()
    }
}

/// The least item of a type: every required field, nothing optional.
fn item(code: &str, ty: &str, parent: Option<&str>) -> serde_json::Value {
    let mut v = serde_json::json!({
        "schema": "item/v2", "code": code, "type": ty, "name": "An item", "description": [], "status": "planning",
        "badges": [], "links": [], "actions": [], "needs-user": false
    });
    if let Some(p) = parent {
        v["parent"] = p.into();
    }
    v
}

fn epic(code: &str) -> serde_json::Value {
    item(code, "epic", None)
}

fn wu(code: &str, parent: &str) -> serde_json::Value {
    item(code, "wu", Some(parent))
}

fn notice(code: &str) -> serde_json::Value {
    item(code, "notice", None)
}

/// Every place an item has, every link kind, and the predefined kinds the first six slots hold: a wu under `e-x` that
/// depends on `e-x-w0`, with an alert.
fn rich(code: &str) -> serde_json::Value {
    serde_json::json!({
        "schema": "item/v2", "code": code, "type": "wu", "parent": "e-x", "name": "Plan to read: E-APPLIVE.W1",
        "description": ["The item format and its checked writer.", "Six open points on stated defaults."],
        "status": "to-read",
        "badges": [{"text": "W1", "tone": "info"}, {"text": "rule files", "tone": "bad"}],
        "links": [
            {"label": "Plan", "kind": "doc", "path": "docs/work/2026-11-30-e-applive-w1-plan.html", "tip": TIP},
            {"label": "Changes", "kind": "diff", "branch": "wu/E-APPLIVE/w1-items"},
            {"label": "Ticket", "kind": "web", "url": "https://example.com/a/b?c=d&e='f'#g"}
        ],
        "actions": [
            {"id": "sign", "label": "Sign off", "level": "predefined", "kind": "sign-off", "branch": "wu/E-APPLIVE/w1-items", "tip": TIP},
            {"id": "merge", "label": "Merge", "level": "predefined", "kind": "merge", "branch": "wu/E-APPLIVE/w1-items_task", "tip": TIP},
            {"id": "commit", "label": "Commit rule files", "level": "predefined", "kind": "rule-commit", "branch": "epic/E-APPLIVE"},
            {"id": "push", "label": "Push main", "level": "predefined", "kind": "push"},
            {"id": "open", "label": "Open the plan", "level": "predefined", "kind": "open", "link": {"kind": "doc", "path": "docs/work/x.html", "tip": TIP}},
            {"id": "answer", "label": "Answer", "level": "predefined", "kind": "answer", "prompt": "Approve the plan?", "choices": ["Approve", "Change"], "typed": true}
        ],
        "needs-user": true,
        "deps": ["e-x-w0"],
        "alert": {"headline": "A plan to read", "lines": ["E-APPLIVE.W1"]}
    })
}

/// The kinds `rich` has no slot for (terminal, attach, keel and run) and the free line, as notices.
fn others(folders: &[String]) -> Vec<serde_json::Value> {
    let mut terminal = notice("terminal-attach");
    terminal["actions"] = serde_json::json!([
        {"id": "terminal", "label": "Terminal", "level": "predefined", "kind": "terminal", "folder": folders[1]},
        {"id": "attach", "label": "Attach", "level": "predefined", "kind": "attach", "worker": "e-applive-w1"}
    ]);
    let mut commands = notice("keel-run");
    commands["actions"] = serde_json::json!([
        {"id": "check", "label": "Check the tip", "level": "predefined", "kind": "keel", "verb": "check", "branch": "wu/E-X/w1", "tip": TIP},
        {"id": "e2e", "label": "Run the app e2e", "level": "predefined", "kind": "run", "run": "app-e2e", "branch": "main", "tip": TIP}
    ]);
    let mut review = notice("needs-review");
    review["actions"] = serde_json::json!([{"id": "clean", "label": "Remove the scratch", "level": "needs-review", "line": "git clean -fdx target/applive", "folder": folders[0], "why": "It deletes files; read it first."}]);
    vec![terminal, commands, review]
}

/// Every (JSON pointer, value) in `v`, objects and arrays too, `v` itself first.
fn walk(v: &serde_json::Value, at: String, out: &mut Vec<(String, serde_json::Value)>) {
    out.push((at.clone(), v.clone()));
    match v {
        serde_json::Value::Object(m) => m.iter().for_each(|(k, x)| walk(x, format!("{at}/{k}"), out)),
        serde_json::Value::Array(a) => a.iter().enumerate().for_each(|(i, x)| walk(x, format!("{at}/{i}"), out)),
        _ => {}
    }
}

fn with(item: &serde_json::Value, ptr: &str, f: impl FnOnce(&mut serde_json::Value)) -> serde_json::Value {
    let mut v = item.clone();
    f(v.pointer_mut(ptr).unwrap_or_else(|| panic!("no {ptr}")));
    v
}

fn started() -> Store {
    let s = Store::new();
    s.ok(&["start", "r1"]);
    s
}

/// A started store holding the epic item `e-x` and its part `e-x-w0` (what `rich` leans on).
fn started_with_epic() -> Store {
    let s = started();
    s.put(&epic("e-x"));
    s.put(&wu("e-x-w0", "e-x"));
    s
}

#[test]
fn a_valid_item_of_each_type_is_stored_as_checked() {
    let s = started_with_epic();
    let f = s.folders();
    assert_eq!(f.len(), 2, "{f:?}");
    // epic top; wu and step under an epic item; notice anywhere (top, under a wu)
    let mut items = vec![rich("plan"), item("e-x-close", "step", Some("e-x")), item("note-under-wu", "notice", Some("plan"))];
    items.extend(others(&f));
    for it in &items {
        let out = s.put(it);
        let line = s.lines().pop().unwrap();
        assert_eq!(line.as_object().unwrap().keys().collect::<Vec<_>>(), ["run", "n", "at", "op", "id"], "{line}");
        assert_eq!((line["op"].as_str(), line["id"].as_str()), (Some("item"), it["code"].as_str()));
        assert_eq!(out.trim(), format!("OK run={} n={}", line["run"].as_str().unwrap(), line["n"]));
        let code = it["code"].as_str().unwrap();
        let r = s.row(code);
        let seq = s.rows("SELECT max(seq) AS m FROM changes")[0]["m"].clone();
        assert_eq!((&r["type"], &r["name"], &r["status"]), (&it["type"], &it["name"], &it["status"]));
        assert_eq!(r["needs_user"], i64::from(it["needs-user"].as_bool().unwrap()));
        assert_eq!(
            r["description"].as_str().unwrap(),
            it["description"].as_array().unwrap().iter().map(|l| l.as_str().unwrap()).collect::<Vec<_>>().join("\n")
        );
        for k in ["links", "actions"] {
            assert_eq!(serde_json::from_str::<serde_json::Value>(r[k].as_str().unwrap()).unwrap(), it[k], "{code}: {k}");
        }
        assert_eq!(serde_json::from_str::<serde_json::Value>(r["deps"].as_str().unwrap()).unwrap(), it.get("deps").cloned().unwrap_or(serde_json::json!([])));
        assert_eq!((&r["created_at"], &r["updated_at"]), (&line["at"], &line["at"]));
        assert_eq!((&r["created_seq"], &r["updated_seq"]), (&seq, &seq));
        assert_eq!(r["removed_at"], serde_json::Value::Null);
        assert_eq!(
            s.badges(code),
            it["badges"].as_array().unwrap().iter().map(|b| serde_json::json!({"text": b["text"], "tone": b["tone"]})).collect::<Vec<_>>()
        );
        // the changelog's first row: created, with the item as put
        let mut want = it.clone();
        want.as_object_mut().unwrap().remove("alert");
        assert_eq!(s.changelog(code), [serde_json::json!({"created": [null, want]})]);
        // the code column of the change row is the item's code
        assert_eq!(s.rows(&format!("SELECT code, key FROM changes WHERE seq = {seq}")), [serde_json::json!({"code": code, "key": null})]);
    }
    // parent_id and path: the line up, top first, by ids
    let id = |c: &str| s.row(c)["id"].as_i64().unwrap();
    let path = |c: &str| s.row(c)["path"].as_str().unwrap().to_string();
    assert_eq!((path("e-x"), s.row("e-x")["parent_id"].clone()), ("[]".to_string(), serde_json::Value::Null));
    assert_eq!((path("plan"), s.row("plan")["parent_id"].as_i64()), (format!("[{}]", id("e-x")), Some(id("e-x"))));
    assert_eq!(path("note-under-wu"), format!("[{},{}]", id("e-x"), id("plan")));
    assert_eq!(path("keel-run"), "[]");
    let mut want: Vec<String> =
        ["e-x", "e-x-w0", "plan", "e-x-close", "note-under-wu", "terminal-attach", "keel-run", "needs-review"].map(String::from).to_vec();
    want.sort();
    assert_eq!(s.codes(), want);
    // an alert is a history event, never on the item: one row of kind alert, by router, its text the alert as JSON
    assert_eq!(s.history("plan"), [("alert".to_string(), "router".to_string(), r#"{"headline":"A plan to read","lines":["E-APPLIVE.W1"]}"#.to_string())]);
    let cols: Vec<String> =
        s.rows("SELECT name FROM pragma_table_info('items') ORDER BY cid").iter().map(|r| r["name"].as_str().unwrap().to_string()).collect();
    assert!(!cols.iter().any(|c| c.contains("alert")), "the item has an alert column: {cols:?}");
    // creation order is the id order
    let ids: Vec<i64> = ["e-x", "e-x-w0", "plan", "e-x-close", "note-under-wu", "terminal-attach", "keel-run", "needs-review"].iter().map(|c| id(c)).collect();
    assert!(ids.windows(2).all(|w| w[0] < w[1]), "{ids:?}");
}

/// Invariants over every place of the valid items: a key dropped anywhere (but the optional ones and the code the draft is
/// named by), an unknown key added to any object, a list or a true/false of the wrong type, and each string in turn
/// emptied, made 1,001 characters long, given a newline or made a number - each one is refused and writes nothing. The
/// epic and the part the draft leans on are in the store, so only the broken place can refuse it. Eight threads, each
/// with its own draft name, share the work: a refusal takes no lock.
#[test]
fn every_broken_field_is_refused_and_writes_nothing() {
    let s = started_with_epic();
    let f = s.folders();
    let mut items = vec![rich("plan")];
    items.extend(others(&f));
    s.put(&items[0]);
    let mut broken: Vec<serde_json::Value> = Vec::new();
    for (n, it) in items.iter().enumerate() {
        let mut places = Vec::new();
        walk(it, String::new(), &mut places);
        for (i, (ptr, v)) in places.into_iter().enumerate() {
            if n > 0 && !ptr.starts_with("/actions") {
                continue;
            }
            match &v {
                serde_json::Value::Object(m) => {
                    broken.push(with(it, &ptr, |o| drop(o.as_object_mut().unwrap().insert("extra".into(), 1.into()))));
                    for k in m.keys().filter(|k| !(ptr.is_empty() && ["alert", "deps", "code"].contains(&k.as_str()))) {
                        broken.push(with(it, &ptr, |o| drop(o.as_object_mut().unwrap().remove(k))));
                    }
                }
                serde_json::Value::String(text) if ptr != "/code" => broken.push(with(it, &ptr, |x| {
                    *x = match i % 4 {
                        0 => "".into(),
                        1 => "a".repeat(1001).into(),
                        2 => format!("{text}\nmore").into(),
                        _ => 7.into(),
                    }
                })),
                serde_json::Value::Bool(_) | serde_json::Value::Array(_) => broken.push(with(it, &ptr, |x| *x = "x".into())),
                _ => {}
            }
        }
    }
    assert!(broken.len() > 150, "the sweep made only {} broken items", broken.len());
    let before = s.counts();
    std::thread::scope(|t| {
        for k in 0..8 {
            let (s, broken) = (&s, &broken);
            t.spawn(move || {
                for b in broken.iter().skip(k).step_by(8) {
                    s.put_refused(&with(b, "/code", |x| *x = format!("broken-{k}").into()));
                }
            });
        }
    });
    assert_eq!(s.counts(), before, "a broken item reached the store");
    assert_eq!(s.codes(), ["e-x", "e-x-w0", "plan"], "a broken item reached Items");
}

/// The n-th entry of a list, for a list one over its cap.
type Entry = dyn Fn(usize) -> serde_json::Value;

#[test]
fn each_list_one_over_its_cap_is_refused_and_at_its_cap_taken() {
    let s = started();
    let link = serde_json::json!({"label": "l", "kind": "diff", "branch": "epic/E-X"});
    let push = |i: usize| serde_json::json!({"id": format!("a{i}"), "label": "Push", "level": "predefined", "kind": "push"});
    let cases: Vec<(&str, Box<Entry>, usize)> = vec![
        ("/badges", Box::new(|i| serde_json::json!({"text": format!("b{i}"), "tone": "good"})), 8),
        ("/description", Box::new(|i| format!("line {i}").into()), 20),
        ("/links", Box::new(move |_| link.clone()), 8),
        ("/actions", Box::new(push), 6),
    ];
    for (ptr, make, cap) in cases {
        let at = |n: usize| with(&notice("capped"), ptr, |x| *x = (0..n).map(&make).collect::<Vec<_>>().into());
        s.put_refused(&at(cap + 1));
        s.put(&at(cap));
    }
    let answer = |n: usize| {
        let mut i = notice("answer");
        let choices: Vec<String> = (0..n).map(|c| format!("c{c}")).collect();
        i["actions"] =
            serde_json::json!([{"id": "a", "label": "A", "level": "predefined", "kind": "answer", "prompt": "?", "choices": choices, "typed": false}]);
        i
    };
    s.put_refused(&answer(5));
    s.put(&answer(4));
    s.put_refused(&answer(0));
    let mut with_alert = notice("alert");
    with_alert["alert"] = serde_json::json!({"headline": "h", "lines": ["l"]});
    let lines = |n: usize| with(&with_alert, "/alert/lines", |x| *x = (0..n).map(|i| format!("l{i}")).collect::<Vec<_>>().into());
    s.put_refused(&lines(3));
    s.put_refused(&lines(0));
    s.put(&lines(2));
    // badge texts are distinct
    let dup = with(&notice("dup"), "/badges", |b| *b = serde_json::json!([{"text": "a", "tone": "info"}, {"text": "a", "tone": "good"}]));
    assert!(s.put_refused(&dup).contains("texts distinct"));
}

#[test]
fn named_refusals_say_why() {
    let s = started_with_epic();
    let f = s.folders();
    let action = |a: serde_json::Value| {
        let mut i = notice("act");
        i["actions"] = serde_json::json!([a]);
        i
    };
    let normal = serde_json::json!({"id": "n", "label": "N", "level": "normal", "line": "ls", "folder": f[0], "why": "look"});
    let free = serde_json::json!({"id": "n", "label": "N", "level": "needs-review", "line": "ls", "folder": f[0], "why": "look"});
    let cases: Vec<(serde_json::Value, &str)> = vec![
        (action(with(&free, "", |a| drop(a.as_object_mut().unwrap().remove("level")))), "no level"),
        (action(with(&free, "/level", |l| *l = "safe".into())), "level must be predefined|normal|needs-review"),
        (
            action(serde_json::json!({"id": "p", "label": "P", "level": "predefined", "kind": "deploy"})),
            "a predefined kind must be one of sign-off|merge|rule-commit|push|open|answer|terminal|attach|keel|run",
        ),
        (action(serde_json::json!({"id": "p", "label": "P", "level": "predefined", "kind": "push", "line": "git push"})), "push takes nothing"),
        (
            action(with(&free, "", |a| drop(a.as_object_mut().unwrap().insert("kind".into(), "push".into())))),
            "a needs-review action is {id, label, level, line, folder, why, limit?}",
        ),
        (action(with(&free, "", |a| drop(a.as_object_mut().unwrap().remove("why")))), "a needs-review action is"),
        (action(normal.clone()), "a free line is always needs-review, never normal"),
        // E-APPRUN.W2 rule 2: the free line's own limit is whole minutes 1-240 when given
        (action(with(&free, "", |o| drop(o.as_object_mut().unwrap().insert("limit".into(), 0.into())))), "limit must be whole minutes 1-240"),
        (action(with(&free, "", |o| drop(o.as_object_mut().unwrap().insert("limit".into(), 241.into())))), "limit must be whole minutes 1-240"),
        (action(with(&free, "", |o| drop(o.as_object_mut().unwrap().insert("limit".into(), 1.5.into())))), "limit must be whole minutes 1-240"),
        (action(with(&free, "", |o| drop(o.as_object_mut().unwrap().insert("limit".into(), "30".into())))), "limit must be whole minutes 1-240"),
        (action(with(&free, "/line", |l| *l = "sh .router/briefs/x.md".into())), "the command is inline"),
        (action(with(&free, "/line", |l| *l = "bash app/x.sh".into())), "the command is inline"),
        (action(with(&free, "/line", |l| *l = "source env.sh".into())), "the command is inline"),
        (action(with(&free, "/line", |l| *l = ".router/briefs/x.md".into())), "the command is inline"),
        (action(with(&free, "/line", |l| *l = "git apply p.diff && sh .router/briefs/x.md".into())), "the command is inline"),
        (action(with(&free, "/folder", |x| *x = "/tmp".into())), "folder must be the main checkout or one of its worktrees"),
        (action(with(&free, "/folder", |x| *x = "main".into())), "folder must be"),
        (action(with(&free, "/folder", |x| *x = format!("{}/", f[0]).into())), "folder must be"),
        (
            action(serde_json::json!({"id": "a", "label": "A", "level": "predefined", "kind": "answer", "prompt": "?", "choices": [], "typed": false})),
            "answer takes",
        ),
        (
            action(serde_json::json!({"id": "s", "label": "S", "level": "predefined", "kind": "sign-off", "branch": "wu/E-X/w1_task", "tip": TIP})),
            "sign-off takes",
        ),
        (action(serde_json::json!({"id": "s", "label": "S", "level": "predefined", "kind": "merge", "branch": "main", "tip": TIP})), "merge takes"),
        (action(serde_json::json!({"id": "t", "label": "T", "level": "predefined", "kind": "terminal", "folder": "/tmp"})), "terminal takes"),
        (
            with(
                &notice("dup"),
                "/actions",
                |a| *a = serde_json::json!([{"id": "x", "label": "A", "level": "predefined", "kind": "push"}, {"id": "x", "label": "B", "level": "predefined", "kind": "push"}]),
            ),
            "action ids must be distinct",
        ),
        (with(&notice("badges"), "/badges", |t| *t = serde_json::json!([{"text": "a", "tone": "red"}])), "badges must be"),
        (with(&notice("status"), "/status", |t| *t = "ready".into()), "status must be one of planning|to-read|approved"),
        (with(&notice("status"), "/status", |t| *t = serde_json::json!({"word": "waiting", "tone": "neutral"})), "status must be one of"),
        (with(&notice("type"), "/type", |t| *t = "task".into()), "type must be epic|wu|step|notice"),
        (with(&notice("schema"), "/schema", |t| *t = "item/v1".into()), "schema must be \"item/v2\""),
        (with(&notice("needs"), "/needs-user", |t| *t = "yes".into()), "needs-user must be true or false"),
        (with(&notice("me"), "", |i| drop(i.as_object_mut().unwrap().insert("parent".into(), "me".into()))), "parent must be another item code"),
        (with(&notice("bigparent"), "", |i| drop(i.as_object_mut().unwrap().insert("parent".into(), "A".into()))), "parent must be another item code"),
        (with(&epic("child-epic"), "", |i| drop(i.as_object_mut().unwrap().insert("parent".into(), "e-x".into()))), "an epic has no parent"),
        (item("no-parent-wu", "wu", None), "a wu needs its epic item as parent"),
        (item("no-parent-step", "step", None), "a step needs its epic item as parent"),
        (
            with(&notice("deps-on-notice"), "", |i| drop(i.as_object_mut().unwrap().insert("deps".into(), serde_json::json!(["e-x-w0"])))),
            "deps are for a wu only",
        ),
        (
            with(&wu("self-dep", "e-x"), "", |i| drop(i.as_object_mut().unwrap().insert("deps".into(), serde_json::json!(["self-dep"])))),
            "deps must be 0-8 distinct item codes",
        ),
        (
            with(&wu("twice", "e-x"), "", |i| drop(i.as_object_mut().unwrap().insert("deps".into(), serde_json::json!(["e-x-w0", "e-x-w0"])))),
            "deps must be 0-8 distinct item codes",
        ),
        (
            with(&wu("bad-dep", "e-x"), "", |i| drop(i.as_object_mut().unwrap().insert("deps".into(), serde_json::json!(["Not A Code"])))),
            "deps must be 0-8 distinct item codes",
        ),
        (with(&notice("v1key"), "", |i| drop(i.as_object_mut().unwrap().insert("tags".into(), serde_json::json!([])))), "unknown key: tags"),
        (with(&notice("v1key"), "", |i| drop(i.as_object_mut().unwrap().insert("needs-you".into(), true.into()))), "unknown key: needs-you"),
        (with(&notice("nodesc"), "", |i| drop(i.as_object_mut().unwrap().remove("description"))), "missing: description"),
        (with(&notice("twentyone"), "/description", |d| *d = (0..21).map(|i| format!("l{i}")).collect::<Vec<_>>().into()), "description must be 0-20 lines"),
        (with(&notice("onestring"), "/description", |d| *d = "one text".into()), "description must be 0-20 lines"),
    ];
    for (it, why) in cases {
        let out = s.put_refused(&it);
        assert!(out.contains(why), "{it}: {out:?} does not say {why:?}");
    }
    // an item/v1 draft, whole, is refused naming item/v2
    let v1 = serde_json::json!({
        "schema": "item/v1", "id": "old", "title": "An item", "status": {"word": "waiting", "tone": "neutral"},
        "badges": [], "tags": [], "text": [], "links": [], "actions": [], "needs-you": false
    });
    s.write_draft("old", v1.to_string().as_bytes());
    let out = s.refused(&["item", "put", "old"]);
    assert!(out.contains("item/v2"), "a v1 draft is not refused naming item/v2: {out}");
    // the code is the file name
    s.write_draft("named", with(&notice("named"), "/code", |t| *t = "other".into()).to_string().as_bytes());
    assert!(s.refused(&["item", "put", "named"]).contains("code must be named, the file name"));
    let doc = |p: &str, tip: &str| with(&notice("doc"), "/links", |l| *l = serde_json::json!([{"label": "D", "kind": "doc", "path": p, "tip": tip}]));
    for (p, tip) in [
        ("docs/../x.html", TIP),
        ("docs/./x.html", TIP),
        ("docs//x.html", TIP),
        ("src/x.html", TIP),
        ("docs/x.md", TIP),
        ("/docs/x.html", TIP),
        ("docs/x.html", &TIP[..39]),
        ("docs/x.html", &TIP.to_uppercase()),
    ] {
        assert!(s.put_refused(&doc(p, tip)).contains("links must be"), "{p} {tip}");
    }
    s.put(&doc("docs/.archive/2026-11-30-x-result.html", TIP));
    let web = |u: &str| with(&notice("web"), "/links", |l| *l = serde_json::json!([{"label": "W", "kind": "web", "url": u}]));
    for u in ["javascript:alert(1)", "file:///etc/passwd", "https://a b", "ftp://example.com", "https://", "https://@evil", "http://x/\"y", "https://x/<y>"] {
        assert!(s.put_refused(&web(u)).contains("links must be"), "{u}");
    }
    s.put(&web("http://localhost:8080/a"));
    let diff = |b: &str| with(&notice("diff"), "/links", |l| *l = serde_json::json!([{"label": "D", "kind": "diff", "branch": b}]));
    for b in ["main", "wu/E-X", "wu/e-x/w1", "epic/E-X/more", "wu/E-X/w1_t_u", "refs/heads/epic/E-X"] {
        s.put_refused(&diff(b));
    }
    for (c, name) in [
        ("\t", "tab"),
        ("\u{1b}", "ESC"),
        ("\u{7f}", "DEL"),
        ("\u{85}", "U+0085"),
        ("\u{200b}", "U+200B"),
        ("\u{202e}", "U+202E"),
        ("\u{2066}", "U+2066"),
        ("\u{feff}", "U+FEFF"),
        ("\u{fffd}", "U+FFFD"),
        // review M1: every format character (Cf) and the blanks that draw as nothing
        ("\u{ad}", "U+00AD"),
        ("\u{34f}", "U+034F"),
        ("\u{61c}", "U+061C"),
        ("\u{115f}", "U+115F"),
        ("\u{1160}", "U+1160"),
        ("\u{180e}", "U+180E"),
        ("\u{3164}", "U+3164"),
        ("\u{fe00}", "U+FE00"),
        ("\u{fe0f}", "U+FE0F"),
        ("\u{ffa0}", "U+FFA0"),
        ("\u{e0001}", "U+E0001"),
        ("\u{e0041}", "U+E0041"),
        ("\u{e007f}", "U+E007F"),
        ("\u{e0100}", "U+E0100"),
    ] {
        let it = with(&notice("chars"), "/name", |t| *t = format!("Sign {c}off").into());
        assert!(s.put_refused(&it).contains("name must be"), "{name} passed");
        let mut line = notice("chars");
        line["actions"] = serde_json::json!([{"id": "n", "label": "N", "level": "needs-review", "line": format!("echo a{c}b"), "folder": f[0], "why": "w"}]);
        assert!(s.put_refused(&line).contains("line must be"), "{name} passed in a command line");
        let desc = with(&notice("chars"), "/description", |d| *d = serde_json::json!([format!("a{c}b")]));
        assert!(s.put_refused(&desc).contains("description must be"), "{name} passed in the description");
    }
    let mut bad_utf8 = notice("utf8").to_string().into_bytes();
    let at = bad_utf8.windows(6).position(|w| w == b"An ite").unwrap();
    bad_utf8[at] = 0xff;
    s.write_draft("utf8", &bad_utf8);
    assert!(s.refused(&["item", "put", "utf8"]).contains("name must be"));
    s.write_draft("anon", with(&notice("anon"), "", |i| drop(i.as_object_mut().unwrap().remove("code"))).to_string().as_bytes());
    assert!(s.refused(&["item", "put", "anon"]).contains("missing: code"));
    assert_eq!(s.codes(), ["doc", "e-x", "e-x-w0", "web"]);
}

/// E-APPRUN.W2 (rules 2, 7 and 8): the keel kind takes each of its three verbs, a branch git lists and a 40-hex tip,
/// with an optional limit of 1-240 minutes; the run kind takes an id in the .keel/runs.json committed on main (a work
/// branch's own list does not count) and a branch git lists; each refusal names why and writes nothing.
#[test]
fn the_keel_and_run_kinds_check_the_verb_the_branch_the_tip_the_limit_and_mains_list() {
    let s = started();
    let f = s.folders();
    git(&s.main(), &s.path(), &["branch", "epic/E-X"]);
    let branches = ["main", "wu/E-X/w1", "epic/E-X"];
    let ac = |a: serde_json::Value| {
        let mut i = notice("act");
        i["actions"] = serde_json::json!([a]);
        i
    };
    let keel = |verb: &str, branch: &str, extra: serde_json::Value| {
        let mut a = serde_json::json!({"id": "k", "label": "K", "level": "predefined", "kind": "keel", "verb": verb, "branch": branch, "tip": TIP});
        if let Some(o) = extra.as_object() {
            for (k, v) in o {
                a[k] = v.clone();
            }
        }
        ac(a)
    };
    let run = |id: &str, branch: &str, extra: serde_json::Value| {
        let mut a = serde_json::json!({"id": "r", "label": "R", "level": "predefined", "kind": "run", "run": id, "branch": branch, "tip": TIP});
        if let Some(o) = extra.as_object() {
            for (k, v) in o {
                a[k] = v.clone();
            }
        }
        ac(a)
    };
    // valid: each verb on each listed branch; a limit at both ends
    for (i, verb) in ["check", "preflight", "verify-dod"].iter().enumerate() {
        s.put(&with(&keel(verb, branches[i], serde_json::json!({})), "/code", |c| *c = format!("k{i}").into()));
    }
    for limit in [1, 240] {
        let mut it = keel("check", "main", serde_json::json!({"limit": limit}));
        it["code"] = format!("l{limit}").into();
        s.put(&it);
    }
    // valid runs: the shipped list's two entries, on the branches it allows
    s.put(&with(&run("app-e2e", "main", serde_json::json!({})), "/code", |c| *c = "r0".into()));
    s.put(&with(&run("app-install", "wu/E-X/w1", serde_json::json!({})), "/code", |c| *c = "r1".into()));
    // a run id only a work branch's list holds is not in main's list
    let wt = s.d.path().join("wt");
    let mut own: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(s.main().join(".keel/runs.json")).unwrap()).unwrap();
    own.as_array_mut().unwrap().push(serde_json::json!({
        "id": "branch-only", "label": "Only here", "argv": ["true"], "dir": "app", "worktrees": "any", "why": "A list the branch committed."
    }));
    std::fs::write(wt.join(".keel/runs.json"), own.to_string()).unwrap();
    git(&wt, &s.path(), &["add", ".keel/runs.json"]);
    git(&wt, &s.path(), &["commit", "-q", "-m", "a branch-only entry"]);
    assert!(s.put_refused(&run("branch-only", "wu/E-X/w1", serde_json::json!({}))).contains("run takes"));
    // refusals, each naming the kind and what it takes
    for (verb, branch, extra) in [
        ("build", "main", serde_json::json!({})),
        ("check", "epic/E-Y", serde_json::json!({})),
        ("check", "refs/heads/main", serde_json::json!({})),
        ("check", "main", serde_json::json!({"limit": 0})),
        ("check", "main", serde_json::json!({"limit": 241})),
        ("check", "main", serde_json::json!({"limit": 1.5})),
        ("check", "main", serde_json::json!({"limit": "30"})),
        ("check", "main", serde_json::json!({"extra": 1})),
    ] {
        let out = s.put_refused(&keel(verb, branch, extra));
        assert!(out.contains("keel takes"), "{verb} {branch}: {out}");
    }
    for (id, branch, extra) in [
        ("no-such-run", "main", serde_json::json!({})),
        ("Nope", "main", serde_json::json!({})),
        ("app-e2e", "epic/E-Y", serde_json::json!({})),
        ("app-e2e", "main", serde_json::json!({"limit": 30})),
        ("app-e2e", "main", serde_json::json!({"extra": 1})),
    ] {
        let out = s.put_refused(&run(id, branch, extra));
        assert!(out.contains("run takes"), "{id} {branch}: {out}");
    }
    // a 7-hex tip is refused for both kinds
    for kind in [&mut keel("check", "main", serde_json::json!({})), &mut run("app-e2e", "main", serde_json::json!({}))] {
        kind["actions"][0]["tip"] = "0123456".into();
        assert!(s.put_refused(kind).contains("takes"));
    }
    // a free line that reads .router/data as input passes; one that runs a file there does not
    let line = |l: &str| {
        let mut i = notice("free");
        i["actions"] = serde_json::json!([{"id": "f", "label": "F", "level": "needs-review", "line": l, "folder": f[0], "why": "w"}]);
        i
    };
    s.put(&line("git apply p.diff < .router/data/fix.patch"));
    assert!(s.put_refused(&line("sh .router/data/fix.sh")).contains("the command is inline"));
    // rule 2: the free line may carry its own limit, whole minutes 1-240
    let limited = |m: serde_json::Value| {
        let mut i = notice("lim");
        i["actions"] = serde_json::json!([{"id": "f", "label": "F", "level": "needs-review", "line": "ls", "folder": f[0], "why": "w", "limit": m}]);
        i
    };
    s.put(&limited(serde_json::json!(30)));
    assert!(s.put_refused(&limited(serde_json::json!(0))).contains("limit must be whole minutes 1-240"));
    assert!(s.put_refused(&limited(serde_json::json!(241))).contains("limit must be whole minutes 1-240"));
    // a list entry main commits in a broken form makes every run refused
    let s2 = started();
    std::fs::write(s2.main().join(".keel/runs.json"), r#"[{"id": "short", "label": "S"}]"#).unwrap();
    git(&s2.main(), &s2.path(), &["add", ".keel/runs.json"]);
    git(&s2.main(), &s2.path(), &["commit", "-q", "-m", "a broken entry"]);
    assert!(s2.put_refused(&run("short", "main", serde_json::json!({}))).contains("run takes"));
}

/// E-APPRUN.W2, extended by E-DESIGNSYS.W4: .keel/runs.json holds app-e2e, app-install and the two shots
/// entries, and every entry is one the script's own check takes.
#[test]
fn the_committed_runs_list_names_the_app_runs_and_the_shots_and_the_script_takes_it() {
    let v: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(root().join(".keel/runs.json")).unwrap()).unwrap();
    let arr = v.as_array().unwrap();
    let ids: Vec<&str> = arr.iter().map(|e| e["id"].as_str().unwrap()).collect();
    assert_eq!(ids, ["app-e2e", "app-install", "shots", "shots-selftest"], "{v}");
    assert_eq!(arr[0]["argv"], serde_json::json!(["pnpm", "e2e"]));
    assert_eq!(arr[0]["dir"], "app");
    assert_eq!(arr[0]["worktrees"], "app");
    assert_eq!(arr[1]["argv"], serde_json::json!(["pnpm", "install", "--frozen-lockfile"]));
    assert_eq!(arr[1]["dir"], "app");
    assert_eq!(arr[1]["worktrees"], "app");
    assert_eq!(arr[2]["argv"], serde_json::json!(["pnpm", "shots"]));
    assert_eq!(arr[2]["dir"], "app");
    assert_eq!(arr[2]["worktrees"], "app");
    assert_eq!(arr[2]["limit"], 15);
    assert_eq!(arr[3]["argv"], serde_json::json!(["node", "shots/run.ts", "--selftest"]));
    assert_eq!(arr[3]["dir"], "app");
    assert_eq!(arr[3]["worktrees"], "app");
    assert_eq!(arr[3]["limit"], 5);
    // the real script, whose main commits this very file, takes a run action for every entry
    let s = started();
    let actions: Vec<serde_json::Value> = ids
        .iter()
        .enumerate()
        .map(
            |(i, id)| serde_json::json!({"id": format!("r{i}"), "label": "Run", "level": "predefined", "kind": "run", "run": id, "branch": "main", "tip": TIP}),
        )
        .collect();
    let mut it = notice("act");
    it["actions"] = serde_json::json!(actions);
    s.put(&it);
}

/// The store's items judge a put: the parent must be on Items, a wu or step goes under an epic, a dep is a wu of the same
/// epic, and nothing makes a cycle or a fourth level. Each refusal is one line naming its rule and writes nothing.
#[test]
fn the_store_judges_the_parent_the_deps_and_the_levels() {
    let s = started_with_epic();
    let child = |code: &str, ty: &str, parent: &str| item(code, ty, Some(parent));
    // a parent comes first
    assert!(s.put_refused(&child("c1", "notice", "ghost")).contains("no item ghost on Items to be the parent"));
    // a wu or step goes under an epic item, never under another type
    s.put(&notice("n-top"));
    assert!(s.put_refused(&wu("w-under-notice", "n-top")).contains("goes under an epic item: n-top is a notice"));
    assert!(s.put_refused(&child("s-under-wu", "step", "e-x-w0")).contains("goes under an epic item: e-x-w0 is a wu"));
    // levels: epic > wu > notice; a notice under that notice is a fourth level
    s.put(&child("n-1", "notice", "e-x-w0"));
    assert!(s.put_refused(&child("n-2", "notice", "n-1")).contains("at most three levels"));
    // a cycle, and a re-parented root that pushes its grandchild to a fourth level
    s.put(&notice("a"));
    s.put(&child("b", "notice", "a"));
    s.put(&child("c", "notice", "b"));
    assert!(s.put_refused(&child("a", "notice", "c")).contains("would make a cycle"));
    assert!(s.put_refused(&child("a", "notice", "b")).contains("would make a cycle"));
    s.put(&notice("x"));
    assert!(s.put_refused(&child("a", "notice", "x")).contains("at most three levels"), "a re-parented root pushes its grandchild to a fourth level");
    // an item holding wu or step children stays an epic
    assert!(s.put_refused(&notice("e-x")).contains("holds wu or step items; its type must stay epic"));
    // an epic moved under nothing else; a wu cannot take another epic's part as a dep
    s.put(&epic("e-y"));
    s.put(&wu("e-y-w1", "e-y"));
    let with_deps =
        |code: &str, parent: &str, deps: serde_json::Value| with(&wu(code, parent), "", |i| drop(i.as_object_mut().unwrap().insert("deps".into(), deps)));
    assert!(s.put_refused(&with_deps("e-x-w2", "e-x", serde_json::json!(["e-y-w1"]))).contains("dep e-y-w1 must be a wu under the same epic item"));
    assert!(s.put_refused(&with_deps("e-x-w2", "e-x", serde_json::json!(["e-x"]))).contains("dep e-x must be a wu under the same epic item"));
    assert!(s.put_refused(&with_deps("e-x-w2", "e-x", serde_json::json!(["n-top"]))).contains("must be a wu under the same epic item"));
    assert!(s.put_refused(&with_deps("e-x-w2", "e-x", serde_json::json!(["nothing-here"]))).contains("dep nothing-here must be a wu under the same epic item"));
    s.put(&child("e-x-step", "step", "e-x"));
    assert!(s.put_refused(&with_deps("e-x-w2", "e-x", serde_json::json!(["e-x-step"]))).contains("must be a wu under the same epic item"));
    // eight deps are taken, nine refused
    for i in 0..9 {
        s.put(&wu(&format!("d{i}"), "e-x"));
    }
    let deps = |n: usize| serde_json::Value::from((0..n).map(|i| format!("d{i}")).collect::<Vec<_>>());
    assert!(s.put_refused(&with_deps("e-x-w2", "e-x", deps(9))).contains("deps must be 0-8"));
    s.put(&with_deps("e-x-w2", "e-x", deps(8)));
    assert_eq!(serde_json::from_str::<serde_json::Value>(s.row("e-x-w2")["deps"].as_str().unwrap()).unwrap(), deps(8));
    // a dep on a part that has left Items still names a part of that epic
    s.ok(&["item", "del", "d3"]);
    s.put(&with_deps("e-x-w3", "e-x", serde_json::json!(["d3", "d4"])));
    // a wu moved to another epic loses no row and keeps its code
    assert!(s.put_refused(&with_deps("e-x-w2", "e-y", deps(2))).contains("dep d0 must be a wu under the same epic item"));
    // the code message is kept for the owner
    assert!(s.put_refused(&notice("message")).contains("the item code message is kept for the owner's messages"));
    // del: refused while a child on Items names the item
    let out = s.refused(&["item", "del", "a"]);
    assert!(out.contains("a is the parent of b; del them first"), "{out}");
    s.ok(&["item", "del", "c"]);
    let line = s.lines().pop().unwrap();
    assert_eq!(line.as_object().unwrap().keys().collect::<Vec<_>>(), ["run", "n", "at", "op", "id"]);
    assert_eq!((line["op"].as_str(), line["id"].as_str()), (Some("item-del"), Some("c")));
    s.ok(&["item", "del", "b"]);
    s.ok(&["item", "del", "a"]);
}

/// A re-parented item's descendants get their new paths in the same step; the rows stay.
#[test]
fn a_reparented_item_rewrites_its_descendants_paths() {
    let s = started();
    let child = |code: &str, parent: &str| item(code, "notice", Some(parent));
    for it in [notice("t1"), notice("t2"), child("c", "t1"), child("g", "c")] {
        s.put(&it);
    }
    let id = |c: &str| s.row(c)["id"].as_i64().unwrap();
    let path = |c: &str| serde_json::from_str::<Vec<i64>>(s.row(c)["path"].as_str().unwrap()).unwrap();
    assert_eq!((path("c"), path("g")), (vec![id("t1")], vec![id("t1"), id("c")]));
    let n = s.rows("SELECT count(*) AS n FROM items")[0]["n"].clone();
    s.put(&child("c", "t2"));
    assert_eq!((path("c"), path("g")), (vec![id("t2")], vec![id("t2"), id("c")]), "the child's path was not rewritten with its parent's");
    assert_eq!(s.row("g")["parent_id"].as_i64(), Some(id("c")), "the grandchild's parent changed");
    assert_eq!(s.rows("SELECT count(*) AS n FROM items")[0]["n"], n);
    // c is now under t2: the changelog says so, and only for c
    assert_eq!(s.changelog("c").last().unwrap(), &serde_json::json!({"parent": ["t1", "t2"]}));
    assert_eq!(s.changelog("g").len(), 1, "a descendant's path is no change of its fields");
    // to the top: the path is empty
    let mut top = notice("c");
    top["name"] = "An item".into();
    s.put(&top);
    assert_eq!((path("c"), path("g")), (vec![], vec![id("c")]));
}

#[test]
fn only_the_fixed_statuses_are_taken_and_the_script_holds_the_pages_list() {
    let s = started();
    for st in STATUSES {
        let mut it = notice("st");
        it["status"] = st.into();
        s.put(&it);
        assert_eq!(s.row("st")["status"], st);
    }
    for st in ["ready", "Building", "to read", "to_read", "done ", "", "waiting-for-user", "open"] {
        let mut it = notice("st");
        it["status"] = st.into();
        assert!(s.put_refused(&it).contains("status must be one of"), "{st:?}");
    }
    let script = std::fs::read_to_string(root().join("scripts/router-app.sh")).unwrap();
    let at = script.find("def statuses: [").unwrap() + "def statuses: [".len();
    let list: Vec<&str> = script[at..at + script[at..].find(']').unwrap()].split(", ").map(|w| w.trim_matches('"')).collect();
    assert_eq!(list, STATUSES, "the script's status list");
}

#[test]
fn a_changed_put_writes_one_changelog_row_and_an_unchanged_put_none() {
    let s = started_with_epic();
    s.put(&rich("plan"));
    let first = s.row("plan");
    assert_eq!(s.changelog("plan").len(), 1);
    // unchanged: a change row, no changelog row, no new updated_at; the alert is an event, so it writes its history row again
    let rows_before = s.counts();
    let line_before = s.lines().len();
    s.put(&rich("plan"));
    assert_eq!(s.lines().len(), line_before + 1, "an unchanged put writes its change row");
    assert_eq!(s.changelog("plan").len(), 1, "an unchanged put wrote a changelog row");
    let again = s.row("plan");
    assert_eq!((&again["updated_at"], &again["updated_seq"]), (&first["updated_at"], &first["updated_seq"]), "an unchanged put moved updated_at");
    let now = s.counts();
    let diff: Vec<(String, i64)> = rows_before.iter().zip(&now).filter(|(a, b)| a.1 != b.1).map(|(_, b)| b.clone()).collect();
    assert_eq!(diff.iter().map(|(t, _)| t.as_str()).collect::<Vec<_>>(), ["changes", "item_history"], "{diff:?}");
    assert_eq!(s.history("plan").len(), 2, "each put's alert is one history row");
    // an order-only change of badges is no change
    let mut shuffled = rich("plan");
    shuffled["badges"].as_array_mut().unwrap().reverse();
    s.put(&shuffled);
    assert_eq!(s.changelog("plan").len(), 1, "an order-only put wrote a changelog row");
    // a change of three fields: one row, exactly them, [old, new] each
    let mut it = rich("plan");
    it["status"] = "building".into();
    it["needs-user"] = false.into();
    it["badges"] = serde_json::json!([{"text": "W1", "tone": "good"}]);
    it["description"] = serde_json::json!(["Now building."]);
    s.put(&it);
    let last = s.changelog("plan").pop().unwrap();
    assert_eq!(s.changelog("plan").len(), 2, "one row for one change");
    assert_eq!(
        last,
        serde_json::json!({
            "description": [rich("plan")["description"], ["Now building."]],
            "status": ["to-read", "building"],
            "badges": [rich("plan")["badges"], [{"text": "W1", "tone": "good"}]],
            "needs-user": [true, false],
        })
    );
    let seq = s.rows("SELECT max(seq) AS m FROM changes")[0]["m"].clone();
    let at = s.lines().pop().unwrap()["at"].clone();
    let r = s.row("plan");
    assert_eq!((&r["updated_at"], &r["updated_seq"], &r["created_at"], &r["created_seq"]), (&at, &seq, &first["created_at"], &first["created_seq"]));
    assert_eq!(s.badges("plan"), [serde_json::json!({"text": "W1", "tone": "good"})], "the badges were not replaced");
    assert_eq!(s.rows("SELECT seq FROM item_changelog ORDER BY id DESC LIMIT 1")[0]["seq"], seq, "the changelog row names the change that made it");
    // deps and parent changes
    let mut it2 = it.clone();
    it2["deps"] = serde_json::json!([]);
    s.put(&it2);
    assert_eq!(s.changelog("plan").pop().unwrap(), serde_json::json!({"deps": [["e-x-w0"], []]}));
    // an alert lands in history with its text and never on the item
    let mut al = it2.clone();
    al["alert"] = serde_json::json!({"headline": "Again", "lines": ["a", "b"]});
    let before = s.changelog("plan").len();
    s.put(&al);
    assert_eq!(s.changelog("plan").len(), before);
    assert_eq!(s.history("plan").pop().unwrap(), ("alert".to_string(), "router".to_string(), r#"{"headline":"Again","lines":["a","b"]}"#.to_string()));
}

#[test]
fn item_del_hides_the_item_keeps_every_row_and_a_put_brings_it_back() {
    let s = started_with_epic();
    s.put(&rich("plan"));
    let id = s.row("plan")["id"].clone();
    let counts = s.counts();
    s.ok(&["item", "del", "plan"]);
    let r = s.row("plan");
    assert_eq!(r["id"], id);
    let del_line = s.lines().pop().unwrap();
    assert_eq!(r["removed_at"], del_line["at"]);
    assert_eq!(s.codes(), ["e-x", "e-x-w0"]);
    assert!(s.show().iter().all(|i| i["code"] != "plan"), "show items prints a removed item");
    let after = s.counts();
    // one change row, one changelog row, router_state replaced: nothing else changed, nothing deleted
    for ((t, a), (_, b)) in counts.iter().zip(&after) {
        let grew = match t.as_str() {
            "changes" | "item_changelog" => 1,
            _ => 0,
        };
        assert_eq!(b - a, grew, "{t}: {a} -> {b}");
    }
    assert_eq!(s.changelog("plan").pop().unwrap(), serde_json::json!({"removed": [null, del_line["at"]]}));
    assert_eq!(s.badges("plan").len(), 2, "the badges of a removed item stay");
    // a del of an absent or an already removed code writes its change row only
    let c = s.counts();
    s.ok(&["item", "del", "plan"]);
    s.ok(&["item", "del", "never-was"]);
    let c2 = s.counts();
    for ((t, a), (_, b)) in c.iter().zip(&c2) {
        assert_eq!(b - a, if t == "changes" { 2 } else { 0 }, "{t}");
    }
    // a put of the code brings it back with its history: same id, removed_at cleared, one changelog row with restored
    s.put(&rich("plan"));
    let r = s.row("plan");
    assert_eq!((&r["id"], &r["removed_at"]), (&id, &serde_json::Value::Null));
    let put_at = s.lines().pop().unwrap()["at"].clone();
    assert_eq!(s.changelog("plan").pop().unwrap(), serde_json::json!({"restored": [null, put_at]}));
    assert_eq!(s.history("plan").len(), 2, "the history stayed through the removal");
    assert!(s.codes().contains(&"plan".to_string()));
    // a put that restores and changes says both in one row
    s.ok(&["item", "del", "plan"]);
    let mut it = rich("plan");
    it["status"] = "done".into();
    s.put(&it);
    let last = s.changelog("plan").pop().unwrap();
    assert_eq!(last.as_object().unwrap().keys().collect::<Vec<_>>(), ["restored", "status"], "{last}");
    // an item in the store cannot be re-created with another code's history: a code is unique for good
    assert_eq!(s.rows("SELECT count(*) AS n FROM items WHERE code = 'plan'")[0]["n"], 1);
}

#[test]
fn the_store_holds_at_most_one_hundred_items_on_items() {
    let s = started();
    let at = s.lines()[0]["at"].as_str().unwrap().to_string();
    // 99 notices seeded by SQL in place of 99 puts
    common::sqlite_exec(
        &s.db(),
        &format!(
            "WITH RECURSIVE c(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM c WHERE i < 98) \
             INSERT INTO items(code, type, path, name, description, status, needs_user, links, actions, deps, created_at, updated_at, created_seq, updated_seq) \
             SELECT 'i' || i, 'notice', '[]', 'An item', '', 'planning', 0, '[]', '[]', '[]', '{at}', '{at}', 1, 1 FROM c;"
        ),
    );
    assert_eq!(s.codes().len(), 99);
    s.put(&notice("full"));
    assert!(s.put_refused(&notice("over")).contains("Items holds 100 items"));
    let mut again = notice("i7");
    again["name"] = "Again".into();
    s.put(&again);
    assert_eq!(s.codes().len(), 100);
    s.ok(&["item", "del", "i7"]);
    s.put(&notice("over"));
    // a removed item cannot be brought back onto a full Items
    assert!(s.put_refused(&again).contains("Items holds 100 items"));
    assert_eq!(s.codes().len(), 100);
}

#[test]
fn start_keeps_the_items_and_marks_the_store_catching_up_until_sync_end() {
    let s = started_with_epic();
    let first = s.state();
    assert_eq!(first["sync_since"], s.lines()[0]["at"], "a new run is catching up");
    s.put(&rich("a"));
    s.put(&notice("b"));
    s.ok(&["item", "del", "b"]);
    s.ok(&["stage", "E-X.W1", "building"]);
    s.ok(&["set", "worker/w1", "1"]);
    s.ok(&["del", "worker/w1"]);
    s.ok(&["alert", r#"{"headline":"h","lines":["l"]}"#]);
    let kept = s.state();
    assert_eq!(kept["sync_since"], first["sync_since"], "a verb dropped the catching-up mark");
    assert_eq!(s.codes(), ["a", "e-x", "e-x-w0"]);

    s.ok(&["sync", "end"]);
    let line = s.lines().pop().unwrap();
    assert_eq!(line.as_object().unwrap().keys().collect::<Vec<_>>(), ["run", "n", "at", "op", "value"]);
    assert_eq!((line["op"].as_str(), line["value"].as_str()), (Some("sync"), Some("end")));
    assert_eq!(s.state()["sync_since"], serde_json::Value::Null, "sync end left the mark");
    s.ok(&["sync", "end"]);
    assert_eq!(s.state()["sync_since"], serde_json::Value::Null);
    s.ok(&["sync", "begin"]);
    let begun = s.state();
    assert_eq!(begun["sync_since"], s.lines().pop().unwrap()["at"]);
    s.ok(&["stage", "E-X.W1", "in-review"]);
    assert_eq!(s.state()["sync_since"], begun["sync_since"]);

    let rows = s.rows("SELECT * FROM items ORDER BY id");
    s.ok(&["start", "r1"]);
    let again = s.state();
    assert_eq!(s.codes(), ["a", "e-x", "e-x-w0"], "start dropped the items");
    assert_eq!(s.rows("SELECT * FROM items ORDER BY id"), rows, "start changed an item");
    assert_eq!(again["sync_since"], s.lines().pop().unwrap()["at"]);
    assert_eq!(again["n"], 1);
    for args in [
        &["sync"][..],
        &["sync", "start"],
        &["sync", "begin", "x"],
        &["sync", "END"],
        &["item", "put"],
        &["item", "get", "a"],
        &["item", "put", "A"],
        &["item", "put", "a", "b"],
    ] {
        s.refused(args);
    }
}

#[test]
fn a_cold_reader_finds_every_live_item_in_the_store_alone() {
    let s = started_with_epic();
    let mut live: Vec<String> = vec!["e-x".into(), "e-x-w0".into()];
    for (i, step) in ["put a", "put b", "put c", "del b", "start", "put d", "del a", "put b", "start", "sync end", "put e"].iter().enumerate() {
        let words: Vec<&str> = step.split(' ').collect();
        match words[0] {
            "put" => {
                s.put(&with(&notice(words[1]), "/name", |t| *t = format!("step {i}").into()));
                if !live.contains(&words[1].to_string()) {
                    live.push(words[1].into());
                }
            }
            "del" => {
                s.ok(&["item", "del", words[1]]);
                live.retain(|x| x != words[1]);
            }
            "start" => drop(s.ok(&["start", "r1"])),
            _ => drop(s.ok(&words)),
        }
        live.sort();
        assert_eq!(s.codes(), live, "after {step}");
        let shown: Vec<String> = {
            let mut v: Vec<String> = s.show().iter().map(|i| i["code"].as_str().unwrap().to_string()).collect();
            v.sort();
            v
        };
        assert_eq!(shown, live, "show items after {step}");
    }
}

#[test]
fn the_store_keeps_what_was_checked_whatever_the_draft_becomes() {
    let s = started();
    let it = notice("a");
    s.put(&it);
    s.write_draft("a", b"{\"schema\": \"not checked\"}");
    s.ok(&["sync", "end"]);
    assert_eq!(s.changelog("a"), [serde_json::json!({"created": [null, it]})]);
    assert_eq!(std::fs::read_to_string(s.draft_path("a")).unwrap(), "{\"schema\": \"not checked\"}", "the script touched the draft");
}

#[test]
fn the_draft_file_must_be_one_small_regular_file_of_one_json_object() {
    let s = started();
    assert!(s.refused(&["item", "put", "none"]).contains("no draft at"));
    for (body, why) in
        [(&b""[..], "not one JSON value"), (b"{} {}", "not one JSON value"), (b"[1]", "not one JSON object"), (b"{\"schema\":", "not one JSON value")]
    {
        s.write_draft("bad", body);
        let out = s.refused(&["item", "put", "bad"]);
        assert!(out.contains(why), "{body:?}: {out}");
    }
    std::fs::remove_file(s.draft_path("bad")).unwrap();
    std::fs::create_dir(s.draft_path("bad")).unwrap();
    assert!(s.refused(&["item", "put", "bad"]).contains("not a regular file"));

    let it = notice("sized").to_string();
    let exact = format!("{it}{}", " ".repeat(8192 - it.len()));
    s.write_draft("sized", exact.as_bytes());
    s.ok(&["item", "put", "sized"]);
    s.write_draft("sized", format!("{exact} ").as_bytes());
    assert!(s.refused(&["item", "put", "sized"]).contains("the cap is 8192"));

    let elsewhere = s.d.path().join("elsewhere.json");
    std::fs::write(&elsewhere, notice("linked").to_string()).unwrap();
    std::os::unix::fs::symlink(&elsewhere, s.draft_path("linked")).unwrap();
    assert!(s.refused(&["item", "put", "linked"]).contains("is a symlink"));
    std::fs::remove_file(s.draft_path("linked")).unwrap();
    std::fs::hard_link(&elsewhere, s.draft_path("linked")).unwrap();
    assert!(s.refused(&["item", "put", "linked"]).contains("more than one link"));

    let other = s.d.path().join("other-items");
    std::fs::create_dir(&other).unwrap();
    std::fs::write(other.join("moved.json"), notice("moved").to_string()).unwrap();
    std::fs::rename(s.dir().join("items"), s.d.path().join("items-was")).unwrap();
    std::os::unix::fs::symlink(&other, s.dir().join("items")).unwrap();
    assert!(s.refused(&["item", "put", "moved"]).contains("is a symlink"));
    assert_eq!(s.codes(), ["sized"]);
}

#[test]
fn a_worktree_copy_writes_the_main_checkouts_store() {
    let s = started();
    let wt = PathBuf::from(&s.folders()[1]);
    std::fs::create_dir_all(wt.join("scripts")).unwrap();
    std::fs::copy(root().join("scripts/router-app.sh"), wt.join("scripts/router-app.sh")).unwrap();
    s.draft(&notice("from-wt"));
    let (code, out) = s.run_at(&wt, &["item", "put", "from-wt"]);
    assert_eq!(code, Some(0), "{out}");
    assert_eq!(s.codes(), ["from-wt"]);
    assert!(!wt.join(".router").exists(), "the worktree copy wrote beside itself");
}

/// item note: the router's note draft `.router/app/notes/<code>.json`, opened as item put opens its own, becomes one
/// history row of kind note by router, with one change row; a bad draft or a code not in the store is refused.
#[test]
fn item_note_writes_one_history_row_by_router_from_its_draft() {
    let s = started_with_epic();
    s.put(&wu("e-x-w1", "e-x"));
    let note = |t: &str| serde_json::json!({"schema": "note/v1", "text": t}).to_string();
    let text = "Build started on the signed plan: it's \"ready\" \\ 100% \u{1f600}";
    s.write_note("e-x-w1", note(text).as_bytes());
    let out = s.ok(&["item", "note", "e-x-w1"]);
    let line = s.lines().pop().unwrap();
    assert_eq!(out.trim(), format!("OK run={} n={}", line["run"].as_str().unwrap(), line["n"]));
    assert_eq!(line.as_object().unwrap().keys().collect::<Vec<_>>(), ["run", "n", "at", "op", "id", "value"], "{line}");
    assert_eq!((line["op"].as_str(), line["id"].as_str(), &line["value"]), (Some("item-note"), Some("e-x-w1"), &serde_json::json!({"by": "router"})));
    assert_eq!(s.history("e-x-w1"), [("note".to_string(), "router".to_string(), text.to_string())]);
    let h = s.rows("SELECT seq, at FROM item_history ORDER BY id DESC LIMIT 1")[0].clone();
    let c = s.rows("SELECT seq, at, code FROM changes ORDER BY seq DESC LIMIT 1")[0].clone();
    assert_eq!((&h["seq"], &h["at"], &c["code"]), (&c["seq"], &c["at"], &serde_json::json!("e-x-w1")));
    // the item itself is untouched: a note is no change of its fields
    assert_eq!(s.changelog("e-x-w1").len(), 1);
    assert_eq!(s.row("e-x-w1")["updated_seq"], s.row("e-x-w1")["created_seq"]);
    // the draft is left as it was; a second note is a second row
    assert_eq!(std::fs::read_to_string(s.note_path("e-x-w1")).unwrap(), note(text));
    s.ok(&["item", "note", "e-x-w1"]);
    assert_eq!(s.history("e-x-w1").len(), 2);

    // a bad draft: nothing written
    let long = "n".repeat(401);
    let ok400 = "n".repeat(400);
    for (body, why) in [
        (String::new(), "not one JSON value"),
        ("[1]".to_string(), "not one JSON object"),
        (r#"{"schema":"note/v2","text":"x"}"#.to_string(), "schema must be \"note/v1\""),
        (r#"{"schema":"note/v1"}"#.to_string(), "missing: text"),
        (r#"{"schema":"note/v1","text":"x","by":"worker"}"#.to_string(), "unknown key: by"),
        (note(""), "text must be 1-400 visible characters"),
        (note(&long), "text must be 1-400 visible characters"),
        (note("two\nlines"), "text must be 1-400 visible characters"),
        (note("bell\u{7}"), "text must be 1-400 visible characters"),
        (note("zero\u{200b}width"), "text must be 1-400 visible characters"),
        (r#"{"schema":"note/v1","text":5}"#.to_string(), "text must be"),
        (format!("{}{}", note("x"), " ".repeat(2049)), "the cap is 2048"),
    ] {
        s.write_note("e-x-w1", body.as_bytes());
        let out = s.refused(&["item", "note", "e-x-w1"]);
        assert!(out.contains(why), "{body:?}: {out}");
    }
    s.write_note("e-x-w1", note(&ok400).as_bytes());
    s.ok(&["item", "note", "e-x-w1"]);
    // the draft's size cap is 2,048 bytes of the file
    let body = note("x");
    s.write_note("e-x-w1", format!("{body}{}", " ".repeat(2048 - body.len())).as_bytes());
    s.ok(&["item", "note", "e-x-w1"]);
    s.write_note("e-x-w1", format!("{body}{}", " ".repeat(2049 - body.len())).as_bytes());
    assert!(s.refused(&["item", "note", "e-x-w1"]).contains("the cap is 2048"));
    // a code not in the store: refused; no draft: refused
    s.write_note("ghost", note("x").as_bytes());
    assert!(s.refused(&["item", "note", "ghost"]).contains("no item ghost in the store"));
    assert!(s.refused(&["item", "note", "no-draft"]).contains("no draft at"));
    // links and folders: opened as item put opens a draft
    let elsewhere = s.d.path().join("elsewhere.json");
    std::fs::write(&elsewhere, note("x")).unwrap();
    std::os::unix::fs::symlink(&elsewhere, s.note_path("linked")).unwrap();
    assert!(s.refused(&["item", "note", "linked"]).contains("is a symlink"));
    std::fs::remove_file(s.note_path("linked")).unwrap();
    std::fs::hard_link(&elsewhere, s.note_path("linked")).unwrap();
    assert!(s.refused(&["item", "note", "linked"]).contains("more than one link"));
    std::fs::remove_file(s.note_path("linked")).unwrap();
    std::fs::create_dir(s.note_path("linked")).unwrap();
    assert!(s.refused(&["item", "note", "linked"]).contains("not a regular file"));
    let other = s.d.path().join("other-notes");
    std::fs::create_dir(&other).unwrap();
    std::fs::write(other.join("e-x-w1.json"), note("x")).unwrap();
    std::fs::rename(s.dir().join("notes"), s.d.path().join("notes-was")).unwrap();
    std::os::unix::fs::symlink(&other, s.dir().join("notes")).unwrap();
    assert!(s.refused(&["item", "note", "e-x-w1"]).contains("is a symlink"));
}

/// note <code> <by> <text>, as the watchdog runs it: one history row of kind note by watchdog or worker:<name>; a code not
/// in the store is refused; the text takes quotes, backslashes and any visible character through SQL whole.
#[test]
fn note_as_the_watchdog_runs_it_writes_one_history_row() {
    let s = started_with_epic();
    s.put(&wu("e-x-w1", "e-x"));
    for (by, text) in [
        ("watchdog", "w1: busy · wu/E-X/w1 · it's a \"commit\" \\ 100%"),
        ("worker:e-x-w1", "e-x-w1: idle · w · last commit \u{1f600} e\u{301}; DROP TABLE items; --"),
        ("worker:a", "x"),
    ] {
        let out = s.ok(&["note", "e-x-w1", by, text]);
        let line = s.lines().pop().unwrap();
        assert_eq!(out.trim(), format!("OK run={} n={}", line["run"].as_str().unwrap(), line["n"]));
        assert_eq!(line.as_object().unwrap().keys().collect::<Vec<_>>(), ["run", "n", "at", "op", "id", "value"], "{line}");
        assert_eq!((line["op"].as_str(), line["id"].as_str(), &line["value"]), (Some("note"), Some("e-x-w1"), &serde_json::json!({"by": by})));
        assert!(text.len() < 8 || !line.to_string().contains(text), "the note's text is in the change line");
        assert_eq!(s.history("e-x-w1").pop().unwrap(), ("note".to_string(), by.to_string(), text.to_string()));
        assert_eq!(s.rows("SELECT code, key FROM changes ORDER BY seq DESC LIMIT 1")[0], serde_json::json!({"code": "e-x-w1", "key": null}));
    }
    assert_eq!(s.history("e-x-w1").len(), 3);
    assert_eq!(s.rows("SELECT count(*) AS n FROM items")[0]["n"], 3, "an injected statement ran");
    // a code not in the store: refused; a removed item is still in the store
    let out = s.refused(&["note", "ghost", "watchdog", "x"]);
    assert!(out.contains("no item ghost in the store"), "{out}");
    s.ok(&["item", "del", "e-x-w1"]);
    s.ok(&["note", "e-x-w1", "watchdog", "after the removal"]);
    assert_eq!(s.history("e-x-w1").len(), 4);
}

/// item worker <code> <worker-name>: opens an item_workers tie and ends that worker's previous open tie; del of the
/// worker's line (worker/<name>) ends its open tie, a report key or a set does not; an item not in the store is refused.
#[test]
fn item_worker_ties_a_worker_and_ends_its_previous_tie() {
    let s = started_with_epic();
    s.put(&wu("e-x-w1", "e-x"));
    s.put(&wu("e-x-w2", "e-x"));
    let out = s.ok(&["item", "worker", "e-x-w1", "w1"]);
    let l1 = s.lines().pop().unwrap();
    assert_eq!(out.trim(), format!("OK run={} n={}", l1["run"].as_str().unwrap(), l1["n"]));
    assert_eq!(l1.as_object().unwrap().keys().collect::<Vec<_>>(), ["run", "n", "at", "op", "id", "value"], "{l1}");
    assert_eq!((l1["op"].as_str(), l1["id"].as_str(), l1["value"].as_str()), (Some("item-worker"), Some("e-x-w1"), Some("w1")));
    let seq = |s: &Store| s.rows("SELECT max(seq) AS m FROM changes")[0]["m"].as_i64().unwrap();
    let s1 = seq(&s);
    assert_eq!(s.ties("e-x-w1"), [("w1".to_string(), s1, None)]);
    // another worker on the same item: both open
    s.ok(&["item", "worker", "e-x-w1", "w2"]);
    let s2 = seq(&s);
    assert_eq!(s.ties("e-x-w1"), [("w1".to_string(), s1, None), ("w2".to_string(), s2, None)]);
    // w1 moves to another item: its previous tie ends at that change, and a new one opens
    s.ok(&["item", "worker", "e-x-w2", "w1"]);
    let s3 = seq(&s);
    assert_eq!(s.ties("e-x-w1"), [("w1".to_string(), s1, Some(s3)), ("w2".to_string(), s2, None)]);
    assert_eq!(s.ties("e-x-w2"), [("w1".to_string(), s3, None)]);
    // the same worker on the same item again: the old tie ends, a new one opens
    s.ok(&["item", "worker", "e-x-w2", "w1"]);
    let s4 = seq(&s);
    assert_eq!(s.ties("e-x-w2"), [("w1".to_string(), s3, Some(s4)), ("w1".to_string(), s4, None)]);
    // a set of the worker's line or a report ends nothing
    s.ok(&["set", "worker/w1", r#"{"state":"busy"}"#]);
    s.ok(&["set", "worker/w1/report", r#""done""#]);
    s.ok(&["del", "worker/w1/report"]);
    assert_eq!(s.ties("e-x-w2").last().unwrap().2, None);
    // del of the line ends its open tie, once; another worker's tie stays
    s.ok(&["del", "worker/w1"]);
    let s5 = seq(&s);
    assert_eq!(s.ties("e-x-w2"), [("w1".to_string(), s3, Some(s4)), ("w1".to_string(), s4, Some(s5))]);
    assert_eq!(s.ties("e-x-w1")[1], ("w2".to_string(), s2, None));
    s.ok(&["del", "worker/w1"]);
    assert_eq!(s.ties("e-x-w2").last().unwrap().2, Some(s5), "a second del ended the tie again");
    // an item not in the store is refused; one removed is still tied
    let out = s.refused(&["item", "worker", "ghost", "w1"]);
    assert!(out.contains("no item ghost in the store"), "{out}");
    s.ok(&["item", "del", "e-x-w2"]);
    s.ok(&["item", "worker", "e-x-w2", "w3"]);
    assert_eq!(s.ties("e-x-w2").last().unwrap().0, "w3");
    // no tie row is ever deleted
    assert_eq!(s.rows("SELECT count(*) AS n FROM item_workers")[0]["n"], 5);
}

/// show items: one compact JSON line per item on Items (its item/v2 body with id, created_at and updated_at), in creation
/// order; read-only, no lock; nothing on an empty or missing store, no file made, the store's bytes and mtime unchanged.
#[test]
fn show_items_prints_the_items_on_items_and_changes_nothing() {
    let s = Store::new();
    // no store at all: nothing printed, exit 0, no file or folder made
    let o = s.run(&["show", "items"]);
    assert_eq!(o, (Some(0), String::new()));
    assert!(!s.main().join(".router").exists(), "show items made the app folder");
    s.ok(&["start", "r1"]);
    // a run, no item yet
    assert_eq!(s.run(&["show", "items"]), (Some(0), String::new()));
    s.put(&epic("e-x"));
    s.put(&wu("e-x-w0", "e-x"));
    s.put(&rich("plan"));
    let mut b = notice("b-note");
    b["description"] = serde_json::json!(["one", "two"]);
    s.put(&b);
    s.put(&notice("gone"));
    s.ok(&["item", "del", "gone"]);
    let (bytes, mtime) = (s.bytes(), std::fs::metadata(s.db()).unwrap().modified().unwrap());
    let names = std::fs::read_dir(s.dir()).unwrap().count();
    let (code, out) = s.run(&["show", "items"]);
    assert_eq!(code, Some(0), "{out}");
    let lines: Vec<&str> = out.lines().collect();
    assert_eq!(lines.len(), 4, "{out}");
    let shown: Vec<serde_json::Value> = lines.iter().map(|l| serde_json::from_str(l).unwrap()).collect();
    assert_eq!(shown.iter().map(|i| i["code"].as_str().unwrap()).collect::<Vec<_>>(), ["e-x", "e-x-w0", "plan", "b-note"], "creation order");
    for l in &lines {
        assert!(!l.contains("\": ") && !l.contains(", \"") && !l.contains('\n'), "not compact: {l}");
    }
    // the item/v2 body, in the contract's key order, then id, created_at, updated_at
    assert_eq!(
        shown[2].as_object().unwrap().keys().collect::<Vec<_>>(),
        [
            "schema",
            "code",
            "type",
            "parent",
            "name",
            "description",
            "status",
            "badges",
            "links",
            "actions",
            "needs-user",
            "deps",
            "id",
            "created_at",
            "updated_at"
        ]
    );
    assert_eq!(
        shown[0].as_object().unwrap().keys().collect::<Vec<_>>(),
        ["schema", "code", "type", "name", "description", "status", "badges", "links", "actions", "needs-user", "id", "created_at", "updated_at"]
    );
    let mut plan = shown[2].clone();
    for k in ["id", "created_at", "updated_at"] {
        plan.as_object_mut().unwrap().remove(k);
    }
    let mut want = rich("plan");
    want.as_object_mut().unwrap().remove("alert");
    assert_eq!(plan, want, "the body is not the item as put");
    assert_eq!(shown[3]["description"], serde_json::json!(["one", "two"]));
    assert_eq!(shown[2]["id"], s.row("plan")["id"]);
    assert_eq!((&shown[2]["created_at"], &shown[2]["updated_at"]), (&s.row("plan")["created_at"], &s.row("plan")["updated_at"]));
    // read-only: bytes, mtime and the folder as they were, no journal made
    assert_eq!(s.bytes(), bytes, "show items changed the store");
    assert_eq!(std::fs::metadata(s.db()).unwrap().modified().unwrap(), mtime);
    assert_eq!(std::fs::read_dir(s.dir()).unwrap().count(), names, "show items left a file");
    // what it prints, put back (the body only), is an unchanged put
    let mut back = shown[2].clone();
    for k in ["id", "created_at", "updated_at"] {
        back.as_object_mut().unwrap().remove(k);
    }
    s.put(&back);
    assert_eq!(s.changelog("plan").len(), 1, "a put of what show items printed changed the item");
    // any other argument after show: refused
    for args in [&["show"][..], &["show", "item"], &["show", "items", "x"], &["show", "-j"]] {
        s.refused(args);
    }
    // no lock: a held lock does not stop it
    std::fs::create_dir(s.dir().join(".lock")).unwrap();
    assert_eq!(s.show().len(), 4);
    // a link is refused, whatever it names
    std::fs::remove_dir(s.dir().join(".lock")).unwrap();
    let moved = s.d.path().join("moved.db");
    std::fs::rename(s.db(), &moved).unwrap();
    std::os::unix::fs::symlink(&moved, s.db()).unwrap();
    let (code, out) = s.run(&["show", "items"]);
    assert_eq!(code, Some(2), "{out}");
    assert!(out.contains("symlink"), "{out}");
}

/// docs/app-contract.html: every example item on the page is put by the real script, and the page's field, kind, tone and
/// status lists are item/v2's.
#[test]
fn the_contract_page_examples_pass_the_script_and_its_lists_are_item_v2s() {
    let page = std::fs::read_to_string(root().join("docs/app-contract.html")).unwrap();
    let attr = |name: &str| -> Vec<String> {
        let re = regex::Regex::new(&format!(r#"{name}="([^"]+)""#)).unwrap();
        let mut v: Vec<String> = re.captures_iter(&page).map(|c| c[1].to_string()).collect();
        v.sort();
        v.dedup();
        v
    };
    // review L4: the lists are read from the script itself, and each is the test's constant too
    let script = std::fs::read_to_string(root().join("scripts/router-app.sh")).unwrap();
    let list = |start: &str| -> Vec<String> {
        let at = script.find(start).unwrap_or_else(|| panic!("router-app.sh has no {start:?}")) + start.len();
        let end = at + script[at..].find([']', ')']).unwrap();
        let mut v: Vec<String> = script[at..end].split(',').map(|w| w.trim().trim_matches('"').to_string()).collect();
        v.sort();
        v
    };
    let sorted = |a: &[&str]| -> Vec<String> {
        let mut v: Vec<String> = a.iter().map(|x| x.to_string()).collect();
        v.sort();
        v
    };
    assert_eq!(list("def fields: ["), sorted(&FIELDS), "the script's fields");
    assert_eq!(list("def kinds: ["), sorted(&KINDS), "the script's kinds");
    assert_eq!(list("def statuses: ["), sorted(&STATUSES), "the script's statuses");
    assert_eq!(list("def types: ["), sorted(&["epic", "wu", "step", "notice"]), "the script's types");
    assert_eq!(list("def tone: type == \"string\" and IN("), sorted(&TONES), "the script's tones");
    for (in_script, on_page) in [
        (".name | str(1; 120)", "1-120 characters"),
        (".text | str(1; 24)", "text 1-24"),
        ("list(8; only([\"text\", \"tone\"])", "0-8, texts distinct"),
        (".description | list(20; str(1; 400))", "0-20 lines of 1-400"),
        (".links | list(8; link)", "0-8; label 1-40"),
        (".label | str(1; 40)", "label 1-40"),
        ("length <= 6", "0-6, ids distinct"),
        (".headline | str(1; 80)", "headline 1-80; 1 or 2 lines of 1-200"),
        (".line | str(1; 1000)", "<code>line</code> (1-1,000)"),
        (".why | str(1; 400)", "<code>why</code> (1-400)"),
        (".prompt | str(1; 200)", "<code>prompt</code> (1-200), <code>choices</code> (0-4 of 1-24)"),
        ("whole(\"[a-z0-9][a-z0-9-]{0,24}\")", "<code>[a-z0-9][a-z0-9-]{0,24}</code>"),
        ("length <= 200 and endswith(\".html\")", "at most 200"),
        ("and length <= 400", "at most 400"),
        ("$count >= 100", "at most 100"),
    ] {
        assert!(script.contains(in_script), "router-app.sh no longer has {in_script:?}");
        assert!(page.contains(on_page), "the contract page no longer says {on_page:?}");
    }
    assert_eq!(attr("data-field"), sorted(&FIELDS), "the page's item/v2 field table");
    assert_eq!(attr("data-kind"), sorted(&KINDS), "the page's predefined kinds");
    assert_eq!(attr("data-tone"), sorted(&TONES), "the page's tones");
    assert_eq!(attr("data-status"), sorted(&STATUSES), "the page's statuses");

    let s = started();
    let f = s.folders();
    let re = regex::Regex::new(r#"(?s)<pre data-example="([a-z0-9-]+)">(.*?)</pre>"#).unwrap();
    let mut seen = Vec::new();
    let mut kinds_seen: Vec<String> = Vec::new();
    for c in re.captures_iter(&page) {
        let text = c[2].replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&#39;", "'").replace("&amp;", "&");
        let text = text.replace("/Users/you/keel-E-APPLIVE-w1", &f[1]).replace("/Users/you/keel", &f[0]);
        let it: serde_json::Value = serde_json::from_str(&text).unwrap_or_else(|e| panic!("example {}: {e}", &c[1]));
        assert_eq!(it["code"], c[1].to_string(), "an example's data-example is not its code");
        if let Some(p) = it["parent"].as_str() {
            assert!(seen.contains(&p.to_string()), "example {} comes before its parent {p}", &c[1]);
        }
        for d in it["deps"].as_array().into_iter().flatten() {
            assert!(seen.contains(&d.as_str().unwrap().to_string()), "example {} comes before its dep {d}", &c[1]);
        }
        for a in it["actions"].as_array().unwrap() {
            kinds_seen.push(a["kind"].as_str().unwrap_or(a["level"].as_str().unwrap()).to_string());
        }
        s.put(&it);
        seen.push(c[1].to_string());
    }
    assert!(seen.len() >= 3, "the page holds {} examples: an epic, a part and a part with a dep", seen.len());
    let types: Vec<String> = seen.iter().map(|c| s.row(c)["type"].as_str().unwrap().to_string()).collect();
    assert!(types.contains(&"epic".to_string()) && types.contains(&"wu".to_string()), "{types:?}");
    assert!(seen.iter().any(|c| s.row(c)["deps"].as_str().unwrap() != "[]"), "no example shows a dependency");
    for k in KINDS.iter().chain(&["needs-review"]) {
        assert!(kinds_seen.iter().any(|x| x == k), "no example shows {k}");
    }
    let local = std::fs::read_to_string(root().join("docs/local-app.html")).unwrap();
    assert!(local.contains(r#"href="app-contract.html"#), "docs/local-app.html does not link the contract page");

    // E-APPLIVE.W3: the floor the page lists is the one the app runs (app/src/main/live/floor.ts).
    assert_eq!(
        attr("data-floor"),
        sorted(&["$(", "backtick", "bash -c", "eval", "git config", "git notes", "git push", "git tag", "keel mr", "outside", "rm", "sh -c", "sudo"]),
        "the page's floor list"
    );
    let floor = std::fs::read_to_string(root().join("app/src/main/live/floor.ts")).unwrap();
    for piece in [
        "after('keel', 'mr')",
        "after('git', 'push')",
        "after('git', 'tag')",
        "after('git', 'config')",
        "after('git', 'notes')",
        "progs.includes('rm')",
        "progs.includes('sudo')",
        "progs.includes('eval')",
        "line.includes('$(')",
        "line.includes('`')",
        "['sh', 'bash']",
        "p.startsWith('/')",
    ] {
        assert!(floor.contains(piece), "app/src/main/live/floor.ts no longer has {piece:?}: the page's floor drifted");
    }
    assert!(local.contains(r#"href="app-contract.html#screen""#), "docs/local-app.html's screen 2 does not link the Items screen");
}

/// The keel-router skill's commands.md: every example item (a block marked `<!-- app-mode-example -->`) is put by the real
/// script, exit 0, once its placeholders take a real folder and tip, in the order the file gives them (an epic first, then
/// its parts: they reuse one code on purpose, as one item moves through its stages); the examples cover each level, and
/// every folder in them is a placeholder (UC-ROUTE-11: an item's folders are real ones, never an example's value).
#[test]
fn every_app_mode_recipes_example_item_passes_the_real_script() {
    let doc = std::fs::read_to_string(root().join("skills/keel-router/references/commands.md")).unwrap();
    let re = regex::Regex::new(r"(?s)<!-- app-mode-example -->\n```json\n(.*?)\n```").unwrap();
    let s = started();
    let f = s.folders();
    let mut n = 0;
    let mut levels: Vec<String> = Vec::new();
    let mut types: Vec<String> = Vec::new();
    let mut codes: Vec<String> = Vec::new();
    for c in re.captures_iter(&doc) {
        let raw: serde_json::Value = serde_json::from_str(&c[1]).unwrap_or_else(|e| panic!("an app-mode example is not JSON: {e}"));
        for a in raw["actions"].as_array().unwrap() {
            if let Some(folder) = a["folder"].as_str() {
                assert!(folder.starts_with('<') && folder.ends_with('>'), "example {} names a real folder {folder}", raw["code"]);
            }
            levels.push(a["level"].as_str().unwrap().to_string());
        }
        let text = c[1].replace("<main checkout>", &f[0]).replace("<worktree>", &f[1]).replace("<40-hex tip>", TIP);
        let it: serde_json::Value = serde_json::from_str(&text).unwrap();
        assert_eq!(it["schema"], "item/v2", "{}", it["code"]);
        types.push(it["type"].as_str().unwrap().to_string());
        let code = it["code"].as_str().unwrap().to_string();
        s.put(&it);
        if !codes.contains(&code) {
            codes.push(code);
        }
        n += 1;
    }
    assert!(n >= 10, "commands.md holds {n} app-mode examples, not one per recipe");
    for l in ["predefined", "needs-review"] {
        assert!(levels.iter().any(|x| x == l), "no app-mode example shows {l}");
    }
    for t in ["epic", "wu", "step", "notice"] {
        assert!(types.iter().any(|x| x == t), "no app-mode example is a {t}");
    }
    let mut want = codes.clone();
    want.sort();
    assert_eq!(s.codes(), want, "each distinct code is one item, however often it is put");
    // one item moves through its stages: a code put again is a change, never a second item
    assert!(codes.len() < n, "no example reuses a code to move one item through its stages");
}

/// keel-router's "Ready for work" recipe holds one example item, code ready, waiting on the owner with one typed
/// predefined answer whose one choice is "Nothing now"; the real script puts it.
#[test]
fn the_ready_for_work_recipe_example_is_one_typed_answer_the_real_script_puts() {
    let doc = std::fs::read_to_string(root().join("skills/keel-router/references/commands.md")).unwrap();
    let at = doc.find("### Ready for work").expect("commands.md has no Ready for work recipe");
    let end = doc[at + 4..].find("\n### ").map_or(doc.len(), |e| at + 4 + e);
    let re = regex::Regex::new(r"(?s)<!-- app-mode-example -->\n```json\n(.*?)\n```").unwrap();
    let blocks: Vec<_> = re.captures_iter(&doc[at..end]).collect();
    assert_eq!(blocks.len(), 1, "the Ready recipe holds one example");
    let it: serde_json::Value = serde_json::from_str(&blocks[0][1]).unwrap();
    assert_eq!(it["code"], "ready");
    assert_eq!(it["type"], "notice");
    assert_eq!(it["name"], "Ready for work");
    assert_eq!(it["status"], "waiting");
    assert_eq!(it["needs-user"], true);
    let actions = it["actions"].as_array().unwrap();
    assert_eq!(actions.len(), 1, "one action: the answer");
    let a = &actions[0];
    assert_eq!((a["level"].as_str(), a["kind"].as_str(), a["typed"].as_bool()), (Some("predefined"), Some("answer"), Some(true)));
    assert_eq!(a["choices"], serde_json::json!(["Nothing now"]));
    assert_eq!(a["prompt"], "What should I start? A backlog row, an epic or a question");
    let s = started();
    s.put(&it);
    assert_eq!(s.codes(), vec!["ready".to_string()]);
}

/// E-APPTALK.W2 (A28, A29): item put refuses the code "message", kept for the owner's messages, so
/// "Owner (app): message <id>: <text>" never reads as an answer; and an answer whose choice holds the
/// owner's prefix "Owner (app):". Both refusals write nothing; a reply's code and a prompt naming the
/// prefix are taken.
#[test]
fn item_put_refuses_the_code_message_and_a_choice_holding_the_owners_prefix() {
    let s = started();
    let out = s.put_refused(&notice("message"));
    assert!(out.contains("the item code message is kept for the owner's messages"), "{out}");
    let ask = |choices: serde_json::Value, prompt: &str| {
        let mut it = notice("ask");
        it["actions"] = serde_json::json!([{"id": "answer", "label": "Answer", "level": "predefined", "kind": "answer", "prompt": prompt, "choices": choices, "typed": false}]);
        it
    };
    for c in ["Owner (app): go", "go Owner (app):", "xOwner (app):y"] {
        let out = s.put_refused(&ask(serde_json::json!(["Yes", c]), "Which?"));
        assert!(out.contains("action 0: a choice must not hold the owner's prefix Owner (app):"), "{c}: {out}");
    }
    s.put(&ask(serde_json::json!(["Owner (app) go", "Owner: go"]), "Owner (app): which?"));
    s.put(&notice("reply-m12"));
    s.put(&notice("messages"));
    assert_eq!(s.codes(), vec!["ask".to_string(), "messages".to_string(), "reply-m12".to_string()]);
}

/// The Reply recipe's example is one item reply-<id>, a notice, not waiting on the owner; the Command ran and Refused call
/// recipes hold free lines, always needs-review, with no <id>-end answer (E-APPRUN.W2 rule 4: the app posts the end);
/// each is put by the real script. The Item note recipe's draft passes the note check and its two commands are the guard's
/// shapes.
#[test]
fn the_reply_and_command_ran_recipes_examples_are_put_by_the_real_script() {
    let doc = std::fs::read_to_string(root().join("skills/keel-router/references/commands.md")).unwrap();
    let re = regex::Regex::new(r"(?s)<!-- app-mode-example -->\n```json\n(.*?)\n```").unwrap();
    let block = |title: &str| -> serde_json::Value {
        let at = doc.find(title).unwrap_or_else(|| panic!("commands.md has no {title} recipe"));
        let end = doc[at + 4..].find("\n### ").map_or(doc.len(), |e| at + 4 + e);
        let blocks: Vec<_> = re.captures_iter(&doc[at..end]).collect();
        assert_eq!(blocks.len(), 1, "{title} holds one example");
        serde_json::from_str(&blocks[0][1]).unwrap()
    };
    let reply = block("### Reply");
    let code = reply["code"].as_str().unwrap();
    assert!(regex::Regex::new(r"^reply-m[0-9]{1,9}$").unwrap().is_match(code), "{code}");
    assert_eq!((reply["type"].as_str(), reply["status"].as_str(), reply["needs-user"].as_bool()), (Some("notice"), Some("done"), Some(false)));
    let s = started();
    let f = s.folders();
    s.put(&reply);
    for title in ["### Command ran", "### Refused call"] {
        let it = block(title);
        let actions = it["actions"].as_array().unwrap();
        let commands: Vec<_> = actions.iter().filter(|a| a["level"] != "predefined").collect();
        assert!(!commands.is_empty(), "{title} has a command");
        for c in commands {
            let cid = c["id"].as_str().unwrap();
            assert!(!cid.ends_with("-end"), "{title}: {cid} is an end step (rule 4: the app posts the end)");
            assert_eq!(c["level"], "needs-review", "{title}: {cid} is not needs-review (rule 8)");
        }
        assert!(actions.iter().all(|a| a["kind"] != "answer" || a["prompt"] != "How did it go?"), "{title} still asks the owner how the command went");
        let text = it.to_string().replace("<main checkout>", &f[0]).replace("<worktree>", &f[1]);
        s.put(&serde_json::from_str(&text).unwrap());
    }
    assert!(!doc.contains("How did it go?"), "commands.md still asks 'How did it go?'");
    assert_eq!(s.codes().len(), 3);
    // the Item note recipe: its draft is a note the script takes, and each command is one the guard admits
    let at = doc.find("### Item note and worker tie").expect("commands.md has no Item note and worker tie recipe");
    let end = doc[at + 4..].find("\n### ").map_or(doc.len(), |e| at + 4 + e);
    let section = &doc[at..end];
    let json = regex::Regex::new(r"(?s)```json\n(.*?)\n```").unwrap().captures(section).expect("the note recipe has no draft")[1].to_string();
    s.put(&epic("e-x"));
    s.put(&wu("e-x-w1", "e-x"));
    s.write_note("e-x-w1", json.as_bytes());
    s.ok(&["item", "note", "e-x-w1"]);
    s.ok(&["item", "worker", "e-x-w1", "e-x-w1-build"]);
    assert!(section.contains("scripts/router-app.sh item note e-x-w1") && section.contains("scripts/router-app.sh item worker e-x-w1 e-x-w1-build"));
}

/// Review round 1 of E-APPHIST.W1, B1: note (the watchdog's verb) carries text built from a worker's branch and commit
/// subject, which may hold any character: each one the visible rule refuses is written as "?", so the note is kept.
#[test]
fn note_writes_each_invisible_character_as_a_question_mark() {
    let s = started_with_epic();
    s.ok(&["note", "e-x-w0", "worker:w1", "w1: busy \u{b7} wu/E-X/w\u{200b}1 \u{b7} fix\u{202e}it\u{7f}\tnow \u{fe0f}\u{e0041}"]);
    assert_eq!(s.history("e-x-w0").pop().unwrap().2, "w1: busy \u{b7} wu/E-X/w?1 \u{b7} fix?it??now ??");
    // the cap and the empty text are judged as before
    s.refused(&["note", "e-x-w0", "watchdog", ""]);
    s.refused(&["note", "e-x-w0", "watchdog", &"x".repeat(401)]);
    s.ok(&["note", "e-x-w0", "watchdog", &"\u{200b}".repeat(400)]);
    assert_eq!(s.history("e-x-w0").pop().unwrap().2, "?".repeat(400));
}

/// Review round 1 of E-APPHIST.W1, M2: start ends every open worker tie at its own change (a worker that ended while the
/// router was down is never deleted by the watchdog, so its tie would stay open and a later worker of that name would note
/// onto the old item); a tie made in the new run stays open.
#[test]
fn start_ends_every_open_worker_tie() {
    let s = started_with_epic();
    s.ok(&["item", "worker", "e-x-w0", "w1"]);
    s.ok(&["item", "worker", "e-x", "w2"]);
    s.ok(&["start", "r2"]);
    let at = s.rows("SELECT max(seq) AS m FROM changes")[0]["m"].as_i64().unwrap();
    assert_eq!(s.rows("SELECT count(*) AS n FROM item_workers WHERE to_seq IS NULL")[0]["n"], 0, "start left a tie open");
    assert_eq!(s.ties("e-x-w0").last().unwrap().2, Some(at));
    assert_eq!(s.ties("e-x").last().unwrap().2, Some(at));
    s.ok(&["item", "worker", "e-x-w0", "w1"]);
    assert_eq!(s.ties("e-x-w0").last().unwrap().2, None);
    assert_eq!(s.rows("SELECT count(*) AS n FROM item_workers")[0]["n"], 3, "no tie row is deleted");
}

/// Review round 1 of E-APPHIST.W1, I1: a write killed inside its transaction leaves a hot journal; the next change, under
/// the lock, rolls it back and lands (a read-only open cannot, so the writer reads read-write); show items says what holds it.
#[test]
fn a_write_killed_mid_transaction_is_rolled_back_by_the_next_change() {
    use std::io::Write;
    let s = started_with_epic();
    let changes = |s: &Store| s.rows("SELECT count(*) AS n FROM changes")[0]["n"].as_i64().unwrap();
    let before = changes(&s);
    let journal = s.dir().join("store.db-journal");
    // a spilled cache writes the journal's header and the store's pages before any commit: killed there, the journal is hot
    let mut child = common::cmd("sqlite3")
        .args(["-batch", "-init", "/dev/null"])
        .arg(s.db())
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null())
        .spawn()
        .unwrap();
    let mut stdin = child.stdin.take().unwrap();
    stdin
        .write_all(
            b"PRAGMA cache_size = 10;\nPRAGMA cache_spill = 1;\nBEGIN IMMEDIATE;\nWITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c WHERE x < 3000) INSERT INTO meta SELECT 'k' || x, hex(randomblob(300)) FROM c;\n.print spilled\n",
        )
        .unwrap();
    stdin.flush().unwrap();
    let mut said = String::new();
    std::io::BufRead::read_line(&mut std::io::BufReader::new(child.stdout.as_mut().unwrap()), &mut said).unwrap();
    assert_eq!(said.trim(), "spilled");
    child.kill().unwrap();
    child.wait().unwrap();
    drop(stdin);
    assert!(std::fs::metadata(&journal).map(|m| m.len()).unwrap_or(0) > 0, "the kill left no journal");
    let (code, out) = s.run(&["show", "items"]);
    assert_eq!(code, Some(1), "{out}");
    assert!(out.contains("store.db-journal") && out.contains("the next change rolls it back") && !out.contains("move it aside"), "{out}");
    s.ok(&["set", "facts", "1"]);
    assert_eq!(changes(&s), before + 1);
    assert_eq!(s.rows("SELECT count(*) AS n FROM meta")[0]["n"], 1, "the cut-off write was kept");
    assert_eq!(s.show().len(), 2);
}

/// A PATH whose sqlite3 records the SQL each call reads on stdin (after a "--- <args>" line) and what it prints, then
/// runs the real one: the reads a verb makes, as the script sends them.
fn sqlite_spy(s: &Store) -> (String, PathBuf, PathBuf) {
    let real = String::from_utf8(common::cmd("sh").args(["-c", "command -v sqlite3"]).output().unwrap().stdout).unwrap().trim().to_string();
    let dir = s.d.path().join("spy");
    std::fs::create_dir_all(&dir).unwrap();
    let (sql, out) = (dir.join("sql.log"), dir.join("out.log"));
    let script =
        format!("#!/bin/sh\nprintf -- '--- %s\\n' \"$*\" >> '{}'\ntee -a '{}' | '{real}' \"$@\" | tee -a '{}'\n", sql.display(), sql.display(), out.display());
    std::fs::write(dir.join("sqlite3"), script).unwrap();
    common::cmd("chmod").args(["755"]).arg(dir.join("sqlite3")).status().unwrap();
    (format!("{}:{}", dir.display(), s.path()), sql, out)
}

/// Review round 1 of E-APPHIST.W1, I7 and I8: show items reads the state, the items and their badges in one read
/// transaction; a writer verb reads only what it judges by - a set or a note reads no item it does not name, an item
/// put reads the item, its parent and deps and its descendants, never the rest of the store.
#[test]
fn the_reads_are_one_transaction_and_take_only_the_rows_a_verb_needs() {
    let s = started_with_epic();
    s.put(&epic("e-y"));
    let mut n = notice("other-notice");
    n["badges"] = serde_json::json!([{"text": "far-badge", "tone": "info"}]);
    s.put(&n);
    s.put(&notice("gone-notice"));
    s.ok(&["item", "del", "gone-notice"]);
    s.put(&wu("e-x-w1", "e-x"));
    let (path, sql, out) = sqlite_spy(&s);
    let run = |args: &[&str]| {
        let _ = std::fs::remove_file(&sql);
        let _ = std::fs::remove_file(&out);
        let o = common::cmd("sh").arg(s.main().join("scripts/router-app.sh")).args(args).env("PATH", &path).current_dir(s.d.path()).output().unwrap();
        assert!(o.status.success(), "{args:?}: {}", String::from_utf8_lossy(&o.stderr));
        (std::fs::read_to_string(&sql).unwrap_or_default(), std::fs::read_to_string(&out).unwrap_or_default())
    };
    // show items: one call, its reads inside BEGIN ... COMMIT
    let (q, _) = run(&["show", "items"]);
    let calls: Vec<&str> = q.split("--- ").filter(|c| !c.is_empty()).collect();
    let last = calls.last().unwrap();
    assert!(last.contains("FROM items"), "{q}");
    let (b, c, i) = (last.find("BEGIN").expect("no BEGIN"), last.rfind("COMMIT").expect("no COMMIT"), last.find("FROM items").unwrap());
    assert!(b < i && i < c, "the reads are not inside one transaction: {last}");
    // a set: reads no item and no badge
    let (_, read) = run(&["set", "facts", "1"]);
    for code in ["e-x", "e-y", "other-notice", "gone-notice", "far-badge"] {
        assert!(!read.contains(code), "set read {code}: {read}");
    }
    // a note: the item it names only
    let (_, read) = run(&["note", "e-x-w1", "watchdog", "x"]);
    assert!(read.contains("e-x-w1"), "{read}");
    for code in ["e-y", "other-notice", "gone-notice", "far-badge"] {
        assert!(!read.contains(code), "note read {code}: {read}");
    }
    // an item put: the item, its parent, its deps, the parent it leaves - not the other items or their badges
    let mut w = wu("e-x-w1", "e-x");
    w["deps"] = serde_json::json!(["e-x-w0"]);
    s.draft(&w);
    let (_, read) = run(&["item", "put", "e-x-w1"]);
    for code in ["e-x-w1", "e-x", "e-x-w0"] {
        assert!(read.contains(&format!("\"{code}\"")), "put did not read {code}: {read}");
    }
    for code in ["e-y", "other-notice", "gone-notice", "far-badge"] {
        assert!(!read.contains(code), "put read {code}: {read}");
    }
    assert_eq!(s.row("e-x-w1")["deps"], "[\"e-x-w0\"]");
}
