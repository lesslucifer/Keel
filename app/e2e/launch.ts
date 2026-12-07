// The one way the e2e specs start the app.
import { _electron as electron, type ElectronApplication } from '@playwright/test';
import { APP_ROOT } from './build.ts';

/** The app's command-line arguments: the app folder. */
export function appArgs(): string[] {
  return [APP_ROOT];
}

/** Start the app under Playwright with `env`. */
export function launchApp(env: Record<string, string>): Promise<ElectronApplication> {
  return electron.launch({ args: appArgs(), cwd: APP_ROOT, env });
}
