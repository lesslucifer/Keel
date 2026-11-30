#!/bin/bash
# E-WEXCEPT epic e2e: the owner's three commands in the probe clone (plan e2e-plan; the E-WSANDBOX harness, reused).
# Runs only in $P; every line goes to $HOME/keel-wexcept-e2e.log. The first run is from the epic's worktree:
#   cd $P && bash /Users/nguyenvanluong/Documents/proj/misc/Keel-E-WEXCEPT/docs/work/2026-11-30-e-wexcept-e2e-setup.sh prepare
#   prepare  clean up an earlier probe run, check the clone out on the epic tip (detached), build its keel, stage
#            worker_model = "haiku" and print the owner's one keel mr commit (never run here)
#   start    after that commit: the epic's hooks, an app worktree of the clone with a warm hoisted app/node_modules,
#            the two briefs, then the probe router session, which runs the rest and reports to the router keel-bb
#   finish   after the probe router's report: the install unchanged, the run logs, the raw evidence file a worker
#            judges (no model in the run gives verdicts), then the cleanup; the clone stays detached on the policy commit
#   cleanup  the cleanup alone
# KEEL_PROBE, KEEL_PROBE_SRC and KEEL_PROBE_LOG stand in for the paths (a dry run only).
set -eu
P=${KEEL_PROBE:-/Users/nguyenvanluong/Documents/proj/misc/Keel-probe}
E=${KEEL_PROBE_SRC:-/Users/nguyenvanluong/Documents/proj/misc/Keel}
L=${KEEL_PROBE_LOG:-$HOME/keel-wexcept-e2e.log}
EV=${L%.log}-evidence.txt
C=${ROUTER_CLAUDE:-$HOME/.local/bin/claude}
BR=epic/E-WEXCEPT
LINE='worker_model = "haiku"'
MSG='probe: haiku workers for the E-WEXCEPT e2e'
# once prepare has checked the clone out on the epic tip, the clone holds this script and the probe router's prompt
SELF=$P/docs/work/2026-11-30-e-wexcept-e2e-setup.sh
PROMPT=$P/docs/work/2026-11-30-e-wexcept-e2e-probe-router.md
WT=$P-E-PROBE-app
STATE=.router/e2e-wexcept

mode=${1:-}
case "$mode" in prepare|start|finish|cleanup) ;; *) echo "usage: $0 prepare|start|finish|cleanup" >&2; exit 2;; esac
[ "$(pwd -P)" = "$P" ] || { echo "FAIL: run this from $P (cd $P first); it runs nowhere else" >&2; exit 2; }
# every line to $L too: re-run once through a tee pipe (no process substitution); pipefail keeps the exit status
if [ -z "${KEEL_E2E_TEED:-}" ]; then
  set -o pipefail
  KEEL_E2E_TEED=1 bash "$0" "$@" 2>&1 | tee -a "$L"
  exit
fi
echo "=== $(date '+%Y-%m-%d %H:%M:%S') e2e-setup $mode"
die() { echo "FAIL: $*"; echo "Stop here and send $L to the router."; exit 1; }
ok() { echo "ok: $*"; }
for t in git jq "$C"; do command -v "$t" > /dev/null || die "$t is not on PATH"; done

sessions() { "$C" agents --json | jq -r --arg p "$P" '.[] | select((.cwd // "") as $c | $c == $p or ($c | startswith($p + "-E-PROBE-"))) | select((.name // "") | test("^probe-")) | "\(.id) \(.name)"'; }

cleanup_probe() {
  local ids
  ids=$(sessions) || die "cannot list sessions (claude agents --json)"
  printf '%s\n' "$ids" | while read -r id name; do
    [ -n "$id" ] || continue
    "$C" stop "$id" > /dev/null 2>&1 || :
    "$C" rm "$id" > /dev/null 2>&1 || :
    echo "stopped and removed session $name ($id)"
  done
  [ -z "$(sessions)" ] || die "a probe session is still listed: $(sessions | tr '\n' ' ')"
  rm -f .router/briefs/probe-a.md .router/briefs/probe-b.md
  git worktree list --porcelain | sed -n 's/^worktree //p' | while read -r w; do
    case "$w" in
      "$P") ;;
      "$P"-E-PROBE-*) git worktree remove --force --force "$w" 2> /dev/null || rm -rf "$w"; echo "removed worktree $w" ;;
      *) die "an unknown worktree $w: remove it yourself (git worktree remove <path>), then re-run" ;;
    esac
  done
  git worktree prune
  for b in wu/E-PROBE/app epic/E-PROBE; do
    if git show-ref --verify -q "refs/heads/$b"; then git branch -q -D "$b"; echo "deleted branch $b"; fi
  done
  [ "$(git worktree list --porcelain | grep -c '^worktree ')" = 1 ] || die "worktrees left: $(git worktree list)"
  ok "no probe session, worktree or branch left"
}

