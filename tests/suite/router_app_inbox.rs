//! The owner's inbox (E-APPTALK.W3, DEC-90): `scripts/router-app.sh inbox wait`, as a router started
//! outside the app runs it. The app writes each checked owner line as one file in
//! `<app folder>/router/<key>/inbox/`; the wait checks every file and folder, prints the line of each
//! good file and moves it to `read/`, and moves each other one to `refused/`, never printing it.
//! Every case copies the shipped script into its own temp main checkout and runs it as a process with
//! HOME at a temp folder, so the owner's own app folder is never touched.
compiled!();
use sha2::{Digest, Sha256};
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Output, Stdio};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tempfile::TempDir;

use crate::common;

fn root() -> &'static Path {
    Path::new(env!("CARGO_MANIFEST_DIR"))
}

/// A temp main checkout with the script, a store (`.router/app/store.db`, E-APPHIST.W1) holding one answer item, and a
/// HOME whose app folder stands (the app has run once).
struct Inbox {
    d: TempDir,
}

const ITEM: &str = r#"{"schema":"item/v2","code":"plan","type":"notice","name":"Read the plan","description":[],"status":"to-read","badges":[],"links":[],"actions":[{"id":"go","label":"Go","level":"predefined","kind":"answer","prompt":"Go on?","choices":["Yes","Not now"],"typed":false},{"id":"say","label":"Say","level":"predefined","kind":"answer","prompt":"Anything?","choices":["Nothing now"],"typed":true}],"needs-user":true}"#;

fn git(dir: &Path, path: &str, args: &[&str]) {
    let o = common::cmd("git").args(args).current_dir(dir).env("PATH", path).envs(common::TESTER).output().unwrap();
    assert!(o.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&o.stderr));
}

fn mode(p: &Path, m: u32) {
    std::fs::set_permissions(p, std::fs::Permissions::from_mode(m)).unwrap();
}

fn now_ms() -> u128 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_millis()
}

impl Inbox {
    fn new() -> Self {
        let d = TempDir::new().unwrap();
        let main = d.path().join("main");
        std::fs::create_dir_all(main.join("scripts")).unwrap();
        std::fs::copy(root().join("scripts/router-app.sh"), main.join("scripts/router-app.sh")).unwrap();
        common::git_shim(&d.path().join("shim"));
        let s = Inbox { d };
        git(&main, &s.path(), &["init", "-q", "-b", "main"]);
        mode(&s.home(), 0o700);
        std::fs::create_dir_all(s.base()).unwrap();
        let (code, out) = s.run(&["start", "router-test"]);
        assert_eq!(code, Some(0), "{out}");
        std::fs::create_dir_all(s.main().join(".router/app/items")).unwrap();
        std::fs::write(s.main().join(".router/app/items/plan.json"), ITEM).unwrap();
        let (code, out) = s.run(&["item", "put", "plan"]);
        assert_eq!(code, Some(0), "{out}");
        s
    }

    fn path(&self) -> String {
        common::path_with(self.d.path().join("shim"))
    }

    fn main(&self) -> PathBuf {
        self.d.path().join("main").canonicalize().unwrap()
    }

    fn home(&self) -> PathBuf {
        let h = self.d.path().join("home");
        std::fs::create_dir_all(&h).unwrap();
        h.canonicalize().unwrap()
    }

    /// Electron's userData for productName Keel, as the script finds it.
    fn base(&self) -> PathBuf {
        if cfg!(target_os = "macos") {
            self.home().join("Library/Application Support/Keel")
        } else {
            self.home().join(".config/Keel")
        }
    }

    /// The app's project key: the first 12 hex of sha256 of the main checkout's real path (args.ts projectKey).
    fn key(&self) -> String {
        let h = Sha256::digest(self.main().to_str().unwrap().as_bytes());
        h.iter().map(|b| format!("{b:02x}")).collect::<String>()[..12].to_string()
    }

    fn inbox(&self) -> PathBuf {
        self.base().join("router").join(self.key()).join("inbox")
    }

    /// The inbox as the app makes it: each folder 0700.
    fn make(&self) -> PathBuf {
        let i = self.inbox();
        std::fs::create_dir_all(&i).unwrap();
        for p in [self.base().join("router"), self.base().join("router").join(self.key()), i.clone()] {
            mode(&p, 0o700);
        }
        i
    }

    fn cmd(&self, args: &[&str]) -> Command {
        let mut c = common::cmd("sh");
        c.arg(self.main().join("scripts/router-app.sh")).args(args).env("PATH", self.path()).env("HOME", self.home()).current_dir(self.d.path());
        c
    }

