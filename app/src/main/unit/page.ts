// The code-changes page (E-APPSIGN.W2; docs/local-app.html 'Code changes'): a work unit's git diff
// base..tip as one HTML page the owner reads in his browser. Every byte of git's output is a worker's
// text, so every byte is escaped: markup characters become entities, and control, bidi and separator
// characters become a visible \u{..} mark, so nothing a worker wrote is ever markup, reorders a line or
// hides. The page carries no script and a CSP that allows none (default-src 'none'), so even a byte
// this escaping missed could not run. Pure: no file, no git.

/** The page's Content-Security-Policy: nothing loads, nothing runs; only the page's own <style>. */
export const PAGE_CSP = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";

// C0 but tab and newline, DEL and C1; the bidi marks, embeddings, overrides and isolates; the line and
// paragraph separators; the BOM and zero-width characters that hide text.
const MARKED = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\u2028\u2029\ufeff]/gu;

const ENTITY: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** `s` as HTML text: markup characters as entities, each hidden or reordering character as a visible mark, lone surrogates replaced. */
export function escapeText(s: string): string {
  return String(s)
    .toWellFormed()
    .replace(/[&<>"']/g, (c) => ENTITY[c] as string)
    .replace(MARKED, (c) => `<span class="mark">\\u{${(c.codePointAt(0) as number).toString(16)}}</span>`);
}

export interface PageFacts {
  /** The work unit's id and branch, its full tip and base. */
  wu: string;
  branch: string;
  tip: string;
  base: string;
  /** git diff's stdout. */
  diff: string;
  /** git's answer passed the output cap and was cut. */
  cut: boolean;
  /** Every changed path (from the name-status read), so a cut page still names them all. */
  files: ReadonlyArray<{ status: string; path: string }>;
}

/** One file's part of the patch: its header line and its lines. */
export function splitFiles(diff: string): Array<{ head: string; lines: string[] }> {
  const parts: Array<{ head: string; lines: string[] }> = [];
  for (const line of diff.split('\n')) {
    if (line.startsWith('diff --git ') || parts.length === 0) parts.push({ head: line, lines: [] });
    else (parts[parts.length - 1] as { lines: string[] }).lines.push(line);
  }
  if (parts.length === 1 && parts[0]?.head === '' && parts[0].lines.length === 0) return [];
  return parts;
}

function lineClass(line: string): string {
  if (line.startsWith('+++') || line.startsWith('---')) return 'meta';
  if (line.startsWith('+')) return 'add';
  if (line.startsWith('-')) return 'del';
  if (line.startsWith('@@')) return 'hunk';
  return 'ctx';
}

const STYLE = `
:root { color-scheme: light dark; --ink: #1d1d1f; --soft: #6e6e73; --edge: #d2d2d7; --canvas: #fff; --add: #e6f4ea; --del: #fde8e8; --hunk: #eef2ff; --mark: #b42318; }
@media (prefers-color-scheme: dark) { :root { --ink: #f5f5f7; --soft: #a1a1a6; --edge: #3a3a3c; --canvas: #1c1c1e; --add: #12311d; --del: #3b1616; --hunk: #1d2440; --mark: #ff8a80; } }
body { margin: 0; padding: 24px; background: var(--canvas); color: var(--ink); font: 14px/1.45 -apple-system, system-ui, sans-serif; }
h1 { font-size: 20px; margin: 0 0 4px; } p { margin: 4px 0; color: var(--soft); }
ul.files { margin: 12px 0 24px; padding-left: 20px; font: 13px ui-monospace, Menlo, monospace; }
section { border: 1px solid var(--edge); border-radius: 8px; margin: 16px 0; overflow: hidden; }
h2 { font: 600 13px ui-monospace, Menlo, monospace; margin: 0; padding: 8px 12px; border-bottom: 1px solid var(--edge); overflow-wrap: anywhere; }
pre { margin: 0; padding: 8px 0; font: 12px/1.5 ui-monospace, Menlo, monospace; overflow-x: auto; }
pre span.l { display: block; min-height: 1.5em; padding: 0 12px; white-space: pre; }
.add { background: var(--add); } .del { background: var(--del); } .hunk { background: var(--hunk); color: var(--soft); } .meta { color: var(--soft); }
.mark { color: var(--mark); font-weight: 600; }
.cut { color: var(--mark); font-weight: 600; }
`;

/** The whole page: a head with the CSP and the style, the unit named, every changed path, then each file's patch. No script. */
export function renderPage(f: PageFacts): string {
  const files = splitFiles(f.diff);
  const out: string[] = [];
  out.push('<!DOCTYPE html>', '<html lang="en">', '<head>', '<meta charset="utf-8">');
  out.push(`<meta http-equiv="Content-Security-Policy" content="${escapeText(PAGE_CSP)}">`);
  out.push('<meta name="referrer" content="no-referrer">');
  out.push(`<title>Code changes · ${escapeText(f.wu)}</title>`, `<style>${STYLE}</style>`, '</head>', '<body>');
  out.push(`<h1>Code changes · ${escapeText(f.wu)}</h1>`);
  out.push(`<p>${escapeText(f.branch)} · base ${escapeText(f.base.slice(0, 10))} · tip ${escapeText(f.tip.slice(0, 10))} · ${f.files.length} ${f.files.length === 1 ? 'file' : 'files'}</p>`);
  out.push(`<p>git diff --no-ext-diff --no-textconv -M ${escapeText(f.base)} ${escapeText(f.tip)}. Every character is shown as text; a hidden one shows as a red \\u{..} mark.</p>`);
  if (f.cut) out.push('<p class="cut">git\'s answer passed 1 MiB and was cut: the files below the cut are named in the list but not shown. Read them with the same git diff line in a terminal.</p>');
  out.push('<ul class="files">');
  for (const x of f.files) out.push(`<li>${escapeText(x.status)} ${escapeText(x.path)}</li>`);
  out.push('</ul>');
  for (const file of files) {
    out.push('<section>', `<h2>${escapeText(file.head)}</h2>`, '<pre>');
    for (const line of file.lines) out.push(`<span class="l ${lineClass(line)}">${escapeText(line)}</span>`);
    out.push('</pre>', '</section>');
  }
  if (files.length === 0) out.push('<p>No change between the base and the tip.</p>');
  out.push('</body>', '</html>', '');
  return out.join('\n');
}
