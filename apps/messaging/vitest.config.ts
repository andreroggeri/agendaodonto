import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    env: { LOG_LEVEL: 'error' },
    // Written only with --coverage (CI). lcov for code quality tools, json for coverage-final.json, text for the log.
    // include: all of src, so files no test loads still show as uncovered. Tests live in test/, outside it.
    coverage: {
      provider: 'v8',
      reporter: ['lcov', 'json', 'text'],
      include: ['src/**'],
      exclude: ['src/generated/**'],
    },
  },
});
