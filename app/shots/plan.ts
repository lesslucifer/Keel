// The shots matrix, pure and package-free (the node test reaches it): the two worlds, the one screen (the frame),
// the seventeen fake states (every scenario with its own view, then every waiting view on one-project),
// a cell's file name and browser-mode URL, the parts page's URL, and the flags. run.ts draws from it;
// no cell is decided anywhere else, so the test and the run cannot disagree.
import { SCENARIO_NAMES, VIEW_NAMES } from '../src/window/fake/fixtures.ts';
import type { Waiver } from './judge.ts';

export const PAGE = 'browser.html';

/** The selftest's page, built from app/test-window/shots-fixtures/. */
export const SELFTEST_PAGE = 'bad.html';

export interface World {
  readonly name: string;
  readonly scheme: 'light' | 'dark';
}

export const WORLDS: readonly World[] = Object.freeze([
  Object.freeze({ name: 'day', scheme: 'light' }),
  Object.freeze({ name: 'night', scheme: 'dark' }),
]);

export interface Screen {
  readonly name: string;
}

/** E-APPBUILD.W1: the window is an empty frame, so one screen; W3 to W7 add the screens they build. */
export const SCREENS: readonly Screen[] = Object.freeze([Object.freeze({ name: 'frame' })]);

export interface State {
  readonly name: string;
  /** The browser mode's query, without the scheme. */
  readonly query: string;
}

/** Every scenario with its own view, then every waiting view on one-project (a cheap duplicate beats a wrong guess). */
export const STATES: readonly State[] = Object.freeze([
  ...SCENARIO_NAMES.map((name) => Object.freeze({ name, query: `state=${name}` })),
  ...VIEW_NAMES.map((name) => Object.freeze({ name: `view-${name}`, query: `state=one-project&view=${name}` })),
]);

export interface Cell {
  readonly world: World;
  readonly screen: Screen;
  readonly state: State;
}

export interface Flags {
  readonly screens: readonly string[];
  readonly states: readonly string[];
  readonly world: string | null;
  readonly noBuild: boolean;
  readonly selftest: boolean;
}

const USAGE = `unknown flag; usage: node shots/run.ts [--screen <name>]... [--state <name>]... [--world day|night] [--no-build] [--selftest]
screens: ${SCREENS.map((s) => s.name).join(', ')}
states: ${STATES.map((s) => s.name).join(', ')}
worlds: ${WORLDS.map((w) => w.name).join(', ')}`;

/** The flags argv names; a bad flag or name throws with the valid ones. */
export function parseArgs(argv: readonly string[]): Flags {
  const screens: string[] = [];
  const states: string[] = [];
  let world: string | null = null;
  let noBuild = false;
  let selftest = false;
  const value = (i: number, flag: string): string => {
    const v = argv[i];
    if (v === undefined) throw new Error(`${flag} takes a value`);
    return v;
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] as string;
    if (a === '--screen') {
      const v = value(++i, a);
      if (!SCREENS.some((s) => s.name === v)) throw new Error(`unknown screen ${JSON.stringify(v)}; ${USAGE}`);
      screens.push(v);
    } else if (a === '--state') {
      const v = value(++i, a);
      if (!STATES.some((s) => s.name === v)) throw new Error(`unknown state ${JSON.stringify(v)}; ${USAGE}`);
      states.push(v);
    } else if (a === '--world') {
      const v = value(++i, a);
      if (!WORLDS.some((w) => w.name === v)) throw new Error(`unknown world ${JSON.stringify(v)}; ${USAGE}`);
      world = v;
    } else if (a === '--no-build') noBuild = true;
    else if (a === '--selftest') selftest = true;
    else throw new Error(`unknown flag ${JSON.stringify(a)}; ${USAGE}`);
  }
  return { screens, states, world, noBuild, selftest };
}

/** Every world the flags keep, in run order; cells() and the parts pass both read it, so `--world day` never opens the night parts page. */
export function worlds(flags: Flags): World[] {
  return WORLDS.filter((w) => flags.world === null || flags.world === w.name);
}

/** Every cell the flags keep, in world, then state, then screen order, as the index and report list them. */
export function cells(flags: Flags): Cell[] {
  const out: Cell[] = [];
  for (const w of worlds(flags)) {
    for (const s of STATES) {
      if (flags.states.length > 0 && !flags.states.includes(s.name)) continue;
      for (const scr of SCREENS) {
        if (flags.screens.length > 0 && !flags.screens.includes(scr.name)) continue;
        out.push({ world: w, screen: scr, state: s });
      }
    }
  }
  return out;
}

/** A cell's picture, relative to the run's folder. */
export function fileOf(cell: Cell): string {
  return `${cell.world.name}/${cell.screen.name}--${cell.state.name}.png`;
}

/** A cell's browser-mode URL on the local server: the window alone, without the banner (the shots window is the shipped size). */
export function urlOf(cell: Cell, port: number): string {
  return `http://127.0.0.1:${port}/${PAGE}?${cell.state.query}&scheme=${cell.world.scheme}&banner=off`;
}

/** The parts page's URL on the local server: one picture per world. */
export function partsUrlOf(world: World, port: number): string {
  return `http://127.0.0.1:${port}/${PAGE}?page=parts&scheme=${world.scheme}`;
}

/** A picture's path relative to the run's folder: `<world>/parts.png`. */
export function partsFileOf(world: World): string {
  return `${world.name}/parts.png`;
}

/** The selftest page's URL on the local server: the planted bad page, never browser.html. */
export function selftestUrlOf(world: World, port: number): string {
  return `http://127.0.0.1:${port}/${SELFTEST_PAGE}?page=parts&scheme=${world.scheme}`;
}

/** The screen a red's or waiver's subject names (`<screen> ...`), or null. */
export function screenOfSubject(subject: string): string | null {
  const first = subject.split(' ')[0] ?? '';
  return first === 'parts' || SCREENS.some((s) => s.name === first) ? first : null;
}

/** What a page's first wait means: still loading is the plan's empty red, not a page to reach into. */
export type AfterLoad = 'reach' | 'loading';

/** The plan's 5 s rule: an initial wait that timed out reds '<screen> main' with 'still loading after 5 s' and never reaches. */
export function afterLoad(loaded: { readonly timedOut: boolean }): AfterLoad {
  return loaded.timedOut ? 'loading' : 'reach';
}

/** A waiver whose subject's screen the flags did not run is not judged stale (the plan's filtered-runs rule). */
export function applicable(waivers: readonly Waiver[], flags: Flags): Waiver[] {
  if (flags.screens.length === 0 && flags.states.length === 0 && flags.world === null) return [...waivers];
  const screens = new Set(flags.screens.length > 0 ? flags.screens : cells({ ...flags, states: [], screens: [] }).map((c) => c.screen.name));
  return waivers.filter((w) => {
    const screen = screenOfSubject(w.subject);
    return screen === 'parts' || (screen !== null && screens.has(screen));
  });
}
