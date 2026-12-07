#!/bin/sh
# Worker file guard (E-WMODE review round 2, owner ruling 2026-11-12 option A, DEC-37): the PreToolUse
# hook scripts/router-worker.sh passes to every worker in --settings, run fail-closed (a failure of this
# script denies the call). It judges every file tool by path and, since E-SANDBOXCLEAN.W1 (DEC-104), a Bash
# command by its words; the file tools also pass through the permission system, where auto's classifier,
# not the owner, judges a call outside the worktree.
#   router-file-guard.sh <worktree> <home>     stdin: Claude Code's PreToolUse JSON
# Output: a deny decision, or nothing (the call goes on to the session's permission mode).
#   Edit, Write, MultiEdit, NotebookEdit: allowed only on a path whose resolved form lies under the
#     resolved worktree, and never on its .git (the link git follows, H2) or its .claude/settings.json
#     and settings.local.json (loaded, hooks and all, by the next session there).
#   Read: denied under <home>/.ssh and <home>/.claude/channels, and on the credential files
#   .git-credentials, .config/git/credentials, .config/gh, .netrc, .cargo/credentials and
#   .cargo/credentials.toml, and on the .router/keys of every worktree of the project but its own (E-SANDTRIM.W1: no
#   worker reads the router's keys, wherever the router's checkout is).
#   Grep, Glob: denied when their path is, lies under, or contains one of those directories.
#   Bash (E-SANDBOXCLEAN.W1, DEC-104; the Claude Code Bash sandbox is off, DEC-101): denied when the command's
#   text names a key, token or git-dir path - <home>/.ssh, .claude/channels, the credential files above, the
#   .router/ of every worktree of the project, the router-app/inbox/worker scripts of the Keel folder and of every other worktree, the shared git dir's config, hooks, keel-hooks, info,
#   commondir and config.worktree, the worktree's own .git link and .claude/settings*.json - or builds the git
#   dir with a $(git rev-parse --git-common-dir) substitution. The words are read by scripts/router-bash-paths.jq
#   (which holds the rules and the known limits: it reads text, it runs no shell); a command that names none of
#   these (cargo test, pnpm test, git status, keel notes write cr, node shots/run.ts) passes untouched.
#   Every other tool passes untouched.
#   router-file-guard.sh --router <home>     (E-ROUTERMERGE: the router's own file reads)
#   Only a session whose agent_type is "router" is judged; any other passes untouched. Its Read, Grep and
#   Glob are denied on, under or (a search) over <home>/.ssh, .claude/channels, .git-credentials,
#   .config/git/credentials, .config/gh, .netrc and this checkout's .router/keys: the router now runs git push,
#   and the credential that push uses, and the router's keys, are never its to read. The macOS keychain and a
#   custom credential helper are not files a path check can name: they stay out of scope (a Read cannot query
#   the keychain; a helper's store is wherever its config says). The router's edits stay with
#   scripts/router-guard.jq.
# Resolution: every existing component is resolved (symlinks too: a link in the worktree to a file
# outside it is judged by its target); a path that does not exist yet is judged by its deepest
# existing ancestor plus the rest. Relative paths and "." or ".." components are refused for the
# file tools (Claude Code passes absolute paths); a Grep or Glob path is taken against the session's
# cwd. A file with more than one hard link is not edited (an in-place write would reach the other
# name). Case: APFS is usually case-insensitive and `pwd -P` keeps the caller's spelling, so the deny
# checks compare ASCII-lowercased (tr) and the worktree check compares exactly (a case-variant
# spelling of the worktree is denied: fail closed). Known gaps, waived by the owner 2026-11-12 (E-WMODE
# review round 3; backlog e-router-v2 R31-R37): a Unicode case-fold variant (U+017F for "s") escapes the
# deny checks (R31); tools this guard does not name pass untouched (R34); a path ending in a newline
# loses it to command substitution and is judged without it (R35); the path is resolved before the
# tool opens it (R36).
set -u
[ $# -eq 2 ] || { echo "usage: router-file-guard.sh <worktree> <home> | --router <home>" >&2; exit 2; }
who=worker; [ "$1" != --router ] || who=router
deny() {
  jq -n -c --arg r "$who file guard: $1" '{hookSpecificOutput: {hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: $r}}'
  exit 0
}
nl='
'
lower() { printf '%s' "$1" | tr '[:upper:]' '[:lower:]'; }
# the resolved form of an absolute path (see above); fails when it cannot be resolved
canon() {
  p=$1 tail= n=0
  while :; do
    if [ -L "$p" ]; then
      n=$((n + 1)); [ "$n" -le 40 ] || return 1
      t=$(readlink "$p") || return 1
      case "$t" in /*) ;; *) t=$(dirname "$p")/$t;; esac
      d=$(cd -P "$(dirname "$t")" 2>/dev/null && pwd -P) || return 1
      b=$(basename "$t")
      case "$b" in .|..) p=$(cd -P "$d/$b" 2>/dev/null && pwd -P) || return 1;; *) p=${d%/}/$b;; esac
    elif [ -e "$p" ]; then
      if [ -d "$p" ]; then p=$(cd -P "$p" 2>/dev/null && pwd -P) || return 1
      else d=$(cd -P "$(dirname "$p")" 2>/dev/null && pwd -P) || return 1; p=${d%/}/$(basename "$p"); fi
      r=${p%/}$tail
      printf '%s\n' "${r:-/}"
      return 0
    else
      [ "$p" != / ] || return 1
      tail=/$(basename "$p")$tail p=$(dirname "$p")
    fi
  done
}
# $1 lies under (or is) directory $2, compared lowercased
within_ci() { a=$(lower "$1") b=$(lower "$2"); b=${b%/}; [ "$a" = "$b" ] || case "$a" in "$b"/*) true;; *) false;; esac; }

if [ "$who" = router ]; then wt=
else wt=$(cd -P "$1" 2>/dev/null && pwd -P) || { echo "router-file-guard: no worktree $1" >&2; exit 2; }; fi
home=$(cd -P "$2" 2>/dev/null && pwd -P) || home=${2%/}
in=$(cat)
tool=$(printf '%s' "$in" | jq -r '.tool_name // ""') || exit 2
if [ "$who" = router ]; then
  [ "$(printf '%s' "$in" | jq -r '.agent_type // ""')" = router ] || exit 0
  case "$tool" in Read|Grep|Glob) ;; *) exit 0;; esac
fi
# the Keel folder this script is in (a checkout, when its own scripts/ copy is run): it holds the Bash check's jq program
# and the router's scripts, never the project's keys or .router/ (E-APPBUNDLE.W4: those are found through git below)
kf=$(cd "$(dirname "$0")/.." 2>/dev/null && pwd -P) || { echo "router-file-guard: cannot find its folder" >&2; exit 2; }
# The one list of credential paths under the home (E-SANDBOXCLEAN.W1 review: it was written twice): the file tools'
# Read, Grep and Glob and the worker's Bash check read it from here; cargo's two are a worker's only.
cred_rel=".ssh .claude/channels .git-credentials .config/git/credentials .config/gh .netrc"
cargo_rel=".cargo/credentials .cargo/credentials.toml"
# E-SANDBOXCLEAN.W1: the Bash tool. The shell is no longer boxed, so its command text is judged the way the file
# tools' paths are: scripts/router-bash-paths.jq reads the words of the command and says which one, if any, names
# a path this guard keeps from a worker. A path is protected under every spelling it has (as given, and resolved).
if [ "$tool" = Bash ] && [ "$who" = worker ]; then
  cmd=$(printf '%s' "$in" | jq -r '(.tool_input // {}).command // "" | if type == "string" then . else error("not a string") end' 2>/dev/null) || deny "Bash: command is not a string"
  [ -n "$cmd" ] || exit 0
  cwd=$(printf '%s' "$in" | jq -r '.cwd // ""') || exit 2
  [ -n "$cwd" ] || cwd=$wt
  # the jq program is superlinear in a command's length (13 s on 32 KB of repeated ~): a command over 8 KB is refused
  # unread (a long script goes in a file the Write tool makes), and the read itself is cut off at 5 s; either way it fails closed
  [ "$(printf '%s' "$cmd" | wc -c)" -le 8192 ] || deny "Bash: the command is over 8192 bytes, too long to read for a protected path; put the script in a file and run that"
  jqf=$kf/scripts/router-bash-paths.jq
  [ -f "$jqf" ] || { echo "router-file-guard: no $jqf" >&2; exit 2; }
  # the shared git dir, read from the worktree's .git link and its admin dir's commondir (no git is run here)
  gdir=
  if [ -d "$wt/.git" ] && [ ! -L "$wt/.git" ]; then gdir=$(cd -P "$wt/.git" 2>/dev/null && pwd -P)
  elif [ -f "$wt/.git" ] && [ ! -L "$wt/.git" ]; then
    adm=$(sed -n '1s/^gitdir: //p' "$wt/.git")
    case "$adm" in /*) ;; *) adm=;; esac
    [ -z "$adm" ] || gdir=$(cd -P "$adm/$(cat "$adm/commondir" 2>/dev/null)" 2>/dev/null && pwd -P) || gdir=
  fi
  # the router's checkout may be any worktree of the project (E-APPBUNDLE review round 2), so the .router/ of every
  # worktree is protected, the worker's own too (stricter than the file tools' keys rule: no worker or test of its
  # has business in a real .router/), found from the worktree it was given, plus the main checkout of the git dir
  routers=$(git -C "$wt" worktree list --porcelain 2>/dev/null | sed -n 's/^worktree //p')
  case "$gdir" in */.git) routers="$routers$nl${gdir%/.git}";; esac
  [ -n "$routers" ] || { echo "router-file-guard: cannot find the project's checkout (not in a git directory)" >&2; exit 2; }
  prot=$(
    pr() { printf '%s\t%s\n' "$1" "$2"; }
    for raw in "$2" "$home"; do
      for rel in $cred_rel $cargo_rel; do
        pr "${raw%/}/$rel" "${raw%/}/$rel holds a key or token, not a worker's to touch (use the owner's own terminal)"
      done
    done
    # the router's own scripts that write .router/: the Keel folder's, and the copies in every other worktree (the main
    # checkout's run from there writes its .router/); a worker runs its own worktree's copies, which refuse it
    scs="router-app.sh router-inbox.sh router-worker.sh"
    for sc in $scs; do pr "$kf/scripts/$sc" "$kf/scripts/$sc is the router's, not a worker's to run"; done
    oifs=$IFS; IFS=$nl
    for rc in $routers; do
      pr "$rc/.router" "$rc/.router is the router's state and keys, not a worker's to touch (a worker's test or script runs in a temp project)"
      [ "$(cd -P "$rc" 2>/dev/null && pwd -P)" != "$wt" ] || continue
      IFS=$oifs
      for sc in $scs; do pr "$rc/scripts/$sc" "$rc/scripts/$sc is the router's, not a worker's to run"; done
      IFS=$nl
    done
    IFS=$oifs
    for w in "$wt" "$1"; do
      pr "${w%/}/.git" "the worktree's .git link is git's, not a worker's to change"
      pr "${w%/}/.claude/settings.json" "the next session in this worktree loads it (read it with the Read tool)"
      pr "${w%/}/.claude/settings.local.json" "the next session in this worktree loads it (read it with the Read tool)"
    done
  )
  tmp=$(mktemp -d "${TMPDIR:-/tmp}/router-file-guard.XXXXXX") || exit 2
  printf '%s\n' "$prot" | jq -R -s -c --arg cmd "$cmd" --arg cwd "$cwd" --arg home "$2" --arg gitdir "$gdir" \
    '{command: $cmd, cwd: $cwd, home: $home, gitdir: $gitdir, protected: [split("\n")[] | select(. != "") | split("\t") | {path: .[0], why: .[1]}]}' > "$tmp/in" \
    || { rm -rf -- "$tmp"; deny "Bash: the command could not be read"; }
  jq -c -f "$jqf" "$tmp/in" > "$tmp/out" 2>/dev/null &
  jp=$!
  ( sleep 5; kill "$jp" 2>/dev/null ) > /dev/null 2>&1 &
  kp=$!
  if { wait "$jp"; } 2>/dev/null; then ok=1; else ok=; fi
  { kill "$kp"; wait "$kp"; } 2>/dev/null
  res=$(cat "$tmp/out" 2>/dev/null); rm -rf -- "$tmp"
  [ -n "$ok" ] && [ -n "$res" ] || deny "Bash: the command could not be read in time"
  why=$(printf '%s' "$res" | jq -r '.deny // ""') || exit 2
  [ -z "$why" ] || deny "Bash: $why"
  exit 0
fi
case "$tool" in
  Edit|Write|MultiEdit) kind=edit key=file_path;;
  NotebookEdit) kind=edit key=notebook_path;;
  Read) kind=read key=file_path;;
  Grep|Glob) kind=search key=path;;
  *) exit 0;;
