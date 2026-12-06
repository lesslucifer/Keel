// The browser mode's entry (pnpm dev:browser, DEC-74): the window's frame in a plain browser, no
// Electron and no main part, against the fake bridge built from fixtures. ?state= picks the scenario,
// ?view= the waiting view (fixtures.ts VIEW_NAMES), ?router= the router's state (ROUTER_NAMES);
// ?scheme=light|dark forces one world (data-scheme on the page's root, fake/scheme.css) so the owner
// sees both without changing the Mac; without it the Mac picks, as in the shipped page.
// Never part of the shipped page: the renderer's build input is index.html alone, and a node guard
// proves nothing main.tsx imports reaches this file or fake/.
import './styles.css';
import './fake/scheme.css';
import { StrictMode, useLayoutEffect, useMemo } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { BridgeProvider } from './bridge.ts';
import { makeFakeBridge } from './fake/fake.ts';
import { PartsPage } from './fake/parts.tsx';
import { ROUTER_NAMES, SCENARIO_NAMES, VIEW_NAMES, routerOf, scenarioOf, viewOf, type RouterName, type ViewName } from './fake/fixtures.ts';

const SCHEMES = ['light', 'dark'] as const;
type Scheme = (typeof SCHEMES)[number];

/** The world a ?scheme= value forces, or null to follow the Mac. */
function schemeOf(value: string | null): Scheme | null {
  return value === 'light' || value === 'dark' ? value : null;
}

/** A browser-mode link keeping every choice: the scenario, the view and the router when one is named, and the forced world when there is one. */
function hrefOf(state: string, scheme: Scheme | null, view: ViewName | null = null, router: RouterName | null = null): string {
  return `?state=${state}${view === null ? '' : `&view=${view}`}${router === null ? '' : `&router=${router}`}${scheme === null ? '' : `&scheme=${scheme}`}`;
}

const CURRENT = 'font-medium text-ink';
const LINK = 'text-ink underline';

/** A link to the parts page, keeping the forced world. */
function partsHrefOf(scheme: Scheme | null): string {
  return `?page=parts${scheme === null ? '' : `&scheme=${scheme}`}`;
}

/** The window's App on the fake bridge of the scenario `search` names, under a fixed banner; ?page=parts draws the parts page in their place. */
export function BrowserApp({ search }: { search: string }) {
  const params = new URLSearchParams(search);
  const scenario = scenarioOf(params.get('state'));
  const scheme = schemeOf(params.get('scheme'));
  const view = viewOf(params.get('view'));
  const router = routerOf(params.get('router'));
  const parts = params.get('page') === 'parts';
  const bridge = useMemo(() => makeFakeBridge(scenario, { view, router }), [scenario, view, router]);
  useLayoutEffect(() => {
    const root = document.documentElement;
    if (scheme === null) delete root.dataset.scheme;
    else root.dataset.scheme = scheme;
  }, [scheme]);
  return (
    <BridgeProvider bridge={bridge}>
      {parts ? (
        <PartsPage />
      ) : (
        <div className="flex h-full flex-col">
          <div className="flex shrink-0 flex-wrap items-center gap-sm bg-card px-xxl py-xs text-ui-sm text-ink-secondary">
            <span className="font-medium text-ink">Browser mode: fixtures, not your Mac</span>
            <a className={LINK} href={partsHrefOf(scheme)}>
              Parts
            </a>
            <nav aria-label="Fixture states" className="flex flex-wrap gap-sm">
              {SCENARIO_NAMES.map((name) => (
                <a key={name} href={hrefOf(name, scheme, view, router)} aria-current={name === scenario ? 'page' : undefined} className={name === scenario ? CURRENT : LINK}>
                  {name}
                </a>
              ))}
            </nav>
            <nav aria-label="Fixture views" className="flex flex-wrap gap-sm">
              {[null, ...VIEW_NAMES].map((id) => (
                <a key={id ?? 'own'} href={hrefOf(scenario, scheme, id, router)} aria-current={id === view ? 'page' : undefined} className={id === view ? CURRENT : LINK}>
                  {id ?? 'its own view'}
                </a>
              ))}
            </nav>
            <nav aria-label="Fixture routers" className="flex flex-wrap gap-sm">
              {ROUTER_NAMES.map((id) => {
                const current = (router ?? 'not-running') === id;
                return (
                  <a key={id} href={hrefOf(scenario, scheme, view, id === 'not-running' ? null : id)} aria-current={current ? 'page' : undefined} className={current ? CURRENT : LINK}>
                    {`router ${id}`}
                  </a>
                );
              })}
            </nav>
            <nav aria-label="Appearance" className="flex flex-wrap gap-sm">
              {[null, ...SCHEMES].map((id) => (
                <a key={id ?? 'mac'} href={hrefOf(scenario, id, view, router)} aria-current={id === scheme ? 'page' : undefined} className={id === scheme ? CURRENT : LINK}>
                  {id === null ? 'Follow the Mac' : id === 'light' ? 'Light' : 'Dark'}
                </a>
              ))}
            </nav>
          </div>
          <div className="min-h-0 flex-1">
            <App />
          </div>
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
