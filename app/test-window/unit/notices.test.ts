// notices.ts, the notices pane's pure logic (E-APPBUILD.W5): the merged list of the update log's alerts and the
// store's notice rows, newest first; each alert's stable key; the read marks the window keeps for itself; the
// page of 20; an answer's delivery in the window's words; and the time as a card reads it.
import { expect, test } from 'vitest';
import type { LiveItem, LiveRow, View } from '../../src/shared/contract.ts';
import { NO_ROUTER } from '../../src/shared/live.ts';
import type { AnswerArgs, Delivery } from '../../src/shared/router.ts';
import { alertsOf, deliveryWords, keyOf, markRead, page, readMarks, timeText, type MarksStorage } from '../../src/window/notices.ts';
import { VIEWS } from '../../src/window/fake/fixtures.ts';

const ARGS: AnswerArgs = { item: 'n-question', action: 'answer', choice: 'Yes' };

function noticeItem(code: string, over: Partial<LiveItem> = {}): LiveItem {
  return {
    schema: 'item/v2',
    code,
    type: 'notice',
    name: code,
    description: [],
    status: 'waiting',
    badges: [],
    links: [],
    actions: [],
    'needs-user': false,
    ...over,
  };
}

function row(id: string, n: number, at: string, item: LiveItem | null, problem: string | null = null): LiveRow {
  return {
    id,
    depth: 0,
    top: id,
    n,
    at,
    item,
    problem,
    acts: item === null ? [] : item.actions.map((a) => ({ id: a.id, level: a.level, raised: null })),
    waits: item?.['needs-user'] === true,
  };
}

/** A view with its log alerts and store rows replaced. */
function withRows(alerts: View['alerts'], rows: LiveRow[], run: string | null = 'keel-1c.20261206-080000.1'): View {
  const v = structuredClone(VIEWS.live);
  v.router.run = run;
  v.alerts = alerts;
  v.live.rows = rows;
  return v;
}

const LOG_TWO: View['alerts'] = [
  { n: 40, at: '2026-12-06T08:40:00+07:00', headline: 'Plan to read: W5', lines: ['Its plan is committed.'], wu: 'E-APPBUILD.W5', link: 'keel://wu/E-APPBUILD.W5', shown: true },
  { n: 41, at: '2026-12-06T08:44:00+07:00', headline: 'Question: merge order', lines: ['Merge W5 before W6?'], wu: null, link: null, shown: false },
];

test('one alert per log line and per depth-0 notice row, none for an epic, a work unit or a step', () => {
  const rows = [
    row('e-appbuild', 9, '2026-12-06T09:10:00+07:00', noticeItem('e-appbuild', { type: 'epic' })),
    row('e-appbuild-w5', 10, '2026-12-06T09:11:00+07:00', noticeItem('e-appbuild-w5', { type: 'wu', parent: 'e-appbuild' })),
    row('n-question', 7, '2026-12-06T09:00:00+07:00', noticeItem('n-question')),
    row('n-plain', 8, '2026-12-06T08:30:00+07:00', noticeItem('n-plain', { status: 'done' })),
    row('n-broken', 6, '2026-12-06T08:20:00+07:00', null, 'its name is missing'),
    { ...row('n-child', 11, '2026-12-06T09:12:00+07:00', noticeItem('n-child')), depth: 1, top: 'e-appbuild-w5' },
  ];
  const alerts = alertsOf(withRows(LOG_TWO, rows));
  expect(alerts.map((a) => a.headline === '' ? a.code : a.headline)).toEqual(['n-question', 'Question: merge order', 'Plan to read: W5', 'n-plain', 'n-broken']);
  expect(alerts.map((a) => a.source)).toEqual(['store', 'log', 'log', 'store', 'store']);
  expect(alerts.map((a) => a.kind)).toEqual(['Alert', 'Alert', 'Alert', 'Alert', 'Alert']);
});