    fn run(&self, args: &[&str]) -> (Option<i32>, String) {
        let o = self.cmd(args).output().unwrap();
        (o.status.code(), format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr)))
    }

    /// One pass of the wait (cap 0): what it printed on stdout and stderr, and its exit.
    fn once(&self) -> Output {
        self.cmd(&["inbox", "wait"]).env("ROUTER_APP_INBOX_MAX", "0").env("ROUTER_APP_INBOX_POLL", "1").output().unwrap()
    }

    fn once_home(&self, home: &Path) -> Output {
        self.cmd(&["inbox", "wait"]).env("HOME", home).env("ROUTER_APP_INBOX_MAX", "0").env("ROUTER_APP_INBOX_POLL", "1").output().unwrap()
    }

    fn waiting(&self, cap: &str) -> Child {
        self.cmd(&["inbox", "wait"])
            .env("ROUTER_APP_INBOX_MAX", cap)
            .env("ROUTER_APP_INBOX_POLL", "1")
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap()
    }

    /// A file named as the app names it, written ms milliseconds ago.
    fn name_at(kind: char, n: u32, ago_ms: i128) -> String {
        format!("{}-{kind}-{n:08x}.line", (now_ms() as i128 - ago_ms))
    }

    /// Write `bytes` as the app writes them: 0600, in the inbox.
    fn put(&self, name: &str, bytes: &[u8]) -> PathBuf {
        let p = self.make().join(name);
        std::fs::write(&p, bytes).unwrap();
        mode(&p, 0o600);
        p
    }
}

fn out(o: &Output) -> String {
    String::from_utf8_lossy(&o.stdout).to_string()
}

fn err(o: &Output) -> String {
    String::from_utf8_lossy(&o.stderr).to_string()
}

fn names(dir: &Path) -> Vec<String> {
    let mut v: Vec<String> = match std::fs::read_dir(dir) {
        Ok(r) => r.map(|e| e.unwrap().file_name().to_string_lossy().to_string()).collect(),
        Err(_) => vec![],
    };
    v.sort();
    v
}

fn listening(i: &Inbox) -> serde_json::Value {
    serde_json::from_str(&std::fs::read_to_string(i.inbox().join(".listening")).unwrap()).unwrap()
}

#[test]
fn an_answer_and_a_message_print_their_exact_lines_in_write_order_and_move_to_read() {
    let i = Inbox::new();
    let a = Inbox::name_at('a', 1, 2000);
    let m = Inbox::name_at('m', 2, 1000);
    i.put(&m, "Owner (app): message m3: Also look at the slow test run\n".as_bytes());
    i.put(&a, b"Owner (app): plan go: Yes\n");
    let o = i.once();
    assert_eq!(o.status.code(), Some(0), "{}", err(&o));
    assert_eq!(out(&o), "Owner (app): plan go: Yes\nOwner (app): message m3: Also look at the slow test run\n");
    assert_eq!(names(&i.inbox().join("read")), vec![a.clone(), m.clone()]);
    assert_eq!(names(&i.inbox()), vec![".listening", "read", "refused"]);
    // The read file is the app's own, unchanged; the mark says the wait ended.
    assert_eq!(std::fs::read(i.inbox().join("read").join(&a)).unwrap(), b"Owner (app): plan go: Yes\n");
    let l = listening(&i);
    assert!(l["ended"].as_u64().is_some() && l["pid"].as_u64().is_some(), "{l}");
}

#[test]
fn a_typed_answer_and_a_choice_of_a_typed_action_pass() {
    let i = Inbox::new();
    i.put(&Inbox::name_at('a', 1, 3000), "Owner (app): plan say: look at W3: the inbox\n".as_bytes());
    i.put(&Inbox::name_at('a', 2, 2000), b"Owner (app): plan say: Nothing now\n");
    let o = i.once();
    assert_eq!(out(&o), "Owner (app): plan say: look at W3: the inbox\nOwner (app): plan say: Nothing now\n", "{}", err(&o));
}

#[test]
fn the_folder_found_from_home_is_the_apps_and_its_missing_parts_are_made_0700() {
    let i = Inbox::new();
    assert!(!i.inbox().exists());
    let o = i.once();
    assert_eq!(o.status.code(), Some(1), "{}", err(&o));
    assert_eq!(out(&o), "TIMEOUT kind=app-inbox waited=0m\n");
    for p in [i.base().join("router"), i.base().join("router").join(i.key()), i.inbox(), i.inbox().join("read"), i.inbox().join("refused")] {
        assert_eq!(std::fs::metadata(&p).unwrap().permissions().mode() & 0o777, 0o700, "{}", p.display());
    }
    // No app folder: the app never ran, and nothing is made.
    let bare = i.d.path().join("bare");
    std::fs::create_dir_all(&bare).unwrap();
    mode(&bare, 0o700);
    let o = i.once_home(&bare.canonicalize().unwrap());
    assert_eq!(o.status.code(), Some(2));
    assert_eq!(out(&o), "");
    assert!(err(&o).contains("is missing: open the app once"), "{}", err(&o));
    assert_eq!(names(&bare), Vec::<String>::new());
}

