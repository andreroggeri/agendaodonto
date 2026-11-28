import { MantineProvider } from '@mantine/core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider } from '@tanstack/react-router'
import { useState } from 'react'
import { ApiError } from './api/fetcher'
import type { createAppRouter } from './router'
import { cssVariablesResolver, theme } from './theme'

export function App({ router }: { router: ReturnType<typeof createAppRouter> }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          // A 4xx will not fix itself; retry only network and server errors.
          queries: { retry: (failures, error) => !(error instanceof ApiError && error.status < 500) && failures < 2 },
        },
      }),
  )
  return (
    <MantineProvider theme={theme} cssVariablesResolver={cssVariablesResolver} forceColorScheme="light">
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </MantineProvider>
  )
}
