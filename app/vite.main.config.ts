import { defineConfig } from 'vite';
import { buildId } from './src/build/build-id.ts';

// https://vitejs.dev/config
// E-APPSIGN.W5: the build id (branch @ commit) the window's footer shows, fixed when Vite builds the main part.
export default defineConfig({
  define: { __KEEL_BUILD__: JSON.stringify(buildId(import.meta.dirname)) },
});
