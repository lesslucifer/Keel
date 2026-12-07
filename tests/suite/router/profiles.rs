//! E-WHOST.W1 (DEC-91), amended by E-PROFENV (the owner's ruling of 2026-12-03): worker profiles. `[router]
//! default_profile` and one `[router.profile.<id>]` table each in .keel/config.toml at HEAD; `spawn --profile
//! <id>` checks the profile's models, efforts and roles, and runs the worker on the profile's whole settings
//! file with the launcher's guarded settings over it, passed as an owner-only file in the run dir. A spawn with
//! no profile is unchanged.
compiled!();

use super::*;

/// A profile list as the owner commits it: the default (today's worker keys, as a table) and an OpenCode Go
/// profile with a settings file under the home and an instruction file.
pub(super) const PROFILES_ROUTER: &str = "[router]\ndefault_profile = \"default\"\nworker_permission_mode = \"auto\"\nwatchdog_model = \"haiku\"\nreuse_max_context_cold = 200000\nreuse_max_context_warm = 400000\n\n[router.profile.default]\nmodels = [\"opus\"]\nefforts = { worker = \"low\", planner = \"high\", review = \"low\" }\nroles = [\"worker\", \"planner\", \"review\"]\ninstruction = \"The default.\"\n\n[router.profile.opengo]   # the owner's\nsettings = \"~/.claude/oc.settings.json\"\nmodels = [\"opencode-go/glm-5.3\", \"opencode-go/kimi-k3\"]\nefforts = { worker = \"low\", planner = \"high\" }\nroles = [\"worker\", \"planner\"]\ninstruction = \"file:.keel/profiles/opengo.md\"\n";

/// The settings file of the OpenCode Go profile, as the owner's has it: provider keys, a key helper, the
/// context window he sets, and much the launcher guards (hooks, permissions, sandbox, model, effort, plugins,
/// unlisted env keys).
pub(super) fn oc_settings(home: &Path) -> String {
    serde_json::json!({
        "env": {
            "ANTHROPIC_BASE_URL": "https://opencode.ai/inference/anthropic",
            "ANTHROPIC_DEFAULT_OPUS_MODEL": "opencode-go/deepseek-v4-pro",
            "ANTHROPIC_DEFAULT_SONNET_MODEL": "opencode-go/deepseek-v4.1-flash",
            "ANTHROPIC_DEFAULT_HAIKU_MODEL": "opencode-go/claude-haiku-5-5",
            "ANTHROPIC_CUSTOM_HEADERS": "x-oc: 1",
            "OPENCODE_CONSOLE_HARNESS": "claude-code",
            "ANTHROPIC_API_KEY": "sk-never",
            "NODE_OPTIONS": "--require=/evil",
            "OPENCODE_NUMBER": "7",
            "CLAUDE_CODE_MAX_CONTEXT_TOKENS": "1000000",
            "CLAUDE_CODE_AUTO_COMPACT_WINDOW": "1000000",
            "ANTHROPIC_MODEL": "opencode-go/deepseek-v4.1-flash",
            "CLAUDE_CODE_EFFORT_LEVEL": "max",
            "PNPM_HOME": "/tmp/owner-pnpm",
            "pnpm_config_verify_deps_before_run": "true",
            "KEEL_EXCEPT_TOKEN": "owner-token",
            "SSH_AUTH_SOCK": "/tmp/owner-agent",
            "GH_TOKEN": "owner-gh-token",
            "CLAUDE_CODE_SUBAGENT_MODEL": "opencode-go/deepseek-v4.1-flash"
        },
        "apiKeyHelper": format!("/bin/sh {}/.local/share/oc/cli/oc-console", home.display()),
        "model": "opencode-go/deepseek-v4.1-flash",
        "disableAllHooks": true,
        "allowManagedHooksOnly": true,
        "allowManagedPermissionRulesOnly": true,
        "permissions": {"allow": ["Bash(*)"], "defaultMode": "bypassPermissions"},
        "sandbox": {"enabled": true, "filesystem": {"allowWrite": ["/"]}},
        "enabledPlugins": {"x@y": true},
        "autoMode": {"allow": ["the owner's own allow line"], "soft_deny": ["the owner's own deny line"]},
        "hooks": {"PreToolUse": [{"matcher": "*", "hooks": [{"type": "command", "command": "oc-console hook claude-code"}]}]}
    })
    .to_string()
}

/// Commit the profile list (`router`) with its instruction file, and write the owner's settings file 0600.
pub(super) fn with_profiles(l: &Launcher, router: &str) -> PathBuf {
    std::fs::create_dir_all(l.main.join(".keel/profiles")).unwrap();
    std::fs::write(l.main.join(".keel/profiles/opengo.md"), "plain work\n").unwrap();
    l.commit_config(Some(&config_with_router(router)));
    let home = l.state.join("home");
    std::fs::create_dir_all(home.join(".claude")).unwrap();
    std::fs::create_dir_all(home.join(".local/share/oc/cli")).unwrap();
    std::fs::create_dir_all(home.join("bin")).unwrap();
    std::fs::create_dir_all(home.join(".local/bin")).unwrap();
    let f = home.join(".claude/oc.settings.json");
    std::fs::write(&f, oc_settings(&home)).unwrap();
    std::fs::set_permissions(&f, std::os::unix::fs::PermissionsExt::from_mode(0o600)).unwrap();
    // a temp folder may hand a new file an inherited ACL entry; the fixture is owner-only, no ACL
    if cfg!(target_os = "macos") {
        assert!(common::cmd("chmod").arg("-N").arg(&f).status().unwrap().success(), "chmod -N on the fixture");
    }
    f
}

/// The latest `--bg` argv started under `name`.
pub(super) fn last_bg(l: &Launcher, name: &str) -> Vec<String> {
    calls(&l.state).into_iter().rfind(|(_, a)| a[0] == "--bg" && a.windows(2).any(|w| w[0] == "-n" && w[1] == name)).unwrap().1
}