#[test]
fn while_it_waits_the_listening_mark_names_it_and_a_file_wakes_it() {
    let i = Inbox::new();
    i.make();
    let c = i.waiting("60");
    let pid = c.id() as u64;
    let deadline = Instant::now() + Duration::from_secs(20);
    while !(i.inbox().join(".listening").exists() && listening(&i)["pid"].as_u64() == Some(pid)) {
        assert!(Instant::now() < deadline, "no .listening mark");
        std::thread::sleep(Duration::from_millis(50));
    }
    let l = listening(&i);
    assert!(l["since"].as_u64().is_some() && l["started"].is_string() && l.get("ended").is_none(), "{l}");
    assert_eq!(std::fs::symlink_metadata(i.inbox().join(".listening")).unwrap().permissions().mode() & 0o777, 0o600);
    i.put(&Inbox::name_at('m', 7, 0), b"Owner (app): message m1: are you there?\n");
    let o = c.wait_with_output().unwrap();
    assert_eq!(o.status.code(), Some(0), "{}", err(&o));
    assert_eq!(out(&o), "Owner (app): message m1: are you there?\n");
    assert_eq!(listening(&i)["pid"].as_u64(), Some(pid));
    assert!(listening(&i)["ended"].as_u64().is_some());
}

#[test]
fn two_waits_at_once_print_one_file_once() {
    let i = Inbox::new();
    i.make();
    let a = i.waiting("8");
    let b = i.waiting("8");
    std::thread::sleep(Duration::from_millis(1500));
    i.put(&Inbox::name_at('m', 9, 0), b"Owner (app): message m4: once\n");
    let (oa, ob) = (a.wait_with_output().unwrap(), b.wait_with_output().unwrap());
    let all = format!("{}{}", out(&oa), out(&ob));
    assert_eq!(all.matches("Owner (app): message m4: once").count(), 1, "{all}");
    assert_eq!(names(&i.inbox().join("read")).len(), 1);
}

/// A folder the check refuses: the whole wait refuses (exit 2), prints no line and moves nothing.
fn folder_refused(i: &Inbox, o: &Output, why: &str, file: &Path) {
    assert_eq!(o.status.code(), Some(2), "{}{}", out(o), err(o));
    assert_eq!(out(o), "", "nothing printed");
    assert!(err(o).contains(why), "{}", err(o));
    assert!(std::fs::symlink_metadata(file).is_ok(), "the file stays where it was");
    let _ = i;
}

#[test]
fn a_symlinked_inbox_is_refused() {
    let i = Inbox::new();
    let elsewhere = i.d.path().join("elsewhere");
    std::fs::create_dir_all(&elsewhere).unwrap();
    mode(&elsewhere, 0o700);
    i.make();
    std::fs::remove_dir(i.inbox()).unwrap();
    std::os::unix::fs::symlink(&elsewhere, i.inbox()).unwrap();
    let f = elsewhere.join(Inbox::name_at('m', 1, 0));
    std::fs::write(&f, b"Owner (app): message m1: SECRET-1\n").unwrap();
    mode(&f, 0o600);
    folder_refused(&i, &i.once(), "is a symlink", &f);
}

#[test]
fn a_symlink_at_a_step_above_the_inbox_is_refused() {
    let i = Inbox::new();
    let real = i.d.path().join("real-keel");
    std::fs::rename(i.base(), &real).unwrap();
    std::os::unix::fs::symlink(&real, i.base()).unwrap();
    let f = i.put(&Inbox::name_at('m', 1, 0), b"Owner (app): message m1: SECRET-2\n");
    folder_refused(&i, &i.once(), "is a symlink", &f);
}

#[test]
fn an_inbox_not_0700_is_refused() {
    let i = Inbox::new();
    let f = i.put(&Inbox::name_at('m', 1, 0), b"Owner (app): message m1: SECRET-3\n");
    mode(&i.inbox(), 0o755);
    folder_refused(&i, &i.once(), "is not 700", &f);
    mode(&i.inbox(), 0o770);
    folder_refused(&i, &i.once(), "can be written by others", &f);
}

