import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { applyWaivers, readWaivers } from '../../design/waivers.js';
import { REPO } from '../support/design-tree.ts';

test('a red with its waiver is waived, a red without one is open, a waiver without a red is stale', () => {
  const reds = [
    { check: 'no-contract', subject: 'A', text: 'a' },
    { check: 'no-contract', subject: 'B', text: 'b' },
  ];
  const waivers = [
    { check: 'no-contract', subject: 'A', reason: 'known' },
    { check: 'no-contract', subject: 'C', reason: 'gone' },
  ];
  const found = applyWaivers(reds, waivers);
  assert.deepEqual(found.waived.map((entry) => entry.red.subject), ['A']);
  assert.equal(found.waived[0]?.reason, 'known');
  assert.deepEqual(found.open.map((red) => red.subject), ['B']);
  assert.deepEqual(found.stale.map((waiver) => waiver.subject), ['C']);
});

test('an empty reason is BAD', () => {
  const { bad } = readWaivers([{ check: 'no-contract', subject: 'A', reason: '' }]);
  assert.deepEqual(bad, [{ n: 1, why: 'reason is empty' }]);
});

test('an unknown check is BAD', () => {
  const { bad } = readWaivers([{ check: 'no-such-check', subject: 'A', reason: 'x' }]);
  assert.deepEqual(bad, [{ n: 1, why: 'check no-such-check is not waivable' }]);
});

test('a doc check is BAD: only part checks are waivable', () => {
  const { bad } = readWaivers([{ check: 'doc-field', subject: 'A', reason: 'x' }]);
  assert.deepEqual(bad, [{ n: 1, why: 'check doc-field is not waivable' }]);
});

test('a duplicate is BAD, naming the first', () => {
  const { bad, waivers } = readWaivers([
    { check: 'no-contract', subject: 'A', reason: 'x' },
    { check: 'no-contract', subject: 'A', reason: 'y' },
  ]);
  assert.equal(waivers.length, 1);
  assert.deepEqual(bad, [{ n: 2, why: 'duplicate of waiver 1' }]);
});

test('a non-object is BAD', () => {
  const { bad } = readWaivers(['nope']);
  assert.deepEqual(bad, [{ n: 1, why: 'not {check, subject, reason}' }]);
});

test("today's waivers.json reads with no BAD", () => {
  const json: unknown = JSON.parse(readFileSync(path.join(REPO, 'app', 'design', 'waivers.json'), 'utf8'));
  const { waivers, bad } = readWaivers(json);
  assert.deepEqual(bad, []);
  assert.equal(waivers.length, 0, 'the E-APPBUILD.W1 reset leaves no waiver; a new one needs a real red and a reason');
});
