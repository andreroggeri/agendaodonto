import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse, type PathParams } from 'msw'
import { describe, expect, it } from 'vitest'
import type {
  CardRead,
  CardReviewError,
  ChatMessage,
  Conversation,
  DentalPlan,
  PaginatedPatientList,
  Patient,
} from '../api/generated/model'
import { mockScreen, renderApp } from '../test/render'
import { server } from '../test/server'

const CONVERSATION: Conversation = {
  id: 1,
  remote_jid: '5511900000002@s.whatsapp.net',
  phone: '+5511900000002',
  push_name: 'Bruna Inventada',
  muted: false,
  awaiting_reply: false,
  last_message_at: '2026-05-10T10:00:00Z',
  last_message: null,
  patients: [],
  active_suggestion: null,
}

const PENDING: CardRead = {
  id: 7,
  status: 'pending',
  match_kind: 'name',
  patient: { id: 3, name: 'Caio Fictício Souza', birth_date: null, dental_plan: null, card_number: '' },
  candidates: [],
  beneficiary_name: 'CAIO FICTICIO SOUZA',
  sex_guess: 'M',
  plan_name: 'Plano Teste',
  dental_plan: { id: 2, name: 'Plano Teste' },
  plan_text_read: 'PLANO TESTE',
  card_number: '0012345678901234',
  birth_date: '2015-04-03',
  expiry: null,
  photo_available: true,
  save_blocked_reason: null,
  auto_saved: false,
  expired: false,
  unreadable: [],
  retrying: false,
  retry_available: false,
}

