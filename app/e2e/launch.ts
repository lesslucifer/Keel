// The one way the e2e specs start the app. Inside Keel's exception box (KEEL_BOXED=1, DEC-88) Chromium's own
// sandbox cannot nest, so every start there, Playwright's or a plain second launch, adds --no-sandbox.
import { _electron as electron, type ElectronApplication } from '@playwright/test';
import { APP_ROOT } from './build.ts';

/** The app's command-line arguments: --no-sandbox in Keel's box, then the app folder. */
export function appArgs(): string[] {
  return [...(process.env.KEEL_BOXED === '1' ? ['--no-sandbox'] : []), APP_ROOT];
}

/** Start the app under Playwright with `env`. */
export function launchApp(env: Record<string, string>): Promise<ElectronApplication> {
  return electron.launch({ args: appArgs(), cwd: APP_ROOT, env });
}
