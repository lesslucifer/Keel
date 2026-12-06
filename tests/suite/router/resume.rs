//! Resume, status and the reuse rules.
compiled!();

use super::*;

/// One assistant record as a transcript holds it: its usage (input, cache write labelled by its
/// lifetime, cache read) and its timestamp.
fn usage(ts: &str, input: u64, write: u64, read: u64, ttl: &str, sidechain: bool) -> String {
    let (h, m) = if ttl == "1h" { (write, 0) } else { (0, write) };
    serde_json::json!({"type": "assistant", "isSidechain": sidechain, "timestamp": ts, "message": {"role": "assistant",
        "content": [{"type": "text", "text": "ok"}],
        "usage": {"input_tokens": input, "cache_creation_input_tokens": write, "cache_read_input_tokens": read, "output_tokens": 7,
            "cache_creation": {"ephemeral_1h_input_tokens": h, "ephemeral_5m_input_tokens": m}}}})
    .to_string()
}

/// The OpenCode Go settings file with one env key added since the spawn (E-PROFENV: a resume follows the file).
fn oc_settings_added(home: &Path) -> String {
    let mut v: serde_json::Value = serde_json::from_str(&super::profiles::oc_settings(home)).unwrap();
    v["env"]["OPENCODE_ADDED"] = serde_json::json!("yes");
    v.to_string()
}

/// Spawn `name` in `wt` with `extra`, stop it, and leave it a transcript: its session id and spawn argv.
fn spawn_and_stop(l: &Launcher, name: &str, wt: &Path, extra: &[&str]) -> (String, Vec<String>) {
    let mut args = vec!["spawn", name, wt.to_str().unwrap(), ".router/briefs/b.md", "opus"];
    args.extend(extra);
    let (ok, out) = l.run(&args);
    assert!(ok, "{out}");
    let sid = field(&out, "session=").to_string();
    let argv = bg_argv(&l.state, name);
    l.stop(name);
    write_transcript(l, wt, &sid, &[user_line("2027-01-15T07:00:00Z"), usage("2027-01-15T07:00:05Z", 3, 30000, 0, "1h", false)]);
    (sid, argv)
}

/// The run dirs recorded under exactly `name` whose mode is `mode`.
fn runs_of(l: &Launcher, name: &str, mode: &str) -> Vec<PathBuf> {
    let re = regex::Regex::new(&format!(r"^{}-[0-9]{{14}}-[0-9]+-{mode}$", regex::escape(name))).unwrap();
    std::fs::read_dir(l.main.join(".router/runs"))
        .unwrap()
        .map(|e| e.unwrap().path())
        .filter(|p| re.is_match(p.file_name().unwrap().to_str().unwrap()))
        .collect()
}

/// E-SANDTRIM.W1: every non-review run mints its own exception token (the run dir keeps only its sha256), so a
/// resume - a run of its own - carries a different token in its `--settings` JSON. Mask it in both argvs to
/// compare what a resume must rebuild; the token's own binding is asserted where the run dir is at hand.
fn token_masked(argv: &[String]) -> Vec<String> {
    argv.iter().map(|a| mask_token(a)).collect()
}

