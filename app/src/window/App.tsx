// The window's frame after the E-APPBUILD.W1 reset: an empty page that only reads the main part's state
// through the bridge. One line says which project Keel has: its name, 'No project', 'Loading…' while the
// first read is out, or the read's error in words. No tabs, no buttons, no colour: W2 to W7 build the
// window again from parts. Light and dark follow the Mac.

import { useAppState } from './hooks.ts';

const REBUILT = 'This window is being rebuilt (E-APPBUILD). Sign and merge in the terminal for now.';

export function App() {
  const { state, error } = useAppState();
  const project = state?.projects[0];
  const line = state === null ? (error === '' ? 'Loading…' : `Keel could not read its state. ${error}`) : project === undefined ? 'No project' : project.name;
  return (
    <div className="flex h-full flex-col overflow-hidden bg-canvas text-body text-ink">
      <main className="mx-auto flex w-full max-w-column flex-1 flex-col gap-xxl overflow-auto px-xxl py-xxl">
        <h1 className="m-0 font-serif text-heading font-regular text-ink">Keel</h1>
        <p className="m-0 text-ink">{line}</p>
        <p className="m-0 text-ink-secondary">{REBUILT}</p>
      </main>
    </div>
  );
}
