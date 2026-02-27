import { defineConfig } from 'vite';

export default defineConfig({
  base: '/vasaloppet-start-orakel/',
  server: {
    headers: {
      // Required for SharedArrayBuffer
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
    },
  },
  build: {
    target: 'es2020',
  },
  // Ensure worker files are bundled correctly
  worker: {
    format: 'es',
  },
});