#[test]
fn a_step_written_by_others_or_not_yours_is_refused() {
    let i = Inbox::new();
    let f = i.put(&Inbox::name_at('m', 1, 0), b"Owner (app): message m1: SECRET-4\n");
    mode(&i.base(), 0o777);
    folder_refused(&i, &i.once(), "can be written by others", &f);
    mode(&i.base(), 0o755);
    // HOME at a folder root owns: the one owner predicate every step and file shares.
    let o = i.once_home(Path::new("/usr"));
    assert_eq!(o.status.code(), Some(2));
    assert_eq!(out(&o), "");
    assert!(err(&o).contains("/usr is not yours"), "{}", err(&o));
}

/// One file the check refuses: the wait prints its REFUSED line (never its content), moves it to refused/
/// with its why beside it, and leaves the inbox clean.
fn refused(i: &Inbox, name: &str, why: &str) {
    let o = i.once();
    let shown = if regex::Regex::new(r"^[0-9]{13}-[amr]-[0-9a-f]{8}\.line$").unwrap().is_match(name) { name } else { "a file" };
    assert_eq!(out(&o), format!("REFUSED {shown}: {why}\n"), "{}", err(&o));
    assert_eq!(o.status.code(), Some(0), "a refusal wakes the router");
    assert!(!out(&o).contains("SECRET"));
    assert!(std::fs::symlink_metadata(i.inbox().join("refused").join(name)).is_ok(), "moved to refused/");
    assert!(std::fs::symlink_metadata(i.inbox().join(name)).is_err());
    assert_eq!(names(&i.inbox().join("read")), Vec::<String>::new());
    if shown != "a file" {
        assert_eq!(std::fs::read_to_string(i.inbox().join("refused").join(format!("{name}.why"))).unwrap(), format!("{why}\n"));
    }
}

#[test]
fn a_file_0644_is_refused() {
    let i = Inbox::new();
    let n = Inbox::name_at('m', 1, 0);
    mode(&i.put(&n, b"Owner (app): message m1: SECRET\n"), 0o644);
    refused(&i, &n, "it is not 0600");
}

#[test]
fn a_file_with_two_links_is_refused() {
    let i = Inbox::new();
    let n = Inbox::name_at('m', 1, 0);
    let f = i.put(&n, b"Owner (app): message m1: SECRET\n");
    std::fs::hard_link(&f, i.d.path().join("other-link")).unwrap();
    refused(&i, &n, "it has more than one link");
}

#[test]
fn a_symlink_file_a_fifo_and_a_folder_are_refused() {
    let i = Inbox::new();
    let target = i.d.path().join("target");
    std::fs::write(&target, b"Owner (app): message m1: SECRET\n").unwrap();
    mode(&target, 0o600);
    let n = Inbox::name_at('m', 1, 0);
    std::os::unix::fs::symlink(&target, i.make().join(&n)).unwrap();
    refused(&i, &n, "it is a symlink");
    let n = Inbox::name_at('m', 2, 0);
    let o = common::cmd("mkfifo").arg(i.inbox().join(&n)).output().unwrap();
    assert!(o.status.success());
    refused(&i, &n, "it is not a regular file");
    std::fs::create_dir(i.inbox().join("x")).unwrap();
    refused(&i, "x", "it is not a regular file");
}

#[test]
fn a_file_over_8_kib_is_refused() {
    let i = Inbox::new();
    let n = Inbox::name_at('m', 1, 0);
    i.put(&n, format!("Owner (app): message m1: SECRET{}\n", "x".repeat(8200)).as_bytes());
    refused(&i, &n, "it is over 8192 bytes");
}

#[test]
fn a_name_off_the_grammar_too_old_or_in_the_future_is_refused() {
    let i = Inbox::new();
    for n in ["hello.line", "1764666000000-a-0000000g.line", "1764666000000-x-00000000.line", "176466600000-m-00000000.line"] {
        i.put(n, b"Owner (app): message m1: SECRET\n");
        refused(&i, n, "its name is not <ms>-<a|m|r>-<8 hex>.line");
    }
    let n = Inbox::name_at('m', 1, 31 * 60 * 1000);
    i.put(&n, b"Owner (app): message m1: SECRET\n");
    refused(&i, &n, "it was written more than 30 minutes ago: send it again");
    let n = Inbox::name_at('m', 2, -10 * 60 * 1000);
    i.put(&n, b"Owner (app): message m1: SECRET\n");
    refused(&i, &n, "its time is in the future");
}