test('a notice with an answer action is a Question: its prompt, choices and typed box; other actions keep their care', () => {
  const item = noticeItem('n-question', {
    name: 'Merge E-SANDTRIM first?',
    description: ['Both change the same files.', 'W5 and E-SANDTRIM touch the same paths.'],
    badges: [{ text: 'app', tone: 'info' }],
    'needs-user': true,
    links: [{ label: 'Plan', kind: 'doc', path: 'docs/work/w5.html', tip: 'a'.repeat(40) }],
    actions: [
      { id: 'answer', label: 'Answer', level: 'predefined', kind: 'answer', prompt: 'Merge E-SANDTRIM first this time?', choices: ['Yes', 'No'], typed: true },
      { id: 'merge', label: 'Merge later', level: 'normal', line: 'keel mr merge wu x', folder: '/Users/you/code/keel', why: 'It merges.' },
      { id: 'clean', label: 'Remove the scratch', level: 'needs-review', line: 'git clean -fdx', folder: '/Users/you/code/keel', why: 'It deletes files.' },
    ],
  });
  const [alert] = alertsOf(withRows([], [row('n-question', 7, '2026-12-06T09:00:00+07:00', item)]));
  expect(alert?.kind).toBe('Question');
  expect(alert?.answer).toEqual({ id: 'answer', prompt: 'Merge E-SANDTRIM first this time?', choices: ['Yes', 'No'], typed: true });
  expect(alert?.actions).toEqual([
    { id: 'merge', words: 'Merge later…', care: 'types the line', opens: true, run: null, running: false, off: false },
    { id: 'clean', words: 'Remove the scratch…', care: 'asks first', opens: true, run: null, running: false, off: false },
  ]);
  expect(alert?.headline).toBe('Merge E-SANDTRIM first?');
  expect(alert?.lines).toEqual(['Both change the same files.', 'W5 and E-SANDTRIM touch the same paths.']);
  expect(alert?.badges).toEqual([{ text: 'app', tone: 'info' }]);
  expect(alert?.waits).toBe(true);
  expect(alert?.links).toEqual(['Plan']);
  expect(alert?.item).toBe('n-question');
});

test('a log alert carries only the kind and its time: no status, badge, link or action', () => {
  const alerts = alertsOf(withRows(LOG_TWO, []));
  for (const alert of alerts) {
    expect(alert.kind).toBe('Alert');
    expect(alert.status).toBeNull();
    expect(alert.badges).toEqual([]);
    expect(alert.links).toEqual([]);
    expect(alert.actions).toEqual([]);
    expect(alert.answer).toBeNull();
    expect(alert.item).toBeNull();
  }
  expect(alerts.find((a) => a.n === 40)?.wu).toBe('E-APPBUILD.W5');
});

test('the order is newest first by time, the larger n first at the same time', () => {
  const same = '2026-12-06T09:00:00+07:00';
  const alerts = alertsOf(
    withRows(
      [{ n: 4, at: same, headline: 'log four', lines: [], wu: null, link: null, shown: false }],
      [
        row('n-old', 2, '2026-12-06T08:00:00+07:00', noticeItem('n-old')),
        row('n-same-low', 1, same, noticeItem('n-same-low')),
        row('n-same-high', 9, same, noticeItem('n-same-high')),
      ],
    ),
  );
  expect(alerts.map((a) => a.headline)).toEqual(['n-same-high', 'log four', 'n-same-low', 'n-old']);
});

test('keyOf is stable: the log run and n, the store code and n', () => {
  expect(keyOf({ source: 'log', run: 'keel-1c.1', code: null, n: 41 })).toBe('log:keel-1c.1:41');
  expect(keyOf({ source: 'store', run: null, code: 'n-question', n: 7 })).toBe('store:n-question:7');
  const alerts = alertsOf(withRows(LOG_TWO, [row('n-question', 7, '2026-12-06T09:00:00+07:00', noticeItem('n-question'))]));
  expect(alerts.map((a) => a.key)).toEqual(['store:n-question:7', 'log:keel-1c.20261206-080000.1:41', 'log:keel-1c.20261206-080000.1:40']);
});

test('the marks passed in make an alert read; every other alert is New', () => {
  const view = withRows(LOG_TWO, [row('n-question', 7, '2026-12-06T09:00:00+07:00', noticeItem('n-question'))]);
  const alerts = alertsOf(view);
  expect(alerts.every((a) => a.unread)).toBe(true);
  const read = alertsOf(view, new Set([alerts[0]?.key ?? '', 'store:not-here:1']));
  expect(read.map((a) => a.unread)).toEqual([false, true, true]);
});

