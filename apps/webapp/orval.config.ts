import { defineConfig } from 'orval'

export default defineConfig({
  api: {
    input: './openapi.yml',
    output: {
      target: './src/api/generated/endpoints.ts',
      schemas: './src/api/generated/model',
      client: 'react-query',
      httpClient: 'fetch',
      mode: 'split',
      clean: true,
      override: {
        fetch: { includeHttpResponseReturnType: false },
        mutator: { path: './src/api/fetcher.ts', name: 'apiFetch' },
      },
    },
  },
})
