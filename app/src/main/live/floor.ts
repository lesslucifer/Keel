// The app's floor (E-APPLIVE.W3; the epic's open question 3, the W3 plan's details.floor): the router marks
// each action's level, and the app may raise it, never lower it. A normal action whose line names keel mr,
// git push, git tag, git config or git notes, rm or sudo as a word anywhere (in any segment after ;, &&, ||
// or |), holds $( or a backtick, eval, or sh -c or bash -c, or names an absolute path outside the main
// checkout and its worktrees (or ~, $HOME, a variable's path or a .. step, which it cannot place inside), is drawn and run as needs review, with the reason. A needs-review action stays
// one (its reasons still show in its dialog); a predefined action is never re-levelled: its line is built
// by the app, not read from the router. A word scan cannot catch every dangerous line: it is the second
// check, after the router's own judgment, and it only ever raises. Pure.

import path from 'node:path';
import type { LiveAction, LiveLevel } from '../../shared/contract.ts';

/** A program named by its word or its path (rm, /bin/rm). */
const prog = (w: string): string => path.posix.basename(w);

/** The line's words: split at blanks and the shell's operators, each word's quotes and backslashes taken off (\rm and r\m are rm to the shell). */
export function wordsOf(line: string): string[][] {
  const segments = line.split(/;|&&|\|\||\||&|\n/);
  return segments.map((seg) =>
    seg
      .split(/[\s()<>{}]+/)
      .map((w) => w.replace(/["'\\]/g, ''))
      .filter((w) => w !== ''),
  );
}

/** Why the floor raises `line` (each reason once, in a fixed order); empty when it does not. `folders`: the main checkout and its worktrees. */
export function floorReasons(line: string, folders: readonly string[]): string[] {
  const why = new Set<string>();
  if (line.includes('$(')) why.add('it runs a command inside the line ($( ))');
  if (line.includes('`')) why.add('it runs a command inside the line (a backtick)');
  for (const words of wordsOf(line)) {
    const progs = words.map(prog);
    const after = (a: string, b: string) => {
      const i = progs.indexOf(a);
      return i >= 0 && progs.slice(i + 1).includes(b);
    };
    if (after('keel', 'mr')) why.add('it signs or commits through keel mr');
    if (after('git', 'push')) why.add('it pushes');
    if (after('git', 'tag')) why.add('it tags');
    if (after('git', 'config')) why.add("it changes git's settings");
    if (after('git', 'notes')) why.add('it writes git notes');
    if (progs.includes('rm')) why.add('it removes files (rm)');
    if (progs.includes('sudo')) why.add('it runs as another user (sudo)');
    if (progs.includes('eval')) why.add('it runs text as a command (eval)');
    for (const sh of ['sh', 'bash']) {
      const i = progs.indexOf(sh);
      if (i >= 0 && words.slice(i + 1).some((w) => /^-[A-Za-z]*c[A-Za-z]*$/.test(w))) why.add(`it runs a command inside a shell (${sh} -c)`);
    }
    for (const w of words) {
      // A path alone, or after an option's or a variable's =.
      const p = w.includes('=') ? w.slice(w.indexOf('=') + 1) : w;
      // A path the floor cannot place (round 1, floor.ts:53): ~ or ~user, $HOME, a variable's path, or a ..
      // step, which from an action's folder (inside the project) can only climb out.
      if (/^~/.test(p) || /^\$\{?HOME\}?(\/|$)/.test(p) || (p.startsWith('$') && p.includes('/')) || p.split('/').includes('..')) {
        why.add(`it names a path outside the project: ${p}`);
        continue;
      }
      if (!p.startsWith('/')) continue;
      const norm = path.posix.normalize(p);
      if (!folders.some((f) => norm === f || norm.startsWith(f.endsWith('/') ? f : `${f}/`))) why.add(`it names a path outside the project: ${p}`);
    }
  }
  return [...why];
}

/**
 * The level the app draws and runs `action` at (W3 plan details.floor): the router's, raised to needs review
 * when the floor finds a reason in a normal action's line; never lowered. `raised` says why (null when the
 * floor found nothing); a needs-review action keeps its level and carries the reasons for its dialog.
 */
export function effectiveLevel(action: LiveAction, folders: readonly string[]): { level: LiveLevel; raised: string | null } {
  if (action.level === 'predefined') return { level: 'predefined', raised: null };
  const why = floorReasons(action.line, folders);
  const raised = why.length === 0 ? null : why.join('; ');
  return { level: raised === null ? action.level : 'needs-review', raised };
}
