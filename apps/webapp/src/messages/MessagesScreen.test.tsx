import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse, type PathParams } from 'msw'
import { beforeEach, describe, expect, it } from 'vitest'
import type {
  ChatMessage,
  Conversation,
  ConversationPatient,
  PatchedConversationUpdateRequest,
  ReplyError,
  SendMessageRequest,
} from '../api/generated/model'
import { mockScreen, renderApp } from '../test/render'
import { server } from '../test/server'

const makePatient = (id: number, name: string, extra: Partial<ConversationPatient> = {}): ConversationPatient => ({
  id,
  name,
  phone: '+5511912345678',
  sex: 'F',
  dental_plan_name: null,
  next_appointment: null,
  recent_appointment: null,
  ...extra,
})

const makeConversation = (id: number, extra: Partial<Conversation> = {}): Conversation => ({
  id,
  remote_jid: `551190000000${id}@s.whatsapp.net`,
  phone: `+551190000000${id}`,
  push_name: `Contato ${id}`,
  muted: false,
  awaiting_reply: true,
  active_suggestion: null,
  last_message_at: '2026-05-10T10:00:00Z',
  last_message: null,
  patients: [],
  ...extra,
})

const makeMessage = (id: number, extra: Partial<ChatMessage> = {}): ChatMessage => ({
  id,
  external_id: `ext-${id}`,
  from_me: false,
  type: 'conversation',
  text: '',
  transcript: '',
  transcript_status: 'done',
  source: 'live',
  is_reminder: false,
  timestamp: '2026-05-10T10:00:00Z',
  ...extra,
})

function matchesConversation(c: Conversation, query: URLSearchParams) {
  // Mirrors the API: every inbox filter but `muted` hides muted Conversations; a bare Patient lookup keeps them.
  const filter = query.get('filter')
  const patientId = query.get('patient_id')
  if (filter === 'muted' ? !c.muted : c.muted && (filter || !patientId)) return false
  if (filter === 'awaiting_reply' && !c.awaiting_reply) return false
  if (patientId && !c.patients.some((p) => String(p.id) === patientId)) return false
  const search = (query.get('search') ?? '').toLowerCase()
  if (!search) return true
  return (
    c.patients.some((p) => p.name.toLowerCase().includes(search)) ||
    c.push_name.toLowerCase().includes(search) ||
    c.phone.includes(search)
  )
}

function serveInbox(initial: Conversation[], initialMessages: Record<number, ChatMessage[]> = {}) {
  let conversations = [...initial]
  const messagesByConv: Record<number, ChatMessage[]> = Object.fromEntries(
    Object.entries(initialMessages).map(([k, v]) => [Number(k), [...v]]),
  )
  let nextMsgId = 500
  const received = {
    listQueries: [] as URLSearchParams[],
    patches: [] as { id: number; body: PatchedConversationUpdateRequest }[],
    replies: [] as { id: number; body: SendMessageRequest }[],
    retries: [] as { id: number; messageId: string }[],
  }

  server.use(
    http.get<PathParams, never, Conversation[]>('/api/conversations/', ({ request }) => {
      const query = new URL(request.url).searchParams
      received.listQueries.push(query)
      return HttpResponse.json(conversations.filter((c) => matchesConversation(c, query)))
    }),
    http.get<{ id: string }, never, Conversation>('/api/conversations/:id/', ({ params }) => {
      const id = Number(params.id)
      return HttpResponse.json(conversations.find((c) => c.id === id) ?? makeConversation(id))
    }),
    http.get<{ id: string }, never, ChatMessage[]>('/api/conversations/:id/messages/', ({ params }) =>
      HttpResponse.json(messagesByConv[Number(params.id)] ?? []),
    ),
    http.patch<{ id: string }, PatchedConversationUpdateRequest, Conversation>(
      '/api/conversations/:id/',
      async ({ params, request }) => {
        const id = Number(params.id)
        const body = await request.json()
        received.patches.push({ id, body })
        const current = conversations.find((c) => c.id === id) ?? makeConversation(id)
        const updated: Conversation = { ...current, muted: body.muted ?? current.muted }
        conversations = conversations.map((c) => (c.id === id ? updated : c))
        return HttpResponse.json(updated)
      },
    ),
    http.post<{ id: string }, SendMessageRequest, ChatMessage>(
      '/api/conversations/:id/messages/',
      async ({ params, request }) => {
        const id = Number(params.id)
        const body = await request.json()
        received.replies.push({ id, body })
        const created = makeMessage(nextMsgId++, { from_me: true, text: body.text })
        messagesByConv[id] = [...(messagesByConv[id] ?? []), created]
        return HttpResponse.json(created, { status: 201 })
      },
    ),
    http.post<{ id: string; messageId: string }, never, ChatMessage>(
      '/api/conversations/:id/messages/:messageId/transcribe/',
      ({ params }) => {
        const id = Number(params.id)
        received.retries.push({ id, messageId: params.messageId })
        const existing = (messagesByConv[id] ?? []).find((m) => String(m.id) === params.messageId)
        return HttpResponse.json({
          ...(existing ?? makeMessage(Number(params.messageId))),
          transcript_status: 'pending',
        })
      },
    ),
  )
  return received
}

