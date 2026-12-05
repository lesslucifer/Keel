// E-RUNFIX.W6: the window's own build id, written by vite.renderer.config.ts from the same helper the
// main part uses (src/build/build-id.ts), and the rule that compares it with the build state.get reports.
// Pure, no imports: the unit tests read it directly, where __KEEL_BUILD__ is not defined ('unknown').

/** The build this window runs, as Vite wrote it in; 'unknown' when it was built without one (Vitest). */
export const WINDOW_BUILD: string = typeof __KEEL_BUILD__ === 'string' ? __KEEL_BUILD__ : 'unknown';

/**
 * Whether the window and the main part are the same build. 'unknown' on either side (git could not name
 * the build) never blocks: the window behaves as it does today.
 */
export function sameBuild(window: string, main: string): boolean {
  return window === 'unknown' || main === 'unknown' || window === main;
}
