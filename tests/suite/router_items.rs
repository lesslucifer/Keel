//! The router's items (E-APPLIVE.W1): `scripts/router-app.sh item put|del <id>` and `sync begin|end`,
//! run as the router runs them. The router writes a draft `.router/app/items/<id>.json`; put folds
//! the checked copy into `state.json`'s items only when every field passes item/v1
//! (docs/app-contract.html). Every case copies the shipped script into its own temp repo, with one
//! linked worktree, and runs it as a process.
compiled!();
use std::path::{Path, PathBuf};
use tempfile::TempDir;

use crate::common;

fn root() -> &'static Path {
    Path::new(env!("CARGO_MANIFEST_DIR"))
}

/// item/v1's keys, as docs/app-contract.html's field table lists them.
const FIELDS: [&str; 12] = ["schema", "id", "parent", "title", "status", "badges", "tags", "text", "links", "actions", "needs-you", "alert"];
/// The predefined kinds and the tones, as the page lists them.
const KINDS: [&str; 8] = ["sign-off", "merge", "rule-commit", "push", "open", "answer", "terminal", "attach"];
const TONES: [&str; 5] = ["neutral", "info", "good", "warn", "bad"];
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
        git(&main, &path, &["commit", "-q", "--allow-empty", "-m", "init"]);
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

    /// A refusal: exit 2, its words, and both files byte for byte as they were.
    fn refused(&self, args: &[&str]) -> String {
        let before = self.bytes();
        let (code, out) = self.run(args);
        assert_eq!(code, Some(2), "{args:?} was not refused: {out}");
        assert_eq!(self.bytes(), before, "{args:?} was refused but wrote: {out}");
        out
    }

    fn bytes(&self) -> (Option<Vec<u8>>, Option<Vec<u8>>) {
        (std::fs::read(self.dir().join("log.jsonl")).ok(), std::fs::read(self.dir().join("state.json")).ok())
    }

    fn draft_path(&self, id: &str) -> PathBuf {
        self.dir().join("items").join(format!("{id}.json"))
    }

    fn write_draft(&self, id: &str, body: &[u8]) {
        std::fs::create_dir_all(self.dir().join("items")).unwrap();
        let p = self.draft_path(id);
        let _ = std::fs::remove_file(&p);
        std::fs::write(p, body).unwrap();
    }

    fn draft(&self, item: &serde_json::Value) {
        self.write_draft(item["id"].as_str().unwrap(), item.to_string().as_bytes());
    }

    fn put(&self, item: &serde_json::Value) -> String {
        self.draft(item);
        self.ok(&["item", "put", item["id"].as_str().unwrap()])
    }

    fn put_refused(&self, item: &serde_json::Value) -> String {
        self.draft(item);
        self.refused(&["item", "put", item["id"].as_str().unwrap()])
    }

    fn state(&self) -> serde_json::Value {
        serde_json::from_str(&std::fs::read_to_string(self.dir().join("state.json")).unwrap()).unwrap()
    }

    fn lines(&self) -> Vec<serde_json::Value> {
        std::fs::read_to_string(self.dir().join("log.jsonl")).unwrap().lines().map(|l| serde_json::from_str(l).unwrap()).collect()
    }

    fn ids(&self) -> Vec<String> {
        let mut v: Vec<String> = self.state()["items"].as_object().unwrap().keys().cloned().collect();
        v.sort();
        v
    }
}

/// The least item: every required field, nothing optional.
fn bare(id: &str) -> serde_json::Value {
    serde_json::json!({
        "schema": "item/v1", "id": id, "title": "An item", "status": {"word": "waiting", "tone": "neutral"},
        "badges": [], "tags": [], "text": [], "links": [], "actions": [], "needs-you": false
    })
}

/// Every place an item has, every link kind, and the predefined kinds the first six slots hold.
fn rich(id: &str) -> serde_json::Value {
    serde_json::json!({
        "schema": "item/v1", "id": id, "title": "Plan to read: E-APPLIVE.W1",
        "status": {"word": "waiting", "tone": "warn"},
        "badges": [{"text": "W1", "tone": "info"}, {"text": "rule files", "tone": "bad"}],
        "tags": ["plan", "e-applive"],
        "text": ["The item format and its checked writer.", "Six open points on stated defaults."],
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
        "needs-you": true,
        "alert": {"headline": "A plan to read", "lines": ["E-APPLIVE.W1"]}
    })
}

