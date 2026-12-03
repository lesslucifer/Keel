#!/bin/sh
# B54: run a command with every core busy, N times, and count the passes. A test that fails only on a
# busy machine fails here; the product's time bounds are tested at their real values, the test-side hang
# guards (tests/suite/router/mod.rs BOUND, app/test/support/fs.ts bounded) are the only ones that grew.
#   tests/under-load.sh <runs> -- <command...>
# Prints one "run <i>/<runs>: pass|fail" line per run and "under load: <p>/<runs> passed"; exits 0 only
# when every run passed. Its 2 x hw.ncpu busy loops start before the first run and are killed on any exit.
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
pids=
i=0
while [ "$i" -lt $((2 * n)) ]; do
  sh -c 'while :; do :; done' &
  pids="$pids $!"
  i=$((i + 1))
done
cleanup() {
  for p in $pids; do kill "$p" 2>/dev/null || :; done
  pids=
}
trap cleanup EXIT
trap 'exit 130' INT TERM HUP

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
