// The window's frame: a plain title bar on the canvas over a 1px hairline (the black brand mark, Keel,
// and the project's name or 'No project'), the screens' tabs (W6: Waits on you, with how many wait on
// you, and Projects), the screen's title in New York, and the screen. The app opens on Waits on you when
// a project is listed, else on Projects; a click on an alert or a keel:// link (a focus with a newer
// count) brings Waits on you forward on that work unit. While the state is not yet read the screen says
// so; a first read that fails says why, as text. No coloured band and no gradient: light and dark follow the Mac.

import { useEffect, useRef, useState } from 'react';
import { useAction, useAppState, useWaiting, RunsProvider } from './hooks.ts';
import { Nav, type Screen } from './screens/Nav.tsx';
import { Projects } from './screens/Projects.tsx';
import { UnitScreen } from './screens/UnitScreen.tsx';
import { Waits } from './screens/Waits.tsx';
import { Items } from './screens/Items.tsx';
import { History } from './screens/History.tsx';
import { Workers } from './screens/Workers.tsx';
import { RunDock } from './ui/RunDock.tsx';
import { workerRows } from '../shared/workers.ts';
import { WINDOW_BUILD, sameBuild } from './build.ts';

const TITLE: Record<Screen, string> = { waits: 'Waits on you', history: 'History', workers: 'Workers', projects: 'Projects' };

/** E-RUNFIX.W6: what a blocked window says; there is no automatic restart in this tree, so this line is the cure. */
const MISMATCH = "This window is newer than Keel's main part: restart Keel";

export function App({ start, windowBuild = WINDOW_BUILD }: { start?: Screen; windowBuild?: string } = {}) {
  const { state, error } = useAppState();
  const waiting = useWaiting();
  const action = useAction(state?.packaged ?? true);
  // E-RUNFIX.W6: a window built ahead of the main part sends it requests it cannot take (bad-args); it says so
  // on one line and every control is off. An 'unknown' build on either side never blocks.
  const blocked = state !== null && !sameBuild(windowBuild, state.build);
  const liveAction = blocked ? { ...action, busy: true, run: async () => null } : action;
  const project = state?.projects[0];
  const [picked, setPicked] = useState<Screen | null>(start ?? null);
  // The focus a click set, once the window has acted on it: a newer count acts again.
  const [focus, setFocus] = useState<{ wu: string | null; seq: number; item?: string } | null>(null);
  const acted = useRef(0);
  // E-APPSIGN.W2: the result item whose work unit screen 3 shows, opened from Waits on you; null: the list.
  const [unit, setUnit] = useState<string | null>(null);
  // E-APPHIST.W2: the item History shows; null: its list.
  const [past, setPast] = useState<string | null>(null);

  const pointed = waiting.view?.focus ?? null;
  // E-APPLIVE.W3: Items takes Waits on you's place while the router's store holds an item (the sync mark alone does not: every router start sets it).
  const live = waiting.view !== null && waiting.view.project !== null && waiting.view.live.present;
  // E-APPWORK.W2: the Workers tab while a project is listed, with how many workers the store lists (0 with no router run).
  const workerCount = waiting.view === null || waiting.view.project === null ? null : waiting.view.router.run === null ? 0 : workerRows(waiting.view.router.values, new Date()).length;
  useEffect(() => {
    if (pointed === null || pointed.seq <= acted.current) return;
    acted.current = pointed.seq;
    setFocus(pointed);
    setUnit(null);
    setPicked('waits');
  }, [pointed]);

  // The first state read picks the opening screen: Waits on you with a project listed, else Projects; it then stays until the owner or a click moves it.
  const listed = state === null ? null : project !== undefined;
  useEffect(() => {
    if (listed !== null) setPicked((p) => p ?? (listed ? 'waits' : 'projects'));
  }, [listed]);
  const screen: Screen = picked ?? (listed === true ? 'waits' : 'projects');
  const pick = (s: Screen) => {
    setPicked(s);
    setUnit(null);
    if (s === 'history') setPast(null);
    if (s === 'projects') setFocus(null);
  };
  /** An item's History link on Items: History, on that item's page. */
  const historyOf = (code: string) => {
    setPicked('history');
    setUnit(null);
    setPast(code);
  };

  return (
    <RunsProvider>
      <div className="flex h-full flex-col overflow-hidden bg-canvas text-body text-ink">
      <header className="flex items-center gap-sm border-b border-edge bg-canvas px-xxl py-row">
        <span aria-hidden="true" className="h-sm w-sm shrink-0 rounded-mark bg-ink" />
        <span className="text-title font-ui text-ink">Keel</span>
        {state === null ? null : <span className="text-ui-sm text-ink-secondary">{project === undefined ? 'No project' : project.name}</span>}
      </header>
      {state === null ? null : <Nav screen={screen} yours={waiting.view === null || waiting.view.project === null ? null : waiting.view.counts.yours} items={live ? (waiting.view?.live.waiting ?? 0) : null} workers={workerCount} onPick={pick} />}
      <main className="mx-auto flex w-full max-w-column flex-1 flex-col gap-xxl overflow-auto px-xxl py-xxl">
        <h1 className="m-0 font-serif text-heading font-regular text-ink">{screen === 'waits' && unit !== null ? 'Work unit' : screen === 'waits' && live ? 'Items' : TITLE[screen]}</h1>
        {blocked ? (
          <p role="alert" className="m-0 font-medium text-problem">
            {MISMATCH}
          </p>
        ) : null}
        {state === null ? (
          error === '' ? (
            <p className="m-0 text-ink-secondary">Loading…</p>
          ) : (
            <p role="alert" className="m-0 font-medium text-problem">
              {`Keel could not read its state. ${error}`}
            </p>
          )
        ) : screen === 'waits' && unit !== null ? (
          <UnitScreen item={unit} action={liveAction} onBack={() => setUnit(null)} />
        ) : screen === 'waits' && live ? (
          <Items view={waiting.view} error={waiting.error} action={liveAction} focus={focus} onUnit={setUnit} onHistory={historyOf} />
        ) : screen === 'history' ? (
          <History project={project?.id ?? null} action={liveAction} code={past} onCode={setPast} />
        ) : screen === 'waits' ? (
          <Waits view={waiting.view} error={waiting.error} action={liveAction} focus={focus} onRead={setUnit} />
        ) : screen === 'workers' ? (
          <Workers view={waiting.view} error={waiting.error} action={liveAction} />
        ) : (
          <Projects state={state} action={liveAction} error={error} waiting={waiting.view} onShowWaits={() => pick('waits')} />
        )}
      </main>
      {state === null || state.secondLaunch === null ? null : (
        <p role="status" className="mx-auto m-0 w-full max-w-column px-xxl pb-row text-ink">
          {`Keel was launched again at ${state.secondLaunch}; that launch quit, as one Keel runs at a time. This window is the one running, build ${state.build}. To run a newer build, quit Keel (Cmd-Q) and launch it again.`}
        </p>
      )}
      {state === null ? null : <footer className="px-xxl pb-xl text-legal text-ink-secondary">{`Keel ${state.version} · build ${state.build}`}</footer>}
      {/* E-RUNFIX.W5: the run panel is the window's last band, under the build line. */}
      {state === null ? null : <RunDock action={liveAction} blocked={blocked} />}
      </div>
    </RunsProvider>
  );
}
