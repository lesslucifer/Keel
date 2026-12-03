// Mark sent at its real boundary: since E-APPHIST.W2 the marks are kept in the project's record (app.db in its
// router folder), read back by a new app launch; the list drawn by the view reader from real git and the real
// router-app.sh. The mark rules (once, per project, dropped once the item leaves, the newest SENT_CAP) on the record.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { SentMarks, SENT_CAP } from '../../src/main/items/sent.ts';
import { closeRecords, recordAt, RECORD_FILE } from '../../src/main/history/record.ts';
import { routerFolder } from '../../src/main/router/args.ts';
import { ViewReader } from '../../src/main/reader/view.ts';
import type { Item } from '../../src/shared/contract.ts';
import { realGit, sh, tempDir, mk } from '../support/fs.ts';
import { routerProject, routerApp } from '../support/router.ts';
import { seeded, pick } from '../support/seeded.ts';

const GIT = realGit();
const P = 'p0a1b2c3d';
const Q = 'p11111111';

/** The marks in a temp app folder, the two projects' checkouts in temp folders. */
function marksIn(t: { after: (f: () => void) => void }, name: string) {
  t.after(closeRecords);
  const dir = tempDir(t as never, name);
  const appDir = path.join(dir, 'Keel');
  const checkouts: Record<string, string> = { [P]: mk(path.join(dir, 'one')), [Q]: mk(path.join(dir, 'two')) };
  const checkoutOf = async (id: string) => checkouts[id] ?? null;
  return { appDir, checkouts, checkoutOf, marks: new SentMarks(appDir, checkoutOf) };
}

test('marks are kept in the project\'s record, owner-only, and a new launch reads them back; sent.json is never read', async (t) => {
  const { appDir, checkouts, checkoutOf, marks } = marksIn(t, 'sent');
  mk(appDir);
  writeFileSync(path.join(appDir, 'sent.json'), JSON.stringify({ version: 1, marks: [{ project: P, item: 'plan/E-A.W9@abcdef0' }] }));
  assert.deepEqual([...(await marks.get(P))], [], 'the old file is not read');
  await marks.set(P, 'plan/E-A.W1@abcdef0', true, new Set(['plan/E-A.W1@abcdef0']));
  const folder = routerFolder(appDir, realpathSync(checkouts[P] as string));
  assert.equal(statSync(path.join(folder, RECORD_FILE)).mode & 0o777, 0o600);
  assert.equal(statSync(folder).mode & 0o777, 0o700);
  closeRecords();
  assert.deepEqual([...(await new SentMarks(appDir, checkoutOf).get(P))], ['plan/E-A.W1@abcdef0']);
  assert.deepEqual([...(await marks.get('p99999999'))], [], 'a project not listed has no marks');
  await assert.rejects(marks.set('p99999999', 'plan/E-A.W1@abcdef0', true, new Set()), /not the listed one/);
});

test('a mark is set once and taken back; marks are per project; a write drops this project\'s marks whose item left', async (t) => {
  const { marks } = marksIn(t, 'sent-rules');
  await marks.set(P, 'plan/E-A.W1@abcdef0', true, new Set(['plan/E-A.W1@abcdef0']));
  await marks.set(P, 'plan/E-A.W1@abcdef0', true, new Set(['plan/E-A.W1@abcdef0']));
  await marks.set(Q, 'question/q1@a1b2c3d4', true, new Set(['question/q1@a1b2c3d4']));
  assert.deepEqual([...(await marks.get(P))], ['plan/E-A.W1@abcdef0']);
  assert.deepEqual([...(await marks.get(Q))], ['question/q1@a1b2c3d4']);
  await marks.set(P, 'question/q2@a1b2c3d4', true, new Set(['question/q2@a1b2c3d4']));
  assert.deepEqual([...(await marks.get(P))], ['question/q2@a1b2c3d4'], 'the plan left the list: its mark went');
  await marks.set(P, 'question/q2@a1b2c3d4', false, new Set(['question/q2@a1b2c3d4']));
  assert.deepEqual([...(await marks.get(P))], []);
  assert.deepEqual([...(await marks.get(Q))], ['question/q1@a1b2c3d4'], 'the other project keeps its marks');
});

