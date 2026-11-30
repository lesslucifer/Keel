// The terminal window's preload (E-APPSIGN.W4): the sandbox is on, so this runs with no Node. It exposes
// window.keelTerm = makeTermBridge(ipcRenderer) and nothing else. Only the terminal window loads it.

import { contextBridge, ipcRenderer } from 'electron';
import { makeTermBridge } from './terminal-bridge.ts';

contextBridge.exposeInMainWorld('keelTerm', makeTermBridge(ipcRenderer));
