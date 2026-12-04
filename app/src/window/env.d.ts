// Vite turns a CSS import into the page's stylesheet; the type checker only needs to know it exists.
declare module '*.css';

// Vite's build-time glob (fake/parts.tsx lists src/window/ui/*.tsx without loading them): the keys, not
// the modules, are what the parts page reads.
interface ImportMeta {
  glob(pattern: string): Record<string, unknown>;
}
