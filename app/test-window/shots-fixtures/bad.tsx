// The selftest's page (E-DESIGNSYS.W4): the parts page with three planted faults, one per check, so
// `node shots/run.ts --selftest` proves the four checks on a page it knows is bad. Lint-ignored like
// test-window/lint-fixtures/: the faults break the vocabulary on purpose. Not part of the window.
import '../../src/window/styles.css';
import '../../src/window/fake/scheme.css';
import { StrictMode, useEffect, useLayoutEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { PartsPage } from '../../src/window/fake/parts.tsx';
import type { Specimen } from '../../src/window/fake/specimens.tsx';

/** A part whose effect writes one error to the console: the console check's planted red. */
function Noisy() {
  useEffect(() => {
    console.error('shots fixture: noisy');
  }, []);
  return <p>noisy</p>;
}

const BAD: Record<string, readonly Specimen[]> = {
  Unstyled: [
    {
      state: 'default',
      draw: () => (
        <>
          <span className="not-a-token">x</span>
          <button type="button">bare</button>
        </>
      ),
    },
  ],
  Noisy: [{ state: 'default', draw: () => <Noisy /> }],
  Empty: [{ state: 'default', draw: () => null }],
};

function Fixture() {
  const scheme = new URLSearchParams(window.location.search).get('scheme') === 'dark' ? 'dark' : 'light';
  useLayoutEffect(() => {
    document.documentElement.dataset.scheme = scheme;
  }, [scheme]);
  return <PartsPage specimens={BAD} />;
}

const root = document.getElementById('root');
if (root !== null) {
  createRoot(root).render(
    <StrictMode>
      <Fixture />
    </StrictMode>,
  );
}
