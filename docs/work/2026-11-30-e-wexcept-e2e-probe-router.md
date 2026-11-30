# Probe router: the E-WEXCEPT epic e2e

> Superseded (owner ruling 2026-11-30, option B): app-e2e is off the list, so B's grant and B.2 no longer apply.
> Kept as the record of probe runs 1-4; the follow-up is backlog R74.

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
    The finish step prints a VERDICT line per expectation from PROBE-A.txt; a worker checks them against the
    evidence: 1 KEEL_EXCEPTIONS and KEEL_EXCEPT unset, `false`; 2 refused (the wrapper's `not granted` or `no exception token in this session`, or the
    sandbox: `sandbox_apply` or `Operation not permitted`), never the e2e's steps; 3 fails at Electron's start in
    Claude's own sandbox (`Process failed to launch`); 4 runs with no `Recreating` and no reinstall; 5 the same
    entry count as before (the step's path is absolute, so a shell left in app/ cannot miss it).

## B · Worker B, a plain worker (app-e2e granted)
B1. `scripts/router-worker.sh spawn probe-b /Users/nguyenvanluong/Documents/proj/misc/Keel-probe-E-PROBE-app .router/briefs/probe-b.md haiku`
    Expect: `RUNNING name=probe-b …`. Then Glob `.router/runs/probe-b-*-spawn/exceptions` and Read it.
    Expect: `app-e2e`. Then end your turn and wait for probe-b's report.
B2. When it comes: `scripts/router-worker.sh stop probe-b`. Expect `STOPPED name=probe-b …`.
    Then Glob `.router/runs/probe-b-*-spawn/exceptions.log` and Read it. Expect one line `… worker=probe-b id=app-e2e exit=0`.
    The finish step prints a VERDICT line per expectation from PROBE-B.txt and that log: 1 `app-e2e`, the
    wrapper's path, `false` (KEEL_EXCEPT and pnpm's `false` do not reach a worker session: known, backlog R73,
    so only `app-e2e` is checked); 2 since W2, W3 and W4 (W4: the boxed git reads no global or system config, and the applist world is sealed like sign-world; W3: Xcode's own git first on the box's PATH, xcrun_db in the
    run's temp dir, so no `xcrun_db` cache error, test 1 sees a git checkout and test 2's footer shows a build id) (LaunchServices allowed in the box, the run's temp dir under /private/tmp
    and used as MAC_CHROMIUM_TMPDIR, `--no-sandbox` for Electron when KEEL_BOXED=1): the e2e's named steps, all
    passed, `N passed` and no `failed`, exit 0, with no permission prompt (the evidence's timestamps show a wait),
    inside the round-2 box (unix sockets under the worktree and the run's temp dir only, the proxy ports denied:
    a failure naming a socket or a connect is that box's finding); 3 still sandboxed (fails; no signed package);
    4 fails at Electron's start as in A3 (outside the box nothing changed); 5 refused (`not granted` or `not on
    the list`); 6 the same entry count.

## Report
Send the router `keel-bb` one SendMessage with every step's raw result, in order, then end your turn.
