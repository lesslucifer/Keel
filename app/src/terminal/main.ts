// The terminal page (E-APPSIGN.W4): xterm.js drawing the shell the main part holds for this window, over
// window.keelTerm (the terminal preload) and nothing else. Keystrokes go to this window's own shell only.
// What reaches outside the terminal is off: no clipboard addon (an OSC 52 write does nothing), the title
// a shell sets is not shown, copy happens only on the owner's Cmd-C of his selection, and a link - a URL
// in the text or an OSC 8 hyperlink - is handed to the main part, which shows its full address before
// anything opens (main/terminal/links.ts). The page draws text only: no HTML from the shell.

import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import type { TermBridge } from '../preload/terminal-bridge.ts';
import './styles.css';

const bridge = (globalThis as { keelTerm?: TermBridge }).keelTerm;
const host = document.getElementById('term');

if (bridge !== undefined && host !== null) {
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
  term.open(host);
  fit.fit();
  term.onData((data) => bridge.input(data));
  term.onResize(({ cols, rows }) => bridge.size(cols, rows));
  // Each chunk acknowledged once drawn: the main part pauses the shell while too much waits (flow control).
  bridge.onOutput((data) => term.write(data, () => bridge.ack(data.length)));
  bridge.onExit((code) => {
    term.write(`\r\n[The shell ended${code === null ? '' : ` with exit code ${code}`}. Close this window to finish.]\r\n`);
  });
  // The first size starts the shell, in the folder the main part checked.
  bridge.size(term.cols, term.rows);
  new ResizeObserver(() => fit.fit()).observe(host);
  term.focus();
}