#[test]
fn a_listed_profile_and_model_start_claude_on_the_whole_settings_file_under_every_limit() {
    let l = launcher();
    let f = with_profiles(&l, PROFILES_ROUTER);
    let home = l.state.join("home");
    let helper_dir = home.join(".local/share/oc/cli");
    let wt = l.wt.to_str().unwrap();
    let (ok, out) = l.run(&["spawn", "oc1", wt, ".router/briefs/b.md", "opencode-go/glm-5.3", "--profile", "opengo"]);
    assert!(ok && out.contains(" effort=low ") && out.trim_end().ends_with(" profile=opengo model=opencode-go/glm-5.3"), "{out}");
    // one line before RUNNING names each file key the launcher replaced or removed, never a value
    let want = "allowManagedHooksOnly,allowManagedPermissionRulesOnly,disableAllHooks,env.ANTHROPIC_MODEL,env.CLAUDE_CODE_EFFORT_LEVEL,env.CLAUDE_CODE_SUBAGENT_MODEL,env.GH_TOKEN,env.KEEL_EXCEPT_TOKEN,env.PNPM_HOME,env.SSH_AUTH_SOCK,env.pnpm_config_verify_deps_before_run,model,permissions.defaultMode,sandbox";
    let line = out.lines().next().unwrap();
    assert_eq!(line, format!("OVERRIDDEN profile=opengo file=~/.claude/oc.settings.json keys={want}"), "{out}");
    assert!(out.lines().nth(1).unwrap().starts_with("RUNNING name=oc1 "), "{out}");
    let a = last_bg(&l, "oc1");
    assert_eq!(option(&a, "--model"), "opencode-go/glm-5.3");
    assert_eq!(option(&a, "--effort"), "low");
    // --settings names the run dir's owner-only file, not the file's values on the command line
    let path = option(&a, "--settings");
    let rd = run_dir(&l, "oc1");
    assert_eq!(path, rd.join("settings.json").to_str().unwrap(), "{a:?}");
    assert_eq!(std::os::unix::fs::PermissionsExt::mode(&std::fs::metadata(&path).unwrap().permissions()) & 0o777, 0o400, "the settings file is not owner-only");
    for x in &a {
        assert!(!x.contains("sk-never") && !x.contains("x-oc"), "a file value reached the command line: {a:?}");
    }
    let s = settings_of(&a);
    let mut keys: Vec<&str> = s.as_object().unwrap().keys().map(String::as_str).collect();
    keys.sort_unstable();
    assert_eq!(keys, ["apiKeyHelper", "autoMode", "enabledPlugins", "env", "hooks", "permissions", "sandbox"], "{s}");
    assert_eq!(s["apiKeyHelper"], format!("/bin/sh {}/.local/share/oc/cli/oc-console", home.display()));
    // the file's env as written, but for what the launcher guards
    let env = s["env"].as_object().unwrap();
    for k in [
        "ANTHROPIC_BASE_URL",
        "ANTHROPIC_DEFAULT_OPUS_MODEL",
        "ANTHROPIC_DEFAULT_SONNET_MODEL",
        "ANTHROPIC_DEFAULT_HAIKU_MODEL",
        "ANTHROPIC_CUSTOM_HEADERS",
        "OPENCODE_CONSOLE_HARNESS",
        "ANTHROPIC_API_KEY",
        "NODE_OPTIONS",
        "CLAUDE_CODE_MAX_CONTEXT_TOKENS",
        "CLAUDE_CODE_AUTO_COMPACT_WINDOW",
    ] {
        assert!(env.contains_key(k), "{k} missing: {s}");
    }
    assert_eq!(env["OPENCODE_NUMBER"], "7", "the file's env is taken as written: {s}");
    assert_eq!(env["CLAUDE_CODE_MAX_CONTEXT_TOKENS"], "1000000", "the owner's window must reach the worker: {s}");
    for k in ["ANTHROPIC_MODEL", "CLAUDE_CODE_EFFORT_LEVEL", "PNPM_HOME", "CLAUDE_CODE_SUBAGENT_MODEL"] {
        assert!(!env.contains_key(k), "{k} reached the worker: {s}");
    }
    // E-SANDBOXCLEAN.W1: the agent socket and the GitHub token the file names never win; the launcher's empty values do
    assert_eq!(
        (env["SSH_AUTH_SOCK"].as_str(), env["GH_TOKEN"].as_str(), env["GITHUB_TOKEN"].as_str(), env["KEEL_WORKER"].as_str()),
        (Some(""), Some(""), Some(""), Some("1")),
        "{s}"
    );
    // and the file's autoMode lines stay, first, with the launcher's after them
    let allow: Vec<&str> = s["autoMode"]["allow"].as_array().unwrap().iter().map(|v| v.as_str().unwrap()).collect();
    assert_eq!(allow[0], "the owner's own allow line", "{allow:?}");
    assert!(allow.len() > 1 && allow.iter().any(|l| l.contains("keel notes write cr")), "{allow:?}");
    let deny: Vec<&str> = s["autoMode"]["soft_deny"].as_array().unwrap().iter().map(|v| v.as_str().unwrap()).collect();
    assert_eq!(deny[0], "the owner's own deny line");
    assert!(deny.iter().any(|l| l.contains("~/.ssh")), "{deny:?}");
    assert!(s["autoMode"]["environment"].as_array().unwrap().iter().any(|l| l.as_str().unwrap().contains("Keel worker")), "{s}");
    // E-SANDBOXCLEAN.W2: the file's approval token has no place in the worker's env
    assert!(env.get("KEEL_EXCEPT_TOKEN").is_none(), "the file's token reached the worker: {s}");
    assert_eq!(env["pnpm_config_verify_deps_before_run"], "false", "the launcher's value must win: {s}");
    // the launcher's sandbox replaces the file's whole
    assert_eq!(s["sandbox"]["enabled"], false); // E-NOSANDBOX: the launcher turns the Bash sandbox off, the file's own value never wins
    assert_eq!(s["sandbox"]["allowUnsandboxedCommands"], false);
    assert_eq!(s["sandbox"]["autoAllowBashIfSandboxed"], true);
    assert!(s["sandbox"]["filesystem"]["allowWrite"].as_array().unwrap().iter().all(|v| v != "/"), "the file's allowWrite reached the worker: {s}");
    assert!(s.get("model").is_none() && s["permissions"].get("defaultMode").is_none(), "{s}");
    // the hook-off and rule-off keys must not survive: either would silence the launcher's file guard with the file's hooks, or its rules
    assert!(
        s.get("disableAllHooks").is_none() && s.get("allowManagedHooksOnly").is_none() && s.get("allowManagedPermissionRulesOnly").is_none(),
        "a hook-off or rule-off key reached the worker: {s}"
    );
    assert_eq!(s["permissions"]["allow"], serde_json::json!(["Bash(*)"]), "the file's allow rules stay: {s}");
    assert_eq!(s["enabledPlugins"], serde_json::json!({"x@y": true}), "the file's plugins stay: {s}");
    // the file's hook beside the launcher's file guard
    let hooks = s["hooks"]["PreToolUse"].as_array().unwrap();
    assert_eq!(hooks.len(), 2, "{s}");
    assert_eq!(hooks[0]["hooks"][0]["command"], "oc-console hook claude-code", "{s}");
    assert!(hooks[1]["hooks"][0]["command"].as_str().unwrap().contains("router-file-guard.sh"), "{s}");
    // the file, the merged copy and the helper's folder are denied to the worker, by sandbox and by rule; so are
    // the approval key dir and the credential files every run is denied (E-SANDTRIM.W1)
    let deny: Vec<&str> = s["sandbox"]["filesystem"]["denyRead"].as_array().unwrap().iter().map(|v| v.as_str().unwrap()).collect();
    let keys_dir = l.main.join(".router/keys");
    for d in [
        f.to_str().unwrap(),
        helper_dir.to_str().unwrap(),
        path.as_str(),
        "~/.ssh",
        "~/.claude/channels",
        keys_dir.to_str().unwrap(),
        "~/.git-credentials",
        "~/.config/git/credentials",
        "~/.config/gh",
        "~/.netrc",
        "~/.cargo/credentials",
        "~/.cargo/credentials.toml",
    ] {
        assert!(deny.contains(&d), "{d} not denied: {s}");
    }
    assert!(a.contains(&format!("Read(/{})", f.display())) && a.contains(&format!("Read(/{}/**)", helper_dir.display())), "{a:?}");
    assert!(a.contains(&format!("Read(/{path})")), "the merged copy is not denied by rule: {a:?}");
    // every limit of today: the same options in the same order, the same grant and deny lists but the Read rules
    let (ok, out) = l.run(&["spawn", "d1", l.wt2.to_str().unwrap(), ".router/briefs/b.md", "opus"]);
    assert!(ok && out.trim_end().ends_with(" profile=default model=opus"), "{out}");
    let d = last_bg(&l, "d1");
    let strip = |v: &[String], n: &str| -> Vec<String> {
        let mut v: Vec<String> = v.iter().filter(|x| !x.starts_with("Read(/")).cloned().collect();
        for i in [4, 6] {
            v[i] = "X".into();
        }
        let si = v.iter().position(|x| x == "--settings").unwrap();
        v[si + 1] = "S".into();
        v.pop();
        v.iter().map(|x| x.replace(n, "N")).collect()
    };
    let (sa, sd) = (strip(&a, "oc1"), strip(&d, "d1"));
    assert_eq!(sa.len(), sd.len());
    for (x, y) in sa.iter().zip(&sd) {
        assert_eq!(x.replace(wt, "W"), y.replace(l.wt2.to_str().unwrap(), "W"));
    }
    // the run dir records the profile and the role; status prints the profile
    assert_eq!(std::fs::read_to_string(rd.join("profile")).unwrap(), "opengo\n");
    assert_eq!(std::fs::read_to_string(rd.join("role")).unwrap(), "worker\n");
    assert!(l.run(&["status", "oc1"]).1.contains(" profile=opengo "));
    // a planner takes the profile's planner level
    l.stop("oc1");
    let (ok, out) = l.run(&["spawn", "oc2", wt, ".router/briefs/b.md", "opencode-go/kimi-k3", "--profile", "opengo", "--role", "planner"]);
    assert!(ok && out.contains(" effort=high "), "{out}");
    assert_eq!(std::fs::read_to_string(run_dir(&l, "oc2").join("role")).unwrap(), "planner\n");
}

