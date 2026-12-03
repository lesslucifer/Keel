//! E-RGUARD.W2: the router's owner-notify sender, spawned as the router runs it.
//! The script posts one message to the paired Telegram bot and prints its id; these tests
//! pin its failure line, the no-redirection rule, the update-log lines, the body parse, and
//! that neither the credential nor the chat id reaches stdout or stderr.
//!
//! E-APPLIST.W3: before it sends, the sender writes the router's alert line (and a question line)
//! through its sibling `scripts/router-app.sh`, which finds the store (`.router/app/store.db`, E-APPHIST.W1) from its own directory.
//! So every case runs copies of both scripts in its own temp git repo: no test reaches a real
//! checkout's `.router/app/`. The body's header parse is driven as a unit through python3.
//!
//! E-WSANDBOX.W2 (owner q2): the 14 tests that bound a loopback mock API were deleted completely,
//! with their helpers, and no replacement was invented.
compiled!();

use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::time::{Duration, Instant};

use tempfile::TempDir;

use crate::common;

/// A credential-shaped fake. The sender must never print it; a test failure never formats it.
const TOKEN: &str = "123456789:AAHfakeTOKENfakeTOKENfakeTOKENfake00";
// Long enough that no timestamp, pid, port or line number in a log can hold it by chance (E-APPCHECK.W1:
// "4242" did, 1 run in 3).
const CHAT: &str = "-1009876543217";

/// An address nothing answers on without binding a port (a worker's bind was refused when these
/// tests were written; the port tests are gone, E-WSANDBOX.W2): a send to it fails after the
/// sender's log writes, so the lines can be judged with no mock.
const UNREACHED: &str = "http://127.0.0.1:9";

fn root() -> &'static Path {
    Path::new(env!("CARGO_MANIFEST_DIR"))
}

fn git(dir: &Path, args: &[&str]) {
    let o = common::cmd("git").args(args).current_dir(dir).envs(common::TESTER).output().unwrap();
    assert!(o.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&o.stderr));
}

/// A temp git repo that is also the sender's home: the channel state it reads (a token file and
/// the paired chat), copies of `scripts/notify-owner.py` and `scripts/router-app.sh`, and a git
/// shim (router-app.sh clears every GIT_*). Its store is `<dir>/.router/app/store.db`.
fn channel() -> TempDir {
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join(".env"), format!("TELEGRAM_BOT_TOKEN={TOKEN}\n")).unwrap();
    std::fs::write(dir.path().join("access.json"), format!(r#"{{"dmPolicy":"pairing","allowFrom":["{CHAT}"],"groups":{{}},"pending":{{}}}}"#)).unwrap();
    std::fs::create_dir_all(dir.path().join("scripts")).unwrap();
    for f in ["scripts/notify-owner.py", "scripts/router-app.sh"] {
        std::fs::copy(root().join(f), dir.path().join(f)).unwrap();
    }
    common::git_shim(&dir.path().join(".shim"));
    git(dir.path(), &["init", "-q", "-b", "main"]);
    dir
}

/// `channel()` with the update log started, as a router does at its start.
fn started() -> TempDir {
    let dir = channel();
    let o = app(&dir).args(["start", "test-router"]).output().unwrap();
    assert!(o.status.success(), "start failed: {}", String::from_utf8_lossy(&o.stderr));
    dir
}

/// The temp repo's copy of router-app.sh, as a test runs it directly.
fn app(dir: &TempDir) -> Command {
    let mut c = common::cmd("sh");
    c.arg(dir.path().join("scripts/router-app.sh")).env("PATH", common::path_with(dir.path().join(".shim"))).current_dir(dir.path());
    c
}

fn log_path(dir: &TempDir) -> PathBuf {
    dir.path().join(".router/app/store.db")
}

/// Every change row's line of the store, parsed (none while there is no store).
fn all_lines(dir: &TempDir) -> Vec<serde_json::Value> {
    if !log_path(dir).exists() {
        return Vec::new();
    }
    common::sqlite_rows(&log_path(dir), "SELECT line FROM changes ORDER BY seq")
        .iter()
        .map(|r| serde_json::from_str(r["line"].as_str().unwrap()).unwrap_or_else(|e| panic!("not one JSON line ({e}): {r}")))
        .collect()
}

/// The change rows after `start`, each parsed.
fn written(dir: &TempDir) -> Vec<serde_json::Value> {
    all_lines(dir).into_iter().skip(1).collect()
}

/// The sender spawned with HOME in the test's temp dir and no proxy, so a regression that falls
/// back to the default channel files can never read the real token, and no request leaves loopback;
/// bytecode off, so no run writes a cache into the checkout. It is the temp repo's copy, so its
/// sibling router-app.sh writes the temp repo's log.
fn sender(home: &Path) -> Command {
    let mut command = common::cmd(home.join("scripts/notify-owner.py"));
    command.env("HOME", home).env("PYTHONDONTWRITEBYTECODE", "1").env("PATH", common::path_with(home.join(".shim")));
    for proxy in ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy"] {
        command.env_remove(proxy);
    }
    command
}

/// Run the sender as the router does: the file itself, no interpreter named on the command line.
/// The KEEL_NOTIFY_* variables are the only redirection, and only this test sets them.
fn run_with(dir: &TempDir, args: &[&str], api_base: &str, extra: &[(&str, &str)]) -> Output {
    let mut command = sender(dir.path());
    command
        .args(args)
        .env("KEEL_NOTIFY_ENV", dir.path().join(".env"))
        .env("KEEL_NOTIFY_ACCESS", dir.path().join("access.json"))
        .env("KEEL_NOTIFY_API_BASE", api_base)
        .current_dir(dir.path())
        .stdin(Stdio::null());
    for (key, value) in extra {
        command.env(key, value);
    }
    command.output().unwrap()
}

fn run(dir: &TempDir, args: &[&str], api_base: &str) -> Output {
    run_with(dir, args, api_base, &[])
}

fn stdout(out: &Output) -> String {
    String::from_utf8(out.stdout.clone()).unwrap()
}

fn stderr(out: &Output) -> String {
    String::from_utf8(out.stderr.clone()).unwrap()
}

fn assert_no_credential(out: &Output) {
    let shown = stdout(out) + &stderr(out);
    assert!(!shown.contains(TOKEN), "the credential reached the output");
    assert!(!shown.contains(CHAT), "the chat id reached the output");
}

