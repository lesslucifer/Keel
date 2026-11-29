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

export default defineConfig({
  root: path.join(app, 'src', 'terminal'),
  build: { outDir: path.join(app, '.vite', 'renderer', 'terminal_window'), emptyOutDir: true },
  plugins: [devCsp],
});
