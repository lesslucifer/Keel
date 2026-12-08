// The popup's content (detail.ts): one item in the owner's order - identity marks, the actions that run and the
// steps that need input, links, description, dependencies, epic, workers - the title words by kind, a gone item's
// time from history, an unreadable row as Item with its problem, the item a press on an alert opens, and the
// history's lines with the store's cut.
import { expect, test } from 'vitest';
import type { GitFacts, LiveAction, View } from '../../src/shared/contract.ts';
import { itemId, resultItemId } from '../../src/shared/items.ts';
import { buildLive } from '../../src/shared/live.ts';
import { workerRows } from '../../src/shared/workers.ts';
import { detailOf, historyLines, itemOfAlert } from '../../src/window/detail.ts';
import { alertsOf } from '../../src/window/notices.ts';
import { HISTORY_ITEMS, VIEWS } from '../../src/window/fake/fixtures.ts';

const NOW = new Date('2026-11-22T08:45:00+08:00');
const workersOf = (v: View) => workerRows(v.router.values, NOW);

test('an epic: its title words, status, badges, description, links; its push action runs and needs no step', () => {
  const v = VIEWS.graph;
  const detail = detailOf(v, 'e-graph', workersOf(v), [], null);
  expect(detail).toMatchObject({ id: 'e-graph', kind: 'Epic', name: 'E-GRAPH: every state of a tile', status: 'building' });
  expect(detail.badges.map((b) => b.text)).toEqual(['app', '6 parts']);
  expect(detail.description).toHaveLength(2);
  expect(detail.links).toEqual(['Epic plan']);
  expect(detail.actions.map((a) => a.id)).toEqual(['push-main']);
  expect(detail.steps).toEqual([]);
});

test('a work unit: its epic by name, its dependencies by name, its worker, and the steps of the actions that need input', () => {
  const v = VIEWS.graph;
  const detail = detailOf(v, 'e-graph-w2', workersOf(v), [], null);
  expect(detail.kind).toBe('Work unit');
  expect(detail.epic).toBe('E-GRAPH: every state of a tile');
  expect(detail.dependsOn).toEqual([{ name: 'W1: the base', outside: false }]);
  expect(detail.workers.map((w) => w.name)).toEqual(['e-appbuild-w3', 'e-applist-w5']);
  expect(detail.workers.every((w) => w.word === 'Busy')).toBe(true);
  expect(detail.actions.map((a) => a.id)).toEqual(['sign']);
  expect(detail.steps.map((s) => s.act.id)).toEqual(['test', 'clean', 'push']);
  expect(detail.steps.every((s) => s.unit === null)).toBe(true);
});

test('a step and an alert: the title words by kind, and a store alert that asks is a Question', () => {
  const v = VIEWS.live;
  expect(detailOf(v, 'e-gone-lint', workersOf(v), [], null).kind).toBe('Step');
  expect(detailOf(v, 'n-merged', workersOf(v), [], null).kind).toBe('Alert');
  expect(detailOf(v, 'n-question', workersOf(v), [], null).kind).toBe('Question');
  expect(detailOf(v, 'e-broken', workersOf(v), [], null).kind).toBe('Item');
});

test('a row that could not be read is Item with its problem, its id in the name, and no action', () => {
  const v = VIEWS.live;
  const detail = detailOf(v, 'e-broken', workersOf(v), [], null);
  expect(detail.kind).toBe('Item');
  expect(detail.name).toBe('e-broken');
  expect(detail.problem).toMatch(/badges must be/);
  expect(detail.actions).toEqual([]);
  expect(detail.steps).toEqual([]);
});

test('an item the store no longer holds is Gone at the history\'s leave time, with its facts and links', () => {
  const history = HISTORY_ITEMS['e-x-w1'] ?? null;
  const detail = detailOf(VIEWS.live, 'e-x-w1', [], [], history);
  expect(detail.kind).toBe('Work unit');
  expect(detail.name).toBe('W1 · The store');
  expect(detail.gone).toMatch(/^Gone at /);
  expect(detail.links).toEqual(['Plan']);
  expect(detail.description).toEqual(['The store in SQLite.']);
  expect(detail.actions).toEqual([]);
  expect(detail.item).toBeNull();
});

test('a sign-off whose review is not a PASS is a step with the git unit its waiver requests name', () => {
  const tip = 'b'.repeat(40);
  const sign: LiveAction = { id: 'sign', label: 'Sign off', level: 'predefined', kind: 'sign-off', branch: 'wu/E-X/w1', tip };
  const item = (code: string, type: 'epic' | 'wu', over: Record<string, unknown> = {}) => ({
    n: code.length,
    at: '2026-12-07T09:00:00+07:00',
    item: { schema: 'item/v2', code, type, description: [], badges: [], links: [], actions: [], 'needs-user': false, ...over },
  });
  const store = {
    'e-x': item('e-x', 'epic', { name: 'E-X: the thing', status: 'building' }),
    'e-x-w1': item('e-x-w1', 'wu', { parent: 'e-x', name: 'W1', status: 'to-sign', actions: [sign], 'needs-user': true }),
  };
  const live = buildLive(store, null, (a) => ({ level: a.level, raised: null }));
  const v: View = { ...structuredClone(VIEWS.live), live, git: { ...(structuredClone(VIEWS.live).git as GitFacts), reviews: { [tip]: { verdict: 'FAIL', blockers: 2, importants: 1 } } } };
  const detail = detailOf(v, 'e-x-w1', [], [], null);
  expect(detail.steps.map((s) => s.act.id)).toEqual(['sign']);
  expect(detail.actions).toEqual([]);
  // The list's own result id: the unit and its branch's hash (shared/items.ts resultItemId, E-APPBUILD.W9).
  expect(detail.steps[0]?.unit).toBe(resultItemId(sign.branch, tip, false));
});

test('a store alert names its item; a log alert names the work unit it mentions when the store holds it, else nothing', () => {
  const v = VIEWS.live;
  const alerts = alertsOf(v);
  const store = alerts.find((a) => a.source === 'store' && a.code === 'n-question');
  expect(store).toBeDefined();
  expect(itemOfAlert(v, store as NonNullable<typeof store>)).toBe('n-question');
  const log = { ...(store as NonNullable<typeof store>), source: 'log' as const, code: null, item: null, wu: 'E-APPBUILD.W5' };
  expect(itemOfAlert(v, log)).toBe('e-appbuild-w5');
  expect(itemOfAlert(v, { ...log, wu: 'E-NOWHERE.W9' })).toBeNull();
  expect(itemOfAlert(v, { ...log, wu: null })).toBeNull();
});

test('the history lines: each entry\'s time, who, text and lines, and whether the store cut the timeline', () => {
  const body = historyLines(HISTORY_ITEMS['e-x-w1'] ?? null);
  expect(body.lines).toHaveLength(6);
  expect(body.lines[0]).toMatchObject({ who: null, text: 'Put on Items', lines: ['type: wu', 'name: W1 · The store', 'status: to-read'] });
  expect(body.lines[1]?.who).toBe('you');
  expect(body.lines[0]?.time).toMatch(/\S/);
  expect(body.cut).toBe(false);
  const cut = historyLines({ ...(HISTORY_ITEMS['e-x-w1'] as NonNullable<(typeof HISTORY_ITEMS)['e-x-w1']>), cut: true });
  expect(cut.cut).toBe(true);
  expect(historyLines(null)).toEqual({ lines: [], cut: false, problem: null });
});