#[test]
fn a_missing_credential_is_one_line_naming_the_file_only() {
    let dir = channel();
    let missing = dir.path().join("absent.env");
    let out = sender(dir.path())
        .arg("--check")
        .env("KEEL_NOTIFY_ENV", &missing)
        .env("KEEL_NOTIFY_ACCESS", dir.path().join("access.json"))
        .env("KEEL_NOTIFY_API_BASE", "http://127.0.0.1:9")
        .current_dir(dir.path())
        .output()
        .unwrap();
    assert!(!out.status.success(), "a missing credential must fail");
    let problem = stderr(&out);
    assert_eq!(problem.lines().count(), 1, "a failure is one line: {problem:?}");
    assert!(problem.contains("absent.env"), "{problem}");
    assert_no_credential(&out);
}

#[test]
fn cleartext_http_is_refused_for_a_non_loopback_host() {
    let dir = channel();
    let out = run(&dir, &["--check"], "http://evil.invalid");
    assert!(!out.status.success(), "cleartext http to another host must be refused");
    let problem = stderr(&out);
    assert_eq!(problem.lines().count(), 1, "{problem:?}");
    assert!(problem.contains("https"), "{problem}");
    assert_no_credential(&out);
}

// E-APPLIST.W3 (K10, K12): the alert and question lines, written before Telegram, and the link.

fn write_body(dir: &TempDir, text: &str) -> PathBuf {
    let body = dir.path().join(".router/notify/owner.md");
    std::fs::create_dir_all(body.parent().unwrap()).unwrap();
    std::fs::write(&body, text).unwrap();
    body
}

/// The one-line failure of a send that never reached Telegram: it names the API.
fn assert_send_was_tried(out: &Output) {
    assert!(!out.status.success(), "a send to {UNREACHED} must fail");
    assert!(stderr(out).contains("Telegram API"), "the sender never tried the send: {}", stderr(out));
}

fn alert_lines(dir: &TempDir) -> Vec<serde_json::Value> {
    written(dir).into_iter().filter(|l| l["op"] == "alert").collect()
}

#[test]
fn a_body_naming_no_work_unit_has_no_link() {
    let dir = started();
    let preview = run(&dir, &["--dry-run", "Main is not pushed\ncd /keel && git push origin main"], UNREACHED);
    assert!(preview.status.success(), "dry run failed: {}", stderr(&preview));
    assert!(!stdout(&preview).contains("keel://"), "a body with no work unit got a link: {}", stdout(&preview));
    let out = run(&dir, &["--send", "Main is not pushed\ncd /keel && git push origin main"], UNREACHED);
    assert_send_was_tried(&out);
    let alerts = alert_lines(&dir);
    assert_eq!(alerts.len(), 1, "{alerts:?}");
    assert_eq!(alerts[0]["value"], serde_json::json!({"headline": "Main is not pushed", "lines": ["cd /keel && git push origin main"]}));
}

#[test]
fn a_question_header_writes_the_question_line_before_the_alert() {
    let dir = started();
    let out = run(&dir, &["--send", "question: link-scheme\nwu: E-X.W2\nKeep keel:// as the link?\nReply yes or no\n"], UNREACHED);
    assert_send_was_tried(&out);
    let lines = written(&dir);
    assert_eq!(lines.len(), 2, "{lines:?}");
    assert_eq!(lines[0]["op"], "set");
    assert_eq!(lines[0]["key"], "question/link-scheme");
    assert_eq!(lines[0]["value"], serde_json::json!({"headline": "Keep keel:// as the link?", "lines": ["Reply yes or no"], "wu": "E-X.W2"}));
    assert_eq!(lines[1]["op"], "alert", "the alert line comes after the question line");
    assert_eq!(lines[1]["value"]["link"], "keel://wu/E-X.W2");
}

/// The sender's two writes are store changes: the question's set and the alert each add a change row (the line as
/// before) and land in router_state, the set's key in `values` and the alert, with its n and at, in `alerts`.
#[test]
fn the_senders_set_and_alert_land_as_change_rows_and_in_router_state() {
    let dir = started();
    let out = run(&dir, &["--send", "question: link-scheme\nwu: E-X.W2\nKeep keel:// as the link?\nReply yes or no\n"], UNREACHED);
    assert_send_was_tried(&out);
    let all = all_lines(&dir);
    assert_eq!(all.iter().map(|l| l["op"].as_str().unwrap()).collect::<Vec<_>>(), ["start", "set", "alert"]);
    let rows = common::sqlite_rows(&log_path(&dir), "SELECT op, key, code FROM changes ORDER BY seq");
    assert_eq!(rows[1], serde_json::json!({"op": "set", "key": "question/link-scheme", "code": null}));
    assert_eq!(rows[2], serde_json::json!({"op": "alert", "key": null, "code": null}));
    let state = &common::sqlite_rows(&log_path(&dir), "SELECT run, n, \"values\", alerts FROM router_state")[0];
    assert_eq!((&state["run"], &state["n"]), (&all[2]["run"], &all[2]["n"]));
    let values: serde_json::Value = serde_json::from_str(state["values"].as_str().unwrap()).unwrap();
    assert_eq!(values, serde_json::json!({"question/link-scheme": all[1]["value"]}));
    let alerts: serde_json::Value = serde_json::from_str(state["alerts"].as_str().unwrap()).unwrap();
    let mut want = serde_json::json!({"n": all[2]["n"], "at": all[2]["at"]});
    want.as_object_mut().unwrap().extend(all[2]["value"].as_object().unwrap().clone());
    assert_eq!(alerts, serde_json::json!([want]));
    // no JSON copy is made
    let mut names: Vec<String> = std::fs::read_dir(dir.path().join(".router/app")).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
    names.sort();
    assert_eq!(names, ["store.db"]);
}

#[test]
fn a_failed_send_still_leaves_the_alert_line() {
    let dir = started();
    let body = write_body(&dir, "wu: E-X.W2\nResult to sign: E-X.W2\n");
    let out = run(&dir, &["--send"], UNREACHED);
    assert_send_was_tried(&out);
    assert!(stderr(&out).contains("desk alert was written"), "the failure does not say the desk alert stands: {}", stderr(&out));
    assert!(stdout(&out).is_empty(), "a failed send printed {}", stdout(&out));
    let alerts = alert_lines(&dir);
    assert_eq!(alerts.len(), 1, "{alerts:?}");
    assert_eq!(alerts[0]["value"]["wu"], "E-X.W2");
    assert_eq!(std::fs::read_to_string(&body).unwrap(), "wu: E-X.W2\nResult to sign: E-X.W2\n", "a failed send changed the body");
    assert_no_credential(&out);
}

