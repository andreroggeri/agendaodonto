import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { beforeEach, describe, expect, it } from 'vitest'
import type {
  ChatMessage,
  Conversation,
  ConversationPatient,
  Me,
  SendMessageRequest,
  SendSuggestionRequest,
  SuggestedReplyAction,
} from '../api/generated/model'
import { mockScreen, renderApp } from '../test/render'
import { server } from '../test/server'

const DRAFT = 'Posso agendar quinta às 15h.'
const book: SuggestedReplyAction = {
  type: 'book',
  duration: 30,
  patient_id: 7,
  new_patient: null,
  appointment_id: null,
  start: '2027-01-14T15:00:00-03:00',
  offered_times: [],
  needs_patient: false,
  blocked_reason: '',
  times_unverified: false,
  outcome: '',
  appointment: null,
}

const sent: ChatMessage = {
  id: 900,
  external_id: 'ext-900',
  from_me: true,
  type: 'conversation',
  text: DRAFT,
  transcript: '',
  transcript_status: 'done',
  source: 'live',
  is_reminder: false,
  timestamp: '2027-01-10T10:00:00Z',
  card_read: null,
}

// aiScheduling 'pending' never answers /api/me/; 'failed' answers 400.
function serveDraft(
  action: SuggestedReplyAction | null,
  aiScheduling: boolean | 'pending' | 'failed' = true,
  patients: ConversationPatient[] = [],
  // Answers the card's send instead of a 201; may change what the inbox shows next.
  reply?: (conversation: Conversation) => { response: Response; next?: Conversation },
) {
  let conversation: Conversation = {
    id: 1,
    remote_jid: '5511900000001@s.whatsapp.net',
    phone: '+5511900000001',
    push_name: 'Contato Exemplo',
    muted: false,
    awaiting_reply: true,
    active_suggestion: {
      id: 75,
      status: 'ready',
      draft_text: DRAFT,
      abstention_reason: '',
      category: 'appointment',
      confidence: 0.8,
      action,
    },
    last_message_at: '2027-01-10T10:00:00Z',
    last_message: null,
    patients,
  }
  const received = {
    sends: [] as unknown[],
    replies: [] as SendMessageRequest[],
  }
  server.use(
    http.get('/api/me/', () => {
      if (aiScheduling === 'pending') return new Promise<never>(() => {})
      if (aiScheduling === 'failed') return HttpResponse.json({}, { status: 400 })
      return HttpResponse.json<Me>({
        email: 'dentist@example.com',
        name: '',
        ai_scheduling_enabled: aiScheduling,
      })
    }),
    http.get('/api/conversations/', () => HttpResponse.json([conversation])),
    http.get('/api/conversations/:id/', () => HttpResponse.json(conversation)),
    http.get('/api/conversations/:id/messages/', () => HttpResponse.json([])),
    http.post('/api/conversations/:id/suggestions/:suggestionId/send/', async ({ request }) => {
      const body = await request.text()
      received.sends.push(body ? (JSON.parse(body) as SendSuggestionRequest) : undefined)
      if (!reply) return HttpResponse.json(sent, { status: 201 })
      const { response, next } = reply(conversation)
      conversation = next ?? conversation
      return response
    }),
    http.post('/api/conversations/:id/messages/', async ({ request }) => {
      received.replies.push((await request.json()) as SendMessageRequest)
      return HttpResponse.json(sent, { status: 201 })
    }),
  )
  renderApp('/mensagens?conversationId=1')
  return received
}

const findCard = async () => within(await screen.findByRole('region', { name: 'Sugestão de resposta' }))
const ACTION_KEYS = {
  type: 'book',
  duration: 30,
  patient_id: 7,
  new_patient: null,
  appointment_id: null,
}

const booked = (change: object) => ({ action: { ...ACTION_KEYS, start: book.start, offered_times: [], ...change } })
const replied = (change: object) => ({ text: `${DRAFT} Até lá!`, suggestion_id: 75, ...booked(change) })
const newPatient = (name: string) => replied({ patient_id: null, new_patient: name })
// A changed time or Patient waits for her to review the text in the composer.
const reviewAndSend = async (card: Awaited<ReturnType<typeof findCard>>) => {
  expect(card.getByText('A ação mudou. Revise o texto antes de enviar.')).toBeInTheDocument()
  expect(card.queryByRole('button', { name: 'Enviar sugestão' })).not.toBeInTheDocument()
  await userEvent.click(card.getByRole('button', { name: 'Revisar texto' }))
  await userEvent.type(screen.getByRole('textbox', { name: 'Escreva uma resposta' }), ' Até lá!{Enter}')
}