describe('MessagesScreen', () => {
  beforeEach(() => mockScreen('laptop'))

  it('filters conversations and dispatches debounced search queries', async () => {
    const received = serveInbox([
      makeConversation(1, { patients: [makePatient(1, 'Ana Exemplo')], awaiting_reply: true, muted: false }),
      makeConversation(2, { patients: [makePatient(2, 'Bruno Exemplo')], awaiting_reply: false, muted: false }),
      makeConversation(3, { patients: [makePatient(3, 'Carla Exemplo')], awaiting_reply: false, muted: true }),
    ])
    renderApp('/mensagens')

    const list = await screen.findByRole('complementary', { name: 'Conversas' })
    expect(await within(list).findByText('Ana Exemplo')).toBeInTheDocument()
    expect(within(list).queryByText('Bruno Exemplo')).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('radio', { name: 'Todas' }))
    expect(await within(list).findByText('Bruno Exemplo')).toBeInTheDocument()
    expect(within(list).queryByText('Carla Exemplo')).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('radio', { name: 'Silenciadas' }))
    await waitFor(() => {
      expect(within(list).queryByText('Ana Exemplo')).not.toBeInTheDocument()
      expect(within(list).getByText('Carla Exemplo')).toBeInTheDocument()
    })

    await userEvent.click(screen.getByRole('radio', { name: 'Todas' }))
    await within(list).findByText('Bruno Exemplo')
    await userEvent.type(screen.getByLabelText('Buscar conversas'), 'bruno')

    await waitFor(() => {
      expect(within(list).queryByText('Ana Exemplo')).not.toBeInTheDocument()
      expect(within(list).getByText('Bruno Exemplo')).toBeInTheDocument()
    })
    expect(received.listQueries.map((q) => [q.get('filter'), q.get('search') ?? ''])).toEqual([
      ['awaiting_reply', ''],
      ['all', ''],
      ['muted', ''],
      ['all', ''],
      ['all', 'bruno'],
    ])
  })

  it('shows shared-phone Patients with Dental plans and Appointment context', async () => {
    serveInbox([
      makeConversation(1, {
        patients: [
          makePatient(1, 'Ana Exemplo', {
            dental_plan_name: 'Plano Alfa',
            next_appointment: { id: 10, start: '2026-05-20T14:30:00', duration: 30, status: 'confirmed' },
          }),
          makePatient(2, 'Bruno Exemplo', {
            dental_plan_name: null,
            recent_appointment: { id: 11, start: '2026-05-01T09:00:00', duration: 30, status: 'no_show' },
          }),
        ],
      }),
    ])
    renderApp('/mensagens')

    expect(await screen.findByRole('heading', { name: 'Ana Exemplo, Bruno Exemplo' })).toBeInTheDocument()
    const strip = screen.getByLabelText('Pacientes vinculados')
    for (const text of [
      'Ana Exemplo',
      'Plano Alfa',
      'Próxima: 20/05 às 14:30',
      'Confirmada',
      'Bruno Exemplo',
      'Particular',
      'Última: 01/05 às 09:00',
      'Faltou',
    ]) {
      expect(within(strip).getByText(text)).toBeInTheDocument()
    }
  })

  it('renders voice-note states, retries failed live audio, and shows media placeholders and reminder tag', async () => {
    const received = serveInbox([makeConversation(1, { patients: [makePatient(1, 'Ana Exemplo')] })], {
      1: [
        makeMessage(11, {
          type: 'audioMessage',
          transcript: 'Preciso remarcar para sexta.',
          transcript_status: 'done',
        }),
        makeMessage(12, { type: 'audioMessage', transcript: '', transcript_status: 'pending' }),
        makeMessage(13, { type: 'audioMessage', transcript: '', transcript_status: 'failed', source: 'live' }),
        makeMessage(14, { type: 'imageMessage', text: '' }),
        makeMessage(15, { type: 'documentMessage', text: '' }),
        makeMessage(16, { from_me: true, text: 'Lembrete da consulta amanhã.', is_reminder: true }),
      ],
    })
    renderApp('/mensagens')

    expect(await screen.findByText('Áudio transcrito')).toBeInTheDocument()
    for (const text of [
      'Preciso remarcar para sexta.',
      '🎵 Transcrevendo áudio…',
      '🎵 Áudio — ouvir no WhatsApp',
      '📷 Imagem — ver no WhatsApp',
      '📄 Documento — ver no WhatsApp',
      'Lembrete automático',
    ]) {
      expect(screen.getByText(text)).toBeInTheDocument()
    }

    await userEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }))
    await waitFor(() => expect(received.retries).toEqual([{ id: 1, messageId: '13' }]))
  })

  it('mutes a conversation and shows an alert on failure', async () => {
    const received = serveInbox([makeConversation(1, { patients: [makePatient(1, 'Ana Exemplo')], muted: false })])
    renderApp('/mensagens')

    await userEvent.click(await screen.findByRole('button', { name: 'Silenciar' }))
    await waitFor(() => expect(received.patches).toEqual([{ id: 1, body: { muted: true } }]))

    server.use(http.patch('/api/conversations/:id/', () => HttpResponse.json({ detail: 'Erro' }, { status: 500 })))
    await userEvent.click(screen.getByRole('radio', { name: 'Silenciadas' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Reativar' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Não foi possível atualizar a conversa. Tente novamente.',
    )
  })

  it('sends replies via Enviar and Enter, clearing the draft, and shows backend error detail', async () => {
    const received = serveInbox([makeConversation(1, { patients: [makePatient(1, 'Ana Exemplo')] })], { 1: [] })
    renderApp('/mensagens')

    const input = await screen.findByLabelText('Escreva uma resposta')
    await userEvent.type(input, 'Confirmado para amanhã.')
    await userEvent.click(screen.getByRole('button', { name: 'Enviar' }))

    await waitFor(() => expect(received.replies).toEqual([{ id: 1, body: { text: 'Confirmado para amanhã.' } }]))
    await waitFor(() => expect(input).toHaveValue(''))
    expect(await screen.findByText('Confirmado para amanhã.')).toBeInTheDocument()

    await userEvent.type(input, 'Até lá!{Enter}')
    await waitFor(() => expect(received.replies).toHaveLength(2))
    expect(received.replies[1]).toEqual({ id: 1, body: { text: 'Até lá!' } })
    await waitFor(() => expect(input).toHaveValue(''))

    const timeout: ReplyError = { code: 'messaging_timeout', detail: 'O WhatsApp demorou para responder.' }
    server.use(http.post('/api/conversations/:id/messages/', () => HttpResponse.json(timeout, { status: 504 })))

    await userEvent.type(input, 'Tente de novo')
    await userEvent.click(screen.getByRole('button', { name: 'Enviar' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(timeout.detail)
    expect(input).toHaveValue('Tente de novo')
  })

  it('selects the matching conversation, even a muted one, when opened with patientId deep-link', async () => {
    const received = serveInbox([
      makeConversation(1, { patients: [makePatient(10, 'Ana Exemplo')], awaiting_reply: false }),
      makeConversation(2, { patients: [makePatient(42, 'Bruno Exemplo')], awaiting_reply: false, muted: true }),
    ])
    renderApp('/mensagens?patientId=42')

    expect(await screen.findByRole('heading', { name: 'Bruno Exemplo' })).toBeInTheDocument()
    expect(received.listQueries[0]?.has('filter')).toBe(false)
    expect(received.listQueries[0]?.get('patient_id')).toBe('42')
  })
})
