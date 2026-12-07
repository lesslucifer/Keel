// The fake's fixtures: every scenario the browser mode names exists, and each one's AppState has
// the shapes the contract gives state.get, so the screens are drawn from data the main part could send.
import { describe, expect, test } from 'vitest';
import { ITEM_ID_SOURCE, ITEM_KINDS, NOTE_KINDS, PROJECT_ID_SOURCE, SLOT_CAP, TOOL_NAMES, type AppState, type View } from '../../src/shared/contract.ts';
import { tilesOf } from '../../src/window/graph.ts';
import { workerRows } from '../../src/shared/workers.ts';
import { ROUTER_NAMES, SCENARIOS, SCENARIO_NAMES, VIEWS, VIEW_NAMES, routerInfoOf, routerOf, scenarioOf, viewOf } from '../../src/window/fake/fixtures.ts';

/** Every way `s` departs from the contract's AppState, in words. */
function problems(s: AppState): string[] {
  const out: string[] = [];
  const str = (v: unknown) => typeof v === 'string';
  if (!str(s.version) || s.version === '') out.push('version');
  if (!Array.isArray(s.path.entries) || !s.path.entries.every((e) => str(e) && e.startsWith('/'))) out.push('path.entries');
  if (!['login-shell', 'fallback'].includes(s.path.source)) out.push('path.source');
  if ((s.path.source === 'login-shell') !== (s.path.reason === null)) out.push('path.reason');
  if (JSON.stringify(Object.keys(s.tools).sort()) !== JSON.stringify([...TOOL_NAMES].sort())) out.push('tools');
  for (const tool of TOOL_NAMES) {
    const t = s.tools[tool];
    if (!['set', 'path', 'missing'].includes(t.source)) out.push(`${tool}.source`);
    if ((t.source === 'missing') !== (t.path === null)) out.push(`${tool}.path`);
    if (t.path !== null && !t.path.startsWith('/')) out.push(`${tool}.path absolute`);
    if (t.problem !== null && !str(t.problem)) out.push(`${tool}.problem`);
    if (t.source === 'missing' && t.problem === null) out.push(`${tool}.problem says why`);
  }
  if (s.projects.length > 1) out.push('one project at most');
  for (const p of s.projects) {
    if (!new RegExp(PROJECT_ID_SOURCE).test(p.id)) out.push(`project id ${p.id}`);
    if (!p.path.startsWith('/') || p.name === '') out.push(`project ${p.id}`);
  }
  return out;
}

test('the scenarios are exactly the nine the browser mode offers', () => {
  expect([...SCENARIO_NAMES]).toEqual(['one-project', 'no-project', 'tool-missing', 'path-fallback', 'refusing', 'failing', 'slow', 'long-values', 'build-mismatch']);
  expect(Object.keys(SCENARIOS).sort()).toEqual([...SCENARIO_NAMES].sort());
});

test('each scenario\'s state passes the contract\'s shapes', () => {
  for (const name of SCENARIO_NAMES) expect(problems(SCENARIOS[name].state), name).toEqual([]);
});

test('each scenario says what it shows: no-project has none, tool-missing a missing tool, path-fallback the fallback and why, slow a delay', () => {
  expect(SCENARIOS['one-project'].state.projects).toHaveLength(1);
  expect(SCENARIOS['no-project'].state.projects).toHaveLength(0);
  expect(Object.values(SCENARIOS['tool-missing'].state.tools).some((t) => t.source === 'missing')).toBe(true);
  expect(SCENARIOS['path-fallback'].state.path).toMatchObject({ source: 'fallback', reason: expect.stringMatching(/\S/) });
  expect(SCENARIOS.refusing.answers).toBe('refuse');
  expect(SCENARIOS.failing.answers).toBe('fail');
  expect(SCENARIOS.slow.delayMs).toBe(800);
  expect(SCENARIOS['one-project'].delayMs).toBe(0);
});

test('the tools\' paths are shaped like a real Mac\'s', () => {
  expect(SCENARIOS['one-project'].state.tools.git.path).toBe('/opt/homebrew/bin/git');
});