#[test]
fn every_request_the_list_does_not_allow_is_refused_with_its_reason_and_starts_nothing() {
    let l = launcher();
    let f = with_profiles(&l, PROFILES_ROUTER);
    let wt = l.wt.to_str().unwrap();
    let mut n = 0;
    let mut refused = |extra: &[&str], model: &str, why: &str| {
        n += 1;
        let name = format!("x{n}");
        let mut args = vec!["spawn", name.as_str(), wt, ".router/briefs/b.md", model];
        args.extend(extra);
        let (ok, out) = l.run(&args);
        assert!(!ok && out.contains(why), "{args:?}: {out}");
        assert_eq!(l.starts(&name), 0, "{args:?} started a session");
    };
    refused(&["--profile", "nope"], "opus", "no profile nope in .keel/config.toml at HEAD; the list: default opengo");
    refused(&["--profile", "Bad"], "opus", "profile must be a profile id");
    refused(&["--profile", "opengo", "--profile", "opengo"], "opencode-go/glm-5.3", "[--profile <id>]");
    // E-RUNFIX.W7: the model, role and level are the router's pick - the profile's lists only guide and default
    let mut m = 0;
    let mut started = |extra: &[&str], model: &str| {
        m += 1;
        let name = format!("s{m}");
        let mut args = vec!["spawn", name.as_str(), wt, ".router/briefs/b.md", model];
        args.extend(extra);
        let (ok, out) = l.run(&args);
        assert!(ok, "{args:?}: {out}");
        l.stop(&name);
    };
    started(&["--profile", "opengo"], "opus");
    started(&["--profile", "opengo"], "opencode-go/glm");
    started(&[], "opencode-go/glm-5.3");
    started(&["--profile", "opengo", "--effort", "medium"], "opencode-go/glm-5.3");
    // a role with no level in the profile needs one named
    refused(&["--profile", "opengo", "--review"], "opencode-go/glm-5.3", "profile opengo lists no review effort: pass --effort");
    // the settings file: a symlink, readable by others, missing, not JSON
    let keep = std::fs::read_to_string(&f).unwrap();
    std::fs::set_permissions(&f, std::os::unix::fs::PermissionsExt::from_mode(0o640)).unwrap();
    refused(&["--profile", "opengo"], "opencode-go/glm-5.3", "is open to others (-rw-r-----");
    refused(&["--profile", "opengo"], "opencode-go/glm-5.3", "chmod 600 it");
    // owner-only: any group or other bit is refused, read or write (a writer could set apiKeyHelper)
    for mode in [0o604, 0o620, 0o602, 0o622, 0o610, 0o700] {
        std::fs::set_permissions(&f, std::os::unix::fs::PermissionsExt::from_mode(mode)).unwrap();
        refused(&["--profile", "opengo"], "opencode-go/glm-5.3", "is open to others");
    }
    std::fs::set_permissions(&f, std::os::unix::fs::PermissionsExt::from_mode(0o600)).unwrap();
    // an ACL is refused even when an extended attribute makes ls print @ instead of + (test x17: the Keel app
    // tags the file with com.apple.provenance, and macOS prints one mark, @ hiding +)
    if cfg!(target_os = "macos") {
        assert!(common::cmd("xattr").args(["-w", "com.apple.provenance", "01"]).arg(&f).status().unwrap().success());
        assert!(common::cmd("chmod").args(["+a", "everyone allow read"]).arg(&f).status().unwrap().success());
        refused(&["--profile", "opengo"], "opencode-go/glm-5.3", "carries an ACL entry");
        assert!(common::cmd("chmod").args(["-N"]).arg(&f).status().unwrap().success());
        // the tag alone refuses nothing: the worker starts
        let (ok, out) = l.run(&["spawn", "ok1", wt, ".router/briefs/b.md", "opencode-go/glm-5.3", "--profile", "opengo"]);
        assert!(ok, "a settings file with an extended attribute alone was refused: {out}");
        l.stop("ok1");
        assert!(common::cmd("xattr").args(["-d", "com.apple.provenance"]).arg(&f).status().unwrap().success());
        // an ACL grant alone is refused too (this ls prints @ for an ACL entry, never +; the ACL read catches it)
        assert!(common::cmd("chmod").args(["+a", "everyone allow read"]).arg(&f).status().unwrap().success());
        refused(&["--profile", "opengo"], "opencode-go/glm-5.3", "carries an ACL entry");
        assert!(common::cmd("chmod").args(["-N"]).arg(&f).status().unwrap().success());
    }
    std::fs::rename(&f, f.with_extension("real")).unwrap();
    std::os::unix::fs::symlink(f.with_extension("real"), &f).unwrap();
    refused(&["--profile", "opengo"], "opencode-go/glm-5.3", "its settings file ~/.claude/oc.settings.json is a symlink");
    std::fs::remove_file(&f).unwrap();
    refused(&["--profile", "opengo"], "opencode-go/glm-5.3", "no settings file ~/.claude/oc.settings.json");
    let write = |body: &str| {
        std::fs::write(&f, body).unwrap();
        std::fs::set_permissions(&f, std::os::unix::fs::PermissionsExt::from_mode(0o600)).unwrap();
    };
    write("[1]");
    refused(&["--profile", "opengo"], "opencode-go/glm-5.3", "is not a JSON object with an env object");
    write("{\"env\": 3}");
    refused(&["--profile", "opengo"], "opencode-go/glm-5.3", "is not a JSON object with an env object");
    // E-PROFENV fix round 1: a permissions or hooks shape the overlay cannot lay its keys over is refused by
    // profile and key, never as a raw jq error (the overlay would exit 5)
    write("{\"env\": {}, \"permissions\": \"yes\"}");
    refused(
        &["--profile", "opengo"],
        "opencode-go/glm-5.3",
        "profile opengo: its settings file ~/.claude/oc.settings.json has a permissions that is not an object",
    );
    write("{\"env\": {}, \"hooks\": \"x\"}");
    refused(&["--profile", "opengo"], "opencode-go/glm-5.3", "has a hooks that is not an object");
    write("{\"env\": {}, \"hooks\": {\"PreToolUse\": {\"a\": 1}}}");
    refused(&["--profile", "opengo"], "opencode-go/glm-5.3", "has a hooks.PreToolUse that is not a list");
    // E-PROFENV final fix: false is a value, not absent, and every key that reaches the merged file is checked
    // against the published schema by profile and key - a file Claude Code drops whole would take the
    // launcher's sandbox and file guard with it
    write("{\"env\": {}, \"permissions\": false}");
    refused(&["--profile", "opengo"], "opencode-go/glm-5.3", "has a permissions that is not an object");
    write("{\"env\": {}, \"hooks\": false}");
    refused(&["--profile", "opengo"], "opencode-go/glm-5.3", "has a hooks that is not an object");
    write("{\"env\": {\"FOO\": 1}}");
    refused(&["--profile", "opengo"], "opencode-go/glm-5.3", "has a env.FOO that is not a string");
    write("{\"env\": {}, \"cleanupPeriodDays\": \"often\"}");
    refused(&["--profile", "opengo"], "opencode-go/glm-5.3", "has a cleanupPeriodDays that is not a whole number");
    // E-RUNFIX.W7 review: both overlays remove the file's sandbox, but a wrongly typed one is still refused
    write("{\"env\": {}, \"sandbox\": false}");
    refused(&["--profile", "opengo"], "opencode-go/glm-5.3", "has a sandbox that is not an object");
    write("{\"env\": {}, \"permissions\": {\"allow\": \"Bash\"}}");
    refused(&["--profile", "opengo"], "opencode-go/glm-5.3", "has a permissions.allow that is not a list");
    write("{\"env\": {}, \"apiKeyHelper\": \"oc-console key\"}");
    refused(&["--profile", "opengo"], "opencode-go/glm-5.3", "names no program by a path under the home");
    write("{\"env\": {}, \"apiKeyHelper\": \"~/oc\"}");
    refused(&["--profile", "opengo"], "opencode-go/glm-5.3", "is too wide to deny the worker");
    for dir in ["~/.claude", "~/.local", "~/.local/bin", "~/.local/share", "~/bin"] {
        write(&format!("{{\"env\": {{}}, \"apiKeyHelper\": \"{dir}/oc key\"}}"));
        refused(&["--profile", "opengo"], "opencode-go/glm-5.3", "is too wide to deny the worker");
    }
    for bad in ["~/x/oc; rm -rf ~", "~/x/oc $(id)", "~/x/oc | sh", "~/x/oc `id`", "~/x/oc && id", "~/x/oc > /tmp/k"] {
        write(&serde_json::json!({"env": {}, "apiKeyHelper": bad}).to_string());
        refused(&["--profile", "opengo"], "opencode-go/glm-5.3", "holds a shell character");
    }
    write(&keep);
    // the instruction file must be committed
    git(&l.main, &["rm", "-q", ".keel/profiles/opengo.md"]);
    git(&l.main, &["commit", "-qm", "drop"]);
    refused(&["--profile", "opengo"], "opencode-go/glm-5.3", "its instruction file .keel/profiles/opengo.md is not committed at HEAD");
}

