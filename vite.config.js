import { defineConfig } from 'vite';
import { cspPlugin } from './scripts/csp-plugin.mjs';

export default defineConfig({
  // Relative asset paths, so the build also works under a sub-path such as /ThreeJs/.
  base: './',
  plugins: [cspPlugin()],
  test: {
    // Cold jsdom/three imports can take several seconds on synced (OneDrive) folders
    // and slow CI runners; generous limits stop the first test of a file timing out.
    testTimeout: 20000,
    hookTimeout: 30000
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 600,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/three/examples/jsm')) {
            return 'three-addons';
          }
          if (id.includes('node_modules/three')) {
            return 'three-core';
          }
        }
      }
    }
  }
});