test('scenarioOf reads a name, and anything else (none, unknown, markup) is the default one-project', () => {
  expect(scenarioOf('no-project')).toBe('no-project');
  expect(scenarioOf(null)).toBe('one-project');
  expect(scenarioOf('nope')).toBe('one-project');
  expect(scenarioOf('<b>x</b>')).toBe('one-project');
  expect(scenarioOf('constructor')).toBe('one-project');
});

const WU = /^E-[A-Z0-9]{1,16}\.W[0-9]{1,3}$/;
const SHA = /^[0-9a-f]{40}$/;

/** Every way `v` departs from the contract's View, in words. */
function viewProblems(v: View): string[] {
  const out: string[] = [];
  const iso = (s: unknown) => typeof s === 'string' && !Number.isNaN(Date.parse(s));
  if (v.project !== null && (!new RegExp(PROJECT_ID_SOURCE).test(v.project.id) || v.project.name === '')) out.push('project');
  if (v.project === null && v.git !== null) out.push('git without a project');
  if (v.git !== null) {
    for (const b of v.git.branches) {
      if (b.name === '' || b.name.startsWith('refs/') || !SHA.test(b.tip)) out.push(`branch ${b.name}`);
      if (![b.ahead, b.behind].every((x) => Number.isInteger(x) && x >= 0)) out.push(`branch ${b.name} counts`);
    }
    if (JSON.stringify(Object.keys(v.git.notes).sort()) !== JSON.stringify([...NOTE_KINDS].sort())) out.push('notes kinds');
    for (const k of NOTE_KINDS) if (!v.git.notes[k].every((t) => SHA.test(t))) out.push(`notes ${k}`);
    const names = new Set(v.git.branches.map((b) => b.name));
    for (const [target, held] of Object.entries(v.git.merged)) if (!names.has(target) || !held.every((h) => names.has(h))) out.push(`merged ${target}`);
    for (const w of v.git.worktrees) if (!w.path.startsWith('/') || (w.tip !== null && !SHA.test(w.tip))) out.push(`worktree ${w.path}`);
  }
  const r = v.router;
  if ((r.run === null) !== (Object.keys(r.values).length === 0 && r.n === 0)) out.push('router run');
  if (r.lastAt !== null && !iso(r.lastAt)) out.push('router lastAt');
  if (r.heard && r.lastAt === null) out.push('heard with no line');
  for (const a of v.alerts) {
    if (!Number.isInteger(a.n) || a.n < 1 || !iso(a.at) || a.headline === '' || a.lines.length < 1 || a.lines.length > 2) out.push(`alert ${a.n}`);
    if (a.wu !== null && !WU.test(a.wu)) out.push(`alert ${a.n} wu`);
  }
  if (v.focus !== null && ((v.focus.wu !== null && !WU.test(v.focus.wu)) || !Number.isInteger(v.focus.seq))) out.push('focus');
  if (v.git !== null) {
    for (const tip of Object.keys(v.git.reviews)) if (!v.git.notes.cr.includes(tip)) out.push(`review ${tip} without a cr note`);
    for (const b of [...v.git.open.epics, ...v.git.open.units, ...v.git.open.tasks]) if (!v.git.branches.some((x) => x.name === b)) out.push(`open ${b} is no branch`);
    for (const [tip, at] of Object.entries(v.git.times)) if (!SHA.test(tip) || !iso(at)) out.push(`time ${tip}`);
  }
  if (v.changedAt !== null && !iso(v.changedAt)) out.push('changedAt');
  const ids = new Set<string>();
  for (const i of v.items) {
    if (!new RegExp(ITEM_ID_SOURCE).test(i.id) || i.id.length > SLOT_CAP || ids.has(i.id)) out.push(`item ${i.id}`);
    ids.add(i.id);
    if (!(ITEM_KINDS as readonly string[]).includes(i.kind) || !i.id.startsWith(`${i.kind}/`)) out.push(`item ${i.id} kind`);
    if (i.wu !== null && !WU.test(i.wu)) out.push(`item ${i.id} wu`);
    if (i.since !== null && !iso(i.since)) out.push(`item ${i.id} since`);
    if (i.tip !== null && !/^[0-9a-f]{7}$/.test(i.tip)) out.push(`item ${i.id} tip`);
    if (i.title === '' || i.why === '') out.push(`item ${i.id} words`);
    if ((i.open === 'text') !== (i.text.length > 0)) out.push(`item ${i.id} text`);
    if (i.markable !== (i.kind === 'plan' || i.kind === 'question')) out.push(`item ${i.id} markable`);
    if (i.group === 'sent' && !i.markable) out.push(`item ${i.id} sent`);
  }
  const order = ['yours', 'not-yours', 'sent'];
  if (v.items.some((x, k) => k > 0 && order.indexOf(x.group) < order.indexOf((v.items[k - 1] as { group: string }).group))) out.push('items order');
  const c = { yours: v.items.filter((i) => i.group === 'yours').length, notYours: v.items.filter((i) => i.group === 'not-yours').length, sent: v.items.filter((i) => i.group === 'sent').length };
  if (JSON.stringify(c) !== JSON.stringify(v.counts)) out.push('counts');
  if (!v.router.heard && v.items.some((i) => ['plan', 'question', 'worker', 'motion'].includes(i.kind))) out.push('router items while not heard');
  return out;
}