#[test]
fn a_log_that_cannot_be_written_still_tries_the_send_and_says_so() {
    // no run started
    let none = channel();
    // no router-app.sh beside the sender
    let alone = started();
    std::fs::remove_file(alone.path().join("scripts/router-app.sh")).unwrap();
    // a lock a killed writer left
    let locked = started();
    std::fs::create_dir(locked.path().join(".router/app/.lock")).unwrap();
    // the leftover lock is waited out by router-app.sh's polls, not by the clock: a `sleep` on its PATH
    // only records each poll, so the 5 s wait never races the sender's 10 s timeout under load
    let shims = locked.path().join(".sleep-shim");
    let polls = locked.path().join(".polls");
    std::fs::create_dir(&shims).unwrap();
    std::fs::write(shims.join("sleep"), format!("#!/bin/sh\nprintf '%s\\n' \"$*\" >> {}\n", common::sh_quote(polls.to_str().unwrap()))).unwrap();
    std::fs::set_permissions(shims.join("sleep"), std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
    let shimmed = common::test_path(&common::path_with(locked.path().join(".shim")), Some(&shims));
    for (dir, why, path) in [(&none, "no run", None), (&alone, "router-app.sh", None), (&locked, "LOCKED", Some(shimmed.as_str()))] {
        let extra: Vec<(&str, &str)> = path.map(|p| ("PATH", p)).into_iter().collect();
        let out = run_with(dir, &["--send", "wu: E-X.W2\nPlan to read\n"], UNREACHED, &extra);
        assert_send_was_tried(&out);
        let problem = stderr(&out);
        assert!(problem.contains("no desk alert") && problem.contains(why), "the stderr does not say why no desk alert ({why}): {problem}");
        assert!(alert_lines(dir).is_empty(), "an alert line was written");
        assert_no_credential(&out);
    }
    let polls = std::fs::read_to_string(&polls).unwrap_or_default();
    let polls: Vec<&str> = polls.lines().collect();
    assert!(polls.iter().all(|p| *p == "0.05"), "a poll did not sleep 0.05 s: {polls:?}");
    assert!((99..=100).contains(&polls.len()), "router-app.sh polled {} times, not its 5 s of 0.05 s polls", polls.len());
    assert!(locked.path().join(".router/app/.lock").is_dir(), "the leftover lock was broken");
}

#[test]
fn a_bad_header_sends_nothing_and_writes_nothing() {
    let dir = started();
    let before = std::fs::read(log_path(&dir)).unwrap();
    for (text, line) in [
        ("wu: nope\nPlan to read\n", "line 1"),
        ("wu: E-X.W2\nquestion: Bad_Id\nPlan to read\n", "line 2"),
        ("wu: E-X.W2\nwu: E-X.W3\nPlan to read\n", "line 2"),
    ] {
        let body = write_body(&dir, text);
        let out = run(&dir, &["--send"], UNREACHED);
        assert!(!out.status.success(), "a bad header must fail: {text:?}");
        let problem = stderr(&out);
        assert_eq!(problem.lines().count(), 1, "{problem:?}");
        assert!(problem.contains(line), "the failure does not name {line}: {problem}");
        assert!(!problem.contains("Telegram API"), "a bad header reached the send: {problem}");
        assert!(stdout(&out).is_empty());
        assert_eq!(std::fs::read(log_path(&dir)).unwrap(), before, "a bad header wrote to the log");
        assert_eq!(std::fs::read_to_string(&body).unwrap(), text, "a bad header changed the body");
        assert_no_credential(&out);
    }
}

#[test]
fn dry_run_writes_no_line_and_shows_the_link() {
    let dir = started();
    let before = std::fs::read(log_path(&dir)).unwrap();
    let out = run(&dir, &["--dry-run", "wu: E-X.W2\nquestion: q1\nPlan to read: E-X.W2\nOpen the plan\n"], UNREACHED);
    assert!(out.status.success(), "dry run failed: {}", stderr(&out));
    let shown = stdout(&out);
    assert!(shown.lines().any(|l| l == "keel://wu/E-X.W2"), "the message's link line is not shown: {shown}");
    assert!(!shown.lines().any(|l| l == "wu: E-X.W2" || l == "question: q1"), "the header lines are in the message: {shown}");
    assert!(shown.contains(r#""link":"keel://wu/E-X.W2""#), "the alert line is not shown: {shown}");
    assert!(shown.contains("question/q1"), "the question line is not shown: {shown}");
    assert_eq!(std::fs::read(log_path(&dir)).unwrap(), before, "a dry run wrote to the log");
    assert!(stderr(&out).is_empty(), "{}", stderr(&out));
    assert_no_credential(&out);
}

#[test]
fn a_long_multibyte_body_fits_the_line() {
    let dir = started();
    let text = format!("question: long\nwu: E-X.W2\n{}\n{}\n{}\n", "ệ".repeat(120), "ữ".repeat(300), "ở".repeat(300));
    let out = run(&dir, &["--send", &text], UNREACHED);
    assert_send_was_tried(&out);
    for row in common::sqlite_rows(&log_path(&dir), "SELECT line FROM changes") {
        let line = row["line"].as_str().unwrap();
        assert!(line.len() <= 1024, "a line is {} bytes", line.len());
    }
    let lines = written(&dir);
    assert_eq!(lines.len(), 2, "the question and the alert were not both written: {lines:?}\n{}", stderr(&out));
    let headline = lines[1]["value"]["headline"].as_str().unwrap();
    assert!(headline.starts_with('ệ') && headline.ends_with('…'), "the headline was not cut with an ellipsis: {headline}");
}

#[test]
fn no_line_carries_the_credential_or_the_chat() {
    let dir = started();
    let out = run(&dir, &["--send", "question: q1\nwu: E-X.W2\nSign-off ready\ncd /keel\n"], UNREACHED);
    assert_send_was_tried(&out);
    assert_eq!(written(&dir).len(), 2, "{}", stderr(&out));
    // neither the change rows nor the router state, nor a byte of the file, holds them
    let rows = common::sqlite_rows(
        &log_path(&dir),
        "SELECT line AS t FROM changes UNION ALL SELECT \"values\" FROM router_state UNION ALL SELECT alerts FROM router_state",
    );
    for r in &rows {
        let t = r["t"].as_str().unwrap();
        assert!(!t.contains(TOKEN), "the store holds the credential");
        assert!(!t.contains(CHAT), "the store holds the chat id");
    }
    let raw = std::fs::read(log_path(&dir)).unwrap();
    for (what, needle) in [("credential", TOKEN), ("chat id", CHAT)] {
        assert!(!raw.windows(needle.len()).any(|w| w == needle.as_bytes()), "store.db holds the {what}");
    }
}

// The body's header parse, as a unit: python3 loads the checkout's script by path (its __main__
// guard keeps main from running) and prints what parse_body and its builders make of a body. The
// bytes are decoded as Python decodes an argument (surrogateescape), and any lone surrogate left
// in the result is shown as U+FFFD, so the JSON stays valid for serde.

const DRIVE: &str = r#"
import importlib.util, json, sys
sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location("notify_owner", sys.argv[1])
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
text = sys.stdin.buffer.read().decode("utf-8", "surrogateescape")
def shown(v):
    if isinstance(v, str):
        return v.encode("utf-8", "surrogateescape").decode("utf-8", "replace")
    if isinstance(v, dict):
        return {k: shown(x) for k, x in v.items()}
    if isinstance(v, list):
        return [shown(x) for x in v]
    return v
try:
    p = m.parse_body(text)
    out = {"parsed": p, "alert": m.alert_value(p), "question": m.question_value(p), "message": m.message_text(p)}
except m.NotifyError as error:
    out = {"error": str(error)}
print(json.dumps(shown(out)))
"#;

fn parse(text: &str) -> serde_json::Value {
    parse_bytes(text.as_bytes())
}

fn parse_bytes(text: &[u8]) -> serde_json::Value {
    let mut child = common::cmd("python3")
        .args(["-c", DRIVE])
        .arg(root().join("scripts/notify-owner.py"))
        .env("PYTHONDONTWRITEBYTECODE", "1")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    child.stdin.take().unwrap().write_all(text).unwrap();
    let out = child.wait_with_output().unwrap();
    assert!(out.status.success(), "python3 could not drive parse_body: {}", String::from_utf8_lossy(&out.stderr));
    serde_json::from_slice(&out.stdout).unwrap()
}

#[test]
fn parse_reads_a_wu_header_and_builds_the_link() {
    let got = parse("wu: E-APPLIST.W3\nPlan to read: W3\nOpen the plan\ncd /x && open p.html\n");
    assert_eq!(got["parsed"]["wu"], "E-APPLIST.W3");
    assert_eq!(got["parsed"]["question"], serde_json::Value::Null);
    assert_eq!(got["parsed"]["text"], "Plan to read: W3\nOpen the plan\ncd /x && open p.html\n");
    assert_eq!(
        got["alert"],
        serde_json::json!({"headline": "Plan to read: W3", "lines": ["Open the plan", "cd /x && open p.html"], "wu": "E-APPLIST.W3", "link": "keel://wu/E-APPLIST.W3"})
    );
    assert_eq!(got["question"], serde_json::Value::Null);
    assert_eq!(got["message"], "Plan to read: W3\nOpen the plan\ncd /x && open p.html\nkeel://wu/E-APPLIST.W3");
}

#[test]
fn parse_reads_a_question_header_alone_or_with_a_wu_in_either_order() {
    let alone = parse("question: link-scheme\nKeep keel://?\nYes or no\n");
    assert_eq!(alone["parsed"]["question"], "link-scheme");
    assert_eq!(alone["question"], serde_json::json!({"headline": "Keep keel://?", "lines": ["Yes or no"]}));
    assert_eq!(alone["alert"], serde_json::json!({"headline": "Keep keel://?", "lines": ["Yes or no"]}));
    assert_eq!(alone["message"], "Keep keel://?\nYes or no\n");
    for text in ["wu: E-A.W1\nquestion: q1\nHead\n", "question: q1\nwu: E-A.W1\nHead\n"] {
        let got = parse(text);
        assert_eq!((got["parsed"]["wu"].as_str(), got["parsed"]["question"].as_str()), (Some("E-A.W1"), Some("q1")), "{text:?}");
        assert_eq!(got["question"]["wu"], "E-A.W1", "{text:?}");
        assert_eq!(got["message"], "Head\nkeel://wu/E-A.W1", "{text:?}");
    }
}

#[test]
fn parse_without_a_header_keeps_the_body_byte_equal() {
    let text = "Sign-off ready\ncd /keel && keel mr confirm wu abc --as vuluu\n\n";
    let got = parse(text);
    assert_eq!(got["parsed"]["wu"], serde_json::Value::Null);
    assert_eq!(got["parsed"]["text"], text);
    assert_eq!(got["message"], text, "a body with no header must be sent as it is");
    assert_eq!(got["alert"], serde_json::json!({"headline": "Sign-off ready", "lines": ["cd /keel && keel mr confirm wu abc --as vuluu"]}));
}

#[test]
fn parse_reads_a_header_like_line_after_the_text_as_text() {
    let got = parse("Headline\nwu: E-A.W1\nquestion: nope_\n");
    assert_eq!(got["parsed"]["wu"], serde_json::Value::Null);
    assert_eq!(got["parsed"]["question"], serde_json::Value::Null);
    assert_eq!(got["alert"]["lines"], serde_json::json!(["wu: E-A.W1", "question: nope_"]));
}

#[test]
fn parse_refuses_a_bad_or_repeated_header_naming_the_line() {
    for (text, line) in [
        ("wu: nope\nHead\n", "line 1"),
        ("wu: E-a.W1\nHead\n", "line 1"),
        ("wu: E-A.W1\nquestion: Bad_Id\nHead\n", "line 2"),
        ("question:\nHead\n", "line 1"),
        ("wu: E-A.W1\nwu: E-A.W2\nHead\n", "line 2"),
        ("question: q1\nwu: E-A.W1\nquestion: q2\nHead\n", "line 3"),
    ] {
        let got = parse(text);
        let error = got["error"].as_str().unwrap_or_else(|| panic!("{text:?} was not refused: {got}"));
        assert!(error.contains(line), "{text:?}: the refusal does not name {line}: {error}");
    }
    let empty = parse("wu: E-A.W1\n\n");
    assert!(empty["error"].as_str().is_some_and(|e| e.contains("empty")), "a header with no message must be refused as empty: {empty}");
}

#[test]
fn parse_gives_a_headline_only_body_its_default_line() {
    let got = parse("wu: E-A.W1\nMerged into the epic.\n");
    assert_eq!(got["alert"]["headline"], "Merged into the epic.");
    assert_eq!(got["alert"]["lines"], serde_json::json!(["See Telegram."]));
}

#[test]
fn parse_reads_crlf_and_blanks_control_characters() {
    let got = parse("wu: E-A.W1\r\nHead\u{7}line\r\nnext\tline\u{1b}[31m\r\n");
    assert_eq!(got["parsed"]["wu"], "E-A.W1", "a CRLF header was not read: {got}");
    assert_eq!(got["alert"]["headline"], "Head line");
    assert_eq!(got["alert"]["lines"], serde_json::json!(["next line [31m"]));
    let shown = got["alert"].to_string() + &got["question"].to_string();
    assert!(!shown.chars().any(|c| c.is_control()), "a control character reached a line: {shown}");
}

#[test]
fn parse_cuts_a_long_headline_and_line_with_an_ellipsis() {
    let got = parse(&format!("{}\n{}\n", "H".repeat(100), "L".repeat(300)));
    let headline = got["alert"]["headline"].as_str().unwrap();
    let line = got["alert"]["lines"][0].as_str().unwrap();
    assert_eq!(headline.chars().count(), 80, "{headline}");
    assert!(headline.ends_with('…') && headline.starts_with("HHH"), "{headline}");
    assert_eq!(line.chars().count(), 200, "{line}");
    assert!(line.ends_with('…'), "{line}");
}

#[test]
fn parse_shrinks_a_multibyte_body_to_its_byte_budgets() {
    let got = parse(&format!("question: q1\nwu: E-A.W1\n{}\n{}\n{}\n", "ệ".repeat(80), "ữ".repeat(200), "ở".repeat(200)));
    for (part, budget) in [("alert", 800), ("question", 480)] {
        let value = &got[part];
        let bytes = serde_json::to_string(value).unwrap().len();
        assert!(bytes <= budget, "the {part} value is {bytes} bytes, over {budget}");
        let headline = value["headline"].as_str().unwrap();
        assert!(!headline.is_empty() && headline.chars().count() <= 80 && headline.starts_with('ệ'), "{part}: {headline}");
        let lines = value["lines"].as_array().unwrap();
        assert!(!lines.is_empty() && lines.len() <= 2, "{part}: {lines:?}");
        for l in lines {
            let l = l.as_str().unwrap();
            assert!(!l.is_empty() && l.chars().count() <= 200, "{part}: {l}");
        }
    }
    assert_eq!(got["alert"]["link"], "keel://wu/E-A.W1");
}

// Review round of rule commit A (c47f692): a byte that is not UTF-8, a writer that hangs, and what
// the writer's environment holds.

#[test]
fn parse_blanks_a_byte_that_is_not_utf8() {
    let got = parse_bytes(b"question: q1\nwu: E-X.W1\nHead\xff line\nnext\xfe\n");
    assert!(got.get("error").is_none(), "a byte that is not UTF-8 was refused: {got}");
    assert_eq!(got["alert"]["headline"], "Head line");
    assert_eq!(got["alert"]["lines"], serde_json::json!(["next"]));
    assert_eq!(got["question"]["headline"], "Head line");
}

#[test]
fn a_byte_that_is_not_utf8_in_the_argument_still_previews_and_writes() {
    use std::os::unix::ffi::OsStrExt;
    let dir = started();
    let text = std::ffi::OsStr::from_bytes(b"wu: E-X.W1\nHead\xff line\n");
    // a strict UTF-8 locale: Python's stdout then refuses a lone surrogate unless the sender escapes it
    let strict = |args: &[&std::ffi::OsStr], base: &str| {
        sender(dir.path())
            .args(args)
            .env("KEEL_NOTIFY_ENV", dir.path().join(".env"))
            .env("KEEL_NOTIFY_ACCESS", dir.path().join("access.json"))
            .env("KEEL_NOTIFY_API_BASE", base)
            .env("LC_ALL", "en_US.UTF-8")
            // strict even where en_US.UTF-8 is not installed (Python would fall back to UTF-8 mode)
            .env("PYTHONIOENCODING", "utf-8:strict")
            .env_remove("PYTHONUTF8")
            .current_dir(dir.path())
            .stdin(Stdio::null())
            .output()
            .unwrap()
    };
    let preview = strict(&[std::ffi::OsStr::new("--dry-run"), text], UNREACHED);
    assert!(preview.status.success(), "a non-UTF-8 byte broke the dry run: {}", stderr(&preview));
    assert!(stdout(&preview).contains(r#""headline":"Head line""#), "{}", stdout(&preview));
    let out = strict(&[std::ffi::OsStr::new("--send"), text], UNREACHED);
    assert_send_was_tried(&out);
    let alerts = alert_lines(&dir);
    assert_eq!(alerts.len(), 1, "no alert line for a non-UTF-8 byte: {}", stderr(&out));
    assert_eq!(alerts[0]["value"]["headline"], "Head line");
}

/// Every pid (or -group) a test recorded is killed when the test ends, pass or fail.
struct Reap(PathBuf);

impl Drop for Reap {
    fn drop(&mut self) {
        for pid in std::fs::read_to_string(&self.0).unwrap_or_default().split_whitespace() {
            let _ = common::cmd("kill").args(["-KILL", "--", pid]).stderr(Stdio::null()).status();
        }
    }
}

fn alive(pid: &str) -> bool {
    common::cmd("kill").args(["-0", pid]).stderr(Stdio::null()).status().unwrap().success()
}

/// Replace the temp repo's router-app.sh with `body` (a /bin/sh script).
fn fake_app(dir: &TempDir, body: &str) {
    std::fs::write(dir.path().join("scripts/router-app.sh"), body).unwrap();
}

#[test]
fn a_writer_that_hangs_is_killed_with_its_children_and_its_lock_released() {
    let dir = started();
    let pids = dir.path().join(".router/app/pids");
    let _reap = Reap(pids.clone());
    // holds the lock, starts a child, and waits; its TERM trap releases the lock as router-app.sh's does
    fake_app(
        &dir,
        r#"d=$(cd "$(dirname "$0")/.." && pwd -P)/.router/app
mkdir "$d/.lock" || exit 1
trap 'rmdir "$d/.lock"; exit 1' TERM
echo $$ > "$d/pids"
sleep 300 &
echo $! >> "$d/pids"
wait
"#,
    );
    // the writer's bound shortened to 1 s by the test seam (E-CHECKFAST.W4, B): the kill is the same at any bound
    let started_at = Instant::now();
    let out = run_with(&dir, &["--send", "wu: E-X.W2\nPlan to read\n"], UNREACHED, &[("KEEL_NOTIFY_APP_TIMEOUT", "1")]);
    assert!(started_at.elapsed() < Duration::from_secs(20), "the sender waited {:?}", started_at.elapsed());
    assert_send_was_tried(&out);
    assert!(stderr(&out).contains("no desk alert") && stderr(&out).contains("did not answer within 1 s"), "{}", stderr(&out));
    let recorded = std::fs::read_to_string(&pids).unwrap();
    assert_eq!(recorded.split_whitespace().count(), 2, "the fake did not record its pids: {recorded:?}");
    let deadline = Instant::now() + Duration::from_secs(3);
    while recorded.split_whitespace().any(alive) && Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(50));
    }
    let left: Vec<&str> = recorded.split_whitespace().filter(|p| alive(p)).collect();
    assert!(left.is_empty(), "the stalled writer's processes outlived the sender: {left:?}");
    assert!(!dir.path().join(".router/app/.lock").exists(), "the stalled writer's lock was left behind");
}

#[test]
fn the_writer_never_sees_the_credential_or_the_test_seam() {
    let dir = started();
    fake_app(
        &dir,
        r#"env > "$(cd "$(dirname "$0")/.." && pwd -P)/.router/app/env"
echo "OK run=fake n=2"
"#,
    );
    let out = run_with(
        &dir,
        &["--send", "wu: E-X.W2\nPlan to read\n"],
        UNREACHED,
        &[("TELEGRAM_BOT_TOKEN", TOKEN), ("TELEGRAM_STATE_DIR", "/x"), ("KEEL_NOTIFY_APP_TIMEOUT", "5")],
    );
    assert_send_was_tried(&out);
    let env = std::fs::read_to_string(dir.path().join(".router/app/env")).unwrap();
    let leaked: Vec<&str> = env.lines().filter(|l| l.starts_with("TELEGRAM_") || l.starts_with("KEEL_NOTIFY_")).map(|l| l.split('=').next().unwrap()).collect();
    assert!(leaked.is_empty(), "router-app.sh was handed {leaked:?}");
    assert!(!env.contains(TOKEN), "router-app.sh was handed the credential");
}

// Re-review of f435eb1: the sender ended by TERM or HUP while a writer hangs, and a closed stdout.

/// A fake router-app.sh that takes the lock, starts a child and waits; its TERM trap releases the
/// lock as the real one's does. It records its pid and its child's in `<log dir>/pids`.
const HANGING_WRITER: &str = r#"d=$(cd "$(dirname "$0")/.." && pwd -P)/.router/app
mkdir "$d/.lock" || exit 1
trap 'rmdir "$d/.lock"; exit 1' TERM
sleep 300 &
echo "$$ $!" > "$d/pids.tmp" && mv "$d/pids.tmp" "$d/pids"
wait
"#;

fn ended_by(signal: &str) {
    use std::os::unix::process::CommandExt;
    let dir = started();
    let pids = dir.path().join(".router/app/pids");
    fake_app(&dir, HANGING_WRITER);
    // TERM and HUP reset to their defaults before the sender's exec, whatever the suite's launch
    // ignores (nohup, cargo test &): an ignored signal is inherited, and the sender keeps it ignored
    let mut command = common::cmd("python3");
    command
        .args(["-c", "import os, signal, sys\nfor s in (signal.SIGTERM, signal.SIGHUP): signal.signal(s, signal.SIG_DFL)\nos.execv(sys.argv[1], sys.argv[1:])"])
        .arg(dir.path().join("scripts/notify-owner.py"))
        .env("HOME", dir.path())
        .env("PYTHONDONTWRITEBYTECODE", "1")
        .env("PATH", common::path_with(dir.path().join(".shim")))
        .args(["--send", "wu: E-X.W2\nPlan to read\n"])
        .env("KEEL_NOTIFY_ENV", dir.path().join(".env"))
        .env("KEEL_NOTIFY_ACCESS", dir.path().join("access.json"))
        .env("KEEL_NOTIFY_API_BASE", UNREACHED)
        .current_dir(dir.path())
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .process_group(0);
    let mut sender = command.spawn().unwrap();
    let group = sender.id().to_string();
    // the sender's group is killed on every exit path, after the writer's recorded pids
    let _sender_reap = Reap(dir.path().join(".router/app/sender"));
    std::fs::write(dir.path().join(".router/app/sender"), format!("-{group}")).unwrap();
    let _reap = Reap(pids.clone());
    let deadline = Instant::now() + Duration::from_secs(10);
    while !pids.exists() && Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(20));
    }
    let recorded = std::fs::read_to_string(&pids).expect("the fake writer never started");
    assert_eq!(recorded.split_whitespace().count(), 2, "{recorded:?}");
    let sent = common::cmd("kill").args([&format!("-{signal}"), "--", &format!("-{group}")]).status().unwrap();
    assert!(sent.success(), "kill -{signal} of the sender's group failed");
    let deadline = Instant::now() + Duration::from_secs(10);
    while sender.try_wait().unwrap().is_none() && Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(20));
    }
    assert!(sender.try_wait().unwrap().is_some(), "the sender outlived {signal}");
    let deadline = Instant::now() + Duration::from_secs(3);
    while recorded.split_whitespace().any(alive) && Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(50));
    }
    let left: Vec<&str> = recorded.split_whitespace().filter(|p| alive(p)).collect();
    assert!(left.is_empty(), "{signal} to the sender left its writer's processes: {left:?}");
    assert!(!dir.path().join(".router/app/.lock").exists(), "{signal} to the sender left the writer's lock");
}

