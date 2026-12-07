// The Board (E-APPBUILD.W3, docs/work/2026-12-06-board-design.json): the window's one screen, four regions. The left
// pane holds the project, the router and one card per root item (an epic, a work unit or a step with no parent);
// the middle draws the picked one as a Graph (E-APPBUILD.W4, docs/work/2026-12-06-board-graph-design.json): a tile for
// it and for each item under it, moved by drag and keys, the places kept by item code until the window closes, a
// link on a tile sent as live.link; the right and bottom panes are drawn empty until W5 and W7. The left, right and bottom panes resize by their edges between a least and a most size, the
// middle keeping at least 360 px; a size lasts until the window closes. A build mismatch says so and turns every
// button off; picking a card runs nothing and still works. A pane's size is an empty svg's width or height, as
// the old run dock reserved its stage: an inline style is blocked by the packaged content policy. A project git does
// not gate (E-APPBUNDLE.W5, its state's warning) says so under its name, with one button that sends terminal.hooks.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { workerRows } from '../../shared/workers.ts';
import type { RouterButton } from '../../shared/router.ts';
import type { AnswerArgs, Delivery } from '../../shared/router.ts';
import type { Answer, Change } from '../../shared/contract.ts';
import { pickAfterRead, paneBounds, rootCards, type PaneSizes } from '../board.ts';
import { tilesOf, type Place } from '../graph.ts';
import { alertsOf, markRead, PAGE_SIZE, readMarks, windowStorage, type NoticeAnswer, type NoticeEntry } from '../notices.ts';
import { WINDOW_BUILD, sameBuild } from '../build.ts';
import { foldAfter, focusSwap, shownAfter, tabsOf, type StageBox } from '../terminals.ts';
import { deliveryKey, sinceText, useAction, useRouter, useRuns, useTerminals, useWaiting, useWindowSize, type AppStateView } from '../hooks.ts';
import { ask, hasNativeBridge, useBridge } from '../bridge.ts';
import { Button, Graph, Notices, ProblemLine, ProjectSwitch, RootCard, RouterChip, Section, Splitter, TerminalTabs } from '../ui/index.ts';

const NOTHING_YET = 'Nothing yet: the router has published no epic or work unit.';

export interface BoardProps {
  /** The main part's state as useAppState holds it. */
  app: AppStateView;
  /** The build this window runs; the default is the one Vite wrote in. A test passes its own. */
  windowBuild?: string;
}

/** What the last act was, so its answer shows under the part that asked. */
type Asked = 'add' | 'hooks' | 'router' | 'link' | 'notice-link' | null;