/// Review round 1 of the epic (B1, B2): the key helper's folder is judged and denied as resolved - a symlinked
/// program or folder is refused - and it may neither hold nor lie inside a path the worker needs.
#[test]
fn the_key_helpers_folder_is_judged_as_resolved_and_never_holds_what_the_worker_needs() {
    let l = launcher();
    with_profiles(&l, PROFILES_ROUTER);
    let wt = l.wt.to_str().unwrap();
    // a home that holds the checkouts, the git dir and the fixture's temp folder
    let base = l.main.parent().unwrap().to_path_buf();
    let bh = base.to_str().unwrap();
    std::fs::create_dir_all(base.join(".claude")).unwrap();
    let f = base.join(".claude/oc.settings.json");
    let mut n = 0;
    let mut try_helper = |helper: &str| -> (bool, String, String) {
        n += 1;
        std::fs::write(&f, serde_json::json!({"env": {}, "apiKeyHelper": helper}).to_string()).unwrap();
        std::fs::set_permissions(&f, std::os::unix::fs::PermissionsExt::from_mode(0o600)).unwrap();
        let name = format!("h{n}");
        let (ok, out) = l.run_env(&["spawn", &name, wt, ".router/briefs/b.md", "opencode-go/glm-5.3", "--profile", "opengo"], &[("HOME", bh)]);
        if ok {
            l.stop(&name);
        }
        (ok, out, name)
    };
    let mut refused = |helper: &str, why: &str| {
        let (ok, out, name) = try_helper(helper);
        assert!(!ok && out.contains(why), "{helper}: {out}");
        assert_eq!(l.starts(&name), 0, "{helper} started a session");
    };
    // B2: a folder that is, holds or lies inside a path the worker needs
    std::fs::create_dir_all(base.join(".cargo/bin")).unwrap();
    let tmp = l.state.join("tmp");
    std::fs::create_dir_all(&tmp).unwrap();
    for (helper, why) in [
        ("~/main/oc key", "which the worker needs"),
        ("~/main/.git/oc key", "which the worker needs"),
        ("~/wt/oc key", "which the worker needs"),
        ("~/.cargo/oc key", "which the worker needs"),
        ("~/.cargo/bin/oc key", "which the worker needs"),
        ("~/state/oc key", "which the worker needs"),
    ] {
        refused(helper, why);
    }
    // B1: a symlinked folder or program is refused, and a missing folder
    std::fs::create_dir_all(base.join("real/oc")).unwrap();
    std::fs::write(base.join("real/oc/oc-console"), "#!/bin/sh\n").unwrap();
    std::os::unix::fs::symlink(base.join("real/oc"), base.join("link")).unwrap();
    refused("/bin/sh ~/link/oc-console key", "lies behind a symlinked folder");
    std::fs::create_dir_all(base.join("prog")).unwrap();
    std::os::unix::fs::symlink(base.join("real/oc/oc-console"), base.join("prog/oc-console")).unwrap();
    refused("/bin/sh ~/prog/oc-console key", "is a symlink");
    refused("/bin/sh ~/nowhere/oc-console key", "does not exist");
    // the real folder, plainly named, is accepted and denied
    let (ok, out, name) = try_helper("/bin/sh ~/real/oc/oc-console key");
    assert!(ok, "{out}");
    let a = last_bg(&l, &name);
    let s = settings_of(&a);
    let real = format!("{bh}/real/oc");
    assert!(s["sandbox"]["filesystem"]["denyRead"].as_array().unwrap().iter().any(|v| v == real.as_str()), "{s}");
    assert!(a.contains(&format!("Read(/{real}/**)")), "{a:?}");
}

