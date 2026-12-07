// The parts page's specimens: each part's states, drawn with fake text, as the rule book's part-design
// format holds them. One entry per part of ui/, one box per state a picture can show: hover, active and
// focused are not drawn (a picture cannot hover or press, and a page has one focus): they are seen in browser
// mode and pressed by the part's integration test.
import type { ReactNode } from 'react';
import type { RouterInfo } from '../../shared/contract.ts';
import { LIVE_STATUSES } from '../../shared/live.ts';
import type { AnswerArgs, Delivery } from '../../shared/router.ts';
import type { TileData } from '../graph.ts';
import type { NoticeEntry } from '../notices.ts';
import type { Tab } from '../terminals.ts';
import { Button, Card, Fold, Graph, Link, NoticeCard, Notices, Pill, ProblemLine, ProjectSwitch, RootCard, RouterChip, Section, Splitter, StatusPill, TerminalTabs, TextBox, Tile } from '../ui/index.ts';

export interface Specimen {
  /** The state's name, from the part's design (default, hover, ...). */
  readonly state: string;
  /** Draws the part in that state; an empty draw is a red on the parts page. */
  readonly draw: () => ReactNode;
  /** The box's width in cells of the page's four-cell row (default 1): a part that fills its box (a text box) would otherwise be cut at a narrow one, and every row of boxes should fill. */
  readonly span?: 1 | 2 | 3 | 4;
}

/** The states a box cannot show: a pointer rests on one control, one control holds the focus, and a drag needs a pointer held. */
export const UNDRAWABLE = Object.freeze(['hover', 'active', 'focused', 'dragging']);

const noop = (): void => undefined;

/** A small picture for the Button specimens: the caller draws its icon, the app has no icon set. */
const PIN = (
  <svg viewBox="0 0 12 12" className="h-sm w-sm" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
    <path d="M6 1v6M3 7h6M6 7v4" />
  </svg>
);

const CARD_TEXT = (
  <>
    <p className="m-0 text-body text-ink">E-APPBUILD</p>
    <p className="m-0 text-ui-sm text-ink-secondary">W1 ✓ · W2 ✓ · W3 building</p>
  </>
);

/** A root card's usual facts; each specimen changes the ones its state is about. */
type RootCardProps = Parameters<typeof RootCard>[0];
const ROOT: RootCardProps = {
  kind: 'Epic',
  code: 'E-APPBUILD',
  status: 'building',
  name: 'The app is rebuilt from parts',
  badges: [],
  parts: [
    { code: 'W1', word: '✓' },
    { code: 'W2', word: '✓' },
    { code: 'W3', word: 'building' },
    { code: 'W4', word: 'planning' },
  ],
  waits: 0,
  workers: 1,
  problem: null,
  picked: false,
  onPick: noop,
};
const root = (change: Partial<RootCardProps>) => {
  const p = { ...ROOT, ...change };
  return <RootCard kind={p.kind} code={p.code} status={p.status} name={p.name} badges={p.badges} parts={p.parts} waits={p.waits} workers={p.workers} problem={p.problem} picked={p.picked} onPick={p.onPick} />;
};

/** A tile's usual facts: a work unit that waits, with one of everything the picked specimen shows; each specimen changes the ones its state is about. */
type TileProps = Parameters<typeof Tile>[0];
const TILE: TileProps = {
  kind: 'Work unit',
  code: 'e-appbuild-w4',
  status: 'to-sign',
  name: 'W4: the graph in the middle area',
  badges: [{ text: 'W4', tone: 'info' }, { text: 'app', tone: 'neutral' }],
  waits: true,
  description: ['The picked root is drawn as a graph.', 'Every tile shows all it has.'],
  dependsOn: [{ name: 'W3: the board and its left pane', outside: false }],
  workers: [{ name: 'e-appbuild-w4', word: 'Busy' }],
  links: ['Plan', 'Changes'],
  actions: [{ label: 'Sign off', care: 'none' }, { label: 'Run the tests', care: 'types the line' }, { label: 'Remove the scratch', care: 'asks first' }],
  problem: null,
  picked: true,
  onPick: noop,
  onOpenLink: noop,
};
const tile = (change: Partial<TileProps>) => {
  const p = { ...TILE, ...change };
  return <Tile kind={p.kind} code={p.code} status={p.status} name={p.name} badges={p.badges} waits={p.waits} description={p.description} dependsOn={p.dependsOn} workers={p.workers} links={p.links} actions={p.actions} problem={p.problem} picked={p.picked} onPick={p.onPick} onOpenLink={p.onOpenLink} off={p.off} />;
};
const BARE: Partial<TileProps> = { badges: [], waits: false, description: [], dependsOn: [], workers: [], links: [], actions: [], picked: false };

