import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from 'tailwindcss';
import tailwindConfig from './tailwind.config.js';
import { csp, withCsp } from './src/main/window-options.ts';
import { buildId } from './src/build/build-id.ts';

// https://vitejs.dev/config
// The window's page lives in src/window/, not at the app's root: Vite serves and builds from there,
// into the folder Forge's plugin reads (.vite/renderer/<name>, from the app's root).
const app = import.meta.dirname;

// The page ships with the packaged CSP. Only while serving under electron-forge start is it swapped
// for the dev one, which adds what Vite's live reload and React's refresh need on this port.
const devCsp: Plugin = {
  name: 'keel:dev-csp',
  apply: 'serve',
  transformIndexHtml: {
    order: 'post',
    handler(html, ctx) {
      const address = ctx.server?.httpServer?.address() as AddressInfo | null | undefined;
      if (address === null || address === undefined || typeof address !== 'object') throw new Error('the dev server has no port yet');
      return withCsp(html, csp({ packaged: false, devServer: `http://localhost:${address.port}/` }));
    },
  },
};

export default defineConfig({
  // E-RUNFIX.W6: the same build id the main part carries (vite.main.config.ts), so the window can say when it
  // was built ahead of the main part it talks to.
  define: { __KEEL_BUILD__: JSON.stringify(buildId(app)) },
  root: path.join(app, 'src', 'window'),
  build: { outDir: path.join(app, '.vite', 'renderer', 'main_window'), emptyOutDir: true },
  // Keel's tokens (tailwind.config.js) through Tailwind's PostCSS plugin; no autoprefixer: one Chromium.
  css: { postcss: { plugins: [tailwindcss(tailwindConfig)] } },
  plugins: [react(), devCsp],
});
