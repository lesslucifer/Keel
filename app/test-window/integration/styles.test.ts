// The renderer's Vite config turns styles.css into Keel's tokens through Tailwind: transformed in
// memory by Vite itself (middleware mode, no websocket, no port, no build), it holds the colour
// variables for light and dark, the classes the window's sources use, and nothing from Tailwind's default scales.
import path from 'node:path';
import { createServer } from 'vite';
import { expect, test } from 'vitest';

const APP = path.resolve(import.meta.dirname, '..', '..');

test('vite.renderer.config.ts runs Tailwind on styles.css: tokens in, defaults out, no font file', async () => {
  const server = await createServer({ configFile: path.join(APP, 'vite.renderer.config.ts'), logLevel: 'silent', server: { middlewareMode: true, hmr: false, ws: false } });
  try {
    const out = await server.transformRequest('/styles.css?direct');
    const css = out?.code ?? '';
    expect(css).toContain('--primary: 17 17 17');
    expect(css).toContain('--primary: 244 244 246');
    expect(css).toContain('--hover-alpha: 0.1');
    expect(css).toMatch(/prefers-color-scheme:\s*dark/);
    // Tailwind writes only the classes the sources use: after the E-APPBUILD.W1 reset that is the frame's (App.tsx, browser mode, the parts page).
    for (const cls of ['.bg-canvas', '.bg-card', '.text-body', '.rounded-card', '.border-edge', '.font-serif', '.text-section', '.text-heading', '.text-ink-secondary', '.max-w-column']) expect(css, cls).toContain(cls);
    for (const cls of ['.text-sm', '.bg-red-500', '.rounded-2xl', '.p-5', '.dark\\:', '.shadow-lg', '.font-bold', '.uppercase', '.text-eyebrow', '.bg-gradient', '.bg-tint']) expect(css, cls).not.toContain(cls);
    expect(css).not.toMatch(/@font-face|url\(/);
  } finally {
    await server.close();
  }
}, 20_000);
