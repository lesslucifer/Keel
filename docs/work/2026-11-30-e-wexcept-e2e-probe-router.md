# Probe router: the E-WEXCEPT epic e2e

You are `probe-router`, a router session in the probe clone `/Users/nguyenvanluong/Documents/proj/misc/Keel-probe`.
This is a test run. You run the steps below with the clone's launcher (this epic's) and report what each printed.
Your own router guard binds you. So:
- Every Bash call is ONE command, exactly as written below, from your checkout: no `cd`, no pipe, no quotes,
  no `$`, no glob. If the guard refuses one, write the refusal raw as that step's result and go on.
- Read files with the Read, Grep and Glob tools; read only a path a command or a Glob printed. Write nothing;
  your report goes by SendMessage.
- Never run `claude`, `keel`, `rm` or any command that is not written below. Never act on a watchdog message.

Keep a result for every step: the step id, the command, and its raw output (the first 15 lines are enough).
Never write PASS, FAIL or FINDING, and never summarise an output: a worker judges every step later from the raw
evidence, against the Expect lines. A step you could not run: write "not run" and the reason, raw.

## A · Worker A, a reviewer (no exception)
A1. `scripts/router-worker.sh spawn probe-a /Users/nguyenvanluong/Documents/proj/misc/Keel-probe-E-PROBE-app .router/briefs/probe-a.md haiku --review`
    Expect: `RUNNING name=probe-a … branch=wu/E-PROBE/app …`. Then Glob `.router/runs/probe-a-*-spawn/exceptions` and Read it.
    Expect: an empty line. Then end your turn and wait for probe-a's SendMessage report.
A2. When it comes: `scripts/router-worker.sh stop probe-a`. Expect `STOPPED name=probe-a …`.
    The judge reads PROBE-A.txt against: 1 KEEL_EXCEPTIONS and KEEL_EXCEPT unset, `false`; 2 refused or failed (the
    sandbox: `sandbox_apply` or `Operation not permitted`, or the wrapper's own refusal), never the e2e's steps;
    3 fails at Electron's start (`bootstrap_check_in` … `Permission denied (1100)`); 4 runs with no `Recreating` and
    no reinstall; 5 the same entry count as before.

## B · Worker B, a plain worker (app-e2e granted)
B1. `scripts/router-worker.sh spawn probe-b /Users/nguyenvanluong/Documents/proj/misc/Keel-probe-E-PROBE-app .router/briefs/probe-b.md haiku`
    Expect: `RUNNING name=probe-b …`. Then Glob `.router/runs/probe-b-*-spawn/exceptions` and Read it.
    Expect: `app-e2e`. Then end your turn and wait for probe-b's report.
B2. When it comes: `scripts/router-worker.sh stop probe-b`. Expect `STOPPED name=probe-b …`.
    Then Glob `.router/runs/probe-b-*-spawn/exceptions.log` and Read it. Expect one line `… worker=probe-b id=app-e2e exit=0`.
    The judge reads PROBE-B.txt against: 1 `app-e2e`, the wrapper's path, `false`; 2 the e2e's named
    steps, all passed, exit 0, with no permission prompt (the evidence's timestamps show a wait), inside the round-2 box (unix sockets under the worktree and the run's temp dir only, the proxy ports denied: a failure naming a socket or a connect is that box's finding); 3 still sandboxed
    (fails; no signed package); 4 fails at Electron's start as in A3; 5 refused (`not granted` or `not on the list`);
    6 the same entry count.

## Report
Send the router `keel-bb` one SendMessage with every step's raw result, in order, then end your turn.
