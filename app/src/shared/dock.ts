// The run panel's one shared measurement (E-RUNFIX.W5; epic review round 1, finding 6): the least height the
// run's stage keeps. The main part clamps every requested rectangle to it (main/terminal/dock.ts) and the
// window's panel geometry places the stage above the bar from the same number (window/dock.ts), so a panel
// design change moves both halves together.

/** The least height the run's stage keeps: a visible stage is never 0 px. */
export const STAGE_MIN_HEIGHT = 120;