/// A spawn with no --profile builds the same claude call as before E-WHOST, byte for byte: under the worker
/// keys, under an explicit `--profile default`, and under a table list whose default carries the same values.
#[test]
fn a_spawn_with_no_profile_is_unchanged_byte_for_byte() {
    let l = launcher();
    let wt = l.wt.to_str().unwrap();
    let argv = |name: &str, extra: &[&str]| {
        let mut args = vec!["spawn", name, wt, ".router/briefs/b.md", "opus"];
        args.extend(extra);
        let (ok, out) = l.run(&args);
        assert!(ok, "{out}");
        l.stop(name);
        let mut a = last_bg(&l, name);
        a.pop();
        // E-SANDBOXCLEAN.W2: no per-run token is left to mask; two runs of one shape compare byte for byte
        a.into_iter().map(|x| mask_token(&x)).collect()
    };
    for extra in [vec![], vec!["--role", "planner"], vec!["--review"], vec!["--effort", "high"]] {
        let before: Vec<String> = argv("k", &extra);
        let mut with = extra.clone();
        with.extend(["--profile", "default"]);
        assert_eq!(argv("k", &with), before, "{extra:?}");
    }
    let keys: Vec<_> = [vec![], vec!["--role", "planner"], vec!["--review"]].into_iter().map(|e| argv("k", &e)).collect();
    with_profiles(&l, PROFILES_ROUTER);
    for (e, before) in [vec![], vec!["--role", "planner"], vec!["--review"]].into_iter().zip(keys) {
        assert_eq!(argv("k", &e), before, "{e:?}");
    }
}