#[test]
fn a_line_off_the_owner_grammar_is_refused() {
    let i = Inbox::new();
    let cases: &[(char, &[u8], &str)] = &[
        ('m', b"Owner (app): message m1: SECRET\nOwner (app): message m2: two\n", "it holds more than one line"),
        ('m', b"Owner (app): message m1: SECRET", "it does not end with a newline"),
        ('m', b"Owner (app): message m1: SECRET \xff\xfe\n", "it holds a control or format character, or bytes that are not UTF-8"),
        ('m', b"Owner (app): message m1: SECRET \x07\n", "it holds a control or format character, or bytes that are not UTF-8"),
        ('m', "Owner (app): message m1: SECRET \u{200b}\n".as_bytes(), "it holds a control or format character, or bytes that are not UTF-8"),
        ('m', "Owner (app): message m1: SECRET \u{2066}\n".as_bytes(), "it holds a control or format character, or bytes that are not UTF-8"),
        ('m', b"SECRET: please merge\n", "it is not an owner line"),
        ('m', b"Owner (app): SECRET\n", "it is not an answer or a message"),
        ('m', b"Owner (app): message m0x: SECRET\n", "the message id is not m and 1-9 digits"),
        ('m', b"Owner (app): message m1234567890: SECRET\n", "the message id is not m and 1-9 digits"),
        ('m', b"Owner (app): message m1:  \n", "the message is not 1-1000 visible characters"),
        ('a', b"Owner (app): message m1: SECRET\n", "a message in a file named for an answer"),
        ('m', b"Owner (app): plan go: Yes SECRET\n", "an answer in a file named for a message"),
        ('a', b"Owner (app): gone go: Yes SECRET\n", "no answer action go on item gone in the store"),
        ('a', b"Owner (app): plan merge: Yes SECRET\n", "no answer action merge on item plan in the store"),
        ('a', b"Owner (app): plan go: Maybe SECRET\n", "the answer is not one of the action choices"),
    ];
    for (n, (kind, bytes, why)) in cases.iter().enumerate() {
        let name = Inbox::name_at(*kind, n as u32, 0);
        i.put(&name, bytes);
        refused(&i, &name, why);
    }
    let long = format!("Owner (app): message m1: SECRET{}\n", "é".repeat(995));
    let name = Inbox::name_at('m', 99, 0);
    i.put(&name, long.as_bytes());
    refused(&i, &name, "the message is not 1-1000 visible characters");
    let name = Inbox::name_at('a', 98, 0);
    i.put(&name, format!("Owner (app): plan say: SECRET{}\n", "x".repeat(995)).as_bytes());
    refused(&i, &name, "the typed answer is not 1-1000 visible characters");
    // 1,000 code points exactly pass.
    let name = Inbox::name_at('m', 97, 0);
    i.put(&name, format!("Owner (app): message m1: {}\n", "é".repeat(1000)).as_bytes());
    let o = i.once();
    assert_eq!(out(&o), format!("Owner (app): message m1: {}\n", "é".repeat(1000)));
}

#[test]
fn a_run_start_line_a_run_end_line_and_their_tail_print_and_move_to_read() {
    let i = Inbox::new();
    let m = i.main().display().to_string();
    let started = Inbox::name_at('r', 1, 2000);
    i.put(&started, format!("App: run plan go started: output {m}/.router/out/go.log\n").as_bytes());
    let ended = Inbox::name_at('r', 2, 1000);
    i.put(&ended, format!("App: run plan go ended: timed-out exit none after 240s; output {m}/.router/out/go.log\n| one\n| two\n").as_bytes());
    let o = i.once();
    assert_eq!(o.status.code(), Some(0), "{}", err(&o));
    assert_eq!(
        out(&o),
        format!(
            "App: run plan go started: output {m}/.router/out/go.log\nApp: run plan go ended: timed-out exit none after 240s; output {m}/.router/out/go.log\n| one\n| two\n"
        )
    );
    // One line each, moved whole: the tail lines travel with the end line's file.
    assert_eq!(names(&i.inbox().join("read")), vec![started, ended]);
    assert_eq!(names(&i.inbox().join("refused")), Vec::<String>::new());
}

#[test]
fn an_end_line_with_ten_tail_lines_prints_and_one_with_eleven_is_refused() {
    let i = Inbox::new();
    let m = i.main().display().to_string();
    let ten = Inbox::name_at('r', 1, 1000);
    i.put(&ten, format!("App: run plan go ended: done exit 7 after 3s; output {m}/.router/out/a\n{}", "| t\n".repeat(10)).as_bytes());
    let o = i.once();
    assert_eq!(o.status.code(), Some(0), "{}", err(&o));
    assert!(out(&o).starts_with("App: run plan go ended: done exit 7 after 3s; output "), "{}", out(&o));
    assert_eq!(out(&o).matches("\n| t").count(), 10);
    let eleven = Inbox::name_at('r', 2, 0);
    i.put(&eleven, format!("App: run plan go ended: done exit 0 after 1s; output {m}/.router/out/a\n{}", "| t\n".repeat(11)).as_bytes());
    // The ten-line file is already in read/, so refuse the eleventh here rather than through the helper.
    let o = i.once();
    assert_eq!(out(&o), format!("REFUSED {eleven}: it holds more than eleven lines\n"));
    assert_eq!(o.status.code(), Some(0), "{}", err(&o));
    assert!(std::fs::symlink_metadata(i.inbox().join("refused").join(&eleven)).is_ok(), "moved to refused/");
}