/** A storage in memory; with `refuse` both calls throw as a locked-down browser's do. */
function store(initial: Record<string, string> = {}, refuse = false): MarksStorage & { values: Record<string, string> } {
  const values = { ...initial };
  return {
    values,
    getItem: (key) => {
      if (refuse) throw new Error('denied');
      return Object.hasOwn(values, key) ? (values[key] as string) : null;
    },
    setItem: (key, value) => {
      if (refuse) throw new Error('denied');
      values[key] = value;
    },
  };
}

test('readMarks and markRead keep the marks per project; empty, malformed and refusing storage read as none and never throw', () => {
  const memory = store();
  expect(readMarks(memory, 'p0a1b2c3d')).toEqual(new Set());
  const once = markRead(memory, 'p0a1b2c3d', 'store:n-question:7');
  expect(once).toEqual(new Set(['store:n-question:7']));
  expect(readMarks(memory, 'p0a1b2c3d')).toEqual(new Set(['store:n-question:7']));
  expect(readMarks(memory, 'pffffffff')).toEqual(new Set());
  const twice = markRead(memory, 'p0a1b2c3d', 'log:run:1');
  expect(twice).toEqual(new Set(['store:n-question:7', 'log:run:1']));
  expect(JSON.parse(memory.values['keel.notices.read.p0a1b2c3d'] ?? 'null')).toEqual(['store:n-question:7', 'log:run:1']);
  expect(readMarks(store({ 'keel.notices.read.p0a1b2c3d': '{not json' }), 'p0a1b2c3d')).toEqual(new Set());
  expect(readMarks(store({ 'keel.notices.read.p0a1b2c3d': '{"a":1}' }), 'p0a1b2c3d')).toEqual(new Set());
  expect(readMarks(store({}, true), 'p0a1b2c3d')).toEqual(new Set());
  expect(markRead(store({}, true), 'p0a1b2c3d', 'store:x:1')).toEqual(new Set(['store:x:1']));
  expect(readMarks(null, 'p0a1b2c3d')).toEqual(new Set());
  expect(markRead(memory, '', 'store:x:1')).toEqual(new Set());
  expect(markRead(memory, 'p0a1b2c3d', '')).toEqual(twice);
});

test('page shows 20 at first and 20 more per Show more', () => {
  const list = Array.from({ length: 45 }, (_, at) => at);
  expect(page(list)).toHaveLength(20);
  expect(page(list, 40)).toHaveLength(40);
  expect(page(list, 0)).toEqual([]);
  expect(page(list, 100)).toHaveLength(45);
});

test('deliveryWords: the shared words, with no router saying Press Start router', () => {
  expect(deliveryWords({ state: 'sending', answer: 'Yes', args: ARGS })).toBe('Sending: Yes…');
  expect(deliveryWords({ state: 'sent', at: '2026-12-06T09:13:00+07:00', answer: 'Yes', args: ARGS })).toBe(
    `Sent at ${new Date('2026-12-06T09:13:00+07:00').toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}: Yes.`,
  );
  expect(deliveryWords({ state: 'read', at: '2026-12-06T09:14:00+07:00', answer: 'Yes', args: ARGS })).toBe(
    `Read by your router at ${new Date('2026-12-06T09:14:00+07:00').toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}: Yes.`,
  );
  expect(deliveryWords({ state: 'not-sent', answer: 'Yes', args: ARGS, why: NO_ROUTER, line: null })).toBe('Not sent: the router is not running. Press Start router, then answer again.');
  expect(deliveryWords({ state: 'not-sent', answer: 'Yes', args: ARGS, why: 'no answer action answer on n-question now', line: null })).toBe('Not sent: no answer action answer on n-question now.');
  expect(deliveryWords({ state: 'not-sent', answer: 'Yes', args: ARGS, why: 'a router outside the app', line: 'Owner (app): n-question answer: Yes' })).toBe('Not sent: a router outside the app. Type this line in its terminal:');
  expect(deliveryWords({ state: 'refused', answer: 'Yes', args: ARGS, why: 'it was written too long ago' })).toBe("Not read: your router's inbox refused it (it was written too long ago). Answer again.");
});

test('timeText: the clock today, the date before it on another day', () => {
  const at = '2026-12-06T10:12:00+07:00';
  const clock = new Date(at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  expect(timeText(at, new Date(at))).toBe(clock);
  const day = new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  expect(timeText(at, new Date('2026-12-07T10:00:00+07:00'))).toBe(`${day}, ${clock}`);
  expect(timeText('not a time')).toBe('not a time');
});
