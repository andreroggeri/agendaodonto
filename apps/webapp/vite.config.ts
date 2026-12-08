/// <reference types="vitest/config" />
import { tanstackRouter } from '@tanstack/router-plugin/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { coverageConfigDefaults } from 'vitest/config'

// The Django dev server (docker compose or `manage.py runserver`).
const apiTarget = process.env.API_PROXY_TARGET ?? 'http://localhost:8000'
// Stands in for tinyauth in dev. Any email works; the backend creates the user on first request.
const devRemoteEmail = process.env.DEV_REMOTE_EMAIL ?? 'dentist@example.com'
const devRemoteName = process.env.DEV_REMOTE_NAME ?? 'Dentista'

export default defineConfig({
  plugins: [tanstackRouter({ target: 'react', autoCodeSplitting: true }), react()],
  server: {
    proxy: {
      '/api': { target: apiTarget, changeOrigin: true, headers: { 'Remote-Email': devRemoteEmail, 'Remote-Name': devRemoteName } },
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    css: false,
    // Undo vi.stubGlobal (fetch, matchMedia, location) after every test.
    unstubGlobals: true,
    // The practice's timezone (-03:00), so tests see the same day boundaries as the Dentist.
    // CI runs in UTC, where local and UTC midnight are the same and such bugs would hide.
    env: { TZ: 'America/Sao_Paulo' },
    // Written only with --coverage (CI). lcov for code quality tools, json for coverage-final.json, text for the log.
    coverage: {
      provider: 'v8',
      reporter: ['lcov', 'json', 'text'],
      // All of src, so files no test loads still show as uncovered.
      include: ['src/**'],
      // Keep Vitest's defaults (test files etc.) and skip generated code and test helpers.
      exclude: [...coverageConfigDefaults.exclude, 'src/api/generated/**', 'src/routeTree.gen.ts', 'src/test/**'],
    },
  },
})
