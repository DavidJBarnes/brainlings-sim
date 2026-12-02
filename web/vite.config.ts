/// <reference types="vitest/config" />
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  resolve: { alias: { '@sim': fileURLToPath(new URL('../sim/pkg/brainlings_sim.js', import.meta.url)) } },
  // The Rust server (`docker compose up`, or cargo run) answers /api.
  server: { fs: { allow: ['..'] }, proxy: { '/api': 'http://localhost:8080' } },
  worker: { format: 'es' },
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      exclude: [
        'src/**/*.test.{ts,tsx}',
        'src/test/**',
        'src/main.tsx',
        'src/sim/worker.ts',
        'src/vite-env.d.ts',
      ],
      reporter: ['text-summary', 'text'],
      thresholds: { lines: 100 },
    },
  },
});
