// Shared setup for the design checker's tests: a temporary tree from a file map, the real rule
// book read once, and a ctx built from the book's own examples with the three parts they need.
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readBook } from '../../design/book.js';
import { contractOfDesign, entry } from '../../design/contract.js';
import type { Ctx } from '../../design/docs.js';
import type { Entry } from '../../design/contract.js';

/** The repository's root, by this file's real path. */
export const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

/** A fresh temp folder, removed after the test. */
export function tree(t: { after: (fn: () => void) => void }, files: Record<string, string>): string {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'keel-design-')));
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(dir, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

let cache: ReturnType<typeof readBook> | undefined;

/** The real rule book, read once. */
export function book(): ReturnType<typeof readBook> {
  cache ??= readBook(readFileSync(path.join(REPO, 'docs', 'decisions', 'app-rules.html'), 'utf8'));
  return cache;
}

/** A complete one-part contract for a T1 leaf, by name. */
export function leaf(name: string): string {
  return `/**\n * ${name} — a test part. \n * @tier T1 — knows nothing of Keel\n * @use a test\n * @avoid nothing — use ${name}\n * @states plain\n * @madeof —\n */\nexport function ${name}() { return null; }\n`;
}

/** The book's part design example and the file name it lives in. */
export const PART_DESIGN_FILE = '2026-12-04-part-ConfirmButton-design.json';
export const SCREEN_DESIGN_FILE = '2026-12-04-workers-design.json';

/** A ctx whose parts and part designs are the book's own examples. */
export function ctxFromBook(over: Partial<Ctx> = {}): Ctx {
  const parts = new Map<string, Entry>();
  const worker = entry(book().examples.contract, 'WorkerLine');
  if (worker) parts.set('WorkerLine', worker);
  const pill = entry(leaf('Pill'), 'Pill');
  if (pill) parts.set('Pill', pill);
  const button = entry(leaf('Button'), 'Button');
  if (button) parts.set('Button', button);

  const partDesign = book().examples.partDesign as { contract: string };
  return {
    book: book(),
    parts,
    pressable: () => null,
    partDesigns: new Map([[ 'ConfirmButton', { file: PART_DESIGN_FILE, json: book().examples.partDesign } ]]),
    proposedAnywhere: new Set(['ConfirmButton']),
    workFiles: new Set([PART_DESIGN_FILE, SCREEN_DESIGN_FILE]),
    exists: (repoPath) => ['app/src/window/screens/Workers.tsx', 'app/src/window/ui/ConfirmButton.tsx'].includes(repoPath),
    decisionIds: new Set(['DEC-97']),
    ...over,
  };
}

/** The book's part design example's contract read into a map entry. */
export function confirmButtonEntry(): Entry | null {
  const partDesign = book().examples.partDesign as { contract: string };
  return entry(contractOfDesign(partDesign.contract), 'ConfirmButton');
}