test('the views are exactly the ones the fixtures name, and each passes the contract\'s shapes', () => {
  expect([...VIEW_NAMES]).toEqual(['live', 'every-kind', 'nothing-waits', 'no-run', 'not-heard', 'after-restart', 'focus', 'items', 'items-catching-up', 'empty-store', 'focus-item', 'graph', 'graph-long', 'graph-empty', 'notices-many', 'notices-empty', 'popup-epic', 'popup-sign', 'popup-failed', 'popup-waived', 'popup-commit', 'popup-line', 'popup-running', 'popup-gone', 'popup-broken', 'popup-question', 'popup-long', 'terminals', 'terminals-empty', 'terminals-long']);
  expect(Object.keys(VIEWS).sort()).toEqual([...VIEW_NAMES].sort());
  for (const name of VIEW_NAMES) expect(viewProblems(VIEWS[name]), name).toEqual([]);
});

test('every popup view holds only rows the store can read: the one made to fail is the only one with a problem', () => {
  for (const name of VIEW_NAMES.filter((n) => n.startsWith('popup-'))) {
    expect(VIEWS[name].live.rows.filter((row) => row.problem !== null).map((row) => row.id), name).toEqual(['e-popup-bad']);
  }
});

test('each view says what it shows: live is heard with stages and an alert, no-run has no run, not-heard is silent, after-restart a run with no values, focus a work unit', () => {
  expect(VIEWS.live.router).toMatchObject({ heard: true, run: expect.stringMatching(/\S/) });
  expect(Object.keys(VIEWS.live.router.values).some((k) => k.endsWith('/stage'))).toBe(true);
  expect(VIEWS.live.alerts.length).toBeGreaterThan(0);
  expect(VIEWS['no-run'].router.run).toBeNull();
  expect(VIEWS['not-heard'].router.heard).toBe(false);
  expect(VIEWS['not-heard'].router.lastAt).not.toBeNull();
  expect(VIEWS['after-restart'].router.values).toEqual({});
  expect(VIEWS['after-restart'].router.run).not.toBeNull();
  expect(VIEWS.focus.focus).toMatchObject({ wu: expect.stringMatching(WU) });
});

test('each scenario carries a view: no-project the view with no project, long-values its long name and command, every other the live view', () => {
  for (const name of SCENARIO_NAMES) {
    if (name === 'no-project') expect(SCENARIOS[name].view.project, name).toBeNull();
    else if (name === 'long-values') expect(SCENARIOS[name].view, name).not.toEqual(VIEWS.live);
    else expect(SCENARIOS[name].view, name).toEqual(VIEWS.live);
  }
});

