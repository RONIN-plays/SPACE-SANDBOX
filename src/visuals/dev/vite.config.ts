import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

// Separate cache and no HMR, so this viewer never disturbs (or is reloaded by) the app's server.
export default defineConfig({
  root: fileURLToPath(new URL('../../..', import.meta.url)),
  cacheDir: 'node_modules/.vite-visuals',
  resolve: { alias: { '@': fileURLToPath(new URL('../..', import.meta.url)) } },
  server: { port: 5182, strictPort: true, hmr: false },
});
