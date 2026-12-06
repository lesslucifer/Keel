// The board's pure logic (src/window/board.ts): the cards of the left pane, the pick after a read, the router
// chip's words and the panes' bounds. No render: the inputs are the contract's own shapes.
import { describe, expect, test } from 'vitest';
import type { RouterInfo, View } from '../../src/shared/contract.ts';
import { buildLive } from '../../src/shared/live.ts';
import { workerRows } from '../../src/shared/workers.ts';
import { LEFT_LIMITS, MIDDLE_MIN, RIGHT_LIMITS, paneBounds, pickAfterRead, rootCards, routerChipOf, shortCode } from '../../src/window/board.ts';
import { DOCK_MIN_PANEL } from '../../src/window/dock.ts';
import { noProjectView } from '../../src/window/fake/fixtures.ts';

const AT = '2026-12-06T09:00:00+07:00';
const put = (n: number, item: Record<string, unknown>) => ({ n, at: AT, item: { schema: 'item/v2', type: 'notice', description: [], badges: [], links: [], actions: [], 'needs-user': false, ...item } });
const diff = (branch: string) => [{ label: 'Changes', kind: 'diff', branch }];

function store(): Record<string, unknown> {
  return {
    'e-x': put(1, { code: 'e-x', type: 'epic', name: 'E-X: the first epic', status: 'building', badges: [{ text: 'app', tone: 'info' }, { text: 'rule files', tone: 'bad' }] }),
    'e-x-w1': put(2, { code: 'e-x-w1', type: 'wu', parent: 'e-x', name: 'W1', status: 'merged' }),
    'e-x-w2': put(3, { code: 'e-x-w2', type: 'wu', parent: 'e-x', name: 'W2', status: 'building', 'needs-user': true, links: diff('wu/E-X/w2-b') }),
    'e-x-w3': put(4, { code: 'e-x-w3', type: 'wu', parent: 'e-x', name: 'W3', status: 'to-sign', links: diff('wu/E-X/w3-c') }),
    'e-x-w4': put(5, { code: 'e-x-w4', type: 'wu', parent: 'e-x', name: 'W4', status: 'planning', badges: [{ text: 'x'.repeat(25), tone: 'info' }] }),
    'e-y': put(6, { code: 'e-y', type: 'epic', name: 'E-Y: the second epic', status: 'planning' }),
    'wu-root': put(7, { code: 'wu-root', type: 'wu', parent: 'gone-epic', name: 'A work unit with no epic', status: 'to-read', 'needs-user': true }),
    'step-root': put(8, { code: 'step-root', type: 'step', parent: 'gone-epic', name: 'A step with no epic', status: 'building', links: diff('wu/E-X/w2-b') }),
    'a-notice': put(9, { code: 'a-notice', type: 'notice', name: 'A notice', status: 'done' }),
    broken: put(10, { code: 'broken', type: 'epic', name: 'Broken', status: 'planning', badges: [{ text: 'x'.repeat(25), tone: 'info' }] }),
  };
}

const NOW = new Date('2026-12-06T09:05:00+07:00');
const WORKERS = {
  'worker/w-two': { state: 'busy', branch: 'wu/E-X/w2-b', active: '2026-12-06T09:04:00+07:00' },
  'worker/w-two-b': { state: 'idle', branch: 'wu/E-X/w2-b', active: '2026-12-06T09:03:00+07:00' },
  'worker/w-three': { state: 'waiting', branch: 'wu/E-X/w3-c', active: '2026-12-06T09:04:00+07:00' },
};

function view(): View {
  const v = noProjectView();
  v.live = buildLive(store(), null);
  v.router = { run: 'r1', n: 3, values: WORKERS, heard: true, lastAt: AT, problem: null };
  return v;
}

const cards = () => rootCards(view(), workerRows(WORKERS, NOW));
const card = (id: string) => cards().find((c) => c.id === id);

