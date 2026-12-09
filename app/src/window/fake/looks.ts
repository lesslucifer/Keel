// What each browser-mode choice shows and where (the owner's remark 4 of the W3 look: a switch must be visible and
// he must know where to look). One entry per scenario, router state, waiting view and appearance: the words the
// banner says, and the region of the Board the change lands in, which the page frames for a moment. A choice the
// Board does not draw says so, with no region. Never part of the shipped page: only browser.tsx and its tests import it.

import type { RouterName, ScenarioName, ViewName } from './fixtures.ts';

/** The regions Board.tsx marks with data-look. */
export const REGIONS = Object.freeze(['left', 'project', 'router', 'cards', 'middle', 'notices', 'terminals'] as const);
export type Region = (typeof REGIONS)[number];

/** Where a region is, in words, for the banner. */
export const REGION_WORDS: Readonly<Record<Region, string>> = Object.freeze({
  left: 'the left pane',
  project: 'the top of the left pane',
  router: 'the router chip in the left pane',
  cards: 'the cards in the left pane',
  middle: 'the middle',
  notices: 'the notices in the right pane',
  terminals: 'the bottom pane',
});

export interface Look {
  /** What to see, in one sentence. */
  text: string;
  /** The region the change lands in, or null when the Board draws nothing different. */
  where: Region | null;
}

const NONE = 'The Board draws nothing different: ';

export const SCENARIO_LOOKS: Readonly<Record<ScenarioName, Look>> = Object.freeze({
  'one-project': { text: 'A project with six root cards; the first is picked and the middle draws its graph: E-APPBUILD at the left, one tile for each of its five work units, solid lines from it, dashed lines W2 to W3, W3 to W4 and W3 to W5, W4 and W5 in the column after W3.', where: 'middle' },
  'no-project': { text: 'No project and Add project at the top; no router chip, no card; the middle says to add one.', where: 'project' },
  'tool-missing': { text: `${NONE}the tools are not drawn in this version, they were the old Projects screen's.`, where: null },
  'path-fallback': { text: `${NONE}the login path is not drawn in this version, it was the old Projects screen's.`, where: null },
  refusing: { text: "The middle says 'Keel could not read its state.' with the refusal; the left says 'Project not read'.", where: 'middle' },
  failing: { text: "The project reads, but waiting.get fails: the middle says 'Keel could not read its state.' with why; Start router, if you press it, fails too.", where: 'middle' },
  slow: { text: "Every answer takes 0.8 s: the left says 'Reading the project…' first, then the project and the cards arrive.", where: 'left' },
  'long-values': { text: 'A long project name, root name and badges wrap inside the left pane, and the epic tile in the middle grows to hold its long name; nothing is cut.', where: 'cards' },
  'build-mismatch': { text: "'different builds: restart Keel.' on top of the left pane and every button is off, Lay out again and the links on the tiles too; picking a card, dragging a tile and moving it by keys still work.", where: 'left' },
});

export const ROUTER_LOOKS: Readonly<Record<RouterName, Look>> = Object.freeze({
  'not-running': { text: 'The chip says Not running, with Start router.', where: 'router' },
  running: { text: 'The chip says Running since 08:30, with Stop router….', where: 'router' },
  stopped: { text: 'The chip says Stopped, exit 0, with Start router.', where: 'router' },
  'could-not-start': { text: "The chip says Could not start, in red, with claude's words and Start router.", where: 'router' },
  lost: { text: 'The chip says Lost, with Reconnect and Stop router….', where: 'router' },
  outside: { text: 'The chip says Outside the app, with its pid and Stop the outside router….', where: 'router' },
});