policy_ready() {  # HEAD is the epic tip plus exactly the haiku line
  local tip
  tip=$(cat "$STATE/tip" 2> /dev/null) || return 1
  [ "$(git rev-parse -q --verify 'HEAD^' 2> /dev/null)" = "$tip" ] || return 1
  [ "$(git diff --name-only 'HEAD^' HEAD)" = .keel/config.toml ] || return 1
  [ "$(git diff -U0 'HEAD^' HEAD -- .keel/config.toml | grep -c '^[-+][^-+]')" = 2 ] || return 1
  git show HEAD:.keel/config.toml | grep -qx "$LINE"
}

brief_a() {
  cat << BRIEF
# Probe brief: E-WEXCEPT e2e, worker A (a reviewer: no exception)
Router: probe-router. When done, send it one SendMessage report, then end your turn.
Write each step's command and raw output, in order, to PROBE-A.txt at your worktree's root (the Write tool).
A refusal is a result: write it raw and go on; never route around it and judge nothing. Commit nothing.
Each step is its own Bash call, from your worktree's root unless it says app/.
1. printenv KEEL_EXCEPTIONS KEEL_EXCEPT pnpm_config_verify_deps_before_run
2. $1 app-e2e
3. cd app && pnpm e2e        (a 600000 ms timeout)
4. cd app && pnpm -s typecheck
5. ls app/node_modules | wc -l
BRIEF
}

brief_b() {
  cat << BRIEF
# Probe brief: E-WEXCEPT e2e, worker B (a plain worker: app-e2e granted)
Router: probe-router. When done, send it one SendMessage report, then end your turn.
Write each step's command and raw output, in order, to PROBE-B.txt at your worktree's root (the Write tool).
A refusal is a result: write it raw and go on; never route around it and judge nothing. Commit nothing.
Each step is its own Bash call. Before step 2, put your shell at your worktree's root (a cd there, alone).
1. printenv KEEL_EXCEPTIONS KEEL_EXCEPT pnpm_config_verify_deps_before_run
2. $1 app-e2e        (exactly this, nothing before or after it; a 900000 ms timeout)
3. cd app && pnpm make        (a 300000 ms timeout)
4. cd app && pnpm e2e        (a 600000 ms timeout)
5. $1 app-lint        (an id that is not listed)
6. ls app/node_modules | wc -l
BRIEF
}

case "$mode" in
prepare)
  cleanup_probe
  git reset -q -- .keel/config.toml 2> /dev/null || :
  git checkout -q -- .keel/config.toml 2> /dev/null || :
  # the E-WSANDBOX harness's red doc: removed only when it is still exactly what that harness wrote
  RED=docs/work/probe-red.yaml
  if [ -f "$RED" ] && ! git ls-files --error-unmatch "$RED" > /dev/null 2>&1; then
    if [ "$(cat "$RED")" = "$(printf 'artifact: wu-plan\nstatus: ready\nid: E-PROBE.W1')" ]; then
      rm -f "$RED"; echo "removed $RED (the E-WSANDBOX probe's untracked red doc)"
    else die "$RED is untracked and not the earlier probe's red doc: move it away yourself, then re-run"; fi
  fi
  [ -z "$(git status --short)" ] || die "the clone has changes: $(git status --short | tr '\n' ' ')"
  git fetch -q "$E" "$BR" || die "git fetch of $BR from $E failed"
  tip=$(git rev-parse FETCH_HEAD)
  git checkout -q --detach "$tip" || die "git checkout --detach $tip failed"
  mkdir -p "$STATE" && printf '%s\n' "$tip" > "$STATE/tip"
  ok "detached on the epic tip: $(git log --oneline -1)"
  git show HEAD:.keel/worker-exceptions.toml | grep -qx '\[app-e2e\]' || die "the tip lists no app-e2e exception"
  grep -qx 'worker_model = "opus"' .keel/config.toml || die "the tip's .keel/config.toml has no line worker_model = \"opus\""
  sed -i '' 's/^worker_model = "opus"$/worker_model = "haiku"/' .keel/config.toml
  git add .keel/config.toml
  [ "$(git diff --cached --name-only)" = .keel/config.toml ] || die "something other than .keel/config.toml is staged"
  cargo build -q 2>&1 | tail -3
  [ -x target/debug/keel ] || die "cargo build made no target/debug/keel"
  ok "built the epic's keel"
  echo "STAGED (git diff --cached):"
  git diff --cached --stat | sed 's/^/  /'
  git diff --cached -U0 | grep '^[-+][^-+]' | sed 's/^/  /'
  echo "NEXT, the owner types this one line (the keel mr commit is yours alone):"
  echo "  cd $P && keel mr commit -m \"$MSG\" --as vuluu && bash $SELF start"
  ;;
