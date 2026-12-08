import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    // Starts MongoDB, seeds it, builds the client and starts the API (see globalSetup.ts).
    globalSetup: ['globalSetup.ts'],
    // Fails a test whose pages broke the app's Content Security Policy.
    setupFiles: ['setup.ts'],
    // Files share one database and server, so don't run them in parallel.
    fileParallelism: false,
    hookTimeout: 180_000,
    testTimeout: 60_000,
  },
});
