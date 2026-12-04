// The terminal page (E-APPSIGN.W4): xterm.js drawing the shell the main part holds for this window, over
// window.keelTerm (the terminal preload) and nothing else. Keystrokes go to this window's own shell only.
// What reaches outside the terminal is off: no clipboard addon (an OSC 52 write does nothing), the title
// a shell sets is not shown, copy happens only on the owner's Cmd-C of his selection, and a link - a URL
// in the text or an OSC 8 hyperlink - is handed to the main part, which shows its full address before
// anything opens (main/terminal/links.ts). The page draws text only: no HTML from the shell.
// The owner's live check (a blank window): nothing fails silently. index.html carries a notice that stays
// when this script never runs (a module that did not load); a missing bridge or element, or an error, is
// shown as text in place of the notice; each step is logged with console.info, which the main part copies
// to the pnpm start output ("[keel … terminal page …").

import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import type { TermBridge } from '../preload/terminal-bridge.ts';
import './styles.css';

const status = document.getElementById('status');

/** Show `text` in place of the notice (textContent: never markup), and log it. */
function say(text: string): void {
  console.info(`keel-terminal: ${text}`);
  if (status !== null) {
    status.textContent = text;
    status.hidden = false;
  }
}

window.addEventListener('error', (e) => say(`an error in the terminal page: ${e.message}`));
window.addEventListener('unhandledrejection', (e) => say(`an error in the terminal page: ${String(e.reason)}`));

const bridge = (globalThis as { keelTerm?: TermBridge }).keelTerm;
const host = document.getElementById('term');

if (bridge === undefined) {
  say("Keel's terminal cannot start: its bridge (window.keelTerm, the terminal preload) is missing.");
} else if (host === null) {
  say("Keel's terminal cannot start: the page has no #term element.");
} else {
  console.info('keel-terminal: script started, bridge present');
  const openLink = (_event: MouseEvent, uri: string): void => {
    void bridge.link(uri);
  };
  const term = new Terminal({
    fontFamily: 'Menlo, Monaco, monospace',
    fontSize: 13,
    cursorBlink: true,
    scrollback: 5000,
    allowProposedApi: false,
    // OSC 8 hyperlinks: the main part judges them like any link; the text shown is not the address.
    linkHandler: { activate: openLink, allowNonHttpProtocols: true },
    theme: { background: '#1e1e1e' },
  });
  const fit = new FitAddon();
  term.loadAddon(fit);
  term.loadAddon(new WebLinksAddon(openLink));
  // E-APPRUN.W3: a run view's header, shown when the main part sends one; a plain terminal window never gets it.
  const head = document.createElement('div');
  head.id = 'head';
  head.hidden = true;
  const label = document.createElement('span');
  label.className = 'label';
  const folder = document.createElement('span');
  folder.className = 'folder';
  const state = document.createElement('span');
  state.className = 'state';
  const close = document.createElement('button');
  close.type = 'button';
  close.textContent = 'Close';
  close.addEventListener('click', () => bridge.close());
  head.append(label, folder, state, close);
  document.body.prepend(head);
  bridge.onHead((h) => {
    head.hidden = false;
    document.body.classList.add('with-head');
    label.textContent = h.label;
    folder.textContent = h.folder;
    state.textContent = h.state;
  });
  term.open(host);
  fit.fit();
  if (status !== null) status.hidden = true;
  term.onData((data) => bridge.input(data));
  term.onResize(({ cols, rows }) => bridge.size(cols, rows));
  // Each chunk acknowledged once drawn: the main part pauses the shell while too much waits (flow control).
  let first = true;
  bridge.onOutput((data) => {
    if (first) {
      first = false;
      console.info(`keel-terminal: first output (${data.length} characters)`);
    }
    term.write(data, () => bridge.ack(data.length));
  });
  bridge.onExit((code) => {
    term.write(`\r\n[The shell ended${code === null ? '' : ` with exit code ${code}`}. Close this window to finish.]\r\n`);
  });
  // The first size starts the shell, in the folder the main part checked.
  console.info(`keel-terminal: drawn; sending the first size ${term.cols}x${term.rows}`);
  bridge.size(term.cols, term.rows);
  new ResizeObserver(() => fit.fit()).observe(host);
  term.focus();
}
