/* Shared sample data for the E-APPUI.W3 final mockup: E-APPUI.W2's file,
 * copied unchanged in substance (W2's file stays as the skeleton's record),
 * plus the badge map the finished look draws (the plan's details.badges).
 * A plain classic script (no module, no fetch): a page opened from file:// can
 * load it. Shapes follow item/v2 (app/src/shared/contract.ts LiveItem), extended
 * for the screen the owner changed on 2026-12-04. Nothing here is real: the
 * project, the router, the items, the workers and the log are invented.
 *
 * It also holds the exact section ids the page draws, kind by kind, so the
 * static check compares every card, tile and popup to one list, and the plan's
 * details.section-ids names the same ids.
 */
window.KEEL_W3 = (function () {
  "use strict";

  var SECTIONS = {
    "card-epic": ["identity", "name", "parts", "waits"],
    "card-notice": ["identity", "headline", "why", "answer"],
    tile: ["identity", "name", "description", "checks", "worker", "links", "actions"],
    epic: ["header", "actions", "links", "about", "workers", "folded"],
    wu: ["header", "actions", "links", "about", "workers", "folded"],
    step: ["header", "actions", "links", "about", "workers", "folded"],
    notice: ["header", "about", "link", "answer"],
    project: ["header", "tools", "alert", "counts", "changed"]
  };

  var SECTION_LABELS = {
    identity: "kind, code, status",
    name: "name",
    parts: "its parts",
    waits: "waits, workers",
    headline: "the router's headline",
    why: "one line of why",
    answer: "answer right here",
    description: "one line: what it is",
    checks: "checks: gate, tests, review",
    worker: "who works on it",
    links: "links",
    actions: "its buttons",
    header: "type, code, name, status",
    about: "what it is",
    workers: "who works on it",
    folded: "history and related, folded",
    link: "its link",
    tools: "tool paths",
    alert: "the test alert",
    counts: "counts",
    changed: "last change seen"
  };

  /* The plan's details.badges.map: a status is a word on a pill whose fill
   * repeats it. The tone picks the fill; the word is what the check reads. */
  var BADGES = {
    planning: { word: "planning", tone: "outline" },
    building: { word: "building", tone: "set" },
    "in-review": { word: "in review", tone: "set" },
    "to-sign": { word: "to sign", tone: "warn" },
    "waits-on-you": { word: "1 waits on you", tone: "warn" },
    merged: { word: "merged", tone: "found" },
    "gate-failed": { word: "gate failed", tone: "missing" },
    conflict: { word: "conflict", tone: "missing" },
    gone: { word: "gone at 08:40", tone: "faded" },
    question: { word: "Question", tone: "warn" },
    told: { word: "Merged", tone: "outline" },
    "router-chip": { word: "Not running", tone: "outline" },
    worker: { word: "busy", tone: "set" },
    "care-level": { word: "types the line", tone: "outline" }
  };

  var KINDS = ["epic", "wu", "step", "notice", "router-chip", "project", "terminal"];
  var POPUP_KINDS = ["epic", "wu", "step", "notice", "project"];
  var STATES = [
    "no-project", "router-off", "router-not-heard", "empty-epic", "loading",
    "read-error", "run-in-progress", "run-failed", "gone-item"
  ];

  var STATE_INFO = {
    "no-project": {
      title: "No project",
      words: "No project is open. Add a project from the left to begin."
    },
    "router-off": {
      title: "Router off",
      words: "The router is not running. Items the router told are hidden; what git shows stays."
    },
    "router-not-heard": {
      title: "Router not heard",
      words: "The router is not heard since 09:58. Live states are grey and Attach is off."
    },
    "empty-epic": {
      title: "An epic with no parts",
      words: "E-DOCFIX has no parts yet: its root node and a line."
    },
    loading: {
      title: "Loading",
      words: "Reading the project for the first time…"
    },
    "read-error": {
      title: "Read error",
      words: "The first read failed: the project's store could not be read."
    },
    "run-in-progress": {
      title: "A run in progress",
      words: "A pressed Sign off runs. Its words live in the terminal's Run tab, Stop on."
    },
    "run-failed": {
      title: "A run failed",
      words: "The run ended with keel's FAIL lines, in words."
    },
    "gone-item": {
      title: "A gone item",
      words: "E-OLDFIX.W1 was taken off the list at 08:40. Its last status was to-sign."
    }
  };

  var HISTORY = [
    { n: 12, at: "10:03", kind: "message", type: "message", item: "N-NOEPIC", title: "Router: no epic for this work", detail: "A notice waits on you." },
    { n: 11, at: "10:02", kind: "item", type: "notice", item: "N-NOEPIC", title: "A notice put", detail: "Waiting on you." },
    { n: 10, at: "09:58", kind: "message", type: "message", item: "E-APPUI.W1", title: "You wrote: keep the terminal docked", detail: "Kept on the work unit." },
    { n: 9, at: "09:55", kind: "item", type: "wu", item: "E-SANDTRIM.W3", title: "E-SANDTRIM.W3 put", detail: "Work unit, building." },
    { n: 8, at: "09:52", kind: "press", type: "press", item: "E-SANDTRIM.W2", title: "You pressed Sign off", detail: "The unit waits on the review." },
    { n: 7, at: "09:47", kind: "item", type: "wu", item: "E-SANDTRIM.W2", title: "E-SANDTRIM.W2 put", detail: "Work unit, to-sign." },
    { n: 6, at: "09:42", kind: "message", type: "message", item: "E-APPUI", title: "You wrote: graph only, no board", detail: "Kept on the epic." },
    { n: 5, at: "09:40", kind: "press", type: "press", item: "E-APPUI.W1", title: "You pressed Open result", detail: "The result page opened." },
    { n: 4, at: "09:31", kind: "item", type: "wu", item: "E-APPUI.W1", title: "E-APPUI.W1 put", detail: "Work unit, in-review." },
    { n: 3, at: "09:22", kind: "item", type: "wu", item: "E-APPUI.W2", title: "E-APPUI.W2 put", detail: "Work unit, planning." },
    { n: 2, at: "09:20", kind: "item", type: "epic", item: "E-APPUI", title: "E-APPUI put", detail: "Epic, building." },
    { n: 1, at: "09:12", kind: "router", type: "router", item: null, title: "Router started", detail: "Project Keel." }
  ];

  var ITEMS = [
    {
      code: "E-APPUI", type: "epic", parent: null, status: "building", stage: "part 1 of 3",
      name: "E-APPUI — the app's screen",
      description: [
        "The app grew one screen per epic and reads as many small lists.",
        "This epic draws the redesign before anyone builds it: three rounds of mockups."
      ],
      checks: { gate: "–", tests: "–", review: "–" },
      worker: "Keel-W1-builder",
      why: "W1's review is open; W2 and W3 wait behind it.",
      lastChanged: "09:58", branch: "epic/E-APPUI", reviewRounds: "–",
      deps: [],
      links: [{ label: "Epic plan", kind: "doc", path: "docs/work/2026-12-03-e-appui-plan.html", tip: "plan" }],
      actions: [
        { id: "epic-sign", label: "Sign off the epic", level: "predefined", kind: "sign", line: "keel mr confirm epic E-APPUI --as vuluu", folder: "." },
        { id: "epic-merge", label: "Merge into main", level: "predefined", kind: "merge", line: "git merge --no-ff epic/E-APPUI", folder: "." },
        { id: "epic-plan", label: "Open plan", level: "predefined", kind: "open", line: "keel open docs/work/2026-12-03-e-appui-plan.html" }
      ],
      "needs-user": false
    },
    {
      code: "E-APPUI.W1", type: "wu", parent: "E-APPUI", status: "in-review", stage: "review round 1",
      name: "E-APPUI.W1 — layout variants and in-mockup feedback",
      description: ["Three variants of your four-panel screen, plus a way to comment inside them."],
      checks: { gate: "✓", tests: "✓", review: "✓" },
      worker: "Keel-W1-builder",
      why: "",
      lastChanged: "09:58", branch: "wu/E-APPUI/w1-mockups", reviewRounds: "1 round passed",
      deps: [],
      links: [{ label: "Result", kind: "doc", path: "docs/work/2026-12-03-e-appui-w1-result.html", tip: "wu result" }],
      actions: [{ id: "open-result", label: "Open result", level: "predefined", kind: "open", line: "keel open docs/work/2026-12-03-e-appui-w1-result.html" }],
      "needs-user": false
    },
    {
      code: "E-APPUI.W2", type: "wu", parent: "E-APPUI", status: "planning", stage: "waiting on W1",
      name: "E-APPUI.W2 — skeleton of every panel",
      description: ["One skeleton page of the chosen screen: every panel, every kind of item."],
      checks: { gate: "–", tests: "–", review: "–" },
      worker: null,
      why: "W1 must land before W2's plan can start.",
      lastChanged: "09:22", branch: "wu/E-APPUI/w2-skeleton", reviewRounds: "–",
      deps: ["E-APPUI.W1"],
      links: [{ label: "Plan", kind: "doc", path: "docs/work/2026-12-04-e-appui-w2-plan.html", tip: "wu plan" }],
      actions: [],
      "needs-user": false
    },
    {
      code: "E-APPUI.W3", type: "wu", parent: "E-APPUI", status: "planning", stage: "waiting on W2",
      name: "E-APPUI.W3 — final styled mockup",
      description: ["The skeleton with exact styling, day and night: the epic's output."],
      checks: { gate: "–", tests: "–", review: "–" },
      worker: null,
      why: "W2 must land before W3 can start.",
      lastChanged: "09:22", branch: "wu/E-APPUI/w3-styled", reviewRounds: "–",
      deps: ["E-APPUI.W2"],
      links: [],
      actions: [],
      "needs-user": false
    },
    {
      code: "E-SANDTRIM", type: "epic", parent: null, status: "in-review", stage: "2 parts wait on you",
      name: "E-SANDTRIM — trim the sandbox paths",
      description: ["Shorten the paths a worker's sandbox exposes, without widening what it may touch."],
      checks: { gate: "–", tests: "–", review: "–" },
      worker: "Keel-SAND-trim",
      why: "W2 waits on your sign-off; W3's gate failed.",
      lastChanged: "09:55", branch: "epic/E-SANDTRIM", reviewRounds: "–",
      deps: [],
      links: [{ label: "Epic plan", kind: "doc", path: "docs/work/2026-12-01-e-sandtrim-plan.html", tip: "plan" }],
      actions: [
        { id: "sand-sign", label: "Sign off the epic", level: "predefined", kind: "sign", line: "keel mr confirm epic E-SANDTRIM --as vuluu", folder: "." },
        { id: "sand-merge", label: "Merge into main", level: "predefined", kind: "merge", line: "git merge --no-ff epic/E-SANDTRIM", folder: "." }
      ],
      "needs-user": true
    },
    {
      code: "E-SANDTRIM.W1", type: "wu", parent: "E-SANDTRIM", status: "merged", stage: "merged into epic",
      name: "E-SANDTRIM.W1 — the path map",
      description: ["One table of the paths a sandbox keeps and the ones it hides."],
      checks: { gate: "✓", tests: "✓", review: "✓" },
      worker: null,
      why: "",
      lastChanged: "09:30", branch: "wu/E-SANDTRIM/w1-map", reviewRounds: "1 round passed",
      deps: [],
      links: [],
      actions: [],
      "needs-user": false
    },
    {
      code: "E-SANDTRIM.W2", type: "wu", parent: "E-SANDTRIM", status: "to-sign", stage: "review passed",
      name: "E-SANDTRIM.W2 — apply the map to every worker",
      description: ["Every worker profile reads the map; no profile names a path by hand."],
      checks: { gate: "✓", tests: "✓", review: "✓" },
      worker: null,
      why: "The review passed; it waits on your sign-off.",
      lastChanged: "09:47", branch: "wu/E-SANDTRIM/w2-apply", reviewRounds: "1 round passed",
      deps: ["E-SANDTRIM.W1"],
      links: [{ label: "Code changes", kind: "diff", branch: "wu/E-SANDTRIM/w2-apply", tip: "branch" }],
      actions: [
        { id: "sign", label: "Sign off", level: "predefined", kind: "sign", line: "keel mr confirm wu E-SANDTRIM.W2 --as vuluu", folder: "." },
        { id: "sand-w2-merge", label: "Merge", level: "predefined", kind: "merge", line: "git merge --no-ff wu/E-SANDTRIM/w2-apply", folder: "." },
        { id: "verify", label: "Verify the dod", level: "normal", kind: "type", line: "keel verify-dod wu E-SANDTRIM.W2 --target epic/E-SANDTRIM", folder: "." }
      ],
      "needs-user": true
    },
    {
      code: "E-SANDTRIM.W3", type: "wu", parent: "E-SANDTRIM", status: "building", stage: "gate failed · merge conflict",
      name: "E-SANDTRIM.W3 — the worker's own view of its paths",
      description: ["A worker lists the paths it may use, from the map in W1."],
      checks: { gate: "✗ failed", tests: "✓", review: "–" },
      worker: "Keel-SAND-trim",
      why: "",
      lastChanged: "09:55", branch: "wu/E-SANDTRIM/w3-view", reviewRounds: "–",
      deps: ["E-SANDTRIM.W1"],
      links: [],
      actions: [
        { id: "stop", label: "Stop", level: "normal", kind: "type", line: "keel worker stop Keel-SAND-trim", folder: "wt/SAND-trim" },
        { id: "clean", label: "Clear the worktree", level: "needs-review", kind: "review", line: "git clean -fd", folder: "wt/SAND-trim", why: "Deletes untracked files in the worker's worktree." }
      ],
      "needs-user": false
    },
    {
      code: "E-DOCFIX", type: "epic", parent: null, status: "building", stage: "one step",
      name: "E-DOCFIX — broken links in the docs",
      description: ["No work units: one remarkable change, so one step carries it."],
      checks: { gate: "–", tests: "–", review: "–" },
      worker: "Keel-docfix",
      why: "",
      lastChanged: "10:02", branch: "epic/E-DOCFIX", reviewRounds: "–",
      deps: [],
      links: [],
      actions: [],
      "needs-user": false
    },
    {
      code: "E-DOCFIX.S1", type: "step", parent: "E-DOCFIX", status: "building", stage: "3 commits",
      name: "E-DOCFIX.S1 — rewrite the links",
      description: ["One step for a multi-commit change: the links, the anchors, then the redirects."],
      checks: { gate: "–", tests: "–", review: "–" },
      worker: "Keel-docfix",
      why: "",
      lastChanged: "10:02", branch: "wu/E-DOCFIX/s1-links", reviewRounds: "–",
      deps: [],
      links: [],
      actions: [
        { id: "commit", label: "Commit", level: "normal", kind: "type", line: "git commit -m \"docs: rewrite the broken links\"", folder: "wt/docfix" }
      ],
      "needs-user": false
    }
  ];

  var GONE = {
    code: "E-OLDFIX.W1", type: "wu", parent: "E-OLDFIX", status: "to-sign", stage: "taken off the list",
    name: "E-OLDFIX.W1 — the old fix",
    description: ["An item the router took off the list; its last status stays."],
    checks: { gate: "✓", tests: "✓", review: "✓" },
    worker: null, why: "Gone at 08:40.", lastChanged: "08:40",
    branch: "wu/E-OLDFIX/w1", reviewRounds: "1 round passed", deps: [], links: [], actions: [],
    goneAt: "08:40", "needs-user": false
  };

  var NOTICES = [
    {
      id: "N-Q1", kind: "question", at: "10:12", ts: "2026-12-04T10:12:00",
      headline: "Merge E-SANDTRIM first?", why: "Both change the same files.",
      choices: ["Yes", "No"], item: "E-SANDTRIM", link: null
    },
    {
      id: "N-1", kind: "notice", at: "09:40", ts: "2026-12-04T09:40:00",
      headline: "E-APPUI.W1 merged", why: "It landed on epic/E-APPUI.",
      choices: null, item: "E-APPUI.W1", link: "docs/work/2026-12-03-e-appui-w1-result.html"
    },
    {
      id: "N-2", kind: "notice", at: "09:20", ts: "2026-12-04T09:20:00",
      headline: "E-SANDTRIM.W3's gate failed", why: "Two tests are red.",
      choices: null, item: "E-SANDTRIM.W3", link: null
    },
    {
      id: "N-3", kind: "notice", at: "09:12", ts: "2026-12-04T09:12:00",
      headline: "E-APPUI.W1 passed review", why: "No blockers.",
      choices: null, item: "E-APPUI.W1", link: null
    },
    {
      id: "N-4", kind: "notice", at: "09:05", ts: "2026-12-04T09:05:00",
      headline: "Router started", why: "Project Keel.",
      choices: null, item: null, link: null
    }
  ];

  var WORKERS = [
    { id: "Keel-W1-builder", name: "Keel-W1-builder", profile: "default", model: "opus", state: "busy", item: "E-APPUI.W1", since: "09:41", activity: "Running the skeleton check" },
    { id: "Keel-SAND-trim", name: "Keel-SAND-trim", profile: "opengo", model: "deepseek-v4.1-flash", state: "busy", item: "E-SANDTRIM.W3", since: "09:55", activity: "Fixing the gate failure", permission: null },
    { id: "Keel-docfix", name: "Keel-docfix", profile: "sonnet", model: "sonnet", state: "waiting", item: "E-DOCFIX.S1", since: "10:02", activity: "Waiting on a permission", permission: "Bash: rm -rf build" }
  ];

  var TERMINALS = [
    {
      id: "term1", kind: "shell", label: "Term 1", open: true,
      lines: ["$ keel check", "rust  cargo test             ok   24.1s", "app   node --test            ok   41.7s", "$ _"]
    },
    {
      id: "term2", kind: "shell", label: "Term 2", open: true,
      lines: ["$ git status --short", "(clean)", "$ _"]
    },
    {
      id: "attach1", kind: "attach", label: "sand-trim", open: false,
      lines: ["● attached Keel-SAND-trim", "Last line: fixing the gate failure", "$ _"]
    },
    {
      id: "run1", kind: "run", label: "Run", open: false, running: true,
      action: "Sign off", started: "10:08", line: "keel mr confirm wu E-SANDTRIM.W2 --as vuluu",
      lines: ["$ keel mr confirm wu E-SANDTRIM.W2 --as vuluu", "review round 1 of 1 …", "keel: waiting for your key…"]
    }
  ];

  var PROJECT = {
    name: "Keel",
    projects: [
      { name: "Keel", waits: 2, current: true },
      { name: "Trawler", waits: 1 }
    ],
    settings: {
      tools: "keel: ~/.cargo/bin/keel · git: /usr/bin/git",
      alert: "On: the Mac's alert at your desk",
      counts: "3 epics · 10 items · 5 notices",
      changed: "09:58"
    }
  };

  var ROUTER_STATES = {
    running: "Running since 09:12",
    "not-running": "Not running",
    starting: "Starting",
    lost: "Lost",
    stopped: "Stopped at 10:04",
    outside: "Started outside the app",
    "could-not-start": "Could not start"
  };

  var TYPED_LINE = "keel verify-dod wu E-APPUI.W2 --target epic/E-APPUI";

  var byCode = {};
  ITEMS.concat([GONE]).forEach(function (it) { byCode[it.code] = it; });

  return {
    project: PROJECT,
    router: { state: "running", states: ROUTER_STATES },
    items: ITEMS,
    gone: GONE,
    notices: NOTICES,
    workers: WORKERS,
    history: HISTORY,
    terminals: TERMINALS,
    typedLine: TYPED_LINE,
    item: function (code) { return byCode[code] || null; },
    children: function (code) {
      return ITEMS.filter(function (it) { return it.parent === code; });
    },
    workersOn: function (code) {
      return WORKERS.filter(function (w) { return w.item === code; });
    },
    worker: function (id) {
      for (var i = 0; i < WORKERS.length; i++) if (WORKERS[i].id === id) return WORKERS[i];
      return null;
    },
    historyOf: function (code) {
      return HISTORY.filter(function (h) { return h.item === code; });
    },
    sections: SECTIONS,
    sectionLabels: SECTION_LABELS,
    badges: BADGES,
    kinds: KINDS,
    popupKinds: POPUP_KINDS,
    states: STATES,
    stateInfo: STATE_INFO
  };
})();
