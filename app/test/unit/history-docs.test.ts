// E-APPHIST.W2's rule pages say what the code does (staged with them for the owner's rule commit): the contract
// page lists app.db's tables with exactly the columns RECORD_SQL makes, and History's three requests as the wire
// contract names them; local-app's Two sources and History name the record; architecture links the record.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { RECORD_SQL } from '../../src/main/history/record.ts';
import { REQUESTS } from '../../src/shared/contract.ts';
import { REPO } from '../support/fs.ts';

const page = (name: string) => readFileSync(path.join(REPO, 'docs', name), 'utf8');

test("the contract page's app.db tables hold exactly the columns the record makes, and History's requests are the wire's", () => {
  const html = page('app-contract.html');
  const section = html.slice(html.indexOf('<h3 id="record">'), html.indexOf('<h3 id="host-protocol">'));
  assert.ok(section.length > 0, 'the record section is on the page');
  for (const m of RECORD_SQL.matchAll(/CREATE TABLE (\w+)\(([^;]*)\);/g)) {
    const table = m[1] as string;
    const cols = (m[2] as string).split(',').map((c) => c.trim().split(/\s+/)[0] as string).filter((c) => /^[a-z_]+$/.test(c) && c !== 'PRIMARY' && c !== 'CHECK');
    const row = section.match(new RegExp(`<tr><td><code>${table}</code></td><td>(.*?)</td></tr>`))?.[1];
    assert.ok(row !== undefined, `the page lists ${table}`);
    if (table === 'meta') continue;
    const listed = (row.match(/^<code>([^<]*)<\/code>/)?.[1] ?? '').split(',').map((c) => c.trim());
    assert.deepEqual(listed, cols, `${table}'s columns`);
  }
  for (const name of Object.keys(REQUESTS).filter((n) => n.startsWith('history.'))) assert.ok(section.includes(`<code>${name}</code>`), `the page names ${name}`);
  assert.ok(html.includes('<code>app.db</code> (the app\'s record, <a href="#record">below</a>'), 'the router folder row names app.db');
  assert.ok(!html.includes('<code>messages.jsonl</code> (the owner'), 'messages.jsonl is no longer the kept file');
});

test('local-app names the record among the lasting sources, and says History is not in the four-pane app; architecture links the record', () => {
  const local = page('local-app.html');
  assert.match(local, /its record, <code>app\.db<\/code>/);
  assert.match(local, /Not in the app: History, Workers, Projects and the message box\./);
  assert.match(local, /data-flow="F13" data-keep="drop"/);
  assert.match(local, /UC-APP-10/);
  assert.match(page('architecture.html'), /href="app-contract\.html#record"/);
});
