import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    env: { LOG_LEVEL: 'error' },
    // Written only with --coverage (CI). lcov for code quality tools, json for coverage-final.json, text for the log.
    coverage: { provider: 'v8', reporter: ['lcov', 'json', 'text'] },
  },
});
