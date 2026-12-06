// E-APPBUILD.W1: docs/local-app.html keeps a flow table for the window that was deleted, so the rebuild
// (W2 to W7) and its e2e (W8) start from what the old window did, not from memory. This test reads that
// table and holds it to the contract: every request and push event names exactly one flow, every deleted
// e2e spec names at least one, every flow says keep, partly keep or drop, and every flow kept names the
// work unit that rebuilds it and the e2e that proves it (or a written reason for none).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { PUSH_EVENTS, REQUESTS } from '../../src/shared/contract.ts';
import { REPO } from '../support/fs.ts';

/** The specs W1 deleted (app/e2e/<name>.e2e.spec.ts); every one must still be named in the table. */
const DELETED_SPECS = ['applist', 'applive', 'appsign', 'apptalk', 'apphist', 'appwork', 'apprun', 'items'] as const;

interface Flow {
  readonly id: string;
  readonly keep: string;
  readonly wu: string;
  readonly e2e: string;
  /** The cells' text, tags dropped, in column order. */
  readonly cells: readonly string[];
  /** The <code> names of each cell. */
  readonly codes: readonly (readonly string[])[];
}

const page = readFileSync(path.join(REPO, 'docs', 'local-app.html'), 'utf8');

function flows(): Flow[] {
  const table = /<table data-c="flows-table"[^>]*>([\s\S]*?)<\/table>/.exec(page);
  assert.ok(table, 'docs/local-app.html has the flow table (data-c="flows-table")');
  const out: Flow[] = [];
  for (const row of (table[1] as string).matchAll(/<tr data-flow="([^"]+)" data-keep="([^"]*)" data-wu="([^"]*)" data-e2e="([^"]*)">([\s\S]*?)<\/tr>/g)) {
    const cells = [...(row[5] as string).matchAll(/<td>([\s\S]*?)<\/td>/g)].map((c) => c[1] as string);
    out.push({
      id: row[1] as string,
      keep: row[2] as string,
      wu: row[3] as string,
      e2e: row[4] as string,
      cells: cells.map((c) => c.replace(/<[^>]*>/g, '').trim()),
      codes: cells.map((c) => [...c.matchAll(/<code>([^<]*)<\/code>/g)].map((m) => m[1] as string)),
    });
  }
  return out;
}

// Column order, as the page prints it.
const REQUEST_COL = 2;
const OLD_TEST_COL = 4;

test('the flow table has rows, each with a unique id and all eight cells', () => {
  const rows = flows();
  assert.ok(rows.length >= 18, 'the table lists the old window\'s flows');
  assert.equal(new Set(rows.map((r) => r.id)).size, rows.length, 'flow ids are unique');
  for (const r of rows) assert.equal(r.cells.length, 8, `${r.id} has the eight columns`);
});

test('every name in REQUESTS and PUSH_EVENTS is on exactly one flow, and no flow names a request that is not there', () => {
  const rows = flows();
  const names = [...Object.keys(REQUESTS), ...Object.keys(PUSH_EVENTS)];
  const known = new Set(names);
  for (const name of names) {
    const on = rows.filter((r) => (r.codes[REQUEST_COL] ?? []).includes(name)).map((r) => r.id);
    assert.equal(on.length, 1, `${name} is on ${on.length} flows (${on.join(', ')}); it belongs on exactly one`);
  }
  for (const r of rows) for (const name of r.codes[REQUEST_COL] ?? []) assert.ok(known.has(name), `${r.id} names ${name}, which is no request or push event`);
});

test('every e2e spec the reset deleted is named by at least one flow as its old proof', () => {
  const rows = flows();
  for (const spec of DELETED_SPECS) {
    assert.ok(rows.some((r) => (r.codes[OLD_TEST_COL] ?? []).includes(spec)), `no flow names the deleted spec ${spec}`);
  }
});

test('every flow says keep, partial or drop; every flow kept names its rebuilding work unit and its W8 e2e or a written reason', () => {
  for (const r of flows()) {
    assert.match(r.keep, /^(keep|partial|drop)$/, `${r.id} must say keep, partial or drop`);
    if (r.keep === 'drop') {
      assert.equal(r.wu, 'none', `${r.id} is dropped, so no work unit rebuilds it`);
      assert.equal(r.e2e, 'none', `${r.id} is dropped, so no e2e proves it`);
      continue;
    }
    assert.match(r.wu, /^E-APPBUILD\.W[2-7]$/, `${r.id} is kept: it needs the work unit (W2 to W7) that rebuilds it`);
    if (r.e2e === 'none') assert.match(r.cells[7] ?? '', /^none: \S/, `${r.id} has no W8 e2e, so it must say why after "none:"`);
    else assert.match(r.e2e, /^(appbuild|flow-[a-z]+)\.e2e\.spec\.ts$/, `${r.id} is kept: it needs the W8 e2e spec that proves it`);
  }
});