/// The token a run's `--settings` JSON hands its session, and the sha256 the launcher recorded for it.
fn token_of(argv: &[String]) -> String {
    use sha2::{Digest, Sha256};
    let json = option(argv, "--settings");
    let token = json.split(r#""KEEL_EXCEPT_TOKEN":""#).nth(1).unwrap_or_else(|| panic!("no token in {json}"));
    let token = token.split('"').next().unwrap().to_string();
    assert!(token.len() == 32 && token.chars().all(|c| c.is_ascii_hexdigit()), "not a 32-hex token: {token}");
    Sha256::digest(token.as_bytes()).iter().map(|x| format!("{x:02x}")).collect()
}

/// The main checkout's committed config with `edit` applied to its text, as the launcher's new HEAD.
fn commit_edited_config(l: &Launcher, edit: impl Fn(String) -> String) -> String {
    let before = std::fs::read_to_string(l.main.join(".keel/config.toml")).unwrap();
    l.commit_config(Some(&edit(before.clone())));
    before
}

/// E-WSANDBOX.W5 (owner request 2026-11-26): `resume <name>` brings back the last stopped session of
/// that name with the argv a spawn of it builds now - the one flag builder - plus `--resume <its id>`
/// before the mode, and a fixed resume prompt last. A review run comes back with its review grant (the
/// owner's comment 2026-11-28: not resuming a reviewer is an instruction, not a check). The resume has
/// a run dir of its own holding the session, and stop cleans its brief copy as it cleans a spawn's.
#[test]
fn resume_rebuilds_the_spawn_argv_and_adds_only_the_recorded_session() {
    let l = launcher();
    for (name, extra) in [("r1", vec![]), ("r2", vec!["--role", "planner"]), ("r3", vec!["--permission-mode", "plan"]), ("r4", vec!["--review"])] {
        let (sid, spawned) = spawn_and_stop(&l, name, &l.wt, &extra);
        let (ok, out) = l.run(&["resume", name]);
        assert!(ok && out.starts_with(&format!("RESUMED name={name} ")), "{out}");
        assert_eq!(field(&out, "session="), sid, "{out}");
        assert_eq!(field(&out, "worktree="), l.wt.to_str().unwrap());
        let resumed = bg_argv(&l.state, name);
        let i = resumed.iter().position(|x| x == "--resume").unwrap_or_else(|| panic!("{name}: no --resume in {resumed:?}"));
        assert_eq!(resumed[i + 1], sid);
        // E-APPBUNDLE.W5: a resumed worker loads the Keel folder's plugin as a spawned one does
        assert_eq!(option(&resumed, "--plugin-dir"), l.k.join("plugin").to_str().unwrap(), "{name}");
        assert_eq!(resumed[resumed.len() - 3], "--permission-mode", "{name}: the prompt must follow the mode: {resumed:?}");
        let mut rebuilt = resumed.clone();
        rebuilt.drain(i..i + 2);
        assert_eq!(token_masked(&rebuilt[..rebuilt.len() - 1]), token_masked(&spawned[..spawned.len() - 1]), "{name}: a resume rebuilds the spawn's flags");
        let prompt = resumed.last().unwrap();
        assert!(prompt.starts_with("You are resumed by the launcher after a stop. Read "), "{prompt}");
        assert!(prompt.contains(&format!("git rev-parse --show-toplevel must print {}", l.wt.to_str().unwrap())), "{prompt}");
        // E-SANDTRIM.W1: a non-review run's resume prompt carries the request sentence too; a reviewer keeps the old text
        if name == "r4" {
            assert!(prompt.contains("drafted exception entry"), "{prompt}");
        } else {
            assert!(
                prompt.contains("requests/<n>.cmd")
                    && prompt.contains(&format!("{}/scripts/router-except.sh approved", l.k.display()))
                    && !prompt.contains("$KEEL_APPROVED")
                    && prompt.contains("an install is a request like any other"),
                "the resume prompt does not carry the request sentence: {prompt}"
            );
        }
        let copy = field(&out, "brief=");
        assert!(copy.starts_with(l.wt.to_str().unwrap()) && prompt.contains(copy), "{out}");
        assert_eq!(std::fs::read_to_string(copy).unwrap(), "do the thing\n");
        let dirs = runs_of(&l, name, "resume");
        assert_eq!(dirs.len(), 1, "{name}: {dirs:?}");
        assert_eq!(std::fs::read_to_string(dirs[0].join("session")).unwrap().trim(), sid);
        assert_eq!(std::fs::read_to_string(dirs[0].join("model")).unwrap().trim(), "opus");
        assert_eq!(std::fs::read_to_string(runs_of(&l, name, "spawn")[0].join("model")).unwrap().trim(), "opus");
        // the resumed session's own token is the one its new run records, not the stopped run's (a reviewer has none)
        if name != "r4" {
            assert_eq!(token_of(&resumed), std::fs::read_to_string(dirs[0].join("token.sha256")).unwrap().trim(), "{name}");
            assert_ne!(token_of(&resumed), token_of(&spawned), "{name}: a resume mints its own token");
        }
        assert_eq!(l.starts(name), 2, "{name}");
        l.stop(name);
    }
    assert!(brief_copies(&l.wt).is_empty(), "stop left a resumed worker's brief copy: {:?}", brief_copies(&l.wt));
    // a second resume takes the newest run, the resume's own
    let (ok, out) = l.run(&["resume", "r1"]);
    assert!(ok && out.starts_with("RESUMED name=r1 "), "{out}");
    assert_eq!(runs_of(&l, "r1", "resume").len(), 2);
}

/// E-WSANDBOX.W5: every refusal comes before any start - the shape, no run of exactly that name (w5
/// never takes w5-fix's), a live session, no transcript, a changed brief snapshot, an effort or mode
/// the committed policy no longer admits, a worktree off the run's branch, and no persona.
#[test]
fn resume_refuses_what_it_cannot_rebuild_before_any_start() {
    let l = launcher();
    let refused = |args: &[&str], why: &str| {
        let before = calls(&l.state).iter().filter(|(_, a)| a[0] == "--bg").count();
        let (ok, out) = l.run(args);
        assert!(!ok && out.contains(why), "{args:?}: expected {why:?} in {out}");
        assert_eq!(calls(&l.state).iter().filter(|(_, a)| a[0] == "--bg").count(), before, "{args:?} started a session");
    };
    refused(&["resume"], "resume <name>");
    refused(&["resume", "r1", "x"], "resume <name>");
    refused(&["resume", "R1"], "bad name");
    refused(&["resume", "watchdog-r"], "reserved for the watchdog");
    refused(&["resume", "r1"], "no stopped run of r1");

    assert!(l.run(&["spawn", "p-fix", l.wt.to_str().unwrap(), ".router/briefs/b.md", "opus"]).0);
    l.stop("p-fix");
    refused(&["resume", "p"], "no stopped run of p");

    assert!(l.run(&["spawn", "r1", l.wt.to_str().unwrap(), ".router/briefs/b.md", "opus"]).0);
    refused(&["resume", "r1"], "worker r1 is still running");
    l.stop("r1");
    refused(&["resume", "r1"], "no transcript");

    spawn_and_stop(&l, "b1", &l.wt, &[]);
    let snap = runs_of(&l, "b1", "spawn")[0].clone();
    std::fs::set_permissions(&snap, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
    std::fs::set_permissions(snap.join("brief.md"), std::os::unix::fs::PermissionsExt::from_mode(0o644)).unwrap();
    std::fs::write(snap.join("brief.md"), "do another thing\n").unwrap();
    refused(&["resume", "b1"], "no longer matches its sha256");

    // E-RUNFIX.W7: a recorded level the list no longer names still resumes; the level itself is judged
    spawn_and_stop(&l, "e1", &l.wt, &[]);
    let kept = commit_edited_config(&l, |c| {
        c.replace("worker_efforts = [\"low\", \"high\"]", "worker_efforts = [\"high\"]")
            .replace("worker_default_effort = \"low\"", "worker_default_effort = \"high\"")
    });
    let (ok, out) = l.run(&["resume", "e1"]);
    assert!(ok && out.contains(" effort=low "), "{out}");
    l.stop("e1");
    // a recorded level that is no level at all refuses, naming the fix
    let run = runs_of(&l, "e1", "resume")[0].clone();
    std::fs::set_permissions(run.join("effort"), std::os::unix::fs::PermissionsExt::from_mode(0o644)).unwrap();
    std::fs::write(run.join("effort"), "ultracode\n").unwrap();
    refused(&["resume", "e1"], "effort must be one of: low medium high xhigh max: spawn a fresh worker");
    l.commit_config(Some(&kept));

    spawn_and_stop(&l, "m1", &l.wt, &[]);
    let kept = commit_edited_config(&l, |c| c.replace("worker_permission_mode = \"auto\"", "worker_permission_mode = \"plan\""));
    refused(
        &["resume", "m1"],
        "permission mode auto is wider than the policy's plan ([router] worker_permission_mode in .keel/config.toml): spawn a fresh worker",
    );
    l.commit_config(Some(&kept));

    spawn_and_stop(&l, "g1", &l.wt2, &[]);
    git(&l.wt2, &["checkout", "-q", "-b", "other"]);
    refused(&["resume", "g1"], "on other, not the run's w2");
    git(&l.wt2, &["checkout", "-q", "w2"]);

    spawn_and_stop(&l, "q1", &l.wt2, &[]);
    let agents = l.k.join("settings/agents.json");
    let held = std::fs::read_to_string(&agents).unwrap();
    std::fs::write(&agents, "{}").unwrap();
    refused(&["resume", "q1"], "no worker persona");
    std::fs::write(&agents, held).unwrap();
    let (ok, out) = l.run(&["resume", "q1"]);
    assert!(ok && out.starts_with("RESUMED name=q1 "), "{out}");
}

/// E-WSANDBOX close, review round 1 finding 4: a transcript the launcher cannot read is named
/// usage=unreadable, never usage=none (the word for a worker before its first real answer), so the
/// reuse rule refuses to judge that worker instead of taking it for a fresh, empty one.
#[test]
fn status_names_a_transcript_it_cannot_read() {
    let l = launcher();
    let (ok, out) = l.run(&["spawn", "a", l.wt.to_str().unwrap(), ".router/briefs/b.md", "opus"]);
    assert!(ok, "{out}");
    let sid = field(&out, "session=").to_string();
    write_transcript(&l, &l.wt, &sid, &[usage("2027-01-15T07:00:00Z", 1, 1000, 0, "5m", false)]);
    let path = transcript_path(&l, &l.wt, &sid);
    std::fs::set_permissions(&path, std::os::unix::fs::PermissionsExt::from_mode(0o000)).unwrap();
    let (ok, out) = l.run_env(&["status", "a"], &[("ROUTER_NOW", "1800000000")]);
    let _ = std::fs::set_permissions(&path, std::os::unix::fs::PermissionsExt::from_mode(0o644));
    assert!(ok, "{out}");
    assert!(out.contains("usage=unreadable"), "an unreadable transcript was not named: {out}");
}

/// E-WSANDBOX.W5 (owner rulings 2026-11-26, rule 4): `status` reads each worker's context and cache
/// state from its transcript's assistant usage records and timestamps alone, newest run first: context
/// is the last record's input + cache write + cache read, the peak the largest, idle the minutes since
/// the last record, the lifetime that of the newest cache write (1h or 5m), warm while idle is under
/// it, and whether the context fits the ceiling for that state. A sidechain record is not the
/// worker's context. The clock is ROUTER_NOW (2027-01-15T08:00:00Z here).
#[test]
fn status_reads_context_and_cache_from_usage_records_at_a_fixed_clock() {
    let l = launcher();
    let now = [("ROUTER_NOW", "1800000000")];
    let spawn = |name: &str| {
        let (ok, out) = l.run(&["spawn", name, l.wt.to_str().unwrap(), ".router/briefs/b.md", "opus"]);
        assert!(ok, "{out}");
        field(&out, "session=").to_string()
    };
    let a = spawn("a");
    write_transcript(
        &l,
        &l.wt,
        &a,
        &[
            user_line("2027-01-15T06:29:00Z"),
            usage("2027-01-15T06:30:00.250Z", 3, 20000, 0, "1h", false),
            usage("2027-01-15T07:00:00Z", 1, 900000, 0, "5m", true),
            usage("2027-01-15T07:30:00Z", 2, 1000, 150000, "1h", false),
            user_line("2027-01-15T07:31:00Z"),
        ],
    );
    let b = spawn("b");
    l.stop("b");
    write_transcript(&l, &l.wt, &b, &[usage("2027-01-15T07:10:00Z", 5, 260000, 0, "5m", false), usage("2027-01-15T07:50:00Z", 0, 0, 250000, "5m", false)]);
    let c = spawn("c");
    l.stop("c");
    let d = spawn("d");
    write_transcript(&l, &l.wt, &d, &[user_line("2027-01-15T07:59:00Z")]);

    let want = [
        format!("STATUS name=d state=idle session={d} profile=default usage=none"),
        format!("STATUS name=c state=stopped session={c} profile=default transcript=none"),
        format!("STATUS name=b state=stopped session={b} profile=default context=250000 peak=260005 idle=10m cache=cold ttl=5m cold-max=200000 warm-max=400000 fits=no"),
        format!("STATUS name=a state=idle session={a} profile=default context=151002 peak=151002 idle=30m cache=warm ttl=1h cold-max=200000 warm-max=400000 fits=yes"),
    ];
    // newest run first, by the run dir's second; these four may share one, so the lines are compared as a set
    let (ok, out) = l.run_env(&["status"], &now);
    assert!(ok, "{out}");
    let mut got: Vec<&str> = out.lines().collect();
    got.sort();
    let mut sorted: Vec<&str> = want.iter().map(String::as_str).collect();
    sorted.sort();
    assert_eq!(got, sorted, "{out}");
    // status is read-only: it starts, stops and removes nothing
    assert!(calls(&l.state).iter().rev().take_while(|(_, a)| a[0] != "--bg" && a[0] != "stop").all(|(_, a)| a[0] == "agents"));
    let (ok, out) = l.run_env(&["status", "a"], &now);
    assert!(ok, "{out}");
    assert_eq!(out.lines().collect::<Vec<_>>(), [want[3].as_str()]);
    // a 1h write still warm at 59 minutes, cold at 60
    for (clock, cache) in [("1800001740", "cache=warm"), ("1800001800", "cache=cold")] {
        let (ok, out) = l.run_env(&["status", "a"], &[("ROUTER_NOW", clock)]);
        assert!(ok && out.contains(cache), "{clock}: {out}");
    }
    let (ok, out) = l.run_env(&["status", "x"], &now);
    assert!(!ok && out.contains("no recorded run of x"), "{out}");
    for args in [vec!["status", "a", "b"], vec!["status", "A"]] {
        assert!(!l.run_env(&args, &now).0, "{args:?}");
    }
    let (ok, out) = l.run_env(&["status"], &[("ROUTER_NOW", "soon")]);
    assert!(!ok && out.contains("ROUTER_NOW"), "{out}");
    // status needs the ceilings; spawn does not
    commit_edited_config(&l, |c| c.lines().filter(|x| !x.starts_with("reuse_max_context_")).collect::<Vec<_>>().join("\n") + "\n");
    let (ok, out) = l.run_env(&["status"], &now);
    assert!(!ok && out.contains("reuse_max_context_cold"), "{out}");
    assert!(l.run(&["spawn", "e", l.wt.to_str().unwrap(), ".router/briefs/b.md", "opus"]).0);
}

/// E-WSANDBOX.W5 (open question 2, default): the two reuse ceilings are `[router]` keys of digits,
/// given together, the warm one not below the cold one; anything else refuses the whole policy, as the
/// reader does for every other key.
#[test]
fn the_reuse_ceilings_are_two_digit_keys_given_together_warm_not_below_cold() {
    let l = launcher();
    let spawn = |name: &str| l.run(&["spawn", name, l.wt.to_str().unwrap(), ".router/briefs/b.md", "opus"]);
    let base = std::fs::read_to_string(l.main.join(".keel/config.toml")).unwrap();
    assert!(base.contains("reuse_max_context_cold = 200000\nreuse_max_context_warm = 400000\n"), "the fixture lacks the ceilings");
    let without = base.replace("reuse_max_context_cold = 200000\nreuse_max_context_warm = 400000\n", "");
    l.commit_config(Some(&without));
    let (ok, out) = spawn("s0");
    assert!(ok, "spawn needs no ceilings: {out}");
    for (i, bad) in [
        "reuse_max_context_cold = 200000\nreuse_max_context_cold = 200000\nreuse_max_context_warm = 400000\n",
        "reuse_max_context_cold = \"200000\"\nreuse_max_context_warm = 400000\n",
        "reuse_max_context_cold = 0\nreuse_max_context_warm = 400000\n",
        "reuse_max_context_cold = 0200000\nreuse_max_context_warm = 400000\n",
        "reuse_max_context_cold = 200000\nreuse_max_context_warm = 100000\n",
        "reuse_max_context_cold = 200000\n",
        "reuse_max_context_warm = 400000\n",
        "reuse_max_context_cold = 2e5\nreuse_max_context_warm = 400000\n",
    ]
    .iter()
    .enumerate()
    {
        l.commit_config(Some(&base.replace("reuse_max_context_cold = 200000\nreuse_max_context_warm = 400000\n", bad)));
        let (ok, out) = spawn(&format!("s{}", i + 1));
        assert!(!ok && out.contains("the worker policy in .keel/config.toml at HEAD of"), "{bad:?}: {out}");
    }
    l.commit_config(Some(&base.replace("reuse_max_context_warm = 400000", "reuse_max_context_warm = 200000")));
    assert!(spawn("s9").0, "warm equal to cold is admitted");
}

/// E-WSANDBOX.W5: the router may resume a worker and read status by name, in plain words, and nothing
/// wider: no session id, path, second name, option, quote or separator.
#[test]
fn router_guard_admits_resume_and_status_by_name_alone() {
    for ok in ["keel router worker resume w1", "keel router worker resume e-wsandbox-w5-build", "keel router worker status", "keel router worker status w1"] {
        assert_eq!(bash(ok), None, "guard denied {ok:?}");
    }
    for no in [
        "keel router worker resume",
        "keel router worker resume w1 0b8a4f4e-1c2d-4e5f-8a9b-0c1d2e3f4a5b",
        "keel router worker resume ../w1",
        "keel router worker resume W1",
        "keel router worker resume -w1",
        "keel router worker resume w1 --effort high",
        "keel router worker resume \"w1\"",
        "keel router worker resume w1; kill 1",
        "keel router worker status w1 w2",
        "keel router worker status --all",
        "keel router worker status /tmp/x",
        "keel router worker statusx",
        "ROUTER_NOW=1 keel router worker status",
    ] {
        assert!(bash(no).is_some(), "guard allowed {no:?}");
    }
}

/// E-WSANDBOX.W5 (owner rulings 2026-11-26 and the plan's rulings of 2026-11-28): the reuse rules are
/// stated once, in the keel-router skill, by the ceiling keys and never their numbers; a fix goes to
/// its author under the ceiling and fresh past it unless the owner says otherwise; not resuming a
/// reviewer is an instruction; the old 'fresh worker' fix row is gone; project-router and router.md
/// name the two new shapes; worker-ops names what status prints.
#[test]
fn the_reuse_rules_are_stated_once_by_their_keys() {
    let read = |p: &str| std::fs::read_to_string(root().join(p)).unwrap();
    for f in ["SKILL.md", "references/worker-ops.md", "references/checklists.md"] {
        assert_eq!(read(&format!("skills/keel-router/{f}")), read(&format!(".claude/skills/keel-router/{f}")), "the two keel-router copies of {f} differ");
    }
    let skill = read("skills/keel-router/SKILL.md");
    let flat = skill.split_whitespace().collect::<Vec<_>>().join(" ");
    for said in [
        "reuse_max_context_cold",
        "reuse_max_context_warm",
        "<launcher> resume <name>",
        "<launcher> status",
        "do not resume a reviewer",
        "unless the owner says otherwise",
    ] {
        assert!(flat.contains(said), "keel-router SKILL.md does not state {said:?}");
    }
    assert!(!flat.contains("fix round (fresh worker, new tip, re-gate)"), "the review table still sends every fix fresh");
    let numbers = regex::Regex::new(r"\b(200000|400000|200,000|400,000|200k|400k)\b").unwrap();
    for doc in [
        "skills/keel-router/SKILL.md",
        "skills/keel-router/references/worker-ops.md",
        "skills/keel-router/references/checklists.md",
        ".claude/skills/project-router/SKILL.md",
    ] {
        let text = read(doc);
        assert!(!numbers.is_match(&text), "{doc} writes a ceiling instead of its key: {:?}", numbers.find(&text));
    }
    assert!(read("skills/keel-router/references/checklists.md").contains("reuse rule"), "checklists do not point at the reuse rule");
    let ops = read("skills/keel-router/references/worker-ops.md");
    for said in ["STATUS name=", "RESUMED name=", "fits="] {
        assert!(ops.contains(said), "worker-ops does not name {said:?}");
    }
    let project_router = read(".claude/skills/project-router/SKILL.md");
    for said in ["keel router worker resume <name>", "keel router worker status"] {
        assert!(project_router.contains(said), "project-router does not name {said:?}");
    }
    // E-WSANDBOX.W7 G2 (owner, 2026-11-28): router.md lists no shapes and points to the guard and UC-ROUTE-6,
    // so resume and status are pinned in UC-ROUTE-6
    let uc = read("docs/use-cases/router.yaml").split_whitespace().collect::<Vec<_>>().join(" ");
    assert!(uc.contains("`resume <name>`") && uc.contains("`status [<name>]`"), "UC-ROUTE-6 omits resume or status");
}

/// E-WSANDBOX.W5 review round 1 (blocker): Claude Code writes a synthetic assistant record for an API
/// error (model `<synthetic>`, `isApiErrorMessage`, all-zero usage); it is not the worker's context, so
/// status reads the last real record.
#[test]
fn status_skips_synthetic_api_error_records() {
    let l = launcher();
    let now = [("ROUTER_NOW", "1800000000")];
    let (ok, out) = l.run(&["spawn", "f", l.wt.to_str().unwrap(), ".router/briefs/b.md", "opus"]);
    assert!(ok, "{out}");
    let f = field(&out, "session=").to_string();
    let synthetic = |ts: &str| {
        serde_json::json!({"type": "assistant", "isSidechain": false, "isApiErrorMessage": true, "timestamp": ts,
            "message": {"model": "<synthetic>", "role": "assistant", "content": [{"type": "text", "text": "API Error: 429 rate_limit"}],
                "usage": {"input_tokens": 0, "cache_creation_input_tokens": 0, "cache_read_input_tokens": 0, "output_tokens": 0}}})
        .to_string()
    };
    write_transcript(&l, &l.wt, &f, &[usage("2027-01-15T07:30:00Z", 2, 1000, 180000, "1h", false), synthetic("2027-01-15T07:58:00Z")]);
    let (ok, out) = l.run_env(&["status", "f"], &now);
    assert!(ok, "{out}");
    assert_eq!(
        out.trim_end(),
        format!("STATUS name=f state=idle session={f} profile=default context=181002 peak=181002 idle=30m cache=warm ttl=1h cold-max=200000 warm-max=400000 fits=yes")
    );
    write_transcript(&l, &l.wt, &f, &[synthetic("2027-01-15T07:58:00Z")]);
    let (ok, out) = l.run_env(&["status", "f"], &now);
    assert!(ok && out.trim_end().ends_with(&format!("session={f} profile=default usage=none")), "{out}");
}

/// E-WSANDBOX.W5 review round 1: resume and status find a session's transcript by its id in any project
/// dir, as the watchdog does (no re-encoding of the worktree path); and a run dir missing one of its files is refused by that file's
/// name, before any start (each record is read on its own line, so set -e stops on the first missing).
#[test]
fn resume_finds_the_transcript_by_session_id_and_names_a_missing_run_file() {
    let l = launcher();
    assert!(l.run(&["spawn", "s1", l.wt.to_str().unwrap(), ".router/briefs/b.md", "opus"]).0);
    let sid = field(&l.run(&["status", "s1"]).1, "session=").to_string();
    l.stop("s1");
    let dir = l.state.join("home/.claude/projects/-p");
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join(format!("{sid}.jsonl")), usage("2027-01-15T07:00:05Z", 3, 30000, 0, "1h", false) + "\n").unwrap();
    let (ok, out) = l.run_env(&["status", "s1"], &[("ROUTER_NOW", "1800000000")]);
    assert!(ok && out.contains(&format!("session={sid} profile=default context=30003 ")), "status reads the transcript in any project dir: {out}");
    let (ok, out) = l.run(&["resume", "s1"]);
    assert!(ok && out.starts_with("RESUMED name=s1 "), "{out}");
    l.stop("s1");

    let before = l.starts("s1");
    let run = runs_of(&l, "s1", "resume")[0].clone();
    std::fs::set_permissions(&run, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
    std::fs::remove_file(run.join("effort")).unwrap();
    let (ok, out) = l.run(&["resume", "s1"]);
    assert!(!ok && out.contains("lacks its effort file"), "{out}");
    assert_eq!(l.starts("s1"), before);
}

/// E-WSANDBOX.W5 independent review round 1: no text sends an unlisted or stopped worker straight to a
/// fresh one past "Reuse or fresh" (the WAKE step, the retire rule, lesson C13); rule 4 names every
/// refusal; worker-ops documents status's state word, the skipped synthetic record, usage=unreadable,
/// and resume's limits (a run with no session, a crashed worker still listed: R56).
#[test]
fn an_unlisted_or_stopped_worker_goes_through_reuse_or_fresh() {
    let read = |p: &str| std::fs::read_to_string(root().join(p)).unwrap();
    let flat = |p: &str| read(p).split_whitespace().collect::<Vec<_>>().join(" ");
    let ops = flat("skills/keel-router/references/worker-ops.md");
    assert!(ops.contains("not listed unasked → SKILL.md \"Reuse or fresh\""), "worker-ops' WAKE step bypasses the reuse rule");
    for said in ["usage=unreadable", "synthetic API-error record", "a blocked one such as `waiting`", "records none", "R56"] {
        assert!(ops.contains(said), "worker-ops does not document {said:?}");
    }
    let skill = flat("skills/keel-router/SKILL.md");
    assert!(!skill.contains("Never stop uncommitted work; hand it to a fresh worker"), "SKILL.md's retire rule bypasses the reuse rule");
    assert!(skill.contains("comes back by \"Reuse or fresh\""), "SKILL.md's retire rule does not point at the reuse rule");
    assert!(skill.contains("unlinked or without the worker persona, a model, effort or mode"), "rule 4 omits a refusal");
    let lessons = flat("skills/keel-router/references/lessons.md");
    assert!(!lessons.contains("spawns a fresh one for an unlisted one"), "lesson C13 bypasses the reuse rule");
    assert!(lessons.contains("\"Reuse or fresh\""), "lesson C13 does not point at the reuse rule");
}

// ---- E-WSANDBOX.W7 review round 1 (cr FAIL: 2 blockers, 2 importants; independent review HIGH) ----

/// E-WHOST.W1 (DEC-91): resume rebuilds a stopped worker on its recorded profile, model and role from the list
/// as committed now - the provider keys and the denied settings file again - and refuses once the list no
/// longer allows it (the profile gone, its model dropped, its role dropped). A run from before E-WHOST, which
/// recorded no profile, comes back on the list's default.
#[test]
fn resume_rebuilds_on_the_recorded_profile_or_refuses_when_the_list_drops_it() {
    use super::profiles::{last_bg, with_profiles, PROFILES_ROUTER};
    let l = launcher();
    let f = with_profiles(&l, PROFILES_ROUTER);
    let spawn = |name: &str, extra: &[&str]| {
        let mut args = vec!["spawn", name, l.wt.to_str().unwrap(), ".router/briefs/b.md", "opencode-go/kimi-k3", "--profile", "opengo"];
        args.extend(extra);
        let (ok, out) = l.run(&args);
        assert!(ok, "{out}");
        let sid = field(&out, "session=").to_string();
        let a = last_bg(&l, name);
        l.stop(name);
        write_transcript(&l, &l.wt, &sid, &[user_line("2027-01-15T07:00:00Z")]);
        a
    };
    let spawned = spawn("p1", &["--role", "planner"]);
    let (ok, out) = l.run(&["resume", "p1"]);
    assert!(
        ok && out.lines().nth(1).unwrap().starts_with("RESUMED name=p1 ")
            && out.contains(" effort=high ")
            && out.contains(" profile=opengo model=opencode-go/kimi-k3"),
        "{out}"
    );
    // E-PROFENV: the resume follows the OVERRIDDEN line, and its settings file equals the spawn's on an unchanged file
    assert!(out.lines().next().unwrap().starts_with("OVERRIDDEN profile=opengo file=~/.claude/oc.settings.json keys="), "{out}");
    let resumed = last_bg(&l, "p1");
    assert_eq!(option(&resumed, "--model"), "opencode-go/kimi-k3");
    assert_eq!(rebuilt_settings(&resumed), rebuilt_settings(&spawned));
    assert!(settings_of(&resumed)["sandbox"]["filesystem"]["denyRead"].as_array().unwrap().iter().any(|v| v == f.to_str().unwrap()));
    let resume_dir = runs_of(&l, "p1", "resume")[0].clone();
    assert_eq!(std::fs::read_to_string(resume_dir.join("role")).unwrap(), "planner\n");
    l.stop("p1");
    // a key added between stop and resume reaches the resumed worker's settings file
    std::fs::write(&f, oc_settings_added(&l.state.join("home"))).unwrap();
    std::fs::set_permissions(&f, std::os::unix::fs::PermissionsExt::from_mode(0o600)).unwrap();
    let (ok, out) = l.run(&["resume", "p1"]);
    assert!(ok, "{out}");
    assert_eq!(settings_of(&last_bg(&l, "p1"))["env"]["OPENCODE_ADDED"], "yes", "the file as it reads now must reach the resumed worker");
    std::fs::write(&f, super::profiles::oc_settings(&l.state.join("home"))).unwrap();
    std::fs::set_permissions(&f, std::os::unix::fs::PermissionsExt::from_mode(0o600)).unwrap();
    l.stop("p1");

    let refused = |name: &str, router: &str, why: &str| {
        spawn(name, &[]);
        l.commit_config(Some(&config_with_router(router)));
        let before = l.starts(name);
        let (ok, out) = l.run(&["resume", name]);
        assert!(!ok && out.contains(why) && out.contains(": spawn a fresh worker"), "{out}");
        assert_eq!(l.starts(name), before);
        l.commit_config(Some(&config_with_router(PROFILES_ROUTER)));
    };
    refused("g1", &PROFILES_ROUTER.replace("[router.profile.opengo]", "[router.profile.other]"), "no profile opengo in .keel/config.toml at HEAD");
    // E-RUNFIX.W7: the model and role lists guide, they do not gate; the recorded model and level resume
    let resumes = |name: &str, router: &str, want: &str| {
        spawn(name, &[]);
        l.commit_config(Some(&config_with_router(router)));
        let (ok, out) = l.run(&["resume", name]);
        assert!(ok && out.contains(want), "{out}");
        l.stop(name);
        l.commit_config(Some(&config_with_router(PROFILES_ROUTER)));
    };
    resumes("g2", &PROFILES_ROUTER.replace(", \"opencode-go/kimi-k3\"]", "]"), " model=opencode-go/kimi-k3");
    resumes(
        "g3",
        &PROFILES_ROUTER.replace(
            "efforts = { worker = \"low\", planner = \"high\" }\nroles = [\"worker\", \"planner\"]",
            "efforts = { planner = \"high\" }\nroles = [\"planner\"]",
        ),
        " effort=low ",
    );

    // a run recorded before E-WHOST (no profile, no role file) resumes on the list's default
    l.commit_config(Some(&keys_config()));
    spawn_and_stop(&l, "old", &l.wt, &[]);
    let d = runs_of(&l, "old", "spawn")[0].clone();
    std::fs::set_permissions(&d, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
    std::fs::remove_file(d.join("profile")).unwrap();
    std::fs::remove_file(d.join("role")).unwrap();
    with_profiles(&l, PROFILES_ROUTER);
    let (ok, out) = l.run(&["resume", "old"]);
    assert!(ok && out.contains(" profile=default model=opus"), "{out}");
}

/// E-REVMODEL: a finder resumes as a finder (its read-only limits and its subagent pin rebuilt), and a review session
/// resumes with the list its run recorded - but (review fix round, important 4 and low 10) only while the worktree is
/// still clean at the finder's tip and the recorded copy still matches its sha256.
#[test]
fn a_finder_resumes_as_a_finder_and_a_review_with_its_recorded_list_at_the_same_tip() {
    use super::profiles::{brief_dir, finder, last_bg, list_after, with_profiles, CANDIDATES, REVIEW_ROUTER};
    let l = launcher();
    with_profiles(&l, REVIEW_ROUTER);
    let wt = l.wt.to_str().unwrap();
    let fsid = finder(&l, "f1", &l.wt, Some(CANDIDATES), false);
    let spawned = last_bg(&l, "f1");
    let (ok, out) = l.run(&["spawn", "v1", wt, ".router/briefs/b.md", "sonnet", "--profile", "sonnet", "--review", "--candidates", "f1"]);
    assert!(ok, "{out}");
    let vsid = field(&out, "session=").to_string();
    let sha = field(&out, "candidates_sha256=").to_string();
    let finder_txt = std::fs::read_to_string(brief_dir(&l, "v1").join("finder.txt")).unwrap();
    l.stop("v1");
    write_transcript(&l, &l.wt, &fsid, &[user_line("2027-01-15T07:00:00Z")]);
    write_transcript(&l, &l.wt, &vsid, &[user_line("2027-01-15T07:00:00Z")]);
    let (ok, out) = l.run(&["resume", "f1"]);
    assert!(ok && out.contains(" effort=medium ") && !out.contains("candidates="), "{out}");
    let resumed = last_bg(&l, "f1");
    assert_eq!(scrub_argv(&list_after(&resumed, "--disallowedTools")), scrub_argv(&list_after(&spawned, "--disallowedTools")));
    assert_eq!(rebuilt_settings(&resumed), rebuilt_settings(&spawned));
    assert_eq!(std::fs::read_to_string(runs_of(&l, "f1", "resume")[0].join("role")).unwrap(), "finder\n");
    l.stop("f1");
    let (ok, out) = l.run(&["resume", "v1"]);
    assert!(ok && out.contains(&format!(" candidates=2 candidates_sha256={sha}")), "{out}");
    let rd = runs_of(&l, "v1", "resume")[0].clone();
    let d = PathBuf::from(std::fs::read_to_string(rd.join("brief-copy")).unwrap().trim());
    assert_eq!(std::fs::read_to_string(d.join("candidates.json")).unwrap(), CANDIDATES);
    assert_eq!(std::fs::read_to_string(d.join("finder.txt")).unwrap(), finder_txt);
    l.stop("v1");
    // the worktree moved since the finder's tip: the resume is refused, nothing started
    let before = l.starts("v1");
    git(&l.wt, &["commit", "-q", "--allow-empty", "-m", "a fix after the finders ran"]);
    let (ok, out) = l.run(&["resume", "v1"]);
    assert!(!ok && out.contains("the worktree moved since the finder started"), "{out}");
    assert_eq!(l.starts("v1"), before);
    // the recorded copy no longer matches its sha256: refused
    let rec = rd.join("candidates.json");
    std::fs::set_permissions(&rd, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
    std::fs::set_permissions(&rec, std::os::unix::fs::PermissionsExt::from_mode(0o644)).unwrap();
    std::fs::write(&rec, "[]").unwrap();
    let (ok, out) = l.run(&["resume", "v1"]);
    assert!(!ok && out.contains("no longer matches its sha256"), "{out}");
    assert_eq!(l.starts("v1"), before);
}
