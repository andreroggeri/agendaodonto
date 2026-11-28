import { vi } from 'vitest'

// Component tests mock the API at the fetch layer: the real generated hooks and apiFetch run,
// and only `fetch` is replaced. Routes look like 'GET /api/dental-plans/' or
// 'PATCH /api/dental-plans/:id/'; a handler gets the JSON body, the path params and the query
// string and returns [status, body].
export type Handler = (request: { body: unknown; params: string[]; query: URLSearchParams }) => [number, unknown?]

export type ApiCall = { method: string; path: string; body: unknown }

export function fakeApi(routes: Record<string, Handler>) {
  const calls: ApiCall[] = []
  const table = Object.entries(routes).map(([key, handler]) => {
    const [method, path] = key.split(' ')
    return { method, pattern: new RegExp(`^${path.replace(/:\w+/g, '([^/]+)')}$`), handler }
  })

  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const method = init.method ?? 'GET'
      const { pathname: path, searchParams: query } = new URL(url, 'http://localhost')
      const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined
      calls.push({ method, path, body })
      for (const route of table) {
        const match = route.method === method && path.match(route.pattern)
        if (!match) continue
        const [status, data] = route.handler({ body, params: match.slice(1), query })
        return new Response(data === undefined ? null : JSON.stringify(data), {
          status,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      throw new Error(`fakeApi: no route for ${method} ${path}`)
    }),
  )
  return calls
}
