// E-APPBUILD.W8: the epic world's pure builders (e2e/appbuild-world.ts), held to item/v2's own rules:
// two epic items, the first with three work units and one dependency (W3 on W1), a question notice with
// choices and one worker on W2; ids unique; the dependency names a sibling. Pure: no temp folder, no git.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { epicDrafts, workerValue, QUESTION, TITLES, WORKER } from '../../e2e/appbuild-world.ts';
import { itemWhy, readItem } from '../../src/shared/live.ts';
import { shortSession } from '../../src/shared/workers.ts';

const drafts = epicDrafts();
const codeOf = (d: Record<string, unknown>): string => String(d.code);
const by = (code: string): Record<string, unknown> => {
  const d = drafts.find((x) => x.code === code);
  assert.ok(d !== undefined, `no item ${code}`);
  return d;
};

test('every draft is an item/v2 row the app reads: one code each, a unique id, and its parent order', () => {
  assert.equal(new Set(drafts.map(codeOf)).size, drafts.length, 'codes are unique');
  for (const draft of drafts) {
    assert.equal(itemWhy(draft, codeOf(draft)), null, `${codeOf(draft)}: ${itemWhy(draft, codeOf(draft))}`);
    const read = readItem(draft, codeOf(draft));
    assert.equal(read.ok, true, `${codeOf(draft)}: ${read.ok ? '' : read.why}`);
  }
  const at = new Map(drafts.map((d, i) => [codeOf(d), i]));
  for (const d of drafts) {
    const parent = d.parent;
    if (typeof parent !== 'string') continue;
    assert.ok((at.get(parent) ?? Infinity) < (at.get(codeOf(d)) ?? -1), `${codeOf(d)} is put after its parent ${parent}`);
  }
});

test('two epics, the first named, the second a later plan', () => {
  const epics = drafts.filter((d) => d.type === 'epic');
  assert.deepEqual(epics.map(codeOf), ['e-build', 'e-other']);
  assert.deepEqual(epics.map((e) => e.name), [TITLES.first, TITLES.second]);
});

test('the first epic has three work units and one dependency, W3 on its sibling W1', () => {
  const units = drafts.filter((d) => d.type === 'wu' && d.parent === 'e-build');
  assert.deepEqual(units.map(codeOf), ['e-build-w1', 'e-build-w2', 'e-build-w3']);
  assert.equal((by('e-build-w3').deps as unknown[]).length, 1);
  assert.deepEqual(by('e-build-w3').deps, ['e-build-w1']);
  assert.equal(by('e-build-w1').parent, 'e-build', 'the dependency names a sibling under the same epic');
  const sign = (by('e-build-w2').actions as Array<Record<string, unknown>>).find((a) => a.id === 'sign');
  assert.deepEqual(sign, { id: 'sign', label: 'Sign off', level: 'predefined', kind: 'sign-off', branch: 'wu/E-A/w1-sign', tip: 'abcdef0123456789abcdef0123456789abcdef01' });
});

test('the question is a notice that asks with its choices, and waits on the owner', () => {
  const q = by(QUESTION.code);
  assert.equal(q.type, 'notice');
  assert.equal(q['needs-user'], true);
  const answer = (q.actions as Array<Record<string, unknown>>)[0];
  assert.deepEqual([answer?.kind, answer?.prompt, answer?.choices], ['answer', QUESTION.prompt, [...QUESTION.choices]]);
});

test('one worker on W2: busy, with a session claude attach takes, on W2\'s own branch', () => {
  const w = workerValue();
  assert.equal(w.state, 'busy');
  assert.equal(w.branch, 'wu/E-A/w2-open');
  const link = ((by('e-build-w2').links as Array<Record<string, unknown>>)[0] ?? {});
  assert.equal(link.branch, w.branch, 'the worker is on the branch the W2 tile names');
  assert.equal(shortSession(w.session), WORKER.session.slice(0, 8));
});