/** A graph tile with only the facts a specimen is about; the rest is empty. */
const gt = (id: string, parent: string | null, change: Partial<TileData>): TileData => ({
  id,
  parent,
  deps: [],
  root: parent === null,
  kind: parent === null ? 'Epic' : 'Work unit',
  code: id,
  status: 'building',
  name: id,
  badges: [],
  waits: false,
  description: [],
  dependsOn: [],
  workers: [],
  links: [],
  actions: [],
  problem: null,
  ...change,
});
const GRAPH_TILES: TileData[] = [
  gt('e-demo', null, { name: 'E-DEMO: a small epic', description: ['Three parts, one after another.'], links: ['Epic plan'], actions: [{ label: 'Push main', care: 'none' }] }),
  gt('e-demo-w1', 'e-demo', { name: 'W1: the base', status: 'merged' }),
  gt('e-demo-w2', 'e-demo', { name: 'W2: the middle', deps: ['e-demo-w1'], dependsOn: [{ name: 'W1: the base', outside: false }], workers: [{ name: 'e-demo-w2', word: 'Busy' }], links: ['Changes'] }),
  gt('e-demo-w3', 'e-demo', { name: 'W3: the end', status: 'to-sign', waits: true, deps: ['e-demo-w2'], dependsOn: [{ name: 'W2: the middle', outside: false }], actions: [{ label: 'Sign off', care: 'none' }, { label: 'Run the tests', care: 'asks first' }] }),
];
const graph = (change: { tiles?: TileData[]; moved?: Parameters<typeof Graph>[0]['moved']; off?: boolean }) => (
  <div className="w-full overflow-x-auto">
    <Graph tiles={change.tiles ?? GRAPH_TILES} moved={change.moved ?? {}} onMove={noop} onLayOut={noop} picked="e-demo-w2" onPick={noop} onOpenLink={noop} note="" focus={null} off={change.off ?? false} />
  </div>
);

const SINCE = '2026-12-06T09:12:00+07:00';
const RUNNING: RouterInfo = { state: 'running', since: SINCE, session: null, outside: [] };
const HEARD = { heard: true, lastAt: '2026-12-06T09:58:00+07:00' };
const chip = (info: RouterInfo | null, extra: { heard?: typeof HEARD | { heard: false; lastAt: string }; starting?: boolean; off?: boolean } = {}) => (
  <RouterChip info={info} heard={extra.heard ?? null} starting={extra.starting ?? false} off={extra.off} onAct={noop} />
);

/** Two panes and the edge between them, with the pane's size beside it. */
function edge(orientation: 'vertical' | 'horizontal', size: number, grows: 'start' | 'end') {
  const vertical = orientation === 'vertical';
  return (
    <div className={vertical ? 'flex h-bar w-full items-stretch' : 'flex h-bar w-full flex-col items-stretch'}>
      <span className="flex-1 px-xs text-legal text-ink-secondary">{vertical ? 'The left pane' : 'The middle'}</span>
      <Splitter orientation={orientation} size={size} min={240} max={480} onResize={noop} label={vertical ? 'Resize the left pane' : 'Resize the bottom pane'} grows={grows} />
      <span className="flex-1 px-xs text-legal text-ink-secondary">{vertical ? `${size} px, 240 to 480` : 'The bottom pane'}</span>
    </div>
  );
}