describe('Draft scheduling action', () => {
  beforeEach(() => mockScreen('laptop'))

  it('shows the action and sends it as proposed', async () => {
    const received = serveDraft(book)
    const card = await findCard()
    expect(await card.findByText('Agendar qui 14/01, 15:00')).toBeInTheDocument()
    await userEvent.click(card.getByRole('button', { name: 'Enviar sugestão' }))
    await waitFor(() =>
      expect(received.sends).toEqual([{ action: { ...ACTION_KEYS, start: book.start, offered_times: [] } }]),
    )
  })

  it('removes the action and sends the text alone on phone', async () => {
    mockScreen('phone')
    const received = serveDraft(book)
    const card = await findCard()
    await userEvent.click(await card.findByRole('button', { name: 'Remover ação' }))
    expect(card.queryByText('Agendar qui 14/01, 15:00')).not.toBeInTheDocument()
    await userEvent.click(card.getByRole('button', { name: 'Enviar sugestão' }))
    await waitFor(() => expect(received.sends).toEqual([{ action: null }]))
  })

  it('holds Enviar while the time is blocked, until the action is removed', async () => {
    serveDraft({
      ...book,
      blocked_reason: 'Conflita com a consulta de Ana Exemplo às 15:00.',
    })
    const card = await findCard()
    expect(await card.findByText(/Conflita com a consulta de Ana Exemplo às 15:00\. Remova a ação/)).toBeInTheDocument()
    expect(card.getByRole('button', { name: 'Enviar sugestão' })).toBeDisabled()
    await userEvent.click(card.getByRole('button', { name: 'Remover ação' }))
    expect(card.getByRole('button', { name: 'Enviar sugestão' })).toBeEnabled()
  })

  it('warns about unverified offered times', async () => {
    serveDraft({
      ...book,
      type: 'offer_times',
      start: null,
      offered_times: ['2027-01-14T15:00:00-03:00', '2027-01-15T10:00:00-03:00'],
      times_unverified: true,
    })
    const card = await findCard()
    expect(await card.findByText('Oferecer horários: qui 14/01 15:00, sex 15/01 10:00')).toBeInTheDocument()
    expect(card.getByText('Alguns horários não foram conferidos na agenda.')).toBeInTheDocument()
  })

  it('keeps the action when an edited Draft is sent from the composer', async () => {
    const received = serveDraft(book)
    const card = await findCard()
    await card.findByText('Agendar qui 14/01, 15:00')
    await userEvent.click(card.getByRole('button', { name: 'Editar' }))
    // Retimed after Editar, her untouched Draft text waits like the card's Enviar.
    await userEvent.clear(card.getByLabelText('Horário'))
    await userEvent.type(card.getByLabelText('Horário'), '16:30')
    expect(screen.getAllByText('A ação mudou. Revise o texto antes de enviar.')).toHaveLength(2)
    await userEvent.type(screen.getByRole('textbox', { name: 'Escreva uma resposta' }), '{Enter}')
    expect(screen.getByRole('button', { name: 'Enviar' })).toBeDisabled()
    await userEvent.type(screen.getByRole('textbox', { name: 'Escreva uma resposta' }), ' Até lá!{Enter}')
    await waitFor(() =>
      expect(received.replies).toEqual([
        {
          text: `${DRAFT} Até lá!`,
          suggestion_id: 75,
          action: { ...ACTION_KEYS, start: '2027-01-14T16:30:00-03:00', offered_times: [] },
        },
      ]),
    )
  })

  it.each([book, { ...book, outcome: 'accepted' as const }])(
    'hides $outcome action, sends none when off',
    async (a) => {
      const received = serveDraft(a, false)
      const card = await findCard()
      await userEvent.click(await card.findByRole('button', { name: 'Enviar sugestão' }))
      await waitFor(() => expect(received.sends).toHaveLength(1))
      expect(card.queryByText(/Agendar|Agendado/)).not.toBeInTheDocument()
      expect(received.sends[0]).not.toHaveProperty('action')
    },
  )

  it('sends the edited time and duration, and lifts a clash once the time changes', async () => {
    const received = serveDraft({ ...book, blocked_reason: 'Conflito: 15:00 já ocupado.' })
    const card = await findCard()
    expect(await card.findByLabelText('Data')).toHaveValue('2027-01-14')
    expect(card.getByLabelText('Horário')).toHaveValue('15:00')
    expect(card.getByLabelText('Duração (min)')).toHaveValue('30')
    expect(card.getByRole('button', { name: 'Enviar sugestão' })).toBeDisabled()
    await userEvent.clear(card.getByLabelText('Horário'))
    await userEvent.type(card.getByLabelText('Horário'), '16:30')
    await userEvent.clear(card.getByLabelText('Duração (min)'))
    await userEvent.type(card.getByLabelText('Duração (min)'), '45')
    expect(card.getByText('Agendar qui 14/01, 16:30')).toBeInTheDocument()
    expect(card.queryByText(/Conflito/)).not.toBeInTheDocument()
    await reviewAndSend(card)
    await waitFor(() =>
      expect(received.replies).toEqual([replied({ duration: 45, start: '2027-01-14T16:30:00-03:00' })]),
    )
    expect(received.sends).toEqual([])
  })

  const patient = (id: number, name: string) =>
    ({ id, name, phone: '+5511900000001', sex: 'F', dental_plan_name: null }) as ConversationPatient
  const twoPatients = [patient(7, 'Ana Exemplo'), patient(8, 'Bia Exemplo')]

  it("holds Enviar until she picks one of the phone's Patients on phone", async () => {
    mockScreen('phone')
    const received = serveDraft({ ...book, patient_id: null, needs_patient: true }, true, twoPatients)
    const card = await findCard()
    const picker = await card.findByRole('combobox', { name: 'Paciente' })
    expect(picker).toHaveValue('')
    expect(card.getByText(/Paciente não identificado\./)).toBeInTheDocument()
    expect(card.getByRole('button', { name: 'Enviar sugestão' })).toBeDisabled()
    await userEvent.click(picker)
    await userEvent.click(await screen.findByRole('option', { name: 'Bia Exemplo' }))
    await reviewAndSend(card)
    await waitFor(() => expect(received.replies).toEqual([replied({ patient_id: 8 })]))
  })

  it('pre-selects the proposed Patient and switches to a new one named after the contact', async () => {
    const received = serveDraft(book, true, twoPatients)
    const card = await findCard()
    const picker = await card.findByRole('combobox', { name: 'Paciente' })
    expect(picker).toHaveValue('Ana Exemplo')
    expect(card.queryByLabelText('Nome do paciente novo')).not.toBeInTheDocument()
    await userEvent.click(picker)
    await userEvent.click(await screen.findByRole('option', { name: 'Paciente novo' }))
    expect(card.getByLabelText('Nome do paciente novo')).toHaveValue('Contato Exemplo')
    expect(card.getByLabelText('Telefone')).toHaveAttribute('readonly')
    await reviewAndSend(card)
    await waitFor(() => expect(received.replies).toEqual([newPatient('Contato Exemplo')]))
  })

  it('holds a new Patient name over 100 characters until she shortens it', async () => {
    const received = serveDraft({ ...book, patient_id: null, new_patient: 'Carla'.padEnd(101, 'x') })
    const card = await findCard()
    expect(await card.findByLabelText('Nome do paciente novo')).toHaveAttribute('maxlength', '100')
    expect(card.getByText(/Nome do paciente muito longo \(máx\. 100\)\./)).toBeInTheDocument()
    expect(card.getByRole('button', { name: 'Enviar sugestão' })).toBeDisabled()
    await userEvent.clear(card.getByLabelText('Nome do paciente novo'))
    await userEvent.type(card.getByLabelText('Nome do paciente novo'), 'Carla Exemplo')
    await reviewAndSend(card)
    await waitFor(() => expect(received.replies).toEqual([newPatient('Carla Exemplo')]))
  })

  it.each(['pending', 'failed'] as const)('holds Enviar while the AI scheduling flag is %s', async (state) => {
    serveDraft(book, state)
    const card = await findCard()
    expect(await card.findByText(DRAFT)).toBeInTheDocument()
    expect(card.queryByText(/Agendar/)).not.toBeInTheDocument()
    expect(card.getByRole('button', { name: 'Enviar sugestão' })).toBeDisabled()
    await userEvent.click(card.getByRole('button', { name: 'Editar' }))
    expect(screen.getByRole('button', { name: 'Enviar' })).toBeDisabled()
  })

  it('says the scheduling options are loading while the flag is pending', async () => {
    serveDraft(book, 'pending')
    const card = await findCard()
    expect(await card.findByText('Carregando opções de agendamento…')).toBeInTheDocument()
    expect(card.queryByRole('button', { name: 'Tentar de novo' })).not.toBeInTheDocument()
  })

  it('offers a retry when the flag failed, and releases Enviar once it loads', async () => {
    serveDraft(book, 'failed')
    const card = await findCard()
    expect(await card.findByText('Não foi possível carregar as opções de agendamento.')).toBeInTheDocument()
    expect(card.getByRole('button', { name: 'Enviar sugestão' })).toBeDisabled()
    server.use(
      http.get('/api/me/', () =>
        HttpResponse.json<Me>({ email: 'dentist@example.com', name: '', ai_scheduling_enabled: true }),
      ),
    )
    await userEvent.click(card.getByRole('button', { name: 'Tentar de novo' }))
    expect(await card.findByText('Agendar qui 14/01, 15:00')).toBeInTheDocument()
    expect(card.queryByText('Não foi possível carregar as opções de agendamento.')).not.toBeInTheDocument()
    expect(card.getByRole('button', { name: 'Enviar sugestão' })).toBeEnabled()
  })

  const appointment = { id: 3, start: book.start ?? '', duration: 30, status: 'pending' } as const
  const unavailable = { code: 'messaging_unavailable', detail: 'WhatsApp indisponível.', appointment }
  const UNCONFIRMED = ' Não foi possível confirmar se a mensagem foi enviada; confira no WhatsApp.'

  it('keeps the card and her edits with the reason when booking from the composer fails', async () => {
    serveDraft(book)
    server.use(
      http.post('/api/conversations/:id/messages/', () =>
        HttpResponse.json({ code: 'action_failed', detail: 'Conflito: 15:00 já ocupado' }, { status: 400 }),
      ),
    )
    const card = await findCard()
    await userEvent.clear(await card.findByLabelText('Duração (min)'))
    await userEvent.type(card.getByLabelText('Duração (min)'), '45')
    await userEvent.click(card.getByRole('button', { name: 'Revisar texto' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Escreva uma resposta' }), ' Até lá!{Enter}')
    expect(await card.findByText('Conflito: 15:00 já ocupado Nada foi enviado.')).toBeInTheDocument()
    expect(card.getByLabelText('Duração (min)')).toHaveValue('45')
    expect(card.getByText(DRAFT)).toBeInTheDocument()
    await userEvent.clear(card.getByLabelText('Horário'))
    await userEvent.type(card.getByLabelText('Horário'), '16:30')
    expect(card.queryByText(/Conflito/)).not.toBeInTheDocument()
  })

  it('says the Appointment was booked and the delivery unconfirmed, even once the Draft is gone', async () => {
    serveDraft(book, true, [], (conversation) => ({
      response: HttpResponse.json(unavailable, { status: 503 }),
      next: { ...conversation, active_suggestion: null },
    }))
    const card = await findCard()
    await userEvent.click(await card.findByRole('button', { name: 'Enviar sugestão' }))
    expect(await screen.findByText(`Consulta agendada para qui 14/01, 15:00.${UNCONFIRMED}`)).toBeInTheDocument()
    await waitFor(() => expect(card.queryByText(DRAFT)).not.toBeInTheDocument())
    expect(screen.getByText(/Consulta agendada para/)).toBeInTheDocument()
  })

  it('shows a booked action as done and retries the send with it on phone', async () => {
    mockScreen('phone')
    const received = serveDraft(book, true, [], (conversation) => ({
      response: HttpResponse.json(unavailable, { status: 503 }),
      next: {
        ...conversation,
        active_suggestion: conversation.active_suggestion && {
          ...conversation.active_suggestion,
          action: { ...book, outcome: 'accepted', appointment },
        },
      },
    }))
    const card = await findCard()
    await userEvent.click(await card.findByRole('button', { name: 'Enviar sugestão' }))
    expect(await card.findByText('Agendado: qui 14/01, 15:00')).toBeInTheDocument()
    expect(card.getByText('WhatsApp indisponível.')).toBeInTheDocument()
    expect(screen.getByText(/Consulta agendada para qui 14\/01, 15:00\./)).toBeInTheDocument()
    expect(card.queryByRole('button', { name: 'Remover ação' })).not.toBeInTheDocument()
    expect(card.queryByLabelText('Horário')).not.toBeInTheDocument()
    await userEvent.click(card.getByRole('button', { name: 'Enviar sugestão' }))
    const action = { ...ACTION_KEYS, start: book.start, offered_times: [] }
    await waitFor(() => expect(received.sends).toEqual([{ action }, { action }]))
  })

  it('keeps the booked notice when a later retry fails', async () => {
    let tries = 0
    serveDraft(book, true, [], () => ({
      response:
        ++tries === 1
          ? HttpResponse.json(unavailable, { status: 503 })
          : HttpResponse.json({ code: 'stale_suggestion', detail: 'Esta sugestão mudou.' }, { status: 409 }),
    }))
    const card = await findCard()
    await userEvent.click(await card.findByRole('button', { name: 'Enviar sugestão' }))
    const notice = `Consulta agendada para qui 14/01, 15:00.${UNCONFIRMED}`
    expect(await screen.findByText(notice)).toBeInTheDocument()
    await userEvent.click(card.getByRole('button', { name: 'Enviar sugestão' }))
    await waitFor(() => expect(tries).toBe(2))
    expect(await card.findByText('Esta sugestão mudou.')).toBeInTheDocument()
    expect(screen.getByText(notice)).toBeInTheDocument()
  })

  it('starts the delivery over when a failure carries a different Appointment', async () => {
    const other = { ...appointment, id: 4, start: '2027-01-15T10:00:00-03:00' }
    let tries = 0
    serveDraft(book, true, [], () => ({
      response:
        ++tries === 1
          ? HttpResponse.json(unavailable, { status: 503 })
          : HttpResponse.json({ code: 'no_whatsapp', detail: 'Sem WhatsApp.', appointment: other }, { status: 422 }),
    }))
    const card = await findCard()
    await userEvent.click(await card.findByRole('button', { name: 'Enviar sugestão' }))
    expect(await screen.findByText(`Consulta agendada para qui 14/01, 15:00.${UNCONFIRMED}`)).toBeInTheDocument()
    await userEvent.click(card.getByRole('button', { name: 'Enviar sugestão' }))
    expect(
      await screen.findByText('Consulta agendada para sex 15/01, 10:00. A mensagem não foi enviada.'),
    ).toBeInTheDocument()
  })

  it('drops the not-sent sentence but keeps the booking after a later timeout', async () => {
    let tries = 0
    serveDraft(book, true, [], () => ({
      response:
        ++tries === 1
          ? HttpResponse.json({ code: 'no_whatsapp', detail: 'Sem WhatsApp.', appointment }, { status: 422 })
          : HttpResponse.json({ code: 'messaging_timeout', detail: 'Tempo esgotado.' }, { status: 504 }),
    }))
    const card = await findCard()
    await userEvent.click(await card.findByRole('button', { name: 'Enviar sugestão' }))
    expect(
      await screen.findByText('Consulta agendada para qui 14/01, 15:00. A mensagem não foi enviada.'),
    ).toBeInTheDocument()
    await userEvent.click(card.getByRole('button', { name: 'Enviar sugestão' }))
    expect(await screen.findByText('Consulta agendada para qui 14/01, 15:00.')).toBeInTheDocument()
    expect(screen.queryByText(/não foi enviada/)).not.toBeInTheDocument()
  })

  it('shows an action another tab ran as done even after removing it here', async () => {
    serveDraft(book, true, [], (conversation) => ({
      response: HttpResponse.json(unavailable, { status: 503 }),
      next: {
        ...conversation,
        active_suggestion: conversation.active_suggestion && {
          ...conversation.active_suggestion,
          action: { ...book, outcome: 'accepted', appointment },
        },
      },
    }))
    const card = await findCard()
    await userEvent.click(await card.findByRole('button', { name: 'Remover ação' }))
    await userEvent.click(card.getByRole('button', { name: 'Enviar sugestão' }))
    expect(await card.findByText('Agendado: qui 14/01, 15:00')).toBeInTheDocument()
  })
})
