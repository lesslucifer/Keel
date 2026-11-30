#!/bin/sh
# A worker's sandbox exception (E-WEXCEPT.W1, DEC-88): run one command the owner listed, outside Claude
# Code's sandbox, inside Keel's own seatbelt box.
#   <router checkout>/scripts/router-except.sh <id>     run entry <id> (by absolute path, from the worker's worktree)
#   router-except.sh list                              the list at this checkout's HEAD, one line per entry:
#                                                      id, worktrees, box, dir, command (tab-separated)
#   router-except.sh profile <box> <worktree> <tmp> <pnpm home> [<port>...]   the box's seatbelt profile
#                                                      (the ports: loopback ports the box may not reach)
# The list is .keel/worker-exceptions.toml as committed at this checkout's HEAD (rule-bearing: a new entry is
# the owner's keel mr commit), so no branch and no uncommitted edit widens it. The launcher grants a worker
# (never a reviewer) the exact string "<this file> <id>" for each entry of its worktree's kind, in the
# session's sandbox excludedCommands and --allowedTools; any other shape of the call stays in the sandbox,
# where this script can neither start a nested box nor write the run log. This file lives in the router's
# checkout, which no worker may write.
# A run: the caller's worktree is the registered worktree holding pwd -P - never the router's or the main
# checkout, its .git linking to this repository as git made it - and its newest worker run (a run dir of the
# launcher) must have been granted <id>, and the session's token must match the run's. The entry's command
# runs in its dir in a fixed environment (env -i), under sandbox-exec -p with the box's profile (keel: writes
# only the worktree, a private temp dir and the worker's pnpm home; loopback only, minus every port listening
# at the run's start (Claude Code's filtering proxies among them); unix sockets only under the worktree and the
# private temp dir; no credential reads, no LaunchServices, keychain or pasteboard; keel-net: outbound too;
# none: no box), and one line (time, worker, id, exit) goes to the run's exceptions.log. The exit is the
# command's. The private temp dir is made here, owner-only, under /private/tmp (which no worker's sandbox
# writes; the per-user temp folder's path is too long for Chromium's singleton socket), and is TMPDIR and
# MAC_CHROMIUM_TMPDIR (where Chromium makes that socket's dir); it is removed after a run that exits 0 and kept (its path printed) after
# a failure. A pinned file is compared before the run; the compare cannot hold against a worker that swaps the
# file after it (review round 2), so a pin guards against a stale or accidental edit only, and no entry may
# hand a pinned file's meaning to a tool outside the box: the box is the boundary.
# Test seams: files .router/sandbox-exec, .router/xcode-select, .router/lsof, .router/except-path and .router/except-tmp in this
# checkout name another sandbox-exec, xcode-select, PATH and temp base. They are safe in production: .router/ is the router's, and no
# worker's sandbox writes this checkout; an env switch would add nothing, since a worker sets its own env.
set -eu
for v in $(env | sed -n 's/^\(GIT_[A-Za-z0-9_]*\)=.*/\1/p'); do unset "$v"; done
die() { echo "router-except: $*" >&2; exit 2; }
ROOT=$(cd "$(dirname "$0")/.." && pwd -P)
LIST=.keel/worker-exceptions.toml
id_re='^[a-z][a-z0-9-]\{0,40\}$'