esac
p=$(printf '%s' "$in" | jq -r --arg k "$key" '(.tool_input // {})[$k] // "" | if type == "string" then . else error("not a string") end' 2>/dev/null) || deny "$tool: $key is not a string"
case "$p" in *"$nl"*) deny "$tool: the path holds a newline";; esac
if [ "$kind" = search ]; then
  cwd=$(printf '%s' "$in" | jq -r '.cwd // ""') || exit 2
  case "$p" in "") p=$cwd;; /*) ;; *) p=${cwd%/}/$p;; esac
fi
case "$p" in "") deny "$tool: no $key";; /*) ;; *) deny "$tool: $key must be an absolute path ($p)";; esac
while [ "$p" != / ] && [ "${p%/}" != "$p" ]; do p=${p%/}; done
case "/$p/" in */./*|*/../*) deny "$tool: $key holds a . or .. component ($p)";; esac
c=$(canon "$p") || deny "$tool: $p cannot be resolved"

if [ "$kind" = edit ]; then
  case "$c" in "$wt"/*) ;; *) deny "$tool outside the worktree $wt ($p resolves to $c); a worker edits only its own worktree";; esac
  rel=$(lower "${c#"$wt"/}")
  case "$rel" in
    .git|.git/*) deny "$tool of the worktree's .git ($p): git follows it, so a worker may not change it";;
    .claude/settings.json|.claude/settings.local.json) deny "$tool of $p: the next session in this worktree loads it";;
  esac
  if [ -f "$c" ]; then
    links=$(stat -c %h "$c" 2>/dev/null || stat -f %l "$c" 2>/dev/null) || deny "$tool: cannot stat $p"
    [ "$links" -le 1 ] || deny "$tool of $p: it has $links hard links, and an in-place write would reach the others"
  fi
  exit 0
fi
# E-SANDTRIM.W1: no worker reads the router's keys or a credential file; the router reads no key either. The file tools
# keep .router/ itself readable but its keys (a worker reads its brief copy and the router its own state), where the Bash
# check above refuses the whole folder: a shell's command can write it and a test has no business there (deliberate).
# The keys live in the project's checkouts, not in the Keel folder this script is in (E-APPBUNDLE.W4): the main
# checkout's are closed, found through git. A worker finds the checkouts from the worktree it was given (never from its
# working directory: a nested repository it made and moved into would hide them) and closes the .router/keys of every
# worktree but its own, because the router's checkout may be a linked worktree and holds its keys there (E-APPBUNDLE
# review round 2); its own worktree holds none, and closing it would deny a Grep over its own root. The router finds
# the main checkout from its working directory and closes the toplevel's too (its own checkout may be a linked worktree).
if [ "$who" = router ]; then gd=.; else gd=$wt; fi
wts=$(git -C "$gd" worktree list --porcelain 2>/dev/null | sed -n 's/^worktree //p')
ck=; [ "$who" != router ] || ck=$(printf '%s\n' "$wts" | sed -n 1p)
if [ "$who" = router ]; then top=$(git rev-parse --show-toplevel 2>/dev/null) || top=; else top=; fi
[ -n "$wts$top" ] || { echo "router-file-guard: cannot find the project's checkout (not in a git directory)" >&2; exit 2; }
set --
for rel in $cred_rel; do set -- "$@" "$home/$rel"; done
[ -z "$ck" ] || set -- "$@" "$ck/.router/keys"
[ -z "$top" ] || [ "$top" = "$ck" ] || set -- "$@" "$top/.router/keys"
if [ "$who" = worker ]; then
  own=$(canon "$wt") || deny "$tool: the worktree $wt cannot be resolved"
  oifs=$IFS; IFS=$nl
  for w in $wts; do
    [ "$(canon "$w" 2>/dev/null)" = "$own" ] || set -- "$@" "$w/.router/keys"
  done
  IFS=$oifs
fi
[ "$who" = router ] || for rel in $cargo_rel; do set -- "$@" "$home/$rel"; done
for d in "$@"; do
  d=$(canon "$d") || deny "$tool: $d cannot be resolved"
  within_ci "$c" "$d" && deny "$tool of $p: $d is not readable to a $who"
  [ "$kind" = search ] && within_ci "$d" "$c" && deny "$tool over $p: it contains $d, which is not readable to a $who"
done
exit 0
