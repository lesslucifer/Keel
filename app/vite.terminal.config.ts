import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { defineConfig, type Plugin } from 'vite';
import { terminalCsp, withCsp } from './src/main/window-options.ts';

// The terminal window's page (E-APPSIGN.W4): src/terminal/, built into the folder Forge's plugin reads
// (.vite/renderer/terminal_window). No React; xterm.js and its sheet. Under electron-forge start the
// page's CSP gains the dev server's websocket, as the main window's does.
const app = import.meta.dirname;

const devCsp: Plugin = {
  name: 'keel:terminal-dev-csp',
  apply: 'serve',
  transformIndexHtml: {
    order: 'post',
    handler(html, ctx) {
      const address = ctx.server?.httpServer?.address() as AddressInfo | null | undefined;
      if (address === null || address === undefined || typeof address !== 'object') throw new Error('the dev server has no port yet');
      return withCsp(html, terminalCsp({ packaged: false, devServer: `http://localhost:${address.port}/` }));
    },
  },
};

// Its own pre-bundle cache, and xterm.js pre-bundled at the dev server's start (the owner's live check: a blank
// window, 504 "Outdated Optimize Dep" for the three @xterm modules). Both renderers' dev servers run at once
// under electron-forge start, and both defaulted to app/node_modules/.vite: each one's optimizer rewrote the
// shared deps folder and its browser hash (the main window's holds react only), so the terminal page asked for
// pre-bundles another server had just replaced, and Vite answered 504. A cache of its own ends the race;
// include makes the first page load find xterm.js already bundled instead of discovering it late.
export const TERMINAL_CACHE_DIR = path.join(app, 'node_modules', '.vite-terminal');
export const TERMINAL_PREBUNDLED = ['@xterm/xterm', '@xterm/addon-fit', '@xterm/addon-web-links'];

export default defineConfig({
  root: path.join(app, 'src', 'terminal'),
  cacheDir: TERMINAL_CACHE_DIR,
  optimizeDeps: { include: TERMINAL_PREBUNDLED },
  build: { outDir: path.join(app, '.vite', 'renderer', 'terminal_window'), emptyOutDir: true },
  plugins: [devCsp],
});
