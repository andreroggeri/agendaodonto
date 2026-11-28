import { MantineProvider } from '@mantine/core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider } from '@tanstack/react-router'
import { useState } from 'react'
import type { createAppRouter } from './router'
import { cssVariablesResolver, theme } from './theme'

export function App({ router }: { router: ReturnType<typeof createAppRouter> }) {
  const [queryClient] = useState(() => new QueryClient())
  return (
    <MantineProvider theme={theme} cssVariablesResolver={cssVariablesResolver} forceColorScheme="light">
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </MantineProvider>
  )
}