/// The two predefined kinds `rich` has no slot for, and the two command levels.
fn others(folders: &[String]) -> Vec<serde_json::Value> {
    let mut terminal = bare("terminal-attach");
    terminal["actions"] = serde_json::json!([
        {"id": "terminal", "label": "Terminal", "level": "predefined", "kind": "terminal", "folder": folders[1]},
        {"id": "attach", "label": "Attach", "level": "predefined", "kind": "attach", "worker": "e-applive-w1"}
    ]);
    let mut normal = bare("normal");
    normal["actions"] = serde_json::json!([{"id": "test", "label": "Run the tests", "level": "normal", "line": "cargo test -q router_items", "folder": folders[1], "why": "Check W1 before its review."}]);
    let mut review = bare("needs-review");
    review["actions"] = serde_json::json!([{"id": "clean", "label": "Remove the scratch", "level": "needs-review", "line": "git clean -fdx target/applive", "folder": folders[0], "why": "It deletes files; read it first."}]);
    vec![terminal, normal, review]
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

#[test]
fn a_valid_item_of_each_level_is_folded_exactly_as_checked() {
    let s = started();
    let f = s.folders();
    assert_eq!(f.len(), 2, "{f:?}");
    let mut items = vec![rich("plan")];
    items.extend(others(&f));
    for item in &items {
        let out = s.put(item);
        let line = s.lines().pop().unwrap();
        assert_eq!(line.as_object().unwrap().keys().collect::<Vec<_>>(), ["run", "n", "at", "op", "id"], "{line}");
        assert_eq!((line["op"].as_str(), line["id"].as_str()), (Some("item"), item["id"].as_str()));
        assert_eq!(out.trim(), format!("OK run={} n={}", line["run"].as_str().unwrap(), line["n"]));
        let stored = &s.state()["items"][item["id"].as_str().unwrap()];
        assert_eq!(&stored["item"], item, "the store does not hold the item as written");
        assert_eq!((&stored["n"], &stored["at"]), (&line["n"], &line["at"]));
    }
    let raw = std::fs::read_to_string(s.dir().join("state.json")).unwrap();
    assert!(raw.contains(&serde_json::to_string(&items[0]).unwrap()), "the item is not kept compact, in the draft's own order");
    assert_eq!(s.ids(), ["needs-review", "normal", "plan", "terminal-attach"]);
}

/// Invariants over every place of the valid items: a key dropped anywhere (but the optional parent
/// and alert, and the id the draft is named by), an unknown key added to any object, a list or a
/// true/false of the wrong type, and each string in turn emptied, made 1,001 characters long, given
/// a newline or made a number - each one is refused and writes nothing. Eight threads, each with
/// its own draft name, share the work: a refusal takes no lock.
#[test]
fn every_broken_field_is_refused_and_writes_nothing() {
    let s = started();
    let f = s.folders();
    let mut items = vec![rich("plan")];
    items.extend(others(&f));
    let mut broken: Vec<serde_json::Value> = Vec::new();
    for (n, item) in items.iter().enumerate() {
        let mut places = Vec::new();
        walk(item, String::new(), &mut places);
        for (i, (ptr, v)) in places.into_iter().enumerate() {
            if n > 0 && !ptr.starts_with("/actions") {
                continue;
            }
            match &v {
                serde_json::Value::Object(m) => {
                    broken.push(with(item, &ptr, |o| drop(o.as_object_mut().unwrap().insert("extra".into(), 1.into()))));
                    for k in m.keys().filter(|k| !(ptr.is_empty() && ["parent", "alert", "id"].contains(&k.as_str()))) {
                        broken.push(with(item, &ptr, |o| drop(o.as_object_mut().unwrap().remove(k))));
                    }
                }
                serde_json::Value::String(text) if ptr != "/id" => broken.push(with(item, &ptr, |x| {
                    *x = match i % 4 {
                        0 => "".into(),
                        1 => "a".repeat(1001).into(),
                        2 => format!("{text}\nmore").into(),
                        _ => 7.into(),
                    }
                })),
                serde_json::Value::Bool(_) | serde_json::Value::Array(_) => broken.push(with(item, &ptr, |x| *x = "x".into())),
                _ => {}
            }
        }
    }
    assert!(broken.len() > 150, "the sweep made only {} broken items", broken.len());
    std::thread::scope(|t| {
        for k in 0..8 {
            let (s, broken) = (&s, &broken);
            t.spawn(move || {
                for b in broken.iter().skip(k).step_by(8) {
                    s.put_refused(&with(b, "/id", |x| *x = format!("broken-{k}").into()));
                }
            });
        }
    });
    assert_eq!(s.ids(), Vec::<String>::new(), "a broken item reached the store");
}

/// The n-th entry of a list, for a list one over its cap.
type Entry = dyn Fn(usize) -> serde_json::Value;

#[test]
fn each_list_one_over_its_cap_is_refused_and_at_its_cap_taken() {
    let s = started();
    let badge = serde_json::json!({"text": "b", "tone": "good"});
    let link = serde_json::json!({"label": "l", "kind": "diff", "branch": "epic/E-X"});
    let push = |i: usize| serde_json::json!({"id": format!("a{i}"), "label": "Push", "level": "predefined", "kind": "push"});
    let cases: Vec<(&str, Box<Entry>, usize)> = vec![
        ("/badges", Box::new(move |_| badge.clone()), 6),
        ("/tags", Box::new(|i| format!("t{i}").into()), 8),
        ("/text", Box::new(|i| format!("line {i}").into()), 20),
        ("/links", Box::new(move |_| link.clone()), 8),
        ("/actions", Box::new(push), 6),
    ];
    for (ptr, make, cap) in cases {
        let at = |n: usize| with(&bare("capped"), ptr, |x| *x = (0..n).map(&make).collect::<Vec<_>>().into());
        s.put_refused(&at(cap + 1));
        s.put(&at(cap));
    }
    let answer = |n: usize| {
        let mut i = bare("answer");
        let choices: Vec<String> = (0..n).map(|c| format!("c{c}")).collect();
        i["actions"] =
            serde_json::json!([{"id": "a", "label": "A", "level": "predefined", "kind": "answer", "prompt": "?", "choices": choices, "typed": false}]);
        i
    };
    s.put_refused(&answer(5));
    s.put(&answer(4));
    s.put_refused(&answer(0));
    let lines = |n: usize| with(&rich("alert"), "/alert/lines", |x| *x = (0..n).map(|i| format!("l{i}")).collect::<Vec<_>>().into());
    s.put_refused(&lines(3));
    s.put_refused(&lines(0));
    s.put(&lines(2));
}

#[test]
fn named_refusals_say_why() {
    let s = started();
    let f = s.folders();
    let action = |a: serde_json::Value| {
        let mut i = bare("act");
        i["actions"] = serde_json::json!([a]);
        i
    };
    let normal = serde_json::json!({"id": "n", "label": "N", "level": "normal", "line": "ls", "folder": f[0], "why": "look"});
    let cases: Vec<(serde_json::Value, &str)> = vec![
        (action(with(&normal, "", |a| drop(a.as_object_mut().unwrap().remove("level")))), "no level"),
        (action(with(&normal, "/level", |l| *l = "safe".into())), "level must be predefined|normal|needs-review"),
        (
            action(serde_json::json!({"id": "p", "label": "P", "level": "predefined", "kind": "deploy"})),
            "a predefined kind must be one of sign-off|merge|rule-commit|push|open|answer|terminal|attach",
        ),
        (action(serde_json::json!({"id": "p", "label": "P", "level": "predefined", "kind": "push", "line": "git push"})), "push takes nothing"),
        (
            action(with(&normal, "", |a| drop(a.as_object_mut().unwrap().insert("kind".into(), "push".into())))),
            "a normal action is {id, label, level, line, folder, why}",
        ),
        (action(with(&normal, "", |a| drop(a.as_object_mut().unwrap().remove("why")))), "a normal action is"),
        (action(with(&normal, "/folder", |x| *x = "/tmp".into())), "folder must be the main checkout or one of its worktrees"),
        (action(with(&normal, "/folder", |x| *x = "main".into())), "folder must be"),
        (action(with(&normal, "/folder", |x| *x = format!("{}/", f[0]).into())), "folder must be"),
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
                &bare("dup"),
                "/actions",
                |a| *a = serde_json::json!([{"id": "x", "label": "A", "level": "predefined", "kind": "push"}, {"id": "x", "label": "B", "level": "predefined", "kind": "push"}]),
            ),
            "action ids must be distinct",
        ),
        (with(&bare("tags"), "/tags", |t| *t = serde_json::json!(["a", "a"])), "tags must be"),
        (with(&bare("tone"), "/status/tone", |t| *t = "red".into()), "status must be"),
        (with(&bare("schema"), "/schema", |t| *t = "item/v2".into()), "schema must be \"item/v1\""),
        (with(&bare("me"), "", |i| drop(i.as_object_mut().unwrap().insert("parent".into(), "me".into()))), "parent must be another item id"),
    ];
    for (item, why) in cases {
        let out = s.put_refused(&item);
        assert!(out.contains(why), "{item}: {out:?} does not say {why:?}");
    }
    s.write_draft("named", with(&bare("named"), "/id", |t| *t = "other".into()).to_string().as_bytes());
    assert!(s.refused(&["item", "put", "named"]).contains("id must be named, the file name"));
    let doc = |p: &str, tip: &str| with(&bare("doc"), "/links", |l| *l = serde_json::json!([{"label": "D", "kind": "doc", "path": p, "tip": tip}]));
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
    let web = |u: &str| with(&bare("web"), "/links", |l| *l = serde_json::json!([{"label": "W", "kind": "web", "url": u}]));
    for u in ["javascript:alert(1)", "file:///etc/passwd", "https://a b", "ftp://example.com", "https://", "https://@evil", "http://x/\"y", "https://x/<y>"] {
        assert!(s.put_refused(&web(u)).contains("links must be"), "{u}");
    }
    s.put(&web("http://localhost:8080/a"));
    let diff = |b: &str| with(&bare("diff"), "/links", |l| *l = serde_json::json!([{"label": "D", "kind": "diff", "branch": b}]));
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
        let item = with(&bare("chars"), "/title", |t| *t = format!("Sign {c}off").into());
        assert!(s.put_refused(&item).contains("title must be"), "{name} passed");
        let mut line = bare("chars");
        line["actions"] = serde_json::json!([{"id": "n", "label": "N", "level": "normal", "line": format!("echo a{c}b"), "folder": f[0], "why": "w"}]);
        assert!(s.put_refused(&line).contains("line must be"), "{name} passed in a command line");
    }
    let mut bad_utf8 = bare("utf8").to_string().into_bytes();
    let at = bad_utf8.windows(6).position(|w| w == b"An ite").unwrap();
    bad_utf8[at] = 0xff;
    s.write_draft("utf8", &bad_utf8);
    assert!(s.refused(&["item", "put", "utf8"]).contains("title must be"));
    s.write_draft("anon", with(&bare("anon"), "", |i| drop(i.as_object_mut().unwrap().remove("id"))).to_string().as_bytes());
    assert!(s.refused(&["item", "put", "anon"]).contains("missing: id"));
    assert_eq!(s.ids(), ["doc", "web"]);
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

    let item = bare("sized").to_string();
    let exact = format!("{item}{}", " ".repeat(8192 - item.len()));
    s.write_draft("sized", exact.as_bytes());
    s.ok(&["item", "put", "sized"]);
    s.write_draft("sized", format!("{exact} ").as_bytes());
    assert!(s.refused(&["item", "put", "sized"]).contains("the cap is 8192"));

    let elsewhere = s.d.path().join("elsewhere.json");
    std::fs::write(&elsewhere, bare("linked").to_string()).unwrap();
    std::os::unix::fs::symlink(&elsewhere, s.draft_path("linked")).unwrap();
    assert!(s.refused(&["item", "put", "linked"]).contains("is a symlink"));
    std::fs::remove_file(s.draft_path("linked")).unwrap();
    std::fs::hard_link(&elsewhere, s.draft_path("linked")).unwrap();
    assert!(s.refused(&["item", "put", "linked"]).contains("more than one link"));

    let other = s.d.path().join("other-items");
    std::fs::create_dir(&other).unwrap();
    std::fs::write(other.join("moved.json"), bare("moved").to_string()).unwrap();
    std::fs::rename(s.dir().join("items"), s.d.path().join("items-was")).unwrap();
    std::os::unix::fs::symlink(&other, s.dir().join("items")).unwrap();
    assert!(s.refused(&["item", "put", "moved"]).contains("is a symlink"));
    assert_eq!(s.ids(), ["sized"]);
}