describe('rootCards', () => {
  test('one card per root row that is not a notice, in the store\'s order; a part and a notice under no root have none', () => {
    const roots = view().live.rows.filter((r) => r.depth === 0 && r.item?.type !== 'notice').map((r) => r.id);
    expect(cards().map((c) => c.id)).toEqual(roots);
    expect(roots.sort()).toEqual(['broken', 'e-x', 'e-y', 'step-root', 'wu-root']);
    expect(card('a-notice')).toBeUndefined();
    expect(card('e-x-w2')).toBeUndefined();
  });

  test('the kind word is Epic, Work unit or Step; a root with no parent that is a work unit or a step has a card of its own', () => {
    expect(card('e-x')?.kind).toBe('Epic');
    expect(card('wu-root')?.kind).toBe('Work unit');
    expect(card('step-root')?.kind).toBe('Step');
    expect(card('wu-root')).toMatchObject({ code: 'wu-root', status: 'to-read', name: 'A work unit with no epic' });
  });

  test('a work unit or a step is a root when its epic is not in the store (item/v2 allows no other), and says so as its problem', () => {
    expect(card('wu-root')?.problem).toBe('its parent gone-epic is not in the store');
    expect(card('step-root')?.problem).toBe('its parent gone-epic is not in the store');
  });

  test('the parts are short codes and words: merged is a check mark, a row that could not be read is unreadable, none is empty', () => {
    expect(card('e-x')?.parts.map((p) => `${p.code} ${p.word}`).sort()).toEqual(['W1 ✓', 'W2 building', 'W3 to sign', 'W4 unreadable']);
    expect(card('e-y')?.parts).toEqual([]);
    expect(card('wu-root')?.parts).toEqual([]);
  });

  test('the badges are the item\'s own, with their tones', () => {
    expect(card('e-x')?.badges).toEqual([{ text: 'app', tone: 'info' }, { text: 'rule files', tone: 'bad' }]);
    expect(card('e-y')?.badges).toEqual([]);
  });

  test('waits count the item and its parts that need the owner or are to sign', () => {
    expect(card('e-x')?.waits).toBe(2);
    expect(card('e-y')?.waits).toBe(0);
    expect(card('wu-root')?.waits).toBe(1);
    expect(card('step-root')?.waits).toBe(0);
  });

  test('workers count the workers tied to the item or its parts, each once, however many tie to them', () => {
    expect(card('e-x')?.workers).toBe(3);
    expect(card('step-root')?.workers).toBe(2);
    expect(card('e-y')?.workers).toBe(0);
  });

  test('a root row that could not be read has a card with its problem and no kind it can know', () => {
    const broken = card('broken');
    expect(broken?.problem).toContain('badge');
    expect(broken).toMatchObject({ kind: 'Item', code: 'broken', status: null, name: '', badges: [] });
    expect(card('e-x')?.problem).toBeNull();
  });

  test('members are the codes of the item and every row under it', () => {
    expect(card('e-x')?.members.sort()).toEqual(['e-x', 'e-x-w1', 'e-x-w2', 'e-x-w3', 'e-x-w4']);
    expect(card('e-y')?.members).toEqual(['e-y']);
  });

  test('with no row there is no card', () => {
    expect(rootCards(noProjectView(), [])).toEqual([]);
  });
});

describe('rootCards cost', () => {
  test('it groups the rows in one pass: each row\'s top is read a bounded number of times however many roots there are', () => {
    const v = view();
    const copies = Array.from({ length: 30 }, (_, i) => v.live.rows.map((r) => ({ ...r, id: `${r.id}-${i}`, top: `${r.top}-${i}` }))).flat();
    let reads = 0;
    v.live = { ...v.live, rows: copies.map((r) => Object.defineProperty({ ...r }, 'top', { get: () => (reads++, r.top), enumerable: true })) };
    const out = rootCards(v, workerRows(WORKERS, NOW));
    expect(out.length).toBe(30 * 5);
    expect(reads).toBeLessThanOrEqual(3 * copies.length);
  });
});

