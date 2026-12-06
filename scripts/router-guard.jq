# Router guard: the one PreToolUse hook (every tool) behind the router posture
# (E-ROUTER Q2 ruling 2026-11-08; hardened at the E-ROUTER close review).
# Wired fail-closed in the router settings (settings/router.json in the Keel folder): jq failing denies the call.
# Sessions whose agent_type is not "router" (or "<plugin>:router"; workers, their subagents) pass untouched.
# Run with `--arg watchdog_to <router-name>` it is the watchdog session's only tool hook
# (E-ROUTER3.W9, DEC-45): CronCreate and a SendMessage to that router pass, nothing else does,
# whatever the agent_type; the project hook passes no argument, so this branch never runs there.
# Input: Claude Code's PreToolUse JSON. Output: a deny decision, or nothing (allow).

# The router is the agent named "router", or a plugin's "<plugin>:router" (a plugin's agent may carry its namespace;
# a guard that knew only the bare name would pass the router's every call, E-APPBUNDLE.W4). Any other name -
# "worker", a subagent's - passes untouched.
def is_router: ((.agent_type // "") | tostring) as $a | $a == "router" or ($a | endswith(":router"));

def deny($why): {hookSpecificOutput: {hookEventName: "PreToolUse", permissionDecision: "deny",
  permissionDecisionReason: ("router guard: " + $why + ". Delegate anything else to a worker via keel router worker.")}};

# Must equal the tools: line of .claude/agents/router.md (tests/suite/router/guard.rs). No Agent:
# a subagent runs under its own agent_type, outside this guard, with full tools.
def tools: ["Read", "Grep", "Glob", "Write", "Bash", "Skill", "ToolSearch", "TodoWrite", "AskUserQuestion", "SendMessage", "ListAgents"];

# A router the app started (E-APPLIVE.W2, UC-ROUTE-11) has KEEL_ROUTER_MODE=app in its environment, which
# this hook inherits: it reaches the owner only through items, so AskUserQuestion (no one answers a headless
# prompt) and the Telegram sender are denied; every other rule is the same.
def app_mode: ($ENV.KEEL_ROUTER_MODE // "") == "app";

# Skills that run inline; a skill that forks a subagent would escape the guard like Agent.
def skills: ["keel-router", "project-router", "keel-workflow", "keel-plan", "keel-distill"];

# The owner sender (E-RGUARD.W2): one plain shape per mode, so a quoted body cannot smuggle a
# command; the body itself travels through <checkout>/.router/notify/owner.md, which Write allows.
# Plain words only: no quote, escape, glob, brace, substitution, redirect, separator or
# control character survives this set (jq's "$" also matches before one final newline,
# which the shell reads as the end of the one command), so the string judged here is the
# argv the shell builds (a quoted "--out""put=" once slipped past a substring check). "--ou" also
# catches git's abbreviated long options. gh takes only named query flags and bare
# words without ":" - no -R/--repo (also inside a -dR cluster), no URL argument (both
# point gh at any host), no -q/--jq/-t/--template (gh's jq reads the environment), no --web.
# Each flag token must mean to gh (pflag) what it means here: a long name only after "--"
# (gh reads "-label" as -l with value "abel"), a short one only as one letter, and a
# value never starting with "-" (so it can never be read as, or hide, a flag of its own).
def gh_args: "( ((--(json|state|limit|author|base|head|label|search)|-(L|s|A|B|H|l|S))[ =][A-Za-z0-9._,/][A-Za-z0-9._,/-]*|[A-Za-z0-9][A-Za-z0-9._/-]*))*";
# The update log (E-APPLIST.W1, K14): the router's shapes of keel router app (scripts/router-app.sh in the Keel folder), the words that
# script takes (tests/suite/router/guard.rs ties the two). set and alert carry free JSON, which no
# plain-word guard can admit (the inbox's post precedent): only the watchdog and the sender run them.
# E-APPLIVE.W1: item put|del <id> publishes or takes down the draft the router wrote (the Write rule
# below), and sync begin|end marks the store as catching up; the script checks the draft itself.
# E-APPHIST.W1 (DEC-94): item note <code> writes one history note from the draft .router/app/notes/<code>.json,
# item worker <code> <worker-name> ties a worker to an item, and show items reads the store, read-only; all plain
# words. note <code> <by> <text> (free text) is the watchdog's, never admitted here. sqlite3 itself stays outside
# this whitelist: the router reads the store only through show items and writes it only through the script.
# E-APPTALK.W3 (DEC-90): inbox wait, fixed argv, is a router outside the app's watch on the owner's inbox; the
# script finds the place from HOME, which no admitted shape can set (no assignment survives bash_ok). The router
# writes nothing there by itself: Write admits only the four paths below, and Bash carries no redirect.
def app_shapes: "keel router app (start [a-z0-9][a-z0-9-]{0,31}|stage E-[A-Z0-9]{1,16}\\.W[0-9]{1,3} (plan-in-work|plan-to-read|plan-approved|building|in-review)( [0-9a-f]{7,40})?|del (question/[a-z0-9][a-z0-9-]{0,40}|wu/E-[A-Z0-9]{1,16}\\.W[0-9]{1,3}/stage)|item (put|del|note) [a-z0-9][a-z0-9-]{0,40}|item worker [a-z0-9][a-z0-9-]{0,40} [a-z0-9][a-z0-9-]{0,40}|show items|sync (begin|end)|inbox wait)";
# E-WTCLEAN: the override of a checked refusal (the launcher's judge), an 8-hex code then one to six
# check ids from the launcher's fixed list (ov_ids_all in keel router worker; tests tie the two).
def override: "( --override [0-9a-f]{8}( (session-no-router|session-ended|dirty-not-needed|unmerged-landed|unmerged-unowned|busy-reported|busy-stuck)){1,6})?";
# E-ROUTERMERGE (owner ruling 2026-11-29): after the owner's sign-off the router merges and pushes, one
# fixed shape each, no option and nothing after; the launcher checks the sign-off on the exact tip.
def merge_shapes: "keel router worker (merge (wu/E-[A-Z0-9]{1,16}/[a-z0-9][a-z0-9-]{0,40}(_[a-z0-9][a-z0-9-]{0,40})?|epic/E-[A-Z0-9]{1,16}) [0-9a-f]{40}|sync epic/E-[A-Z0-9]{1,16}|push (main|epic/E-[A-Z0-9]{1,16}))";
# E-SANDTRIM.W2 (DEC-88 amended) and E-RUNFIX.W3: the router judges a worker's refused command - reads it
# (request), signs one approval of its sha256 (approve) or takes one back (revoke); plain words, the launcher
# checks the rest (a live name, the n, the sha against the file, the never list, --minutes 1-480, and whether a
# request may take --net). --minutes and --net may come in either order, once each.
def approve_shapes: "keel router worker (request [a-z0-9][a-z0-9-]{0,40}( [0-9]{1,4})?|approve [a-z0-9][a-z0-9-]{0,40} [0-9]{1,4} [0-9a-f]{64}( --minutes [0-9]{1,3}( --net)?| --net( --minutes [0-9]{1,3})?)?|revoke [a-z0-9][a-z0-9-]{0,40}( [0-9]{1,4})?)";
def bash_ok:
  test("^[A-Za-z0-9 ._/:=@%,+^~-]*$")
  and (test("--ou") | not)
  # git grep's -O / --open-files-in-pager (or an abbreviation of it) runs a command: refused in any cluster (E-WSANDBOX.W7 C1)
  and ((test("^git grep ") and test(" (-[A-Za-z0-9]*O|--o(?!r( |$)))")) | not)
  and test("^(git (status|log|diff|show|grep|ls-tree)( .*)?|git worktree list( --porcelain)?|git branch --list( [A-Za-z0-9][A-Za-z0-9._/-]*)+|git branch (-v|-vv|-a|-av|-va|-a -v|--all|--all -v)|gh pr (view|list|status)" + gh_args + "|ps (aux|-ef)|keel router worker spawn [A-Za-z0-9._/ -]+|keel router worker stop [a-z0-9][a-z0-9-]{0,40}" + override + "|keel router worker prune|keel router worker resume [a-z0-9][a-z0-9-]{0,40}|keel router worker status( [a-z0-9][a-z0-9-]{0,40})?|keel router worker worktree add (epic|wu)/[A-Za-z0-9._/-]+|keel router worker worktree remove (epic|wu)/[A-Za-z0-9._/-]+" + override + "|keel router worker watchdog (start [a-z0-9][a-z0-9-]{0,31}( (--model [a-z][a-z0-9._/-]{0,79}|--profile [a-z][a-z0-9-]{0,30})){0,2}|stop [a-z0-9][a-z0-9-]{0,31})|keel router watch (commit|signed|merged|pushed|tagged)( [.]*[A-Za-z0-9_][A-Za-z0-9._/-]*)+|" + merge_shapes + "|" + approve_shapes + "|keel router notify (--check|--send|--dry-run)|keel router inbox (init|status|watch [0-9]{1,7}|consume [A-Za-z0-9][A-Za-z0-9._-]*)|" + app_shapes + ")$")
  and ((test("^keel router ") and test("\\.\\.")) | not);

if $ARGS.named.watchdog_to != null then
  $ARGS.named.watchdog_to as $to
  # only the tick's shape is admitted (one call judged at a time): a repeat of that same call passes
  | if $to != "" and ((.tool_name == "CronCreate" and (.tool_input | type) == "object"
        and .tool_input.cron == "*/5 * * * *" and .tool_input.prompt == "tick" and .tool_input.recurring == true)
      or (.tool_name == "SendMessage" and (.tool_input | type) == "object" and .tool_input.to == $to))
    then empty
    else {hookSpecificOutput: {hookEventName: "PreToolUse", permissionDecision: "deny",
      permissionDecisionReason: "watchdog guard: only CronCreate of the */5 tick and a SendMessage to \($to) are allowed"}} end
elif (is_router | not) then empty
elif (.tool_name | IN(tools[]) | not) then deny("tool \(.tool_name) is not one of the router's tools (\(tools | join(", ")))")
elif app_mode and .tool_name == "AskUserQuestion" then deny("app mode: AskUserQuestion reaches no one; put an item with keel router app item put (keel-router 'App mode')")
elif app_mode and .tool_name == "Bash" and ((.tool_input.command // "") | test("notify-owner|keel router notify")) then deny("app mode: no Telegram; put an item with keel router app item put (keel-router 'App mode')")
elif .tool_name == "Bash" then
  (.tool_input.command // "") as $c
  # length first: it bounds the regex work below (an unbounded trim once ran past the hook timeout)
  | if ($c | length) > 1000 or ($c | sub("^ +"; "") | sub(" +$"; "") | bash_ok | not)
    then deny("Bash whitelist: git status/log/diff/show/grep/ls-tree (no grep -O), git worktree list, git branch -v/-a, git branch --list <names>, gh pr view/list/status (no -R), ps aux/-ef, keel router worker spawn|prune, keel router worker stop <name> [--override <8-hex code> <check-id>...], keel router worker resume <name>, keel router worker status [<name>], keel router worker worktree add|remove <epic/E or wu/E/slug> (remove: [--override <8-hex code> <check-id>...]), keel router worker watchdog start <router-name> [--model <name>] [--profile <id>]|stop <router-name>, keel router worker merge <wu/E/slug|wu/E/wu_task|epic/E> <40-hex tip>|sync epic/<E>|push main|epic/<E> (after the owner's sign-off), keel router worker request <name> [<n>]|approve <name> <n> <sha256> [--minutes <m>] [--net]|revoke <name> [<n>] (a worker's refused command, judged by the router), keel router watch commit|signed|merged|pushed|tagged <args not starting with -> (read-only owner-action watch), keel router notify --send|--dry-run|--check (the owner message body lives in .router/notify/owner.md), keel router inbox init|status|watch <seconds>|consume <id> (the worker report channel; the router never posts), keel router app start <name>|stage <wu> <stage> [<tip>]|del question/<id>|del wu/<wu>/stage|item put|del|note <code>|item worker <code> <worker-name>|show items|sync begin|end|inbox wait (the store's script; item note reads the draft .router/app/notes/<code>.json, show items reads the items, inbox wait is the watch on the owner's inbox outside app mode); one command of plain words, no quotes/$/globs/pipes/redirects, no --output")
    else empty end
elif .tool_name == "Write" then
  .cwd as $d | (.tool_input.file_path // "") as $p
  | if (($p | startswith($d + "/.router/briefs/")) and ($p | ltrimstr($d + "/.router/briefs/") | test("^[A-Za-z0-9_-][A-Za-z0-9._-]*\\.md$")))
      or ($p == $d + "/.router/notify/owner.md")
      or (($p | startswith($d + "/.router/app/items/")) and ($p | ltrimstr($d + "/.router/app/items/") | test("\\A[a-z0-9][a-z0-9-]{0,40}\\.json\\z")))
      or (($p | startswith($d + "/.router/app/notes/")) and ($p | ltrimstr($d + "/.router/app/notes/") | test("\\A[a-z0-9][a-z0-9-]{0,40}\\.json\\z")))
      # E-APPRUN.W2 rule 9: the data a command reads, one flat folder; the name has no "/" so it cannot climb out.
      or (($p | startswith($d + "/.router/data/")) and ($p | ltrimstr($d + "/.router/data/") | test("\\A[A-Za-z0-9_-][A-Za-z0-9._-]{0,63}\\z")))
    then empty else deny("Write only worker briefs <checkout>/.router/briefs/<name>.md, the owner body <checkout>/.router/notify/owner.md, item drafts <checkout>/.router/app/items/<code>.json, note drafts <checkout>/.router/app/notes/<code>.json and command data <checkout>/.router/data/<name>") end
elif .tool_name == "Skill" then
  if (.tool_input.skill // "" | IN(skills[])) then empty else deny("Skill only \(skills | join(", "))") end
# Any message to a named worker (DEC-42): an idle subscription or content that steers a live worker.
# The harness adds keys of its own (type, recipient, content), so only the addressee is judged.
elif .tool_name == "SendMessage" then
  if (.tool_input | type) == "object" and (.tool_input.to | type) == "string" and .tool_input.to != ""
    then empty else deny("SendMessage needs a named recipient: to must be a non-empty string") end
else empty end
