// Care Console 2.0 (next). Served under /care/next/ by the care-console-next container.
// The API is care-bff at /care/api/ (same origin, same session cookie with path /care).
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// The dev server sends /care/api to care-bff: the dev run with fakes (npm run dev in care-bff, port 17106)
// or the gateway of an environment, for example CARE_API_TARGET=http://localhost:18080.
const target = process.env.CARE_API_TARGET || 'http://localhost:17106';

export default defineConfig({
  base: '/care/next/',
  plugins: [react()],
  server: {
    port: 17108,
    strictPort: true,
    proxy: { '/care/api': { target, changeOrigin: false } },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    assetsDir: 'assets',
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['src/test/setup.ts'],
    css: { modules: { classNameStrategy: 'non-scoped' } },
    restoreMocks: true,
  },
});