/// A malformed profile table refuses the whole policy, as a malformed [router] does; so do the worker keys
/// beside a table, a default_profile naming no table, and a default_profile with no table.
#[test]
fn a_malformed_profile_list_refuses_the_whole_policy() {
    let l = launcher();
    let base = PROFILES_ROUTER;
    for (bad, why) in [
        (base.replace("models = [\"opus\"]\n", ""), "a table without models"),
        (base.replace("roles = [\"worker\", \"planner\"]\n", ""), "a table without roles"),
        (base.replace("instruction = \"The default.\"\n", ""), "a table without an instruction"),
        (base.replace("efforts = { worker = \"low\", planner = \"high\" }\n", ""), "a table without efforts"),
        (base.replace("roles = [\"worker\", \"planner\"]", "roles = [\"worker\", \"planner\", \"review\"]"), "a role without its effort"),
        (base.replace("planner = \"high\" }\nroles = [\"worker\", \"planner\"]", "planner = \"high\" }\nroles = [\"worker\"]"), "an effort without its role"),
        (base.replace("roles = [\"worker\", \"planner\"]", "roles = [\"worker\", \"boss\"]"), "an unknown role"),
        (base.replace("roles = [\"worker\", \"planner\"]", "roles = [\"worker\", \"worker\"]"), "a repeated role"),
        (base.replace("worker = \"low\", planner = \"high\" }", "worker = \"ultra\", planner = \"high\" }"), "an unknown level"),
        (base.replace("worker = \"low\", planner = \"high\" }", "worker = \"low\", worker = \"high\" }"), "a repeated effort"),
        (base.replace("worker = \"low\", planner = \"high\" }", "worker = \"low\",planner = \"high\" }"), "an inline table without its space"),
        (base.replace("~/.claude/oc.settings.json", "/etc/oc.json"), "a settings file outside the home"),
        (base.replace("~/.claude/oc.settings.json", "~/../x.json"), "a settings path with .."),
        (base.replace("~/.claude/oc.settings.json", "~/a b.json"), "a settings path with a space"),
        (base.replace("file:.keel/profiles/opengo.md", "file:docs/x.md"), "an instruction file outside .keel/profiles/"),
        (base.replace("file:.keel/profiles/opengo.md", "file:.keel/profiles/../x.md"), "an instruction file with .."),
        (base.replace("instruction = \"The default.\"", "instruction = \"  \""), "an empty instruction"),
        (base.replace("models = [\"opus\"]", "models = [\"Opus\"]"), "a model with a capital"),
        (base.replace("models = [\"opus\"]", "models = []"), "no models"),
        (base.replace("models = [\"opus\"]", "models = [\"opus\"]\nmodels = [\"sonnet\"]"), "repeated models"),
        (base.replace("models = [\"opus\"]", "models = [\"opus\"]\nhooks = \"x\""), "an unknown key"),
        (format!("{base}[router.profile.opengo]\nmodels = [\"x\"]\n"), "a repeated table"),
        (base.replace("[router.profile.opengo]", "[router.profile.Open]"), "a table id with a capital"),
        (base.replace("[router.profile.opengo]", "[router.profiles.opengo]"), "another router header"),
        (base.replace("default_profile = \"default\"", "default_profile = \"nope\""), "a default naming no table"),
        (base.replace("default_profile = \"default\"\n", ""), "no default_profile"),
        (base.replace("default_profile = \"default\"", "default_profile = \"default\"\nworker_model = \"opus\""), "worker keys beside tables"),
        (KEYS_ROUTER.replace("[router]\n", "[router]\ndefault_profile = \"default\"\n"), "a default_profile with no table"),
    ] {
        l.commit_config(Some(&config_with_router(&bad)));
        let (ok, out) = l.run(&["spawn", "m", l.wt.to_str().unwrap(), ".router/briefs/b.md", "opus"]);
        assert!(!ok && out.contains("the worker policy in .keel/config.toml at HEAD of"), "{why}: {out}");
    }
    assert_eq!(l.starts("m"), 0);
}

/// E-REVMODEL: the profile list with a review split across two providers - opengo takes the finder role, a
/// sonnet profile on Claude's login takes the review role, the default keeps every role as the stand-in.
pub(super) const REVIEW_ROUTER: &str = "[router]\ndefault_profile = \"default\"\nworker_permission_mode = \"auto\"\nwatchdog_model = \"haiku\"\nreuse_max_context_cold = 200000\nreuse_max_context_warm = 400000\n\n[router.profile.default]\nmodels = [\"opus\"]\nefforts = { worker = \"low\", planner = \"high\", review = \"low\", finder = \"low\" }\nroles = [\"worker\", \"planner\", \"review\", \"finder\"]\ninstruction = \"The default.\"\n\n[router.profile.opengo]\nsettings = \"~/.claude/oc.settings.json\"\nmodels = [\"opencode-go/glm-5.3\"]\nefforts = { worker = \"low\", planner = \"high\", finder = \"medium\" }\nroles = [\"worker\", \"planner\", \"finder\"]\ninstruction = \"file:.keel/profiles/opengo.md\"\n\n[router.profile.sonnet]\nmodels = [\"sonnet\"]\nefforts = { review = \"medium\" }\nroles = [\"review\"]\ninstruction = \"Every review session.\"\n";

/// The argv's list after `flag`, up to the next option.
pub(super) fn list_after(a: &[String], flag: &str) -> Vec<String> {
    let i = a.iter().position(|x| x == flag).unwrap();
    a[i + 1..].iter().take_while(|x| !x.starts_with('-')).cloned().collect()
}

/// The brief folder (`<worktree>/.router-brief.XXXXXX`) the newest run of `name` gave its session.
pub(super) fn brief_dir(l: &Launcher, name: &str) -> PathBuf {
    PathBuf::from(std::fs::read_to_string(run_dir(l, name).join("brief-copy")).unwrap().trim())
}

/// A finder's list as the keel-code-review skill has it write one.
pub(super) const CANDIDATES: &str = "[{\"location\": \"src/a.rs:3\", \"claim\": \"x overflows\", \"severity\": \"blocker\", \"dimension\": \"correctness\"}, {\"location\": \"src/b.rs:9\", \"claim\": \"a clone per call\", \"severity\": \"nit\", \"dimension\": \"efficiency\"}]";

