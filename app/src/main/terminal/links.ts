// The link rule (E-APPSIGN.W4; the owner's ruling of 2026-11-29): a link clicked in the app's text or in
// its terminal. http and https open in the owner's browser only after a dialog shows the full address as
// the browser will read it (the site's name in its xn-- form, so a lookalike letter shows) and, when it
// differs, the address as it was written. A file link opens only a page the app made in its own folder
// (Open's copies, the code-changes pages), its real path inside. keel:// only moves the window's focus.
// Every other scheme - one that could start another program - and any link holding a hidden character,
// or naming a user before the site, stays text: nothing opens. Pure but for realpath (injected in tests).

import { realpath as fsRealpath } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LINK_SLOT_CAP as LINK_CAP, type Change } from '../../shared/contract.ts';
import { HIDDEN, visible } from '../../shared/hidden.ts';
import { fileUrlInside } from '../open/docs.ts';

/** What a click does: open in the browser after the dialog, open the app's own page, move the focus, or nothing (text). */
export type LinkVerdict =
  | { kind: 'web'; url: string; site: string; written: string | null }
  | { kind: 'page'; url: string }
  | { kind: 'focus'; url: string }
  | { kind: 'text'; why: string };

/** The folders under the app's folder holding pages the app made: Open's copies and the code-changes pages. */
export function pageRoots(appDir: string): string[] {
  return [path.join(appDir, 'open'), path.join(appDir, 'changes')];
}

const text = (why: string): LinkVerdict => ({ kind: 'text', why });

/**
 * The longest address the dialog shows in full (review round 1, links.ts:44): the browser gets exactly what
 * the dialog showed, so an address longer than this - as written, or once the browser has percent-encoded it -
 * stays text rather than being cut in the dialog. With the site, the labels and the written form, the dialog's
 * detail stays under its 4000-character cap (index.ts confirmLink).
 */
export const SHOWN_CAP = 1500;

/** Judge one clicked link. `roots`: the folders whose pages a file link may open (pageRoots). */
export async function judgeLink(raw: unknown, roots: readonly string[], realpath: (p: string) => Promise<string> = fsRealpath): Promise<LinkVerdict> {
  if (typeof raw !== 'string' || raw === '') return text('not a link');
  if (raw.length > LINK_CAP) return text(`a link longer than ${LINK_CAP} characters stays text`);
  if (new RegExp(HIDDEN.source, 'u').test(raw)) return text(`it holds a hidden character, so it stays text: ${visible(raw)}`);
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return text('not an address');
  }
  if (u.protocol === 'http:' || u.protocol === 'https:') {
    if (u.username !== '' || u.password !== '') return text(`it names a user before the site (${visible(u.hostname)}), so it stays text`);
    if (u.hostname === '') return text('it names no site');
    if (u.href.length > SHOWN_CAP || raw.length > SHOWN_CAP) return text(`an address longer than ${SHOWN_CAP} characters stays text: the dialog could not show it in full`);
    return { kind: 'web', url: u.href, site: u.hostname, written: raw === u.href ? null : raw };
  }
  if (u.protocol === 'file:') {
    if (u.host !== '' && u.host !== 'localhost') return text('a file link on another machine stays text');
    let file: string;
    try {
      file = fileURLToPath(u);
    } catch {
      return text('not a file path');
    }
    if (path.extname(file).toLowerCase() !== '.html') return text('the app opens only its own pages');
    if (fileUrlInside(file, roots) === null) return text("the app opens only pages it made in its own folder");
    // Its real path too, so a link inside the folder that leads out of it stays text.
    let real: string;
    let realRoots: string[];
    try {
      real = await realpath(file);
      realRoots = await Promise.all(roots.map((r) => realpath(r).catch(() => r)));
    } catch {
      return text('that page is not there');
    }
    const url = fileUrlInside(real, realRoots);
    return url === null ? text("the app opens only pages it made in its own folder") : { kind: 'page', url };
  }
  if (u.protocol === 'keel:') return { kind: 'focus', url: raw };
  return text(`a ${visible(u.protocol)} link could start another program, so it stays text`);
}

/** What opening a link needs from the shell: the dialog, the browser, the focus. */
export interface LinkParts {
  roots: readonly string[];
  /** The dialog: true only on the owner's click of Open. */
  confirm(c: { address: string; site: string; written: string | null }): Promise<boolean>;
  openExternal(url: string): Promise<void>;
  /** keel:// only moves the focus (alerter/link.ts openLink); false when it names nothing. */
  focus(url: string): boolean;
  realpath?: (p: string) => Promise<string>;
}

/** Open a clicked link by the rule: done, or why nothing opened. */
export async function openClicked(raw: unknown, parts: LinkParts): Promise<Change> {
  const v = await judgeLink(raw, parts.roots, parts.realpath);
  if (v.kind === 'text') return { done: false, why: v.why };
  if (v.kind === 'focus') return parts.focus(v.url) ? { done: true } : { done: false, why: 'a keel link that names no work unit opens nothing' };
  if (v.kind === 'page') {
    await parts.openExternal(v.url);
    return { done: true };
  }
  const yes = await parts.confirm({ address: v.url, site: v.site, written: v.written === null ? null : visible(v.written) });
  if (!yes) return { done: false, why: 'cancelled: nothing opened' };
  // The address the dialog showed, never the text as written.
  await parts.openExternal(v.url);
  return { done: true };
}