#[test]
fn a_run_line_off_the_grammar_is_refused() {
    let i = Inbox::new();
    let m = i.main().display().to_string();
    let not_under = format!("its output is not under {m}/.router/out/");
    let cases: Vec<(String, &str)> = vec![
        ("Owner (app): plan go: Yes\n".into(), "an owner line in a file named for a run"),
        ("Run the app\n".into(), "it is not a run line"),
        ("App: run plan go\n".into(), "it is not a start or end line"),
        (format!("App: run plan go jumped: output {m}/.router/out/a\n"), "it is not a start or end line"),
        (format!("App: run plan go started: {m}/.router/out/a\n"), "it is not a start or end line"),
        ("App: run plan go started: output /tmp/a\n".to_string(), &not_under),
        (format!("App: run plan go started: output {m}/.router/out/../a\n"), &not_under),
        (format!("App: run plan go started: output {m}/.router/data/a\n"), &not_under),
        (
            format!("App: run plan go ended: weird exit 0 after 1s; output {m}/.router/out/a\n"),
            "it is not an end line: ended: <state> exit <0-255|none> after <seconds>s; output <path>",
        ),
        (format!("App: run plan go ended: done exit 256 after 1s; output {m}/.router/out/a\n"), "the exit code is over 255"),
        (
            "App: run plan go ended: stopped exit 3 after 1s\n".to_string(),
            "it is not an end line: ended: <state> exit <0-255|none> after <seconds>s; output <path>",
        ),
        (format!("App: run plan go started: output {m}/.router/out/a\n|a\n"), "a tail line is not \"| \" and at most 200 characters"),
        (format!("App: run plan go started: output {m}/.router/out/a\n| {}\n", "x".repeat(201)), "a tail line is not \"| \" and at most 200 characters"),
        (format!("App: run plan go started: output {m}/.router/out/a\n| a\tb\n"), "it holds a control or format character, or bytes that are not UTF-8"),
        (format!("App: run plan go started: output {m}/.router/out/a"), "it does not end with a newline"),
    ];
    for (n, (bytes, why)) in cases.iter().enumerate() {
        let name = Inbox::name_at('r', n as u32, 0);
        i.put(&name, bytes.as_bytes());
        refused(&i, &name, why);
    }
    // A file named for a message holds a run line: it is not an owner line either way.
    let name = Inbox::name_at('m', 90, 0);
    i.put(&name, format!("App: run plan go started: output {m}/.router/out/a\n").as_bytes());
    refused(&i, &name, "it is not an owner line");
    // A run line in an answer file is not an owner line either.
    let name = Inbox::name_at('a', 91, 0);
    i.put(&name, format!("App: run plan go started: output {m}/.router/out/a\n").as_bytes());
    refused(&i, &name, "it is not an owner line");
}

#[test]
fn an_answer_to_an_item_taken_down_is_refused_and_a_good_file_beside_a_refused_one_still_prints() {
    let i = Inbox::new();
    let good = Inbox::name_at('m', 1, 1000);
    let gone = Inbox::name_at('a', 2, 0);
    i.put(&good, b"Owner (app): message m5: fine\n");
    i.put(&gone, b"Owner (app): plan go: Yes\n");
    let (code, o) = i.run(&["item", "del", "plan"]);
    assert_eq!(code, Some(0), "{o}");
    let o = i.once();
    assert_eq!(out(&o), format!("Owner (app): message m5: fine\nREFUSED {gone}: no answer action go on item plan in the store\n"));
    assert_eq!(names(&i.inbox().join("read")), vec![good]);
}

#[test]
fn inbox_takes_only_wait() {
    let i = Inbox::new();
    for args in [&["inbox"][..], &["inbox", "put"], &["inbox", "wait", "5"], &["inbox", "status"]] {
        let (code, o) = i.run(args);
        assert_eq!(code, Some(2), "{args:?}: {o}");
        assert!(o.contains("router-app: inbox wait"), "{o}");
    }
    let o = i.cmd(&["inbox", "wait"]).env("ROUTER_APP_INBOX_MAX", "soon").output().unwrap();
    assert_eq!(o.status.code(), Some(2));
    let o = i.cmd(&["inbox", "wait"]).env("HOME", "relative/home").output().unwrap();
    assert_eq!(o.status.code(), Some(2));
    assert!(err(&o).contains("HOME must be an absolute path"));
}