test('generated marks: a project never holds more than SENT_CAP marks, never a mark twice, and keeps the newest', async (t) => {
  const { marks, appDir, checkouts } = marksIn(t, 'sent-gen');
  const rng = seeded(0x5e17);
  for (let i = 0; i < 600; i++) {
    const project = pick(rng, [P, Q]);
    const item = `plan/E-A.W${Math.floor(rng() * 400)}@abcdef0`;
    const live = new Set([...(await marks.get(project)), item]);
    await marks.set(project, item, rng() < 0.85, live);
    assert.ok((await marks.get(project)).size <= SENT_CAP);
  }
  const all = new Set([...(await marks.get(P)), 'question/newest@a1b2c3d4']);
  await marks.set(P, 'question/newest@a1b2c3d4', true, all);
  assert.ok((await marks.get(P)).has('question/newest@a1b2c3d4'));
  const rows = recordAt(routerFolder(appDir, realpathSync(checkouts[P] as string))).rows('SELECT project, item FROM marks', [], (r) => r as { project: string; item: string });
  const keys = rows.map((m) => `${m.project} ${m.item}`);
  assert.equal(new Set(keys).size, keys.length, 'never a mark twice');
});

test('a plan marked sent sits under Sent across an app restart, and leaves the list when the router moves its stage on', async (t) => {
  const dir = routerProject(t, 'sent-flow');
  const appDir = path.join(mk(path.join(tempDir(t, 'sent-app'), 'x')), 'Keel');
  sh(GIT, dir, ['commit', '-q', '--allow-empty', '-m', 'init']);
  sh(GIT, dir, ['branch', '-M', 'main']);
  sh(GIT, dir, ['branch', 'epic/E-A']);
  sh(GIT, dir, ['branch', 'wu/E-A/w1-reader', 'epic/E-A']);
  const tip = sh(GIT, dir, ['rev-parse', 'wu/E-A/w1-reader']).trim().slice(0, 7);
  routerApp(dir, 'start', 'keel-1c');
  routerApp(dir, 'stage', 'E-A.W1', 'plan-to-read', tip);
  t.after(closeRecords);
  const launch = () => {
    closeRecords();
    const marks = new SentMarks(appDir, async (id) => (id === 'p0a1b2c3d' ? dir : null));
    const reader = new ViewReader({
      project: async () => ({ id: 'p0a1b2c3d', name: 'proj', path: dir }),
      git: async () => GIT,
      runOptions: { path: [path.dirname(GIT), '/usr/bin', '/bin'], source: { HOME: dir, LANG: 'C' } },
      sent: (project) => marks.get(project),
    });
    return { marks, reader };
  };
  const plan = async (r: ViewReader): Promise<Item | undefined> => {
    await r.read();
    return r.view().items.find((i) => i.kind === 'plan');
  };
  const one = launch();
  const listed = (await plan(one.reader)) as Item;
  assert.equal(listed.group, 'yours');
  await one.marks.set('p0a1b2c3d', listed.id, true, new Set(one.reader.view().items.filter((i) => i.markable).map((i) => i.id)));
  assert.equal((await plan(one.reader))?.group, 'sent');
  assert.deepEqual(one.reader.view().counts, { yours: 0, notYours: 0, sent: 1 });
  const two = launch();
  assert.equal((await plan(two.reader))?.group, 'sent', 'a new launch reads the mark back');
  await two.marks.set('p0a1b2c3d', listed.id, false, new Set([listed.id]));
  assert.equal((await plan(two.reader))?.group, 'yours', 'Not sent');
  await two.marks.set('p0a1b2c3d', listed.id, true, new Set([listed.id]));
  routerApp(dir, 'stage', 'E-A.W1', 'plan-approved', tip);
  assert.equal(await plan(two.reader), undefined, 'the stage moved on: the item left, and its mark with it');
  assert.equal(existsSync(path.join(dir, 'sent.json')), false);
  assert.equal(existsSync(path.join(appDir, 'sent.json')), false, 'no sent.json is written');
});
