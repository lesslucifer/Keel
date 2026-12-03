/* Shared drawing helpers for the E-APPUI.W1 mockups.
 * Classic script: pages load it with <script src="mockup.js"> from file://.
 * Each variant calls these to draw tiles, detail, terminal and buttons.
 */
(function () {
  "use strict";

  var S = window.KEEL_SAMPLE;

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        var v = attrs[k];
        if (v == null || v === false) return;
        if (k === "class") node.className = v;
        else if (k === "text") node.textContent = v;
        else if (k === "html") node.innerHTML = v;
        else if (k.startsWith("on")) node.addEventListener(k.slice(2).toLowerCase(), v);
        else node.setAttribute(k, v);
      });
    }
    (children || []).forEach(function (c) {
      if (c == null) return;
      node.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
    });
    return node;
  }

  var TYPE_LABEL = { epic: "Epic", wu: "Work unit", step: "Step", notice: "Notice" };
  var STATUS_TONE = {
    planning: "neutral", "to-read": "neutral", approved: "neutral", closed: "neutral",
    building: "info", "in-review": "info",
    "to-sign": "warn", waiting: "warn",
    merged: "good", done: "good",
    failed: "bad", blocked: "bad"
  };

  function item(code) {
    for (var i = 0; i < S.items.length; i++) if (S.items[i].code === code) return S.items[i];
    return null;
  }

  function children(code) {
    return S.items.filter(function (it) { return it.parent === code; });
  }

  function badge(text, tone) {
    return el("span", { class: "badge " + (tone || "neutral"), text: text });
  }

  function statusBadge(it) {
    return badge(it.status, STATUS_TONE[it.status] || "neutral");
  }

  function showLine(action) {
    var old = document.getElementById("mock-toast");
    if (old) old.remove();
    var box = el("div", { id: "mock-toast", class: "mock-toast" }, [
      el("div", { class: "mock-toast-head", text: "A mockup runs nothing. The button would run:" }),
      el("code", { text: action.line || "(no line given)" }),
      el("button", {
        class: "btn small",
        text: "Dismiss",
        onclick: function () { box.remove(); }
      })
    ]);
    document.body.appendChild(box);
  }

  function actionButton(action, opts) {
    opts = opts || {};
    var cls = "btn small";
    if (action.level === "needs-review") cls += " review";
    else if (action.level === "normal") cls += " primary";
    return el("button", {
      class: cls,
      type: "button",
      "data-action": action.id,
      title: action.line || "",
      text: action.label,
      onclick: function (ev) { ev.stopPropagation(); showLine(action); }
    });
  }

  /** A tile: type, status, stage, title, and its one main button. */
  function tile(it, opts) {
    opts = opts || {};
    var children_ = [
      el("div", { class: "tile-top" }, [
        el("span", { class: "type", text: TYPE_LABEL[it.type] || it.type }),
        statusBadge(it)
      ]),
      el("div", { class: "title", text: it.name.replace(/^.*? — /, "") }),
      el("div", { class: "stage", text: it.stage })
    ];
    var foot = (it.badges || []).map(function (b) { return badge(b.text, b.tone); });
    if (it.actions && it.actions.length) foot.push(actionButton(it.actions[0]));
    if (foot.length) children_.push(el("div", { class: "tile-foot" }, foot));
    var node = el("div", {
      class: "tile",
      role: "button",
      tabindex: "0",
      "data-tile": it.code,
      "data-c": opts.dataC === false ? null : "tile-" + it.code,
      "data-label": it.code,
      "aria-label": it.code + " " + it.name
    }, children_);
    if (opts.onPick) {
      node.addEventListener("click", function () { opts.onPick(it); });
      node.addEventListener("keydown", function (ev) {
        if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); opts.onPick(it); }
      });
    }
    return node;
  }

  /** The detail of one item: actions first, then what it is, links, history. */
  function detail(it) {
    var wrap = el("div", { class: "detail", "data-c": "detail-" + it.code, "data-label": it.code + " detail" });
    wrap.appendChild(el("div", { class: "tile-top" }, [
      el("span", { class: "type", text: TYPE_LABEL[it.type] || it.type }),
      statusBadge(it)
    ]));
    wrap.appendChild(el("h2", { text: it.name }));

    var actions = el("div", { class: "section" }, [
      el("h3", { text: "Actions" }),
      el("div", { class: "actions" }, (it.actions && it.actions.length)
        ? it.actions.map(function (a) { return actionButton(a); })
        : [el("span", { class: "empty", text: "None: this item waits on another." })])
    ]);
    wrap.appendChild(actions);

    wrap.appendChild(el("div", { class: "section" }, [
      el("h3", { text: "What it is" }),
      el("ul", { class: "desc" }, (it.description || []).map(function (line) {
        return el("li", { text: line });
      }))
    ]));

    if (it.deps && it.deps.length) {
      wrap.appendChild(el("div", { class: "section" }, [
        el("h3", { text: "After" }),
        el("div", { class: "actions" }, it.deps.map(function (d) {
          return badge(d, "neutral");
        }))
      ]));
    }

    if (it.links && it.links.length) {
      wrap.appendChild(el("div", { class: "section links" }, [
        el("h3", { text: "Links" }),
        el("div", null, it.links.map(function (l) {
          return el("a", { href: l.path || "#", title: l.label + " · " + (l.tip || ""), text: l.label });
        }))
      ]));
    }

    var rows = S.history.filter(function (h) { return h.item === it.code; });
    wrap.appendChild(el("div", { class: "section" }, [
      el("h3", { text: "History" }),
      rows.length ? el("div", null, rows.map(function (h) {
        return el("div", { class: "hist", style: "padding:3px 0;border-bottom:1px solid var(--line);font-size:12px" }, [
          el("span", { class: "meta", style: "color:var(--muted)", text: h.at + " · " + h.type }),
          el("div", { text: h.title })
        ]);
      })) : el("div", { class: "empty", text: "Nothing yet." })
    ]));

    return wrap;
  }

  function emptyDetail(text) {
    return el("div", { class: "empty", "data-c": "detail-empty", "data-label": "Detail", text: text });
  }

  /** The terminal's sample lines, one span per line. */
  function terminal(lines) {
    var pre = el("pre", { class: "term" });
    (lines || S.terminal).forEach(function (line) {
      var cls = line.indexOf("$") === 0 ? "prompt" : (/ ok\b/.test(line) ? "ok" : null);
      pre.appendChild(el("span", { class: cls || null, text: line + "\n" }));
    });
    return pre;
  }

  function roots() {
    return S.roots;
  }

  /** How many items under this root wait on the owner. */
  function waitCount(root) {
    if (root.kind !== "epic" && root.kind !== "notice") return 0;
    var codes = [root.code].concat(children(root.code).map(function (c) { return c.code; }));
    return S.items.filter(function (it) {
      return codes.indexOf(it.code) >= 0 && (it["needs-user"] || it.status === "to-sign");
    }).length;
  }

  function waitingItems() {
    return S.items.filter(function (it) { return it["needs-user"] || it.status === "to-sign"; });
  }

  function workerTile(w, opts) {
    opts = opts || {};
    var stateBadge = badge(w.state, w.state === "busy" ? "info" : "warn");
    var node = el("div", {
      class: "tile", role: "button", tabindex: "0",
      "data-worker": w.id, "data-c": opts.dataC === false ? null : "worker-" + w.id,
      "data-label": w.name
    }, [
      el("div", { class: "tile-top" }, [el("span", { class: "type", text: "Worker" }), stateBadge]),
      el("div", { class: "title", text: w.name }),
      el("div", { class: "stage", text: w.item + " · " + w.model }),
      el("div", { class: "tile-foot" }, [
        badge(w.profile, "neutral"),
        actionButton({ id: "attach-" + w.id, label: "Attach", level: "normal", line: "keel attach " + w.id })
      ])
    ]);
    if (opts.onPick) node.addEventListener("click", function () { opts.onPick(w); });
    return node;
  }

  function workerDetail(w) {
    var wrap = el("div", { class: "detail", "data-c": "worker-detail-" + w.id, "data-label": w.name + " detail" });
    wrap.appendChild(el("div", { class: "tile-top" }, [el("span", { class: "type", text: "Worker" }), badge(w.state, w.state === "busy" ? "info" : "warn")]));
    wrap.appendChild(el("h2", { text: w.name }));
    wrap.appendChild(el("div", { class: "section" }, [
      el("h3", { text: "Actions" }),
      el("div", { class: "actions" }, [
        actionButton({ id: "attach-" + w.id, label: "Attach", level: "normal", line: "keel attach " + w.id }),
        actionButton({ id: "stop-" + w.id, label: "Stop", level: "needs-review", line: "keel worker stop " + w.id })
      ])
    ]));
    wrap.appendChild(el("div", { class: "section" }, [
      el("h3", { text: "What it is" }),
      el("ul", { class: "desc" }, [
        el("li", { text: "Profile " + w.profile + " · model " + w.model }),
        el("li", { text: "Running since " + w.since + ": " + w.activity }),
        w.permission ? el("li", { text: "Waiting on a permission: " + w.permission }) : null
      ])
    ]));
    wrap.appendChild(el("div", { class: "section" }, [
      el("h3", { text: "Its work unit" }),
      el("div", { class: "actions" }, [badge(w.item, "neutral")])
    ]));
    return wrap;
  }

  function historyTile(h, opts) {
    opts = opts || {};
    var node = el("div", {
      class: "tile", role: "button", tabindex: "0",
      "data-history": String(h.n), "data-c": opts.dataC === false ? null : "history-" + h.n,
      "data-label": "History " + h.n
    }, [
      el("div", { class: "tile-top" }, [el("span", { class: "type", text: "History" }), badge(h.type, h.kind === "press" ? "warn" : h.kind === "router" ? "good" : "neutral")]),
      el("div", { class: "title", text: h.title }),
      el("div", { class: "stage", text: h.at + " · " + h.detail })
    ]);
    if (opts.onPick) node.addEventListener("click", function () { opts.onPick(h); });
    return node;
  }

  function historyDetail(h) {
    var wrap = el("div", { class: "detail", "data-c": "history-detail-" + h.n, "data-label": "History row " + h.n });
    wrap.appendChild(el("div", { class: "tile-top" }, [el("span", { class: "type", text: "History" }), badge(h.type, h.kind === "press" ? "warn" : h.kind === "router" ? "good" : "neutral")]));
    wrap.appendChild(el("h2", { text: h.title }));
    wrap.appendChild(el("div", { class: "section" }, [
      el("h3", { text: "What it is" }),
      el("ul", { class: "desc" }, [
        el("li", { text: "At " + h.at }),
        el("li", { text: "Type: " + h.type }),
        el("li", { text: h.detail }),
        h.item ? el("li", { text: "On " + h.item }) : null
      ])
    ]));
    return wrap;
  }

  window.KEEL = {
    sample: S,
    el: el, item: item, children: children, badge: badge, statusBadge: statusBadge,
    showLine: showLine, actionButton: actionButton, tile: tile, detail: detail,
    emptyDetail: emptyDetail, terminal: terminal, roots: roots, waitCount: waitCount,
    waitingItems: waitingItems, TYPE_LABEL: TYPE_LABEL,
    workerTile: workerTile, workerDetail: workerDetail,
    historyTile: historyTile, historyDetail: historyDetail
  };
})();