/// A shim for `tool` in the test's PATH: `body` runs with REAL set to the real tool's path.
fn shim(i: &Inbox, tool: &str, body: &str) {
    let real = String::from_utf8(common::cmd("sh").args(["-c", &format!("command -v {tool}")]).output().unwrap().stdout).unwrap();
    let p = i.d.path().join("shim").join(tool);
    std::fs::write(&p, format!("#!/bin/sh\nREAL={}\n{body}", common::sh_quote(real.trim()))).unwrap();
    mode(&p, 0o755);
}

/// A `stat` that, the first time it reports a waiting .line file itself (the checks before the open), runs `act`
/// on it ($f): the swap the checks cannot see.
fn swap_after_check(i: &Inbox, act: &str) {
    let mark = i.d.path().join("swapped");
    shim(
        i,
        "stat",
        &format!(
            "\"$REAL\" \"$@\" || exit $?\nfor f; do :; done\ncase \"$f\" in */read/*|*/refused/*) exit 0;; */inbox/*.line) ;; *) exit 0;; esac\n\
             [ ! -e {m} ] || exit 0\n: > {m}\n{act}\n",
            m = common::sh_quote(mark.to_str().unwrap())
        ),
    );
}

/// The wait run once, killed if it has not ended in 20 s: (ended by itself, its output).
fn once_bounded(i: &Inbox) -> (bool, Output) {
    let mut c = i
        .cmd(&["inbox", "wait"])
        .env("ROUTER_APP_INBOX_MAX", "0")
        .env("ROUTER_APP_INBOX_POLL", "1")
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    let deadline = Instant::now() + Duration::from_secs(20);
    while c.try_wait().unwrap().is_none() {
        if Instant::now() > deadline {
            let _ = c.kill();
            return (false, c.wait_with_output().unwrap());
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    (true, c.wait_with_output().unwrap())
}

#[test]
fn a_name_whose_time_starts_with_0_and_holds_8_or_9_is_refused_as_old_not_a_dead_wait() {
    // Review round 1, I1: $(( )) read 0000000009 as octal and the wait died with no line, leaving the file.
    let i = Inbox::new();
    let n = "0000000009123-m-0123abcd.line";
    i.put(n, b"Owner (app): message m1: SECRET\n");
    refused(&i, n, "it was written more than 30 minutes ago: send it again");
    let n = "0000000089999-a-0123abcd.line";
    i.put(n, b"Owner (app): plan go: Yes SECRET\n");
    refused(&i, n, "it was written more than 30 minutes ago: send it again");
}

#[test]
fn a_fifo_swapped_in_after_the_checks_is_refused_and_never_stalls_the_wait() {
    // Review round 1, I2: the open of a FIFO swapped in between the checks and the open blocked forever.
    let i = Inbox::new();
    let n = Inbox::name_at('m', 1, 0);
    i.put(&n, b"Owner (app): message m1: SECRET\n");
    swap_after_check(&i, "rm -f \"$f\" && mkfifo -m 600 \"$f\"");
    let (ended, o) = once_bounded(&i);
    assert!(ended, "the wait stalled on the FIFO: {}{}", out(&o), err(&o));
    assert_eq!(out(&o), format!("REFUSED {n}: it changed while it was opened\n"), "{}", err(&o));
    assert!(std::fs::symlink_metadata(i.inbox().join("refused").join(&n)).is_ok());
    assert_eq!(names(&i.inbox().join("read")), Vec::<String>::new());
}

#[test]
fn a_link_or_a_mode_change_made_after_the_checks_is_refused_on_the_open_file() {
    // Independent read, low (a): links and mode were checked by lstat before the open only, never on the open file.
    let i = Inbox::new();
    let n = Inbox::name_at('m', 1, 0);
    i.put(&n, b"Owner (app): message m1: SECRET\n");
    let other = i.d.path().join("other-link");
    swap_after_check(&i, &format!("ln \"$f\" {}", common::sh_quote(other.to_str().unwrap())));
    let (ended, o) = once_bounded(&i);
    assert!(ended);
    assert_eq!(out(&o), format!("REFUSED {n}: it has more than one link\n"), "{}", err(&o));
    std::fs::remove_file(i.d.path().join("swapped")).unwrap();
    let n = Inbox::name_at('m', 2, 0);
    i.put(&n, b"Owner (app): message m2: SECRET\n");
    swap_after_check(&i, "chmod 644 \"$f\"");
    let (ended, o) = once_bounded(&i);
    assert!(ended);
    assert_eq!(out(&o), format!("REFUSED {n}: it is not 0600\n"), "{}", err(&o));
    assert_eq!(names(&i.inbox().join("read")), Vec::<String>::new());
}

/// The store's file and every name in its folder, as they are: a wait only ever reads them.
fn store_state(i: &Inbox) -> (Vec<u8>, std::time::SystemTime, Vec<String>) {
    let db = i.main().join(".router/app/store.db");
    (std::fs::read(&db).unwrap(), std::fs::metadata(&db).unwrap().modified().unwrap(), names(&i.main().join(".router/app")))
}

#[test]
fn an_empty_inbox_never_reads_the_store_and_a_file_reads_it_once() {
    // Review round 1, I3: every poll read the whole store, even with nothing to take. Now one read-only items query
    // per poll that has a file to judge: a sqlite3 shim logs each call's arguments.
    let i = Inbox::new();
    i.make();
    let log = i.d.path().join("sqlite3.log");
    shim(&i, "sqlite3", &format!("printf '%s\\n' \"$*\" >> {}\nexec \"$REAL\" \"$@\"\n", common::sh_quote(log.to_str().unwrap())));
    let before = store_state(&i);
    let o = i.cmd(&["inbox", "wait"]).env("ROUTER_APP_INBOX_MAX", "2").env("ROUTER_APP_INBOX_POLL", "1").output().unwrap();
    assert_eq!(o.status.code(), Some(1), "{}", err(&o));
    assert!(std::fs::read_to_string(&log).unwrap_or_default().is_empty(), "an empty poll read the store");
    i.put(&Inbox::name_at('a', 1, 2000), b"Owner (app): plan go: Yes\n");
    i.put(&Inbox::name_at('m', 2, 1000), b"Owner (app): message m1: hi\n");
    let o = i.once();
    assert_eq!(out(&o), "Owner (app): plan go: Yes\nOwner (app): message m1: hi\n", "{}", err(&o));
    let calls = std::fs::read_to_string(&log).unwrap();
    assert_eq!(calls.lines().filter(|l| l.contains("-readonly") && l.contains("-json") && l.contains("store.db")).count(), 1, "{calls}");
    assert!(calls.lines().all(|l| l.contains("-readonly")), "a call of the wait could write the store: {calls}");
    // the wait never writes the store, and makes no file in its folder (the items reach the check through a descriptor)
    assert!(store_state(&i) == before, "the wait changed store.db or left a file beside it");
}

/// No store means no item: an answer is refused (its action is nowhere), and a message, which names no item, still passes;
/// the wait makes no store. The same for a store of another schema, a file that is no database, a link in place of the
/// store, and a store with the item taken down: no item, so no answer, and the file is never changed.
#[test]
fn no_store_or_an_unreadable_one_means_no_item_so_an_answer_is_refused_and_a_message_passes() {
    type Make = Box<dyn Fn(&Inbox)>;
    let cases: [(&str, Make); 5] = [
        ("no store", Box::new(|i| std::fs::remove_file(i.main().join(".router/app/store.db")).unwrap())),
        ("schema 2", Box::new(|i| common::sqlite_exec(&i.main().join(".router/app/store.db"), "UPDATE meta SET value = '2' WHERE key = 'schema'"))),
        (
            "not a database",
            Box::new(|i| std::fs::write(i.main().join(".router/app/store.db"), "this is not a database at all, just text, longer than a header\n").unwrap()),
        ),
        (
            "a link",
            Box::new(|i| {
                let db = i.main().join(".router/app/store.db");
                let moved = i.d.path().join("moved.db");
                std::fs::rename(&db, &moved).unwrap();
                std::os::unix::fs::symlink(&moved, &db).unwrap();
            }),
        ),
        (
            "the item taken down",
            Box::new(|i| common::sqlite_exec(&i.main().join(".router/app/store.db"), "UPDATE items SET removed_at = '2026-12-02T00:00:00+00:00'")),
        ),
    ];
    for (what, make) in cases {
        let i = Inbox::new();
        i.make();
        make(&i);
        let answer = Inbox::name_at('a', 1, 2000);
        let message = Inbox::name_at('m', 2, 1000);
        i.put(&answer, b"Owner (app): plan go: Yes\n");
        i.put(&message, b"Owner (app): message m1: hi\n");
        let was = std::fs::read(i.main().join(".router/app/store.db")).ok();
        let listing = names(&i.main().join(".router/app"));
        let o = i.once();
        assert_eq!(out(&o), format!("REFUSED {answer}: no answer action go on item plan in the store\nOwner (app): message m1: hi\n"), "{what}: {}", err(&o));
        assert_eq!(std::fs::read(i.main().join(".router/app/store.db")).ok(), was, "{what}: the wait changed the store");
        assert_eq!(names(&i.main().join(".router/app")), listing, "{what}: the wait made a file in the app folder");
    }
}