#[test]
fn a_parent_comes_first_and_a_tree_is_at_most_three_levels_with_no_cycle() {
    let s = started();
    let child = |id: &str, parent: &str| with(&bare(id), "", |i| drop(i.as_object_mut().unwrap().insert("parent".into(), parent.into())));
    let out = s.put_refused(&child("b", "a"));
    assert!(out.contains("no item a to be the parent"), "{out}");
    s.put(&bare("a"));
    s.put(&child("b", "a"));
    s.put(&child("c", "b"));
    assert!(s.put_refused(&child("d", "c")).contains("at most three levels"));
    assert!(s.put_refused(&child("a", "c")).contains("would make a cycle"));
    s.put(&bare("x"));
    assert!(s.put_refused(&child("a", "x")).contains("at most three levels"), "a re-parented root pushes its grandchild to a fourth level");
    s.put(&child("b", "x"));
    assert_eq!(s.state()["items"]["b"]["item"]["parent"], "x", "a re-put moves the item");

    assert!(s.refused(&["item", "del", "x"]).contains("x is the parent of b; del them first"));
    s.ok(&["item", "del", "c"]);
    let line = s.lines().pop().unwrap();
    assert_eq!(line.as_object().unwrap().keys().collect::<Vec<_>>(), ["run", "n", "at", "op", "id"]);
    assert_eq!((line["op"].as_str(), line["id"].as_str()), (Some("item-del"), Some("c")));
    assert_eq!(s.ids(), ["a", "b", "x"]);
    let n = s.state()["n"].as_u64().unwrap();
    s.ok(&["item", "del", "gone"]);
    assert_eq!(s.state()["n"].as_u64().unwrap(), n + 1, "a del of an absent id still writes its line");
    assert_eq!(s.ids(), ["a", "b", "x"]);
}