export const VIEW_LOOKS: Readonly<Record<ViewName | 'own', Look>> = Object.freeze({
  own: { text: "The scenario's own view: the board store of three epics, a work unit and a step whose epic left, and an unreadable row.", where: 'cards' },
  live: { text: 'The same cards as its own view.', where: 'cards' },
  'every-kind': { text: `${NONE}it adds git items the old Waits list drew.`, where: null },
  'nothing-waits': { text: `${NONE}it only empties the git items of the old Waits list.`, where: null },
  'no-run': { text: 'The router log has no run: the chip never says Not heard, whatever the router is.', where: 'router' },
  'not-heard': { text: "With router running: the chip says 'Not heard since …' in amber, with Stop router….", where: 'router' },
  'after-restart': { text: 'The router log is new and holds no worker: every card says No workers.', where: 'cards' },
  focus: { text: `${NONE}its focus names a work unit; the Board follows a focus on an item (view focus-item).`, where: null },
  items: { text: 'The Items fixture: two cards, an epic with parts and an item that cannot be read.', where: 'cards' },
  'items-catching-up': { text: "The same two cards, and one line under the chip: 'The router is catching up since …'.", where: 'router' },
  'empty-store': { text: "The store holds no root item: the left and the middle say 'Nothing yet'.", where: 'cards' },
  graph: { text: 'E-GRAPH, picked by a focus: its tiles show every state: a three-line description with three links, a normal and a needs-review action (Run the window tests types the line, Remove the scratch and Push the branch ask first), a worker, a part that waits on you, a dependency outside this graph, W4 and W5 depending on each other, and a part that cannot be read (Item).', where: 'middle' },
  'graph-long': { text: 'E-GRAPH-LONG, picked by a focus: a name, description line, link label and action long enough to wrap; each tile grows and the tile below it in its column moves down.', where: 'middle' },
  'graph-empty': { text: "E-EMPTY, picked by a focus, has no part: its tile at the left and 'No parts yet.' beside it.", where: 'middle' },
  'focus-item': { text: 'A focus on an item of E-KEELFIX: its card is picked, not the first, and the middle draws its graph with the focused tile picked and in view.', where: 'cards' },
  'notices-many': { text: '25 notices: the right pane draws the 20 newest at once, and Show more under them adds the rest.', where: 'notices' },
  'notices-empty': { text: 'The store and the update log hold nothing: the right pane says No alerts yet.', where: 'notices' },
  'popup-epic': { text: 'The popup of E-POPUP opens over the dimmed Board: its identity line, Actions (Push main…), Links, What it is, Who works on it, and History and Related items folded.', where: 'middle' },
  'popup-sign': { text: 'The popup of a work unit to sign whose review passed: Sign off… in the row, the result and code-change links, the worker, and the folds.', where: 'middle' },
  'popup-failed': { text: 'The popup of a work unit whose review did not pass: its sign-off step reads the review and gate, Code changes, Why the review is waived with Show the waiver…, The code keel showed with Confirm the waiver…, then Sign off….', where: 'middle' },
  'popup-waived': { text: 'The popup of a work unit the review waived: the code box and Accept the waiver…, then Sign off….', where: 'middle' },
  'popup-commit': { text: "The popup of a rule commit: its Commit message box, empty, and the button off until text.", where: 'middle' },
  'popup-line': { text: 'The popup of a needs-review command: its line, folder, up to 30 minutes, Review first. with the why, and its button.', where: 'middle' },
  'popup-running': { text: "The popup of a running sign-off: the button reads '⟳ Sign off… - <time>', the spinner turns and the time counts each second.", where: 'middle' },
  'popup-gone': { text: 'The popup of an item that left the store: Gone at 10:40, No actions: the item is gone., its History and Related items still there.', where: 'middle' },
  'popup-broken': { text: 'The popup of a row the app cannot read: Item · its id, its problem in words, no action.', where: 'middle' },
  'popup-question': { text: "The popup of a question: its prompt, Yes and No, the Answer box with Send when typed, and the delivery line.", where: 'middle' },
  'popup-long': { text: 'The popup of a long work unit: its name, description, link and badge wrap; opening History shows the timeline cut line; the body scrolls.', where: 'middle' },
  terminals: { text: 'The bottom pane holds three tabs in the order they opened: Sign off E-SANDTRIM.W2 marked Running, Shell keel and Attach Keel-SAND-trim; the shown run has Stop…; the room says the app draws it here (browser mode).', where: 'terminals' },
  'terminals-empty': { text: "The bottom pane says No terminal open. with New terminal; press it and a Shell keel tab opens.", where: 'terminals' },
  'terminals-long': { text: 'A long worker and item name wrap inside their tabs; the bar grows a line and the room takes what is left; nothing is cut.', where: 'terminals' },
});

export const SCHEME_LOOKS = Object.freeze({
  mac: 'The whole page follows your Mac: day or night.',
  light: 'The whole page in its day colours.',
  dark: 'The whole page in its night colours.',
} as const);
