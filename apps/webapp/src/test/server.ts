import { setupServer } from 'msw/node'

// One MSW server for every test. Requests leave through the real fetcher and are answered here.
// Tests add handlers with `server.use(http.get('/api/...', () => HttpResponse.json(...)))`;
// they are dropped after each test. A request with no handler fails the test (see setup.ts).
export const server = setupServer()
