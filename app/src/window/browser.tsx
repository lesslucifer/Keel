// The browser mode's entry (pnpm dev:browser, DEC-74): the window's Board in a plain browser, no Electron and
// no main part, against the fake bridge built from fixtures. ?state= picks the scenario, ?view= the waiting view
// (fixtures.ts VIEW_NAMES), ?router= the router's state (ROUTER_NAMES); ?scheme=light|dark forces one world
// (data-scheme on the page's root, fake/scheme.css) so the owner sees both without changing the Mac; without it
// the Mac picks, as in the shipped page. ?banner=off draws the window alone, with no banner: the shots run (its
// window is the shipped size) would otherwise see the banner and nothing else.
// The owner judges the states here, so the banner makes each choice plain (the W3 look, remark 4): the active choice
// of each group is a solid pill, one line says what is showing and, in words, where to look for the choice just
// made (fake/looks.ts); a switch does not reload the page, so the pane sizes and the pick stay (a new scenario
// opens the window again); and for three seconds the region the change lands in is framed.
// Never part of the shipped page: the renderer's build input is index.html alone, and a node guard
// proves nothing main.tsx imports reaches this file or fake/.
import './styles.css';
import './fake/scheme.css';
import { StrictMode, useEffect, useLayoutEffect, useMemo, useState, type MouseEvent, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { BridgeProvider } from './bridge.ts';
import { makeFakeBridge } from './fake/fake.ts';
import { PartsPage } from './fake/parts.tsx';
import { ROUTER_NAMES, SCENARIO_NAMES, VIEW_NAMES, VIEW_RUNS, routerOf, scenarioOf, viewOf, type RouterName, type ScenarioName, type ViewName } from './fake/fixtures.ts';
import { REGION_WORDS, ROUTER_LOOKS, SCENARIO_LOOKS, SCHEME_LOOKS, VIEW_LOOKS, type Look } from './fake/looks.ts';

const SCHEMES = ['light', 'dark'] as const;
type Scheme = (typeof SCHEMES)[number];

/** The world a ?scheme= value forces, or null to follow the Mac. */
function schemeOf(value: string | null): Scheme | null {
  return value === 'light' || value === 'dark' ? value : null;
}

/** What the owner has chosen: each group's active member. */
interface Choice {
  scenario: ScenarioName;
  view: ViewName | null;
  router: RouterName | null;
  scheme: Scheme | null;
}

type Group = 'scenario' | 'router' | 'view' | 'scheme';

function choiceOf(search: string): Choice {
  const params = new URLSearchParams(search);
  return { scenario: scenarioOf(params.get('state')), view: viewOf(params.get('view')), router: routerOf(params.get('router')), scheme: schemeOf(params.get('scheme')) };
}

/** A browser-mode link keeping every choice: the scenario, the view and the router when one is named, and the forced world when there is one. */
function hrefOf(state: string, scheme: Scheme | null, view: ViewName | null = null, router: RouterName | null = null): string {
  return `?state=${state}${view === null ? '' : `&view=${view}`}${router === null ? '' : `&router=${router}`}${scheme === null ? '' : `&scheme=${scheme}`}`;
}

const hrefOfChoice = (c: Choice): string => hrefOf(c.scenario, c.scheme, c.view, c.router);

/** The words of what the group just changed to, and the look for it. */
function lookOf(group: Group, c: Choice): { name: string; look: Look } {
  if (group === 'scenario') return { name: c.scenario, look: SCENARIO_LOOKS[c.scenario] };
  if (group === 'router') return { name: c.router ?? 'not-running', look: ROUTER_LOOKS[c.router ?? 'not-running'] };
  if (group === 'view') return { name: c.view ?? 'its own view', look: VIEW_LOOKS[c.view ?? 'own'] };
  return { name: c.scheme === null ? 'Follow the Mac' : c.scheme, look: { text: SCHEME_LOOKS[c.scheme ?? 'mac'], where: null } };
}

const PICKED = 'rounded-pill border border-primary bg-primary px-md py-half font-ui text-legal text-on-primary no-underline';
const PICK = 'rounded-pill border border-outline px-md py-half text-legal text-ink no-underline hover:bg-ink/hover';
const LINK = 'text-ink underline';

/** One choice: a real link (it can be opened in a tab), taken in place by a plain click. */
function Pick({ href, current, onPick, children }: { href: string; current: boolean; onPick: () => void; children: ReactNode }) {
  const take = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    onPick();
  };
  return (
    <a href={href} aria-current={current ? 'page' : undefined} onClick={take} className={current ? PICKED : PICK}>
      {children}
    </a>
  );
}

function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-xs">
      <span className="text-legal text-ink-secondary">{label}</span>
      {children}
    </div>
  );
}

/** A link to the parts page, keeping the forced world. */
function partsHrefOf(scheme: Scheme | null): string {
  return `?page=parts${scheme === null ? '' : `&scheme=${scheme}`}`;
}

