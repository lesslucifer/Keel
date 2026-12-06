#!/bin/sh
# The router's reload at every start and compaction (E-REVMODEL, the owner's ruling of 2026-12-02: the router
# loads its workflow without being told). The router's settings run this as a SessionStart hook on startup,
# resume, clear and compact. stdin: Claude Code's SessionStart JSON. For a router session (agent_type
# "router" or "<plugin>:router", or none: the router's settings make every session without --agent a router; a
# worker always runs with --agent worker) it prints the hook's additionalContext: the order to load keel-router,
# then project-router, in full before any other tool call and to run START, then the [router] and [review]
# tables and every profile instruction file as committed at HEAD of the router's checkout (the git toplevel of
# CLAUDE_PROJECT_DIR, else of the working directory - not of this script's own folder, which is the Keel folder,
# E-APPBUNDLE.W4), the policy the launcher enforces. The router runs every tool as `keel router <tool>`, so the
# order also carries a warning when keel is not on this session's PATH or is not the version of this Keel
# folder (its plugin manifest), and the line that fixes it. Any other session gets nothing. It always exits 0:
# a start hook cannot block, and an unreadable config still leaves the order.
in=
while IFS= read -r l || [ -n "$l" ]; do in="$in$l"; done
[ -n "$in" ] || exit 0
# no jq (review fix round, low 5): judge the agent by its plain text and still give the order, without the tables;
# shell builtins only, so a bare PATH still prints it
# keel is how the router runs everything (keel router <tool>): not on this PATH, or another version than this
# Keel folder's manifest, is told in the order. Builtins decide the first; the version needs jq's sibling tools.
fix='export PATH=$HOME/.keel/bin:$PATH (the link keel link makes), or open the Keel app'
keelwarn=
command -v keel > /dev/null 2>&1 || keelwarn="keel is not on this session's PATH"
if ! command -v jq > /dev/null 2>&1; then
  case "$in" in
    *'"agent_type"'*) case "$in" in *'"agent_type":"router"'* | *'"agent_type": "router"'* | *':router"'*) ;; *) exit 0;; esac;;
  esac
  nojq=
  [ -z "$keelwarn" ] || nojq=" WARNING: keel is not on this session\u0027s PATH, and the router runs every tool as keel router: stop and tell the owner; fix: export PATH=\$HOME/.keel/bin:\$PATH, or open the Keel app."
  printf '%s\n' '{"hookSpecificOutput":{"hookEventName":"SessionStart","additionalContext":"Router reload (SessionStart). Mandatory, the owner\u0027s rule of 2026-12-02, after every start and every compaction: before any other tool call, load the keel-router skill in full, then the project-router skill in full (Skill tool), then run keel-router\u0027s START checklist. jq is missing, so the committed tables are not attached: read .keel/config.toml [router] and [review] and each profile\u0027s instruction file yourself before any spawn.'"$nojq"'"}}'
  exit 0
fi
agent=$(printf '%s' "$in" | jq -r 'if type == "object" then (.agent_type // "") | tostring else "?" end' 2>/dev/null) || agent="?"
case "$agent" in router|*:router|"") ;; *) exit 0;; esac
source=$(printf '%s' "$in" | jq -r '(.source // "start") | tostring | gsub("[^a-z]"; "")' 2>/dev/null) || source=start
dir=$(git -C "${CLAUDE_PROJECT_DIR:-$PWD}" rev-parse --show-toplevel 2>/dev/null) || dir=${CLAUDE_PROJECT_DIR:-.}
k=$(cd "$(dirname "$0")/.." 2>/dev/null && pwd -P) || k=
if [ -z "$keelwarn" ] && [ -f "$k/plugin/.claude-plugin/plugin.json" ]; then
  want=$(sed -n 's/.*"version"[ \t]*:[ \t]*"\([^"]*\)".*/\1/p' "$k/plugin/.claude-plugin/plugin.json" | head -n 1)
  have=$(keel --version 2>/dev/null | sed -n '1s/^keel //p')
  [ -z "$want" ] || [ "$want" = "$have" ] || keelwarn="keel on this session's PATH is version ${have:-unknown}, not this Keel folder's $want"
fi
config=$(git -c core.fsmonitor=false -C "$dir" show HEAD:.keel/config.toml 2>/dev/null) || config=
tables=$(printf '%s\n' "$config" | awk '
  /^[ \t]*\[/ { on = ($0 ~ /^\[(router|review)([.\]]|[ \t])/) }
  on { print }')
instr=$(printf '%s\n' "$tables" | sed -n 's/^instruction = "file:\(\.keel\/profiles\/[A-Za-z0-9_][A-Za-z0-9._-]*\.md\)"[ \t]*$/\1/p' | while IFS= read -r f; do
  printf '\n--- %s (committed) ---\n' "$f"; git -c core.fsmonitor=false -C "$dir" show "HEAD:$f" 2>/dev/null || printf '(not committed)\n'
done)
order="Router reload (SessionStart: $source). Mandatory, the owner's rule of 2026-12-02, after every start and every compaction: before any other tool call, load the keel-router skill in full, then the project-router skill in full (Skill tool), then run keel-router's START checklist. The committed [router] and [review] tables and the profile instructions follow, as at HEAD of $dir: they are the policy the launcher enforces, and you read them yourself again before a spawn."
[ -z "$keelwarn" ] || order="$order

WARNING: $keelwarn, and the router runs every tool as keel router: stop and tell the owner before any other work. Fix: $fix."
if [ -z "$tables" ]; then body="$order

.keel/config.toml at HEAD could not be read: read it yourself before any spawn."
else body="$order

--- .keel/config.toml [router] and [review] (committed) ---
$tables
$instr"
fi
jq -n -c --arg c "$body" '{hookSpecificOutput: {hookEventName: "SessionStart", additionalContext: $c}}'
exit 0
