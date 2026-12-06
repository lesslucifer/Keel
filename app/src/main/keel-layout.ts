// Where the Keel folder keeps what the app reads (E-APPBUNDLE): the one place the app names them. `keel bundle write`
// (src/bundle.rs) writes the folder; tests/suite/claude.rs runs this file's paths against a real bundle, so a layout
// change on either side fails there and not at the owner's first Start. Pure: no import but path.

import path from 'node:path';

/** Each path, relative to the Keel folder, in `/` form. */
export const KEEL_LAYOUT = {
  /** The folder's own keel. */
  bin: 'bin/keel',
  /** The Claude plugin: the skills and the doc check. */
  plugin: 'plugin',
  /** The router's settings file: its guard and its permissions. */
  routerSettings: 'settings/router.json',
  /** The personas as `claude --agents` takes them. */
  agents: 'settings/agents.json',
} as const;

export type KeelLayoutKey = keyof typeof KEEL_LAYOUT;

/** The absolute path of `key` in `folder`. */
export function keelPath(folder: string, key: KeelLayoutKey): string {
  return path.join(folder, ...KEEL_LAYOUT[key].split('/'));
}