const LONG = 'A long text that has to wrap over several lines inside its own box, because a text is never cut and never ends in dots';

/** A notice card's usual facts: a store alert that waits; each specimen changes the ones its state is about. */
const NOTICE_ARGS: AnswerArgs = { item: 'n-sample', action: 'answer', choice: 'Yes' };
const NOTICE: NoticeEntry = {
  source: 'store',
  key: 'store:n-sample:7',
  kind: 'Alert',
  run: null,
  code: 'n-sample',
  wu: null,
  item: 'n-sample',
  n: 7,
  at: '2026-12-06T09:12:00+07:00',
  headline: 'Review passed for W2',
  lines: ['The gate is green and the review passed.'],
  status: 'done',
  badges: [{ text: 'app', tone: 'info' }],
  waits: false,
  links: ['Plan'],
  actions: [{ label: 'Sign off', care: 'none' }],
  answer: null,
  problem: null,
  unread: true,
};
const QUESTION = {
  kind: 'Question',
  headline: 'Merge E-SANDTRIM first?',
  lines: ['Both change the same files.'],
  status: 'waiting',
  badges: [{ text: 'app', tone: 'info' }],
  waits: true,
  links: ['Plan', 'Changes'],
  actions: [
    { label: 'Merge later', care: 'types the line' },
    { label: 'Remove the scratch', care: 'asks first' },
  ],
  answer: { id: 'answer', prompt: 'Merge E-SANDTRIM first this time?', choices: ['Yes', 'No'], typed: true },
} satisfies Partial<NoticeEntry>;

const notice = (change: Partial<NoticeEntry> = {}, extra: { delivery?: Delivery | null; picked?: boolean; off?: boolean } = {}) => {
  const p = { ...NOTICE, ...change };
  return (
    <NoticeCard alert={p} unread={p.unread} delivery={extra.delivery ?? null} onAnswer={noop} onCopy={noop} onOpenLink={noop} picked={extra.picked ?? false} onPick={noop} off={extra.off ?? false} />
  );
};
const noticeList = (count: number): NoticeEntry[] =>
  Array.from({ length: count }, (_, at) => ({ ...NOTICE, key: `store:n-${at}:${at + 1}`, code: `n-${at}`, item: `n-${at}`, n: at + 1, headline: `Alert ${at + 1}`, at: `2026-12-06T09:${String(at % 60).padStart(2, '0')}:00+07:00` }));
const notices = (alerts: readonly NoticeEntry[], extra: { shown?: number; reading?: boolean; note?: string; picked?: string | null; off?: boolean } = {}) => (
  <Notices
    alerts={alerts}
    shown={extra.shown ?? 20}
    onShowMore={noop}
    reading={extra.reading ?? false}
    deliveries={new Map()}
    onAnswer={noop}
    onCopy={noop}
    onOpenLink={noop}
    note={extra.note ?? ''}
    picked={extra.picked ?? null}
    onPick={noop}
    off={extra.off ?? false}
  />
);

// E-APPBUILD.W7: the bottom pane's three kinds of terminal, oldest first.
const TERMINAL_TABS: readonly Tab[] = [
  { tab: 501, kind: 'run', label: 'Sign off E-SANDTRIM.W2', mark: 'Running', opened: '2026-12-07T09:09:00+07:00' },
  { tab: 601, kind: 'shell', label: 'Shell keel', mark: null, opened: '2026-12-07T09:10:00+07:00' },
  { tab: 602, kind: 'attach', label: 'Attach Keel-SAND-trim', mark: 'Ended', opened: '2026-12-07T09:11:00+07:00' },
];
type TerminalTabsProps = Parameters<typeof TerminalTabs>[0];
const terminalTabs = (change: Partial<TerminalTabsProps> = {}) => {
  const p: TerminalTabsProps = {
    tabs: TERMINAL_TABS,
    shown: 501,
    onShow: noop,
    onClose: noop,
    onStop: noop,
    onNew: noop,
    folded: false,
    onFold: noop,
    pinned: false,
    onPin: noop,
    height: 225,
    onStage: noop,
    covered: false,
    drawn: true,
    problem: null,
    busy: false,
    off: false,
    ...change,
  };
  return (
    <div className="flex w-full flex-col overflow-hidden">
      <TerminalTabs
        tabs={p.tabs}
        shown={p.shown}
        onShow={p.onShow}
        onClose={p.onClose}
        onStop={p.onStop}
        onNew={p.onNew}
        folded={p.folded}
        onFold={p.onFold}
        pinned={p.pinned}
        onPin={p.onPin}
        height={p.height}
        onStage={p.onStage}
        covered={p.covered}
        drawn={p.drawn}
        problem={p.problem}
        busy={p.busy}
        off={p.off}
      />
    </div>
  );
};

