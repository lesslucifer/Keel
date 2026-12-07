// E-APPBUILD.W8: docs/local-app.html's flow table, in English, is the record of the flows the old window did
// and what the four-pane screen does for each now. This test holds it to the contract and to the tests it
// names: every request and push event in app/src/shared/contract.ts is named at least once (and once only,
// except the screen's one action path live.act and its one link path live.link); no row names an unknown
// name; every dropped flow says the owner's word; every kept flow names the work unit that rebuilt it, the
// exact test in app/test-window/integration/flows.test.tsx that walks it, its e2e file in app/e2e (or a
// written reason for none; a named file must itself name the flow, so a row cannot claim a spec that never
// walks it), and a run state ('written, not run' until the owner runs it, then the date and the tip).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { PUSH_EVENTS, REQUESTS } from '../../src/shared/contract.ts';
import { REPO } from '../support/fs.ts';

/** The requests the whole screen sends from more than one flow: the one action path and the one link path. */
const SHARED = new Set(['live.act', 'live.link']);

interface Flow {
  readonly id: string;
  readonly keep: string;
  readonly wu: string;
  readonly test: string;
  readonly e2e: string;
  readonly run: string;
  /** The cells' text, tags dropped, in column order. */
  readonly cells: readonly string[];
  /** The <code> names of each cell. */
  readonly codes: readonly (readonly string[])[];
}

const page = readFileSync(path.join(REPO, 'docs', 'local-app.html'), 'utf8');
const TEST_FILE = readFileSync(path.join(REPO, 'app', 'test-window', 'integration', 'flows.test.tsx'), 'utf8');
const SPEC_DIR = path.join(REPO, 'app', 'e2e');

function flows(): Flow[] {
  const table = /<table data-c="flows-table"[^>]*>([\s\S]*?)<\/table>/.exec(page);
  assert.ok(table, 'docs/local-app.html has the flow table (data-c="flows-table")');
  const out: Flow[] = [];
  for (const row of (table[1] as string).matchAll(/<tr data-flow="([^"]+)" data-keep="([^"]*)" data-wu="([^"]*)" data-test="([^"]*)" data-e2e="([^"]*)" data-run="([^"]*)">([\s\S]*?)<\/tr>/g)) {
    const cells = [...(row[7] as string).matchAll(/<td>([\s\S]*?)<\/td>/g)].map((c) => c[1] as string);
    out.push({
      id: row[1] as string,
      keep: row[2] as string,
      wu: row[3] as string,
      test: row[4] as string,
      e2e: row[5] as string,
      run: row[6] as string,
      cells: cells.map((c) => c.replace(/<[^>]*>/g, '').trim()),
      codes: cells.map((c) => [...c.matchAll(/<code>([^<]*)<\/code>/g)].map((m) => m[1] as string)),
    });
  }
  return out;
}

// Column order, as the page prints it.
const REQUEST_COL = 2;
const KEEP_COL = 4;
const E2E_COL = 7;

/** `title` as the test file spells it inside its single-quoted string. */
const quoted = (title: string): string => title.replaceAll("'", "\\'");

test('the flow table has its eighteen rows, each with a unique id and all nine cells', () => {
  const rows = flows();
  assert.equal(rows.length, 18, 'the table lists the old window\'s flows F1 to F18');
  assert.equal(new Set(rows.map((r) => r.id)).size, rows.length, 'flow ids are unique');
  for (const r of rows) assert.equal(r.cells.length, 9, `${r.id} has the nine columns`);
});

test('every name in REQUESTS and PUSH_EVENTS is named, and no flow names a request that is not there', () => {
  const rows = flows();
  const names = [...Object.keys(REQUESTS), ...Object.keys(PUSH_EVENTS)];
  const known = new Set(names);
  for (const name of names) {
    const on = rows.filter((r) => (r.codes[REQUEST_COL] ?? []).includes(name)).map((r) => r.id);
    assert.ok(on.length >= 1, `${name} is named on no flow`);
    if (!SHARED.has(name)) assert.equal(on.length, 1, `${name} is on ${on.length} flows (${on.join(', ')}); it belongs on exactly one, unless it is the shared action or link path`);
  }
  for (const r of rows) for (const name of r.codes[REQUEST_COL] ?? []) assert.ok(known.has(name), `${r.id} names ${name}, which is no request or push event`);
});

test('every flow says keep, partial or drop; every dropped flow carries the owner\'s word and names no work unit, test or e2e', () => {
  for (const r of flows()) {
    assert.match(r.keep, /^(keep|partial|drop)$/, `${r.id} must say keep, partial or drop`);
    if (r.keep !== 'drop') continue;
    assert.equal(r.wu, 'none', `${r.id} is dropped, so no work unit rebuilds it`);
    assert.equal(r.test, 'none', `${r.id} is dropped, so no window test walks it`);
    assert.equal(r.e2e, 'none', `${r.id} is dropped, so no e2e proves it`);
    assert.equal(r.run, '—', `${r.id} is dropped, so it has no run state`);
    assert.match(r.cells[KEEP_COL] ?? '', /6b14ea|2026-12-07/, `${r.id} is dropped: its cell must name the owner's comment id or date`);
  }
});

test('every kept flow names its work unit, its window test and its run state; its e2e exists or it says why none does', () => {
  for (const r of flows()) {
    if (r.keep === 'drop') continue;
    assert.match(r.wu, /^E-APPBUILD\.W[2-7]$/, `${r.id} is kept: it needs the work unit (W2 to W7) that rebuilt it`);
    assert.notEqual(r.test, 'none', `${r.id} is kept: it needs the window test that walks it`);
    assert.ok(TEST_FILE.includes(quoted(r.test)), `${r.id}'s window test "${r.test}" is not a test in flows.test.tsx`);
    assert.match(r.run, /^(written, not run|window test only|run \d{4}-\d{2}-\d{2} [0-9a-f]{7,40})$/, `${r.id} needs a run state: "written, not run", "window test only", or "run <date> <tip>"`);
    if (r.e2e === 'none') {
      assert.match(r.cells[E2E_COL] ?? '', /^none: \S/, `${r.id} has no e2e, so it must say why after "none:"`);
      continue;
    }
    assert.match(r.e2e, /^(appbuild|flow-[a-z]+)\.e2e\.spec\.ts$/, `${r.id}'s e2e must be appbuild.e2e.spec.ts or a flow-*.e2e.spec.ts`);
    const specPath = path.join(SPEC_DIR, r.e2e);
    assert.ok(existsSync(specPath), `${r.id} names ${r.e2e}, which is not in app/e2e`);
    assert.match(readFileSync(specPath, 'utf8'), new RegExp(`\\b${r.id}\\b`), `${r.id} names ${r.e2e}, but that spec never names ${r.id}`);
  }
});
