/* The E-APPUI.W3 final mockup: the W2 skeleton drawn in the 2026-11-22 look.
 * A classic script: the page opens from file://, loads sample-data.js and this,
 * and draws everything. Three modes (Screen, All parts, States) and a Day /
 * Night / Mac switch; in All parts every part is drawn twice, day beside night.
 * Everything it draws runs nothing. The feedback layer is ./feedback.js.
 */
(function () {
  "use strict";

  var K = window.KEEL_W3;
  var TYPE_LABEL = { epic: "Epic", wu: "Work unit", step: "Step", notice: "Notice", "router-chip": "Router", project: "Project", terminal: "Terminal" };
  var STATUS_WORD = {
    planning: "planning", building: "building", "in-review": "in review",
    "to-sign": "to sign", merged: "merged", waiting: "waiting"
  };
  var STATUS_TONE = {
    planning: "outline", building: "set", "in-review": "set", "to-sign": "warn",
    merged: "found", waiting: "warn"
  };
  var TOLD_WORD = { "N-1": "Merged", "N-2": "Gate failed", "N-3": "Review passed", "N-4": "Router started" };
  var ROUTER_TONE = {
    running: "found", starting: "set", "not-running": "outline", stopped: "outline",
    lost: "missing", outside: "warn", "could-not-start": "missing"
  };

  /* ---------- tiny DOM helpers ---------- */
  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        var v = attrs[k];
        if (v == null || v === false) return;
        if (k === "class") node.className = v;
        else if (k === "text") node.textContent = v;
        else if (k === "dataset") Object.keys(v).forEach(function (d) { node.dataset[d] = v[d]; });
        else if (k.indexOf("on") === 0) node.addEventListener(k.slice(2).toLowerCase(), v);
        else node.setAttribute(k, v);
      });
    }
    (children || []).forEach(function (c) {
      if (c == null) return;
      node.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
    });
    return node;
  }
  function pill(word, tone, extra) {
    return el("span", { class: "pill " + (tone || "outline") + (extra ? " " + extra : ""), text: word });
  }
  function statusPill(it, extra) {
    return pill(STATUS_WORD[it.status] || it.status, STATUS_TONE[it.status] || "outline", extra);
  }
  function sec(id, label, children) {
    return el("div", { class: "sec", "data-section": id }, [
      el("span", { class: "sec-label", text: label || K.sectionLabels[id] || id })
    ].concat(children || []));
  }

  /* ---------- app elements ---------- */
  var app = document.getElementById("app");
  var screenEl = document.getElementById("screen");
  var allPartsEl = document.getElementById("all-parts");
  var statesBar = document.getElementById("states-bar");
  var stateBanner = document.getElementById("state-banner");
  var leftPanel = document.querySelector('[data-panel="left"]');
  var mainPanel = document.querySelector('[data-panel="main"]');
  var rightPanel = document.querySelector('[data-panel="right"]');
  var bottomPanel = document.querySelector('[data-panel="bottom"]');
  var overlay = document.getElementById("popup-overlay");
  var popup = overlay.querySelector(".popup");
  var toast = document.getElementById("toast");

  var mode = "screen";
  var theme = "mac";
  var pickedEpic = "E-APPUI";
  var stateName = null;
  var openTerms = ["term1", "term2", "attach1", "run1"];
  var activeTerm = "term1";
  var pinnedNotices = false;
  var pinnedBottom = false;
  var rightOpen = true;
  var bottomOpen = true;
  var termsAdded = 0;
  var typedLine = "";

  /* ---------- words ---------- */
  function typeLabel(it) { return TYPE_LABEL[it.type] || it.type; }
  function partWord(it) {
    if (it.status === "merged") return "✓";
    return STATUS_WORD[it.status] || it.status;
  }
  function partsLine(epic) {
    var kids = K.children(epic.code);
    if (!kids.length) return "1 step (its commit)";
    return kids.map(function (it) { return it.code.replace(/^.*\./, "") + " " + partWord(it); }).join(" · ");
  }
  function waitOn(epic) {
    var codes = [epic.code].concat(K.children(epic.code).map(function (c) { return c.code; }));
    return K.items.filter(function (it) {
      return codes.indexOf(it.code) >= 0 && (it["needs-user"] || it.status === "to-sign");
    }).length;
  }
  function workersOn(epic) {
    var codes = [epic.code].concat(K.children(epic.code).map(function (c) { return c.code; }));
    var seen = {};
    return K.workers.filter(function (w) {
      if (codes.indexOf(w.item) < 0 || seen[w.id]) return false;
      seen[w.id] = true;
      return true;
    });
  }
  function workerLine(it) {
    var w = it.worker ? K.worker(it.worker) : null;
    if (!w) return "No worker";
    return w.id + " · " + w.state;
  }

  /* ---------- checks as small pills, a problem in words ---------- */
  function checkPill(label, value) {
    if (value === "✓" || value === "passed") return pill(label + " ✓", "found");
    if (/^✗/.test(value || "") || /fail/i.test(value || "")) return pill(label + " ✗", "missing");
    return pill(label + " –", "outline");
  }
  function checkPills(it) {
    var c = it.checks || {};
    return [
      checkPill("gate", c.gate), checkPill("tests", c.tests), checkPill("review", c.review)
    ];
  }
  function problemBadges(it) {
    var out = [];
    if (/^✗/.test((it.checks || {}).gate || "")) out.push(pill("gate failed", "missing"));
    if (/conflict/i.test(it.stage || "")) out.push(pill("conflict", "missing"));
    return out;
  }
  function problemLine(it) {
    if (/^✗/.test((it.checks || {}).gate || "")) {
      return "2 tests are red: auth.spec.ts and gate.spec.ts.";
    }
    if (/conflict/i.test(it.stage || "")) {
      return "Merge conflict in 2 files: src/paths.ts and src/profile.ts.";
    }
    return "";
  }

  /* ---------- theme ---------- */
  function applyTheme() {
    var root = document.documentElement;
    if (theme === "mac") root.removeAttribute("data-theme");
    else root.setAttribute("data-theme", theme);
  }
  function setTheme(t) { theme = t; applyTheme(); renderTopbar(); }

  /* ---------- top bar ---------- */
  function renderTopbar() {
    var modes = [["screen", "Screen"], ["all", "All parts"], ["states", "States"]];
    var sw = document.getElementById("mode-switch");
    sw.innerHTML = "";
    modes.forEach(function (m) {
      sw.appendChild(el("button", {
        type: "button", "data-mode": m[0], class: mode === m[0] ? "on" : null, text: m[1],
        onclick: function () { setMode(m[0]); }
      }));
    });
    var tw = document.getElementById("theme-switch");
    tw.innerHTML = "";
    [["day", "Day"], ["night", "Night"], ["mac", "Mac"]].forEach(function (t) {
      tw.appendChild(el("button", {
        type: "button", "data-theme-btn": t[0], class: theme === t[0] ? "on" : null, text: t[1],
        onclick: function () { setTheme(t[0]); }
      }));
    });
    var toggle = document.getElementById("section-toggle");
    var on = document.body.classList.contains("show-sections");
    toggle.setAttribute("aria-pressed", on ? "true" : "false");
  }

  function setMode(m) {
    // A detail belongs to the view it opened in: changing the view closes it,
    // so no popup outlives the mode that drew it.
    closePopup();
    mode = m;
    renderTopbar();
    renderStage();
  }

  /* ---------- left ---------- */
  function routerChip() {
    var key = "running";
    if (stateName === "router-off") key = "not-running";
    else if (stateName === "router-not-heard") key = "lost";
    var words = K.router.states[key] || K.router.states.running;
    return el("div", { class: "router-chip tone-" + (ROUTER_TONE[key] || "outline"), "data-kind": "router-chip", "data-router-state": key }, [
      el("span", { class: "dot" }),
      el("span", { text: words })
    ]);
  }

  function projectSwitch() {
    var current = K.project.projects.filter(function (p) { return p.current; })[0] || K.project.projects[0];
    var menu = el("div", { class: "project-menu", id: "project-menu", hidden: "hidden" });
    if (stateName !== "no-project") {
      K.project.projects.forEach(function (p) {
        menu.appendChild(el("button", {
          type: "button", class: "project-row" + (p.current ? " on" : ""),
          onclick: function () { pickProject(p.name); }
        }, [
          el("span", { text: p.name }),
          pill(p.waits + " wait" + (p.waits === 1 ? "" : "s"), "warn")
        ]));
      });
      menu.appendChild(el("button", {
        type: "button", class: "project-row",
        "data-project-settings": "true", text: "Project settings",
        onclick: function (ev) { ev.stopPropagation(); openProjectPopup(); }
      }));
    }
    menu.appendChild(el("button", {
      type: "button", class: "project-row add-project", text: "+ Add project",
      onclick: function () { showToast({ label: "Add project", level: "predefined", line: "keel app project add", kind: "open" }); }
    }));

    var btn = el("button", {
      type: "button", class: "project-switch", id: "project-switch", "data-kind": "project",
      "data-project": stateName === "no-project" ? "" : current.name,
      text: (stateName === "no-project" ? "No project" : current.name) + " ▾",
      onclick: function () {
        var open = !menu.hasAttribute("hidden");
        if (open) menu.setAttribute("hidden", "hidden"); else menu.removeAttribute("hidden");
      }
    });
    return el("div", { class: "project-switch-wrap", style: "display:flex;flex-direction:column;gap:8px" }, [btn, menu]);
  }

  function pickProject(name) {
    K.project.projects.forEach(function (p) { p.current = (p.name === name); });
    document.getElementById("project-menu").setAttribute("hidden", "hidden");
    renderScreen();
  }

  function epicCard(epic) {
    var waits = waitOn(epic);
    var workers = workersOn(epic);
    return el("div", {
      class: "epic-card" + (pickedEpic === epic.code ? " picked" : ""),
      "data-root": epic.code, "data-kind": "epic", role: "button", tabindex: "0",
      onclick: function () { pickEpic(epic.code); }
    }, [
      sec("identity", null, [
        el("span", { class: "kind-label", text: "Epic" }),
        el("span", { class: "code", text: epic.code }),
        statusPill(epic)
      ].concat(problemBadges(epic))),
      sec("name", null, [el("div", { class: "name", text: epic.name })]),
      sec("parts", null, [el("div", { class: "parts", text: partsLine(epic) })]),
      sec("waits", null, [el("div", { class: "waits-line" }, [
        waits ? pill(waits + " waits on you", "warn") : el("span", { text: "Nothing waits" }),
        el("span", { text: workers.length + " worker" + (workers.length === 1 ? "" : "s") })
      ])])
    ]);
  }

  function renderLeft() {
    leftPanel.innerHTML = "";
    leftPanel.appendChild(el("div", { class: "left-top" }, [projectSwitch(), routerChip()]));
    var list = el("div", { class: "epic-list", "data-epic-list": "true" });
    K.items.filter(function (it) { return it.type === "epic"; }).forEach(function (epic) {
      list.appendChild(epicCard(epic));
    });
    leftPanel.appendChild(list);
    if (stateName === "no-project") {
      leftPanel.appendChild(el("div", { class: "graph-empty", text: "Add a project to begin." }));
    }
  }

  function pickEpic(code) {
    pickedEpic = code;
    renderScreen();
  }

  /* ---------- main: the graph ---------- */
  var ROOT_W = 230, ROOT_H = 96, TILE_W = 280, TILE_H = 190, GAP = 200;
  var positions = {};
  var graphSvg = null;

  function tile(it, showCare) {
    var actions = (it.actions || []).slice();
    return el("div", {
      class: "graph-node", "data-tile": it.code, "data-kind": it.type,
      title: it.name
    }, [
      sec("identity", null, [
        el("span", { class: "type-label", text: typeLabel(it) }),
        el("span", { class: "code", text: it.code }),
        statusPill(it)
      ].concat(problemBadges(it))),
      sec("name", null, [el("div", { class: "name", text: it.name })]),
      sec("description", null, [el("div", { class: "description", text: (it.description || [])[0] || "" })]),
      sec("checks", null, [el("div", { class: "checks" }, checkPills(it))].concat(
        problemLine(it) ? [el("div", { class: "problem-line", text: problemLine(it) })] : [])),
      sec("worker", null, [el("div", { class: "worker-line", text: workerLine(it) })]),
      sec("links", null, [el("div", { class: "links", text: (it.links || []).map(function (l) { return l.label; }).join(" · ") || "No links" })]),
      sec("actions", null, [actionRow(it, showCare)])
    ]);
  }

  function careWord(level) {
    return level === "normal" ? "types the line" : (level === "needs-review" ? "asks first" : "");
  }
  function actionRow(it, showCare) {
    var acts = (it.actions || []).slice();
    var row = el("div", { class: "actions" }, acts.map(function (a, i) { return actionButton(a, i === 0, showCare); }));
    if (showCare && acts.length) {
      row.appendChild(el("span", { class: "care-note", "data-care": "levels", text: acts.map(function (a) { return a.label + ": " + (careWord(a.level) || "none"); }).join(" · ") }));
    }
    if (acts.length > 1) {
      row.appendChild(el("button", {
        type: "button", class: "btn small", text: "⋯", title: "More buttons",
        onclick: function (ev) { ev.stopPropagation(); openItemPopup(it.type, it); }
      }));
    }
    return row;
  }

  function actionButton(a, solid, showCare) {
    var cls = "btn small" + (solid ? " solid" : "");
    var kids = [a.label];
    var btn = el("button", {
      class: cls, type: "button", "data-action": a.id,
      title: (a.line || "") + (a.level ? " · care: " + a.level : ""), text: a.label,
      onclick: function (ev) { ev.stopPropagation(); press(a); }
    });
    if (showCare && careWord(a.level)) {
      var wrap = el("span", { class: "care-wrap", style: "display:inline-flex;align-items:center" }, [
        btn, el("span", { class: "care-note", "data-care-button": a.id, text: careWord(a.level) })
      ]);
      return wrap;
    }
    return btn;
  }

  function press(a) {
    if (a.level === "normal") {
      typedLine = a.line;
      renderBottom();
      showToast(a, "Typed into the terminal, not run. Press Return yourself.");
    } else if (a.level === "needs-review") {
      showToast(a, "This one needs your review first: folder, line and why.");
    } else {
      showToast(a, "This predefined button would run the line.");
    }
  }

  function showToast(a, lineNote) {
    toast.innerHTML = "";
    toast.hidden = false;
    var kids = [
      el("div", { class: "toast-head", text: "The mockup runs nothing. " + (lineNote || "") }),
      el("code", { text: a.line || "(no line given)" }),
      el("div", { class: "level-line", text: "care level: " + (a.level || "predefined") })
    ];
    if (a.folder) kids.push(el("div", { class: "level-line", text: "folder: " + a.folder }));
    if (a.why) kids.push(el("div", { class: "level-line", text: "why: " + a.why }));
    kids.push(el("button", { class: "btn small", type: "button", text: "Dismiss", onclick: function () { toast.hidden = true; } }));
    kids.forEach(function (k) { toast.appendChild(k); });
  }

  function rootNode(epic) {
    return el("div", {
      class: "graph-node root-node", "data-tile": epic.code, "data-kind": "epic",
      style: "width:" + ROOT_W + "px;height:" + ROOT_H + "px", title: epic.name
    }, [
      sec("identity", null, [
        el("span", { class: "type-label", text: "Epic" }),
        el("span", { class: "code", text: epic.code }),
        statusPill(epic)
      ]),
      sec("name", null, [el("div", { class: "name", text: epic.name })]),
      sec("parts", null, [el("div", { class: "description", text: partsLine(epic) })])
    ]);
  }

  function renderMain() {
    mainPanel.innerHTML = "";
    if (stateName === "no-project") {
      mainPanel.appendChild(el("div", { class: "graph-empty", text: "No project is open. Add one from the left; the main will draw its epics." }));
      return;
    }
    if (stateName === "loading") {
      mainPanel.appendChild(el("div", { class: "graph-empty", text: "Reading the project…" }));
      return;
    }
    if (stateName === "read-error") {
      mainPanel.appendChild(el("div", { class: "graph-empty problem-line", text: K.stateInfo["read-error"].words }));
      return;
    }
    var epic = K.item(pickedEpic);
    if (!epic) return;
    var graph = el("div", { class: "graph", id: "graph" });
    mainPanel.appendChild(graph);
    var parts = K.children(epic.code);
    if (stateName === "empty-epic") parts = [];
    graphSvg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    graphSvg.setAttribute("class", "graph-edges");
    graph.appendChild(graphSvg);

    positions = {};
    positions.__root = { x: 26, y: 38 };
    parts.forEach(function (p, i) { positions[p.code] = { x: 360, y: 20 + i * GAP }; });

    var root = rootNode(epic);
    graph.appendChild(root);
    place(root, "__root", ROOT_W, ROOT_H);
    parts.forEach(function (p) {
      var node = tile(p);
      node.style.width = TILE_W + "px";
      node.style.height = TILE_H + "px";
      graph.appendChild(node);
      place(node, p.code, TILE_W, TILE_H);
    });
    drawEdges(parts);
    sizeGraph(parts);
    graph.appendChild(el("div", { class: "graph-hint", text: "Drag a tile to move it · click it for its detail · dashed lines are dependencies" }));
    if (!parts.length) {
      graph.appendChild(el("div", { class: "graph-empty", text: "No parts yet. This epic waits for its first work unit." }));
    }
    if (stateName === "router-off") {
      graph.appendChild(el("div", { class: "graph-empty", text: "The router is not running: items it told are hidden; what git shows stays." }));
    }
    if (stateName === "router-not-heard") {
      graph.appendChild(el("div", { class: "graph-empty", text: K.stateInfo["router-not-heard"].words }));
    }
    if (stateName === "run-failed") {
      graph.appendChild(el("div", { class: "graph-empty problem-line", text: "The run ended with keel's FAIL lines: 2 tests failed. Nothing ran twice." }));
    }
  }

  function place(node, key, w, h) {
    var pos = positions[key];
    node.style.left = pos.x + "px";
    node.style.top = pos.y + "px";
    node.style.width = w + "px";
    node.style.height = h + "px";
    node.dataset.w = String(w);
    node.dataset.h = String(h);
    makeDraggable(node, key, key === "__root" ? null : K.item(key));
  }

  function makeDraggable(node, key, it) {
    var start = { x: 0, y: 0 }, sx = 0, sy = 0, moved = 0, dragging = false, suppressClick = false;
    node.addEventListener("pointerdown", function (ev) {
      if (ev.button !== 0) return;
      if (ev.target.closest("button")) return;
      start = { x: positions[key].x, y: positions[key].y };
      sx = ev.clientX; sy = ev.clientY; moved = 0; dragging = true;
      if (node.setPointerCapture) { try { node.setPointerCapture(ev.pointerId); } catch (e) { /* not in every host */ } }
      node.classList.add("dragging");
      function move(e) {
        var dx = e.clientX - sx, dy = e.clientY - sy;
        moved = Math.max(moved, Math.abs(dx) + Math.abs(dy));
        positions[key] = { x: Math.max(0, start.x + dx), y: Math.max(0, start.y + dy) };
        node.style.left = positions[key].x + "px";
        node.style.top = positions[key].y + "px";
        redraw();
      }
      function up() {
        node.classList.remove("dragging");
        dragging = false;
        suppressClick = moved >= 4;
        node.removeEventListener("pointermove", move);
        node.removeEventListener("pointerup", up);
        node.removeEventListener("pointercancel", up);
        if (moved < 4) {
          if (it) openItemPopup(it.type, it);
          else openItemPopup("epic", K.item(pickedEpic));
        }
      }
      node.addEventListener("pointermove", move);
      node.addEventListener("pointerup", up);
      node.addEventListener("pointercancel", up);
    });
    node.addEventListener("click", function (ev) {
      if (ev.target.closest("button")) return;
      if (suppressClick) { suppressClick = false; return; }
      if (dragging) return;
      openItemPopup(it ? it.type : "epic", it || K.item(pickedEpic));
    });
  }

  function redraw() {
    var epic = K.item(pickedEpic);
    var parts = K.children(epic.code);
    if (stateName === "empty-epic") parts = [];
    drawEdges(parts);
    sizeGraph(parts);
  }

  function edge(a, b, dashed, aW, aH, bH) {
    var ax = positions[a].x + aW, ay = positions[a].y + aH / 2;
    var bx = positions[b].x, by = positions[b].y + bH / 2;
    var dx = Math.max(40, (bx - ax) / 2);
    var p = document.createElementNS("http://www.w3.org/2000/svg", "path");
    p.setAttribute("d", "M" + ax + "," + ay + " C" + (ax + dx) + "," + ay + " " + (bx - dx) + "," + by + " " + bx + "," + by);
    if (dashed) p.setAttribute("class", "dep");
    graphSvg.appendChild(p);
  }

  function drawEdges(parts) {
    if (!graphSvg) return;
    graphSvg.innerHTML = "";
    parts.forEach(function (p) { edge("__root", p.code, false, ROOT_W, ROOT_H, TILE_H); });
    parts.forEach(function (p) {
      (p.deps || []).forEach(function (dep) {
        if (positions[dep]) edge(dep, p.code, true, TILE_W, TILE_H, TILE_H);
      });
    });
  }

  function sizeGraph() {
    if (!graphSvg) return;
    var maxX = 0, maxY = 0;
    Object.keys(positions).forEach(function (key) {
      var w = key === "__root" ? ROOT_W : TILE_W;
      var h = key === "__root" ? ROOT_H : TILE_H;
      maxX = Math.max(maxX, positions[key].x + w);
      maxY = Math.max(maxY, positions[key].y + h);
    });
    graphSvg.setAttribute("width", String(maxX + 40));
    graphSvg.setAttribute("height", String(maxY + 40));
  }

  /* ---------- right: notifications ---------- */
  function noticeCard(notice) {
    var isQ = notice.kind === "question";
    var kindWord = isQ ? "Question" : (TOLD_WORD[notice.id] || "Notice");
    var kids = [
      sec("identity", null, [
        pill(kindWord, isQ ? "warn" : "outline"),
        el("span", { class: "kind-label", text: notice.at })
      ]),
      sec("headline", null, [el("div", { class: "headline", text: notice.headline })]),
      sec("why", null, [el("div", { class: "why", text: notice.why })])
    ];
    var answer = el("div", { class: "answer" });
    if (notice.choices) {
      notice.choices.forEach(function (choice, i) {
        answer.appendChild(el("button", {
          class: "btn small" + (i === 0 ? " solid" : ""), type: "button", text: choice,
          onclick: function (ev) { ev.stopPropagation(); showToast({ label: "Answer " + choice, level: "predefined", line: "keel answer --choice \"" + choice + "\"" }); }
        }));
      });
      answer.appendChild(el("button", { class: "btn small", type: "button", text: "Answer…", onclick: function (ev) { ev.stopPropagation(); openNoticePopup(notice); } }));
    } else {
      answer.appendChild(el("button", {
        class: "btn small", type: "button", text: "Seen",
        onclick: function (ev) { ev.stopPropagation(); showToast({ label: "Seen", level: "normal", line: "keel notice seen " + notice.id }); }
      }));
    }
    kids.push(sec("answer", null, [answer]));
    return el("div", {
      class: "notice-card" + (isQ ? " question" : "") + (notice.kind === "notice" ? " router-fed" : ""),
      "data-notice": notice.id, "data-kind": "notice", "data-ts": notice.ts,
      role: "button", tabindex: "0",
      onclick: function (ev) { if (ev.target.closest("button")) return; openNoticePopup(notice); }
    }, kids);
  }

  function renderRight() {
    rightPanel.innerHTML = "";
    var head = el("div", { class: "panel-head" }, [
      el("span", { class: "head-title", text: "Notifications" }),
      el("span", { class: "head-actions" }, [
        el("button", { class: "btn small", type: "button", id: "pin-notices", "aria-pressed": pinnedNotices ? "true" : "false", text: pinnedNotices ? "Pinned" : "Pin", onclick: togglePinNotices }),
        el("button", { class: "btn small", type: "button", id: "fold-notices", text: rightOpen ? "Fold" : "Open", onclick: toggleRight })
      ])
    ]);
    rightPanel.appendChild(head);
    var list = el("div", { class: "notice-list", id: "notice-list" });
    K.notices.slice().sort(function (a, b) { return String(b.ts).localeCompare(String(a.ts)); })
      .forEach(function (n) { list.appendChild(noticeCard(n)); });
    if (stateName === "router-off") {
      list.querySelectorAll(".router-fed").forEach(function (n) { n.remove(); });
      rightPanel.appendChild(el("div", { class: "graph-empty", text: "The router is not running: the notices it told are hidden." }));
    }
    rightPanel.appendChild(list);
    rightPanel.appendChild(el("div", { class: "right-foot", text: "older ↓ · Show more" }));
    rightPanel.classList.toggle("right-folded", !rightOpen);
    rightPanel.classList.toggle("pinned", pinnedNotices);
  }

  function togglePinNotices() {
    pinnedNotices = !pinnedNotices;
    if (pinnedNotices) rightOpen = true;
    renderRight();
  }
  function toggleRight() {
    rightOpen = !rightOpen;
    renderRight();
  }

  /* ---------- bottom: terminals ---------- */
  function sessionById(id) {
    for (var i = 0; i < K.terminals.length; i++) if (K.terminals[i].id === id) return K.terminals[i];
    return null;
  }

  function renderBottom() {
    bottomPanel.innerHTML = "";
    var tabs = el("div", { class: "term-tabs" });
    openTerms.forEach(function (id) {
      var s = sessionById(id);
      if (!s) return;
      tabs.appendChild(el("button", {
        class: "term-tab" + (activeTerm === id ? " on" : ""), type: "button",
        "data-term-tab": id, text: s.label + (s.running ? " ●" : ""),
        onclick: function () { activeTerm = id; renderBottom(); }
      }));
    });
    tabs.appendChild(el("button", { class: "term-add", type: "button", "data-term-add": "true", title: "Open another terminal", text: "+", onclick: addTerm }));
    tabs.appendChild(el("span", { class: "term-spacer" }));
    tabs.appendChild(el("button", { class: "btn small", type: "button", id: "pin-bottom", "aria-pressed": pinnedBottom ? "true" : "false", text: pinnedBottom ? "Pinned" : "Pin", onclick: togglePinBottom }));
    tabs.appendChild(el("button", { class: "btn small", type: "button", id: "fold-bottom", text: bottomOpen ? "Fold" : "Open", onclick: toggleBottom }));
    bottomPanel.appendChild(tabs);

    var body = el("div", { class: "term-body", id: "term-body" });
    var s = sessionById(activeTerm);
    if (s) {
      var pre = el("pre", { class: "term" });
      s.lines.forEach(function (line) {
        var cls = line.indexOf("$") === 0 ? "prompt" : (/FAIL|failed/.test(line) ? "fail" : (/ ok\b/.test(line) ? "ok" : null));
        pre.appendChild(el("span", { class: cls || null, text: line + "\n" }));
      });
      if (s.kind === "run" && s.running) {
        pre.appendChild(el("span", { class: "ok", text: "Stop is on.\n" }));
        body.appendChild(el("div", { class: "term-typed" }, [el("span", { text: "running since " + s.started }), el("button", { class: "btn small solid", type: "button", text: "Stop", onclick: function () { showToast({ label: "Stop", level: "normal", line: "keel run stop" }); } })]));
      }
      body.appendChild(pre);
    }
    bottomPanel.appendChild(body);
    var typed = el("div", { class: "term-typed" }, [
      el("span", { class: "line", text: typedLine ? "> " + typedLine : "> (a normal-level button types its line here; Return runs it)" }),
      el("span", { class: "ret", text: "Return (yours)" })
    ]);
    bottomPanel.appendChild(typed);
    var foldedSession = sessionById(activeTerm);
    bottomPanel.appendChild(el("div", { class: "fold-bar", onclick: function () { bottomOpen = true; renderBottom(); } }, [
      el("span", { text: "Terminals folded · " + (foldedSession ? foldedSession.label : "") }),
      el("span", { class: "mono", text: foldedSession ? foldedSession.lines[foldedSession.lines.length - 1] : "" })
    ]));
    bottomPanel.classList.toggle("open", bottomOpen);
    bottomPanel.classList.toggle("folded", !bottomOpen);
    bottomPanel.classList.toggle("pinned", pinnedBottom);
  }

  function addTerm() {
    termsAdded += 1;
    var id = "term-extra-" + termsAdded;
    K.terminals.push({
      id: id, kind: "shell", label: "Term " + (openTerms.length + 1), open: true,
      lines: ["$ _"]
    });
    openTerms.push(id);
    activeTerm = id;
    renderBottom();
  }
  function togglePinBottom() {
    pinnedBottom = !pinnedBottom;
    if (pinnedBottom) bottomOpen = true;
    renderBottom();
  }
  function toggleBottom() {
    bottomOpen = !bottomOpen;
    renderBottom();
  }

  /* ---------- popups ---------- */
  function closePopup() {
    overlay.hidden = true;
    popup.innerHTML = "";
    delete popup.dataset.kind;
  }

  function popupShell(kind, headerText, body) {
    popup.dataset.kind = kind;
    popup.dataset.centred = "true";
    popup.dataset.width = "88vw";
    popup.innerHTML = "";
    popup.appendChild(el("div", { class: "popup-head" }, [
      el("div", { class: "header-text", text: headerText }),
      el("button", { class: "close-btn", type: "button", id: "popup-close", title: "Close (Esc)", text: "✕", onclick: closePopup })
    ]));
    (body || []).forEach(function (n) { popup.appendChild(n); });
    overlay.hidden = false;
  }

  function buildItemDetail(kind, it) {
    if (!it) return null;
    var gone = !!it.goneAt;
    var head = typeLabel(it) + " · " + it.code + " · " + it.name;
    var body = [];
    body.push(sec("header", null, [
      el("div", { text: typeLabel(it) + " · " + it.code + " · " + it.name }),
      el("div", { class: "stage-line" }, [
        statusPill(it, gone ? "faded" : null),
        el("span", { text: " · " + (gone ? "gone at " + it.goneAt : STATUS_WORD[it.status] || it.status) })
      ]),
      el("div", { class: "last-line", text: "last changed " + it.lastChanged + (it.branch ? " · " + it.branch : "") + (it.reviewRounds ? " · " + it.reviewRounds : "") })
    ]));
    var actionKids = [];
    if (!gone) {
      (it.actions || []).forEach(function (a, i) { actionKids.push(actionButton(a, i === 0)); });
      if (kind === "epic") actionKids.push(el("button", { class: "btn small", type: "button", text: "Open plan", onclick: function () { showToast({ label: "Open plan", level: "predefined", line: "keel open " + ((it.links[0] || {}).path || "") }); } }));
    }
    if (!actionKids.length) actionKids.push(el("span", { class: "stage-line", text: gone ? "No buttons: the item is gone." : "None: this item waits on another." }));
    if (it.why) actionKids.push(el("div", { class: "why-line", text: it.why }));
    else if (gone) actionKids.push(el("div", { class: "why-line", text: K.stateInfo["gone-item"].words }));
    if (problemLine(it)) actionKids.push(el("div", { class: "problem-line", text: problemLine(it) }));
    body.push(sec("actions", null, [el("div", { class: "actions" }, actionKids)]));
    var linkKids = (it.links || []).map(function (l) { return el("span", { class: "mock-link", text: l.label }); });
    body.push(sec("links", null, [el("div", { class: "links" }, linkKids.length ? linkKids : [el("span", { class: "stage-line", text: "No links" })])]));
    body.push(sec("about", null, (it.description || []).map(function (line) { return el("div", { class: "about-line", text: line }); }).concat([
      el("div", { class: "stage-line", text: "stage: " + it.stage + " · " + "gate " + (it.checks || {}).gate + "   tests " + (it.checks || {}).tests + "   review " + (it.checks || {}).review })
    ])));
    var w = it.worker ? K.worker(it.worker) : null;
    body.push(sec("workers", null, [
      el("div", { class: "worker-line", text: w ? w.id + " · " + w.state + " since " + w.since + " · " + w.activity : "No worker" }),
      el("button", { class: "btn small", type: "button", "data-attach": "true", text: "Attach", disabled: stateName === "router-not-heard" ? "disabled" : null, onclick: function () { showToast({ label: "Attach", level: "normal", line: "claude attach " + (w ? w.id : "") }); } })
    ]));
    var hist = K.historyOf(it.code);
    var related = [];
    if (it.type === "epic") {
      K.children(it.code).forEach(function (p) { related.push(el("div", { class: "related-line", text: p.code + " · " + (STATUS_WORD[p.status] || p.status) })); });
    } else if (it.parent) {
      related.push(el("div", { class: "related-line", text: "epic: " + it.parent }));
    }
    (it.deps || []).forEach(function (d) { related.push(el("div", { class: "related-line", text: "depends on " + d })); });
    body.push(sec("folded", null, [
      el("details", { class: "folded" }, [
        el("summary", { text: "History (" + hist.length + ")" }),
        hist.length ? el("div", null, hist.map(function (h) {
          return el("div", { class: "hist" }, [el("span", { class: "meta", text: h.at + " · " + h.type }), el("div", { text: h.title })]);
        })) : el("div", { class: "stage-line", text: "Nothing yet." })
      ]),
      el("details", { class: "folded" }, [
        el("summary", { text: "Related items (" + related.length + ")" }),
        related.length ? el("div", null, related) : el("div", { class: "stage-line", text: "Nothing related." })
      ])
    ]));
    return { header: head, body: body };
  }

  function itemDetail(kind, it) {
    var d = buildItemDetail(kind, it);
    if (d) popupShell(kind, d.header, d.body);
  }

  function openItemPopup(kind, it) {
    if (!it) return;
    if (it.goneAt) kind = it.type;
    itemDetail(kind, it);
  }

  function buildNoticeDetail(notice) {
    var body = [];
    body.push(sec("header", null, [
      el("div", { text: (notice.kind === "question" ? "Question" : "Notice") + " · " + notice.at }),
      el("div", { class: "stage-line", text: notice.headline })
    ]));
    body.push(sec("about", null, [
      el("div", { class: "about-line", text: notice.headline }),
      el("div", { class: "stage-line", text: notice.why + " · the router sent it at " + notice.at }),
      el("div", { class: "stage-line", text: "no parts, no worker" })
    ]));
    body.push(sec("link", null, [el("div", { class: "links", text: notice.link ? "Open the item's page" : "No link" })]));
    var answer = el("div", { class: "answer" });
    if (notice.choices) {
      notice.choices.forEach(function (choice, i) {
        answer.appendChild(el("button", { class: "btn small" + (i === 0 ? " solid" : ""), type: "button", text: choice, onclick: function () { showToast({ label: "Answer " + choice, level: "predefined", line: "keel answer --choice \"" + choice + "\"" }); } }));
      });
      answer.appendChild(el("input", { class: "free-text", type: "text", placeholder: "Or answer in your own words" }));
      answer.appendChild(el("button", { class: "btn small", type: "button", text: "Mark sent", onclick: function () { showToast({ label: "Mark sent", level: "normal", line: "keel answer --text \"…\"" }); } }));
    } else {
      answer.appendChild(el("button", { class: "btn small", type: "button", text: "Seen", onclick: function () { showToast({ label: "Seen", level: "normal", line: "keel notice seen " + notice.id }); } }));
    }
    body.push(sec("answer", null, [answer]));
    return { header: "Notice · " + notice.kind + " · " + notice.at + " · " + notice.headline, body: body };
  }

  function noticeDetail(notice) {
    var d = buildNoticeDetail(notice);
    popupShell("notice", d.header, d.body);
  }
  function openNoticePopup(notice) { noticeDetail(notice); }

  function projectSections() {
    var p = K.project;
    return [
      sec("header", null, [el("div", { text: "Project · " + p.name })]),
      sec("tools", null, [el("div", { class: "about-line mono", text: p.settings.tools })]),
      sec("alert", null, [el("div", { class: "about-line", text: p.settings.alert })]),
      sec("counts", null, [el("div", { class: "about-line", text: p.settings.counts })]),
      sec("changed", null, [el("div", { class: "stage-line", text: "last change seen " + p.settings.changed })])
    ];
  }
  function openProjectPopup() {
    popupShell("project", "Project · " + K.project.name, projectSections());
  }
  function openGonePopup() { itemDetail("wu", K.gone); }

  /* ---------- the modes ---------- */
  function renderScreen() {
    app.dataset.state = stateName || "";
    screenEl.classList.remove("mode-hidden");
    allPartsEl.classList.add("mode-hidden");
    allPartsEl.setAttribute("hidden", "hidden");
    renderLeft();
    renderMain();
    renderRight();
    renderBottom();
    if (stateName === "gone-item") {
      app.dataset.state = "gone-item";
      openGonePopup();
    }
  }

  function staticTile(it, showCare) {
    var node = tile(it, showCare);
    node.classList.add("static");
    node.style.position = "static";
    node.style.width = "100%";
    node.style.height = "auto";
    return node;
  }

  function terminalSpecimen() {
    var box = el("div", { class: "terminal-specimen", "data-kind": "terminal" });
    var tabs = el("div", { class: "term-tabs" });
    ["Term 1", "Term 2", "sand-trim", "Run", "+"].forEach(function (label) {
      tabs.appendChild(el("span", { class: "term-tab" + (label === "Term 1" ? " on" : ""), text: label }));
    });
    var pre = el("pre", { class: "term" });
    K.terminals[0].lines.forEach(function (line) { pre.appendChild(el("span", { text: line + "\n" })); });
    box.appendChild(tabs);
    box.appendChild(pre);
    return box;
  }

  function specimenPopup(kind, it) {
    var holder = el("div", { class: "popup", "data-kind": kind, "data-centred": "true", "data-width": "88vw" });
    var d;
    if (kind === "project") d = { header: "Project · " + K.project.name, body: projectSections() };
    else if (kind === "notice") d = buildNoticeDetail(it);
    else d = buildItemDetail(kind, it);
    holder.appendChild(el("div", { class: "header-text", text: d.header }));
    d.body.forEach(function (node) { holder.appendChild(node); });
    return holder;
  }

  function badgeSpecimen() {
    var row = el("div", { class: "badge-row" });
    Object.keys(K.badges).forEach(function (key) {
      var b = K.badges[key];
      row.appendChild(el("span", { "data-badge": key }, [pill(b.word, b.tone || "outline")]));
    });
    return row;
  }

  function buttonSpecimen() {
    var row = el("div", { class: "button-row" });
    [["rest", ""], ["hover", "is-hover"], ["pressed", "is-pressed"], ["off", "off"], ["focused", "is-focus"]].forEach(function (s) {
      row.appendChild(el("button", { class: "btn small " + s[1], type: "button", "data-btnstate": s[0], text: "Sign off" + (s[0] === "rest" ? "" : " (" + s[0] + ")") }));
    });
    return row;
  }

  function careSpecimen() {
    var row = el("div", { class: "button-row" });
    [["predefined (none)", ""], ["normal", "types the line"], ["needs review", "asks first"]].forEach(function (c) {
      row.appendChild(el("span", { style: "display:inline-flex;align-items:center;gap:6px" }, [
        el("button", { class: "btn small", type: "button", text: c[0] }),
        el("span", { class: "care-note", text: c[1] })
      ]));
    });
    return row;
  }

  function renderAllParts() {
    app.dataset.state = "";
    screenEl.classList.add("mode-hidden");
    allPartsEl.classList.remove("mode-hidden");
    allPartsEl.removeAttribute("hidden");
    allPartsEl.innerHTML = "";
    allPartsEl.appendChild(el("h2", { text: "All parts" }));
    allPartsEl.appendChild(el("p", { class: "lede", text: "Every card, tile, chip and popup twice: day beside night. Section names follow the toggle." }));
    var grid = el("div", { class: "specimen-grid" });

    function specimen(title, factory, opts) {
      opts = opts || {};
      var box = el("div", { class: "specimen" + (opts.wide ? " wide" : ""), "data-specimen": opts.key || title });
      box.appendChild(el("div", { class: "specimen-title", text: title }));
      if (opts.single) {
        var panes = el("div", { class: "panes single" });
        panes.appendChild(el("div", { class: "pane", "data-theme": "day" }, [el("div", { class: "pane-label", text: "Day" }), factory()]));
        box.appendChild(panes);
      } else {
        var panes2 = el("div", { class: "panes" });
        panes2.appendChild(el("div", { class: "pane", "data-theme": "day" }, [el("div", { class: "pane-label", text: "Day" }), factory()]));
        panes2.appendChild(el("div", { class: "pane", "data-theme": "night" }, [el("div", { class: "pane-label", text: "Night" }), factory()]));
        box.appendChild(panes2);
      }
      grid.appendChild(box);
      return box;
    }

    var appui = K.item("E-APPUI");
    var w2 = K.item("E-APPUI.W2");
    var s1 = K.item("E-DOCFIX.S1");
    var sand3 = K.item("E-SANDTRIM.W3");
    var question = K.notices.filter(function (n) { return n.kind === "question"; })[0];

    specimen("An epic card (the left)", function () { return epicCard(appui); });
    specimen("A notice card: a question (the right)", function () { return noticeCard(question); });
    specimen("A notice card: a telling (the right)", function () { return noticeCard(K.notices[1]); }, { key: "notice-told" });
    specimen("A work-unit tile (the graph)", function () { return staticTile(w2); });
    specimen("A failing tile, in words (the graph)", function () { return staticTile(sand3); });
    specimen("A step tile (the graph)", function () { return staticTile(s1); });
    specimen("The router chip", function () { return routerChip(); });
    specimen("The project switch", function () { return projectSwitch(); });
    specimen("The terminals (the bottom)", function () { return terminalSpecimen(); }, { wide: true });

    K.popupKinds.forEach(function (kind) {
      var box = specimen("The " + kind + " popup", function () {
        if (kind === "epic") return specimenPopup("epic", appui);
        if (kind === "wu") return specimenPopup("wu", w2);
        if (kind === "step") return specimenPopup("step", s1);
        if (kind === "notice") return specimenPopup("notice", question);
        return specimenPopup("project", null);
      }, { wide: true, key: "popup-" + kind });
      box.setAttribute("data-popup-for", kind);
    });

    specimen("Every status, a word on its pill", function () { return badgeSpecimen(); }, { wide: true, key: "badges" });
    specimen("A button at rest, hover, pressed, off, focused", function () { return buttonSpecimen(); }, { wide: true, key: "buttons" });
    specimen("Care levels: none, types the line, asks first", function () { return careSpecimen(); }, { wide: true, key: "care" });

    allPartsEl.appendChild(grid);
  }

  function renderStates() {
    screenEl.classList.remove("mode-hidden");
    allPartsEl.classList.add("mode-hidden");
    allPartsEl.setAttribute("hidden", "hidden");
    statesBar.hidden = false;
    statesBar.innerHTML = "";
    K.states.forEach(function (s) {
      statesBar.appendChild(el("button", {
        type: "button", "data-state-btn": s, class: stateName === s ? "on" : null,
        text: K.stateInfo[s].title,
        onclick: function () { setState(s); }
      }));
    });
    if (!stateName) stateName = K.states[0];
    applyStateBanner();
    if (stateName === "empty-epic") pickedEpic = "E-DOCFIX";
    renderScreen();
  }

  function applyStateBanner() {
    var info = K.stateInfo[stateName];
    stateBanner.hidden = false;
    stateBanner.setAttribute("data-state", stateName);
    stateBanner.innerHTML = "";
    stateBanner.appendChild(el("b", { text: info.title }));
    stateBanner.appendChild(el("span", { text: info.words }));
  }

  function setState(s) {
    stateName = s;
    closePopup();
    renderTopbar();
    statesBar.querySelectorAll("[data-state-btn]").forEach(function (b) {
      b.classList.toggle("on", b.getAttribute("data-state-btn") === s);
    });
    applyStateBanner();
    if (s === "empty-epic") pickedEpic = "E-DOCFIX";
    if (s === "run-in-progress") {
      if (openTerms.indexOf("run1") < 0) openTerms.push("run1");
      activeTerm = "run1";
    }
    renderScreen();
  }

  function renderStage() {
    if (mode === "screen") {
      statesBar.hidden = true;
      stateBanner.hidden = true;
      stateName = null;
      renderScreen();
    } else if (mode === "all") {
      statesBar.hidden = true;
      stateBanner.hidden = true;
      stateName = null;
      closePopup();
      renderAllParts();
    } else {
      renderStates();
    }
  }

  /* ---------- wiring ---------- */
  document.getElementById("section-toggle").addEventListener("click", function () {
    document.body.classList.toggle("show-sections");
    renderTopbar();
  });
  document.addEventListener("keydown", function (ev) {
    if (ev.key !== "Escape") return;
    if (!overlay.hidden) { closePopup(); return; }
    if (!pinnedNotices) { rightOpen = false; renderRight(); }
    if (!pinnedBottom) { bottomOpen = false; renderBottom(); }
  });
  // A press anywhere outside the detail closes it, including on the page's own
  // top bar, which sits above the overlay (z-index 25 over 20) and so no longer
  // delivers its presses to the overlay. Capture: the press closes the detail
  // and its own control still runs.
  document.addEventListener("pointerdown", function (ev) {
    if (overlay.hidden) return;
    if (ev.target && ev.target.closest && ev.target.closest(".popup")) return;
    closePopup();
  }, true);
  document.addEventListener("click", function (ev) {
    if (!overlay.hidden) return;
    if (ev.target.closest('[data-panel="right"]') || ev.target.closest("#pin-notices") || ev.target.closest("#fold-notices")) {
      // inside the right panel: not an outside press
    } else if (!pinnedNotices && rightOpen) {
      rightOpen = false;
      renderRight();
    }
    if (ev.target.closest('[data-panel="bottom"]') || ev.target.closest("#pin-bottom") || ev.target.closest("#fold-bottom")) {
      // inside the bottom panel
    } else if (!pinnedBottom && bottomOpen) {
      bottomOpen = false;
      renderBottom();
    }
  });

  applyTheme();
  renderTopbar();
  renderStage();
})();