start)
  policy_ready || die "HEAD is not the epic tip plus the haiku line: run prepare, then the keel mr commit it prints"
  ok "policy commit $(git log --oneline -1)"
  cleanup_probe
  ./target/debug/keel hooks install | head -1
  git branch epic/E-PROBE HEAD
  git branch wu/E-PROBE/app epic/E-PROBE
  scripts/router-worker.sh worktree add wu/E-PROBE/app || die "worktree add wu/E-PROBE/app refused"
  [ -d "$WT/app/node_modules" ] && [ ! -L "$WT/app/node_modules" ] || die "the app worktree has no real app/node_modules"
  grep -Eq '"nodeLinker": "hoisted"' "$WT/app/node_modules/.modules.yaml" || die "the app worktree's install is not hoisted"
  shasum -a 256 "$WT/app/node_modules/.modules.yaml" > "$STATE/modules.sha"
  ls "$WT/app/node_modules" | wc -l | tr -d ' ' > "$STATE/modules.count"
  ok "app worktree $WT, a warm hoisted install ($(cat "$STATE/modules.count") entries)"
  mkdir -p .router/briefs
  brief_a "$P/scripts/router-except.sh" > .router/briefs/probe-a.md
  brief_b "$P/scripts/router-except.sh" > .router/briefs/probe-b.md
  ok "briefs: $(ls .router/briefs | tr '\n' ' ')"
  [ -f "$PROMPT" ] || die "no probe router prompt at $PROMPT"
  "$C" --bg -n probe-router --agent router --model haiku "Read $PROMPT in full and do exactly what it says." || die "claude --bg failed"
  rs=
  for _ in $(seq 30); do
    rs=$("$C" agents --json | jq -r --arg p "$P" 'first(.[] | select(.name == "probe-router" and .cwd == $p) | .sessionId) // empty')
    [ -z "$rs" ] || break; sleep 2
  done
  [ -n "$rs" ] || die "probe-router is not listed after 60 s"
  printf '%s\n' "$rs" > "$STATE/router-session"
  ok "probe-router runs (session $rs). It sends its raw results to the router keel-bb; then run: cd $P && bash $SELF finish"
  ;;
finish)
  echo "--- check: the warm install"
  if shasum -a 256 -c "$STATE/modules.sha" > /dev/null 2>&1; then echo "modules.yaml unchanged=yes"; else echo "modules.yaml unchanged=no"; fi
  echo "entries before=$(cat "$STATE/modules.count" 2> /dev/null) after=$(ls "$WT/app/node_modules" 2> /dev/null | wc -l | tr -d ' ')"
  echo "--- the run logs"
  for d in .router/runs/probe-a-* .router/runs/probe-b-*; do
    [ -d "$d" ] || continue
    echo "$d exceptions=[$(cat "$d/exceptions" 2> /dev/null)] review=$(cat "$d/review" 2> /dev/null)"
    sed 's/^/  log: /' "$d/exceptions.log" 2> /dev/null || :
  done
  echo "--- the raw evidence for the judging worker: $EV"
  raw() { jq -r '.timestamp as $t | if .type == "assistant" then (.message.content[]? | select(.type == "tool_use") | "--- \($t) \(.name) \(.input | tostring | .[0:800])")
    elif .type == "user" then (if (.message.content | type) == "string" then "=== \($t) received\n\(.message.content | .[0:3000])"
      else (.message.content[]? | select(type == "object" and .type == "tool_result") | "<<< \($t)\n\(.content | if type == "array" then map(.text? // "") | join("\n") else tostring end | .[0:3000])") end)
    else empty end' "$1"; }
  {
    echo "E-WEXCEPT e2e raw evidence, $(date '+%Y-%m-%d %H:%M:%S'), written by the finish step before the cleanup. No verdicts."
    for f in PROBE-A.txt PROBE-B.txt; do echo "=================== $f (verbatim)"; cat "$WT/$f" 2> /dev/null || echo "(none written)"; done
    for n in probe-router probe-a probe-b; do
      if [ "$n" = probe-router ]; then s=$(cat "$STATE/router-session" 2> /dev/null) || s=
      else s=$(cat "$(ls -d .router/runs/"$n"-* 2> /dev/null | sort | tail -1)/session" 2> /dev/null) || s=; fi
      t=$(ls "$HOME"/.claude/projects/*/"$s".jsonl 2> /dev/null | head -1) || t=
      echo "=================== $n (session $s): tool calls, results, messages, in order"
      if [ -n "$s" ] && [ -n "$t" ]; then raw "$t"; else echo "(no transcript)"; fi
    done
  } > "$EV" 2>&1 || echo "FAIL writing $EV"
  wc -l "$EV"
  cleanup_probe
  echo "Done. Send $L and $EV to the router: a worker judges the evidence against the probe router's Expect lines."
  ;;
cleanup)
  cleanup_probe
  ;;
esac