export function Board({ app, windowBuild = WINDOW_BUILD }: BoardProps) {
  const { state, error, loading } = app;
  const project = state?.projects[0];
  const { view, error: waitingError } = useWaiting();
  const action = useAction(state?.packaged ?? true);
  const router = useRouter(project?.id ?? null);
  const frame = useWindowSize();
  const [starting, setStarting] = useState(false);
  const [asked, setAsked] = useState<Asked>(null);
  const [sizes, setSizes] = useState<PaneSizes>({ left: null, right: null, bottom: null });
  const [picked, setPicked] = useState<string | null>(null);
  const [tilePick, setTilePick] = useState<string | null>(null);
  const [moves, setMoves] = useState<Readonly<Record<string, Place>>>({});
  const [noticePick, setNoticePick] = useState<string | null>(null);
  const [shown, setShown] = useState(PAGE_SIZE);
  const [read, setRead] = useState<ReadonlySet<string>>(() => readMarks(windowStorage(), ''));
  const focused = useRef<number | null>(null);
  // E-APPBUILD.W7: the bottom pane's terminals (a run's, a shell's, an Attach's) and the pane's own state.
  const bridge = useBridge();
  const runs = useRuns();
  const shells = useTerminals();
  const tabs = useMemo(() => tabsOf(runs, shells), [runs, shells]);
  const [terminalShown, setTerminalShown] = useState<number | null>(null);
  const [terminalFolded, setTerminalFolded] = useState(true);
  const [terminalPinned, setTerminalPinned] = useState(false);
  const [terminalProblem, setTerminalProblem] = useState<string | null>(null);
  const [newTerminalBusy, setNewTerminalBusy] = useState(false);
  const tabIdsBefore = useRef<number[]>([]);
  const lastStage = useRef('');
  const shownNow = useRef<number | null>(null);
  shownNow.current = terminalShown;
  const foldedNow = useRef(terminalFolded);
  foldedNow.current = terminalFolded;
  const tabIds = useMemo(() => tabs.map((t) => t.tab), [tabs]);

  useEffect(() => {
    const before = tabIdsBefore.current;
    setTerminalShown((cur) => shownAfter(tabs, cur, before));
    setTerminalFolded((cur) => foldAfter(before.length, tabs.length, terminalPinned, cur));
    tabIdsBefore.current = tabIds;
  }, [tabs, tabIds, terminalPinned]);

  /** What a refused act in the pane says, in words; null when it was done. */
  const problemOf = (a: Answer<Change>): string | null => {
    if (!a.ok) return 'refused' in a ? `Keel refused the request (${a.refused}).` : `The request failed: ${a.failed}`;
    return a.value.done ? null : a.value.why;
  };
  const showTerminal = (tab: number) => {
    setTerminalProblem(null);
    setTerminalShown(tab);
    setTerminalFolded(false);
    void ask(bridge, 'terminal.focus', { tab: String(tab) }).then((a) => setTerminalProblem(problemOf(a)));
  };
  const closeTerminal = (tab: number) => {
    setTerminalProblem(null);
    void ask(bridge, 'terminal.close', { tab: String(tab) }).then((a) => setTerminalProblem(problemOf(a)));
  };
  const newTerminal = () => {
    if (project === undefined) return;
    setTerminalProblem(null);
    setNewTerminalBusy(true);
    void ask(bridge, 'terminal.project', { project: project.id })
      .then((a) => setTerminalProblem(problemOf(a)))
      .finally(() => setNewTerminalBusy(false));
  };
  const stopTerminal = () => {
    if (project === undefined || terminalShown === null) return;
    setTerminalProblem(null);
    void ask(bridge, 'run.stop', { project: project.id, run: String(terminalShown) }).then((a) => setTerminalProblem(problemOf(a)));
  };
  const foldTerminal = () => setTerminalFolded((cur) => !cur);
  const pinTerminal = () => setTerminalPinned((cur) => !cur);
  // The room's rectangle, sent only when it changes: the main part clamps it and shows that one view; height 0 hides all.
  const sendStage = useCallback(
    (rect: StageBox | null) => {
      const tab = shownNow.current;
      const args =
        rect === null
          ? { tab: String(tab ?? 0), x: '0', y: '0', width: '0', height: '0' }
          : { tab: String(tab ?? 0), x: String(rect.x), y: String(rect.y), width: String(rect.width), height: String(rect.height) };
      const key = JSON.stringify(args);
      if (key === lastStage.current) return;
      lastStage.current = key;
      void ask(bridge, 'terminal.dock', args);
    },
    [bridge],
  );
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!focusSwap(event) || shownNow.current === null) return;
      event.preventDefault();
      // E-APPBUILD.W7 fix round 1: a folded pane shows no terminal to focus; Cmd-J unfolds it first, as a tab's
      // press does, so the keystrokes never land in a hidden shell.
      if (foldedNow.current) setTerminalFolded(false);
      void ask(bridge, 'terminal.focus', { tab: String(shownNow.current) });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [bridge]);
  const drawnByApp = hasNativeBridge();

  const mismatch = state !== null && !sameBuild(windowBuild, state.build);
  const workers = useMemo(() => (view === null ? [] : workerRows(view.router.values, new Date())), [view]);
  const cards = useMemo(() => (view === null || project === undefined ? [] : rootCards(view, workers)), [view, project, workers]);
  const focus = view?.focus ?? null;
  const focusItem = focus !== null && focus.item !== undefined && focus.seq !== focused.current ? focus.item : null;
  const current = pickAfterRead(picked, cards, focusItem);
  useEffect(() => {
    if (focus !== null) focused.current = focus.seq;
    if (current !== picked) setPicked(current);
    if (focusItem !== null) setTilePick(focusItem);
  }, [focus, focusItem, current, picked]);

  const bounds = paneBounds(frame, sizes);
  const resize = (pane: keyof PaneSizes) => (size: number) => setSizes((s) => ({ ...s, [pane]: size }));
  const card = cards.find((c) => c.id === current);
  const tiles = useMemo(() => (view === null || card === undefined ? [] : tilesOf(view, card.id, workers)), [view, card, workers]);
  const move = (id: string, place: Place) => setMoves((all) => ({ ...all, [id]: place }));
  const layOut = () =>
    setMoves((all) => {
      const next = { ...all };
      for (const t of tiles) delete next[t.id];
      return next;
    });
  const openLink = (id: string, index: number) => {
    setAsked('link');
    void action.run({ name: 'live.link', args: { item: id, index: String(index) } });
  };

  const projectId = project?.id ?? '';
  useEffect(() => {
    setRead(readMarks(windowStorage(), projectId));
    setShown(PAGE_SIZE);
    setNoticePick(null);
  }, [projectId]);
  const addresses = useMemo(() => (view === null ? [] : alertsOf(view, read)), [view, read]);
  const deliveries = useMemo(() => {
    const map = new Map<string, Delivery>();
    if (project === undefined) return map;
    const prefix = `${project.id} `;
    for (const [key, delivery] of action.marks) if (key.startsWith(prefix)) map.set(key.slice(prefix.length), delivery);
    return map;
  }, [action.marks, project]);
  const pickNotice = (key: string) => {
    setNoticePick(key);
    if (project !== undefined) setRead(markRead(windowStorage(), project.id, key));
  };
  const answerNotice = (entry: NoticeEntry, answer: NoticeAnswer) => {
    if (project === undefined || entry.item === null) return;
    const args: AnswerArgs = { item: entry.item, action: answer.action };
    if (answer.choice !== undefined) args.choice = answer.choice;
    else args.text = answer.text ?? '';
    setRead(markRead(windowStorage(), project.id, entry.key));
    void action.run(
      { name: 'live.act', args: { item: entry.item, action: answer.action, ...(answer.choice !== undefined ? { choice: answer.choice } : { text: answer.text ?? '' }) } },
      { answer: { project: project.id, args, words: answer.choice ?? answer.text ?? '' } },
    );
  };
  const copyNotice = (entry: NoticeEntry) => {
    if (project === undefined || entry.item === null) return;
    const delivery = action.marks.get(deliveryKey(project.id, entry.item));
    if (delivery === undefined) return;
    void action.run({
      name: 'live.copy',
      args: {
        item: entry.item,
        action: delivery.args.action,
        ...(delivery.args.choice !== undefined ? { choice: delivery.args.choice } : delivery.args.text !== undefined ? { text: delivery.args.text } : {}),
      },
    });
  };
  const openNoticeLink = (entry: NoticeEntry, index: number) => {
    if (entry.item === null) return;
    setAsked('notice-link');
    void action.run({ name: 'live.link', args: { item: entry.item, index: String(index) } });
  };

  const press = (button: RouterButton) => {
    if (project === undefined) return;
    const args = { project: project.id };
    setAsked('router');
    const done = () => {
      setStarting(false);
      router.refresh();
    };
    if (button === 'start') {
      setStarting(true);
      void action.run({ name: 'router.start', args }).then(done);
    } else if (button === 'stop') void action.run({ name: 'router.stop', args }).then(done);
    else if (button === 'stop-outside') void action.run({ name: 'router.stop-outside', args }).then(done);
    else void action.run({ name: 'router.status', args }).then(done);
  };
  const hooks = () => {
    if (project === undefined) return;
    setAsked('hooks');
    void action.run({ name: 'terminal.hooks', args: { project: project.id } });
  };
  const add = () => {
    setAsked('add');
    void action.run({ name: 'projects.add', args: {} });
  };

  const heard = view === null || view.router.run === null ? null : { heard: view.router.heard, lastAt: view.router.lastAt };
  const projectName = state === null ? (loading ? 'Reading the project…' : 'Project not read') : (project?.name ?? null);

  return (
    <div className="flex h-full flex-col overflow-hidden bg-canvas text-body text-ink">
      <div className="flex min-h-0 flex-1 overflow-x-auto">
        <div className="relative shrink-0">
          <svg aria-hidden="true" width={bounds.left.size} height="0" className="block" />
          <aside aria-label="Left pane" data-look="left" className="absolute inset-0 flex flex-col gap-md overflow-hidden p-md">
            {mismatch ? <ProblemLine text="This window and Keel's main part are different builds:" detail="restart Keel." /> : null}
            <div data-look="project" className="flex flex-col gap-xs">
              <ProjectSwitch project={projectName} onAdd={add} busy={action.busy} off={mismatch || state === null} note={asked === 'add' ? action.note : ''} />
              {project?.warning === undefined ? null : (
                <div role="group" aria-label="Not gated" className="flex flex-col gap-xs">
                  <ProblemLine text={project.warning} detail="Git does not run Keel's hooks here, so Keel's gate does not. The terminal opens with keel hooks install typed, and --force added where another tool's hooks are in the way (it replaces them); read it and press Return yourself." />
                  <div className="flex flex-wrap">
                    <Button label="Open the terminal…" onPress={hooks} busy={action.busy} off={mismatch} small />
                  </div>
                  {asked === 'hooks' && action.note !== '' ? <p className="m-0 break-words text-ui-sm text-ink-secondary">{action.note}</p> : null}
                </div>
              )}
            </div>
            {project === undefined ? null : (
              <div data-look="router" className="flex flex-col gap-xs">
                <RouterChip info={router.info} heard={heard} starting={starting} off={mismatch} busy={action.busy} onAct={press} />
                {asked === 'router' && action.note !== '' ? <p className="m-0 break-words text-ui-sm text-ink-secondary">{action.note}</p> : null}
                {view?.live.catchingUp != null ? <p className="m-0 break-words text-ui-sm text-ink-secondary">{`The router is catching up ${sinceText(view.live.catchingUp)}.`}</p> : null}
              </div>
            )}
            <div data-look="cards" className="flex min-h-0 flex-1 flex-col gap-xs overflow-y-auto">
              {cards.length === 0 && project !== undefined && view !== null ? <p className="m-0 break-words text-ui-sm text-ink-secondary">{NOTHING_YET}</p> : null}
              {cards.map((c) => (
                <RootCard key={c.id} kind={c.kind} code={c.code} status={c.status} name={c.name} badges={c.badges} parts={c.parts} waits={c.waits} workers={c.workers} problem={c.problem} picked={c.id === current} onPick={() => setPicked(c.id)} />
              ))}
            </div>
            {state === null ? null : (
              <Section>
                <p className="m-0 break-words text-legal text-ink-secondary">{`Keel ${state.version} · build ${state.build}`}</p>
                {state.secondLaunch === null ? null : <p className="m-0 break-words text-legal text-ink-secondary">{`Another launch quit at ${state.secondLaunch}.`}</p>}
              </Section>
            )}
          </aside>
        </div>
        <Splitter orientation="vertical" size={bounds.left.size} min={bounds.left.min} max={bounds.left.max} onResize={resize('left')} label="Resize the left pane" grows="end" />
        <main data-look="middle" className="min-h-0 min-w-middle flex-1 overflow-x-auto overflow-y-auto p-xxl">
          <Section>
            {state === null && error !== '' ? <ProblemLine text="Keel could not read its state." detail={error} /> : null}
            {state === null && error === '' ? <p className="m-0 text-ink-secondary">Reading the project…</p> : null}
            {state !== null && waitingError !== '' && view === null ? <ProblemLine text="Keel could not read its state." detail={waitingError} /> : null}
            {state !== null && project === undefined ? <p className="m-0 text-ink-secondary">No project is open. Add one on the left.</p> : null}
            {project !== undefined && view === null && waitingError === '' ? <p className="m-0 text-ink-secondary">Reading the project…</p> : null}
            {project !== undefined && view !== null && card === undefined ? <p className="m-0 text-ink-secondary">{NOTHING_YET}</p> : null}
            {card === undefined ? null : (
              <Graph
                tiles={tiles}
                moved={moves}
                onMove={move}
                onLayOut={layOut}
                picked={tilePick}
                onPick={setTilePick}
                onOpenLink={openLink}
                note={asked === 'link' ? action.note : ''}
                focus={focusItem}
                off={mismatch}
              />
            )}
          </Section>
        </main>
        <Splitter orientation="vertical" size={bounds.right.size} min={bounds.right.min} max={bounds.right.max} onResize={resize('right')} label="Resize the right pane" grows="start" />
        <div className="relative shrink-0">
          <svg aria-hidden="true" width={bounds.right.size} height="0" className="block" />
          <aside aria-label="Right pane" data-look="notices" className="absolute inset-0 flex flex-col overflow-hidden p-md">
            <Notices
              alerts={addresses}
              shown={shown}
              onShowMore={() => setShown((n) => n + PAGE_SIZE)}
              reading={view === null}
              deliveries={deliveries}
              onAnswer={answerNotice}
              onCopy={copyNotice}
              onOpenLink={openNoticeLink}
              note={asked === 'notice-link' ? action.note : ''}
              picked={noticePick}
              onPick={pickNotice}
              off={mismatch}
            />
          </aside>
        </div>
      </div>
      <Splitter orientation="horizontal" size={bounds.bottom.size} min={bounds.bottom.min} max={bounds.bottom.max} onResize={resize('bottom')} label="Resize the bottom pane" grows="start" />
      <div className="relative shrink-0">
        <svg aria-hidden="true" width="100%" height={bounds.bottom.size} className="block" />
        <section aria-label="Bottom pane" data-look="terminals" className="absolute inset-0 overflow-hidden">
          <TerminalTabs
            tabs={tabs}
            shown={terminalShown}
            onShow={showTerminal}
            onClose={closeTerminal}
            onStop={stopTerminal}
            onNew={newTerminal}
            folded={terminalFolded}
            onFold={foldTerminal}
            pinned={terminalPinned}
            onPin={pinTerminal}
            height={bounds.bottom.size}
            onStage={sendStage}
            covered={false}
            drawn={drawnByApp}
            problem={terminalProblem}
            busy={newTerminalBusy}
            off={mismatch}
          />
        </section>
      </div>
    </div>
  );
}
