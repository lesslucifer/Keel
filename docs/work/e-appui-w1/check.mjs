#!/usr/bin/env node
/* The E-APPUI.W1 mockups' check: three proofs, run with `node check.mjs` from
 * the worktree's root. Nothing is installed: Playwright comes from app/node_modules,
 * resolved through createRequire from app/package.json.
 *
 *   proof 1: each page opens from file:// with no page error and no console error;
 *            each variant has the four non-empty panels and the sample epics in
 *            the left panel; picking the second epic changes the main panel, a
 *            click on a tile fills the right panel; a screenshot of each lands
 *            in $TMPDIR.
 *   proof 2: one feedback round trip against the fixed check doc (never the
 *            owner's mockup docs): saved from v1-grid.html, read back by curl,
 *            its image path found and the file a PNG; then resolved, never deleted.
 *   proof 3: the builder reads check.png by its absolute path with its own file
 *            tool (recorded in the WU result; this script proves the bytes).
 *
 * A refusal of the htmldoc host or of headless Chromium is reported and that
 * proof stops; it is never routed around.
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
const { chromium } = requireApp('playwright');

const SERVER = 'https://htmldoc.wfomobile.com';
const CHECK_DOC = '6b1181b29f34851f0dfb3948'; // Keel — E-APPUI.W1 feedback check
const IMAGE = path.join(ROOT, 'check.png');   // absolute, under the owner's home
const TMP = process.env.TMPDIR || os.tmpdir();

let failures = 0;
function ok(msg) { console.log(`proof ${msg}`); }
function bad(msg) { failures++; console.error(`FAIL ${msg}`); }

function fileUrl(name, query) {
  const u = pathToFileURL(path.join(ROOT, name));
  if (query) u.search = query;
  return u.href;
}

async function curlJson(args) {
  const out = execFileSync('curl', ['-sS', '--max-time', '20', ...args], { encoding: 'utf8' });
  return JSON.parse(out);
}

function watchErrors(page, name) {
  const errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const text = msg.text();
    // A mockup calls only the htmldoc server; anything else is a real error.
    if (text.includes('htmldoc.wfomobile.com')) return;
    if (text.includes('favicon')) return;
    errors.push(`console: ${text}`);
  });
  return errors;
}

async function proof1(browser) {
  const pages = ['index.html', 'v1-grid.html', 'v2-board.html', 'v3-rows.html'];
  for (const name of pages) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = watchErrors(page, name);
    try {
      await page.goto(fileUrl(name), { waitUntil: 'load' });
      await page.waitForTimeout(250); // let the scripts draw
      if (errors.length) throw new Error(errors.join(' | '));
      if (name === 'index.html') {
        const text = await page.locator('main').innerText();
        if (!/variant 1/i.test(text) || !/variant 2/i.test(text) || !/variant 3/i.test(text)) {
          throw new Error('index.html does not list the three variants');
        }
        const shot = path.join(TMP, 'keel-e-appui-w1-index.png');
        await page.screenshot({ path: shot });
        ok(`1  index.html            ok (${shot})`);
      } else {
        // four non-empty panels
        for (const panel of ['left', 'main', 'right', 'bottom']) {
          const el = page.locator(`[data-panel="${panel}"]`);
          const count = await el.count();
          if (count !== 1) throw new Error(`${name}: [data-panel="${panel}"] count ${count}`);
          const text = (await el.textContent()).trim();
          if (!text) throw new Error(`${name}: panel ${panel} is empty`);
        }
        // the sample epics in the left panel; v3's rail shows its labels on
        // hover by design, so hover the panel first (harmless on v1 and v2)
        const leftPanel = page.locator('[data-panel="left"]');
        await leftPanel.hover();
        await page.waitForTimeout(150);
        const left = await leftPanel.innerText();
        for (const epic of ['E-APPUI', 'E-SANDTRIM', 'E-DOCFIX']) {
          if (!left.includes(epic)) throw new Error(`${name}: left panel lacks ${epic}`);
        }
        // picking the second epic changes the main panel
        const mainBefore = await page.locator('[data-panel="main"]').innerText();
        await page.locator('[data-root="E-SANDTRIM"]').click();
        await page.waitForTimeout(120);
        const mainAfter = await page.locator('[data-panel="main"]').innerText();
        if (mainBefore === mainAfter) throw new Error(`${name}: the main panel did not change`);
        if (!mainAfter.includes('E-SANDTRIM.W1')) throw new Error(`${name}: main panel lacks E-SANDTRIM.W1`);
        // a click on a tile fills the right panel
        const rightBefore = (await page.locator('[data-panel="right"]').innerText()).trim();
        await page.locator('[data-panel="main"] [data-tile="E-SANDTRIM.W2"] .title').first().click();
        await page.waitForTimeout(120);
        const rightAfter = (await page.locator('[data-panel="right"]').innerText()).trim();
        if (rightAfter === rightBefore || !/Sign off/.test(rightAfter)) {
          throw new Error(`${name}: the right panel did not fill with E-SANDTRIM.W2's detail`);
        }
        if (name === 'v2-board.html') {
          // the graph is the default view: one node per item, dependencies dashed
          if (!(await page.locator('[data-view="graph"]').evaluate((b) => b.classList.contains('on')))) {
            throw new Error('v2: the graph is not the default view');
          }
          const nodes = page.locator('[data-panel="main"] [data-node]');
          if (await nodes.count() < 4) throw new Error('v2: the graph shows too few nodes');
          if (await page.locator('[data-panel="main"] .graph-edges path.dep').count() < 2) {
            throw new Error('v2: the graph shows no dependency edges');
          }
          // a node drags to a new place
          const node = nodes.nth(1);
          const before = await node.boundingBox();
          await page.mouse.move(before.x + 30, before.y + 20);
          await page.mouse.down();
          await page.mouse.move(before.x + 100, before.y + 70, { steps: 6 });
          await page.mouse.up();
          const moved = await node.boundingBox();
          if (Math.abs(moved.x - before.x) < 40) throw new Error('v2: a graph node did not drag');
          // the board's tiles carry description, links and buttons; its
          // detail opens on a press and pins against Esc
          await page.locator('[data-view="board"]').click();
          await page.waitForTimeout(150);
          const big = page.locator('[data-panel="main"] [data-tile="E-SANDTRIM.W2"]');
          if (await big.count() !== 1) throw new Error('v2: the board lacks the E-SANDTRIM.W2 tile');
          const bigText = await big.innerText();
          if (!/Every worker profile reads the map/.test(bigText)) throw new Error('v2: the big tile shows no description');
          if (!/Sign off/.test(bigText)) throw new Error('v2: the big tile shows no action button');
          await page.keyboard.press('Escape'); // the detail opened by the tile click above
          await page.waitForTimeout(100);
          await page.locator('[data-panel="main"] [data-tile="E-SANDTRIM.W2"] .title').first().click();
          await page.locator('#pin-detail').click();
          await page.keyboard.press('Escape');
          if (!(await page.locator('[data-panel="right"]').evaluate((el) => el.classList.contains('open')))) {
            throw new Error('v2: a pinned detail panel closed on Esc');
          }
          await page.locator('#pin-detail').click();
          await page.keyboard.press('Escape');
          if (await page.locator('[data-panel="right"]').evaluate((el) => el.classList.contains('open'))) {
            throw new Error('v2: the unpinned detail panel did not close on Esc');
          }
          await page.locator('#pin-bottom').click();
          if (!(await page.locator('[data-panel="bottom"]').evaluate((el) => el.classList.contains('open') && el.classList.contains('pinned')))) {
            throw new Error('v2: the terminal did not pin open');
          }
        }
        const shot = path.join(TMP, `keel-e-appui-w1-${name.replace('.html', '')}.png`);
        await page.screenshot({ path: shot });
        ok(`1  ${name.padEnd(20)} ok (${shot})`);
      }
    } catch (err) {
      bad(`1  ${name}: ${err.message}`);
    } finally {
      await page.close();
    }
  }
}

async function proof2(browser) {
  const stamp = new Date().toISOString();
  const words = `W1 check ${stamp}`;
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = watchErrors(page, 'v1-grid round trip');
  let commentId = null;
  try {
    await page.goto(fileUrl('v1-grid.html', `htmldoc=${CHECK_DOC}`), { waitUntil: 'load' });
    await page.waitForTimeout(250);

    // feedback mode on, then the comment button on the main panel block itself
    await page.locator('#feedback-pill').click();
    const blockBtn = page.locator('[data-c="main"] > .fb-comment-btn');
    await page.waitForFunction(() => !!document.querySelector('[data-c="main"] > .fb-comment-btn'));
    await blockBtn.click();
    await page.locator('#fb-words').fill(words);
    await page.locator('#fb-image').fill(IMAGE);
    await page.waitForTimeout(150); // the preview may load

    const post = page.waitForResponse((r) =>
      r.url().includes(`/api/docs/${CHECK_DOC}/comments`) && r.request().method() === 'POST',
      { timeout: 15000 });
    await page.locator('#fb-save').click();
    const response = await post;
    if (!response.ok()) throw new Error(`POST answered ${response.status()}`);
    await page.waitForFunction(() => !document.getElementById('fb-box'), { timeout: 5000 });

    // read back by curl, as the router or a worker would
    const comments = await curlJson([`${SERVER}/api/docs/${CHECK_DOC}/comments`]);
    const found = comments.filter((c) => typeof c.text === 'string' && c.text.startsWith('W1 check '));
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

    // resolve it, never delete it
    const patched = await curlJson([
      '-X', 'PATCH', `${SERVER}/api/docs/${CHECK_DOC}/comments/${comment.id}`,
      '-H', 'Content-Type: application/json',
      '-d', JSON.stringify({ status: 'resolved', reply: 'W1 check: the feedback round trip is proven; resolving the check comment.' })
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
          '-d', JSON.stringify({ status: 'resolved', reply: 'W1 check: the round trip failed after saving; resolving the check comment.' })]);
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
    ok(`3  image read            ok (${IMAGE}, ${width}x${height} PNG; the builder's own Read records whether it saw it)`);
  } catch (err) {
    bad(`3  image read: ${err.message}`);
  }
}

async function launch() {
  try {
    return await chromium.launch({ headless: true });
  } catch (err) {
    // The app's Playwright may expect a browser revision newer than the one
    // installed on this Mac; use the installed headless shell, nothing installed.
    if (!/Executable doesn't exist/.test(String(err.message))) throw err;
    const cache = path.join(os.homedir(), 'Library/Caches/ms-playwright');
    if (!fs.existsSync(cache)) throw err;
    const builds = fs.readdirSync(cache)
      .filter((n) => n.startsWith('chromium_headless_shell-'))
      .sort()
      .reverse();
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

const runCmd = 'node docs/work/e-appui-w1/check.mjs';
let browser = null;
try {
  browser = await launch();
} catch (err) {
  const msg = String(err.message || err);
  const line = msg.split('\n').find((l) => /Permission denied|FATAL|Executable doesn't exist|Operation not permitted/.test(l))
    || msg.split('\n')[0];
  bad(`1  pages: headless Chromium did not launch in this sandbox — ${line.trim()}`);
  bad('2  feedback round trip: not run (it needs Chromium)');
  console.error(`\nblocked: \`${runCmd}\` cannot launch Chromium here. Re-run it outside the sandbox, or approve an exception, to get proofs 1 and 2.`);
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

if (failures) {
  console.error(`\n${failures} proof(s) failed`);
  process.exit(1);
}
console.log('\nall three proofs passed');