test('long-values passes the contract\'s shapes and its name, path and command are long enough to wrap', () => {
  const s = SCENARIOS['long-values'].state;
  expect(problems(s)).toEqual([]);
  const v = SCENARIOS['long-values'].view;
  expect(viewProblems(v)).toEqual([]);
  expect(s.projects[0]?.path.length).toBeGreaterThan(90);
  expect(s.projects[0]?.name).toBe('keel-design-system-and-window-parts-rework');
  expect(s.tools.claude.path?.length).toBeGreaterThan(70);
  const title = v.items.find((i) => i.title.length > 120);
  expect(title).toBeDefined();
  const command = v.items.find((i) => (i.line ?? '').length > 120);
  expect(command).toBeDefined();
  expect((command?.line ?? '').split(/\s+/).some((run) => run.length >= 60)).toBe(true);
});

test('every-kind holds each item kind in its group, nothing-waits holds none, and ?view= names a view or none', () => {
  const kinds = new Set(VIEWS['every-kind'].items.map((i) => i.kind));
  expect([...kinds].sort()).toEqual([...ITEM_KINDS].sort());
  expect(new Set(VIEWS['every-kind'].items.map((i) => i.group))).toEqual(new Set(['yours', 'not-yours', 'sent']));
  expect(VIEWS['nothing-waits'].items).toEqual([]);
  expect(viewOf('every-kind')).toBe('every-kind');
  for (const v of [null, '', 'x', 'constructor', '<b>live</b>']) expect(viewOf(v)).toBeNull();
});

test('the live view draws the board: seven root rows that are not notices (two epics with parts, an epic with none, a work unit and a step whose epic left, two rows that could not be read), and the notices that are no root', () => {
  const rows = VIEWS.live.live.rows;
  const roots = rows.filter((r) => r.depth === 0);
  expect(roots.map((r) => r.id).sort()).toEqual(['e-appbuild', 'e-broken', 'e-empty', 'e-gone-lint', 'e-gone-w2', 'e-keelfix', 'n-broken', 'n-link', 'n-long', 'n-merged', 'n-question', 'n-waits']);
  expect(roots.filter((r) => r.item?.type === 'notice').map((r) => r.id).sort()).toEqual(['n-link', 'n-long', 'n-merged', 'n-question', 'n-waits']);
  expect(rows.filter((r) => r.top === 'e-appbuild' && r.depth === 1)).toHaveLength(5);
  expect(rows.filter((r) => r.top === 'e-keelfix' && r.depth === 1)).toHaveLength(2);
  expect(rows.filter((r) => r.top === 'e-empty')).toHaveLength(1);
  expect(roots.find((r) => r.id === 'e-broken')).toMatchObject({ item: null, problem: expect.stringMatching(/\S/) });
  expect(roots.find((r) => r.id === 'n-broken')).toMatchObject({ item: null, problem: expect.stringMatching(/\S/) });
  expect(roots.find((r) => r.id === 'e-gone-w2')?.problem).toBe('its parent e-gone is not in the store');
  expect(rows.some((r) => r.item?.deps !== undefined)).toBe(true);
  expect(Object.keys(VIEWS.live.router.values).filter((k) => k.startsWith('worker/')).length).toBeGreaterThanOrEqual(2);
});

test('the long-values scenario gives the first epic a name and badges long enough to wrap, and the others keep theirs', () => {
  const long = SCENARIOS['long-values'].view.live.rows.find((r) => r.id === 'e-appbuild');
  const plain = VIEWS.live.live.rows.find((r) => r.id === 'e-appbuild');
  expect((long?.item?.name ?? '').length).toBeGreaterThan(100);
  expect((plain?.item?.name ?? '').length).toBeLessThan(60);
  expect(long?.item?.badges.length).toBe(3);
});

test('the build-mismatch scenario reports a build the window does not run, and the others report the window\'s own', () => {
  expect(SCENARIOS['build-mismatch'].state.build).toBe('older @ 00000000');
  expect(SCENARIOS['one-project'].state.build).not.toBe('older @ 00000000');
});