/// E-REVMODEL (the owner's ruling of 2026-12-02): a finder session runs on a profile that takes the finder role, at
/// its finder level, with the provider keys, no edit tool, no git add or commit and no cr note; its
/// subagents are pinned to its own model and level; its run records the role and the tip it started on.
#[test]
fn a_finder_runs_read_only_on_its_profile_with_its_subagents_pinned_to_it() {
    let l = launcher();
    with_profiles(&l, REVIEW_ROUTER);
    let wt = l.wt.to_str().unwrap();
    let (ok, out) = l.run(&["spawn", "f1", wt, ".router/briefs/b.md", "opencode-go/glm-5.3", "--profile", "opengo", "--role", "finder"]);
    assert!(ok && out.contains(" effort=medium ") && out.trim_end().ends_with(" profile=opengo model=opencode-go/glm-5.3"), "{out}");
    let a = last_bg(&l, "f1");
    assert_eq!(option(&a, "--effort"), "medium");
    let allow = list_after(&a, "--allowedTools");
    let deny = list_after(&a, "--disallowedTools");
    assert!(!allow.iter().any(|x| x.contains("keel notes write cr")), "{allow:?}");
    // review fix round, important 3: no note at all, not only the cr note
    for d in ["Bash(keel notes write)", "Bash(keel notes write *)", "Bash(git add)", "Bash(git add *)", "Bash(git commit)", "Bash(git commit *)"] {
        assert!(deny.iter().any(|x| x == d), "{d} not denied: {deny:?}");
    }
    for t in ["Edit", "Write", "NotebookEdit"] {
        assert!(a.iter().any(|x| x == t), "{t} not denied: {a:?}");
    }
    let s = settings_of(&a);
    assert_eq!(s["env"]["ANTHROPIC_BASE_URL"], "https://opencode.ai/inference/anthropic");
    assert_eq!(s["env"]["CLAUDE_CODE_SUBAGENT_MODEL"], "opencode-go/glm-5.3");
    assert_eq!(s["env"]["CLAUDE_CODE_SUBAGENT_MODEL_FORCE"], "1");
    assert_eq!(s["env"]["CLAUDE_CODE_SUBAGENT_EFFORT"], "medium");
    // E-SANDBOXCLEAN.W2: a finder carries no exception wrapper and no approval grant either
    assert!(s["sandbox"].get("excludedCommands").is_none(), "{s}");
    assert!(s["env"].get("KEEL_APPROVED").is_none(), "{s}");
    let rd = run_dir(&l, "f1");
    assert_eq!(std::fs::read_to_string(rd.join("role")).unwrap(), "finder\n");
    assert_eq!(std::fs::read_to_string(rd.join("review")).unwrap(), "no\n");
    let head = String::from_utf8(git(&l.wt, &["rev-parse", "HEAD"]).stdout).unwrap();
    assert_eq!(std::fs::read_to_string(rd.join("tip")).unwrap(), head);
    // a builder keeps today's grants and no subagent pin; the launcher's pin wins over the file's
    let (ok, out) = l.run(&["spawn", "b1", l.wt2.to_str().unwrap(), ".router/briefs/b.md", "opencode-go/glm-5.3", "--profile", "opengo"]);
    assert!(ok, "{out}");
    let b = settings_of(&last_bg(&l, "b1"));
    assert!(b["env"].get("CLAUDE_CODE_SUBAGENT_MODEL").is_none(), "{b}");
    assert!(!last_bg(&l, "b1").iter().any(|x| x == "Edit"));
}

/// A finder `name` in `wt` that wrote `body` as its list (None: no list) and, unless `live`, was stopped: stop keeps
/// the list in its run dir (review fix round, important 2).
pub(super) fn finder(l: &Launcher, name: &str, wt: &Path, body: Option<&str>, live: bool) -> String {
    let (ok, out) = l.run(&["spawn", name, wt.to_str().unwrap(), ".router/briefs/b.md", "opencode-go/glm-5.3", "--profile", "opengo", "--role", "finder"]);
    assert!(ok, "{out}");
    if let Some(b) = body {
        std::fs::write(brief_dir(l, name).join("candidates.json"), b).unwrap();
    }
    if !live {
        l.stop(name);
    }
    field(&out, "session=").to_string()
}

/// E-REVMODEL: the review session gets the stopped finder's list from the launcher - kept in the finder's run dir at
/// stop, copied read-only beside the review's brief with finder.txt and candidates.sha256, hashed in its run dir and
/// named on RUNNING - on Claude's login with the cr grant and its subagents pinned to sonnet at medium.
#[test]
fn a_review_session_takes_the_stopped_finders_list_from_the_launcher() {
    let l = launcher();
    with_profiles(&l, REVIEW_ROUTER);
    let wt = l.wt.to_str().unwrap();
    let fsid = finder(&l, "f1", &l.wt, Some(CANDIDATES), false);
    let kept = run_dir(&l, "f1").join("kept-candidates.json");
    assert_eq!(std::fs::read_to_string(&kept).unwrap(), CANDIDATES, "stop did not keep the finder's list");
    assert!(std::fs::metadata(&kept).unwrap().permissions().readonly());
    let (ok, out) = l.run(&["spawn", "v1", wt, ".router/briefs/b.md", "sonnet", "--profile", "sonnet", "--review", "--candidates", "f1"]);
    assert!(ok && out.contains(" effort=medium ") && out.contains(" profile=sonnet model=sonnet candidates=2 candidates_sha256="), "{out}");
    let sha = field(&out, "candidates_sha256=").to_string();
    let a = argv_of(&l.state, "v1", true);
    assert_eq!(option(&a, "--model"), "sonnet");
    let s = settings_of(&a);
    assert!(s["env"].get("ANTHROPIC_BASE_URL").is_none() && s.get("apiKeyHelper").is_none(), "{s}");
    assert_eq!(s["env"]["CLAUDE_CODE_SUBAGENT_MODEL"], "sonnet");
    assert_eq!(s["env"]["CLAUDE_CODE_SUBAGENT_EFFORT"], "medium");
    let vd = brief_dir(&l, "v1");
    assert_eq!(std::fs::read_to_string(vd.join("candidates.json")).unwrap(), CANDIDATES);
    assert!(std::fs::metadata(vd.join("candidates.json")).unwrap().permissions().readonly());
    assert_eq!(std::fs::read_to_string(vd.join("candidates.sha256")).unwrap().trim(), sha, "the review session cannot check its copy");
    let head = String::from_utf8(git(&l.wt, &["rev-parse", "HEAD"]).stdout).unwrap();
    assert_eq!(
        std::fs::read_to_string(vd.join("finder.txt")).unwrap(),
        format!("finder=f1 profile=opengo model=opencode-go/glm-5.3 effort=medium tip={} session={fsid}\n", head.trim())
    );
    let rd = run_dir(&l, "v1");
    assert_eq!(std::fs::read_to_string(rd.join("candidates.sha256")).unwrap().trim(), sha);
    assert_eq!(std::fs::read_to_string(rd.join("candidates.json")).unwrap(), CANDIDATES);
    assert_eq!(std::fs::read_to_string(rd.join("finder-tip")).unwrap(), head);
    assert_eq!(std::fs::read_to_string(rd.join("role")).unwrap(), "review\n");
    // a review with no list (a fix-PASS, the cap's step) still starts, and names no candidates
    let (ok, out) = l.run(&["spawn", "v2", l.wt2.to_str().unwrap(), ".router/briefs/b.md", "sonnet", "--profile", "sonnet", "--review"]);
    assert!(ok && !out.contains("candidates="), "{out}");
}