describe('shortCode', () => {
  test('drops the parent prefix and capitalises a letter and digits', () => {
    expect(shortCode('e-x-w2', 'e-x')).toBe('W2');
    expect(shortCode('e-x-w1-result', 'e-x')).toBe('w1-result');
    expect(shortCode('other', 'e-x')).toBe('other');
    expect(shortCode('w3', 'e-x')).toBe('W3');
  });
});

describe('pickAfterRead', () => {
  const list = [
    { id: 'a', members: ['a', 'a1'] },
    { id: 'b', members: ['b', 'b1'] },
  ];
  test('keeps the picked code while its card is there', () => {
    expect(pickAfterRead('b', list, null)).toBe('b');
  });
  test('picks the first card when none is picked or the picked one has gone', () => {
    expect(pickAfterRead(null, list, null)).toBe('a');
    expect(pickAfterRead('gone', list, null)).toBe('a');
  });
  test('a focus on an item picks the card it sits in, over the pick', () => {
    expect(pickAfterRead('a', list, 'b1')).toBe('b');
    expect(pickAfterRead('a', list, 'b')).toBe('b');
  });
  test('a focus on no card changes nothing', () => {
    expect(pickAfterRead('b', list, 'nowhere')).toBe('b');
  });
  test('with no card nothing is picked', () => {
    expect(pickAfterRead('a', [], null)).toBeNull();
    expect(pickAfterRead(null, [], 'a')).toBeNull();
  });
});

describe('routerChipOf', () => {
  const running: RouterInfo = { state: 'running', since: '2026-12-06T09:12:00+07:00', session: null, outside: [] };
  const heard = { heard: true, lastAt: AT };
  const silent = { heard: false, lastAt: '2026-12-06T09:58:00+07:00' };

  test('every state is routerCard\'s: not read, starting, running, a problem, stopped, could not start, lost, outside, not running', () => {
    expect(routerChipOf(null, null, false)).toMatchObject({ badge: 'Not read', tone: 'set', buttons: [] });
    expect(routerChipOf(null, null, true)).toMatchObject({ badge: 'Starting', buttons: [] });
    expect(routerChipOf(running, heard, false)).toMatchObject({ badge: 'Running', tone: 'found', buttons: ['stop'] });
    expect(routerChipOf({ ...running, problem: 'trust the folder' }, heard, false)).toMatchObject({ badge: 'Running, with a problem', tone: 'missing', buttons: ['stop'] });
    expect(routerChipOf({ state: 'not-running', outside: [] }, null, false)).toMatchObject({ badge: 'Not running', tone: 'set', buttons: ['start'] });
    expect(routerChipOf({ state: 'stopped', at: AT, code: 0, signal: null, outside: [] }, null, false)).toMatchObject({ badge: 'Stopped', buttons: ['start'] });
    expect(routerChipOf({ state: 'stopped', at: AT, code: 1, signal: null, outside: [], problem: 'not trusted' }, null, false)).toMatchObject({ badge: 'Could not start', tone: 'missing', buttons: ['start'] });
    expect(routerChipOf({ state: 'lost', since: AT, why: 'no answer', outside: [] }, null, false)).toMatchObject({ badge: 'Lost', buttons: ['reconnect', 'stop'] });
    expect(routerChipOf({ state: 'not-running', outside: [{ pid: 4242, started: 'Sun Dec 6 09:15:00 2026' }] }, null, false)).toMatchObject({ badge: 'Outside the app', tone: 'missing', buttons: ['stop-outside'] });
  });

  test('a running router whose log is silent reads Not heard in the warn tone, with the time and Stop router…', () => {
    const chip = routerChipOf(running, silent, false);
    expect(chip).toMatchObject({ badge: 'Not heard', tone: 'warn', buttons: ['stop'] });
    expect(chip.line).toMatch(/^Not heard since \d{1,2}:\d{2}.*: live states may be old\.$/);
  });

  test('Not heard with no time still says it', () => {
    expect(routerChipOf(running, { heard: false, lastAt: null }, false).line).toBe('Not heard: live states may be old.');
  });

  test('Not heard does not lay over a read with no run, a heard log, a start in progress, a problem or any other state', () => {
    expect(routerChipOf(running, null, false).badge).toBe('Running');
    expect(routerChipOf(running, heard, false).badge).toBe('Running');
    expect(routerChipOf(running, silent, true).badge).toBe('Starting');
    expect(routerChipOf({ ...running, problem: 'trust the folder' }, silent, false).badge).toBe('Running, with a problem');
    expect(routerChipOf({ state: 'not-running', outside: [] }, silent, false).badge).toBe('Not running');
  });
});

