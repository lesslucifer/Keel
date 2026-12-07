//! The worker's settings after E-SANDBOXCLEAN.W2: the Bash sandbox is off, and only the file guard hook and
//! the classifier lines ride beside it.
compiled!();

use super::*;

/// E-SANDBOXCLEAN.W2 (DEC-104): a worker's settings carry exactly `sandbox: {enabled: false}` - no allowWrite,
/// denyWrite, denyRead, network or excludedCommands - plus the file guard hook and the autoMode lines; the env
/// carries the worker flag and no pnpm home or pnpm setting; `pnpm install` is an ordinary granted command.
#[test]
fn a_workers_settings_carry_the_off_sandbox_the_hook_and_the_auto_mode_lines() {
    let l = launcher();
    let (ok, out) = l.run(&["spawn", "a", l.wt.to_str().unwrap(), ".router/briefs/b.md", "opus"]);
    assert!(ok, "{out}");
    let a = worker_argv(&l.state, "a");
    let s: serde_json::Value = serde_json::from_str(&option(&a, "--settings")).unwrap();
    assert_eq!(s["sandbox"], serde_json::json!({"enabled": false}), "{s}");
    let hooks = &s["hooks"]["PreToolUse"];
    assert_eq!(hooks.as_array().map(Vec::len), Some(1), "{s}");
    assert!(hooks[0]["hooks"][0]["command"].as_str().unwrap().contains("router-file-guard.sh"), "{s}");
    assert!(s["autoMode"]["environment"].as_array().unwrap().iter().any(|l| l.as_str().unwrap().contains("Keel worker")), "{s}");
    assert_eq!(s["env"]["KEEL_WORKER"], "1", "{s}");
    for k in ["PNPM_HOME", "pnpm_config_store_dir", "pnpm_config_virtual_store_dir", "pnpm_config_node_linker", "pnpm_config_verify_deps_before_run"] {
        assert!(s["env"].get(k).is_none(), "{k} is still set: {s}");
    }
    let i = a.iter().position(|x| x == "--allowedTools").unwrap();
    let allow: Vec<&String> = a[i + 1..].iter().take_while(|x| !x.starts_with('-')).collect();
    assert!(
        allow.iter().any(|x| x.as_str() == "Bash(pnpm install)") && allow.iter().any(|x| x.as_str() == "Bash(pnpm install *)"),
        "a worker's pnpm install is not granted: {allow:?}"
    );
    l.stop("a");
}
