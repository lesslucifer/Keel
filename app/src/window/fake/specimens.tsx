// The parts page's specimens: each part's states, drawn with fake data, as the rule book's part-design
// format holds them. Empty today - no part has a contract yet (the window's ui/ files are drawn by
// screens); the later epic adds a part's states when it gives the part a contract.
import type { ReactNode } from 'react';

export interface Specimen {
  /** The state's name, from the part's design (default, hover, ...). */
  readonly state: string;
  /** Draws the part in that state; an empty draw is a red on the parts page. */
  readonly draw: () => ReactNode;
}

export const SPECIMENS: Readonly<Record<string, readonly Specimen[]>> = Object.freeze({});