# The reader: comments and blank lines; one [id] header per entry; in it exactly the six keys, each
# key = "value" once (and an optional pin: the files that must equal this checkout's HEAD), a value holding no double quote, backslash or control character, a command no quote at all. Any other line refuses the list.
read_list() {
  git -C "$ROOT" cat-file -e "HEAD:$LIST" 2>/dev/null || return 0
  git -C "$ROOT" show "HEAD:$LIST" | awk -v F="$LIST" '
    function bad(w) { printf "router-except: %s line %d: %s\n", F, NR, w > "/dev/stderr"; err = 1; exit 2 }
    function done_entry(  k) {
      if (id == "") return
      for (k in need) if (!(k in v)) bad("entry " id ": missing key " k)
      if (v["box"] !~ /^(keel|keel-net|none)$/) bad("entry " id ": box must be keel, keel-net or none")
      if (v["worktrees"] != "app") bad("entry " id ": worktrees must be app")
      if (v["dir"] != "." && (v["dir"] !~ /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/ || v["dir"] ~ /(^|\/)\.\.?(\/|$)/)) bad("entry " id ": dir must be a relative path inside the worktree")
      n = split(v["pin"], pp, " ")
      for (i = 1; i <= n; i++) if (pp[i] !~ /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/ || pp[i] ~ /(^|\/)\.\.?(\/|$)/) bad("entry " id ": pin holds relative paths inside the worktree, space-separated")
      out = out id "\t" v["worktrees"] "\t" v["box"] "\t" v["dir"] "\t" v["command"] "\t" v["pin"] "\n"
      delete v
    }
    BEGIN { split("command dir worktrees box why risk", ks, " "); for (i in ks) need[ks[i]] = 1 }
    /^[ \t]*(#.*)?$/ { next }
    /^\[[a-z][a-z0-9-]*\]$/ {
      done_entry()
      id = substr($0, 2, length($0) - 2)
      if (length(id) > 41) bad("an id is at most 41 characters")
      if (id == "list" || id == "profile") bad("the id " id " is reserved")
      if (id in seen) bad("duplicate id " id)
      seen[id] = 1; next
    }
    /^[a-z]+ = "[^"\\\001-\037]*"$/ {
      k = $1
      if (id == "") bad("key " k " outside an entry")
      if (!(k in need) && k != "pin") bad("unknown key " k)
      if (k in v) bad("duplicate key " k)
      if (k == "command" && index($0, "\047") > 0) bad("a command holds no quote")
      v[k] = substr($0, length(k) + 5, length($0) - length(k) - 5); next
    }
    { bad("not a [id] header or a key = \"value\" line") }
    END { if (err) exit 2; done_entry(); printf "%s", out }'
}

