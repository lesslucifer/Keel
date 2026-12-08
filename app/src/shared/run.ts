// A run's code (E-APPRUN.W3): the one way the main part and the window name a run from an item or an action
// (the output file's name, a run's item and action fields, and the panel's per-item lock). Pure and shared:
// the window computes the same code the main part stored on the run, so it can tell which runs belong to an
// item without knowing the main part's code.

import { RUN_CODE_CAP } from './names.ts';

/**
 * The run code for `text`: lowercased, every run of characters outside a-z0-9 turned into one dash, the
 * dashes at either end dropped, and the result cut to `cap` characters ('run' when nothing is left).
 */
export function runCode(text: string, cap: number): string {
  const slug = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return (slug === '' ? 'run' : slug).slice(0, cap);
}

/**
 * The run code of an item or a live item's id: `runCode` at the shared cap (RUN_CODE_CAP, a name's max), so
 * every layer names a run the same way and no site re-derives the 41 (epic review round 2, finding 2).
 */
export const itemRunCode = (text: string): string => runCode(text, RUN_CODE_CAP);

/** The cap of an action's run code: an action id or a run kind (E-APPRUN.W3). */
export const ACTION_CODE_CAP = 25;

/**
 * The run code of an action (an action id, or a run kind): `runCode` at ACTION_CODE_CAP, so the main part that stores
 * a run and the window that finds it for a button never derive the cap twice (E-APPBUILD.W9 review lead).
 */
export const actionRunCode = (text: string): string => runCode(text, ACTION_CODE_CAP);
