//! The router's skill and agent texts against what the launcher does.
compiled!();

use super::*;

/// A markdown or html doc wraps its lines anywhere: a phrase is matched with every run of whitespace, in the doc
/// and in the phrase, collapsed to one space, so a rewrap never reads as an omission.
fn flat(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// `doc` holds `phrase`, whitespace collapsed in both.
fn has(doc: &str, phrase: &str) -> bool {
    flat(doc).contains(&flat(phrase))
}

/// E-WSANDBOX.W9, amended by E-WHOST (DEC-91): the skills state the policy the launcher enforces - the
/// project-router names Keel's profile list, its levels and the spawn's role and profile; the generic
/// keel-router names the two hosts' mapping and says to read the profiles before a spawn, the owner's word first.
#[test]
fn one_effort_policy_is_stated_in_the_skills_as_the_launcher_enforces_it() {
    let read = |p: &str| std::fs::read_to_string(root().join(p)).unwrap();
    let project_router = read(".claude/skills/project-router/SKILL.md");
    for line in [
        "default_profile = \"default\"",
        "[router.profile.<id>]",
        "`medium` for a worker and a review",
        "`high` for a planner",
        "--profile <id> [--role worker|planner|finder] [--review [--candidates <finder>]]",
        ".keel/profiles/opengo.md",
        "runs the worker on the whole settings file",
        "OVERRIDDEN profile=",
        "`CLAUDE_CODE_MAX_CONTEXT_TOKENS`",
    ] {
        assert!(has(&project_router, line), "project-router does not state {line}");
    }
    assert!(has(&project_router, "--role worker|planner"), "project-router does not name the spawn role");

    let keel_router = read("skills/keel-router/SKILL.md");
    assert_eq!(keel_router, read(".claude/skills/keel-router/SKILL.md"), "the two keel-router copies differ");
    for host in ["planner", "worker_spawn", "`low`", "`high`", "always", "Before every spawn read the", "The owner's word picks first"] {
        assert!(has(&keel_router, host), "keel-router does not state {host}");
    }
}

/// E-WSANDBOX.W10, replaced by E-SANDBOXCLEAN.W2: project-router states the off switch and the shell the owner runs -
/// the settings carry `{enabled: false}`, the file guard reads Bash text, pnpm is a normal command - and names none of
/// the removed pnpm home, seed or install machinery; the router itself is still never a background session (owner q3).
#[test]
fn project_router_states_the_off_sandbox_and_the_worker_runs_as_the_owner() {
    let s = std::fs::read_to_string(root().join(".claude/skills/project-router/SKILL.md")).unwrap();
    for said in [
        "the Bash sandbox is exactly `{enabled: false}`",
        "the file guard reads a Bash command's text",
        "`pnpm install|add|run|test`",
        "a normal command, as you run it",
        "local ports open on any address",
        "never `claude --bg`",
    ] {
        assert!(has(&s, said), "project-router does not state {said}");
    }
    for gone in [
        "pnpm_config_store_dir",
        "pnpm_config_virtual_store_dir",
        "pnpm_config_node_linker",
        "no modules dir is named",
        "Bash sandbox in `--settings`",
        "excludedCommands",
        "worker-exceptions.toml",
        "router-except.sh",
    ] {
        assert!(!has(&s, gone), "project-router still names {gone}");
    }
}

/// E-ROUTER3.W5: the router's rule-bearing text says what the launcher at this tip prints and holds no
/// retired mechanism. Every outcome word the launcher prints as `<WORD> name=` or `<WORD> path=` is in
/// worker-ops, with the UNLISTED respawn instruction, the stop refusal by state and the deny list as
/// intent; no current text names `wait`, `.router/out`, a router that never messages or (E-WSANDBOX.W5)
/// a worker that is never revived
/// (lessons.md is the dated record of what was, so it is not read); router.md's body names the two
/// fleet tools; project-router states the committed sign-off tiers.
#[test]
fn router_text_names_what_the_launcher_prints_and_no_retired_mechanism() {
    let read = |p: &str| std::fs::read_to_string(root().join(p)).unwrap();
    let launcher = read("scripts/router-worker.sh");
    let ops = read("skills/keel-router/references/worker-ops.md");
    let words: std::collections::BTreeSet<String> =
        regex::Regex::new(r#"echo "([A-Z]+) (?:name|path)="#).unwrap().captures_iter(&launcher).map(|c| c[1].to_string()).collect();
    assert!(words.len() >= 6, "the launcher's outcome words were not found: {words:?}");
    for w in &words {
        assert!(has(&ops, &format!("{w} name=")) || has(&ops, &format!("{w} path=")), "worker-ops never names {w}");
    }
    for (said, why) in [
        ("before any respawn", "UNLISTED's instruction to check ListAgents"),
        ("override after the checks below, or ask the", "stop's refusal of a worker still busy (E-WTCLEAN)"),
        ("state=<state>", "stop of a dead worker, naming its state (E-WSANDBOX.W7 C9)"),
        ("PRUNED worktrees=", "prune's outcome line (E-WSANDBOX.W7 C10)"),
        ("intent", "the deny list as intent, the sandbox as the bound"),
    ] {
        assert!(has(&ops, said), "worker-ops omits {why}");
    }
    assert!(launcher.contains("check ListAgents before any respawn") && launcher.contains("override after the checks below, or ask the owner"));
    assert!(launcher.contains("state=${status:-unknown}"), "stop no longer names a dead worker's state");

    let mut current = Vec::new();
    for dir in ["skills/keel-router", ".claude/skills/keel-router"] {
        for f in [
            "SKILL.md",
            "references/worker-ops.md",
            "references/commands.md",
            "references/messages.md",
            "references/brief-skeleton.md",
            "references/review-checklists.md",
            "references/project-router-template.md",
        ] {
            current.push(format!("{dir}/{f}"));
        }
    }
    current.extend([".claude/skills/project-router/SKILL.md".to_string(), "templates/agents/router.md".to_string()]);
    for f in &current {
        let body = read(f);
        // E-APPRUN.W2 brings `.router/out/` back as the app run's output folder (the app's, never a worker's).
        for retired in ["router-worker.sh wait", "<launcher> wait", "never message", "never revived", "has no resume", "No resume"] {
            assert!(!has(&body, retired), "{f} names the retired {retired:?}");
        }
    }

    let agent = read("templates/agents/router.md");
    let body = agent.splitn(3, "---\n").nth(2).unwrap();
    for t in ["SendMessage", "ListAgents"] {
        assert!(has(body, &format!("`{t}`")), "router.md's posture omits {t}");
    }
    // E-APPLIST.W1: the router's three update-log verbs, in the words the guard admits, and never set or
    // alert. E-WSANDBOX.W7 G2 (owner, 2026-11-28): router.md lists no shapes and points to the guard and
    // UC-ROUTE-6, so the words are pinned in UC-ROUTE-6.
    let uc = flat(&read("docs/use-cases/router.yaml"));
    for shape in [
        "`keel router app start <router-name>`",
        "stage <wu> plan-in-work|plan-to-read|plan-approved|building|in-review [<tip>]",
        "`del question/<id>`",
        "never `set` or `alert`",
        // E-APPLIVE.W1: the item drafts and the item and sync words
        "`item put|del <id>`",
        "`sync begin|end`",
        "`<cwd>/.router/app/items/<id>.json`",
    ] {
        assert!(has(&uc, shape), "UC-ROUTE-6 omits the update-log shape {shape:?}");
    }

    let policy: toml::Value = read(".keel/config.toml").parse().unwrap();
    let tiers: Vec<String> = policy["mr"]["tiers"].as_array().unwrap().iter().map(|t| format!("{t}")).collect();
    let tiers = format!("tiers = [{}]", tiers.join(", "));
    assert!(has(&read(".claude/skills/project-router/SKILL.md"), &tiers), "project-router does not state {tiers}");
}

// E-WSANDBOX.W7: the abilities and fixes the owner picked on 2026-11-28 (the W7 plan pair, details.candidates
// C1, C5, C6, C9, C10, C11 and details.gaps G1, G2, G4).

/// G2: the router agent file binds the tools and points to the guard and UC-ROUTE-6 for the shapes,
/// instead of a hand list that drifts (it had dropped router-inbox.sh).
#[test]
fn router_agent_file_points_to_the_guard_instead_of_listing_shapes() {
    let md = std::fs::read_to_string(root().join("templates/agents/router.md")).unwrap();
    let body = md.splitn(3, "---").nth(2).unwrap();
    assert!(has(body, "scripts/router-guard.jq") && has(body, "UC-ROUTE-6"), "{body}");
    for listed in ["router-app.sh start", "notify-owner.py --check", "worktree add|remove", "watchdog start|stop", "router-watch.sh"] {
        assert!(!has(body, listed), "router.md still lists {listed:?}");
    }
}

/// G4: on DSH the router makes worktrees itself (owner, 2026-11-28); project-router no longer says the
/// preset denies it.
#[test]
fn project_router_lets_the_router_make_worktrees_on_dsh() {
    let s = std::fs::read_to_string(root().join(".claude/skills/project-router/SKILL.md")).unwrap();
    assert!(!has(&s, "preset denies"), "project-router still says the DSH preset denies worktrees");
}

/// E-ROUTERMERGE: both copies of the skills name the router's merge, sync and push, every launcher
/// shape a skill names in a code span is one the guard admits, and no skill still has the router
/// staging a merge or a push for the owner, or the owner merging a task.
#[test]
fn the_skills_say_the_router_merges_and_pushes_through_shapes_the_guard_admits() {
    let sha = "0123456789abcdef0123456789abcdef01234567";
    for base in ["skills", ".claude/skills"] {
        let router = std::fs::read_to_string(root().join(base).join("keel-router/SKILL.md")).unwrap();
        let commands = std::fs::read_to_string(root().join(base).join("keel-router/references/commands.md")).unwrap();
        let workflow = std::fs::read_to_string(root().join(base).join("keel-workflow/SKILL.md")).unwrap();
        for w in [
            "<launcher> merge wu/<E>/<slug> <40-hex tip>",
            "<launcher> merge epic/<E> <40-hex tip>",
            "<launcher> sync epic/<E>",
            "<launcher> push main",
            "key-backed",
        ] {
            assert!(has(&router, w), "{base} keel-router lacks {w:?}");
        }
        for (said, shape) in [
            ("<launcher> merge wu/$E/$W $T", format!("keel router worker merge wu/E-X/w1 {sha}")),
            ("<launcher> merge epic/$E $T", format!("keel router worker merge epic/E-X {sha}")),
            ("<launcher> push main", "keel router worker push main".into()),
            ("<launcher> push epic/$E", "keel router worker push epic/E-X".into()),
            ("<launcher> sync epic/$E", "keel router worker sync epic/E-X".into()),
        ] {
            assert!(has(&commands, said), "{base} commands.md lacks {said:?}");
            assert_eq!(super::bash(&shape), None, "the guard refuses {shape:?}");
        }
        assert!(has(&workflow, "The router merges a task into its WU") && !has(&workflow, "an agent never merges one"), "{base} keel-workflow");
        for stale in ["stage\n`git push -u origin", "**Never merge a task yourself**", "git merge --no-ff epic/$E\ncd $MAIN && git push"] {
            assert!(!has(&router, stale) && !has(&commands, stale), "{base}: still says {stale:?}");
        }
    }
    let pr = std::fs::read_to_string(root().join(".claude/skills/project-router/SKILL.md")).unwrap();
    assert!(has(&pr, "router, through `keel router worker merge`") && !has(&pr, "every `git push` (the epic branch's first push too)"), "project-router");
}

/// E-WEXCEPT.W1 (DEC-88), E-SANDTRIM.W1, then E-SANDBOXCLEAN.W2: the worker's refusal rule is the report rule, in the
/// launcher's start and resume prompts and in the brief skeleton; keel-router's Permissions says the router approves
/// nothing, and DEC-88 and DEC-99 say replaced.
#[test]
fn the_refusal_rule_and_the_relay_rule_are_stated_where_workers_and_the_router_read_them() {
    let read = |p: &str| std::fs::read_to_string(root().join(p)).unwrap();
    let launcher = read("scripts/router-worker.sh");
    for prompt in ["You are a fresh worker session.", "You are resumed by the launcher after a stop."] {
        let line = launcher.lines().find(|l| l.contains(prompt)).unwrap_or_else(|| panic!("no prompt {prompt}"));
        for said in ["judge it", "for the owner to run", "$blocksentence"] {
            assert!(line.contains(said), "the prompt {prompt:?} does not say {said:?}");
        }
        assert!(!line.contains("$KEEL_APPROVED") && !line.contains("$KEEL_EXCEPT"), "the prompt {prompt:?} names a variable instead of the literal line");
    }
    // E-SANDBOXCLEAN.W2: the prompts interpolate the report rule, not a request file and an approval line
    assert!(
        launcher.contains("report the exact command and why to the router; the owner or the router runs it"),
        "the launcher's prompts do not carry the report rule"
    );
    for gone in ["$in/requests/", "when it answers approved", "an install is a request like any other", "router-except.sh", "$exceptionsent"] {
        assert!(!launcher.contains(gone), "the launcher still says {gone:?}");
    }
    assert!(!launcher.contains("$KEEL_APPROVED"), "the launcher still names $KEEL_APPROVED");
    for base in ["skills/keel-router", ".claude/skills/keel-router"] {
        let skeleton = read(&format!("{base}/references/brief-skeleton.md"));
        for said in [
            "judge it",
            "the owner or the router runs it",
            "Report the exact command and why to the router; the owner or the router runs it",
            "In doubt, it is the owner's",
        ] {
            assert!(has(&skeleton, said), "{base} brief skeleton lacks {said:?}");
        }
        for gone in ["requests/<n>.cmd", "request <n>: <why>", "drafted exception entry", "worker-exceptions.toml"] {
            assert!(!has(&skeleton, gone), "{base} brief skeleton still says {gone:?}");
        }
        let skill = read(&format!("{base}/SKILL.md"));
        let perms = skill.split("## Permissions").nth(1).unwrap().split("\n## ").next().unwrap();
        for said in [
            "refused command is reported, not approved",
            "Run it where your own guard admits it",
            "relay it to the owner",
            "Nothing is approved",
            "no exception list",
        ] {
            assert!(has(perms, said), "{base} Permissions lacks {said:?}");
        }
        for gone in [
            "yours to judge",
            "worker-exceptions.toml",
            "allow rule and the sandbox exclusion",
            "<launcher> approve",
            "<launcher> revoke",
            "<launcher> request",
        ] {
            assert!(!has(perms, gone), "{base} Permissions still says {gone:?}");
        }
    }
    let dec = read("docs/decisions/worker-exceptions.html");
    for said in ["DEC-88", "DEC-99", "replaced by"] {
        assert!(has(&dec, said), "worker-exceptions lacks {said:?}");
    }
    for gone in [".keel/worker-exceptions.toml", "scripts/router-except.sh", "requests/&lt;n&gt;.cmd"] {
        assert!(!has(&dec, gone), "a replaced record still holds {gone:?}");
    }
    let pr = read(".claude/skills/project-router/SKILL.md");
    assert!(has(&pr, "E-SANDBOXCLEAN.W2 removed the exception and approval path"), "project-router lacks the removal");
    for gone in
        ["keel router worker request", "keel router worker approve", "keel router worker revoke", ".keel/worker-exceptions.toml", "scripts/router-except.sh"]
    {
        assert!(!has(&pr, gone), "project-router still names {gone:?}");
    }
}

/// E-RUNFIX.W2, E-SANDBOXCLEAN.W2: the launcher reports a blocked command to the router (no request file, no
/// approval line), and the persona says the same; the router-side texts are the docs' own (step c).
#[test]
fn the_blocked_command_is_reported_and_the_request_machinery_is_gone() {
    let read = |p: &str| std::fs::read_to_string(root().join(p)).unwrap();
    let launcher = read("scripts/router-worker.sh");
    assert!(has(&launcher, "report the exact command and why to the router; the owner or the router runs it"), "the launcher lacks the report rule");
    for gone in ["type exactly this line, alone", "Your listed exceptions each run as exactly this line, alone", "You have no listed exception."] {
        assert!(!has(&launcher, gone), "the launcher still says {gone:?}");
    }
    for base in ["skills/keel-router", ".claude/skills/keel-router"] {
        let skeleton = read(&format!("{base}/references/brief-skeleton.md"));
        assert!(has(&skeleton, "Report the exact command and why to the router; the owner or the router runs it"), "{base} brief skeleton");
        let ops = read(&format!("{base}/references/worker-ops.md"));
        for said in ["Report a refused command", "Nothing is approved: no request file, no code, no exception list"] {
            assert!(has(&ops, said), "{base} worker-ops lacks {said:?}");
        }
        let skill = read(&format!("{base}/SKILL.md"));
        let perms = skill.split("## Permissions").nth(1).unwrap().split("\n## ").next().unwrap();
        assert!(has(perms, "A worker's refused command is reported, not approved"), "{base} Permissions");
        for (name, doc) in [("brief-skeleton", &skeleton), ("worker-ops", &ops), ("SKILL", &skill)] {
            for gone in ["$KEEL_APPROVED", "requests/<n>.cmd", "<launcher> approve", "<launcher> revoke", "worker-exceptions.toml"] {
                assert!(!has(doc, gone), "{base} {name} still names {gone:?}");
            }
        }
    }
    let persona = read("templates/agents/worker.md");
    assert!(has(&persona, "report the exact command and why to the router, and the owner or the router runs it"), "the worker persona");
    assert!(!has(&persona, "$KEEL_APPROVED") && !has(&persona, "requests/<n>.cmd"), "the persona keeps the request machinery");
    let pr = read(".claude/skills/project-router/SKILL.md");
    for gone in [
        "types that exact line alone",
        "SANDBOX_RUNTIME=1",
        "this call ran inside Claude's sandbox",
        "scripts/router-except.sh approved",
        "router-except.sh <id>",
        "keel router worker approve",
    ] {
        assert!(!has(&pr, gone), "project-router still says {gone:?}");
    }
    let dec = read("docs/decisions/worker-exceptions.html");
    let dec99 = dec.split("id=\"dec-99\"").nth(1).unwrap();
    assert!(has(dec99, "replaced by"), "DEC-99 is not marked replaced");
    for gone in ["types the one literal line", "router-except.sh approved", "SANDBOX_RUNTIME=1", "$KEEL_APPROVED", "$KEEL_EXCEPT "] {
        assert!(!has(dec99, gone), "DEC-99 still says {gone:?}");
    }
    let uc = read("docs/use-cases/router.yaml");
    let u10 = uc.split("id: UC-ROUTE-10").nth(1).unwrap().split("id: UC-ROUTE-11").next().unwrap();
    for said in
        ["a worker that meets a refusal reports the command and why", "The worker never routes around it", "there is nothing to approve", "not launcher modes"]
    {
        assert!(has(u10, said), "UC-ROUTE-10 lacks {said:?}");
    }
    for gone in ["requests/<n>.cmd", "SANDBOX_RUNTIME=1", "a_call_inside_claude_sandbox_refuses_before_any_key_read", "$KEEL_APPROVED"] {
        assert!(!has(u10, gone), "UC-ROUTE-10 still says {gone:?}");
    }
    let sonnet = read(".keel/profiles/sonnet.md");
    for said in ["one bare `keel notes write cr", "never a heredoc, `$(...)`, a cd or a redirect"] {
        assert!(has(&sonnet, said), "the sonnet profile lacks {said:?}");
    }
}

/// E-SANDBOXCLEAN.W2 (DEC-88 and DEC-99 replaced, UC-ROUTE-10): both keel-router copies say a refused command is
/// reported, not approved; the approve, revoke and request shapes are gone everywhere the router reads, and the
/// worker persona and both brief skeletons report the exact command instead of filing it.
#[test]
fn the_router_hears_a_refused_command_and_approves_nothing() {
    let read = |p: &str| std::fs::read_to_string(root().join(p)).unwrap();
    for base in ["skills/keel-router", ".claude/skills/keel-router"] {
        let skill = read(&format!("{base}/SKILL.md"));
        for said in [
            "A worker's refused command is reported, not approved",
            "Run it where your own guard admits it",
            "otherwise relay it to the owner",
            "Nothing is approved",
            "`keel mr`, `git push`",
        ] {
            assert!(has(&skill, said), "{base}/SKILL.md lacks {said:?}");
        }
        for gone in ["`<launcher> request", "`<launcher> approve", "`<launcher> revoke", "A standing approval", "worker-exceptions.toml"] {
            assert!(!has(&skill, gone), "{base}/SKILL.md keeps {gone:?}");
        }
        let ops = read(&format!("{base}/references/worker-ops.md"));
        assert!(has(&ops, "Report a refused command") && !has(&ops, "Approve a command"), "{base} worker-ops");
        let skeleton = read(&format!("{base}/references/brief-skeleton.md"));
        assert!(has(&skeleton, "Report the exact command and why to the router") && !has(&skeleton, "requests/<n>.cmd"), "{base} brief skeleton");
    }
    let worker = read("templates/agents/worker.md");
    assert!(
        has(&worker, "report the exact command and why to the router") && !has(&worker, "requests/<n>.cmd"),
        "the worker persona still sends a request file"
    );
    let pr = read(".claude/skills/project-router/SKILL.md");
    for gone in ["keel router worker request", "keel router worker approve", "keel router worker revoke"] {
        assert!(!has(&pr, gone), "project-router still names {gone:?}");
    }
}

/// E-SANDTRIM.W2 (the owner's ruling of 2026-12-04, DEC-92 amended), narrowed by E-RUNFIX.W8 (the owner's ruling
/// of 2026-12-04: every finder on hy4-flash, GLM used nowhere): the finder model is stated in keel-router (both
/// copies), project-router and the opengo instruction; the router picks it.
#[test]
fn the_finder_runs_on_another_model_than_the_builder_where_the_router_reads_it() {
    let read = |p: &str| std::fs::read_to_string(root().join(p)).unwrap();
    for base in ["skills/keel-router", ".claude/skills/keel-router"] {
        let skill = read(&format!("{base}/SKILL.md"));
        for said in [
            "A review's finder runs on `opencode-go/hy4-flash`",
            "never on a builder's model: hy4-flash differs from DeepSeek and from Opus",
            "A branch built on hy4-flash leaves no listed finder model, so relay to the owner",
            "The finder never runs on a builder's model",
        ] {
            assert!(has(&skill, said), "{base}/SKILL.md lacks {said:?}");
        }
    }
    let pr = read(".claude/skills/project-router/SKILL.md");
    for said in [
        "The finder runs on `opencode-go/hy4-flash`, never on a builder's model of the branch it reviews",
        "opencode-go/hy4-flash --profile opengo --role finder",
        "a branch built on hy4-flash leaves no listed finder model, and with none left you ask the owner",
        "models `opencode-go/deepseek-v4.1-flash` and `opencode-go/hy4-flash`",
    ] {
        assert!(has(&pr, said), "project-router lacks {said:?}");
    }
    let opengo = read(".keel/profiles/opengo.md");
    for said in [
        "A finder never runs on the builder's model",
        "every review's finder runs on `opencode-go/hy4-flash`, which differs from DeepSeek and from Opus",
        "`opencode-go/hy4-flash` (every review's finder; a worker or planner only on the owner's word)",
        "A branch built on hy4-flash leaves no listed finder model, and the router asks the owner",
    ] {
        assert!(has(&opengo, said), "opengo.md lacks {said:?}");
    }
}

/// Every file under `dir`, relative to the repository root, recursively.
fn files_under(root: &std::path::Path, dir: &str, out: &mut Vec<String>) {
    for e in std::fs::read_dir(root.join(dir)).unwrap() {
        let p = e.unwrap().path();
        let rel = format!("{dir}/{}", p.file_name().unwrap().to_str().unwrap());
        if p.is_dir() {
            files_under(root, &rel, out);
        } else {
            out.push(rel);
        }
    }
}

/// E-RUNFIX.W8 (the owner's ruling of 2026-12-04: GLM is too expensive and used nowhere): the live rules and
/// instructions name no GLM. The historical decision text and the tests' fixture model words may still name it;
/// the policy the router reads may not. The live set is every instruction, not a hand-picked list: both personas,
/// the skills' reference files, and every file under `templates/`, nested ones too (review nit).
#[test]
fn no_live_rule_or_instruction_names_glm() {
    let read = |p: &str| std::fs::read_to_string(root().join(p)).unwrap();
    let mut live: Vec<String> = [
        ".keel/config.toml",
        ".keel/profiles/opengo.md",
        ".keel/profiles/sonnet.md",
        "templates/agents/router.md",
        "templates/agents/worker.md",
        "skills/keel-router/SKILL.md",
        ".claude/skills/keel-router/SKILL.md",
        ".claude/skills/project-router/SKILL.md",
    ]
    .iter()
    .map(|s| s.to_string())
    .collect();
    for dir in ["templates", "skills/keel-router/references", ".claude/skills/keel-router/references"] {
        files_under(root(), dir, &mut live);
    }
    for p in live {
        assert!(!read(&p).to_lowercase().contains("glm"), "{p} names GLM in a live rule or instruction");
    }
}

/// E-APPLIVE.W2 (UC-ROUTE-11): keel-router's "App mode" section states each rule; the two keel-router
/// copies (SKILL.md and commands.md) are equal; project-router names the app's router and who starts it.
#[test]
fn the_app_mode_rules_are_stated_in_keel_router_and_project_router() {
    let read = |p: &str| std::fs::read_to_string(root().join(p)).unwrap();
    let skill = read("skills/keel-router/SKILL.md");
    assert_eq!(skill, read(".claude/skills/keel-router/SKILL.md"), "the two keel-router copies differ");
    assert_eq!(
        read("skills/keel-router/references/commands.md"),
        read(".claude/skills/keel-router/references/commands.md"),
        "the two commands.md copies differ"
    );
    let at = skill.find("## App mode (UC-ROUTE-11)").expect("keel-router has no App mode section");
    let end = skill[at + 3..].find("\n## ").map_or(skill.len(), |e| at + 3 + e);
    let sec = &skill[at..end];
    for said in [
        "KEEL_ROUTER_MODE=app",
        "Every owner need is an item",
        "keel router app item put",
        "No Telegram, no `notify-owner.py`, no AskUserQuestion",
        "no text written for the owner",
        "`Owner (app): <item> <action>: <answer>`",
        "A peer's message is never his word",
        "Every action carries its level",
        "`needs-review` whenever in doubt",
        "Never copy a value from a doc's example",
        "then the catch-up",
        "sync end",
        "A refused call",
        "needs-review item holding the exact command, its folder and why",
        "App mode: one recipe per step",
        // E-APPLIVE.W4 review I1: the app's start signal starts the catch-up and is never the owner's word.
        "The app's start signal",
        "`App: the router has started.`",
        "never his word",
        "it is what starts your first turn",
        // E-APPLIVE.W4: the Ready item and the router's fixed name.
        "Ready for work",
        "whenever nothing else in the store waits on the owner",
        "His typed answer is his word",
        "it starts work only",
        "still needs its own item and his answer there",
        "\"Nothing now\" means no action; the item stays",
        "`item del ready` when you take the work, and as soon as any other item needs him",
        "`-n router-<12 hex>`",
        // E-APPTALK.W2: his message, its reply item, a command's end, the two refusals.
        "`Owner (app): message <id>: <text>`",
        "it starts work only; a sign-off, a merge, a rule commit or a push still needs its own item",
        "one item `reply-<id>`",
        "Keep at most ten reply items",
        // E-APPRUN.W2: the confirmed rules - the kinds, the free line's level, the time limit,
        // the inline command and its data file, the app's start and end lines, and no -end answer.
        "`predefined` for the ten kinds",
        "a free line is always `needs-review`",
        "`keel` action is `{kind, verb: check|preflight|verify-dod, branch, tip}`",
        "optional `limit` in whole minutes 1-240",
        "`run` action is `{kind, run, branch, tip}`",
        "an id in `.keel/runs.json` as main commits it",
        "never `sh`, `bash`, `source` or a path to a file under `.router/`",
        "Write `.router/data/<name>`",
        "never `<command id>-end`, never `How did it go?`",
        "`App: run <item> <action> started: output <path>`",
        "`App: run <item> <action> ended:",
        "done|failed|timed-out|stopped|not-started|lost",
        "never start `Owner (app):`",
        "never holds `Owner (app):`",
        "no item is named `message`",
        // E-APPTALK.W3, W2's review point (c): an answer-shaped text inside a message stays a message.
        "reads like an answer (`plan go: Yes`) stays a message",
        "only a line of the answer form answers an item",
    ] {
        assert!(has(sec, said), "the App mode section does not state {said:?}");
    }
    let commands = read("skills/keel-router/references/commands.md");
    for recipe in [
        "### Plan ready",
        "### Question",
        "### Worker running",
        "### Result ready",
        "### Merge done",
        "### Rule commit staged",
        "### Push",
        "### Refused call",
        "### Ready for work",
        "### Reply",
        "### Keel check",
        "### App e2e run",
        "### Command ran",
        "### Epic and step",
        "### Item note and worker tie",
        "### Catch-up",
    ] {
        assert!(commands.contains(recipe), "commands.md has no app-mode recipe {recipe}");
    }
    let pr = read(".claude/skills/project-router/SKILL.md");
    for said in ["the app's router", "started from screen 6", "never both in one main checkout"] {
        assert!(has(&pr, said), "project-router does not state {said:?}");
    }
}

/// E-APPHIST.W1 (UC-ROUTE-11): the router puts one item per epic, part and step - its type, parent and deps -
/// and moves it through its statuses; it notes each step and ties each worker it starts; its catch-up reads the
/// items with `show items`, not state.json; every example is item/v2 and parses by the contract's rules.
#[test]
fn the_router_puts_one_typed_item_per_epic_part_and_step_notes_and_ties_workers_and_reads_show_items() {
    let read = |p: &str| std::fs::read_to_string(root().join(p)).unwrap();
    for base in ["skills", ".claude/skills"] {
        let skill = read(&format!("{base}/keel-router/SKILL.md"));
        let commands = read(&format!("{base}/keel-router/references/commands.md"));
        let at = skill.find("## App mode (UC-ROUTE-11)").expect("keel-router has no App mode section");
        let end = skill[at + 3..].find("\n## ").map_or(skill.len(), |e| at + 3 + e);
        let sec = &skill[at..end];
        for said in [
            // one item per epic, part and step, each moved through its statuses
            "One item per piece of work, moved through its statuses",
            "one item `epic` per epic (no parent)",
            "one `wu` per part (parent: the epic's item; `deps`: the parts of the same epic that the epic plan's `wu-deps` names)",
            "one `step` per work of an epic that is no part's (`<epic>-plan`, `<epic>-close`; parent: the epic's item)",
            "Never a new item for a new stage",
            "put the same code again with its next `status`",
            "Anything about no epic is a `notice`: `ready`, `reply-m<n>`, a free question",
            "A code is never reused for other work",
            "format `item/v2`",
            // notes and worker ties
            "Write `.router/app/notes/<code>.json`",
            "run `keel router app item note <code>`",
            "run `keel router app item worker <code> <worker-name>` in the same turn",
            "Workers never write the store",
            // the catch-up reads the store through show items
            "run `keel router app show items` and review every item it prints",
        ] {
            assert!(has(sec, said), "{base}: the App mode section does not state {said:?}");
        }
        assert!(!has(sec, "state.json"), "{base}: the App mode section still names state.json");
        assert!(!has(&commands, ".router/app/state.json"), "{base}: commands.md still reads state.json");
        let c = commands.find("### Catch-up").expect("no Catch-up recipe");
        let c_end = commands[c + 4..].find("\n## ").map_or(commands.len(), |e| c + 4 + e);
        assert!(has(&commands[c..c_end], "keel router app show items"), "{base}: the Catch-up recipe does not run show items");
        let n = commands.find("### Item note and worker tie").expect("no note recipe");
        let n_end = commands[n + 4..].find("\n### ").map_or(commands.len(), |e| n + 4 + e);
        let note = &commands[n..n_end];
        for said in ["keel router app item note e-x-w1", "keel router app item worker e-x-w1 e-x-w1-build", "\"schema\": \"note/v1\""] {
            assert!(note.contains(said), "{base}: the note recipe lacks {said:?}");
        }
        assert!(!commands.contains("item/v1") && !skill.contains("item/v1"), "{base}: item/v1 still named");
    }

    // every example is item/v2 JSON, by the contract's rules: keys, type, parent, status, deps
    let doc = read("skills/keel-router/references/commands.md");
    let re = regex::Regex::new(r"(?s)<!-- app-mode-example -->\n```json\n(.*?)\n```").unwrap();
    let statuses = ["planning", "to-read", "approved", "building", "in-review", "to-sign", "merged", "waiting", "blocked", "failed", "done", "closed"];
    let keys = ["schema", "code", "type", "parent", "name", "description", "status", "badges", "links", "actions", "needs-user", "deps", "alert"];
    let mut types: Vec<String> = Vec::new();
    let mut codes: Vec<(String, String)> = Vec::new();
    let mut n = 0;
    for c in re.captures_iter(&doc) {
        let item: serde_json::Value = serde_json::from_str(&c[1]).unwrap_or_else(|e| panic!("an app-mode example is not JSON: {e}"));
        let o = item.as_object().unwrap();
        let code = item["code"].as_str().unwrap_or_else(|| panic!("an example has no code: {item}")).to_string();
        assert_eq!(item["schema"], "item/v2", "{code}");
        for k in o.keys() {
            assert!(keys.contains(&k.as_str()), "{code}: key {k:?} is not item/v2's");
        }
        for k in ["name", "description", "status", "badges", "links", "actions", "needs-user"] {
            assert!(o.contains_key(k), "{code}: no {k}");
        }
        assert!(item["description"].is_array() && item["badges"].is_array() && item["needs-user"].is_boolean(), "{code}");
        assert!(statuses.contains(&item["status"].as_str().unwrap()), "{code}: status {} is off the list", item["status"]);
        let ty = item["type"].as_str().unwrap().to_string();
        assert!(["epic", "wu", "step", "notice"].contains(&ty.as_str()), "{code}: type {ty}");
        match ty.as_str() {
            "epic" => assert!(!o.contains_key("parent"), "{code}: an epic has no parent"),
            "wu" | "step" => assert!(o.contains_key("parent"), "{code}: a {ty} sits under an epic item"),
            _ => {}
        }
        if let Some(deps) = o.get("deps") {
            assert_eq!(ty, "wu", "{code}: deps are a wu's");
            assert!(deps.as_array().unwrap().len() <= 8, "{code}");
        }
        for b in item["badges"].as_array().unwrap() {
            assert!(b["text"].is_string() && b["tone"].is_string() && b.as_object().unwrap().len() == 2, "{code}: badge {b}");
        }
        types.push(ty);
        codes.push((code, item["parent"].as_str().unwrap_or("").to_string()));
        n += 1;
    }
    assert!(n >= 8, "commands.md holds {n} app-mode examples");
    for ty in ["epic", "wu", "step", "notice"] {
        assert!(types.iter().any(|t| t == ty), "no example is of type {ty}");
    }
    // a parent is an item an earlier example put; a dep is a wu an earlier example put
    for (i, (code, parent)) in codes.iter().enumerate() {
        assert!(parent.is_empty() || codes[..i].iter().any(|(c, _)| c == parent), "{code}: its parent {parent} comes later");
    }
    assert!(doc.contains("\"deps\": [\n    \"e-x-w1\"\n  ]"), "no example shows a dependency");
    // the note draft's example is note/v1
    let draft = regex::Regex::new(r#"(?s)```json\n(\{\n  "schema": "note/v1".*?)\n```"#).unwrap();
    let note: serde_json::Value = serde_json::from_str(&draft.captures(&doc).expect("no note draft example")[1]).unwrap();
    assert_eq!(note["schema"], "note/v1");
    assert!((1..=400).contains(&note["text"].as_str().unwrap().chars().count()));
    assert_eq!(note.as_object().unwrap().len(), 2);
}

/// E-REVMODEL (the owner's rulings of 2026-12-02): every text the router and a reviewer read says a review round is
/// two sessions - finders and the review session's verdict both on opengo (E-RUNFIX.W7), the list carried by the
/// launcher - and that the router reloads its workflow at every start and compaction; the two copies of each
/// shipped skill agree, and the model, role and level are the router's pick, never a gate.
#[test]
fn the_review_split_and_the_router_reload_are_stated_where_they_are_read() {
    let read = |p: &str| std::fs::read_to_string(root().join(p)).unwrap();
    for f in [
        "keel-code-review/SKILL.md",
        "keel-router/SKILL.md",
        "keel-router/references/checklists.md",
        "keel-router/references/brief-skeleton.md",
        "keel-router/references/worker-ops.md",
        "keel-router/references/commands.md",
    ] {
        assert_eq!(read(&format!("skills/{f}")), read(&format!(".claude/skills/{f}")), "the two copies of {f} differ");
    }
    let review = read("skills/keel-code-review/SKILL.md");
    for said in [
        "## 0 · One session or two",
        "`{location, claim, severity, dimension}`",
        "`candidates.json` in the folder that holds its brief",
        "It runs no finder",
        "`finder_model` and `finder_session`",
        "**A review session handed no list** (a split review's fix-PASS or cap step) runs no round and no finder",
        "It first checks the list against that sha256",
        "Everything it reads goes to its provider",
        "No subagent names a model",
        "naming no model (§0)",
    ] {
        assert!(has(&review, said), "keel-code-review does not state {said}");
    }
    assert!(!has(&review, "each on an explicitly named model"), "keel-code-review still asks for a named model");
    let keel_router = read("skills/keel-router/SKILL.md");
    for said in [
        "`<launcher> spawn … --role finder`",
        "`<launcher> spawn … --review --candidates <finder>`",
        "gets that list from the launcher, never from you",
        "**Reload first, every time** (the owner's rule of 2026-12-02)",
        "load this skill in full, then project-router in full",
        "the profile's models, roles and levels are guidance and defaults",
    ] {
        assert!(has(&keel_router, said), "keel-router does not state {said}");
    }
    assert!(!has(&keel_router, "never pick a profile for a review unless it lists the review role"), "keel-router keeps the old review rule");
    assert!(has(&read("skills/keel-router/references/checklists.md"), "0. **Reload.** Load keel-router and the project's project-router skill in full"));
    let skeleton = read("skills/keel-router/references/brief-skeleton.md");
    assert!(has(&skeleton, "| Finder session (`spawn … --role finder`) |") && has(&skeleton, "| Review session (`spawn … --review --candidates <finder>`) |"));
    assert!(has(&read("skills/keel-router/references/worker-ops.md"), "[--review [--candidates <finder>]]"));
    let project_router = read(".claude/skills/project-router/SKILL.md");
    for said in [
        "opencode-go/hy4-flash --profile opengo --role finder",
        "opencode-go/deepseek-v4.1-flash --profile opengo --review --candidates <finder>",
        "one review-session choice, listed but unused since E-RUNFIX.W7",
        "The launcher refuses an unlisted profile, an unsafe settings file and a malformed model or effort",
        "watchdog start <your-name> [--model <name>] [--profile <id>]",
        "`scripts/router-reload.sh` as a `SessionStart` hook on `startup|resume|clear|compact`",
    ] {
        assert!(has(&project_router, said), "project-router does not state {said}");
    }
    assert!(!has(&project_router, "no review; its instruction"), "project-router still bars opengo from reviews");
    let persona = read("templates/agents/router.md");
    assert!(has(&persona, "Reload is mandatory (the owner's rule of 2026-12-02)") && has(&persona, "`scripts/router-reload.sh`"), "{persona}");
    let agents = read("AGENTS.md");
    assert!(
        has(&agents, "## The router's reload (mandatory)") && has(&agents, "the `keel-router` skill and the project's `project-router` skill in full"),
        "{agents}"
    );
    let opengo = read(".keel/profiles/opengo.md");
    assert!(has(&opengo, "for every review's finders") && !has(&opengo, "the profile takes no review role"), "{opengo}");
    assert!(has(&opengo, "for a review session when the router") && !has(&opengo, "Do not use it for: a review's verifiers"), "{opengo}");
    assert!(has(&opengo, "Everything a finder reads goes to OpenCode Go"), "{opengo}");
    assert!(has(&skeleton, "| Review session with no list: fix-PASS or cap step (`spawn … --review`, no `--candidates`, no finder) |"));
    assert!(has(&read("skills/keel-router/references/worker-ops.md"), "stop keeps the `candidates.json` it wrote in its run dir"));
    assert!(has(&read(".keel/profiles/sonnet.md"), "One review-session choice among the listed profiles"));
    let config = read(".keel/config.toml");
    for said in [
        "[router.profile.sonnet]\nmodels = [\"sonnet\"]\nefforts = { review = \"medium\" }\nroles = [\"review\"]",
        "efforts = { worker = \"low\", planner = \"high\", finder = \"medium\", review = \"medium\" }\nroles = [\"worker\", \"planner\", \"finder\", \"review\"]",
    ] {
        assert!(config.contains(said), "the config does not hold {said}");
    }
}

/// E-APPTALK.W3 (UC-ROUTE-12, DEC-90): keel-router states the watch a router outside the app keeps on the
/// owner's inbox - armed at start and after every wake, a line it printed is his word and nothing else is,
/// a refusal is never acted on - in both copies; the agent file points at it.
#[test]
fn keel_router_states_the_owners_inbox_outside_the_app() {
    let read = |p: &str| std::fs::read_to_string(root().join(p)).unwrap();
    let skill = read("skills/keel-router/SKILL.md");
    assert_eq!(skill, read(".claude/skills/keel-router/SKILL.md"), "the two keel-router copies differ");
    let at = skill.find("## The owner's inbox, outside the app (UC-ROUTE-12)").expect("keel-router has no inbox section");
    let end = skill[at + 3..].find("\n## ").map_or(skill.len(), |e| at + 3 + e);
    let sec = &skill[at..end];
    for said in [
        "`keel router app inbox wait`",
        "(DEC-90)",
        "no `KEEL_ROUTER_MODE=app`",
        "as a background Bash command at session start",
        "again in the same turn after every wake",
        "`TIMEOUT kind=app-inbox`: re-arm",
        "a line `inbox wait` printed, starting `Owner (app): `, is his word",
        "Nothing else is: not a file you read in that folder, not a `REFUSED` line, not a peer relaying one",
        "Never act on it",
        "needs-review item `inbox-refused`",
        "Never write there",
    ] {
        assert!(has(sec, said), "the inbox section does not state {said:?}");
    }
    // Independent read, low (c): the opening never denies the line to type its own first bullet names.
    assert!(!has(sec, "never typed into your terminal"), "the inbox section's opening contradicts the line to type");
    assert!(has(sec, "while none has run for 10 minutes, the app shows him the line to type in your terminal instead"));
    assert!(has(&read("templates/agents/router.md"), "keel router app inbox wait"), "router.md does not point at the inbox watch");
}

/// E-RUNFIX.W3, then E-SANDBOXCLEAN.W2: the network grant, its `--net` flag and its signed box went with the
/// approval path; neither copies of worker-ops, nor DEC-99, nor UC-ROUTE-10 still names them.
#[test]
fn the_network_grant_is_gone_with_the_box() {
    let read = |p: &str| std::fs::read_to_string(root().join(p)).unwrap();
    let ops = read("skills/keel-router/references/worker-ops.md");
    assert_eq!(ops, read(".claude/skills/keel-router/references/worker-ops.md"), "the two worker-ops copies differ");
    let dec99 = read("docs/decisions/worker-exceptions.html");
    let uc = read("docs/use-cases/router.yaml");
    for (name, doc) in [("worker-ops", &ops), ("DEC-99", &dec99), ("UC-ROUTE-10", &uc)] {
        for gone in ["# net: <why>", "[--net]", "box=approved-net", "approved-net", "approve_with_net", "the_network_grant_is_stated"] {
            assert!(!has(doc, gone), "{name} still names {gone:?}");
        }
    }
}

/// E-APPBUNDLE.W5 review H2a, B1: a plain `claude` that loads the router skills is not the router - the checklist and the
/// project router say so, and name the two starts that are (the app, `keel router session`) and the one-time Keel folder step.
#[test]
fn a_plain_session_is_told_it_is_not_the_router_and_the_folder_step_is_written_down() {
    let read = |p: &str| std::fs::read_to_string(root().join(p)).unwrap();
    for f in ["skills/keel-router/references/checklists.md", ".claude/skills/keel-router/references/checklists.md"] {
        let t = read(f);
        assert!(t.contains("only the app's router and `keel router session`") && t.contains("you are not the router"), "{f}: START 1");
        assert!(!t.contains("the project's `PreToolUse`"), "{f}: START 1 still names a project guard");
    }
    let pr = read(".claude/skills/project-router/SKILL.md");
    for needle in ["keel router session", "you are not the router", "keel router check", "bundle write", "KEEL_HOME="] {
        assert!(pr.contains(needle), "project-router lacks {needle:?}");
    }
}

/// E-SANDBOXCLEAN.W2: no live rule or doc still says a worker runs in a Bash sandbox. A line naming the sandbox must
/// be allowed - Electron's own, an old epic's name, DEC-104, a replaced record, or the off state - and the phrases a
/// live claim used are gone from every scanned file. DEC-104 itself (worker-bounds.html) is the record of the off
/// sandbox and is not scanned.
#[test]
fn no_live_rule_or_doc_still_puts_a_worker_in_a_sandbox() {
    let read = |p: &str| std::fs::read_to_string(root().join(p)).unwrap();
    let mut files: Vec<String> = vec!["AGENTS.md".to_string()];
    for dir in ["skills", ".claude", "docs/decisions", "docs/use-cases"] {
        files_under(root(), dir, &mut files);
    }
    files.retain(|p| p != "docs/decisions/worker-bounds.html");
    let allowed = [
        "electron",
        "e-wsandbox",
        "e-sandboxclean",
        "e-sandtrim",
        "e-nosandbox",
        "e-wexcept",
        "dec-104",
        "replaced",
        "off",
        "without the sandbox",
        "after the sandbox",
        "sandbox exception",
    ];
    for f in &files {
        let body = read(f);
        for (i, line) in body.lines().enumerate() {
            let l = line.to_lowercase();
            if !l.contains("sandbox") {
                continue;
            }
            assert!(allowed.iter().any(|a| l.contains(a)), "{f}:{}: a live line still names the sandbox: {line}", i + 1);
        }
    }
    for f in &files {
        let body = flat(&read(f)).to_lowercase();
        for bad in [
            "runs in a sandbox",
            "in its sandbox",
            "its sandbox refuses",
            "sandbox is the bound",
            "sandbox exclusion",
            "sandbox allowwrite",
            "sandbox denyread",
            "sandbox denywrite",
            "inside claude's sandbox",
            "sandbox_runtime",
            "excludedcommands",
        ] {
            assert!(!body.contains(bad), "{f} still says {bad:?}");
        }
    }
}
