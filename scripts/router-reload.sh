#!/bin/sh
# The router's reload at every start and compaction (E-REVMODEL, the owner's ruling of 2026-12-02: the router
# loads its workflow without being told). .claude/settings.json runs this as a SessionStart hook on startup,
# resume, clear and compact. stdin: Claude Code's SessionStart JSON. For a router session (agent_type
# "router", or none: this repository's settings make every session without --agent a router; a worker always
# runs with --agent worker) it prints the hook's additionalContext: the order to load keel-router, then
# project-router, in full before any other tool call and to run START, then the [router] and [review] tables and
# every profile instruction file as committed at HEAD of the checkout that holds this script, the policy the
# launcher enforces. Any other session gets nothing. It always exits 0: a start hook cannot block, and an
# unreadable config still leaves the order.
in=
while IFS= read -r l || [ -n "$l" ]; do in="$in$l"; done
[ -n "$in" ] || exit 0
# no jq (review fix round, low 5): judge the agent by its plain text and still give the order, without the tables;
# shell builtins only, so a bare PATH still prints it
if ! command -v jq > /dev/null 2>&1; then
  case "$in" in
    *'"agent_type"'*) case "$in" in *'"agent_type":"router"'* | *'"agent_type": "router"'*) ;; *) exit 0;; esac;;
  esac
  printf '%s\n' '{"hookSpecificOutput":{"hookEventName":"SessionStart","additionalContext":"Router reload (SessionStart). Mandatory, the owner\u0027s rule of 2026-12-02, after every start and every compaction: before any other tool call, load the keel-router skill in full, then the project-router skill in full (Skill tool), then run keel-router\u0027s START checklist. jq is missing, so the committed tables are not attached: read .keel/config.toml [router] and [review] and each profile\u0027s instruction file yourself before any spawn."}}'
  exit 0
fi
agent=$(printf '%s' "$in" | jq -r 'if type == "object" then (.agent_type // "") | tostring else "?" end' 2>/dev/null) || agent="?"
case "$agent" in router|"") ;; *) exit 0;; esac
source=$(printf '%s' "$in" | jq -r '(.source // "start") | tostring | gsub("[^a-z]"; "")' 2>/dev/null) || source=start
dir=$(cd "$(dirname "$0")/.." 2>/dev/null && pwd -P) || dir=.
config=$(git -c core.fsmonitor=false -C "$dir" show HEAD:.keel/config.toml 2>/dev/null) || config=
tables=$(printf '%s\n' "$config" | awk '
  /^[ \t]*\[/ { on = ($0 ~ /^\[(router|review)([.\]]|[ \t])/) }
  on { print }')
instr=$(printf '%s\n' "$tables" | sed -n 's/^instruction = "file:\(\.keel\/profiles\/[A-Za-z0-9_][A-Za-z0-9._-]*\.md\)"[ \t]*$/\1/p' | while IFS= read -r f; do
  printf '\n--- %s (committed) ---\n' "$f"; git -c core.fsmonitor=false -C "$dir" show "HEAD:$f" 2>/dev/null || printf '(not committed)\n'
done)
order="Router reload (SessionStart: $source). Mandatory, the owner's rule of 2026-12-02, after every start and every compaction: before any other tool call, load the keel-router skill in full, then the project-router skill in full (Skill tool), then run keel-router's START checklist. The committed [router] and [review] tables and the profile instructions follow, as at HEAD of $dir: they are the policy the launcher enforces, and you read them yourself again before a spawn."
if [ -z "$tables" ]; then body="$order

.keel/config.toml at HEAD could not be read: read it yourself before any spawn."
else body="$order

--- .keel/config.toml [router] and [review] (committed) ---
$tables
$instr"
fi
jq -n -c --arg c "$body" '{hookSpecificOutput: {hookEventName: "SessionStart", additionalContext: $c}}'
exit 0
