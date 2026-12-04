#!/usr/bin/env node
/* The E-APPUI.W2 skeleton's check. Run from the worktree's root.
 *
 *   node docs/work/e-appui-w2/check.mjs --static
 *     offline, in jsdom from app/node_modules (createRequire on app/package.json;
 *     nothing installed). The page loads with no script error; the four panels
 *     are non-empty; the left holds one card per sample epic, each card's
 *     data-section list matching the plan's details.section-ids; a click on
 *     each epic fills the main with its parts and no Board control; the right
 *     holds one notice card per sample notice, newest first; a click on each
 *     kind's tile or notice card opens the centred, wide popup with that
 *     kind's sections in order; the bottom holds two tabs and a + adds a third;
 *     All parts holds a card or tile per kind and a popup per popup kind; each
 *     state, picked in States mode, sets its data-state marker and its words.
 *
 *   node docs/work/e-appui-w2/check.mjs
 *     the same screen steps in the app's Playwright Chromium at 1440x900,
 *     plus the popup's real geometry (centred, wider than half the window),
 *     the pins (right and bottom survive Esc and another root when pinned,
 *     close when not), a node drag, and a screenshot of each mode and state in
 *     $TMPDIR; then proof 2, the feedback round trip on the W1 check doc, and
 *     proof 3, the image read. A refusal of Chromium or the htmldoc host is
 *     reported and stops; it is never routed around.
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
const PAGE = path.join(ROOT, 'skeleton.html');
const CSS = path.join(ROOT, 'skeleton.css');
const RUN_CMD = 'node docs/work/e-appui-w2/check.mjs';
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
  await new Promise((resolve) => setTimeout(resolve, 250));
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

function checkStatic(dom, errors) {
  const win = dom.window;
  const d = win.document;
  const K = win.KEEL_W2;
  if (!K) throw new Error('sample-data.js did not declare window.KEEL_W2');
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
    const got = listOf(card);
    if (got !== K.sections['card-epic'].join(',')) throw new Error(`left: ${epic.code} sections ${got}`);
    if (card.getAttribute('data-kind') !== 'epic') throw new Error(`left: ${epic.code} is not data-kind epic`);
    if (d.querySelector(`[data-panel="left"] [data-notice]`)) throw new Error('left: a notice card is in the left');
  }
  ok(`static  the left holds ${epics.length} epic cards in order, and no notice`);

  // each epic draws its graph; there is no Board control
  for (const epic of epics) {
    click(win, d.querySelector(`[data-panel="left"] .epic-card[data-root="${epic.code}"]`));
    const tiles = Array.from(d.querySelectorAll('[data-panel="main"] [data-tile]')).map((n) => n.getAttribute('data-tile'));
    const parts = epic.code === 'E-DOCFIX' ? K.children(epic.code).map((p) => p.code) : K.children(epic.code).map((p) => p.code);
    if (!tiles.includes(epic.code)) throw new Error(`main: picking ${epic.code} draws no root node`);
    for (const code of parts) if (!tiles.includes(code)) throw new Error(`main: picking ${epic.code} draws no node for ${code}`);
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

  // the CSS really centres the popup and makes it wide
  const css = fs.readFileSync(CSS, 'utf8');
  const popupRule = /\.popup\s*\{([^}]*)\}/.exec(css);
  if (!popupRule) throw new Error('css: no .popup rule');
  for (const want of [/width:\s*min\(880px,\s*88vw\)/, /position:\s*fixed/, /left:\s*50%/, /top:\s*50%/, /translate\(-50%,\s*-50%\)/]) {
    if (!want.test(popupRule[1])) throw new Error(`css: the .popup rule lacks ${want}`);
  }
  ok('static  the .popup rule is fixed, centred and 88vw wide');

  // bottom: two tabs, + adds a third
  const tabs = d.querySelectorAll('[data-term-tab]');
  if (tabs.length !== 2) throw new Error(`bottom: ${tabs.length} terminal tabs, want 2`);
  const add = d.querySelector('[data-term-add]');
  if (!add) throw new Error('bottom: no + control');
  click(win, add);
  if (d.querySelectorAll('[data-term-tab]').length !== 3) throw new Error('bottom: + did not add a third tab');
  ok('static  the bottom holds two tabs, and + adds a third');

  // All parts: a card or tile per kind, a popup per popup kind
  click(win, d.querySelector('[data-mode="all"]'));
  const all = d.getElementById('all-parts');
  if (!all || all.hidden) throw new Error('All parts: the mode did not open');
  for (const kind of K.kinds) {
    if (!all.querySelector(`[data-kind="${kind}"]`)) throw new Error(`All parts: no card or tile for ${kind}`);
  }
  for (const kind of K.popupKinds) {
    const holder = all.querySelector(`[data-popup-for="${kind}"] [data-kind="${kind}"]`);
    if (!holder) throw new Error(`All parts: no ${kind} popup`);
    const got = listOf(holder).split(',').filter(Boolean);
    if (!same(got, K.sections[kind])) throw new Error(`All parts: ${kind} popup sections ${got.join(',')}`);
  }
  ok(`static  All parts holds every kind (${K.kinds.length}) and every popup (${K.popupKinds.length})`);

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
}

/* ------------------------------------------------------------------ browser */

