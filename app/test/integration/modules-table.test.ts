// E-APPBUILD.W1: the module table (docs/work/2026-12-06-e-appbuild-modules.json) splits the mockup into
// the modules W2 to W7 build. This test holds it to its rule: every drawing function in
// docs/design/app-mockup/mockup.js belongs to exactly one module or has a written reason it is not built,
// every module names one work unit from W2 to W7 and a real tier, and W2 does not start on a draft:
// a table that says approved carries who approved it, when, on which tip.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { REPO } from '../support/fs.ts';

interface Module {
  name: string;
  tier: string;
  wu: string;
  mockup: string;
  functions: string[];
  states: string[];
  'design-doc': string;
  note: string;
}
interface Table {
  status: string;
  approval: { by: string; date: string; tip: string; how: string } | null;
  modules: Module[];
  'not-built': Record<string, string>;
  decisions: { choice: string; why: string; rejected: string }[];
}

const table = JSON.parse(readFileSync(path.join(REPO, 'docs', 'work', '2026-12-06-e-appbuild-modules.json'), 'utf8')) as Table;
const mockup = readFileSync(path.join(REPO, 'docs', 'design', 'app-mockup', 'mockup.js'), 'utf8');
/** The mockup's own functions: the ones declared at the IIFE's top level (two spaces in), not closures inside them. */
const drawn = [...mockup.matchAll(/^ {2}function ([A-Za-z0-9_]+)\(/gm)].map((m) => m[1] as string);

test('every function the mockup declares is in exactly one module, or not built with a reason', () => {
  const owners = new Map<string, string[]>();
  for (const m of table.modules) for (const f of m.functions) owners.set(f, [...(owners.get(f) ?? []), m.name]);
  for (const f of Object.keys(table['not-built'])) owners.set(f, [...(owners.get(f) ?? []), 'not-built']);
  for (const f of drawn) assert.equal((owners.get(f) ?? []).length, 1, `${f} must be in exactly one place, found ${JSON.stringify(owners.get(f) ?? [])}`);
  for (const f of owners.keys()) assert.ok(drawn.includes(f), `${f} is named in the table but the mockup declares no such function`);
  for (const [f, why] of Object.entries(table['not-built'])) assert.ok(why.trim().length > 10, `${f} is not built: it needs a reason`);
});

test('every module has a unique name, a tier, one work unit from W2 to W7, a mockup anchor that exists, states and a design doc path', () => {
  assert.equal(new Set(table.modules.map((m) => m.name)).size, table.modules.length);
  for (const m of table.modules) {
    assert.match(m.tier, /^T[1-4]$/, `${m.name} tier`);
    assert.match(m.wu, /^E-APPBUILD\.W[2-7]$/, `${m.name} work unit`);
    if (m.mockup === 'none') assert.deepEqual(m.functions, [], `${m.name} is outside the mockup, so it owns no mockup function`);
    else {
      const [file, anchor] = m.mockup.split('#');
      assert.equal(file, 'docs/design/app-mockup/mockup.js', `${m.name} mockup file`);
      assert.ok(anchor !== undefined && mockup.includes(anchor), `${m.name} names ${anchor}, which is not in the mockup`);
    }
    assert.ok(m.states.length > 0, `${m.name} lists its states`);
    assert.match(m['design-doc'], /^docs\/work\/(<date>|\d{4}-\d{2}-\d{2})-(part-[A-Za-z]+|[A-Za-z]+)-design\.json$/, `${m.name} design doc path`);
    if (m.wu === 'E-APPBUILD.W2') assert.doesNotMatch(m['design-doc'], /<date>/, `${m.name}: W2 has its design doc, so its path carries the real date`);
    assert.equal(m['design-doc'].includes('-part-'), m.tier !== 'T4', `${m.name}: a T4 screen has a screen design doc, any other tier a part design`);
  }
});

test('W2 builds only T1 and T2 parts, and the one T4 screen, Board, is built by W3', () => {
  for (const m of table.modules.filter((x) => x.wu === 'E-APPBUILD.W2')) assert.match(m.tier, /^T[12]$/, `${m.name} is built by W2, so it is a basic part`);
  assert.deepEqual(table.modules.filter((m) => m.tier === 'T4').map((m) => [m.name, m.wu]), [['Board', 'E-APPBUILD.W3']]);
});

test('the table is a draft until the owner approves it, and an approved one says who, when, on which tip and how', () => {
  assert.match(table.status, /^(draft|approved)$/);
  if (table.status === 'draft') assert.equal(table.approval, null);
  else {
    assert.ok(table.approval);
    for (const k of ['by', 'date', 'tip', 'how'] as const) assert.ok(String(table.approval?.[k] ?? '').length > 0, `approval.${k}`);
  }
});

test('every open decision carries a choice, a reason and what lost', () => {
  assert.ok(table.decisions.length > 0);
  for (const d of table.decisions) for (const k of ['choice', 'why', 'rejected'] as const) assert.ok(d[k].length > 0);
});