describe('paneBounds', () => {
  const wide = { width: 1400, height: 900 };
  const none = { left: null, right: null, bottom: null };

  test('the panes open at 360, 400 and a quarter of the window\'s height, inside their limits', () => {
    const b = paneBounds(wide, none);
    expect(b.left).toEqual({ size: 360, min: 200, max: 480 });
    expect(b.right).toEqual({ size: 400, min: 220, max: 520 });
    expect(b.bottom).toEqual({ size: 225, min: DOCK_MIN_PANEL, max: 720 });
  });

  test('a size is held between its least and its most', () => {
    expect(paneBounds(wide, { left: 100, right: 900, bottom: 5000 })).toMatchObject({ left: { size: 200 }, right: { size: 520 }, bottom: { size: 720 } });
    expect(paneBounds(wide, { left: 1000, right: 10, bottom: 1 })).toMatchObject({ left: { size: 480 }, right: { size: 220 }, bottom: { size: DOCK_MIN_PANEL } });
  });

  test('the middle keeps 360: the side panes shrink toward their least sizes first, each by its share, and the most of one leaves room for the other', () => {
    const b = paneBounds({ width: 1000, height: 900 }, { left: 480, right: 520, bottom: null });
    expect(b.left.size + b.right.size).toBe(1000 - MIDDLE_MIN);
    expect(b.left.size).toBeGreaterThanOrEqual(LEFT_LIMITS.min);
    expect(b.right.size).toBeGreaterThanOrEqual(RIGHT_LIMITS.min);
    expect(b.left.max).toBe(Math.min(480, 1000 - MIDDLE_MIN - b.right.size));
    expect(b.right.max).toBe(Math.min(520, 1000 - MIDDLE_MIN - b.left.size));
  });

  test('below both least sizes plus 360 the side panes stay at their least and the middle scrolls sideways', () => {
    const b = paneBounds({ width: 700, height: 900 }, { left: 480, right: 520, bottom: null });
    expect(b.left.size).toBe(LEFT_LIMITS.min);
    expect(b.right.size).toBe(RIGHT_LIMITS.min);
    expect(b.left.max).toBe(LEFT_LIMITS.min);
    expect(b.right.max).toBe(RIGHT_LIMITS.min);
  });

  test('at the main part\'s opening window, 820 by 520, the side panes share the 460 px beside the middle by their slack and the middle is exactly 360; the bottom opens at its least', () => {
    const b = paneBounds({ width: 820, height: 520 }, none);
    expect(b.left.size + b.right.size).toBe(820 - MIDDLE_MIN);
    expect(b.left.size).toBeGreaterThanOrEqual(LEFT_LIMITS.min);
    expect(b.right.size).toBeGreaterThanOrEqual(RIGHT_LIMITS.min);
    expect([b.left.size, b.right.size]).toEqual([219, 241]);
    expect(b.bottom.size).toBe(DOCK_MIN_PANEL);
  });

  test('a small window never makes the bottom pane\'s most smaller than its least', () => {
    const b = paneBounds({ width: 1400, height: 100 }, none);
    expect(b.bottom).toEqual({ size: DOCK_MIN_PANEL, min: DOCK_MIN_PANEL, max: DOCK_MIN_PANEL });
  });
});
