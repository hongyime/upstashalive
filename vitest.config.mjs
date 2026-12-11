import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      'node:test': fileURLToPath(new URL('./mutation/node-test-shim.ts', import.meta.url)),
    },
  },
  test: {
    include: [
      'tests/worker.test.mjs',
      'tests/contract.test.mjs',
      'tests/snapshot.test.mjs',
      'tests/property.test.mjs',
      'tests/scheduled.test.mjs',
      'tests/discovery.test.mjs',
      'mutation/**/*.vitest.ts',
    ],
    environment: 'node',
    restoreMocks: true,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      reporter: [],
    },
  },
});