const imageWith = (card_read: CardRead): ChatMessage => ({
  id: 21,
  external_id: 'ext-21',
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

const TIE: CardRead = {
  ...PENDING,
  match_kind: 'tie',
  patient: null,
  candidates: [
    { id: 4, name: 'Davi Inventado Lima', birth_date: '2012-01-09', dental_plan: null, card_number: '' },
    { id: 5, name: 'Davi Inventado Lima', birth_date: '1980-07-22', dental_plan: null, card_number: '' },
  ],
  beneficiary_name: 'DAVI INVENTADO LIMA',
  save_blocked_reason: 'Escolha o paciente.',
}

const NEW_PATIENT: CardRead = {
  ...PENDING,
  match_kind: 'new',
  patient: null,
  beneficiary_name: 'ELISA FICTICIA ROCHA',
  sex_guess: 'F',
}

const ON_FILE: Patient[] = [
  {
    id: 3,
    name: 'Caio Fictício Souza',
    phone: '+5511900000002',
    sex: 'M',
    dental_plan: null,
    dental_plan_name: null,
    card_number: '',
  },
  {
    id: 9,
    name: 'Fábio Exemplo Nunes',
    phone: '+5511900000009',
    sex: 'M',
    dental_plan: null,
    dental_plan_name: null,
    card_number: '',
  },
]

async function searchPatient(card: HTMLElement, search: string, option: RegExp) {
  const picker = within(card).getByRole('combobox', { name: 'Paciente' })
  await userEvent.clear(picker)
  await userEvent.type(picker, search)
  await userEvent.click(await screen.findByRole('option', { name: option }))
}

async function choosePatient(card: HTMLElement, option: string) {
  await userEvent.click(within(card).getByRole('combobox', { name: 'Paciente' }))
  await userEvent.click(await screen.findByRole('option', { name: option }))
}

const PLANS: DentalPlan[] = [
  { id: 2, name: 'Plano Teste' },
  { id: 6, name: 'Sorriso Fictício' },
]

async function pickPlan(card: HTMLElement, option: string) {
  await userEvent.click(within(card).getByRole('combobox', { name: 'Convênio' }))
  await userEvent.click(await screen.findByRole('option', { name: option }))
}

const OUTRA: CardRead = {
  ...PENDING,
  plan_name: 'outra',
  dental_plan: null,
  plan_text_read: 'ODONTO NOVA',
  save_blocked_reason: 'Convênio não cadastrado.',
}

// Bodies of the Salvar requests in the current test.
let savedBodies: unknown[] = []

// The Dental plans API: a list, and create with the case-insensitive uniqueness rule.
function servePlans() {
  let plans = PLANS
  server.use(
    http.get<PathParams, never, DentalPlan[]>('/api/dental-plans/', () => HttpResponse.json(plans)),
    http.post<PathParams, { name: string }>('/api/dental-plans/', async ({ request }) => {
      const { name } = await request.json()
      if (plans.some((p) => p.name.toLowerCase() === name.toLowerCase())) {
        return HttpResponse.json({ name: ['Já existe um convênio com este nome.'] }, { status: 400 })
      }
      plans = [...plans, { id: 50, name }]
      return HttpResponse.json({ id: 50, name }, { status: 201 })
    }),
  )
}

// Holds the next Dental plan create until the returned function is called; `refreshed` once the list is fetched after it.
let refreshed = false
function holdPlanCreate() {
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  let created = false
  refreshed = false
  server.use(
    http.get('/api/dental-plans/', () => {
      refreshed ||= created
      return HttpResponse.json(created ? [...PLANS, { id: 50, name: 'ODONTO NOVA' }] : PLANS)
    }),
    http.post('/api/dental-plans/', async () => {
      await held
      created = true
      return HttpResponse.json({ id: 50, name: 'ODONTO NOVA' }, { status: 201 })
    }),
  )
  return release
}

// The thread answers with whatever the last Salvar/Ignorar left, as the API would.
function serveThread(initial: CardRead, kind: 'laptop' | 'phone') {
  let current = initial
  const requests: string[] = []
  savedBodies = []
  server.use(
    http.get<PathParams, never, Conversation[]>('/api/conversations/', () => HttpResponse.json([CONVERSATION])),
    http.get<PathParams, never, Conversation>('/api/conversations/:id/', () => HttpResponse.json(CONVERSATION)),
    http.get<PathParams, never, ChatMessage[]>('/api/conversations/:id/messages/', () =>
      HttpResponse.json([imageWith(current)]),
    ),
    http.get<PathParams, never, PaginatedPatientList>('/api/patients/', ({ request }) => {
      const search = (new URL(request.url).searchParams.get('search') ?? '').toLowerCase()
      const results = ON_FILE.filter((p) => p.name.toLowerCase().includes(search))
      return HttpResponse.json({ count: results.length, next: null, previous: null, results })
    }),
    http.post<PathParams, never, CardRead>('/api/card-reads/:id/save/', async ({ request }) => {
      requests.push(new URL(request.url).pathname)
      savedBodies.push(await request.text().then((t) => (t ? JSON.parse(t) : undefined)))
      current = { ...current, status: 'saved' }
      return HttpResponse.json(current)
    }),
    http.post<PathParams, never, CardRead>('/api/card-reads/:id/ignore/', ({ request }) => {
      requests.push(new URL(request.url).pathname)
      current = { ...current, status: 'ignored' }
      return HttpResponse.json(current)
    }),
  )
  servePlans()
  mockScreen(kind)
  renderApp('/mensagens?conversationId=1')
  return { requests, review: (status: CardRead['status']) => (current = { ...current, status }) }
}

describe.each(['laptop', 'phone'] as const)('Carteirinha detectada (%s)', (kind) => {
  it('shows the pending read: photo, Patient, plan, grouped card number and birth date', async () => {
    serveThread(PENDING, kind)
    const card = await screen.findByRole('region', { name: 'Carteirinha detectada' })
    expect(within(card).getByRole('img', { name: 'Foto da carteirinha' })).toHaveAttribute(
      'src',
      '/api/card-reads/7/photo/',
    )
    expect(card).toHaveTextContent('Caio Fictício Souza')
    expect(card).toHaveTextContent('Plano Teste')
    expect(card).toHaveTextContent('0012 3456 7890 1234')
    expect(card).toHaveTextContent('03/04/2015')
    expect(screen.queryByText(/Imagem — ver no WhatsApp/)).not.toBeInTheDocument()
  })

  it('zooms the photo on click', async () => {
    serveThread(PENDING, kind)
    await userEvent.click(await screen.findByRole('button', { name: 'Ampliar foto da carteirinha' }))
    const dialog = await screen.findByRole('dialog', { name: 'Foto da carteirinha' })
    expect(within(dialog).getByRole('img', { name: 'Foto da carteirinha ampliada' })).toHaveAttribute(
      'src',
      '/api/card-reads/7/photo/',
    )
  })

  it('says the photo expired and still saves', async () => {
    const { requests } = serveThread({ ...PENDING, photo_available: false }, kind)
    const card = await screen.findByRole('region', { name: 'Carteirinha detectada' })
    expect(within(card).getByText('Foto expirada')).toBeInTheDocument()
    expect(within(card).queryByRole('img')).not.toBeInTheDocument()
    await userEvent.click(within(card).getByRole('button', { name: 'Salvar' }))
    await waitFor(() => expect(requests).toEqual(['/api/card-reads/7/save/']))
  })

  it('says the photo expired when it fails to load', async () => {
    serveThread(PENDING, kind)
    const card = await screen.findByRole('region', { name: 'Carteirinha detectada' })
    fireEvent.error(within(card).getByRole('img', { name: 'Foto da carteirinha' }))
    expect(await within(card).findByText('Foto expirada')).toBeInTheDocument()
    expect(within(card).getByRole('button', { name: 'Salvar' })).toBeEnabled()
  })

  it('closes the zoom and says the photo expired when the zoomed photo fails to load', async () => {
    serveThread(PENDING, kind)
    await userEvent.click(await screen.findByRole('button', { name: 'Ampliar foto da carteirinha' }))
    const dialog = await screen.findByRole('dialog', { name: 'Foto da carteirinha' })
    fireEvent.error(within(dialog).getByRole('img', { name: 'Foto da carteirinha ampliada' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    const card = screen.getByRole('region', { name: 'Carteirinha detectada' })
    expect(within(card).getByText('Foto expirada')).toBeInTheDocument()
  })

  it('Salvar sends the request and collapses to a note', async () => {
    const { requests } = serveThread(PENDING, kind)
    await userEvent.click(await screen.findByRole('button', { name: 'Salvar' }))
    expect(await screen.findByText('Carteirinha salva em Caio Fictício Souza')).toBeInTheDocument()
    expect(requests).toEqual(['/api/card-reads/7/save/'])
    expect(screen.queryByRole('region', { name: 'Carteirinha detectada' })).not.toBeInTheDocument()
  })

  it('Ignorar sends the request and collapses to a note', async () => {
    const { requests } = serveThread(PENDING, kind)
    await userEvent.click(await screen.findByRole('button', { name: 'Ignorar' }))
    expect(await screen.findByText('Carteirinha ignorada')).toBeInTheDocument()
    expect(requests).toEqual(['/api/card-reads/7/ignore/'])
  })

  it('disables Salvar with the reason when saving is blocked', async () => {
    serveThread(
      { ...PENDING, plan_name: 'outra', dental_plan: null, save_blocked_reason: 'Convênio não cadastrado.' },
      kind,
    )
    const card = await screen.findByRole('region', { name: 'Carteirinha detectada' })
    expect(within(card).getByText('Convênio não cadastrado.')).toBeInTheDocument()
    expect(within(card).getByRole('button', { name: 'Salvar' })).toBeDisabled()
    expect(within(card).getByRole('button', { name: 'Ignorar' })).toBeEnabled()
  })

  it('new Patient: saves with the guessed sex in one tap', async () => {
    serveThread(NEW_PATIENT, kind)
    const card = await screen.findByRole('region', { name: 'Carteirinha detectada' })
    expect(within(card).getByRole('combobox', { name: 'Paciente' })).toHaveValue('Novo paciente — ELISA FICTICIA ROCHA')
    expect(within(card).getByRole('radio', { name: 'Feminino' })).toBeChecked()
    await userEvent.click(within(card).getByRole('button', { name: 'Salvar' }))
    await waitFor(() => expect(savedBodies).toEqual([{ new_patient: { sex: 'F' } }]))
  })

  it('new Patient: sends the sex she changed to', async () => {
    serveThread(NEW_PATIENT, kind)
    const card = await screen.findByRole('region', { name: 'Carteirinha detectada' })
    await userEvent.click(within(card).getByText('Masculino'))
    await userEvent.click(within(card).getByRole('button', { name: 'Salvar' }))
    await waitFor(() => expect(savedBodies).toEqual([{ new_patient: { sex: 'M' } }]))
  })

  it('tie: Salvar waits for a pick, then sends the picked Patient', async () => {
    serveThread(TIE, kind)
    const card = await screen.findByRole('region', { name: 'Carteirinha detectada' })
    expect(within(card).getByText('Escolha o paciente.')).toBeInTheDocument()
    expect(within(card).getByRole('button', { name: 'Salvar' })).toBeDisabled()
    expect(within(card).queryByRole('radio')).not.toBeInTheDocument()
    await choosePatient(card, 'Davi Inventado Lima · 22/07/1980')
    await userEvent.click(within(card).getByRole('button', { name: 'Salvar' }))
    await waitFor(() => expect(savedBodies).toEqual([{ patient_id: 5 }]))
  })

  it('tie: Novo paciente shows the sex toggle and creates the Patient', async () => {
    serveThread({ ...TIE, sex_guess: 'M' }, kind)
    const card = await screen.findByRole('region', { name: 'Carteirinha detectada' })
    await choosePatient(card, 'Novo paciente — DAVI INVENTADO LIMA')
    expect(within(card).getByRole('radio', { name: 'Masculino' })).toBeChecked()
    await userEvent.click(within(card).getByRole('button', { name: 'Salvar' }))
    await waitFor(() => expect(savedBodies).toEqual([{ new_patient: { sex: 'M' } }]))
  })

  it('tie: a new Patient with no sex guess needs the sex first', async () => {
    serveThread({ ...TIE, sex_guess: '' }, kind)
    const card = await screen.findByRole('region', { name: 'Carteirinha detectada' })
    await choosePatient(card, 'Novo paciente — DAVI INVENTADO LIMA')
    expect(within(card).getByText('Escolha o sexo.')).toBeInTheDocument()
    expect(within(card).getByRole('button', { name: 'Salvar' })).toBeDisabled()
    await userEvent.click(within(card).getByText('Feminino'))
    expect(within(card).getByRole('button', { name: 'Salvar' })).toBeEnabled()
  })

  it('re-pick: the matched Patient is pre-selected and can be swapped for a new one', async () => {
    serveThread(PENDING, kind)
    const card = await screen.findByRole('region', { name: 'Carteirinha detectada' })
    expect(within(card).getByRole('combobox', { name: 'Paciente' })).toHaveValue('Caio Fictício Souza')
    await choosePatient(card, 'Novo paciente — CAIO FICTICIO SOUZA')
    await userEvent.click(within(card).getByRole('button', { name: 'Salvar' }))
    await waitFor(() => expect(savedBodies).toEqual([{ new_patient: { sex: 'M' } }]))
  })

  it('re-pick: a wrong match can move to another Patient on file', async () => {
    serveThread(PENDING, kind)
    const card = await screen.findByRole('region', { name: 'Carteirinha detectada' })
    await searchPatient(card, 'Fábio', /Fábio Exemplo Nunes/)
    await userEvent.click(within(card).getByRole('button', { name: 'Salvar' }))
    await waitFor(() => expect(savedBodies).toEqual([{ patient_id: 9 }]))
  })

  it('new Patient: a missed match can go to a Patient on file', async () => {
    serveThread(NEW_PATIENT, kind)
    const card = await screen.findByRole('region', { name: 'Carteirinha detectada' })
    await searchPatient(card, 'Fábio', /Fábio Exemplo Nunes/)
    expect(within(card).queryByRole('radio')).not.toBeInTheDocument()
    await userEvent.click(within(card).getByRole('button', { name: 'Salvar' }))
    await waitFor(() => expect(savedBodies).toEqual([{ patient_id: 9 }]))
  })

  it('tie: an unknown plan still blocks Salvar after a pick', async () => {
    serveThread(
      { ...TIE, plan_name: 'outra', dental_plan: null, save_blocked_reason: 'Convênio não cadastrado.' },
      kind,
    )
    const card = await screen.findByRole('region', { name: 'Carteirinha detectada' })
    await choosePatient(card, 'Davi Inventado Lima · 09/01/2012')
    expect(within(card).getByText('Convênio não cadastrado.')).toBeInTheDocument()
    expect(within(card).getByRole('button', { name: 'Salvar' })).toBeDisabled()
  })

  it('new Patient: an unknown plan is said before asking for the sex', async () => {
    serveThread({ ...NEW_PATIENT, sex_guess: '', plan_name: 'outra', dental_plan: null }, kind)
    const card = await screen.findByRole('region', { name: 'Carteirinha detectada' })
    expect(within(card).getByText('Convênio não cadastrado.')).toBeInTheDocument()
    expect(within(card).queryByText('Escolha o sexo.')).not.toBeInTheDocument()
  })

  it('re-pick: the matched Patient sends its id', async () => {
    serveThread(PENDING, kind)
    await userEvent.click(await screen.findByRole('button', { name: 'Salvar' }))
    await waitFor(() => expect(savedBodies).toEqual([{ patient_id: 3 }]))
  })

  it('shows the API error and keeps the card', async () => {
    serveThread(PENDING, kind)
    server.use(
      http.post<PathParams, never, CardReviewError>('/api/card-reads/:id/save/', () =>
        HttpResponse.json({ code: 'unknown_plan', detail: 'Convênio não cadastrado.' }, { status: 400 }),
      ),
    )
    await userEvent.click(await screen.findByRole('button', { name: 'Salvar' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Convênio não cadastrado.')
    expect(screen.getByRole('region', { name: 'Carteirinha detectada' })).toBeInTheDocument()
  })

  it('refreshes the thread when the read was already reviewed elsewhere', async () => {
    const { review } = serveThread(PENDING, kind)
    server.use(
      http.post<PathParams, never, CardReviewError>('/api/card-reads/:id/ignore/', () => {
        review('saved')
        return HttpResponse.json({ code: 'not_pending', detail: 'Esta carteirinha já foi revisada.' }, { status: 409 })
      }),
    )
    await userEvent.click(await screen.findByRole('button', { name: 'Ignorar' }))
    expect(await screen.findByText('Carteirinha salva em Caio Fictício Souza')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Carteirinha detectada' })).not.toBeInTheDocument()
  })

  it('shows the detail of a patient error', async () => {
    serveThread(TIE, kind)
    server.use(
      http.post<PathParams, never, CardReviewError>('/api/card-reads/:id/save/', () =>
        HttpResponse.json({ code: 'unknown_patient', detail: 'Paciente não encontrado.' }, { status: 400 }),
      ),
    )
    const card = await screen.findByRole('region', { name: 'Carteirinha detectada' })
    await choosePatient(card, 'Davi Inventado Lima · 09/01/2012')
    await userEvent.click(within(card).getByRole('button', { name: 'Salvar' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Paciente não encontrado.')
  })

  it('keeps the plain placeholder for a failed read', async () => {
    serveThread({ ...PENDING, status: 'failed' }, kind)
    expect(await screen.findByText(/Imagem — ver no WhatsApp/)).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Carteirinha detectada' })).not.toBeInTheDocument()
  })

  it('Editar: saves the edited plan, card number and birth date', async () => {
    serveThread(PENDING, kind)
    const card = await screen.findByRole('region', { name: 'Carteirinha detectada' })
    await userEvent.click(within(card).getByRole('button', { name: 'Editar' }))
    await pickPlan(card, 'Sorriso Fictício')
    const number = within(card).getByRole('textbox', { name: 'Número da carteirinha' })
    await userEvent.clear(number)
    await userEvent.type(number, '9999 8888')
    fireEvent.change(within(card).getByLabelText('Data de nascimento'), { target: { value: '2014-02-01' } })
    await userEvent.click(within(card).getByRole('button', { name: 'Salvar' }))
    await waitFor(() =>
      expect(savedBodies).toEqual([
        { patient_id: 3, values: { dental_plan_id: 6, card_number: '9999 8888', birth_date: '2014-02-01' } },
      ]),
    )
  })

  it('Editar: a birth date in the future blocks Salvar', async () => {
    serveThread(PENDING, kind)
    const card = await screen.findByRole('region', { name: 'Carteirinha detectada' })
    await userEvent.click(within(card).getByRole('button', { name: 'Editar' }))
    fireEvent.change(within(card).getByLabelText('Data de nascimento'), { target: { value: '2999-01-01' } })
    // Inline with their labels, like the Convênio select.
    const number = within(card).getByRole('textbox', { name: 'Número da carteirinha' })
    expect(number.closest('[class*="cardReadPicker"]')).not.toBeNull()
    expect(within(card).getByLabelText('Data de nascimento').closest('[class*="cardReadPicker"]')).not.toBeNull()
    expect(within(card).getByText('A data de nascimento não pode ser no futuro.')).toBeInTheDocument()
    expect(within(card).getByRole('button', { name: 'Salvar' })).toBeDisabled()
  })

  it('Editar: shows the server error for invalid values', async () => {
    serveThread(PENDING, kind)
    server.use(
      http.post<PathParams, never, CardReviewError>('/api/card-reads/:id/save/', () =>
        HttpResponse.json({ code: 'invalid_values', detail: 'Carteirinha: valor inválido.' }, { status: 400 }),
      ),
    )
    const card = await screen.findByRole('region', { name: 'Carteirinha detectada' })
    await userEvent.click(within(card).getByRole('button', { name: 'Editar' }))
    await userEvent.type(within(card).getByRole('textbox', { name: 'Número da carteirinha' }), '9')
    await userEvent.click(within(card).getByRole('button', { name: 'Salvar' }))
    expect(await within(card).findByRole('alert')).toHaveTextContent('Carteirinha: valor inválido.')
  })

  it('shows current → new only for differing fields, and again after a re-pick', async () => {
    const patient = { ...PENDING.patient!, dental_plan: PLANS[1], card_number: '5555 0000', birth_date: '2015-04-03' }
    serveThread({ ...PENDING, patient }, kind)
    const fabio = { ...ON_FILE[1], dental_plan: 2, dental_plan_name: 'Plano Teste', birth_date: '2001-01-01' }
    const results = [{ ...fabio, card_number: '0012 3456 7890 1234' }]
    server.use(http.get('/api/patients/', () => HttpResponse.json({ count: 1, next: null, previous: null, results })))
    const card = await screen.findByRole('region', { name: 'Carteirinha detectada' })
    expect(card).toHaveTextContent('Atual: Sorriso Fictício → Novo: Plano Teste')
    expect(card).toHaveTextContent('Atual: 5555 0000 → Novo: 0012 3456 7890 1234')
    expect(card).not.toHaveTextContent('Atual: 03/04/2015')
    await searchPatient(card, 'Fábio', /Fábio Exemplo Nunes/)
    expect(card).toHaveTextContent('Atual: 01/01/2001 → Novo: 03/04/2015')
    expect(card).not.toHaveTextContent('Atual: Sorriso')
    expect(card).not.toHaveTextContent('Atual: 5555')
  })

  it('other plan: shows the text read and saves the Dental plan she picks', async () => {
    serveThread(OUTRA, kind)
    const card = await screen.findByRole('region', { name: 'Carteirinha detectada' })
    expect(within(card).getByText('Lido: ODONTO NOVA')).toBeInTheDocument()
    await pickPlan(card, 'Sorriso Fictício')
    expect(within(card).queryByText('Convênio não cadastrado.')).not.toBeInTheDocument()
    await userEvent.click(within(card).getByRole('button', { name: 'Salvar' }))
    await waitFor(() => expect(savedBodies).toEqual([{ patient_id: 3, values: { dental_plan_id: 6 } }]))
  })

  it('other plan: creates the Dental plan in one tap and saves it', async () => {
    serveThread(OUTRA, kind)
    const card = await screen.findByRole('region', { name: 'Carteirinha detectada' })
    await userEvent.click(within(card).getByRole('button', { name: 'Criar convênio ODONTO NOVA' }))
    await waitFor(() => expect(within(card).getByRole('button', { name: 'Salvar' })).toBeEnabled())
    await userEvent.click(within(card).getByRole('button', { name: 'Salvar' }))
    await waitFor(() => expect(savedBodies).toEqual([{ patient_id: 3, values: { dental_plan_id: 50 } }]))
  })

  it('other plan: a created plan keeps the card number edited while it was being created', async () => {
    serveThread(OUTRA, kind)
    const release = holdPlanCreate()
    const card = await screen.findByRole('region', { name: 'Carteirinha detectada' })
    await userEvent.click(within(card).getByRole('button', { name: 'Criar convênio ODONTO NOVA' }))
    await userEvent.click(within(card).getByRole('button', { name: 'Editar' }))
    await userEvent.type(within(card).getByRole('textbox', { name: 'Número da carteirinha' }), '9')
    release()
    await waitFor(() => expect(within(card).getByRole('button', { name: 'Salvar' })).toBeEnabled())
    await userEvent.click(within(card).getByRole('button', { name: 'Salvar' }))
    await waitFor(() =>
      expect(savedBodies).toEqual([
        { patient_id: 3, values: { dental_plan_id: 50, card_number: '00123456789012349' } },
      ]),
    )
  })

  it('other plan: a created plan does not replace the plan she picked meanwhile', async () => {
    serveThread(OUTRA, kind)
    const release = holdPlanCreate()
    const card = await screen.findByRole('region', { name: 'Carteirinha detectada' })
    await userEvent.click(within(card).getByRole('button', { name: 'Criar convênio ODONTO NOVA' }))
    await pickPlan(card, 'Sorriso Fictício')
    release()
    await waitFor(() => expect(refreshed).toBe(true))
    expect(within(card).getByRole('combobox', { name: 'Convênio' })).toHaveValue('Sorriso Fictício')
    await userEvent.click(within(card).getByRole('button', { name: 'Salvar' }))
    await waitFor(() => expect(savedBodies).toEqual([{ patient_id: 3, values: { dental_plan_id: 6 } }]))
  })

  it('other plan: says when the Dental plan already exists', async () => {
    serveThread({ ...OUTRA, plan_text_read: 'SORRISO FICTÍCIO' }, kind)
    const card = await screen.findByRole('region', { name: 'Carteirinha detectada' })
    await userEvent.click(within(card).getByRole('button', { name: 'Criar convênio SORRISO FICTÍCIO' }))
    expect(await within(card).findByText('Já existe um convênio com este nome.')).toBeInTheDocument()
    expect(within(card).getByRole('button', { name: 'Salvar' })).toBeDisabled()
    await pickPlan(card, 'Sorriso Fictício')
    expect(within(card).queryByText('Já existe um convênio com este nome.')).not.toBeInTheDocument()
    expect(within(card).getByRole('button', { name: 'Salvar' })).toBeEnabled()
  })

  it('an expired card shows "vencida" and still saves', async () => {
    const { requests } = serveThread({ ...PENDING, expired: true, expiry: '2020-01-31' }, kind)
    const card = await screen.findByRole('region', { name: 'Carteirinha detectada' })
    expect(within(card).getByText('vencida')).toBeInTheDocument()
    await userEvent.click(within(card).getByRole('button', { name: 'Salvar' }))
    await waitFor(() => expect(requests).toEqual(['/api/card-reads/7/save/']))
  })

  it('marks an unreadable field and asks for another photo', async () => {
    serveThread({ ...PENDING, birth_date: null, unreadable: ['birth_date'] }, kind)
    const card = await screen.findByRole('region', { name: 'Carteirinha detectada' })
    expect(within(card).getByText('ilegível')).toBeInTheDocument()
    expect(within(card).getByText('peça outra foto')).toBeInTheDocument()
  })

  it('an unreadable plan shows "ilegível", not the picker', async () => {
    serveThread({ ...PENDING, plan_name: '', dental_plan: null, plan_text_read: '', unreadable: ['plan'] }, kind)
    const card = await screen.findByRole('region', { name: 'Carteirinha detectada' })
    expect(within(card).getByText('ilegível')).toBeInTheDocument()
    expect(within(card).queryByRole('textbox', { name: 'Convênio' })).not.toBeInTheDocument()
  })

  it('highlights an empty card number', async () => {
    serveThread({ ...PENDING, card_number: '', unreadable: ['card_number'] }, kind)
    const card = await screen.findByRole('region', { name: 'Carteirinha detectada' })
    expect(within(card).getByText('Confira o número na foto').tagName).toBe('MARK')
  })

  it('an auto-saved read shows only the "já cadastrada" note', async () => {
    serveThread({ ...PENDING, status: 'saved', auto_saved: true }, kind)
    expect(await screen.findByText('Carteirinha já cadastrada em Caio Fictício Souza')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Carteirinha detectada' })).not.toBeInTheDocument()
  })
})