export const SPECIMENS: Readonly<Record<string, readonly Specimen[]>> = Object.freeze({
  Pill: [
    { state: 'outline', draw: () => <Pill text="outline" /> },
    { state: 'set', draw: () => <Pill text="set" tone="set" /> },
    { state: 'found', draw: () => <Pill text="found" tone="found" /> },
    { state: 'missing', draw: () => <Pill text="missing" tone="missing" /> },
    { state: 'warn', draw: () => <Pill text="warn" tone="warn" /> },
    { state: 'bold', draw: () => <Pill text="Bold" tone="found" bold /> },
    {
      state: 'compact',
      draw: () => (
        <div className="flex flex-col gap-xs">
          <Pill text="Outline" compact />
          <Pill text="Set" tone="set" compact />
          <Pill text="Found" tone="found" compact />
          <Pill text="Missing" tone="missing" compact />
          <Pill text="Warn" tone="warn" compact bold />
        </div>
      ),
      span: 2,
    },
    { state: 'long value wraps', draw: () => <Pill text={LONG} tone="set" />, span: 4 },
  ],
  // The twelve statuses of item/v2 by their words, and a status the app does not know.
  StatusPill: [
    ...LIVE_STATUSES.map((status) => ({ state: status.replaceAll('-', ' '), draw: () => <StatusPill status={status} /> })),
    { state: 'unknown', draw: () => <StatusPill status="on hold" />, span: 4 },
  ],
  // Hover, active and focused are not boxes: a picture cannot hover or press, and a page has one focus.
  Button: [
    { state: 'rest', draw: () => <Button label="Sign off" onPress={noop} /> },
    { state: 'pressed', draw: () => <Button label="Pin" onPress={noop} pressed /> },
    { state: 'off', draw: () => <Button label="Merge" onPress={noop} off /> },
    { state: 'busy', draw: () => <Button label="Merging" onPress={noop} busy /> },
    { state: 'solid', draw: () => <Button label="Sign off" onPress={noop} solid /> },
    { state: 'small', draw: () => <Button label="Seen" onPress={noop} small /> },
    { state: 'icon and text', draw: () => <Button label="Pin" onPress={noop} icon={PIN} /> },
    { state: 'icon only', draw: () => <Button label="Pin" onPress={noop} icon={PIN} iconOnly /> },
  ],
  Fold: [
    {
      state: 'open',
      draw: () => (
        <Fold title="Notices" open onToggle={noop}>
          <p className="m-0 text-body text-ink">N-3 · Review passed</p>
        </Fold>
      ),
      span: 4,
    },
    { state: 'folded', draw: () => <Fold title="Notices" open={false} onToggle={noop} /> },
    { state: 'folded with last line', draw: () => <Fold title="Terminal" open={false} onToggle={noop} lastLine="npm test: 12 passed" />, span: 3 },
  ],
  Link: [
    {
      state: 'rest',
      draw: () => (
        <p className="m-0 text-body text-ink">
          Read <Link label="the plan" onOpen={noop} /> before you sign it off.
        </p>
      ),
      span: 2,
    },
    { state: 'long value wraps', draw: () => <Link label={`docs/work/${'a-long-folder-name/'.repeat(4)}plan.html`} onOpen={noop} />, span: 2 },
  ],
  TextBox: [
    { state: 'empty', draw: () => <TextBox label="Answer" placeholder="Or answer in your own words" value="" onChange={noop} onEnter={noop} />, span: 2 },
    { state: 'filled', draw: () => <TextBox label="Answer" value="Merge it after the gate is green" onChange={noop} onEnter={noop} />, span: 2 },
    { state: 'off', draw: () => <TextBox label="Answer" value="Sending" onChange={noop} off />, span: 4 },
  ],
  Section: [
    {
      state: 'with label',
      draw: () => (
        <div className="flex flex-col gap-md">
          <Section label="Identity">
            <p className="m-0 text-body text-ink">E-APPBUILD.W2</p>
          </Section>
          <Section label="Checks">
            <p className="m-0 text-body text-ink">gate · tests</p>
          </Section>
        </div>
      ),
      span: 2,
    },
    {
      state: 'without label',
      draw: () => (
        <Section>
          <p className="m-0 text-body text-ink">E-APPBUILD.W2</p>
          <p className="m-0 text-body text-ink">gate · tests</p>
        </Section>
      ),
      span: 2,
    },
  ],
  // A card holds text that reads, never a control; hover and focused are seen in browser mode and pressed by the test.
  Card: [
    { state: 'rest', draw: () => <Card label="E-APPBUILD, the app is rebuilt" onPress={noop}>{CARD_TEXT}</Card>, span: 2 },
    { state: 'picked', draw: () => <Card label="E-APPBUILD, the app is rebuilt" onPress={noop} picked>{CARD_TEXT}</Card>, span: 2 },
    {
      state: 'with a foot',
      draw: () => (
        <Card label="E-APPBUILD, the app is rebuilt" onPress={noop} foot={<Link label="Epic plan" onOpen={noop} />}>
          {CARD_TEXT}
        </Card>
      ),
      span: 2,
    },
    { state: 'long value wraps', draw: () => <Card label="A long card" onPress={noop}><p className="m-0 break-words text-body text-ink">{LONG}</p></Card>, span: 2 },
  ],
  RootCard: [
    { state: 'picked', draw: () => root({ picked: true, waits: 2, workers: 2 }), span: 2 },
    { state: 'not picked', draw: () => root({}), span: 2 },
    { state: 'nothing waits', draw: () => root({ waits: 0 }), span: 2 },
    { state: 'N wait', draw: () => root({ waits: 3 }), span: 2 },
    { state: 'workers', draw: () => root({ workers: 3 }), span: 2 },
    { state: 'no workers', draw: () => root({ workers: 0 }), span: 2 },
    { state: 'with badges', draw: () => root({ badges: [{ text: 'app', tone: 'neutral' }, { text: 'rule files', tone: 'bad' }, { text: '4 parts', tone: 'info' }] }), span: 2 },
    { state: 'with a problem', draw: () => root({ kind: 'Work unit', code: 'E-APPBUILD.W9', status: 'to-read', name: 'A work unit whose epic left', parts: [], problem: 'its parent E-GONE is not in the store' }), span: 2 },
    { state: 'no parts', draw: () => root({ kind: 'Step', code: 'S-LINT', status: 'planning', name: 'Sweep the lint', parts: [], workers: 0 }), span: 2 },
    {
      state: 'long value wraps',
      draw: () => root({ name: LONG, parts: ['W1', 'W2', 'W3', 'W4', 'W5', 'W6', 'W7', 'W8'].map((code) => ({ code, word: 'building' })) }),
      span: 2,
    },
  ],
  Tile: [
    { state: 'picked', draw: () => tile({}), span: 2 },
    { state: 'not picked', draw: () => tile({ picked: false }), span: 2 },
    { state: 'waits on you', draw: () => tile({ ...BARE, waits: true, status: 'to-read', name: 'W5: the notices' }), span: 2 },
    { state: 'with badges', draw: () => tile({ ...BARE, badges: [{ text: 'app', tone: 'neutral' }, { text: 'rule files', tone: 'bad' }, { text: '4 parts', tone: 'info' }] }), span: 2 },
    { state: 'with workers', draw: () => tile({ ...BARE, workers: [{ name: 'e-appbuild-w4', word: 'Busy' }, { name: 'e-appbuild-w4-fix', word: 'Stuck? quiet 18m' }] }), span: 2 },
    { state: 'no worker', draw: () => tile({ ...BARE }), span: 2 },
    { state: 'with links', draw: () => tile({ ...BARE, links: ['Plan', 'Changes', 'Issue'] }), span: 2 },
    { state: 'no links', draw: () => tile({ ...BARE }), span: 2 },
    { state: 'with actions', draw: () => tile({ ...BARE, actions: TILE.actions }), span: 2 },
    { state: 'no actions', draw: () => tile({ ...BARE }), span: 2 },
    { state: 'depends on', draw: () => tile({ ...BARE, dependsOn: [{ name: 'W2: the basic parts', outside: false }, { name: 'W1 of the other epic', outside: true }] }), span: 2 },
    { state: 'with a problem', draw: () => tile({ ...BARE, kind: 'Item', code: 'e-appbuild-w9', status: null, name: 'e-appbuild-w9', problem: 'An item could not be read: e-appbuild-w9: its name is missing' }), span: 2 },
    { state: 'off', draw: () => tile({ off: true }), span: 2 },
    { state: 'long value wraps', draw: () => tile({ name: LONG, description: [LONG], dependsOn: [{ name: LONG, outside: true }], workers: [{ name: LONG, word: 'Busy' }], links: [LONG], actions: [{ label: LONG, care: 'asks first' }] }), span: 2 },
  ],
  // Dragging is not a box: a drag needs a pointer held; the integration test drives it.
  Graph: [
    { state: 'laid out', draw: () => graph({}), span: 4 },
    { state: 'one moved', draw: () => graph({ moved: { 'e-demo-w3': { x: 48, y: 560 } } }), span: 4 },
    { state: 'no parts', draw: () => graph({ tiles: [GRAPH_TILES[0] as TileData] }), span: 4 },
    { state: 'a dependency outside', draw: () => graph({ tiles: [GRAPH_TILES[0] as TileData, gt('e-demo-w1', 'e-demo', { name: 'W1: the base', dependsOn: [{ name: 'W9 of the other epic', outside: true }] })] }), span: 4 },
    { state: 'long value wraps', draw: () => graph({ tiles: [GRAPH_TILES[0] as TileData, gt('e-demo-w1', 'e-demo', { name: LONG, description: [LONG], dependsOn: [{ name: LONG, outside: true }], links: [LONG] }), gt('e-demo-w2', 'e-demo', { name: 'W2: the middle' })] }), span: 4 },
    { state: 'off', draw: () => graph({ off: true }), span: 4 },
  ],
  RouterChip: [
    { state: 'running', draw: () => chip(RUNNING, { heard: HEARD }), span: 2 },
    { state: 'not read', draw: () => chip(null), span: 2 },
    { state: 'running with a problem', draw: () => chip({ ...RUNNING, problem: 'This folder is not trusted yet' }, { heard: HEARD }), span: 2 },
    { state: 'not heard', draw: () => chip(RUNNING, { heard: { heard: false, lastAt: '2026-12-06T09:58:00+07:00' } }), span: 2 },
    { state: 'starting', draw: () => chip({ state: 'not-running', outside: [] }, { starting: true }), span: 2 },
    { state: 'not running', draw: () => chip({ state: 'not-running', outside: [] }), span: 2 },
    { state: 'stopped', draw: () => chip({ state: 'stopped', at: '2026-12-06T10:04:00+07:00', code: 0, signal: null, outside: [] }), span: 2 },
    { state: 'could not start', draw: () => chip({ state: 'stopped', at: '2026-12-06T10:04:00+07:00', code: 1, signal: null, outside: [], problem: 'This folder is not trusted yet' }), span: 2 },
    { state: 'lost', draw: () => chip({ state: 'lost', since: SINCE, why: 'no answer', outside: [] }), span: 2 },
    { state: 'outside', draw: () => chip({ state: 'not-running', outside: [{ pid: 4242, started: 'Sun Dec 6 09:15:00 2026' }] }), span: 2 },
    { state: 'off', draw: () => chip({ state: 'lost', since: SINCE, why: 'no answer', outside: [] }, { off: true }), span: 4 },
  ],
  ProjectSwitch: [
    { state: 'no project', draw: () => <ProjectSwitch project={null} onAdd={noop} />, span: 2 },
    { state: 'one project', draw: () => <ProjectSwitch project="keel" onAdd={noop} />, span: 2 },
    { state: 'adding', draw: () => <ProjectSwitch project={null} onAdd={noop} busy />, span: 2 },
    { state: 'add refused', draw: () => <ProjectSwitch project={null} onAdd={noop} note="Keel refused the request (this version keeps one project: remove keel first)." />, span: 2 },
    { state: 'long value wraps', draw: () => <ProjectSwitch project="keel-design-system-and-window-parts-rework-with-a-very-long-folder-name" onAdd={noop} />, span: 4 },
  ],
  // Hover, dragging and focused are not boxes: a picture cannot hover, hold a drag or focus; the test drives them.
  Splitter: [
    { state: 'rest', draw: () => edge('vertical', 300, 'end'), span: 2 },
    { state: 'at least', draw: () => edge('vertical', 240, 'end'), span: 2 },
    { state: 'at most', draw: () => edge('vertical', 480, 'end'), span: 2 },
    { state: 'vertical', draw: () => edge('vertical', 360, 'end'), span: 2 },
    { state: 'horizontal', draw: () => edge('horizontal', 300, 'start'), span: 4 },
  ],
  // 'none' draws nothing, so it has no box (an empty box is a red of the shots run); the integration test holds it.
  ProblemLine: [
    { state: 'gate failed', draw: () => <ProblemLine text="2 tests are red." detail="auth.spec.ts and gate.spec.ts failed." />, span: 2 },
    { state: 'conflict', draw: () => <ProblemLine text="Merge conflict in 2 files." detail="src/paths.ts and src/profile.ts." />, span: 2 },
    { state: 'read error', draw: () => <ProblemLine text="Could not read the store." detail="store.db is locked." />, span: 2 },
    { state: 'run failed', draw: () => <ProblemLine text="The run failed." detail="npm test exited with 1 after 41 seconds." />, span: 2 },
    { state: 'lead only', draw: () => <ProblemLine text="The router is not running." />, span: 1 },
    { state: 'long value wraps', draw: () => <ProblemLine text="The run failed because the gate stopped it before the review." detail={LONG} />, span: 3 },
  ],
  // 'question' first: it renders every member of the card's @madeof (status, badges, choices, the typed box, links, a ProblemLine).
  NoticeCard: [
    { state: 'question', draw: () => notice(QUESTION, { delivery: { state: 'not-sent', answer: 'Yes', args: NOTICE_ARGS, why: 'a router outside the app is running', line: 'Owner (app): n-sample answer: Yes' } }), span: 2 },
    {
      state: 'alert from the log',
      draw: () =>
        notice({
          source: 'log',
          key: 'log:keel-1c.20261206-080000.1:40',
          code: null,
          item: null,
          wu: 'E-APPBUILD.W5',
          n: 40,
          headline: 'Plan to read: E-APPBUILD.W5',
          lines: ['The plan is committed.', 'Five choices, each on a stated default.'],
          status: null,
          badges: [],
          links: [],
          actions: [],
          unread: true,
        }),
      span: 2,
    },
    { state: 'alert from the store', draw: () => notice({}), span: 2 },
    { state: 'unread', draw: () => notice({ unread: true }), span: 2 },
    { state: 'read', draw: () => notice({ unread: false }), span: 2 },
    { state: 'waits on you', draw: () => notice({ status: 'to-read', waits: true }), span: 2 },
    { state: 'sending', draw: () => notice(QUESTION, { delivery: { state: 'sending', answer: 'Yes', args: NOTICE_ARGS } }), span: 2 },
    { state: 'sent', draw: () => notice(QUESTION, { delivery: { state: 'sent', at: '2026-12-06T09:13:00+07:00', answer: 'Yes', args: NOTICE_ARGS } }), span: 2 },
    { state: 'not sent', draw: () => notice(QUESTION, { delivery: { state: 'not-sent', answer: 'Yes', args: NOTICE_ARGS, why: 'The router is not running: start it to answer.', line: null } }), span: 2 },
    { state: 'with a problem', draw: () => notice({ item: null, code: 'n-broken', key: 'store:n-broken:6', n: 6, headline: '', lines: [], status: null, badges: [], links: [], actions: [], problem: 'An item could not be read: n-broken: its name is missing' }), span: 2 },
    { state: 'picked', draw: () => notice({}, { picked: true }), span: 2 },
    { state: 'off', draw: () => notice(QUESTION, { off: true }), span: 2 },
    {
      state: 'long value wraps',
      draw: () =>
        notice({
          headline: LONG,
          lines: [LONG],
          links: [LONG],
          actions: [{ label: LONG, care: 'asks first' }],
          badges: [{ text: LONG, tone: 'info' }],
          answer: { id: 'answer', prompt: LONG, choices: [LONG], typed: true },
          waits: true,
        }),
      span: 4,
    },
  ],
  Notices: [
    { state: 'more to show', draw: () => notices(noticeList(21), { shown: 20 }), span: 4 },
    { state: 'list', draw: () => notices(noticeList(3)), span: 4 },
    { state: 'empty', draw: () => notices([]), span: 4 },
    { state: 'reading', draw: () => notices([], { reading: true }), span: 4 },
    { state: 'link refused', draw: () => notices(noticeList(3), { note: 'Not done: fake: the browser mode opens no link.' }), span: 4 },
    { state: 'long value wraps', draw: () => notices([...noticeList(1).map((a) => ({ ...a, headline: LONG, lines: [LONG], links: [LONG] })), ...noticeList(1).map((a) => ({ ...a, headline: LONG }))]), span: 4 },
  ],
  // 'problem' first: it renders every member of the part's @madeof (tabs with a Button and a Pill, and a ProblemLine).
  TerminalTabs: [
    { state: 'problem', draw: () => terminalTabs({ problem: 'Not done: a run\'s tab closes with its run.' }), span: 2 },
    { state: 'tabs', draw: () => terminalTabs(), span: 2 },
    { state: 'no terminal', draw: () => terminalTabs({ tabs: [], shown: null, folded: true }), span: 2 },
    { state: 'shown tab', draw: () => terminalTabs({ shown: 601 }), span: 2 },
    { state: 'running with Stop', draw: () => terminalTabs({ shown: 501 }), span: 2 },
    { state: 'ended', draw: () => terminalTabs({ shown: 602 }), span: 2 },
    { state: 'folded', draw: () => terminalTabs({ folded: true }), span: 2 },
    { state: 'pinned', draw: () => terminalTabs({ pinned: true }), span: 2 },
    { state: 'covered', draw: () => terminalTabs({ covered: true }), span: 2 },
    { state: 'browser mode', draw: () => terminalTabs({ drawn: false, shown: 601 }), span: 2 },
    { state: 'off', draw: () => terminalTabs({ off: true }), span: 2 },
    {
      state: 'long value wraps',
      draw: () => terminalTabs({ tabs: [...TERMINAL_TABS, { tab: 603, kind: 'attach', label: `Attach ${LONG}`, mark: null, opened: '2026-12-07T09:12:00+07:00' }] }),
      span: 2,
    },
  ],
});
