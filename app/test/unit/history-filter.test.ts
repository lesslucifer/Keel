// History's filters as queries (src/main/history/filter.ts): each range's start on the app's clock, a text found
// only literally (its %, _ and \ escaped, generated texts checked on an in-memory SQLite), every value bound and
// never spliced into the SQL, the times compared as unix seconds across offsets, and each kind listing its sources.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { answersQuery, itemsQuery, likeOf, lists, messagesQuery, pressesQuery, runsQuery, sinceOf, type Filter } from '../../src/main/history/filter.ts';
import { HISTORY_KINDS } from '../../src/shared/contract.ts';
import { seeded, pick } from '../support/seeded.ts';

const NOW = new Date(2026, 11, 3, 15, 30, 0);
const F: Filter = { range: 'all', kind: 'all', text: null, limit: 100 };

test("each range starts where it says, on the app's clock: today at its local midnight, 7 and 30 days back, all at none", () => {
  assert.equal(sinceOf('all', NOW), null);
  assert.equal(sinceOf('today', NOW), Math.floor(new Date(2026, 11, 3, 0, 0, 0).getTime() / 1000));
  assert.equal(sinceOf('7d', NOW), Math.floor(NOW.getTime() / 1000) - 7 * 86_400);
  assert.equal(sinceOf('30d', NOW), Math.floor(NOW.getTime() / 1000) - 30 * 86_400);
});

test('each kind lists its own sources; all lists every one', () => {
  for (const kind of HISTORY_KINDS) {
    const got = (['items', 'answers', 'presses', 'messages', 'runs'] as const).filter((s) => lists(kind, s));
    assert.deepEqual(got, kind === 'all' ? ['items', 'answers', 'presses', 'messages', 'runs'] : [kind], kind);
  }
});

test('generated texts: a text is found only as written - %, _ and \\ match themselves - and never reaches the SQL text', () => {
  const rng = seeded(0xf1172);
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE t(v TEXT)');
  const alphabet = ['a', 'b', '%', '_', '\\', "'", '"', ' ', 'é', '😀', ';', '-'];
  const word = () => Array.from({ length: 1 + Math.floor(rng() * 5) }, () => pick(rng, alphabet)).join('');
  const values = Array.from({ length: 60 }, word);
  const ins = db.prepare('INSERT INTO t(v) VALUES (?)');
  for (const v of values) ins.run(v);
  for (let i = 0; i < 200; i++) {
    const text = word();
    const got = (db.prepare("SELECT v FROM t WHERE v LIKE ? ESCAPE '\\'").all(likeOf(text)) as Array<{ v: string }>).map((r) => r.v);
    // LIKE folds ASCII case only; the alphabet's letters are lower case, so a plain includes() is the rule.
    assert.deepEqual(got.sort(), values.filter((v) => v.includes(text)).sort(), JSON.stringify(text));
    for (const build of [itemsQuery, runsQuery, answersQuery, pressesQuery, messagesQuery]) {
      const q = build({ ...F, text }, NOW);
      assert.equal(q.sql, build({ ...F, text: 'zz' }, NOW).sql, 'the SQL text is the same whatever the text: it is bound, never spliced');
      assert.ok(q.args.includes(likeOf(text)));
    }
  }
  db.close();
});

test("a range compares times as unix seconds, so the store's offset times and the record's UTC ones order as one", () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE answers(seq INTEGER PRIMARY KEY, at TEXT, item TEXT, action TEXT, choice TEXT, text TEXT, why TEXT)');
  const ins = db.prepare("INSERT INTO answers(at, item, action) VALUES (?, 'x', 'a')");
  // 00:30 local on the 3rd, written with an offset (as router-app.sh writes) and in UTC (as the app writes).
  const local = new Date(2026, 11, 3, 0, 30, 0);
  const offset = -local.getTimezoneOffset();
  const pad = (n: number) => String(Math.abs(n)).padStart(2, '0');
  const withOffset = `2026-12-03T00:30:00${offset >= 0 ? '+' : '-'}${pad(Math.trunc(offset / 60))}:${pad(offset % 60)}`;
  ins.run(withOffset);
  ins.run(local.toISOString());
  ins.run(new Date(2026, 11, 2, 23, 59, 0).toISOString());
  const q = answersQuery({ ...F, range: 'today' }, NOW);
  assert.equal(db.prepare(q.sql).all(...q.args).length, 2, 'both forms of 00:30 today, not 23:59 yesterday');
  const all = answersQuery(F, NOW);
  assert.equal(db.prepare(all.sql).all(...all.args).length, 3);
  db.close();
});

test('every list asks one row past its limit, to tell whether more wait', () => {
  for (const b of [itemsQuery, runsQuery, answersQuery, pressesQuery, messagesQuery]) {
    const q = b({ ...F, limit: 500 }, NOW);
    assert.equal(q.args.at(-1), 501);
    assert.match(q.sql, /LIMIT \?$/);
  }
});