test('the routers are the six states of router.status, each a copy, and routerOf reads a name or none', () => {
  expect([...ROUTER_NAMES]).toEqual(['not-running', 'running', 'stopped', 'could-not-start', 'lost', 'outside']);
  expect(ROUTER_NAMES.map((n) => routerInfoOf(n).state)).toEqual(['not-running', 'running', 'stopped', 'stopped', 'lost', 'not-running']);
  const a = routerInfoOf('running');
  a.outside.push({ pid: 1, started: 'x' });
  expect(routerInfoOf('running').outside).toEqual([]);
  expect(routerOf('lost')).toBe('lost');
  for (const v of [null, '', 'x', 'constructor', '<b>lost</b>']) expect(routerOf(v)).toBeNull();
});

describe('the graph views (E-APPBUILD.W4): each draws the tile states its look names', () => {
  const tilesOfView = (name: 'graph' | 'graph-long' | 'graph-empty', root: string) => tilesOf(VIEWS[name], root, workerRows(VIEWS[name].router.values, new Date()));

  test('graph: an epic focused, with a multi-line item that has several links, a normal and a needs-review action, an unreadable part, a dependency outside the graph and a dependency loop', () => {
    expect(VIEWS.graph.focus).toMatchObject({ item: 'e-graph' });
    const tiles = tilesOfView('graph', 'e-graph');
    expect(tiles[0]).toMatchObject({ id: 'e-graph', root: true, kind: 'Epic' });
    expect(tiles.some((t) => t.description.length >= 2 && t.links.length >= 3)).toBe(true);
    const cares = new Set(tiles.flatMap((t) => t.actions.map((a) => a.care)));
    expect([...cares].sort()).toEqual(['asks first', 'none', 'types the line']);
    expect(tiles.filter((t) => t.kind === 'Item' && t.problem !== null)).toHaveLength(1);
    expect(tiles.some((t) => t.dependsOn.some((d) => d.outside))).toBe(true);
    const loop = tiles.filter((t) => t.deps.length > 0 && tiles.some((o) => o.deps.includes(t.id) && t.deps.includes(o.id)));
    expect(loop.length).toBeGreaterThanOrEqual(2);
    expect(tiles.some((t) => t.waits)).toBe(true);
    expect(tiles.some((t) => t.workers.length > 0)).toBe(true);
    expect(tiles.some((t) => t.workers.length === 0)).toBe(true);
  });

  test('graph: Push the branch asks first, and the app\'s own test line only types', () => {
    const actions = tilesOfView('graph', 'e-graph').flatMap((t) => t.actions);
    expect(actions.find((a) => a.words.startsWith('Push the branch'))?.care).toBe('asks first');
    expect(actions.find((a) => a.words.startsWith('Run the window tests'))?.care).toBe('types the line');
  });

  test('graph-long: a name, a description line, a link label and a dependency name each long enough to wrap', () => {
    const tiles = tilesOfView('graph-long', 'e-graph-long');
    const long = (text: string) => text.length > 90;
    expect(tiles.some((t) => long(t.name))).toBe(true);
    expect(tiles.some((t) => t.description.some(long))).toBe(true);
    expect(tiles.some((t) => t.links.some((label) => label.length >= 38))).toBe(true);
    expect(tiles.some((t) => t.dependsOn.some((d) => long(d.name)))).toBe(true);
    expect(tiles.some((t) => t.workers.length > 0)).toBe(true);
  });

  test('graph-empty: an epic with no part is focused', () => {
    expect(VIEWS['graph-empty'].focus).toMatchObject({ item: 'e-empty' });
    expect(tilesOfView('graph-empty', 'e-empty')).toHaveLength(1);
  });

  test('the scenarios\' own view keeps W2, W3, W4 and W5 of E-APPBUILD as the plan says: W3 after W2, W4 and W5 after W3', () => {
    const tiles = tilesOf(VIEWS.live, 'e-appbuild', workerRows(VIEWS.live.router.values, new Date()));
    const dep = (id: string) => tiles.find((t) => t.id === id)?.deps ?? [];
    expect(dep('e-appbuild-w3')).toEqual(['e-appbuild-w2']);
    expect(dep('e-appbuild-w4')).toEqual(['e-appbuild-w3']);
    expect(dep('e-appbuild-w5')).toEqual(['e-appbuild-w3']);
    expect(tiles).toHaveLength(6);
  });
});