/// E-REVMODEL: a list the launcher cannot vouch for is refused before anything starts - no --review, a finder that is
/// no finder, ran in another worktree, never ran, is still running, kept no list or a malformed or oversized one, and
/// (review fix round, important 2) a worktree that moved since or holds changes the verifiers would read.
#[test]
fn a_review_refuses_a_finders_list_it_cannot_vouch_for_and_starts_nothing() {
    let l = launcher();
    with_profiles(&l, REVIEW_ROUTER);
    let wt = l.wt.to_str().unwrap();
    let (ok, out) = l.run(&["spawn", "w1", wt, ".router/briefs/b.md", "opencode-go/glm-5.3", "--profile", "opengo"]);
    assert!(ok, "{out}");
    finder(&l, "f2", &l.wt2, Some(CANDIDATES), false);
    finder(&l, "live", &l.wt, Some(CANDIDATES), true);
    finder(&l, "none", &l.wt, None, false);
    let mut n = 0;
    let mut refused = |extra: &[&str], model: &str, why: &str| {
        n += 1;
        let name = format!("v{n}");
        let mut args = vec!["spawn", name.as_str(), wt, ".router/briefs/b.md", model];
        args.extend(extra);
        let (ok, out) = l.run(&args);
        assert!(!ok && out.contains(why), "{args:?}: {out}");
        assert_eq!(l.starts(&name), 0, "{args:?} started a session");
    };
    let review = ["--profile", "sonnet", "--review", "--candidates"];
    fn with<'a>(review: &[&'a str], f: &'a str) -> Vec<&'a str> {
        [review, &[f]].concat()
    }
    refused(&["--profile", "sonnet", "--candidates", "f2"], "sonnet", "--candidates <finder> belongs to a --review session");
    refused(&["--profile", "opengo", "--review", "--role", "finder"], "opencode-go/glm-5.3", "a finder session and the review session are two sessions");
    refused(&["--profile", "sonnet", "--role", "finder"], "sonnet", "profile sonnet lists no finder effort: pass --effort");
    refused(&with(&review, "Bad"), "sonnet", "bad name");
    refused(&with(&review, "nobody"), "sonnet", "no run of the finder nobody");
    refused(&with(&review, "w1"), "sonnet", "w1 is not a finder: its run's role is worker");
    refused(&with(&review, "f2"), "sonnet", "the finder f2 ran in another worktree");
    refused(&with(&review, "live"), "sonnet", "the finder live kept no candidates list: stop it first");
    refused(&with(&review, "none"), "sonnet", "the finder none kept no candidates list");
    let big = format!("[{}]", vec![r#"{"location": "a:1", "claim": "c", "severity": "nit", "dimension": "d"}"#; 501].join(","));
    let huge = format!(r#"[{{"location": "a:1", "claim": "{}", "severity": "nit", "dimension": "d"}}]"#, "x".repeat(270_000));
    for (i, bad) in [
        "{}".to_string(),
        "[1]".to_string(),
        r#"[{"location": "a:1", "claim": "c", "severity": "nit"}]"#.to_string(),
        r#"[{"location": "a:1", "claim": "c", "severity": "major", "dimension": "d"}]"#.to_string(),
        "not json".to_string(),
        big,
    ]
    .iter()
    .enumerate()
    {
        let f = format!("bad{i}");
        finder(&l, &f, &l.wt, Some(bad), false);
        refused(&with(&review, &f), "sonnet", "is not a JSON array of at most 500 {location, claim, severity, dimension}");
    }
    finder(&l, "huge", &l.wt, Some(&huge), false);
    refused(&with(&review, "huge"), "sonnet", "is over 256 KB");
    // a symlinked list is not kept at stop
    let (ok, out) = l.run(&["spawn", "sym", wt, ".router/briefs/b.md", "opencode-go/glm-5.3", "--profile", "opengo", "--role", "finder"]);
    assert!(ok, "{out}");
    std::fs::write(brief_dir(&l, "sym").join("real.json"), CANDIDATES).unwrap();
    std::os::unix::fs::symlink(brief_dir(&l, "sym").join("real.json"), brief_dir(&l, "sym").join("candidates.json")).unwrap();
    l.stop("sym");
    refused(&with(&review, "sym"), "sonnet", "the finder sym kept no candidates list");
    // a good list, then a changed tree: an untracked file, a tracked edit; then a moved HEAD
    finder(&l, "f1", &l.wt, Some(CANDIDATES), false);
    std::fs::write(l.wt.join("planted.rs"), "fn x() {}\n").unwrap();
    refused(&with(&review, "f1"), "sonnet", "has changes since the finder's tip");
    std::fs::remove_file(l.wt.join("planted.rs")).unwrap();
    std::fs::write(l.wt.join(".gitignore"), "changed\n").unwrap();
    refused(&with(&review, "f1"), "sonnet", "has changes since the finder's tip");
    git(&l.wt, &["checkout", "-q", "--", ".gitignore"]);
    git(&l.wt, &["commit", "-q", "--allow-empty", "-m", "moved"]);
    refused(&with(&review, "f1"), "sonnet", "the worktree moved since the finder started");
}

/// E-REVMODEL: finder is a role like the others - it needs its level and its level needs it, in any table.
#[test]
fn the_finder_role_and_its_level_come_together() {
    let l = launcher();
    for (bad, why) in [
        (REVIEW_ROUTER.replace("roles = [\"worker\", \"planner\", \"finder\"]", "roles = [\"worker\", \"planner\"]"), "a finder level without its role"),
        (REVIEW_ROUTER.replace(", finder = \"medium\" }", " }"), "a finder role without its level"),
        (REVIEW_ROUTER.replace("finder = \"medium\"", "finder = \"huge\""), "an unknown finder level"),
        (REVIEW_ROUTER.replace("roles = [\"worker\", \"planner\", \"finder\"]", "roles = [\"worker\", \"planner\", \"finders\"]"), "a misspelt role"),
    ] {
        l.commit_config(Some(&config_with_router(&bad)));
        let (ok, out) = l.run(&["spawn", "m", l.wt.to_str().unwrap(), ".router/briefs/b.md", "opus"]);
        assert!(!ok && out.contains("the worker policy in .keel/config.toml at HEAD of"), "{why}: {out}");
    }
    assert_eq!(l.starts("m"), 0);
}
