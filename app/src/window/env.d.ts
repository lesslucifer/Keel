// Vite turns a CSS import into the page's stylesheet; the type checker only needs to know it exists.
declare module '*.css';

// E-RUNFIX.W6: vite.renderer.config.ts writes the build id in at build time (src/window/build.ts reads it).
declare const __KEEL_BUILD__: string;
