// E-APPLIVE.W3's e2e world: the sign world (e2e/sign-world.ts: a temp keel project, its roster, an epic, a
// work unit and a task in folders of their own, the real keel and git) with the router's store written by the
// real scripts/router-app.sh in its main checkout: an epic item with a plan under it waiting on an answer and
// a result to sign; a normal and a needs-review command; a broken item (hand-broken in state.json, as no script
// would); the sync mark set by start and cleared by sync end. The Playwright walk (items.e2e.spec.ts) drives
// the app on it; test/integration/e2e-world.test.ts reads the same world without Electron in keel check.

import { chmodSync, copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeSignWorld, UNIT, type SignWorld } from './sign-world.ts';
import { onPath } from './world.ts';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** The proof files a pressed command leaves (in its folder). */
export const NORMAL_PROOF = 'normal-ran.txt';
export const REVIEW_PROOF = 'review-ran.txt';
export const NO_ROUTER = 'The router is not running: start it to answer.';
export const BROKEN = 'e-a-probe';
export const BROKEN_WHY = 'badges must be 0-6 of {text: 1-24 visible characters, tone}';

export const TITLES = Object.freeze({
  epic: 'E-A: the sign world',
  plan: 'W1 plan: the items screen',
  result: 'W1 result: sign off',
  probeChild: 'A child of the broken item',
});

export interface ItemsWorld extends SignWorld {
  /** router-app.sh in the main checkout, as the router runs it; its stdout. */
  router(...args: string[]): string;
  /** Write `item` as the router's draft and put it. */
  put(item: Record<string, unknown>): void;
  /** The store: the unit reviewed, every item put, the broken one broken by hand. */
  seed(): void;
}

const bare = (id: string, over: Record<string, unknown> = {}): Record<string, unknown> => ({ schema: 'item/v1', id, title: id, status: { word: 'x', tone: 'neutral' }, badges: [], tags: [], text: [], links: [], actions: [], 'needs-you': false, ...over });

export function makeItemsWorld(tag = 'items'): ItemsWorld {
  const w = makeSignWorld(tag);
  try {
    const script = path.join(w.project, 'scripts', 'router-app.sh');
    mkdirSync(path.dirname(script), { recursive: true });
    copyFileSync(path.join(REPO, 'scripts', 'router-app.sh'), script);
    chmodSync(script, 0o755);
    // The router's store and its script stay out of git status (the run path refuses a dirty folder).
    writeFileSync(path.join(w.root, 'ignore'), `.router/\nscripts/router-app.sh\n${NORMAL_PROOF}\n${REVIEW_PROOF}\n`);
    w.gitIn(w.project, 'config', 'core.excludesFile', path.join(w.root, 'ignore'));
    const env = { PATH: [path.dirname(w.git), path.dirname(onPath('jq')), '/usr/bin', '/bin'].join(':'), HOME: w.root, LANG: 'C' };
    const router = (...args: string[]): string => execFileSync(script, args, { encoding: 'utf8', env });
    const put = (item: Record<string, unknown>) => {
      const dir = path.join(w.project, '.router', 'app', 'items');
      mkdirSync(dir, { recursive: true });
      writeFileSync(path.join(dir, `${item.id as string}.json`), JSON.stringify(item));
      router('item', 'put', item.id as string);
    };
    const seed = () => {
      w.review(w.folders.unit);
      const tip = w.tip(UNIT.branch);
      router('start', 'keel-w3');
      put(
        bare('e-a', {
          title: TITLES.epic,
          status: { word: 'building', tone: 'info' },
          badges: [{ text: '1 part', tone: 'neutral' }],
          tags: ['epic'],
          text: ['W1 to sign.'],
          links: [
            { label: 'Result page', kind: 'doc', path: UNIT.report, tip },
            { label: 'Changes', kind: 'diff', branch: UNIT.branch },
          ],
        }),
      );
      put(
        bare('e-a-w1-plan', {
          parent: 'e-a',
          title: TITLES.plan,
          status: { word: 'plan to read', tone: 'warn' },
          actions: [{ id: 'answer', label: 'Approve or change', level: 'predefined', kind: 'answer', prompt: 'Approve the W1 plan?', choices: ['Approve', 'Change'], typed: true }],
          'needs-you': true,
          alert: { headline: 'A plan to read', lines: ['E-A.W1: the items screen'] },
        }),
      );
      put(
        bare('e-a-w1-result', {
          parent: 'e-a',
          title: TITLES.result,
          status: { word: 'review passed', tone: 'good' },
          actions: [
            { id: 'sign', label: 'Sign off', level: 'predefined', kind: 'sign-off', branch: UNIT.branch, tip },
            { id: 'test', label: 'Run the tests', level: 'normal', line: `pwd > ${NORMAL_PROOF}`, folder: w.folders.unit, why: 'Check it once more.' },
            { id: 'clean', label: 'Remove the scratch', level: 'needs-review', line: `touch ${REVIEW_PROOF}`, folder: w.project, why: 'It writes in the main folder; read it first.' },
          ],
          'needs-you': true,
        }),
      );
      put(bare(BROKEN, { title: 'The probe' }));
      put(bare('e-a-probe-child', { parent: BROKEN, title: TITLES.probeChild }));
      // Broken by hand, as no script would: one badge over its cap.
      const file = path.join(w.project, '.router', 'app', 'state.json');
      const state = JSON.parse(readFileSync(file, 'utf8')) as { items: Record<string, { item: Record<string, unknown> }> };
      (state.items[BROKEN] as { item: Record<string, unknown> }).item.badges = [{ text: 'x'.repeat(25), tone: 'info' }];
      writeFileSync(file, JSON.stringify(state));
      router('sync', 'end');
    };
    return Object.assign(w, { router, put, seed });
  } catch (e) {
    w.close();
    throw e;
  }
}
