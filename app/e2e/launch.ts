// The one way the e2e specs start the app: hidden (e2e/hidden.ts), and its close fails a spec that showed a window
// (a soft failure, so a spec's own failure is still the one reported first).
import { _electron as electron, expect, type ElectronApplication } from '@playwright/test';
import { APP_ROOT } from './build.ts';
import { hiddenEnv, shownWindows } from './hidden.ts';

/** The app's command-line arguments: the app folder. */
export function appArgs(): string[] {
  return [APP_ROOT];
}

/** Start the app under Playwright with `env`, hidden; its close first checks that no window was shown. */
export async function launchApp(env: Record<string, string>): Promise<ElectronApplication> {
  const app = await electron.launch({ args: appArgs(), cwd: APP_ROOT, env: hiddenEnv(env) });
  const close = app.close.bind(app);
  app.close = async () => {
    let shown: string | null = null;
    try {
      shown = shownWindows(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.isVisible())));
    } catch {
      // The app is already gone: nothing is on screen.
    }
    await close();
    expect.soft(shown, 'no window may show during the e2e').toBeNull();
  };
  return app;
}

/**
 * The native confirms the test answers for the owner: Stop…, Stop router…, Sign off… and the other presses that ask
 * through a macOS message box, which no one clicks in a hidden run (and a sheet would show the hidden window). Each
 * answers the action's button, as appbuild.e2e.spec.ts's seam does.
 */
export async function answerConfirms(app: ElectronApplication): Promise<void> {
  await app.evaluate((electron) => {
    (electron.dialog as unknown as { showMessageBox: unknown }).showMessageBox = async () => ({ response: 1, checkboxChecked: false });
  });
}
