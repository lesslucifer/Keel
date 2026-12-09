// E-APPBUILD.W9 (owner ruling 2026-12-08): the e2e runs hidden, so no window appears on the owner's screen and none
// takes his focus. launch.ts sets the seam on every launch and checks at each close that no window was shown. Imports
// no package (keel check's node tests reach it).

/** The seam the unpackaged app reads (src/main/alerter/seams.ts): no window shown, no focus taken, no Dock icon. */
export const HIDDEN_ENV = Object.freeze({ KEEL_APP_HIDDEN: '1' });

/** `env` with the hidden seam set, whatever the caller passed. */
export function hiddenEnv(env: Record<string, string>): Record<string, string> {
  return { ...env, ...HIDDEN_ENV };
}

/** Why the run failed the ruling when a window among `visible` was shown, or null when every window stayed hidden. */
export function shownWindows(visible: readonly boolean[]): string | null {
  const shown = visible.flatMap((v, i) => (v ? [String(i)] : []));
  return shown.length === 0 ? null : `window ${shown.join(', ')} was shown on the owner's screen; the e2e runs hidden (KEEL_APP_HIDDEN)`;
}