/* The static proof's steps again, in the real browser (the plan's proof 1). */
async function browserStructure(page) {
  return page.evaluate(() => {
    const errs = [];
    const K = window.KEEL_W2;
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
    if (Array.prototype.some.call(d.querySelectorAll('button'), (b) => /^board$/i.test(b.textContent.trim()))) errs.push('main: a Board button is drawn');

    const notices = K.notices.slice().sort((a, b) => String(b.ts).localeCompare(String(a.ts)));
    const cards = d.querySelectorAll('[data-panel="right"] [data-notice]');
    if (cards.length !== notices.length) errs.push(`right: ${cards.length} notice cards, want ${notices.length}`);
    let last = null;
    for (const card of cards) {
      if (last !== null && String(last) < String(card.getAttribute('data-ts'))) errs.push('right: notices are not newest first');
      last = card.getAttribute('data-ts');
      if (!eq(sections(card), K.sections['card-notice'])) errs.push(`right: ${card.getAttribute('data-notice')} sections`);
    }

    const appui = K.item('E-APPUI');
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
    void appui;

    if (d.querySelectorAll('[data-term-tab]').length !== 2) errs.push('bottom: not two tabs');
    const add = d.querySelector('[data-term-add]');
    if (!add) errs.push('bottom: no + control');
    else { click(add); if (d.querySelectorAll('[data-term-tab]').length !== 3) errs.push('bottom: + did not add a third tab'); }

    click(d.querySelector('[data-mode="all"]'));
    const all = d.getElementById('all-parts');
    if (!all || all.hidden) errs.push('All parts: the mode did not open');
    else {
      for (const kind of K.kinds) if (!all.querySelector(`[data-kind="${kind}"]`)) errs.push(`All parts: no card or tile for ${kind}`);
      for (const kind of K.popupKinds) {
        const holder = all.querySelector(`[data-popup-for="${kind}"] [data-kind="${kind}"]`);
        if (!holder) errs.push(`All parts: no ${kind} popup`);
        else if (!eq(sections(holder), K.sections[kind])) errs.push(`All parts: ${kind} popup sections`);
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

function watchErrors(page) {  const errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const text = msg.text();
    if (text.includes('htmldoc.wfomobile.com')) return;
    if (text.includes('favicon')) return;
    errors.push(`console: ${text}`);
  });
  return errors;
}

async function proof1(browser, chromium) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = watchErrors(page);
  try {
    await page.goto(pageUrl(), { waitUntil: 'load' });
    await page.waitForTimeout(350);
    if (errors.length) throw new Error(errors.join(' | '));
    const structural = await browserStructure(page);
    if (structural.length) throw new Error(structural.join(' | '));
    // a fresh page for the geometry, the pins, the drag and the screenshots
    await page.reload({ waitUntil: 'load' });
    await page.waitForTimeout(300);
    if (errors.length) throw new Error(errors.join(' | '));

    for (const p of ['left', 'main', 'right', 'bottom']) {
      const el = page.locator(`[data-panel="${p}"]`);
      if (await el.count() !== 1) throw new Error(`${p}: panel count ${await el.count()}`);
      if (!(await el.innerText()).trim()) throw new Error(`${p}: panel is empty`);
    }

    // epics, graphs and the absent Board
    const roots = page.locator('[data-panel="left"] .epic-card[data-root]');
    if (await roots.count() !== 3) throw new Error(`left: ${await roots.count()} epic cards`);
    for (const code of ['E-APPUI', 'E-SANDTRIM', 'E-DOCFIX']) {
      await page.locator(`[data-panel="left"] .epic-card[data-root="${code}"]`).click();
      await page.waitForTimeout(80);
      if (await page.locator('[data-panel="main"] [data-tile]').count() < 2) throw new Error(`main: ${code} draws too few nodes`);
    }
    if (await page.locator('[data-panel="main"] .epic-card, [data-view="board"]').count()) throw new Error('main: a Board control is drawn');

    // the popup's geometry: centred, wider than half the window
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
    await page.mouse.click(700, 8); // the top bar, an outside press
    if (await popup.isVisible()) throw new Error('popup: it did not close on an outside press');

    // pins: the right and the bottom survive Esc and another root when pinned;
    // unpinned they close on Esc and on an outside press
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

    // a node drags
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

    // the screenshot of each mode and state
    await page.locator('[data-mode="screen"]').click();
    await page.waitForTimeout(120);
    await page.screenshot({ path: path.join(TMP, 'keel-e-appui-w2-screen.png') });
    await page.locator('[data-mode="all"]').click();
    await page.waitForTimeout(120);
    await page.screenshot({ path: path.join(TMP, 'keel-e-appui-w2-all-parts.png'), fullPage: true });
    await page.locator('[data-mode="states"]').click();
    for (const s of ['no-project', 'router-off', 'router-not-heard', 'empty-epic', 'loading', 'read-error', 'run-in-progress', 'run-failed', 'gone-item']) {
      await page.locator(`[data-state-btn="${s}"]`).click();
      await page.waitForTimeout(100);
      await page.screenshot({ path: path.join(TMP, `keel-e-appui-w2-state-${s}.png`) });
    }
    if (errors.length) throw new Error(errors.join(' | '));
    ok('1  screen, popup, pins, drag   ok (11 screenshots in $TMPDIR)');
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
  const words = `W2 check ${stamp}`;
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = watchErrors(page);
  let commentId = null;
  try {
    await page.goto(pageUrl(`htmldoc=${CHECK_DOC}`), { waitUntil: 'load' });
    await page.waitForTimeout(250);
    await page.locator('#feedback-pill').click();
    const blockBtn = page.locator('[data-c="main"] > .fb-comment-btn');
    await page.waitForFunction(() => !!document.querySelector('[data-c="main"] > .fb-comment-btn'));
    await blockBtn.click();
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
    const found = comments.filter((c) => typeof c.text === 'string' && c.text.startsWith('W2 check '));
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
      '-d', JSON.stringify({ status: 'resolved', reply: 'W2 check: the feedback round trip is proven; resolving the check comment.' })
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
          '-d', JSON.stringify({ status: 'resolved', reply: 'W2 check: the round trip failed after saving; resolving the check comment.' })]);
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
  await proof1(browser, chromium);
  await proof2(browser);
  proof3();
} finally {
  await browser.close();
}

if (failures) { console.error(`\n${failures} proof(s) failed`); process.exit(1); }
console.log('\nall three proofs passed');
