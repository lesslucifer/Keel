// Vite turns a CSS import into the page's stylesheet; the type checker only needs to know it exists.
declare module '*.css';

// E-RUNFIX.W6: vite.renderer.config.ts writes the build id in at build time (src/window/build.ts reads it).
declare const __KEEL_BUILD__: string;

// Vite's build-time glob (fake/parts.tsx lists src/window/ui/*.tsx without loading them): the keys, not
// the modules, are what the parts page reads.
interface ImportMeta {
  glob(pattern: string): Record<string, unknown>;
}
