#!/usr/bin/env node
/* The E-APPUI.W3 final mockup's check. Run from the worktree's root.
 *
 *   node docs/work/e-appui-w3/check.mjs --static
 *     offline, in jsdom from app/node_modules (createRequire on app/package.json;
 *     nothing installed). Every assertion of W2's --static, rerun on
 *     docs/design/app-mockup.html; then, for each theme (data-theme day and
 *     night), every colour variable resolved and every text/ground pair and
 *     button edge computed by the WCAG formula (text 4.5:1, edges 3:1); every
 *     badge in the plan's details.badges on the page with its word; All parts
 *     drawing every part under data-theme=day and data-theme=night; the theme
 *     switch; the section-name toggle off by default; a button's five looks;
 *     and no remote resource but feedback.js's own server calls.
 *
 *   node docs/work/e-appui-w3/check.mjs
 *     the same screen steps in the app's Playwright Chromium at 1440x900,
 *     plus the popup's real geometry, the pins, a node drag, and a screenshot
 *     of each mode and state in both themes into $TMPDIR; then proof 2, the
 *     feedback round trip on W1's check doc, and proof 3, the image read. A
 *     refusal of Chromium or the htmldoc host is reported and stops; it is
 *     never routed around.
 */
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)));
const WT = path.resolve(ROOT, '../../..');
const requireApp = createRequire(path.join(WT, 'app/package.json'));
const PAGE = path.join(WT, 'docs/design/app-mockup.html');
const CSS = path.join(WT, 'docs/design/app-mockup/style.css');
const RUN_CMD = 'node docs/work/e-appui-w3/check.mjs';
const SERVER = 'https://htmldoc.wfomobile.com';
const CHECK_DOC = '6b1181b29f34851f0dfb3948'; // Keel — E-APPUI.W1 feedback check (reused)
const IMAGE = path.join(WT, 'docs/work/e-appui-w1/check.png');
const TMP = process.env.TMPDIR || os.tmpdir();

let failures = 0;
function ok(msg) { console.log(`ok   ${msg}`); }
function bad(msg) { failures++; console.error(`FAIL ${msg}`); }

function pageUrl(query) {
  const u = pathToFileURL(PAGE);
  if (query) u.search = query;
  return u.href;
}

function listOf(node, id) {
  return Array.prototype.slice.call(node.children)
    .filter((c) => c.hasAttribute && c.hasAttribute('data-section'))
    .map((c) => c.getAttribute('data-section'))
    .join(',');
}

function same(a, b) { return a.join(',') === b.join(','); }

function click(win, el) {
  el.dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true, view: win }));
}

async function loadJsdom() {
  const { JSDOM, VirtualConsole } = requireApp('jsdom');
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', (e) => errors.push(`jsdomError: ${e.message}`));
  const dom = await JSDOM.fromFile(PAGE, {
    runScripts: 'dangerously',
    resources: 'usable',
    pretendToBeVisual: true,
    virtualConsole: vc,
    beforeParse(window) {
      window.fetch = () => Promise.reject(new Error('offline'));
      window.addEventListener('error', (e) => errors.push(`error: ${e.message}`));
    }
  });
  await new Promise((resolve) => dom.window.addEventListener('load', resolve));
  await new Promise((resolve) => setTimeout(resolve, 300));
  return { dom, errors };
}

function closePopup(d) {
  const close = d.getElementById('popup-close');
  if (close) click(d.defaultView, close);
}

function checkPopup(win, d, kind, sections, label) {
  const popups = d.querySelectorAll('[data-panel="popup"]');
  if (popups.length !== 1) throw new Error(`${label}: ${popups.length} popup panels`);
  const popup = popups[0];
  const overlay = popup.parentElement;
  if (!overlay || overlay.hidden) throw new Error(`${label}: the popup is hidden`);
  if (popup.getAttribute('data-kind') !== kind) throw new Error(`${label}: data-kind ${popup.getAttribute('data-kind')}, want ${kind}`);
  if (popup.getAttribute('data-centred') !== 'true') throw new Error(`${label}: the popup is not marked centred`);
  const width = popup.getAttribute('data-width') || '';
  const m = /^(\d+(?:\.\d+)?)vw$/.exec(width);
  if (!m || Number(m[1]) <= 50) throw new Error(`${label}: the popup's width ${width} is not wider than half the window`);
  const got = listOf(popup).split(',').filter(Boolean);
  if (!same(got, sections)) throw new Error(`${label}: sections ${got.join(',')} != ${sections.join(',')}`);
  return popup;
}

/* ---------------- contrast ---------------- */

function parseBlocks(css) {
  const blocks = [];
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(clean))) blocks.push({ selector: m[1].trim(), body: m[2] });
  return blocks;
}

