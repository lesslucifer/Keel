/* The E-APPUI.W2 skeleton: draws the screen the owner changed on 2026-12-04.
 * A classic script: the page opens from file://, loads sample-data.js and this,
 * and draws everything. Three modes (Screen, All parts, States); everything it
 * draws runs nothing. The feedback layer is ../e-appui-w1/feedback.js, unchanged.
 */
(function () {
  "use strict";

  var K = window.KEEL_W2;
  var SAMPLE = K;
  var TYPE_LABEL = { epic: "Epic", wu: "Work unit", step: "Step", notice: "Notice", "router-chip": "Router", project: "Project", terminal: "Terminal" };
  var STATUS_TONE = {
    planning: "neutral", building: "info", "in-review": "info", "to-sign": "warn",
    waiting: "warn", merged: "good", done: "good", failed: "bad", blocked: "bad"
  };
  var STATUS_WORD = {
    planning: "planning", building: "building", "in-review": "in review",
    "to-sign": "to sign", merged: "merged", waiting: "waiting"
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
        else if (k === "html") node.innerHTML = v;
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

  function badge(text, tone) {
    return el("span", { class: "badge " + (tone || "neutral"), text: text });
  }
  function statusBadge(it, extra) {
    return badge(it.status, (STATUS_TONE[it.status] || "neutral") + (extra ? " " + extra : ""));
  }
  function sec(id, label, children) {
    return el("div", { class: "sec", "data-section": id }, [
      el("span", { class: "sec-label", text: label || K.sectionLabels[id] || id })
    ].concat(children || []));
  }
  function sectionsOf(node) {
    return Array.prototype.slice.call(node.children)
      .filter(function (c) { return c.hasAttribute && c.hasAttribute("data-section"); })
      .map(function (c) { return c.getAttribute("data-section"); });
  }

  /* ---------- app elements ---------- */
  var app = document.getElementById("app");
  var stage = document.getElementById("stage");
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
  var pickedEpic = "E-APPUI";
  var stateName = null;
  var openTerms = ["term1", "term2"];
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
    var kids = SAMPLE.children(epic.code);
    if (!kids.length) return "1 step (its commit)";
    return kids.map(function (it) { return it.code.replace(/^.*\./, "") + " " + partWord(it); }).join(" · ");
  }
  function waitOn(epic) {
    var codes = [epic.code].concat(SAMPLE.children(epic.code).map(function (c) { return c.code; }));
    return SAMPLE.items.filter(function (it) {
      return codes.indexOf(it.code) >= 0 && (it["needs-user"] || it.status === "to-sign");
    }).length;
  }
  function workersOn(epic) {
    var codes = [epic.code].concat(SAMPLE.children(epic.code).map(function (c) { return c.code; }));
    var seen = {};
    return SAMPLE.workers.filter(function (w) {
      if (codes.indexOf(w.item) < 0 || seen[w.id]) return false;
      seen[w.id] = true;
      return true;
    });
  }
  function workerLine(it) {
    var w = it.worker ? SAMPLE.worker(it.worker) : null;
    if (!w) return "No worker";
    return w.id + " · " + w.state;
  }
  function checksLine(it) {
    var c = it.checks || {};
    return "gate " + (c.gate || "–") + "   tests " + (c.tests || "–") + "   review " + (c.review || "–");
  }

  /* ---------- top bar ---------- */
  function renderTopbar() {
    var modes = [["screen", "Screen"], ["all", "All parts"], ["states", "States"]];
    var sw = document.querySelector(".mode-switch");
    sw.innerHTML = "";
    modes.forEach(function (m) {
      sw.appendChild(el("button", {
        type: "button", "data-mode": m[0], class: mode === m[0] ? "on" : null, text: m[1],
        onclick: function () { setMode(m[0]); }
      }));
    });
    var toggle = document.getElementById("section-toggle");
    toggle.setAttribute("aria-pressed", document.body.classList.contains("show-sections") ? "true" : "false");
  }

  function setMode(m) {
    mode = m;
    renderTopbar();
    renderStage();
  }

  /* ---------- left ---------- */
  function routerChip() {
    var key = "running";
    if (stateName === "router-off") key = "not-running";
    else if (stateName === "router-not-heard") key = "lost";
    var words = SAMPLE.router.states[key] || SAMPLE.router.states.running;
    var tone = key === "running" ? "" : (key === "lost" ? " bad" : " off");
    return el("div", { class: "router-chip" + tone, "data-kind": "router-chip", "data-router-state": key }, [
      el("span", { class: "dot" }),
      el("span", { text: words })
    ]);
  }

  function projectSwitch() {
    var current = SAMPLE.project.projects.filter(function (p) { return p.current; })[0] || SAMPLE.project.projects[0];
    var menu = el("div", { class: "project-menu", id: "project-menu", hidden: "hidden" });
    SAMPLE.project.projects.forEach(function (p) {
      menu.appendChild(el("button", {
        type: "button", class: "project-row" + (p.current ? " on" : ""),
        onclick: function () { pickProject(p.name); }
      }, [
        el("span", { text: p.name }),
        el("span", { class: "wait", text: p.waits + " wait" + (p.waits === 1 ? "" : "s") })
      ]));
    });
    if (stateName === "no-project") {
      menu.innerHTML = "";
    } else {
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
      type: "button", class: "project-switch", id: "project-switch", "data-kind": "project", "data-project": stateName === "no-project" ? "" : current.name,
      text: (stateName === "no-project" ? "No project" : current.name) + " ▾",
      onclick: function () {
        var open = !menu.hasAttribute("hidden");
        if (open) menu.setAttribute("hidden", "hidden"); else menu.removeAttribute("hidden");
      }
    });
    return el("div", { class: "project-switch-wrap", style: "display:flex;flex-direction:column;gap:5px" }, [btn, menu]);
  }

  function pickProject(name) {
    SAMPLE.project.projects.forEach(function (p) { p.current = (p.name === name); });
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
        statusBadge(epic)
      ]),
      sec("name", null, [el("div", { class: "name", text: epic.name })]),
      sec("parts", null, [el("div", { class: "parts", text: partsLine(epic) })]),
      sec("waits", null, [el("div", { class: "waits-line" }, [
        waits ? el("span", { class: "wait-badge", text: waits + " waits on you" }) : el("span", { text: "Nothing waits" }),
        el("span", { text: workers.length + " worker" + (workers.length === 1 ? "" : "s") })
      ])])
    ]);
  }

  function renderLeft() {
    leftPanel.innerHTML = "";
    leftPanel.appendChild(el("div", { class: "left-top" }, [projectSwitch(), routerChip()]));
    var list = el("div", { class: "epic-list", "data-epic-list": "true" });
    SAMPLE.items.filter(function (it) { return it.type === "epic"; }).forEach(function (epic) {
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
  var ROOT_W = 230, ROOT_H = 92, TILE_W = 280, TILE_H = 170, GAP = 186;
  var positions = {};
  var graphSvg = null;

  function tile(it) {
    var actions = (it.actions || []).slice();
    var first = actions[0];
    return el("div", {
      class: "graph-node", "data-tile": it.code, "data-kind": it.type,
      title: it.name
    }, [
      sec("identity", null, [
        el("span", { class: "type-label", text: typeLabel(it) }),
        el("span", { class: "code", text: it.code }),
        statusBadge(it)
      ]),
      sec("name", null, [el("div", { class: "name", text: it.name })]),
      sec("description", null, [el("div", { class: "description", text: (it.description || [])[0] || "" })]),
      sec("checks", null, [el("div", { class: "checks", text: checksLine(it) })]),
      sec("worker", null, [el("div", { class: "worker-line", text: workerLine(it) })]),
      sec("links", null, [el("div", { class: "links", text: (it.links || []).map(function (l) { return l.label; }).join(" · ") || "No links" })]),
      sec("actions", null, actionRow(it))
    ]);
  }

  function actionRow(it) {
    var row = el("div", { class: "actions" }, (it.actions || []).slice(0, 1).map(actionButton));
    if ((it.actions || []).length > 1) {
      row.appendChild(el("button", {
        type: "button", class: "btn small", text: "⋯", title: "More buttons",
        onclick: function (ev) { ev.stopPropagation(); openItemPopup(it.type, it); }
      }));
    }
    return row;
  }

  function actionButton(a) {
    var cls = "btn small";
    if (a.level === "needs-review") cls += " review";
    else if (a.level === "normal") cls += " primary";
    return el("button", {
      class: cls, type: "button", "data-action": a.id, title: a.line || "", text: a.label,
      onclick: function (ev) { ev.stopPropagation(); press(a); }
    });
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
      el("div", { class: "toast-head", text: "A skeleton runs nothing. " + (lineNote || "") }),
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
        statusBadge(epic)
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
      mainPanel.appendChild(el("div", { class: "graph-empty", text: K.stateInfo["read-error"].words }));
      return;
    }
    var epic = SAMPLE.item(pickedEpic);
    if (!epic) return;
    var graph = el("div", { class: "graph", id: "graph" });
    mainPanel.appendChild(graph);
    var parts = SAMPLE.children(epic.code);
    if (stateName === "empty-epic") parts = [];
    var svgNS = "http://www.w3.org/2000/svg";
    graphSvg = document.createElementNS(svgNS, "svg");
    graphSvg.setAttribute("class", "graph-edges");
    graph.appendChild(graphSvg);

    positions = {};
    positions.__root = { x: 26, y: 38 };
    parts.forEach(function (p, i) { positions[p.code] = { x: 350, y: 20 + i * GAP }; });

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
      graph.appendChild(el("div", { class: "graph-empty", text: "The run ended with keel's FAIL lines: 2 tests failed. Nothing ran twice." }));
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
    makeDraggable(node, key, key === "__root" ? null : SAMPLE.item(key));
  }

  function makeDraggable(node, key, it) {
    var start = { x: 0, y: 0 }, sx = 0, sy = 0, moved = 0, dragging = false, suppressClick = false;
    var w = Number(node.dataset.w), h = Number(node.dataset.h);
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
          else openItemPopup("epic", SAMPLE.item(pickedEpic));
        }
      }
      node.addEventListener("pointermove", move);
      node.addEventListener("pointerup", up);
      node.addEventListener("pointercancel", up);
    });
    // A plain click (keyboard, or a host without pointer events) opens the detail,
    // but the click a finished drag leaves behind must not.
    node.addEventListener("click", function (ev) {
      if (ev.target.closest("button")) return;
      if (suppressClick) { suppressClick = false; return; }
      if (dragging) return;
      openItemPopup(it ? it.type : "epic", it || SAMPLE.item(pickedEpic));
    });
  }

  function redraw() {
    var epic = SAMPLE.item(pickedEpic);
    var parts = SAMPLE.children(epic.code);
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

  function sizeGraph(parts) {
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
    var kids = [
      sec("identity", null, [
        el("span", { class: "kind-label", text: notice.kind === "question" ? "Question" : "Notice" }),
        el("span", { class: "kind-label", text: notice.at })
      ]),
      sec("headline", null, [el("div", { class: "headline", text: notice.headline })]),
      sec("why", null, [el("div", { class: "why", text: notice.why })])
    ];
    var answer = el("div", { class: "answer" });
    if (notice.choices) {
      notice.choices.forEach(function (choice) {
        answer.appendChild(el("button", {
          class: "btn small", type: "button", text: choice,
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
      class: "notice-card" + (notice.kind === "question" ? " question" : "") + (notice.kind === "notice" ? " router-fed" : ""),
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
    SAMPLE.notices.slice().sort(function (a, b) { return String(b.ts).localeCompare(String(a.ts)); })
      .forEach(function (n) { list.appendChild(noticeCard(n)); });
    if (stateName === "router-off") {
      // A notice that only tells came from the router; the question stays.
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
    for (var i = 0; i < SAMPLE.terminals.length; i++) if (SAMPLE.terminals[i].id === id) return SAMPLE.terminals[i];
    return null;
  }

  function renderBottom() {
    bottomPanel.innerHTML = "";
    var tabs = el("div", { class: "term-tabs" }, [
      el("span", { class: "head-title", text: "Terminals", style: "font-size:11px;letter-spacing:.06em;text-transform:uppercase;margin-right:6px" })
    ]);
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
    tabs.appendChild(el("span", { style: "flex:1" }));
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
        body.appendChild(el("div", { class: "term-typed" }, [el("span", { text: "Stop" }), el("button", { class: "btn small", type: "button", text: "Stop", onclick: function () { showToast({ label: "Stop", level: "normal", line: "keel run stop" }); } })]));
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
      el("span", { text: foldedSession ? foldedSession.lines[foldedSession.lines.length - 1] : "" })
    ]));
    bottomPanel.classList.toggle("open", bottomOpen);
    bottomPanel.classList.toggle("folded", !bottomOpen);
    bottomPanel.classList.toggle("pinned", pinnedBottom);
  }

  function addTerm() {
    termsAdded += 1;
    var id = "term-extra-" + termsAdded;
    SAMPLE.terminals.push({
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
    var head = typeLabel(it) + " · " + it.code + " · " + it.name + " · " + (gone ? "gone at " + it.goneAt : it.status);
    var body = [];
    body.push(sec("header", null, [
      el("div", { text: typeLabel(it) + " · " + it.code + " · " + it.name }),
      el("div", { class: "stage-line" }, [
        statusBadge(it, gone ? "faded" : null),
        el("span", { text: " · " + (gone ? "gone at " + it.goneAt : STATUS_WORD[it.status] || it.status) })
      ])
    ]));
    var actionKids = [];
    if (!gone) {
      (it.actions || []).forEach(function (a) { actionKids.push(actionButton(a)); });
      if (kind === "epic") actionKids.push(el("button", { class: "btn small", type: "button", text: "Open plan", onclick: function () { showToast({ label: "Open plan", level: "predefined", line: "keel open " + ((it.links[0] || {}).path || "") }); } }));
    }
    if (!actionKids.length) actionKids.push(el("span", { class: "stage-line", text: gone ? "No buttons: the item is gone." : "None: this item waits on another." }));
    actionKids.push(el("div", { class: "why-line", text: it.why || (gone ? K.stateInfo["gone-item"].words : "") }));
    actionKids.push(el("div", { class: "last-line", text: "last changed " + it.lastChanged + (it.branch ? " · " + it.branch : "") + (it.reviewRounds ? " · " + it.reviewRounds : "") }));
    body.push(sec("actions", null, [el("div", { class: "actions" }, actionKids)]));
    var linkKids = (it.links || []).map(function (l) { return el("span", { class: "mock-link", text: l.label }); });
    body.push(sec("links", null, [el("div", { class: "links" }, linkKids.length ? linkKids : [el("span", { class: "stage-line", text: "No links" })])]));
    body.push(sec("about", null, (it.description || []).map(function (line) { return el("div", { class: "about-line", text: line }); }).concat([
      el("div", { class: "stage-line", text: "stage: " + it.stage + " · " + checksLine(it) })
    ])));
    var w = it.worker ? SAMPLE.worker(it.worker) : null;
    body.push(sec("workers", null, [el("div", { class: "worker-line", text: w ? w.id + " · " + w.state + " since " + w.since + " · " + w.activity : "No worker" }),
      el("button", { class: "btn small", type: "button", "data-attach": "true", text: "Attach", disabled: stateName === "router-not-heard" ? "disabled" : null, onclick: function () { showToast({ label: "Attach", level: "normal", line: "claude attach " + (w ? w.id : "") }); } })]));
    var hist = SAMPLE.historyOf(it.code);
    var related = [];
    if (it.type === "epic") {
      SAMPLE.children(it.code).forEach(function (p) { related.push(el("div", { class: "related-line", text: p.code + " · " + (STATUS_WORD[p.status] || p.status) })); });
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
      notice.choices.forEach(function (choice) {
        answer.appendChild(el("button", { class: "btn small", type: "button", text: choice, onclick: function () { showToast({ label: "Answer " + choice, level: "predefined", line: "keel answer --choice \"" + choice + "\"" }); } }));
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

  function openProjectPopup() {
    var p = SAMPLE.project;
    var body = [
      sec("header", null, [el("div", { text: "Project · " + p.name })]),
      sec("tools", null, [el("div", { class: "about-line", text: p.settings.tools })]),
      sec("alert", null, [el("div", { class: "about-line", text: p.settings.alert })]),
      sec("counts", null, [el("div", { class: "about-line", text: p.settings.counts })]),
      sec("changed", null, [el("div", { class: "stage-line", text: "last change seen " + p.settings.changed })])
    ];
    popupShell("project", "Project · " + p.name, body);
  }

  function openGonePopup() {
    itemDetail("wu", SAMPLE.gone);
  }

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

  function renderAllParts() {
    app.dataset.state = "";
    screenEl.classList.add("mode-hidden");
    allPartsEl.classList.remove("mode-hidden");
    allPartsEl.removeAttribute("hidden");
    allPartsEl.innerHTML = "";
    allPartsEl.appendChild(el("h2", { text: "All parts" }));
    allPartsEl.appendChild(el("p", { class: "lede", text: "Every card, tile and popup side by side, each section named." }));
    var grid = el("div", { class: "specimen-grid" });

    function specimen(title, node, wide) {
      var box = el("div", { class: "specimen" + (wide ? " wide" : "") }, [
        el("div", { class: "specimen-title", text: title }),
        node
      ]);
      grid.appendChild(box);
    }

    var appui = SAMPLE.item("E-APPUI");
    var w2 = SAMPLE.item("E-APPUI.W2");
    var s1 = SAMPLE.item("E-DOCFIX.S1");
    var question = SAMPLE.notices.filter(function (n) { return n.kind === "question"; })[0];

    specimen("An epic card (the left)", epicCard(appui));
    specimen("A notice card (the right)", noticeCard(question));
    specimen("A work-unit tile (the graph)", staticTile(w2));
    specimen("A step tile (the graph)", staticTile(s1));
    specimen("The router chip", routerChip());
    specimen("The project switch", projectSwitch());
    specimen("The terminals (the bottom)", terminalSpecimen(), true);

    SAMPLE.popupKinds.forEach(function (kind) {
      var node;
      if (kind === "epic") node = specimenPopup("epic", appui);
      else if (kind === "wu") node = specimenPopup("wu", w2);
      else if (kind === "step") node = specimenPopup("step", s1);
      else if (kind === "notice") node = specimenPopup("notice", question);
      else if (kind === "project") node = specimenPopup("project", null);
      if (node) specimen("The " + kind + " popup", node, true);
    });

    allPartsEl.appendChild(grid);
  }

  function staticTile(it) {
    var node = tile(it);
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
    SAMPLE.terminals[0].lines.forEach(function (line) { pre.appendChild(el("span", { text: line + "\n" })); });
    box.appendChild(tabs);
    box.appendChild(pre);
    return box;
  }

  function specimenPopup(kind, it) {
    var wrap = el("div", { class: "popup-specimen", "data-popup-for": kind });
    var holder = el("div", { class: "popup", "data-kind": kind, "data-centred": "true", "data-width": "88vw" });
    var d;
    if (kind === "project") d = { header: "Project · " + SAMPLE.project.name, body: projectSections() };
    else if (kind === "notice") d = buildNoticeDetail(it);
    else d = buildItemDetail(kind, it);
    holder.appendChild(el("div", { class: "header-text", text: d.header }));
    d.body.forEach(function (node) { holder.appendChild(node); });
    wrap.appendChild(holder);
    return wrap;
  }

  function projectSections() {
    var p = SAMPLE.project;
    return [
      sec("header", null, [el("div", { text: "Project · " + p.name })]),
      sec("tools", null, [el("div", { class: "about-line", text: p.settings.tools })]),
      sec("alert", null, [el("div", { class: "about-line", text: p.settings.alert })]),
      sec("counts", null, [el("div", { class: "about-line", text: p.settings.counts })]),
      sec("changed", null, [el("div", { class: "stage-line", text: "last change seen " + p.settings.changed })])
    ];
  }

  function renderStates() {
    screenEl.classList.remove("mode-hidden");
    allPartsEl.classList.add("mode-hidden");
    allPartsEl.setAttribute("hidden", "hidden");
    statesBar.hidden = false;
    statesBar.innerHTML = "";
    SAMPLE.states.forEach(function (s) {
      statesBar.appendChild(el("button", {
        type: "button", "data-state-btn": s, class: stateName === s ? "on" : null,
        text: K.stateInfo[s].title,
        onclick: function () { setState(s); }
      }));
    });
    if (!stateName) {
      stateName = SAMPLE.states[0];
    }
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
    // Rebuild the state buttons marking the picked one.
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
  overlay.addEventListener("pointerdown", function (ev) {
    if (ev.target === overlay) closePopup();
  });
  // An outside press closes an unpinned panel. On click, not pointerdown: a
  // re-render while the button's gesture is in flight (the right panel folding
  // as the bottom's Pin is pressed) could otherwise swallow that button's click.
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

  renderTopbar();
  renderStage();
})();