# The box's profile. Seatbelt applies the last matching rule, so the denies come last.
profile() {
  [ $# -ge 4 ] || die "profile <box> <worktree> <tmp> <pnpm home> [<port>...]"
  b=$1 w=$2 t=$3 ph=$4; shift 4
  for p in "$w" "$t" "$ph" "$HOME"; do case "$p" in *[\"\\]*|*"
"*) die "a path holds a quote, a backslash or a newline: $p";; esac; done
  for p in "$@"; do expr "x$p" : 'x[0-9]\{1,5\}$' > /dev/null || die "a port is a number: $p"; done
  case "$b" in keel|keel-net) ;; *) die "box $b has no profile";; esac
  phw=; [ -z "$ph" ] || phw=" (subpath \"$ph\")"
  cat <<EOF
(version 1)
(deny default)
(import "system.sb")
(allow process-fork process-exec* process-info* signal sysctl-read)
(allow file-read*)
(allow file-ioctl pseudo-tty)
(allow mach-lookup mach-register)
(allow ipc-posix* iokit-open iokit-get-properties user-preference-read)
(allow network* (local ip "localhost:*"))
(allow network* (remote ip "localhost:*"))
(allow network* (local unix-socket (subpath "$w")) (local unix-socket (subpath "$t")) (remote unix-socket (subpath "$w")) (remote unix-socket (subpath "$t")))
EOF
  [ "$b" != keel-net ] || echo '(allow network-outbound (remote ip "*:*"))'
  cat <<EOF
(allow file-write* (subpath "$w") (subpath "$t")$phw (literal "/dev/null") (literal "/dev/ptmx") (regex #"^/dev/ttys[0-9]+\$") (literal "/dev/tty"))
(deny file-write* (literal "$w/.git") (subpath "$w/.claude"))
(deny file-read* (subpath "$HOME/.ssh") (subpath "$HOME/.claude") (literal "$HOME/.claude.json") (subpath "$HOME/.config") (subpath "$HOME/.gnupg") (subpath "$HOME/.aws") (subpath "$HOME/.docker") (subpath "$HOME/.kube") (literal "$HOME/.netrc") (literal "$HOME/.git-credentials") (literal "$HOME/.gitconfig") (literal "$HOME/.npmrc") (literal "$HOME/.pypirc") (literal "$HOME/.cargo/credentials") (literal "$HOME/.cargo/credentials.toml") (subpath "$HOME/Library/Keychains") (subpath "$HOME/Library/Cookies") (subpath "$HOME/Library/Application Support"))
(deny mach-lookup (global-name-regex #"^com\.apple\.lsd\.") (global-name "com.apple.coreservices.appleevents") (global-name "com.apple.SecurityServer") (global-name "com.apple.securityd.xpc") (global-name-regex #"^com\.apple\.(security|secd|trustd)") (global-name "com.apple.pasteboard.1") (global-name "com.apple.pboard"))
EOF
  if [ $# -gt 0 ]; then
    printf '(deny network-outbound'; for p in "$@"; do printf ' (remote ip "localhost:%s")' "$p"; done; printf ')\n'
  fi
}

case "${1:-}" in
  list) [ $# -eq 1 ] || die "list takes no argument"; read_list; exit 0;;
  profile) shift; profile "$@"; exit 0;;
esac
[ $# -eq 1 ] && expr "x$1" : "x${id_re#^}" > /dev/null || die "usage: $0 <id> (one listed id, nothing else)"
id=$1

# the caller's worktree: the longest registered worktree path holding pwd -P
here=$(pwd -P)
wts=$(git -C "$ROOT" worktree list --porcelain | sed -n 's/^worktree //p')
main=$(printf '%s\n' "$wts" | sed -n 1p)
wt=
while IFS= read -r w; do
  case "$here/" in "$w"/*) [ ${#w} -le ${#wt} ] || wt=$w;; esac
done <<EOF
$wts
EOF
[ -n "$wt" ] || die "$here is in no registered worktree of this repository"
[ "$wt" != "$ROOT" ] && [ "$wt" != "$main" ] || die "an exception never runs in the router or main checkout ($wt)"
# the link as git made it (the launcher's linked_ok): checked before anything reads the worktree's files
gd=$(cd "$(git -C "$ROOT" rev-parse --path-format=absolute --git-common-dir)" 2>/dev/null && pwd -P) || die "cannot resolve this repository's git dir"
# the same checks as router-worker.sh's linked_ok, in the same order (review round 1, I3)
linked_ok() {
  [ -f "$1/.git" ] && [ ! -L "$1/.git" ] || return 1
  lk_l=$(cat "$1/.git") || return 1
  lk_n=${lk_l#"gitdir: $gd/worktrees/"}
  [ "$lk_n" != "$lk_l" ] && [ "$lk_n" != . ] && [ "$lk_n" != .. ] && expr "x$lk_n" : 'x[A-Za-z0-9._-]\{1,\}$' > /dev/null || return 1
  lk_a=$gd/worktrees/$lk_n
  [ -d "$lk_a" ] && [ ! -L "$lk_a" ] && [ "$(cat "$lk_a/commondir" 2>/dev/null)" = ../.. ] || return 1
  lk_g=$(cat "$lk_a/gitdir" 2>/dev/null) && [ "$(basename "$lk_g")" = .git ] || return 1
  [ "$(cd -P "$(dirname "$lk_g")" 2>/dev/null && pwd -P)" = "$(cd -P "$1" 2>/dev/null && pwd -P)" ] || return 1
}
linked_ok "$wt" || die "$wt/.git does not link to this repository as git made it"
lk_n=${lk_l#"gitdir: $gd/worktrees/"}
[ "$lk_n" != "$lk_l" ] && expr "x$lk_n" : 'x[A-Za-z0-9._-]\{1,\}$' > /dev/null && [ "$lk_n" != . ] && [ "$lk_n" != .. ] \
  && [ "$(cat "$gd/worktrees/$lk_n/commondir" 2>/dev/null)" = ../.. ] \
  && [ "$(cd -P "$(dirname "$(cat "$gd/worktrees/$lk_n/gitdir" 2>/dev/null)")" 2>/dev/null && pwd -P)" = "$wt" ] \
  || die "$wt/.git does not link to this repository as git made it"

# the worktree's newest worker run (launcher run dirs are <name>-<YYYYmmddHHMMSS>-<pid>-<spawn|resume>)
run=$(for d in "$ROOT"/.router/runs/*/; do
  d=${d%/}; [ -f "$d/session" ] && [ ! -L "$d" ] && [ "$(cat "$d/worktree" 2>/dev/null)" = "$wt" ] || continue
  ts=$(printf '%s\n' "${d##*/}" | sed -n -e 's/.*-\([0-9]\{14\}\)-[0-9]*-spawn$/\1/p' -e 's/.*-\([0-9]\{14\}\)-[0-9]*-resume$/\1/p')
  [ -z "$ts" ] || printf '%s %s\n' "$ts" "$d"
done | sort | tail -1 | cut -d' ' -f2-)
[ -n "$run" ] || die "no worker run in $wt: the launcher grants exceptions at spawn and resume"
case " $(cat "$run/exceptions" 2>/dev/null) " in *" $id "*) ;; *) die "$id is not granted to this worker's run ($run): it is granted at spawn or resume once its entry is on the list at main";; esac

# the grant is bound to its run: the session's token (set by the launcher in its env) must hash to the run's
tok=${KEEL_EXCEPT_TOKEN:-}
expr "x$tok" : 'x[0-9a-f]\{32\}$' > /dev/null || die "no exception token in this session (KEEL_EXCEPT_TOKEN): run it from the granted worker's own session"
[ "$(printf '%s' "$tok" | shasum -a 256 | cut -d' ' -f1)" = "$(cat "$run/token.sha256" 2>/dev/null)" ] || die "this session's token is not the run's in $wt: an exception runs only in its own worker's worktree"
list=$(read_list) || die "the list at HEAD of $ROOT cannot be read"
entry=$(printf '%s\n' "$list" | awk -F '\t' -v i="$id" '$1 == i')
[ -n "$entry" ] || die "$id is not on the list at HEAD of $ROOT"
IFS=$(printf '\t') read -r _ kind box dir cmd pin <<EOF
$entry
EOF
if [ "$kind" = app ]; then
  [ -d "$wt/app" ] && [ ! -L "$wt/app" ] && [ "$(cd -P "$wt/app" && pwd -P)" = "$wt/app" ] || die "$wt has no real app directory"
  [ -d "$wt/app/node_modules" ] && [ ! -L "$wt/app/node_modules" ] || die "no app install in $wt/app: the owner runs the install (no worker exception installs)"
fi
d_abs=$wt; [ "$dir" = . ] || d_abs=$wt/$dir
cd "$d_abs" 2>/dev/null && [ "$(pwd -P)" = "$d_abs" ] || die "the entry's dir $dir is not a real directory inside $wt"

# pinned inputs: each must equal this checkout's HEAD (absent there: absent here), so the command is the one approved
for f in $pin; do
  if git -C "$ROOT" cat-file -e "HEAD:$f" 2>/dev/null; then
    [ -f "$wt/$f" ] && [ ! -L "$wt/$f" ] && git -C "$ROOT" show "HEAD:$f" | cmp -s - "$wt/$f" || die "$f differs from HEAD of $ROOT: the exception runs only on the approved $f"
  else
    [ ! -e "$wt/$f" ] && [ ! -L "$wt/$f" ] || die "$f exists but not at HEAD of $ROOT: the exception runs only without it"
  fi
done
# a fixed environment: nothing of the caller's reaches the command (PATH, NODE_OPTIONS, npm/pnpm config, TMPDIR)
tb=/private/tmp
[ ! -f "$ROOT/.router/except-tmp" ] || tb=$(cat "$ROOT/.router/except-tmp")
[ -n "$tb" ] || die "no user temp folder"
tmp=$(umask 077 && mktemp -d "${tb%/}/keel-ex.XXXXXX") && tmp=$(cd -P "$tmp" && pwd -P) && chmod 700 "$tmp" || die "cannot make a private temp dir under $tb"
path=$HOME/Library/pnpm:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin
# W3: /usr/bin/git is the xcrun shim, which the box breaks (its cache dir is the per-user temp folder and its
# fallback is xcodebuild); so the developer dir's own git leads, resolved here outside the box, and xcrun_db below
# keeps the shim's cache in the run's temp dir for any tool the PATH still reaches through /usr/bin
xs=/usr/bin/xcode-select
[ ! -f "$ROOT/.router/xcode-select" ] || xs=$(cat "$ROOT/.router/xcode-select")
# under env -i: xcode-select honours DEVELOPER_DIR, and nothing of the caller's reaches the command (review round 1);
# a dir holding ':' or a newline would split the PATH, so it is ignored
dev=$(env -i PATH=/usr/bin:/bin "$xs" -p 2>/dev/null) || dev=
case "$dev" in *:*|*"
"*) ;; /*) path=${dev%/}/usr/bin:$path;; esac
[ ! -f "$ROOT/.router/except-path" ] || path=$(cat "$ROOT/.router/except-path")
ph=$(cat "$run/pnpm-home" 2>/dev/null) || ph=
# W4: the box denies reads of ~/.gitconfig and ~/.config, and git dies on a denied read that is not ENOENT; so git
# reads no global or system config, and XDG_CONFIG_HOME (git's ignore and attributes, any XDG reader) is the run's
set -- env -i "HOME=$HOME" "PATH=$path" "TMPDIR=$tmp/" "MAC_CHROMIUM_TMPDIR=$tmp" "xcrun_db=$tmp/xcrun_db" \
  GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 "XDG_CONFIG_HOME=$tmp/xdg" "USER=${USER:-}" "LANG=en_US.UTF-8" pnpm_config_verify_deps_before_run=false
[ -z "$ph" ] || set -- "$@" "pnpm_config_store_dir=$ph/store"
rc=0
if [ "$box" = none ]; then
  "$@" /bin/sh -c "$cmd" || rc=$?
else
  sbx=/usr/bin/sandbox-exec
  [ ! -f "$ROOT/.router/sandbox-exec" ] || sbx=$(cat "$ROOT/.router/sandbox-exec")
  # every TCP port listening now (Claude Code's filtering proxies, other sessions' servers) is out of the box's reach
  # fail closed (review round 1, I1): with no port named the loopback allow reaches every listener, so a scan
  # that is missing, fails or names no port (a worker always has its proxy listening) refuses the run
  lsof=/usr/sbin/lsof
  [ ! -f "$ROOT/.router/lsof" ] || lsof=$(cat "$ROOT/.router/lsof")
  scan=$("$lsof" -nP -iTCP -sTCP:LISTEN -Fn 2>/dev/null) || die "cannot list the listening ports ($lsof failed): the box would reach every local listener"
  ports=$(printf '%s\n' "$scan" | sed -n 's/^n.*:\([0-9][0-9]*\)$/\1/p' | sort -un | tr '\n' ' ')
  [ -n "$ports" ] || die "cannot list the listening ports ($lsof named none): the box would reach every local listener"
  # the profile goes inline: no file a worker could swap between its writing and its reading
  # shellcheck disable=SC2086
  prof=$(profile "$box" "$wt" "$tmp" "$ph" $ports)
  "$@" KEEL_BOXED=1 "$sbx" -p "$prof" /bin/sh -c "$cmd" || rc=$?
fi
if [ "$rc" = 0 ]; then rm -rf -- "$tmp"; else echo "router-except: the run's temp dir is kept: $tmp" >&2; fi
printf '%s worker=%s id=%s exit=%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$(cat "$run/name" 2>/dev/null)" "$id" "$rc" >> "$run/exceptions.log" || echo "router-except: could not write $run/exceptions.log" >&2
exit "$rc"
