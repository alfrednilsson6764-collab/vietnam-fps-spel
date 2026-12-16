import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    sourcemap: false,
    // Rapier and Recast ship their WebAssembly inlined as base64, so these vendor chunks are large by nature.
    chunkSizeWarningLimit: 4500,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'rapier', test: /node_modules[\\/]@dimforge/ },
            { name: 'recast', test: /node_modules[\\/](@recast-navigation|recast-navigation)/ },
            { name: 'three', test: /node_modules[\\/](three|postprocessing|n8ao)/ },
          ],
        },
      },
    },
  },
  // The navigation worker loads Recast with a dynamic import, which needs ES module workers.
  worker: {
    format: 'es',
  },
  server: {
    host: true,
  },
});
