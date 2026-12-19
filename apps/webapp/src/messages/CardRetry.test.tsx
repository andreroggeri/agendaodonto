import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse, type PathParams } from 'msw'
import { expect, it } from 'vitest'
import type {
  CardRead,
  CardReviewError,
  ChatMessage,
  Conversation,
  ConversationSummary,
  DentalPlan,
} from '../api/generated/model'
import { mockScreen, renderApp } from '../test/render'
import { server } from '../test/server'

const CONVERSATION: Conversation = {
  id: 1,
  remote_jid: '5511900000003@s.whatsapp.net',
  phone: '+5511900000003',
  push_name: 'Gabi Inventada',
  muted: false,
  awaiting_reply: true,
  last_message_at: '2026-05-10T10:00:00Z',
  last_message: null,
  patients: [],
  active_suggestion: null,
}

const PENDING: CardRead = {
  id: 8,
  status: 'pending',
  match_kind: 'name',
  patient: { id: 3, name: 'Heitor Fictício Alves', birth_date: null, dental_plan: null, card_number: '' },
  candidates: [],
  beneficiary_name: 'HEITOR FICTICIO ALVES',
  sex_guess: 'M',
  plan_name: 'Plano Teste',
  dental_plan: { id: 2, name: 'Plano Teste' },
  plan_text_read: 'PLANO TESTE',
  card_number: '0098765432101234',
  birth_date: '2010-02-01',
  expiry: null,
  photo_available: true,
  save_blocked_reason: null,
  auto_saved: false,
  expired: false,
  unreadable: [],
  retrying: false,
  retry_available: false,
}

const FAILED: CardRead = { ...PENDING, status: 'failed', retry_available: true }

const image = (card_read: CardRead | null): ChatMessage => ({
  id: 31,
  external_id: 'ext-31',
  from_me: false,
  type: 'imageMessage',
  text: '',
  transcript: '',
  transcript_status: '',
  source: 'live',
  is_reminder: false,
  timestamp: '2026-05-10T10:00:00Z',
  card_read,
})

const LAYOUTS = ['laptop', 'phone'] as const
type Layout = (typeof LAYOUTS)[number]

// The thread answers with whatever the last action left, and the badge counts a pending read, as the API would.
function serveThread(initial: CardRead | null, kind: Layout, conversation = CONVERSATION) {
  let current = initial
  // Set while a retried read is running: the thread's refetch waits until the test finishes the read.
  let reading: Promise<void> | null = null
  let finish = () => {}
  const requests: string[] = []
  const summary = () => (current?.status === 'pending' ? 1 : 0)
  server.use(
    // Before the :id route, which would match "summary" too.
    http.get<PathParams, never, ConversationSummary>('/api/conversations/summary/', () =>
      HttpResponse.json({ awaiting_reply_count: summary() }),
    ),
    http.get<PathParams, never, Conversation[]>('/api/conversations/', () => HttpResponse.json([conversation])),
    http.get<PathParams, never, Conversation>('/api/conversations/:id/', () => HttpResponse.json(conversation)),
    http.get<PathParams, never, ChatMessage[]>('/api/conversations/:id/messages/', async () => {
      if (reading) await reading
      return HttpResponse.json([image(current)])
    }),
    http.get<PathParams, never, DentalPlan[]>('/api/dental-plans/', () =>
      HttpResponse.json([{ id: 2, name: 'Plano Teste' }]),
    ),
    http.post<PathParams, never, CardRead>('/api/card-reads/:id/retry/', ({ request }) => {
      requests.push(new URL(request.url).pathname)
      current = { ...FAILED, retrying: true, retry_available: false }
      reading = new Promise((resolve) => (finish = resolve))
      return HttpResponse.json(current, { status: 202 })
    }),
    http.post<PathParams, never, CardRead>('/api/card-reads/:id/save/', ({ request }) => {
      requests.push(new URL(request.url).pathname)
      current = { ...PENDING, status: 'saved' }
      return HttpResponse.json(current)
    }),
  )
  mockScreen(kind)
  renderApp('/mensagens?conversationId=1')
  return {
    requests,
    // The background read finishes: the waiting refetch of the thread brings the review card.
    finishRead: () => {
      current = PENDING
      reading = null
      finish()
    },
  }
}

it.each(LAYOUTS)('a failed read says so and offers Tentar novamente (%s)', async (kind) => {
  serveThread(FAILED, kind)
  expect(await screen.findByText('Não foi possível ler a carteirinha')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Tentar novamente' })).toBeEnabled()
  expect(screen.queryByText(/Imagem — ver no WhatsApp/)).not.toBeInTheDocument()
})

it.each(LAYOUTS)('Tentar novamente shows the reading state, then the review card (%s)', async (kind) => {
  const { requests, finishRead } = serveThread(FAILED, kind)
  await userEvent.click(await screen.findByRole('button', { name: 'Tentar novamente' }))
  expect(await screen.findByText('Lendo a carteirinha…')).toBeInTheDocument()
  expect(requests).toEqual(['/api/card-reads/8/retry/'])
  expect(screen.queryByRole('button', { name: 'Tentar novamente' })).not.toBeInTheDocument()

  finishRead()
  const card = await screen.findByRole('region', { name: 'Carteirinha detectada' })
  expect(card).toHaveTextContent('Heitor Fictício Alves')
})

it.each(LAYOUTS)('shows the error detail when the retry is refused (%s)', async (kind) => {
  serveThread(FAILED, kind)
  server.use(
    http.post<PathParams, never, CardReviewError>('/api/card-reads/:id/retry/', () =>
      HttpResponse.json({ code: 'photo_expired', detail: 'A foto da carteirinha expirou.' }, { status: 409 }),
    ),
  )
  await userEvent.click(await screen.findByRole('button', { name: 'Tentar novamente' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('A foto da carteirinha expirou.')
})

it.each(LAYOUTS)('keeps the image placeholder when the photo expired (%s)', async (kind) => {
  serveThread({ ...FAILED, retry_available: false }, kind)
  expect(await screen.findByText('📷 Imagem — ver no WhatsApp')).toBeInTheDocument()
  expect(screen.queryByText('Não foi possível ler a carteirinha')).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Tentar novamente' })).not.toBeInTheDocument()
})

it.each(LAYOUTS)('offers no retry in a muted chat (%s)', async (kind) => {
  serveThread(FAILED, kind, { ...CONVERSATION, muted: true })
  expect(await screen.findByText('📷 Imagem — ver no WhatsApp')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Tentar novamente' })).not.toBeInTheDocument()
})

// AI off: the image never gets a card read.
it.each(LAYOUTS)('shows only the placeholder for an image with no card read (%s)', async (kind) => {
  serveThread(null, kind)
  expect(await screen.findByText('📷 Imagem — ver no WhatsApp')).toBeInTheDocument()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Tentar novamente' })).not.toBeInTheDocument()
})

it.each(LAYOUTS)('the Mensagens badge drops once the read is saved (%s)', async (kind) => {
  serveThread(PENDING, kind)
  expect(await screen.findByLabelText('1 aguardando resposta')).toBeInTheDocument()
  const card = await screen.findByRole('region', { name: 'Carteirinha detectada' })
  await userEvent.click(within(card).getByRole('button', { name: 'Salvar' }))
  await waitFor(() => expect(screen.queryByLabelText('1 aguardando resposta')).not.toBeInTheDocument())
})
