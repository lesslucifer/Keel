// The terminal window's preload bridge, pure (E-APPSIGN.W4): given ipcRenderer (injected, so a node test
// can build it), the one object the terminal page gets as window.keelTerm. input() and size() send on
// the terminal's own channels, link() asks the main part to judge a clicked link; onOutput() and onExit()
// hand their callback the value alone, never Electron's event. The main part checks the sender of each:
// only a terminal window's frame reaches its own shell. The main window's preload has none of these.

import { TERM_ACK, TERM_EXIT, TERM_INPUT, TERM_LINK, TERM_OUTPUT, TERM_SIZE } from '../shared/terminal.ts';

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
  });
}