#[test]
fn a_sender_ended_by_term_ends_its_hung_writer_and_frees_the_lock() {
    ended_by("TERM");
}

#[test]
fn a_sender_ended_by_hup_ends_its_hung_writer_and_frees_the_lock() {
    ended_by("HUP");
}

#[test]
fn a_dry_run_with_stdout_closed_still_succeeds() {
    let dir = started();
    let script = dir.path().join("scripts/notify-owner.py");
    let out = common::cmd("sh")
        .args(["-c", r#"exec "$0" "$@" >&-"#])
        .arg(&script)
        .args(["--dry-run", "wu: E-X.W2\nPlan to read\n"])
        .env("HOME", dir.path())
        .env("PYTHONDONTWRITEBYTECODE", "1")
        .env("KEEL_NOTIFY_ENV", dir.path().join(".env"))
        .env("KEEL_NOTIFY_ACCESS", dir.path().join("access.json"))
        .env("KEEL_NOTIFY_API_BASE", UNREACHED)
        .current_dir(dir.path())
        .stdin(Stdio::null())
        .output()
        .unwrap();
    assert!(out.status.success(), "a dry run with stdout closed failed: {}", stderr(&out));
    assert_no_credential(&out);
}

// Review round 1 of B and C, M1: a leading line that is a header with a mistyped key (its case, a
// space, a one-letter slip in "question") is refused like a bad value, never sent as body text.

#[test]
fn parse_refuses_a_mistyped_header_key_naming_the_line() {
    for (text, line) in [
        ("Wu: E-A.W1\nHead\n", "line 1"),
        ("WU: E-A.W1\nHead\n", "line 1"),
        ("wu : E-A.W1\nHead\n", "line 1"),
        (" wu: E-A.W1\nHead\n", "line 1"),
        ("Question: q1\nHead\n", "line 1"),
        ("qestion: q1\nHead\n", "line 1"),
        ("wu: E-A.W1\nquestoin: q1\nHead\n", "line 2"),
        ("wu: E-A.W1\nquestion : q1\nHead\n", "line 2"),
    ] {
        let got = parse(text);
        let error = got["error"].as_str().unwrap_or_else(|| panic!("{text:?} was read as body text: {got}"));
        assert!(error.contains(line), "{text:?}: the refusal does not name {line}: {error}");
    }
    // an ordinary headline with a colon is body text, not a header
    for text in ["Plan to read: E-A.W1\nOpen it\n", "Sign-off ready: E-A.W1\n", "Merged: E-A.W1 into the epic\n", "Note: the log is wiped\n"] {
        let got = parse(text);
        assert!(got.get("error").is_none(), "{text:?} was refused: {got}");
        assert_eq!(got["parsed"]["wu"], serde_json::Value::Null, "{text:?}");
    }
}

#[test]
fn a_mistyped_header_key_sends_nothing_and_writes_nothing() {
    let dir = started();
    let before = std::fs::read(log_path(&dir)).unwrap();
    let body = write_body(&dir, "Wu: E-X.W2\nPlan to read: E-X.W2\n");
    let out = run(&dir, &["--send"], UNREACHED);
    assert!(!out.status.success(), "a mistyped header key was sent");
    let problem = stderr(&out);
    assert_eq!(problem.lines().count(), 1, "{problem:?}");
    assert!(problem.contains("line 1"), "{problem}");
    assert!(!problem.contains("Telegram API"), "a mistyped header key reached the send: {problem}");
    assert!(stdout(&out).is_empty());
    assert_eq!(std::fs::read(log_path(&dir)).unwrap(), before, "a mistyped header key wrote to the log");
    assert_eq!(std::fs::read_to_string(&body).unwrap(), "Wu: E-X.W2\nPlan to read: E-X.W2\n");
    assert_no_credential(&out);
}

// Review round 2 of B to E: the mistyped-key refusal holds only when what follows the colon is a
// header's value, so a headline that starts with "Question" stays text; the refusal quotes what
// was typed.

#[test]
fn a_headline_that_starts_with_question_stays_text() {
    for (text, headline) in [
        ("Question: keep keel:// as the link?\nReply yes or no\n", "Question: keep keel:// as the link?"),
        ("Questions: two for you\nOne: the link\n", "Questions: two for you"),
        ("wu: E-A.W1\nquestion: q1\nQuestion: keep keel://?\nReply yes or no\n", "Question: keep keel://?"),
    ] {
        let got = parse(text);
        assert!(got.get("error").is_none(), "{text:?} was refused: {got}");
        assert_eq!(got["alert"]["headline"], headline, "{text:?}");
    }
}

#[test]
fn a_mistyped_header_refusal_quotes_what_was_typed() {
    for (text, typed) in
        [(" wu: E-A.W1\nHead\n", "' wu:'"), ("wu : E-A.W1\nHead\n", "'wu :'"), ("\twu: E-A.W1\nHead\n", r"'\twu:'"), ("Question: q1\nHead\n", "'Question:'")]
    {
        let got = parse(text);
        let error = got["error"].as_str().unwrap_or_else(|| panic!("{text:?} was not refused: {got}"));
        assert!(error.contains(typed), "{text:?}: the refusal does not quote {typed}: {error}");
    }
}

// Code review round 1 on 81c483f: the 4,096 cap is the message's, checked after the header lines are
// dropped and the link added; the raw body is only bounded far above it.

fn preview(dir: &TempDir, text: &str) -> Output {
    run(dir, &["--dry-run", text], UNREACHED)
}

#[test]
fn the_4096_cap_is_checked_on_the_message_with_its_link() {
    let dir = started();
    // no header: 4,096 characters pass
    let plain = preview(&dir, &"H".repeat(4096));
    assert!(plain.status.success(), "a 4,096-character message was refused: {}", stderr(&plain));
    // a header and the link: 4,079 + "\n" + "keel://wu/E-A.W1" (16) = 4,096 pass, one more is refused
    let at_cap = preview(&dir, &format!("wu: E-A.W1\n{}", "H".repeat(4079)));
    assert!(at_cap.status.success(), "a 4,096-character message with its link was refused: {}", stderr(&at_cap));
    assert!(stdout(&at_cap).contains("(4096 chars"), "{}", stdout(&at_cap).lines().next().unwrap_or(""));
    let over = preview(&dir, &format!("wu: E-A.W1\n{}", "H".repeat(4080)));
    assert!(!over.status.success(), "a 4,097-character message with its link was accepted");
    assert!(stderr(&over).contains("4097") && stderr(&over).contains("4096"), "{}", stderr(&over));
    // a raw body over 4,096 whose message fits once its header lines are dropped
    let headed = preview(&dir, &format!("question: link-scheme\n{}", "H".repeat(4090)));
    assert!(headed.status.success(), "a 4,090-character message was refused for its header lines: {}", stderr(&headed));
    assert!(stdout(&headed).contains("(4090 chars"), "{}", stdout(&headed).lines().next().unwrap_or(""));
}

#[test]
fn a_raw_body_past_its_bound_is_refused_before_it_is_parsed() {
    let dir = channel();
    // a padded header line: the message is "H" and its link, the raw body is the bound or one past it
    let padded = |raw: usize| format!("wu:{}E-A.W1\nH", " ".repeat(raw - "wu:E-A.W1\nH".len()));
    let at_bound = preview(&dir, &padded(65_536));
    assert!(at_bound.status.success(), "a 65,536-character body with a small message was refused: {}", stderr(&at_bound));
    for (raw, text) in [(65_537, padded(65_537)), (70_000, "H".repeat(70_000))] {
        let out = preview(&dir, &text);
        assert!(!out.status.success(), "a {raw}-character body was accepted");
        let problem = stderr(&out);
        assert_eq!(problem.lines().count(), 1, "{problem:?}");
        assert!(problem.contains(&format!("the body is {raw} characters")) && problem.contains("65536"), "the refusal is not the raw body's bound: {problem}");
    }
}

#[test]
fn parse_refuses_a_header_value_that_runs_past_its_id() {
    // a value that starts with a valid id and goes on is no id: the link is built only from a whole one
    for text in [
        "wu: E-A.W1x\nHead\n",
        "wu: E-A.W1/../x\nHead\n",
        "wu: E-A.W1 x\nHead\n",
        "question: q1/../x\nHead\n",
        "question: q1 x\nHead\n",
        "question: q1.\nHead\n",
    ] {
        let got = parse(text);
        let error = got["error"].as_str().unwrap_or_else(|| panic!("{text:?} was accepted: {got}"));
        assert!(error.contains("line 1"), "{text:?}: {error}");
    }
}

#[test]
fn parse_blanks_format_characters_in_the_alert() {
    let got = parse("wu: E-A.W1\nHead\u{202e}evil\nzero\u{200b}width\n");
    assert_eq!(got["alert"]["headline"], "Head evil", "a bidi override reached the headline: {got}");
    assert_eq!(got["alert"]["lines"], serde_json::json!(["zero width"]), "a zero-width space reached a line: {got}");
}

/// The sender's id grammars are router-app.sh's: every edge id gets the same verdict from the sender's
/// header parse and from the script, so an id the sender takes never loses its desk alert.
#[test]
fn the_sender_and_the_app_script_take_the_same_ids() {
    let dir = started();
    let script = |args: &[&str]| -> bool {
        let o = app(&dir).args(args).output().unwrap();
        assert!(matches!(o.status.code(), Some(0) | Some(2)), "router-app.sh {args:?}: {}", String::from_utf8_lossy(&o.stderr));
        o.status.code() == Some(0)
    };
    let sixteen = "ABCDEFGHIJKLMNOP";
    let wus = [
        "E-A.W1".to_string(),
        format!("E-{sixteen}.W1"),
        format!("E-{sixteen}Q.W1"),
        "E-A.W999".to_string(),
        "E-A.W1000".to_string(),
        "E-A.W".to_string(),
        "E-.W1".to_string(),
        "e-A.W1".to_string(),
        "E-A.w1".to_string(),
        "E-A1.W01".to_string(),
        "E-A-B.W1".to_string(),
        "E-A.B.W1".to_string(),
        "E-a.W1".to_string(),
        "E-A_B.W1".to_string(),
        "E-A.W1a".to_string(),
    ];
    for wu in &wus {
        let sender = parse(&format!("wu: {wu}\nHead\n")).get("error").is_none();
        assert_eq!(sender, script(&["stage", wu, "building"]), "the sender and router-app.sh disagree on the work unit {wu:?}");
    }
    let questions = [
        "a".to_string(),
        "1".to_string(),
        "a".repeat(40),
        "a".repeat(41),
        "a".repeat(42),
        "-a".to_string(),
        "a-".to_string(),
        "A".to_string(),
        "a_b".to_string(),
        "q-1".to_string(),
        "aB".to_string(),
        "a.b".to_string(),
        "a-B".to_string(),
        "aé".to_string(),
    ];
    for id in &questions {
        let sender = parse(&format!("question: {id}\nHead\n")).get("error").is_none();
        assert_eq!(sender, script(&["del", &format!("question/{id}")]), "the sender and router-app.sh disagree on the question id {id:?}");
    }
}

/// E-CHECKFAST.W4 (B): KEEL_NOTIFY_APP_TIMEOUT only shortens the writer's 10 s bound. A value that is
/// not a number, not above 0 or above 10 is refused before anything is written or sent.
#[test]
fn the_writer_bound_seam_only_shortens_the_default() {
    for bad in ["x", "0", "-1", "10.5", "60"] {
        let dir = started();
        let out = run_with(&dir, &["--send", "wu: E-X.W2\nPlan to read\n"], UNREACHED, &[("KEEL_NOTIFY_APP_TIMEOUT", bad)]);
        assert!(!out.status.success(), "{bad}: accepted");
        assert!(stderr(&out).contains("KEEL_NOTIFY_APP_TIMEOUT"), "{bad}: {}", stderr(&out));
        assert!(written(&dir).is_empty(), "{bad}: a line was written");
        assert_no_credential(&out);
    }
    let dir = started();
    let out = run_with(&dir, &["--send", "wu: E-X.W2\nPlan to read\n"], UNREACHED, &[("KEEL_NOTIFY_APP_TIMEOUT", "10")]);
    assert_send_was_tried(&out);
    assert_eq!(alert_lines(&dir).len(), 1, "{}", stderr(&out));
}
