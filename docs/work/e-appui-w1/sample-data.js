/* Shared sample data for the E-APPUI.W1 mockups.
 * A plain classic script (no module, no fetch): a page opened from file:// can
 * load it, while it could not fetch a JSON file. Shapes follow item/v2
 * (app/src/shared/contract.ts LiveItem). Nothing here is real: the project,
 * the router, the items, the workers and the log are invented for the mockups.
 */
window.KEEL_SAMPLE = {
  project: { name: "Keel" },
  router: { state: "running", since: "09:12", caughtUp: "09:58" },

  // Roots shown in the left panel: the epics, one notice, Workers, History.
  roots: [
    { code: "E-APPUI", kind: "epic", label: "E-APPUI" },
    { code: "E-SANDTRIM", kind: "epic", label: "E-SANDTRIM" },
    { code: "E-DOCFIX", kind: "epic", label: "E-DOCFIX" },
    { code: "N-NOEPIC", kind: "notice", label: "A notice" },
    { code: "workers", kind: "workers", label: "Workers" },
    { code: "history", kind: "history", label: "History" }
  ],

  items: [
    {
      code: "E-APPUI", type: "epic", parent: null, status: "building", stage: "part 1 of 3",
      name: "E-APPUI — app redesign, as mockups",
      description: [
        "The app grew one screen per epic and reads as many small lists.",
        "This epic draws the redesign before anyone builds it: three rounds of mockups."
      ],
      badges: [{ text: "3 parts", tone: "neutral" }],
      deps: [],
      links: [{ label: "Epic plan", kind: "doc", path: "docs/work/2026-12-03-e-appui-plan.html", tip: "plan" }],
      actions: [{
        id: "open-plan", label: "Open plan", level: "predefined", kind: "open",
        line: "keel open docs/work/2026-12-03-e-appui-plan.html"
      }],
      "needs-user": false
    },
    {
      code: "E-APPUI.W1", type: "wu", parent: "E-APPUI", status: "in-review", stage: "review round 1",
      name: "E-APPUI.W1 — layout variants and in-mockup feedback",
      description: [
        "Three variants of your four-panel screen, plus a way to comment inside them."
      ],
      badges: [{ text: "review", tone: "info" }],
      deps: [],
      links: [{ label: "Result", kind: "doc", path: "docs/work/2026-12-03-e-appui-w1-result.html", tip: "wu result" }],
      actions: [{
        id: "open-result", label: "Open result", level: "predefined", kind: "open",
        line: "keel open docs/work/2026-12-03-e-appui-w1-result.html"
      }],
      "needs-user": false
    },
    {
      code: "E-APPUI.W2", type: "wu", parent: "E-APPUI", status: "planning", stage: "waiting on W1",
      name: "E-APPUI.W2 — skeleton of every screen",
      description: ["One skeleton mockup of the chosen variant: every panel, every kind of item."],
      badges: [{ text: "blocked by W1", tone: "neutral" }],
      deps: ["E-APPUI.W1"],
      links: [],
      actions: [],
      "needs-user": false
    },
    {
      code: "E-APPUI.W3", type: "wu", parent: "E-APPUI", status: "planning", stage: "waiting on W2",
      name: "E-APPUI.W3 — final styled mockup",
      description: ["The skeleton with exact styling, day and night: the epic's output."],
      badges: [{ text: "blocked by W2", tone: "neutral" }],
      deps: ["E-APPUI.W2"],
      links: [],
      actions: [],
      "needs-user": false
    },

    {
      code: "E-SANDTRIM", type: "epic", parent: null, status: "in-review", stage: "2 parts wait on you",
      name: "E-SANDTRIM — trim the sandbox paths",
      description: ["Shorten the paths a worker's sandbox exposes, without widening what it may touch."],
      badges: [{ text: "2 parts wait", tone: "warn" }],
      deps: [],
      links: [{ label: "Epic plan", kind: "doc", path: "docs/work/2026-12-01-e-sandtrim-plan.html", tip: "plan" }],
      actions: [{
        id: "open-plan", label: "Open plan", level: "predefined", kind: "open",
        line: "keel open docs/work/2026-12-01-e-sandtrim-plan.html"
      }],
      "needs-user": true
    },
    {
      code: "E-SANDTRIM.W1", type: "wu", parent: "E-SANDTRIM", status: "merged", stage: "merged into epic",
      name: "E-SANDTRIM.W1 — the path map",
      description: ["One table of the paths a sandbox keeps and the ones it hides."],
      badges: [{ text: "merged", tone: "good" }],
      deps: [],
      links: [],
      actions: [],
      "needs-user": false
    },
    {
      code: "E-SANDTRIM.W2", type: "wu", parent: "E-SANDTRIM", status: "to-sign", stage: "review passed",
      name: "E-SANDTRIM.W2 — apply the map to every worker",
      description: ["Every worker profile reads the map; no profile names a path by hand."],
      badges: [{ text: "waits on you", tone: "warn" }],
      deps: ["E-SANDTRIM.W1"],
      links: [{ label: "Diff", kind: "diff", branch: "wu/E-SANDTRIM/w2-apply", tip: "branch" }],
      actions: [
        {
          id: "sign", label: "Sign off", level: "needs-review",
          line: "keel mr confirm wu E-SANDTRIM.W2 --as vuluu"
        },
        {
          id: "merge", label: "Merge", level: "normal",
          line: "git merge --no-ff wu/E-SANDTRIM/w2-apply"
        }
      ],
      "needs-user": true
    },
    {
      code: "E-SANDTRIM.W3", type: "wu", parent: "E-SANDTRIM", status: "building", stage: "gate failed",
      name: "E-SANDTRIM.W3 — the worker's own view of its paths",
      description: ["A worker lists the paths it may use, from the map in W1."],
      badges: [{ text: "gate failed", tone: "bad" }],
      deps: ["E-SANDTRIM.W1"],
      links: [],
      actions: [
        {
          id: "stop", label: "Stop", level: "normal",
          line: "keel worker stop Keel-SAND-trim"
        }
      ],
      "needs-user": false
    },

    {
      code: "E-DOCFIX", type: "epic", parent: null, status: "building", stage: "one step",
      name: "E-DOCFIX — broken links in the docs",
      description: ["No work units: one remarkable change, so one step carries it."],
      badges: [{ text: "no work units", tone: "neutral" }],
      deps: [],
      links: [],
      actions: [],
      "needs-user": false
    },
    {
      code: "E-DOCFIX.S1", type: "step", parent: "E-DOCFIX", status: "building", stage: "3 commits",
      name: "E-DOCFIX.S1 — rewrite the links",
      description: ["One step for a multi-commit change: the links, the anchors, then the redirects."],
      badges: [{ text: "3 commits", tone: "info" }],
      deps: [],
      links: [],
      actions: [
        {
          id: "commit", label: "Commit", level: "normal",
          line: "git commit -m \"docs: rewrite the broken links\""
        }
      ],
      "needs-user": false
    },

    {
      code: "N-NOEPIC", type: "notice", parent: null, status: "waiting", stage: "router note",
      name: "No epic for this work",
      description: ["The router found work with no epic: name an epic, or start a new one."],
      badges: [{ text: "waits on you", tone: "warn" }],
      deps: [],
      links: [],
      actions: [{
        id: "answer", label: "Answer", level: "predefined", kind: "answer",
        line: "keel answer --prompt \"Which epic takes this work?\""
      }],
      "needs-user": true
    }
  ],

  workers: [
    {
      id: "Keel-W1-builder", name: "Keel-W1-builder", profile: "default", model: "opus",
      state: "busy", item: "E-APPUI.W1", since: "09:41",
      activity: "Running the mockup check"
    },
    {
      id: "Keel-SAND-trim", name: "Keel-SAND-trim", profile: "opengo", model: "deepseek-v4.1-flash",
      state: "busy", item: "E-SANDTRIM.W3", since: "09:55",
      activity: "Fixing the gate failure"
    },
    {
      id: "Keel-docfix", name: "Keel-docfix", profile: "sonnet", model: "sonnet",
      state: "waiting", item: "E-DOCFIX.S1", since: "10:02",
      activity: "Waiting on a permission",
      permission: "Bash: rm -rf build"
    }
  ],

  history: [
    { n: 12, at: "10:03", kind: "message", type: "message", item: "N-NOEPIC", title: "Router: no epic for this work", detail: "A notice waits on you." },
    { n: 11, at: "10:02", kind: "item", type: "notice", item: "N-NOEPIC", title: "A notice put", detail: "Waiting on you." },
    { n: 10, at: "09:58", kind: "message", type: "message", item: "E-APPUI.W1", title: "You wrote: keep the terminal docked", detail: "Kept on the work unit." },
    { n: 9, at: "09:55", kind: "item", type: "wu", item: "E-SANDTRIM.W3", title: "E-SANDTRIM.W3 put", detail: "Work unit, building." },
    { n: 8, at: "09:52", kind: "press", type: "press", item: "E-SANDTRIM.W2", title: "You pressed Sign off", detail: "The unit waits on the review." },
    { n: 7, at: "09:47", kind: "item", type: "wu", item: "E-SANDTRIM.W2", title: "E-SANDTRIM.W2 put", detail: "Work unit, to-sign." },
    { n: 6, at: "09:42", kind: "message", type: "message", item: "E-APPUI", title: "You wrote: three variants first", detail: "Kept on the epic." },
    { n: 5, at: "09:40", kind: "press", type: "press", item: "E-APPUI.W1", title: "You pressed Open result", detail: "The result page opened." },
    { n: 4, at: "09:31", kind: "item", type: "wu", item: "E-APPUI.W1", title: "E-APPUI.W1 put", detail: "Work unit, in-review." },
    { n: 3, at: "09:22", kind: "item", type: "wu", item: "E-APPUI.W2", title: "E-APPUI.W2 put", detail: "Work unit, planning." },
    { n: 2, at: "09:20", kind: "item", type: "epic", item: "E-APPUI", title: "E-APPUI put", detail: "Epic, building." },
    { n: 1, at: "09:12", kind: "router", type: "router", item: null, title: "Router started", detail: "Project Keel." }
  ],

  terminal: [
    "$ keel check",
    "rust  cargo test             ok   24.1s",
    "app   node --test            ok   41.7s",
    "$ node docs/work/e-appui-w1/check.mjs",
    "proof 1  index.html          ok",
    "proof 1  v1-grid.html        ok",
    "proof 1  v2-board.html       ok",
    "proof 1  v3-rows.html        ok",
    "proof 2  feedback round trip ok",
    "proof 3  image read          ok",
    "$ _"
  ]
};