function tokensOf(blocks, selectorRe) {
  const block = blocks.find((b) => selectorRe.test(b.selector));
  if (!block) return null;
  const tokens = {};
  const re = /--([a-z-]+)\s*:\s*(#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}))\s*;/g;
  let m;
  while ((m = re.exec(block.body))) tokens[m[1]] = m[2];
  return tokens;
}

function rgbOf(hex) {
  let h = hex.replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}
function luminance(hex) {
  const a = rgbOf(hex).map((v) => {
    v /= 255;
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * a[0] + 0.7152 * a[1] + 0.0722 * a[2];
}
function contrast(a, b) {
  const l1 = luminance(a), l2 = luminance(b);
  const hi = Math.max(l1, l2), lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

const REQUIRED_TOKENS = [
  'canvas', 'card', 'line', 'edge', 'ink', 'ink-secondary', 'primary', 'on-primary',
  'outline', 'set', 'on-set', 'found', 'on-found', 'missing', 'on-missing',
  'warn', 'on-warn', 'problem', 'term-ground', 'term-text', 'focus'
];
const TEXT_PAIRS = [
  ['ink', 'canvas'], ['ink', 'card'],
  ['ink-secondary', 'canvas'], ['ink-secondary', 'card'],
  ['on-primary', 'primary'], ['on-set', 'set'], ['on-found', 'found'],
  ['on-warn', 'warn'], ['on-missing', 'missing'],
  ['problem', 'canvas'], ['problem', 'card'],
  ['term-text', 'term-ground']
];
const EDGE_PAIRS = [['outline', 'card'], ['focus', 'card']];

function checkContrast() {
  const css = fs.readFileSync(CSS, 'utf8');
  const blocks = parseBlocks(css);
  const day = tokensOf(blocks, /^:root\s*,\s*\[data-theme="day"\]$/);
  const night = tokensOf(blocks, /^\[data-theme="night"\]$/);
  if (!day) throw new Error('css: no day token block (:root, [data-theme="day"])');
  if (!night) throw new Error('css: no night token block ([data-theme="night"])');
  for (const theme of [['day', day], ['night', night]]) {
    const name = theme[0], tokens = theme[1];
    for (const t of REQUIRED_TOKENS) if (!tokens[t]) throw new Error(`css: ${name} lacks --${t}`);
    for (const [a, b] of TEXT_PAIRS) {
      const r = contrast(tokens[a], tokens[b]);
      if (r < 4.5) throw new Error(`contrast ${name}: ${a} on ${b} is ${r.toFixed(2)}, want 4.5`);
    }
    for (const [a, b] of EDGE_PAIRS) {
      const r = contrast(tokens[a], tokens[b]);
      if (r < 3) throw new Error(`contrast ${name}: edge ${a} on ${b} is ${r.toFixed(2)}, want 3`);
    }
  }
  ok(`static  every text pair reaches 4.5:1 and every button edge 3:1, day and night (${TEXT_PAIRS.length + EDGE_PAIRS.length} pairs)`);
}

/* ---------------- static ---------------- */

function checkStatic(dom, errors) {
  const win = dom.window;
  const d = win.document;
  const K = win.KEEL_W3;
  if (!K) throw new Error('sample-data.js did not declare window.KEEL_W3');
  if (errors.length) throw new Error(errors.join(' | '));

  // the four panels are drawn and non-empty
  for (const p of ['left', 'main', 'right', 'bottom']) {
    const el = d.querySelectorAll(`[data-panel="${p}"]`);
    if (el.length !== 1) throw new Error(`${p}: ${el.length} panels`);
    if (!el[0].textContent.trim()) throw new Error(`${p}: the panel is empty`);
  }
  ok('static  the four panels are non-empty');

  // left: one card per epic, no notice, sections in the plan's order
  const epics = K.items.filter((it) => it.type === 'epic');
  const cards = d.querySelectorAll('[data-panel="left"] .epic-card[data-root]');
  if (cards.length !== epics.length) throw new Error(`left: ${cards.length} epic cards, want ${epics.length}`);
  for (const epic of epics) {
    const card = d.querySelector(`[data-panel="left"] .epic-card[data-root="${epic.code}"]`);
    if (!card) throw new Error(`left: no card for ${epic.code}`);
    if (listOf(card) !== K.sections['card-epic'].join(',')) throw new Error(`left: ${epic.code} sections ${listOf(card)}`);
    if (card.getAttribute('data-kind') !== 'epic') throw new Error(`left: ${epic.code} is not data-kind epic`);
    if (d.querySelector(`[data-panel="left"] [data-notice]`)) throw new Error('left: a notice card is in the left');
  }
  ok(`static  the left holds ${epics.length} epic cards in order, and no notice`);

  // each epic draws its graph; there is no Board control
  for (const epic of epics) {
    click(win, d.querySelector(`[data-panel="left"] .epic-card[data-root="${epic.code}"]`));
    const tiles = Array.from(d.querySelectorAll('[data-panel="main"] [data-tile]')).map((n) => n.getAttribute('data-tile'));
    if (!tiles.includes(epic.code)) throw new Error(`main: picking ${epic.code} draws no root node`);
    for (const p of K.children(epic.code)) if (!tiles.includes(p.code)) throw new Error(`main: picking ${epic.code} draws no node for ${p.code}`);
    const board = Array.from(d.querySelectorAll('button, [role="button"]')).filter((b) => /^board$/i.test(b.textContent.trim()));
    if (board.length || d.querySelector('[data-view="board"]')) throw new Error('main: a Board control is drawn');
  }
  ok('static  a click on each epic fills the main with its parts, and no Board control');

  // right: one card per notice, newest first
  const notices = K.notices.slice().sort((a, b) => String(b.ts).localeCompare(String(a.ts)));
  const cardsR = d.querySelectorAll('[data-panel="right"] [data-notice]');
  if (cardsR.length !== notices.length) throw new Error(`right: ${cardsR.length} notice cards, want ${notices.length}`);
  const order = Array.from(cardsR).map((n) => n.getAttribute('data-slice') || n.getAttribute('data-ts'));
  for (let i = 1; i < order.length; i++) {
    if (String(order[i - 1]) < String(order[i])) throw new Error(`right: notice ${i} is not newest first`);
  }
  for (const n of notices) {
    const card = d.querySelector(`[data-panel="right"] [data-notice="${n.id}"]`);
    if (!card) throw new Error(`right: no card for notice ${n.id}`);
    if (listOf(card) !== K.sections['card-notice'].join(',')) throw new Error(`right: notice ${n.id} sections ${listOf(card)}`);
  }
  ok(`static  the right holds ${notices.length} notice cards, newest first`);

  // the popup, per kind: centred, wide, sections in order
  click(win, d.querySelector('[data-panel="left"] .epic-card[data-root="E-APPUI"]'));
  click(win, d.querySelector('[data-panel="main"] [data-tile="E-APPUI"]'));
  checkPopup(win, d, 'epic', K.sections.epic, 'epic popup');
  closePopup(d);

  click(win, d.querySelector('[data-panel="main"] [data-tile="E-APPUI.W2"]'));
  checkPopup(win, d, 'wu', K.sections.wu, 'wu popup');
  closePopup(d);

  click(win, d.querySelector('[data-panel="left"] .epic-card[data-root="E-DOCFIX"]'));
  click(win, d.querySelector('[data-panel="main"] [data-tile="E-DOCFIX.S1"]'));
  checkPopup(win, d, 'step', K.sections.step, 'step popup');
  closePopup(d);

  for (const n of notices) {
    click(win, d.querySelector(`[data-panel="right"] [data-notice="${n.id}"]`));
    const p = checkPopup(win, d, 'notice', K.sections.notice, `notice popup ${n.id}`);
    if (!p.textContent.includes(n.headline)) throw new Error(`notice popup ${n.id}: the headline is missing`);
    closePopup(d);
  }

  click(win, d.querySelector('#project-menu [data-project-settings]'));
  checkPopup(win, d, 'project', K.sections.project, 'project popup');
  closePopup(d);
  ok('static  each kind\'s tile or notice card opens its centred, wide popup, sections in order');

  // a detail belongs to the view that opened it: switching the view closes it
  click(win, d.querySelector('[data-panel="left"] .epic-card[data-root="E-APPUI"]'));
  click(win, d.querySelector('[data-panel="main"] [data-tile="E-APPUI.W2"]'));
  if (d.getElementById('popup-overlay').hidden) throw new Error('views: the detail did not open');
  click(win, d.querySelector('[data-mode="all"]'));
  if (!d.getElementById('popup-overlay').hidden) throw new Error('views: the detail outlived the view that opened it');
  click(win, d.querySelector('[data-mode="screen"]'));
  ok('static  switching the view closes an open detail (no popup outlives its view)');

  // an outside press closes the detail, including on the page's top bar (which
  // sits above the overlay); a press inside the detail does not
  click(win, d.querySelector('[data-panel="left"] .epic-card[data-root="E-APPUI"]'));
  click(win, d.querySelector('[data-panel="main"] [data-tile="E-APPUI.W2"]'));
  const overlayEl = d.getElementById('popup-overlay');
  if (overlayEl.hidden) throw new Error('outside: the detail did not open');
  const inside = d.querySelector('[data-panel="popup"] .header-text') || d.querySelector('[data-panel="popup"]');
  inside.dispatchEvent(new win.MouseEvent('pointerdown', { bubbles: true, cancelable: true, view: win }));
  if (overlayEl.hidden) throw new Error('outside: a press inside the detail closed it');
  const topbarTitle = d.querySelector('.topbar .doc-title') || d.querySelector('.topbar');
  topbarTitle.dispatchEvent(new win.MouseEvent('pointerdown', { bubbles: true, cancelable: true, view: win }));
  if (!overlayEl.hidden) throw new Error('outside: a press on the page top bar did not close the detail');
  ok('static  a press outside the detail closes it, on the top bar too; a press inside does not');

  // the CSS really centres the popup, widens it and draws no shadow or gradient
  const css = fs.readFileSync(CSS, 'utf8');
  const popupRule = /\.popup\s*\{([^}]*)\}/.exec(css);
  if (!popupRule) throw new Error('css: no .popup rule');
  for (const want of [/width:\s*min\(88vw,\s*960px\)/, /position:\s*fixed/, /left:\s*50%/, /top:\s*50%/, /translate\(-50%,\s*-50%\)/]) {
    if (!want.test(popupRule[1])) throw new Error(`css: the .popup rule lacks ${want}`);
  }
  if (/box-shadow/.test(popupRule[1])) throw new Error('css: the popup has a shadow');
  if (/gradient\(/.test(css)) throw new Error('css: a gradient is drawn');
  const topbarRule = /\.topbar\s*\{([^}]*)\}/.exec(css);
  const overlayRule = /\.popup-overlay\s*\{([^}]*)\}/.exec(css);
  const zOf = (rule) => Number(((rule && /z-index:\s*(\d+)/.exec(rule[1])) || [])[1] || 0);
  if (!topbarRule || !overlayRule) throw new Error('css: no .topbar or .popup-overlay rule');
  if (!(zOf(topbarRule) > zOf(overlayRule))) throw new Error(`css: the page's top bar (z ${zOf(topbarRule)}) is not above the detail overlay (z ${zOf(overlayRule)})`);
  ok('static  the .popup rule is fixed, centred, 88vw wide (max 960px), no shadow or gradient; the top bar sits above it');

  // bottom: the sample sessions draw as tabs, and + adds one
  const tabs = d.querySelectorAll('[data-term-tab]');
  if (tabs.length !== 4) throw new Error(`bottom: ${tabs.length} terminal tabs, want 4 (Term 1, Term 2, attach, Run)`);
  const add = d.querySelector('[data-term-add]');
  if (!add) throw new Error('bottom: no + control');
  click(win, add);
  if (d.querySelectorAll('[data-term-tab]').length !== 5) throw new Error('bottom: + did not add a fifth tab');
  ok('static  the bottom holds four tabs (two shells, attach, Run), and + adds a fifth');

  // section names are off by default; the toggle shows them
  if (d.body.classList.contains('show-sections')) throw new Error('sections: names are on by default');
  if (!/\.sec-label\s*\{\s*display:\s*none/.test(css)) throw new Error('css: .sec-label is not hidden by default');
  const toggle = d.getElementById('section-toggle');
  if (!toggle) throw new Error('sections: no Section names toggle');
  click(win, toggle);
  if (!d.body.classList.contains('show-sections')) throw new Error('sections: the toggle did not show the names');
  if (toggle.getAttribute('aria-pressed') !== 'true') throw new Error('sections: the toggle is not pressed');
  click(win, toggle);
  ok('static  Section names are off by default and a toggle shows them');

  // the theme switch: Mac by default, Day and Night override it
  const root = d.documentElement;
  if (root.hasAttribute('data-theme')) throw new Error(`theme: the page starts on ${root.getAttribute('data-theme')}, want the Mac`);
  click(win, d.querySelector('[data-theme-btn="day"]'));
  if (root.getAttribute('data-theme') !== 'day') throw new Error('theme: Day did not set data-theme=day');
  click(win, d.querySelector('[data-theme-btn="night"]'));
  if (root.getAttribute('data-theme') !== 'night') throw new Error('theme: Night did not set data-theme=night');
  click(win, d.querySelector('[data-theme-btn="mac"]'));
  if (root.hasAttribute('data-theme')) throw new Error('theme: Mac did not return to the Mac');
  ok('static  the theme switch: Mac by default, Day and Night override it');

  // All parts: every kind and every popup, under day and under night
  click(win, d.querySelector('[data-mode="all"]'));
  const all = d.getElementById('all-parts');
  if (!all || all.hidden) throw new Error('All parts: the mode did not open');
  for (const theme of ['day', 'night']) {
    for (const kind of K.kinds) {
      if (!all.querySelector(`[data-theme="${theme}"] [data-kind="${kind}"]`)) throw new Error(`All parts (${theme}): no card or tile for ${kind}`);
    }
    for (const kind of K.popupKinds) {
      const holder = all.querySelector(`[data-popup-for="${kind}"] [data-theme="${theme}"] [data-kind="${kind}"]`);
      if (!holder) throw new Error(`All parts (${theme}): no ${kind} popup`);
      const got = listOf(holder).split(',').filter(Boolean);
      if (!same(got, K.sections[kind])) throw new Error(`All parts (${theme}): ${kind} popup sections ${got.join(',')}`);
    }
  }
  ok(`static  All parts holds every kind (${K.kinds.length}) and every popup (${K.popupKinds.length}), day beside night`);

  // every badge in the plan's map is on the page with its word
  for (const key of Object.keys(K.badges)) {
    const node = all.querySelector(`[data-badge="${key}"]`);
    if (!node) throw new Error(`badges: ${key} is not in All parts`);
    if (!node.textContent.includes(K.badges[key].word)) throw new Error(`badges: ${key} does not show its word "${K.badges[key].word}"`);
  }
  ok(`static  All parts shows every status badge (${Object.keys(K.badges).length}) with its word`);

  // a button's five looks
  for (const look of ['rest', 'hover', 'pressed', 'off', 'focused']) {
    if (!all.querySelector(`[data-btnstate="${look}"]`)) throw new Error(`buttons: no ${look} look in All parts`);
  }
  ok('static  All parts shows a button at rest, hover, pressed, off and focused');

  // States: each picked state sets its marker and shows its words
  click(win, d.querySelector('[data-mode="states"]'));
  for (const s of K.states) {
    const btn = d.querySelector(`[data-state-btn="${s}"]`);
    if (!btn) throw new Error(`States: no button for ${s}`);
    click(win, btn);
    const app = d.getElementById('app');
    if (app.getAttribute('data-state') !== s) throw new Error(`States: ${s} did not set the data-state marker (got ${app.getAttribute('data-state')})`);
    const banner = d.getElementById('state-banner');
    if (!banner || banner.hidden) throw new Error(`States: ${s} shows no state line`);
    if (banner.getAttribute('data-state') !== s) throw new Error(`States: the line's marker is ${banner.getAttribute('data-state')}, want ${s}`);
    if (!banner.textContent.includes(K.stateInfo[s].words)) throw new Error(`States: ${s} does not show its words`);
  }
  ok(`static  each of the ${K.states.length} states shows its marker and its words`);

  // contrast, both themes
  checkContrast();

  // no remote resource but feedback.js's own server calls
  const html = fs.readFileSync(PAGE, 'utf8');
  const tags = html.match(/<(?:script|link|img|iframe|source)\b[^>]*>/gi) || [];
  for (const tag of tags) {
    const ref = /\b(?:src|href)\s*=\s*["']([^"']+)["']/i.exec(tag);
    if (!ref) continue;
    if (/^(https?:)?\/\//i.test(ref[1])) throw new Error(`remote: the page loads ${ref[1]}`);
  }
  if (/url\(\s*["']?(https?:)?\/\//i.test(css) || /@import\s+(?:url\()?\s*["']?(https?:)?\/\//i.test(css)) {
    throw new Error('remote: the stylesheet reaches a remote host');
  }
  ok('static  the page loads no remote resource but feedback.js\'s own server calls');
}

/* ------------------------------------------------------------------ browser */

async function browserStructure(page) {
  return page.evaluate(() => {
    const errs = [];
    const K = window.KEEL_W3;
    const d = document;
    const sections = (n) => Array.prototype.slice.call(n.children)
      .filter((c) => c.hasAttribute && c.hasAttribute('data-section'))
      .map((c) => c.getAttribute('data-section'));
    const eq = (a, b) => a.join(',') === b.join(',');
    const click = (el) => el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
    const close = () => { const b = d.getElementById('popup-close'); if (b) click(b); };
    const popupCheck = (kind, label) => {
      const p = d.querySelector('[data-panel="popup"]');
      if (!p || p.parentElement.hidden) { errs.push(`${label}: no open popup`); return null; }
      if (p.getAttribute('data-kind') !== kind) errs.push(`${label}: data-kind ${p.getAttribute('data-kind')}, want ${kind}`);
      if (p.getAttribute('data-centred') !== 'true') errs.push(`${label}: not marked centred`);
      const w = p.getAttribute('data-width') || '';
      const m = /^(\d+(?:\.\d+)?)vw$/.exec(w);
      if (!m || Number(m[1]) <= 50) errs.push(`${label}: width ${w} is not wider than half the window`);
      if (!eq(sections(p), K.sections[kind])) errs.push(`${label}: sections ${sections(p).join(',')}`);
      return p;
    };

    for (const name of ['left', 'main', 'right', 'bottom']) {
      const el = d.querySelector(`[data-panel="${name}"]`);
      if (!el || !el.textContent.trim()) errs.push(`${name}: empty or missing`);
    }
    const epics = K.items.filter((it) => it.type === 'epic');
    for (const epic of epics) {
      const card = d.querySelector(`[data-panel="left"] .epic-card[data-root="${epic.code}"]`);
      if (!card) { errs.push(`left: no card for ${epic.code}`); continue; }
      if (!eq(sections(card), K.sections['card-epic'])) errs.push(`left: ${epic.code} sections ${sections(card).join(',')}`);
      click(card);
      const tiles = Array.prototype.slice.call(d.querySelectorAll('[data-panel="main"] [data-tile]')).map((n) => n.getAttribute('data-tile'));
      if (!tiles.includes(epic.code)) errs.push(`main: ${epic.code} draws no root`);
      for (const p of K.children(epic.code)) if (!tiles.includes(p.code)) errs.push(`main: ${epic.code} draws no ${p.code}`);
    }
    if (d.querySelector('[data-panel="main"] [data-view="board"]')) errs.push('main: a Board control is drawn');

    const notices = K.notices.slice().sort((a, b) => String(b.ts).localeCompare(String(a.ts)));
    const cards = d.querySelectorAll('[data-panel="right"] [data-notice]');
    if (cards.length !== notices.length) errs.push(`right: ${cards.length} notice cards, want ${notices.length}`);
    let last = null;
    for (const card of cards) {
      if (last !== null && String(last) < String(card.getAttribute('data-ts'))) errs.push('right: notices are not newest first');
      last = card.getAttribute('data-ts');
      if (!eq(sections(card), K.sections['card-notice'])) errs.push(`right: ${card.getAttribute('data-notice')} sections`);
    }

    click(d.querySelector('[data-panel="left"] .epic-card[data-root="E-APPUI"]'));
    click(d.querySelector('[data-panel="main"] [data-tile="E-APPUI"]'));
    popupCheck('epic', 'epic popup'); close();
    click(d.querySelector('[data-panel="main"] [data-tile="E-APPUI.W2"]'));
    popupCheck('wu', 'wu popup'); close();
    click(d.querySelector('[data-panel="left"] .epic-card[data-root="E-DOCFIX"]'));
    click(d.querySelector('[data-panel="main"] [data-tile="E-DOCFIX.S1"]'));
    popupCheck('step', 'step popup'); close();
    for (const n of notices) {
      click(d.querySelector(`[data-panel="right"] [data-notice="${n.id}"]`));
      popupCheck('notice', `notice popup ${n.id}`); close();
    }
    click(d.querySelector('#project-menu [data-project-settings]'));
    popupCheck('project', 'project popup'); close();

    if (d.querySelectorAll('[data-term-tab]').length !== 4) errs.push('bottom: not four tabs');
    const add = d.querySelector('[data-term-add]');
    if (!add) errs.push('bottom: no + control');
    else { click(add); if (d.querySelectorAll('[data-term-tab]').length !== 5) errs.push('bottom: + did not add a fifth tab'); }

    click(d.querySelector('[data-mode="all"]'));
    const all = d.getElementById('all-parts');
    if (!all || all.hidden) errs.push('All parts: the mode did not open');
    else {
      for (const theme of ['day', 'night']) {
        for (const kind of K.kinds) if (!all.querySelector(`[data-theme="${theme}"] [data-kind="${kind}"]`)) errs.push(`All parts (${theme}): no ${kind}`);
        for (const kind of K.popupKinds) {
          const holder = all.querySelector(`[data-popup-for="${kind}"] [data-theme="${theme}"] [data-kind="${kind}"]`);
          if (!holder) errs.push(`All parts (${theme}): no ${kind} popup`);
          else if (!eq(sections(holder), K.sections[kind])) errs.push(`All parts (${theme}): ${kind} popup sections`);
        }
      }
    }

    click(d.querySelector('[data-mode="states"]'));
    for (const s of K.states) {
      const btn = d.querySelector(`[data-state-btn="${s}"]`);
      if (!btn) { errs.push(`States: no button for ${s}`); continue; }
      click(btn);
      if (d.getElementById('app').getAttribute('data-state') !== s) errs.push(`States: ${s} marker`);
      const banner = d.getElementById('state-banner');
      if (!banner || banner.hidden || !banner.textContent.includes(K.stateInfo[s].words)) errs.push(`States: ${s} words`);
    }
    click(d.querySelector('[data-mode="screen"]'));
    return errs;
  });
}

function watchErrors(page) {
  const errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const text = msg.text();
    const loc = (typeof msg.location === 'function' && msg.location()) || {};
    const url = loc.url || '';
    // feedback.js's own server calls are the page's only network use and a 404
    // for a page not yet registered is not a page error; match on the request
    // URL, because the console text of a failed resource carries no URL.
    if (/htmldoc\.wfomobile\.com/.test(url) || /htmldoc\.wfomobile\.com/.test(text)) return;
    if (/favicon/.test(url) || /favicon/.test(text)) return;
    errors.push(`console: ${text}${url ? ' @ ' + url : ''}`);
  });
  return errors;
}

async function proof1(browser) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = watchErrors(page);
  try {
    await page.goto(pageUrl(), { waitUntil: 'load' });
    await page.waitForTimeout(400);
    if (errors.length) throw new Error(errors.join(' | '));
    const structural = await browserStructure(page);
    if (structural.length) throw new Error(structural.join(' | '));
    await page.reload({ waitUntil: 'load' });
    await page.waitForTimeout(350);
    if (errors.length) throw new Error(errors.join(' | '));

    for (const p of ['left', 'main', 'right', 'bottom']) {
      const el = page.locator(`[data-panel="${p}"]`);
      if (await el.count() !== 1) throw new Error(`${p}: panel count ${await el.count()}`);
      if (!(await el.innerText()).trim()) throw new Error(`${p}: panel is empty`);
    }

    const roots = page.locator('[data-panel="left"] .epic-card[data-root]');
    if (await roots.count() !== 3) throw new Error(`left: ${await roots.count()} epic cards`);
    for (const code of ['E-APPUI', 'E-SANDTRIM', 'E-DOCFIX']) {
      await page.locator(`[data-panel="left"] .epic-card[data-root="${code}"]`).click();
      await page.waitForTimeout(80);
      if (await page.locator('[data-panel="main"] [data-tile]').count() < 2) throw new Error(`main: ${code} draws too few nodes`);
    }
    if (await page.locator('[data-panel="main"] .epic-card, [data-view="board"]').count()) throw new Error('main: a Board control is drawn');

    await page.locator('[data-panel="left"] .epic-card[data-root="E-APPUI"]').click();
    await page.locator('[data-panel="main"] [data-tile="E-APPUI.W2"]').click();
    const popup = page.locator('[data-panel="popup"]');
    await popup.waitFor({ state: 'visible' });
    const box = await popup.boundingBox();
    if (!box) throw new Error('popup: no box');
    if (Math.abs((box.x + box.width / 2) - 720) > 24) throw new Error(`popup: centre x ${Math.round(box.x + box.width / 2)}, want 720`);
    if (Math.abs((box.y + box.height / 2) - 450) > 40) throw new Error(`popup: centre y ${Math.round(box.y + box.height / 2)}, want 450`);
    if (box.width <= 720) throw new Error(`popup: width ${Math.round(box.width)} is not wider than half the window`);
    if (await popup.locator('text=Pin').count()) throw new Error('popup: it has a Pin control');
    await page.keyboard.press('Escape');
    if (await popup.isVisible()) throw new Error('popup: it did not close on Esc');
    await page.locator('[data-panel="main"] [data-tile="E-APPUI.W2"]').click();
    await page.mouse.click(700, 8);
    if (await popup.isVisible()) throw new Error('popup: it did not close on an outside press');

    await page.locator('#pin-notices').click();
    await page.locator('#pin-bottom').click();
    await page.keyboard.press('Escape');
    if (await page.locator('[data-panel="right"]').evaluate((el) => el.classList.contains('right-folded'))) throw new Error('pinned notices closed on Esc');
    if (await page.locator('[data-panel="bottom"]').evaluate((el) => el.classList.contains('folded'))) throw new Error('pinned terminals folded on Esc');
    await page.locator('[data-panel="left"] .epic-card[data-root="E-SANDTRIM"]').click();
    if (await page.locator('[data-panel="right"]').evaluate((el) => el.classList.contains('right-folded'))) throw new Error('pinned notices closed on another root');
    if (await page.locator('[data-panel="bottom"]').evaluate((el) => el.classList.contains('folded'))) throw new Error('pinned terminals closed on another root');
    await page.locator('#pin-notices').click();
    await page.locator('#pin-bottom').click();
    await page.keyboard.press('Escape');
    if (!(await page.locator('[data-panel="right"]').evaluate((el) => el.classList.contains('right-folded')))) throw new Error('unpinned notices did not close on Esc');
    if (!(await page.locator('[data-panel="bottom"]').evaluate((el) => el.classList.contains('folded')))) throw new Error('unpinned terminals did not fold on Esc');
    await page.locator('#fold-notices').click();
    await page.mouse.click(700, 8);
    if (!(await page.locator('[data-panel="right"]').evaluate((el) => el.classList.contains('right-folded')))) throw new Error('unpinned notices did not close on an outside press');
    await page.locator('#fold-bottom').click();
    await page.mouse.click(700, 8);
    if (!(await page.locator('[data-panel="bottom"]').evaluate((el) => el.classList.contains('folded')))) throw new Error('unpinned terminals did not close on an outside press');

    await page.locator('[data-panel="left"] .epic-card[data-root="E-APPUI"]').click();
    await page.waitForTimeout(80);
    const node = page.locator('[data-panel="main"] [data-tile="E-APPUI.W1"]');
    const before = await node.boundingBox();
    await page.mouse.move(before.x + 40, before.y + 20);
    await page.mouse.down();
    await page.mouse.move(before.x + 140, before.y + 90, { steps: 8 });
    await page.mouse.up();
    const after = await node.boundingBox();
    if (Math.abs(after.x - before.x) < 50) throw new Error('main: a tile did not drag');

    // screenshots: Screen, All parts and each state, once per theme
    let shots = 0;
    for (const theme of ['day', 'night']) {
      // The States pass ends on gone-item, which opens its detail; close it so
      // it neither covers the next theme's controls nor blurs its screenshot.
      await page.keyboard.press('Escape');
      await page.locator(`[data-theme-btn="${theme}"]`).click();
      await page.locator('[data-mode="screen"]').click();
      await page.waitForTimeout(150);
      await page.screenshot({ path: path.join(TMP, `keel-e-appui-w3-screen-${theme}.png`) }); shots++;
      await page.locator('[data-mode="all"]').click();
      await page.waitForTimeout(150);
      await page.screenshot({ path: path.join(TMP, `keel-e-appui-w3-all-parts-${theme}.png`), fullPage: true }); shots++;
      await page.locator('[data-mode="states"]').click();
      for (const s of ['no-project', 'router-off', 'router-not-heard', 'empty-epic', 'loading', 'read-error', 'run-in-progress', 'run-failed', 'gone-item']) {
        await page.locator(`[data-state-btn="${s}"]`).click();
        await page.waitForTimeout(100);
        await page.screenshot({ path: path.join(TMP, `keel-e-appui-w3-state-${s}-${theme}.png`) }); shots++;
      }
    }
    if (errors.length) throw new Error(errors.join(' | '));
    ok(`1  screen, popup, pins, drag, both themes   ok (${shots} screenshots in $TMPDIR)`);
  } catch (err) {
    bad(`1  screen: ${err.message}`);
  } finally {
    await page.close();
  }
}

async function curlJson(args) {
  const out = execFileSync('curl', ['-sS', '--max-time', '20', ...args], { encoding: 'utf8' });
  return JSON.parse(out);
}

async function proof2(browser) {
  const stamp = new Date().toISOString();
  const words = `W3 check ${stamp}`;
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = watchErrors(page);
  let commentId = null;
  try {
    await page.goto(pageUrl(`htmldoc=${CHECK_DOC}`), { waitUntil: 'load' });
    await page.waitForTimeout(300);
    await page.locator('#feedback-pill').click();
    await page.waitForFunction(() => !!document.querySelector('[data-c="main"] > .fb-comment-btn'));
    await page.locator('[data-c="main"] > .fb-comment-btn').click();
    await page.locator('#fb-words').fill(words);
    await page.locator('#fb-image').fill(IMAGE);
    await page.waitForTimeout(150);
    const post = page.waitForResponse((r) =>
      r.url().includes(`/api/docs/${CHECK_DOC}/comments`) && r.request().method() === 'POST',
      { timeout: 15000 });
    await page.locator('#fb-save').click();
    const response = await post;
    if (!response.ok()) throw new Error(`POST answered ${response.status()}`);
    await page.waitForFunction(() => !document.getElementById('fb-box'), { timeout: 5000 });

    const comments = await curlJson([`${SERVER}/api/docs/${CHECK_DOC}/comments`]);
    const found = comments.filter((c) => typeof c.text === 'string' && c.text.startsWith('W3 check '));
    if (!found.length) throw new Error('the saved comment is not in the check doc');
    const comment = found.sort((a, b) => String(b.ts).localeCompare(String(a.ts)))[0];
    commentId = comment.id;
    if (comment.section !== 'main') throw new Error(`section is ${comment.section}, want main`);
    const tail = `\n\nimage: ${IMAGE}`;
    if (!comment.text.endsWith(tail)) throw new Error(`text does not end with "image: ${IMAGE}"`);
    const storedPath = comment.text.slice(comment.text.lastIndexOf('image: ') + 7).trim();
    if (storedPath !== IMAGE) throw new Error(`stored path ${storedPath} is not ${IMAGE}`);
    const head = fs.readFileSync(storedPath).subarray(0, 8);
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    if (!head.equals(png)) throw new Error('the file at that path is not a PNG');

    const patched = await curlJson([
      '-X', 'PATCH', `${SERVER}/api/docs/${CHECK_DOC}/comments/${comment.id}`,
      '-H', 'Content-Type: application/json',
      '-d', JSON.stringify({ status: 'resolved', reply: 'W3 check: the feedback round trip is proven; resolving the check comment.' })
    ]);
    if (patched.status !== 'resolved') throw new Error('the check comment did not resolve');
    if (errors.length) throw new Error(errors.join(' | '));
    ok(`2  feedback round trip   ok (comment ${comment.id}, resolved)`);
  } catch (err) {
    bad(`2  feedback round trip: ${err.message}`);
    if (commentId) {
      try {
        await curlJson(['-X', 'PATCH', `${SERVER}/api/docs/${CHECK_DOC}/comments/${commentId}`,
          '-H', 'Content-Type: application/json',
          '-d', JSON.stringify({ status: 'resolved', reply: 'W3 check: the round trip failed after saving; resolving the check comment.' })]);
      } catch { /* leave it open; the report names it */ }
    }
  } finally {
    await page.close();
  }
}

function proof3() {
  try {
    const buf = fs.readFileSync(IMAGE);
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    if (!buf.subarray(0, 8).equals(png)) throw new Error('not a PNG');
    const width = buf.readUInt32BE(16);
    const height = buf.readUInt32BE(20);
    ok(`3  image read            ok (${IMAGE}, ${width}x${height} PNG)`);
  } catch (err) {
    bad(`3  image read: ${err.message}`);
  }
}

async function launch(chromium) {
  try {
    return await chromium.launch({ headless: true });
  } catch (err) {
    if (!/Executable doesn't exist/.test(String(err.message))) throw err;
    const cache = path.join(os.homedir(), 'Library/Caches/ms-playwright');
    if (!fs.existsSync(cache)) throw err;
    const builds = fs.readdirSync(cache).filter((n) => n.startsWith('chromium_headless_shell-')).sort().reverse();
    for (const build of builds) {
      const bin = path.join(cache, build, 'chrome-headless-shell-mac-arm64', 'chrome-headless-shell');
      if (fs.existsSync(bin)) {
        console.log(`note: using the installed headless shell ${build} (the app's Playwright expects another revision)`);
        return await chromium.launch({ headless: true, executablePath: bin });
      }
    }
    throw err;
  }
}

/* -------------------------------------------------------------------- main */

const isStatic = process.argv.includes('--static');
if (isStatic) {
  let dom;
  try {
    const loaded = await loadJsdom();
    dom = loaded.dom;
    checkStatic(dom, loaded.errors);
  } catch (err) {
    bad(`static: ${err.message}`);
  } finally {
    if (dom) dom.window.close();
  }
  if (failures) { console.error(`\n${failures} static check(s) failed`); process.exit(1); }
  console.log('\nall static checks passed');
  process.exit(0);
}

let chromium;
try {
  ({ chromium } = requireApp('playwright'));
} catch (err) {
  console.error(`blocked: ${RUN_CMD} cannot load Playwright from app/node_modules — ${err.message}`);
  process.exit(2);
}

let browser = null;
try {
  browser = await launch(chromium);
} catch (err) {
  const msg = String(err.message || err);
  const line = msg.split('\n').find((l) => /Permission denied|FATAL|Executable doesn't exist|Operation not permitted/.test(l)) || msg.split('\n')[0];
  bad(`1  screen: headless Chromium did not launch in this sandbox — ${line.trim()}`);
  bad('2  feedback round trip: not run (it needs Chromium)');
  console.error(`\nblocked: \`${RUN_CMD}\` cannot launch Chromium here. Re-run it outside the sandbox, or approve an exception, to get proofs 1 and 2.`);
  proof3();
  console.error(`\n${failures} proof(s) failed or blocked`);
  process.exit(2);
}
try {
  await proof1(browser);
  await proof2(browser);
  proof3();
} finally {
  await browser.close();
}

if (failures) { console.error(`\n${failures} proof(s) failed`); process.exit(1); }
console.log('\nall three proofs passed');
