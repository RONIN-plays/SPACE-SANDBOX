import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
export default defineConfig({
  root: fileURLToPath(new URL('../../..', import.meta.url)),
  cacheDir: 'node_modules/.vite-engine',
  plugins: [react()],
  server: { port: 5181, strictPort: true, hmr: false },
  resolve: { alias: { '@': fileURLToPath(new URL('../..', import.meta.url)) } },
});
