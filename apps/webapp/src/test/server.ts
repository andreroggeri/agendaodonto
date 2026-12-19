import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import type { ConversationSummary, Me, WhatsAppStatus } from '../api/generated/model'

// One MSW server for every test. Requests leave through the real fetcher and are answered here.
// Tests add handlers with `server.use(http.get('/api/...', () => HttpResponse.json(...)))`;
// they are dropped after each test. A request with no handler fails the test (see setup.ts).
//
// The defaults: the app shell asks for the WhatsApp status, awaiting-reply summary, and signed-in
// user on every screen. Connected means no banner; WhatsApp and banner tests override it.
export const server = setupServer(
  http.get('/api/me/', () =>
    HttpResponse.json<Me>({ email: 'dentist@example.com', name: '', ai_scheduling_enabled: false }),
  ),
  http.get('/api/whatsapp/status/', () =>
    HttpResponse.json<WhatsAppStatus>({ state: 'connected', phone: '5511912345678' }),
  ),
  http.get('/api/conversations/summary/', () => HttpResponse.json<ConversationSummary>({ awaiting_reply_count: 0 })),
)
