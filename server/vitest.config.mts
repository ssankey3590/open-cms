import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Resolve @opencms/shared to its TypeScript source, as in dev and typecheck.
  resolve: { conditions: ['source'] },
  ssr: { resolve: { conditions: ['source'] } },
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    // Starts one in-memory MongoDB replica set (transactions need one) for the run;
    // test/setup.ts gives each test file its own database on it.
    globalSetup: ['test/globalSetup.ts'],
    setupFiles: ['test/setup.ts'],
    env: {
      NODE_ENV: 'test',
      JWT_SECRET: 'test-jwt-secret',
    },
    // The first run downloads a mongod binary (cached in ~/.cache/mongodb-binaries).
    hookTimeout: 120_000,
    // Tests go through the API against a real database, often 15 to 30 requests each with
    // their setup: about a second or two here, but on a busy shared CI runner (every file
    // running at once) one now and then took past Vitest's default 5 s.
    testTimeout: 20_000,
    clearMocks: true,
  },
});
