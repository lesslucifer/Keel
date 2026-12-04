// The terminal window's preload bridge, pure (E-APPSIGN.W4): given ipcRenderer (injected, so a node test
// can build it), the one object the terminal page gets as window.keelTerm. input() and size() send on
// the terminal's own channels, link() asks the main part to judge a clicked link; onOutput() and onExit()
// hand their callback the value alone, never Electron's event. The main part checks the sender of each:
// only a terminal window's frame reaches its own shell. The main window's preload has none of these.

import { TERM_ACK, TERM_CLOSE, TERM_EXIT, TERM_HEAD, TERM_INPUT, TERM_LINK, TERM_OUTPUT, TERM_SIZE, type TermHead } from '../shared/terminal.ts';

type Listener = (event: unknown, value: unknown) => void;

/** The part of Electron's ipcRenderer the terminal bridge uses. */
export interface TermIpcLike {
  send(channel: string, value: unknown): void;
  invoke(channel: string, value: unknown): Promise<unknown>;
  on(channel: string, listener: Listener): unknown;
}

export interface TermBridge {
  input(data: string): void;
  size(cols: number, rows: number): void;
  link(url: string): Promise<unknown>;
  ack(count: number): void;
  onOutput(callback: (data: string) => void): void;
  onExit(callback: (code: number | null) => void): void;
  /** E-APPRUN.W3: a run view's header (its command, folder and state); a plain terminal window never gets one. */
  onHead(callback: (head: TermHead) => void): void;
  /** E-APPRUN.W3: close a run view (the file and the record stay); a plain terminal window has no close here. */
  close(): void;
}

export function makeTermBridge(ipc: TermIpcLike): TermBridge {
  return Object.freeze({
    input: (data: string): void => {
      if (typeof data === 'string' && data !== '') ipc.send(TERM_INPUT, data);
    },
    size: (cols: number, rows: number): void => ipc.send(TERM_SIZE, { cols, rows }),
    ack: (count: number): void => ipc.send(TERM_ACK, count),
    link: (url: string): Promise<unknown> => ipc.invoke(TERM_LINK, String(url)),
    onOutput: (callback: (data: string) => void): void => {
      ipc.on(TERM_OUTPUT, (_e, v) => {
        if (typeof v === 'string') callback(v);
      });
    },
    onExit: (callback: (code: number | null) => void): void => {
      ipc.on(TERM_EXIT, (_e, v) => callback(typeof v === 'number' ? v : null));
    },
    onHead: (callback: (head: TermHead) => void): void => {
      ipc.on(TERM_HEAD, (_e, v) => {
        if (typeof v === 'object' && v !== null) {
          const h = v as { label?: unknown; folder?: unknown; state?: unknown };
          if (typeof h.label === 'string' && typeof h.folder === 'string' && typeof h.state === 'string') callback({ label: h.label, folder: h.folder, state: h.state });
        }
      });
    },
    close: (): void => ipc.send(TERM_CLOSE, null),
  });
}