interface Frame {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** How long after a switch the frame appears (the Board redraws first) and how long it stays. */
const FRAME_AFTER_MS = 350;
const FRAME_FOR_MS = 3000;

/** The window's App on the fake bridge of the scenario `search` names, under a fixed banner; ?page=parts draws the parts page in their place. */
export function BrowserApp({ search }: { search: string }) {
  const parts = new URLSearchParams(search).get('page') === 'parts';
  const plain = new URLSearchParams(search).get('banner') === 'off';
  const [choice, setChoice] = useState<Choice>(() => choiceOf(search));
  const [changed, setChanged] = useState<{ group: Group; stamp: number } | null>(null);
  const [frame, setFrame] = useState<Frame | null>(null);
  const { scenario, view, router, scheme } = choice;
  const bridge = useMemo(() => makeFakeBridge(scenario, { view, router, runs: view === null ? undefined : VIEW_RUNS[view] }), [scenario, view, router]);

  useLayoutEffect(() => {
    const root = document.documentElement;
    if (scheme === null) delete root.dataset.scheme;
    else root.dataset.scheme = scheme;
  }, [scheme]);

  useEffect(() => {
    const back = () => {
      setChoice(choiceOf(window.location.search));
      setChanged(null);
    };
    window.addEventListener('popstate', back);
    return () => window.removeEventListener('popstate', back);
  }, []);

  const shown = changed === null ? { name: scenario, look: SCENARIO_LOOKS[scenario] } : lookOf(changed.group, choice);
  const where = shown.look.where;
  const stamp = changed?.stamp ?? 0;
  useEffect(() => {
    setFrame(null);
    if (stamp === 0 || where === null) return undefined;
    const show = window.setTimeout(() => {
      const box = document.querySelector(`[data-look="${where}"]`)?.getBoundingClientRect();
      if (box !== undefined) setFrame({ x: box.left, y: box.top, width: box.width, height: box.height });
    }, FRAME_AFTER_MS);
    const hide = window.setTimeout(() => setFrame(null), FRAME_AFTER_MS + FRAME_FOR_MS);
    return () => {
      window.clearTimeout(show);
      window.clearTimeout(hide);
    };
  }, [stamp, where]);

  const go = (next: Partial<Choice>, group: Group) => {
    const to = { ...choice, ...next };
    setChoice(to);
    setChanged({ group, stamp: stamp + 1 });
    window.history.pushState(null, '', hrefOfChoice(to));
  };

  return (
    <BridgeProvider bridge={bridge}>
      {parts ? (
        <PartsPage />
      ) : (
        <div className="flex h-full flex-col">
          {plain ? null : (
          <div className="flex shrink-0 flex-col gap-xs bg-card px-xxl py-xs text-ui-sm text-ink-secondary">
            <div className="flex flex-wrap items-center gap-sm">
              <span className="font-medium text-ink">Browser mode: fixtures, not your Mac</span>
              <a className={LINK} href={partsHrefOf(scheme)}>
                Parts
              </a>
              <span>
                {'Showing: '}
                <b className="font-medium text-ink">{scenario}</b>
                {' · router '}
                <b className="font-medium text-ink">{router ?? 'not-running'}</b>
                {' · view '}
                <b className="font-medium text-ink">{view ?? 'its own view'}</b>
                {' · '}
                <b className="font-medium text-ink">{scheme === null ? 'Follow the Mac' : scheme}</b>
              </span>
            </div>
            <Group label="Scenario (opens the window again)">
              <nav aria-label="Fixture states" className="flex flex-wrap gap-xs">
                {SCENARIO_NAMES.map((name) => (
                  <Pick key={name} href={hrefOf(name, scheme, view, router)} current={name === scenario} onPick={() => go({ scenario: name }, 'scenario')}>
                    {name}
                  </Pick>
                ))}
              </nav>
            </Group>
            <Group label="Router chip">
              <nav aria-label="Fixture routers" className="flex flex-wrap gap-xs">
                {ROUTER_NAMES.map((id) => (
                  <Pick key={id} href={hrefOf(scenario, scheme, view, id === 'not-running' ? null : id)} current={(router ?? 'not-running') === id} onPick={() => go({ router: id === 'not-running' ? null : id }, 'router')}>
                    {`router ${id}`}
                  </Pick>
                ))}
              </nav>
            </Group>
            <Group label="View">
              <nav aria-label="Fixture views" className="flex flex-wrap gap-xs">
                {[null, ...VIEW_NAMES].map((id) => (
                  <Pick key={id ?? 'own'} href={hrefOf(scenario, scheme, id, router)} current={id === view} onPick={() => go({ view: id }, 'view')}>
                    {id ?? 'its own view'}
                  </Pick>
                ))}
              </nav>
            </Group>
            <Group label="Day and night">
              <nav aria-label="Appearance" className="flex flex-wrap gap-xs">
                {[null, ...SCHEMES].map((id) => (
                  <Pick key={id ?? 'mac'} href={hrefOf(scenario, id, view, router)} current={id === scheme} onPick={() => go({ scheme: id }, 'scheme')}>
                    {id === null ? 'Follow the Mac' : id === 'light' ? 'Light' : 'Dark'}
                  </Pick>
                ))}
              </nav>
            </Group>
            <p role="status" aria-live="polite" className="m-0 text-ui text-ink">
              {changed === null ? '' : `You changed ${changed.group === 'scheme' ? 'the look' : changed.group} to ${shown.name}. `}
              <span className="font-medium">{where === null ? 'Nothing to look at: ' : `Look at ${REGION_WORDS[where]}${frame === null ? '' : ' (framed)'}: `}</span>
              {shown.look.text}
            </p>
          </div>
          )}
          <div key={scenario} className="min-h-0 flex-1">
            <App />
          </div>
          {frame === null ? null : (
            <svg data-look-frame="" aria-hidden="true" width="100%" height="100%" className="pointer-events-none fixed inset-0 text-primary">
              <rect x={frame.x} y={frame.y} width={frame.width} height={frame.height} rx="8" fill="none" stroke="currentColor" strokeWidth="4" />
            </svg>
          )}
        </div>
      )}
    </BridgeProvider>
  );
}

const root = typeof document === 'undefined' ? null : document.getElementById('root');
if (root !== null) {
  createRoot(root).render(
    <StrictMode>
      <BrowserApp search={window.location.search} />
    </StrictMode>,
  );
}
