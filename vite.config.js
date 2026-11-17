import { defineConfig } from 'vitest/config';

// The offline service worker (vite-plugin-pwa) is wired up in step 5 with the wizard UI.
export default defineConfig({
  test: {
    include: ['test/**/*.test.js'],
    environment: 'node',
  },
});
