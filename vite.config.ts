import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  server: {
    port: 5202,
    strictPort: true,
  },
  preview: {
    port: 5202,
    strictPort: true,
  },
  build: {
    target: 'es2022',
    sourcemap: false,
  },
  worker: {
    format: 'es',
  },
});
