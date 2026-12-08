// E-APPBUILD.W8: the epic world (app/e2e/appbuild-world.ts) read as the app reads it, with no Electron: the
// real ViewReader over the real router-app.sh's store and the world's git. The twin of the Playwright walk
// (app/e2e/appbuild.e2e.spec.ts): two epics, the first with three work units and W3's dependency on W1, the
// question notice, one worker on W2, and the reviewed unit's result to sign the W2 sign-off names.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { ViewReader } from '../../src/main/reader/view.ts';
import { makeAppBuildWorld, QUESTION, TITLES, WORKER, workerValue } from '../../e2e/appbuild-world.ts';
import { UNIT } from '../../e2e/sign-world.ts';

test('the epic world, read as the app reads it: two epics, three work units with W3 on W1, the question, one worker on W2, the unit to sign', async (t) => {
  const w = makeAppBuildWorld('e2e-appbuild-world');
  t.after(() => w.close());
  w.seedBuild();
  const tip = w.tip(UNIT.branch);
  const runOptions = { path: [path.dirname(w.git), path.dirname(w.keel), '/usr/bin', '/bin'], source: { HOME: w.root, LANG: 'C' } };
  const reader = new ViewReader({ project: async () => ({ id: 'p0e2e0008', name: w.name, path: w.project }), git: async () => w.git, runOptions });
  await reader.read();
  const view = reader.view();
  assert.equal(view.live.present, true);
  assert.equal(view.live.catchingUp, null, 'sync end cleared the catch-up mark');
  assert.deepEqual(view.live.problems, []);

  const row = (code: string) => view.live.rows.find((r) => r.id === code);
  const epics = view.live.rows.filter((r) => r.depth === 0 && r.item?.type === 'epic');
  assert.deepEqual(epics.map((r) => [r.id, r.item?.name]), [['e-build', TITLES.first], ['e-other', TITLES.second]]);
  assert.deepEqual(
    view.live.rows.filter((r) => r.item?.type === 'wu').map((r) => [r.id, r.depth, r.top, r.item?.parent]).sort(),
    [
      ['e-build-w1', 1, 'e-build', 'e-build'],
      ['e-build-w2', 1, 'e-build', 'e-build'],
      ['e-build-w3', 1, 'e-build', 'e-build'],
    ],
  );
  assert.deepEqual(row('e-build-w3')?.item?.deps, ['e-build-w1'], 'the dependency names a sibling');
  assert.equal(row('e-build-w2')?.waits, true, 'W2 to sign waits on the owner');
  const question = row(QUESTION.code);
  assert.equal(question?.depth, 0);
  assert.equal(question?.item?.type, 'notice');
  assert.deepEqual(question?.item?.actions.map((a) => [a.id, a.level === 'predefined' ? a.kind : null]), [['answer', 'answer']]);
  assert.equal(question?.waits, true);
  assert.equal(view.live.waiting, 2, 'W2 and the question wait on the owner');
  assert.equal(view.live.rows.filter((r) => r.depth === 0 && r.item?.type === 'notice').length, 1, 'the question is the only notice');

  const sign = row('e-build-w2')?.item?.actions.find((a) => a.id === 'sign');
  assert.deepEqual(sign, { id: 'sign', label: 'Sign off', level: 'predefined', kind: 'sign-off', branch: UNIT.branch, tip });
  assert.deepEqual(view.router.values[`worker/${WORKER.name}`], workerValue(tip));
  assert.ok(view.items.some((i) => i.title === 'Result to sign' && i.branch === UNIT.branch), 'the sign-off resolves to the reviewed unit');
});
