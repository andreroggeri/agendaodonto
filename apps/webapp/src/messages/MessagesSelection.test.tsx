import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse, type PathParams } from 'msw'
import { beforeEach, describe, expect, it } from 'vitest'
import type { ChatMessage, Conversation } from '../api/generated/model'
import { mockScreen, renderApp } from '../test/render'
import { server } from '../test/server'

const conversation = (id: number, name: string, extra: Partial<Conversation> = {}): Conversation => ({
  id,
  remote_jid: `551190000000${id}@s.whatsapp.net`,
  phone: `+551190000000${id}`,
  push_name: name,
  muted: false,
  awaiting_reply: true,
  last_message_at: '2026-05-10T10:00:00Z',
  last_message: null,
  patients: [],
  active_suggestion: null,
  ...extra,
})

const ANA = conversation(1, 'Ana Exemplo')
const BRUNO = conversation(2, 'Bruno Exemplo')

function serve(list: (query: URLSearchParams) => Conversation[], byId: Record<number, Conversation> = {}) {
  server.use(
    http.get<PathParams, never, Conversation[]>('/api/conversations/', ({ request }) =>
      HttpResponse.json(list(new URL(request.url).searchParams)),
    ),
    http.get<{ id: string }, never, Conversation>('/api/conversations/:id/', ({ params }) => {
      const found = byId[Number(params.id)]
      return found ? HttpResponse.json(found) : new HttpResponse(null, { status: 404 })
    }),
    http.get<PathParams, never, ChatMessage[]>('/api/conversations/:id/messages/', () => HttpResponse.json([])),
  )
}

describe('Mensagens thread selection', () => {
  beforeEach(() => mockScreen('laptop'))

  it('opens a deep-linked muted conversation that the list filter hides', async () => {
    const muted = conversation(42, 'Carla Exemplo', { muted: true })
    serve(() => [ANA], { 42: muted })
    renderApp('/mensagens?conversationId=42')

    expect(await screen.findByRole('heading', { name: 'Carla Exemplo' })).toBeInTheDocument()
  })

  it('keeps the automatically opened conversation when the list reorders', async () => {
    serve((q) => (q.get('search') ? [BRUNO, ANA] : [ANA, BRUNO]))
    renderApp('/mensagens')

    expect(await screen.findByRole('heading', { name: 'Ana Exemplo' })).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('Buscar conversas'), 'exemplo')
    const list = screen.getByRole('complementary', { name: 'Conversas' })
    await waitFor(() => expect(within(list).getAllByRole('button')[0]).toHaveTextContent('Bruno Exemplo'))

    expect(screen.getByRole('heading', { name: 'Ana Exemplo' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Bruno Exemplo' })).not.toBeInTheDocument()
  })

  it('opens a deep-linked conversation even when the list fails', async () => {
    serve(() => [], { 42: conversation(42, 'Carla Exemplo') })
    server.use(http.get('/api/conversations/', () => new HttpResponse(null, { status: 400 })))
    renderApp('/mensagens?conversationId=42')

    expect(await screen.findByRole('heading', { name: 'Carla Exemplo' })).toBeInTheDocument()
  })

  it.each(['laptop', 'phone'] as const)('shows when a deep-linked conversation fails to load (%s)', async (size) => {
    mockScreen(size)
    serve(() => [ANA])
    renderApp('/mensagens?conversationId=42')

    expect(await screen.findByText('Não foi possível carregar a conversa.')).toHaveAttribute('role', 'alert')
  })
})
