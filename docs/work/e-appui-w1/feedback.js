/* In-mockup feedback layer for the E-APPUI.W1 mockups.
 * A page opened from file:// gets a Feedback pill; with it on, every block
 * carrying data-c shows a comment button, and a text selection offers a
 * comment. Comments are stored on the htmldoc server under this page's own
 * htmldoc id (or ?htmldoc=<id>, for the check script only): nothing is
 * stored in the repo or the browser beyond a draft.
 *
 * Fields sent are the server's strict set only:
 *   author, section, sectionTitle, quote, occurrence, text
 * text = the words, then, with an image, a blank line and "image: <path>".
 */
(function () {
  "use strict";

  var SERVER = "https://htmldoc.wfomobile.com";
  var params = new URLSearchParams(window.location.search);
  var docId = params.get("htmldoc") || document.documentElement.getAttribute("data-htmldoc-id");
  if (!docId) return;

  var mode = false;
  var box = null;
  var selBtn = null;
  var openCount = 0;

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === "class") node.className = attrs[k];
        else if (k === "text") node.textContent = attrs[k];
        else if (k.startsWith("on")) node.addEventListener(k.slice(2).toLowerCase(), attrs[k]);
        else node.setAttribute(k, attrs[k]);
      });
    }
    (children || []).forEach(function (c) {
      if (c == null) return;
      node.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
    });
    return node;
  }

  function blockOf(node) {
    while (node && node !== document.body) {
      if (node.nodeType === 1 && node.hasAttribute("data-c")) return node;
      node = node.parentNode;
    }
    return null;
  }

  function labelOf(block) {
    if (block.getAttribute("data-label")) return block.getAttribute("data-label");
    var h = block.querySelector("h1, h2, h3, h4");
    if (h && h.textContent.trim()) return h.textContent.trim();
    return block.getAttribute("data-c");
  }

  /* ---------- attach/remove comment buttons ---------- */

  function attachButtons() {
    document.querySelectorAll("[data-c]").forEach(function (block) {
      if (block.closest(".fb-box, .fb-drawer, #feedback-pill, #fb-drawer-btn")) return;
      if (block.querySelector(":scope > .fb-comment-btn")) return;
      if (getComputedStyle(block).position === "static") block.style.position = "relative";
      var btn = el("button", {
        class: "fb-comment-btn",
        type: "button",
        title: "Comment on this",
        "aria-label": "Comment on " + labelOf(block),
        text: "💬",
        onclick: function (ev) {
          ev.stopPropagation();
          ev.preventDefault();
          openBox(block, null);
        }
      });
      block.appendChild(btn);
    });
  }

  function detachButtons() {
    document.querySelectorAll(".fb-comment-btn").forEach(function (b) { b.remove(); });
  }

  function refreshAttach() {
    if (mode) attachButtons();
  }

  /* ---------- feedback box ---------- */

  function closeBox() {
    if (box) { box.remove(); box = null; }
  }

  function isImagePath(p) {
    return /^\/[^/].*\.(png|jpe?g|gif|webp)$/i.test(p);
  }

  function openBox(block, quote) {
    closeBox();
    var words = el("textarea", { id: "fb-words", placeholder: "Your words (required)" });
    var image = el("input", { id: "fb-image", type: "text", placeholder: "Optional: an image's absolute path" });
    var preview = el("div", { class: "preview", id: "fb-preview" });
    var status = el("span", { class: "status", id: "fb-status" });
    var save = el("button", { class: "btn primary", type: "button", id: "fb-save", text: "Save" });
    var cancel = el("button", { class: "btn", type: "button", id: "fb-cancel", text: "Cancel", onclick: closeBox });

    function drawPreview() {
      preview.innerHTML = "";
      var p = image.value.trim();
      if (!p) return;
      if (!isImagePath(p)) {
        preview.appendChild(el("div", { class: "bad", text: "A path must be absolute and end .png, .jpg, .jpeg, .gif or .webp." }));
        return;
      }
      var img = el("img", { alt: "Preview of " + p, "data-src": p });
      img.addEventListener("error", function () {
        preview.innerHTML = "";
        preview.appendChild(el("div", { class: "bad", text: "No image at that path." }));
      });
      img.src = "file://" + p;
      preview.appendChild(img);
    }
    image.addEventListener("input", drawPreview);

    save.addEventListener("click", function () {
      var text = words.value.trim();
      if (!text) {
        status.className = "status bad";
        status.textContent = "Type your words first.";
        words.focus();
        return;
      }
      var p = image.value.trim();
      if (p && !isImagePath(p)) {
        status.className = "status bad";
        status.textContent = "A path must be absolute and end .png, .jpg, .jpeg, .gif or .webp.";
        return;
      }
      var full = text + (p ? "\n\nimage: " + p : "");
      var payload = {
        author: "manager",
        section: block.getAttribute("data-c"),
        sectionTitle: labelOf(block),
        text: full
      };
      if (quote) {
        payload.quote = quote.text;
        payload.occurrence = quote.occurrence || 0;
      }
      status.className = "status";
      status.textContent = "Saving…";
      save.disabled = true;
      fetch(SERVER + "/api/docs/" + docId + "/comments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      }).then(function (res) {
        if (!res.ok) throw new Error("HTTP " + res.status);
        status.textContent = "Saved.";
        closeBox();
        loadComments();
      }).catch(function (err) {
        status.className = "status bad";
        status.textContent = "Could not save: " + err.message;
        save.disabled = false;
      });
    });

    box = el("div", { class: "fb-box", id: "fb-box", role: "dialog", "aria-label": "Comment on " + labelOf(block) }, [
      el("h3", { text: "Comment on this" }),
      el("div", { class: "where", text: labelOf(block) + " · " + block.getAttribute("data-c") }),
      quote ? el("div", { class: "where", text: "On: “" + quote.text.slice(0, 160) + "”" }) : null,
      words,
      image,
      el("div", { class: "hint", text: "Option-Cmd-C in Finder copies an image's path. The path is stored, never the image." }),
      preview,
      el("div", { class: "row-actions" }, [status, cancel, save])
    ]);
    document.body.appendChild(box);
    words.focus();
  }

  /* ---------- selection: "Comment on this" ---------- */

  function clearSelBtn() {
    if (selBtn) { selBtn.remove(); selBtn = null; }
  }

  document.addEventListener("mouseup", function (ev) {
    clearSelBtn();
    if (!mode || (box && box.contains(ev.target))) return;
    var sel = window.getSelection();
    if (!sel || sel.isCollapsed) return;
    var text = sel.toString().replace(/\s+/g, " ").trim();
    if (!text) return;
    var block = blockOf(sel.anchorNode);
    if (!block) return;
    var rect = sel.getRangeAt(0).getBoundingClientRect();
    selBtn = el("button", {
      class: "fb-sel",
      type: "button",
      text: "Comment on this",
      onclick: function () {
        clearSelBtn();
        openBox(block, { text: text, occurrence: 0 });
        sel.removeAllRanges();
      }
    });
    selBtn.style.left = Math.min(window.innerWidth - 160, Math.max(8, rect.left)) + "px";
    selBtn.style.top = Math.max(8, rect.top - 36) + "px";
    document.body.appendChild(selBtn);
  });

  /* ---------- drawer ---------- */

  function drawer() {
    var existing = document.getElementById("fb-drawer");
    if (existing) { existing.remove(); return existing; }
    var list = el("div", { class: "list", id: "fb-drawer-list" }, [el("div", { class: "empty", text: "Loading…" })]);
    var close = el("button", { class: "btn small", type: "button", text: "Close", onclick: function () { d.remove(); } });
    var d = el("div", { class: "fb-drawer", id: "fb-drawer" }, [
      el("header", null, [el("h3", { text: "Saved comments" }), close]),
      list
    ]);
    document.body.appendChild(d);
    loadComments();
    return d;
  }

  function loadComments() {
    var drawerList = document.getElementById("fb-drawer-list");
    fetch(SERVER + "/api/docs/" + docId + "/comments", { cache: "no-store" })
      .then(function (res) {
        if (!res.ok) throw new Error("HTTP " + res.status);
        return res.json();
      })
      .then(function (items) {
        if (!Array.isArray(items)) throw new Error("not a list");
        var open = items.filter(function (c) { return c.status === "open"; });
        openCount = open.length;
        var count = document.getElementById("fb-count");
        if (count) count.textContent = String(openCount);
        if (!drawerList) return;
        drawerList.innerHTML = "";
        var sorted = items.slice().sort(function (a, b) {
          return String(b.ts).localeCompare(String(a.ts));
        });
        if (!sorted.length) {
          drawerList.appendChild(el("div", { class: "empty", text: "No comments on this page yet." }));
          return;
        }
        sorted.forEach(function (c) {
          var lines = String(c.text || "").split("\n");
          var image = null;
          for (var i = lines.length - 1; i >= 0; i--) {
            if (/^image: /.test(lines[i])) { image = lines[i].slice(7).trim(); break; }
          }
          var body = (image ? String(c.text).replace(/\n\nimage: [^\n]*$/, "") : String(c.text));
          drawerList.appendChild(el("div", { class: "item" }, [
            el("div", { class: "meta" }, [
              el("span", { text: (c.sectionTitle || c.section) + " · " + (c.status || "") }),
              el("span", { text: String(c.ts || "").slice(0, 16).replace("T", " ") })
            ]),
            el("div", { class: "text", text: body }),
            image ? el("div", { class: "imgpath", text: "image: " + image }) : null
          ]));
        });
      })
      .catch(function () {
        if (drawerList) {
          drawerList.innerHTML = "";
          drawerList.appendChild(el("div", { class: "empty", text: "Could not read comments (the server is unreachable)." }));
        }
      });
  }

  /* ---------- pills ---------- */

  function mount() {
    var pill = el("button", { class: "fb-pill", id: "feedback-pill", type: "button", title: "Turn feedback mode on" }, [
      el("span", { text: "Feedback" }),
      el("span", { class: "fb-badge", id: "fb-count", text: "0" })
    ]);
    var drawerBtn = el("button", {
      class: "fb-pill", id: "fb-drawer-btn", type: "button",
      style: "bottom:60px;padding:6px 12px;font-size:12px;background:#fff;color:var(--ink);border-color:var(--line);box-shadow:0 2px 8px rgba(0,0,0,.12)",
      text: "Saved comments",
      onclick: drawer
    });
    pill.addEventListener("click", function () {
      mode = !mode;
      document.body.classList.toggle("fb-mode", mode);
      pill.classList.toggle("on", mode);
      pill.title = mode ? "Turn feedback mode off" : "Turn feedback mode on";
      if (mode) attachButtons(); else { detachButtons(); clearSelBtn(); closeBox(); }
    });
    document.body.appendChild(pill);
    document.body.appendChild(drawerBtn);

    document.addEventListener("keydown", function (ev) {
      if (ev.key === "Escape") { closeBox(); clearSelBtn(); }
    });

    var observer = new MutationObserver(function () {
      if (!mode) return;
      if (observer._t) return;
      observer._t = setTimeout(function () {
        observer._t = null;
        attachButtons();
      }, 30);
    });
    observer.observe(document.body, { childList: true, subtree: true });

    loadComments();
  }

  window.KEEL_FEEDBACK = {
    docId: docId,
    on: function () { return mode; },
    refresh: refreshAttach
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mount);
  } else {
    mount();
  }
})();
