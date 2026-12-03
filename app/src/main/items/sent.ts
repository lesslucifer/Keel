// The owner's sent marks (docs/local-app.html 'The hand-off': Mark sent; E-APPLIST.W6): a plan or a
// question he answered by a message moves to Sent, waiting for a sign. Since E-APPHIST.W2 a mark is kept in the
// project's record (history/record.ts, its marks table, in <app folder>/router/<key>/app.db), so it survives a
// restart. An item id carries its version (a tip, a hash of the question), so a mark never reaches a moved plan or
// a new question; each write drops this project's marks whose item is no longer listed, and the record keeps at
// most SENT_CAP marks per project, the newest. sent.json, the file before it, is never read again.

import { realpath } from 'node:fs/promises';
import { loadProjects } from '../projects.ts';
import { routerFolder } from '../router/args.ts';
import { recordAt } from '../history/record.ts';

/** The most marks the record keeps per project, the oldest let go first. */
export const SENT_CAP = 200;

/** A project's main checkout by its id, or null when it is not listed. */
export type CheckoutOf = (project: string) => Promise<string | null>;

/** The listed projects' checkouts, read from the app folder's project list. */
export function listedCheckout(appDir: string): CheckoutOf {
  return async (project) => (await loadProjects(appDir)).value.projects.find((p) => p.id === project)?.path ?? null;
}

/** The marks in each project's record. */
export class SentMarks {
  private readonly appDir: string;
  private readonly checkoutOf: CheckoutOf;
  private readonly now: () => string;

  constructor(appDir: string, checkoutOf?: CheckoutOf, now: () => string = () => new Date().toISOString()) {
    this.appDir = appDir;
    this.checkoutOf = checkoutOf ?? listedCheckout(appDir);
    this.now = now;
  }

  /** The project's router folder, or null when it is not listed. */
  private async folder(project: string): Promise<string | null> {
    const checkout = await this.checkoutOf(project);
    if (checkout === null) return null;
    return routerFolder(this.appDir, await realpath(checkout));
  }

  /** The ids marked sent for `project`; none when it is not listed or its record does not open. */
  async get(project: string): Promise<Set<string>> {
    try {
      const folder = await this.folder(project);
      return folder === null ? new Set() : recordAt(folder).marks(project);
    } catch {
      return new Set();
    }
  }

  /** Mark `item` sent (or not) for `project`; `listed` is what the list holds now (the markable ids). Throws when the project is not listed or its record does not open. */
  async set(project: string, item: string, sent: boolean, listed: ReadonlySet<string>): Promise<void> {
    const folder = await this.folder(project);
    if (folder === null) throw new Error('that project is not the listed one');
    recordAt(folder).setMark(project, item, sent, listed, this.now(), SENT_CAP);
  }
}
