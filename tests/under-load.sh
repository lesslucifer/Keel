#!/bin/sh
# B54: run a command with every core busy, N times, and count the passes. A test that fails only on a
# busy machine fails here; the product's time bounds are tested at their real values, the test-side hang
# guards (tests/suite/router/mod.rs BOUND, app/test/support/fs.ts bounded) are the only ones that grew.
#   tests/under-load.sh <runs> -- <command...>
# Prints one "run <i>/<runs>: pass|fail" line per run and "under load: <p>/<runs> passed"; exits 0 only
# when every run passed. Its 2 x hw.ncpu busy loops start, each saying "up" in a folder of its own,
# before the first run; nothing runs if fewer loops come up than the count asks for. They are killed on
# any exit a trap can see, and each also leaves as soon as its parent (this script) is gone, so a SIGKILL
# of this script - which runs no trap - frees every core by itself.
set -u
usage() { echo "usage: under-load.sh <runs> -- <command...>" >&2; exit 2; }
[ $# -ge 3 ] || usage
runs=$1
case $runs in ''|*[!0-9]*) usage;; esac
[ "$runs" -gt 0 ] || usage
shift
[ "$1" = -- ] || usage
shift

# B54: the load level is this machine's cores, two loops each. sysctl first; getconf where a sandbox
# refuses sysctl-read (it prints the same count). No count, no run: an unloaded "under load" would pass
# tests it never loaded, so this fails loudly instead.
n=$(sysctl -n hw.ncpu 2>/dev/null) || n=
[ -n "$n" ] || n=$(getconf _NPROCESSORS_ONLN 2>/dev/null) || n=
case $n in ''|*[!0-9]*|0)
  echo "under-load: cannot read the CPU count (sysctl -n hw.ncpu): no test was run" >&2
  exit 2;;
esac
# B54: where the loops record that they are up, and that they are down once this script is gone. A folder
# of our own, removed on exit; UNDER_LOAD_DIR names one instead (a test watches it, as KEEL_LAUNCHER_BOUND
# lets a test move the launcher's bound).
own=
if [ -n "${UNDER_LOAD_DIR:-}" ]; then
  d=$UNDER_LOAD_DIR
else
  d=$(mktemp -d "${TMPDIR:-/tmp}/under-load.XXXXXX") || { echo "under-load: no folder for the load's tokens: no test was run" >&2; exit 2; }
  own=$d
fi
want=$((2 * n))
pids=
cleanup() {
  for p in $pids; do kill "$p" 2>/dev/null || :; done
  pids=
  [ -z "$own" ] || rm -rf -- "$own"
}
trap cleanup EXIT
trap 'exit 130' INT TERM HUP

j=0
while [ "$j" -lt "$want" ]; do
  # $PPID is this script's pid, read once: after a SIGKILL of this script the loop is reparented, but
  # the pid it holds is the dead one, so kill -0 fails and the loop ends without any trap.
  sh -c 'p=$PPID; echo up > "$1"; while kill -0 "$p" 2>/dev/null; do :; done; echo down > "$2"' sh "$d/up.$j" "$d/down.$j" &
  pids="$pids $!"
  j=$((j + 1))
done
# B54: the load must really be up before anything runs. A machine that cannot start the loops (no shell
# on PATH, no memory) must stop here, not run the command unloaded and count it as a pass.
started=0
w=0
while [ "$started" -lt "$want" ]; do
  started=0
  for f in "$d"/up.*; do [ -e "$f" ] && started=$((started + 1)); done
  [ "$started" -ge "$want" ] && break
  w=$((w + 1))
  [ "$w" -le 50 ] || break
  sleep 0.2 2>/dev/null || sleep 1 2>/dev/null || break
done
if [ "$started" -lt "$want" ]; then
  echo "under-load: the load did not start ($started of $want loops are up): no test was run" >&2
  exit 2
fi

passed=0
i=1
while [ "$i" -le "$runs" ]; do
  if "$@"; then
    echo "run $i/$runs: pass"
    passed=$((passed + 1))
  else
    echo "run $i/$runs: fail"
  fi
  i=$((i + 1))
done
echo "under load: $passed/$runs passed"
[ "$passed" -eq "$runs" ]
