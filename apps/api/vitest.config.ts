import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    name: 'api',
    include: ['test/**/*.test.ts'],
    // mongodb-memory-server descarga mongod la primera vez
    hookTimeout: 120_000,
    testTimeout: 30_000,
  },
});
