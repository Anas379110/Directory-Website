import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['lib/**/*.test.ts', 'tests/**/*.test.{ts,tsx}'],
    exclude: ['directory/**', 'node_modules/**', '.next/**', 'tests/**/*.spec.ts'],
    testTimeout: 15_000,
    hookTimeout: 30_000,
  },
});