#[test]
fn the_store_holds_at_most_one_hundred_items() {
    let s = started();
    let mut state = s.state();
    let at = state["at"].clone();
    for i in 0..99 {
        state["items"][format!("i{i}")] = serde_json::json!({"n": 1, "at": at, "item": bare(&format!("i{i}"))});
    }
    std::fs::write(s.dir().join("state.json"), state.to_string()).unwrap();
    s.put(&bare("full"));
    assert!(s.put_refused(&bare("over")).contains("the store holds 100 items"));
    s.put(&with(&bare("i7"), "/title", |t| *t = "Again".into()));
    assert_eq!(s.ids().len(), 100);
    s.ok(&["item", "del", "i7"]);
    s.put(&bare("over"));
}

#[test]
fn start_keeps_the_items_and_marks_the_store_catching_up_until_sync_end() {
    let s = started();
    let first = s.state();
    assert_eq!(first.as_object().unwrap().keys().collect::<Vec<_>>(), ["run", "n", "at", "values", "alerts", "items", "sync"]);
    assert_eq!(first["sync"], serde_json::json!({"since": first["at"]}), "a new run is catching up");
    s.put(&bare("a"));
    s.put(&bare("b"));
    s.ok(&["item", "del", "b"]);
    s.ok(&["stage", "E-X.W1", "building"]);
    s.ok(&["set", "worker/w1", "1"]);
    s.ok(&["del", "worker/w1"]);
    s.ok(&["alert", r#"{"headline":"h","lines":["l"]}"#]);
    let kept = s.state();
    assert_eq!(kept["sync"], first["sync"], "a verb dropped the catching-up mark");
    assert_eq!(s.ids(), ["a"]);

    s.ok(&["sync", "end"]);
    let line = s.lines().pop().unwrap();
    assert_eq!(line.as_object().unwrap().keys().collect::<Vec<_>>(), ["run", "n", "at", "op", "value"]);
    assert_eq!((line["op"].as_str(), line["value"].as_str()), (Some("sync"), Some("end")));
    assert!(s.state().get("sync").is_none(), "sync end left the mark");
    s.ok(&["sync", "end"]);
    assert!(s.state().get("sync").is_none());
    s.ok(&["sync", "begin"]);
    let begun = s.state();
    assert_eq!(begun["sync"], serde_json::json!({"since": begun["at"]}));
    assert_eq!(s.lines().pop().unwrap()["value"], "begin");
    s.ok(&["stage", "E-X.W1", "in-review"]);
    assert_eq!(s.state()["sync"], begun["sync"]);

    s.ok(&["start", "r1"]);
    let again = s.state();
    assert_eq!(s.ids(), ["a"], "start dropped the items");
    assert_eq!(again["items"]["a"]["n"], 1);
    assert_eq!(again["items"]["a"]["at"], again["at"]);
    assert_eq!(again["items"]["a"]["item"], bare("a"));
    assert_eq!(again["sync"], serde_json::json!({"since": again["at"]}));
    assert_eq!(again["values"], serde_json::json!({}), "start still wipes the values");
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
fn a_cold_reader_finds_every_live_item_in_the_state_alone() {
    let s = started();
    let mut live: Vec<String> = Vec::new();
    for (i, step) in ["put a", "put b", "put c", "del b", "start", "put d", "del a", "put b", "start", "sync end", "put e"].iter().enumerate() {
        let words: Vec<&str> = step.split(' ').collect();
        match words[0] {
            "put" => {
                s.put(&with(&bare(words[1]), "/title", |t| *t = format!("step {i}").into()));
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
        assert_eq!(s.ids(), live, "after {step}");
    }
}

#[test]
fn the_2001st_line_restarts_the_log_and_keeps_the_items() {
    let s = started();
    s.put(&bare("a"));
    std::fs::write(s.dir().join("log.jsonl"), "x\n".repeat(2000)).unwrap();
    s.put(&bare("b"));
    assert_eq!(s.lines().len(), 1, "the log did not restart");
    assert_eq!(s.ids(), ["a", "b"]);
    assert!(s.state().get("sync").is_some());
}

#[test]
fn the_store_keeps_what_was_checked_whatever_the_draft_becomes() {
    let s = started();
    let item = bare("a");
    s.put(&item);
    s.write_draft("a", b"{\"schema\": \"not checked\"}");
    s.ok(&["sync", "end"]);
    assert_eq!(s.state()["items"]["a"]["item"], item);
    assert_eq!(std::fs::read_to_string(s.draft_path("a")).unwrap(), "{\"schema\": \"not checked\"}", "the script touched the draft");
}

#[test]
fn a_worktree_copy_writes_the_main_checkouts_store() {
    let s = started();
    let wt = PathBuf::from(&s.folders()[1]);
    std::fs::create_dir_all(wt.join("scripts")).unwrap();
    std::fs::copy(root().join("scripts/router-app.sh"), wt.join("scripts/router-app.sh")).unwrap();
    s.draft(&bare("from-wt"));
    let (code, out) = s.run_at(&wt, &["item", "put", "from-wt"]);
    assert_eq!(code, Some(0), "{out}");
    assert_eq!(s.ids(), ["from-wt"]);
    assert!(!wt.join(".router").exists(), "the worktree copy wrote beside itself");
}

/// docs/app-contract.html: every example item on the page is put by the real script, and the page's
/// field, kind and tone lists are item/v1's.
#[test]
fn the_contract_page_examples_pass_the_script_and_its_lists_are_item_v1s() {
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
    assert_eq!(list("def tone: type == \"string\" and IN("), sorted(&TONES), "the script's tones");
    for (in_script, on_page) in [
        (".title | str(1; 120)", "1-120 characters"),
        (".word | str(1; 24)", "word 1-24 characters"),
        (".badges | list(6;", "0-6; text 1-24"),
        ("list(8; whole(\"[a-z0-9][a-z0-9-]{0,23}\"))", "0-8 distinct, <code>[a-z0-9][a-z0-9-]{0,23}</code>"),
        (".text | list(20; str(1; 400))", "0-20 lines of 1-400"),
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
        ("length) >= 100", "items at most 100"),
    ] {
        assert!(script.contains(in_script), "router-app.sh no longer has {in_script:?}");
        assert!(page.contains(on_page), "the contract page no longer says {on_page:?}");
    }
    let mut want: Vec<String> = FIELDS.map(String::from).to_vec();
    want.sort();
    assert_eq!(attr("data-field"), want, "the page's item/v1 field table");
    let mut kinds: Vec<String> = KINDS.map(String::from).to_vec();
    kinds.sort();
    assert_eq!(attr("data-kind"), kinds, "the page's predefined kinds");
    let mut tones: Vec<String> = TONES.map(String::from).to_vec();
    tones.sort();
    assert_eq!(attr("data-tone"), tones, "the page's tones");

    let s = started();
    let f = s.folders();
    let re = regex::Regex::new(r#"(?s)<pre data-example="([a-z0-9-]+)">(.*?)</pre>"#).unwrap();
    let mut seen = Vec::new();
    let mut kinds_seen: Vec<String> = Vec::new();
    for c in re.captures_iter(&page) {
        let text = c[2].replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&#39;", "'").replace("&amp;", "&");
        let text = text.replace("/Users/you/keel-E-APPLIVE-w1", &f[1]).replace("/Users/you/keel", &f[0]);
        let item: serde_json::Value = serde_json::from_str(&text).unwrap_or_else(|e| panic!("example {}: {e}", &c[1]));
        assert_eq!(item["id"], c[1].to_string(), "an example's data-example is not its id");
        if let Some(p) = item["parent"].as_str() {
            assert!(seen.contains(&p.to_string()), "example {} comes before its parent {p}", &c[1]);
        }
        for a in item["actions"].as_array().unwrap() {
            kinds_seen.push(a["kind"].as_str().unwrap_or(a["level"].as_str().unwrap()).to_string());
        }
        s.put(&item);
        seen.push(c[1].to_string());
    }
    for k in KINDS.iter().chain(&["normal", "needs-review"]) {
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

/// E-APPLIVE.W2: every app-mode recipe's example item in keel-router's commands.md (a block marked
/// `<!-- app-mode-example -->`) is put by the real script, exit 0, once its placeholders take a real
/// folder and tip; the examples cover each level, and every folder in them is a placeholder (UC-ROUTE-11:
/// an item's folders are real ones, never an example's value).
#[test]
fn every_app_mode_recipes_example_item_passes_the_real_script() {
    let doc = std::fs::read_to_string(root().join("skills/keel-router/references/commands.md")).unwrap();
    let re = regex::Regex::new(r"(?s)<!-- app-mode-example -->\n```json\n(.*?)\n```").unwrap();
    let s = started();
    let f = s.folders();
    let mut n = 0;
    let mut levels: Vec<String> = Vec::new();
    for c in re.captures_iter(&doc) {
        let raw: serde_json::Value = serde_json::from_str(&c[1]).unwrap_or_else(|e| panic!("an app-mode example is not JSON: {e}"));
        for a in raw["actions"].as_array().unwrap() {
            if let Some(folder) = a["folder"].as_str() {
                assert!(folder.starts_with('<') && folder.ends_with('>'), "example {} names a real folder {folder}", raw["id"]);
            }
            levels.push(a["level"].as_str().unwrap().to_string());
        }
        let text = c[1].replace("<main checkout>", &f[0]).replace("<worktree>", &f[1]).replace("<40-hex tip>", TIP);
        let item: serde_json::Value = serde_json::from_str(&text).unwrap();
        s.put(&item);
        n += 1;
    }
    assert!(n >= 8, "commands.md holds {n} app-mode examples, not one per recipe");
    for l in ["predefined", "needs-review"] {
        assert!(levels.iter().any(|x| x == l), "no app-mode example shows {l}");
    }
    assert_eq!(s.ids().len(), n, "each example is its own item");
}

/// E-APPLIVE.W4: keel-router's "Ready for work" recipe holds one example item, id ready, waiting on the
/// owner with one typed predefined answer whose one choice is "Nothing now"; the real script puts it.
#[test]
fn the_ready_for_work_recipe_example_is_one_typed_answer_the_real_script_puts() {
    let doc = std::fs::read_to_string(root().join("skills/keel-router/references/commands.md")).unwrap();
    let at = doc.find("### Ready for work").expect("commands.md has no Ready for work recipe");
    let end = doc[at + 4..].find("\n### ").map_or(doc.len(), |e| at + 4 + e);
    let re = regex::Regex::new(r"(?s)<!-- app-mode-example -->\n```json\n(.*?)\n```").unwrap();
    let blocks: Vec<_> = re.captures_iter(&doc[at..end]).collect();
    assert_eq!(blocks.len(), 1, "the Ready recipe holds one example");
    let item: serde_json::Value = serde_json::from_str(&blocks[0][1]).unwrap();
    assert_eq!(item["id"], "ready");
    assert_eq!(item["title"], "Ready for work");
    assert_eq!(item["status"]["word"], "ready");
    assert_eq!(item["needs-you"], true);
    let actions = item["actions"].as_array().unwrap();
    assert_eq!(actions.len(), 1, "one action: the answer");
    let a = &actions[0];
    assert_eq!((a["level"].as_str(), a["kind"].as_str(), a["typed"].as_bool()), (Some("predefined"), Some("answer"), Some(true)));
    assert_eq!(a["choices"], serde_json::json!(["Nothing now"]));
    assert_eq!(a["prompt"], "What should I start? A backlog row, an epic or a question");
    let s = started();
    s.put(&item);
    assert_eq!(s.ids(), vec!["ready".to_string()]);
}

/// E-APPTALK.W2 (A28, A29): item put refuses the id "message", kept for the owner's messages, so
/// "Owner (app): message <id>: <text>" never reads as an answer; and an answer whose choice holds the
/// owner's prefix "Owner (app):". Both refusals write nothing; a reply's id and a prompt naming the
/// prefix are taken.
#[test]
fn item_put_refuses_the_id_message_and_a_choice_holding_the_owners_prefix() {
    let s = started();
    let out = s.put_refused(&bare("message"));
    assert!(out.contains("the item id message is kept for the owner's messages"), "{out}");
    let ask = |choices: serde_json::Value, prompt: &str| {
        let mut item = bare("ask");
        item["actions"] = serde_json::json!([{"id": "answer", "label": "Answer", "level": "predefined", "kind": "answer", "prompt": prompt, "choices": choices, "typed": false}]);
        item
    };
    for c in ["Owner (app): go", "go Owner (app):", "xOwner (app):y"] {
        let out = s.put_refused(&ask(serde_json::json!(["Yes", c]), "Which?"));
        assert!(out.contains("action 0: a choice must not hold the owner's prefix Owner (app):"), "{c}: {out}");
    }
    s.put(&ask(serde_json::json!(["Owner (app) go", "Owner: go"]), "Owner (app): which?"));
    s.put(&bare("reply-m12"));
    s.put(&bare("messages"));
    assert_eq!(s.ids(), vec!["ask".to_string(), "messages".to_string(), "reply-m12".to_string()]);
}

/// E-APPTALK.W2: the Reply recipe's example is one item reply-<id>, status word reply, not waiting on the
/// owner; the Command ran recipe's example pairs each command with its <id>-end answer (Done, Failed,
/// typed); the Refused call's command carries its end too; each is put by the real script.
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
    let id = reply["id"].as_str().unwrap();
    assert!(regex::Regex::new(r"^reply-m[0-9]{1,9}$").unwrap().is_match(id), "{id}");
    assert_eq!((reply["status"]["word"].as_str(), reply["needs-you"].as_bool()), (Some("reply"), Some(false)));
    let s = started();
    let f = s.folders();
    s.put(&reply);
    for title in ["### Command ran", "### Refused call"] {
        let item = block(title);
        let actions = item["actions"].as_array().unwrap();
        let commands: Vec<_> = actions.iter().filter(|a| a["level"] != "predefined").collect();
        assert!(!commands.is_empty(), "{title} has a command");
        for c in commands {
            let cid = c["id"].as_str().unwrap();
            assert!(cid.len() <= 21, "{title}: {cid} leaves no room for its end");
            let end = actions.iter().find(|a| a["id"] == format!("{cid}-end").as_str()).unwrap_or_else(|| panic!("{title}: {cid} has no end"));
            assert_eq!((end["level"].as_str(), end["kind"].as_str(), end["typed"].as_bool()), (Some("predefined"), Some("answer"), Some(true)));
            assert_eq!(end["prompt"], "How did it go?");
            assert_eq!(end["choices"], serde_json::json!(["Done", "Failed"]));
        }
        let text = item.to_string().replace("<main checkout>", &f[0]).replace("<worktree>", &f[1]);
        s.put(&serde_json::from_str(&text).unwrap());
    }
    assert_eq!(s.ids().len(), 3);
}
