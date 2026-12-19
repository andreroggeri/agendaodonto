import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse, type PathParams } from 'msw'
import { expect, it } from 'vitest'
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

const LAYOUTS = ['laptop', 'phone'] as const
type Layout = (typeof LAYOUTS)[number]

// The thread answers with whatever the last Salvar/Ignorar left, as the API would.
function serveThread(initial: CardRead, kind: Layout) {
  let current = initial
  const requests: string[] = []
  const bodies: unknown[] = []
  savedBodies = bodies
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
      bodies.push(await request.text().then((t) => (t ? JSON.parse(t) : undefined)))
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
  return requests
}

it.each(LAYOUTS)(
  'shows the pending read: photo, Patient, plan, grouped card number and birth date (%s)',
  async (kind) => {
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
  },
)

it.each(LAYOUTS)('says the photo expired and still saves (%s)', async (kind) => {
  const requests = serveThread({ ...PENDING, photo_available: false }, kind)
  const card = await screen.findByRole('region', { name: 'Carteirinha detectada' })
  expect(within(card).getByText('Foto expirada')).toBeInTheDocument()
  expect(within(card).queryByRole('img')).not.toBeInTheDocument()
  await userEvent.click(within(card).getByRole('button', { name: 'Salvar' }))
  await waitFor(() => expect(requests).toEqual(['/api/card-reads/7/save/']))
})

it.each(LAYOUTS)('says the photo expired when it fails to load (%s)', async (kind) => {
  serveThread(PENDING, kind)
  const card = await screen.findByRole('region', { name: 'Carteirinha detectada' })
  fireEvent.error(within(card).getByRole('img', { name: 'Foto da carteirinha' }))
  expect(await within(card).findByText('Foto expirada')).toBeInTheDocument()
  expect(within(card).getByRole('button', { name: 'Salvar' })).toBeEnabled()
})

it.each(LAYOUTS)('Salvar sends the request and collapses to a note (%s)', async (kind) => {
  const requests = serveThread(PENDING, kind)
  await userEvent.click(await screen.findByRole('button', { name: 'Salvar' }))
  expect(await screen.findByText('Carteirinha salva em Caio Fictício Souza')).toBeInTheDocument()
  expect(requests).toEqual(['/api/card-reads/7/save/'])
  expect(screen.queryByRole('region', { name: 'Carteirinha detectada' })).not.toBeInTheDocument()
})

it.each(LAYOUTS)('Ignorar sends the request and collapses to a note (%s)', async (kind) => {
  const requests = serveThread(PENDING, kind)
  await userEvent.click(await screen.findByRole('button', { name: 'Ignorar' }))
  expect(await screen.findByText('Carteirinha ignorada')).toBeInTheDocument()
  expect(requests).toEqual(['/api/card-reads/7/ignore/'])
})

it.each(LAYOUTS)('disables Salvar with the reason when saving is blocked (%s)', async (kind) => {
  serveThread(
    { ...PENDING, plan_name: 'outra', dental_plan: null, save_blocked_reason: 'Convênio não cadastrado.' },
    kind,
  )
  const card = await screen.findByRole('region', { name: 'Carteirinha detectada' })
  expect(within(card).getByText('Convênio não cadastrado.')).toBeInTheDocument()
  expect(within(card).getByRole('button', { name: 'Salvar' })).toBeDisabled()
  expect(within(card).getByRole('button', { name: 'Ignorar' })).toBeEnabled()
})

it.each(LAYOUTS)('new Patient: saves with the guessed sex in one tap (%s)', async (kind) => {
  serveThread(NEW_PATIENT, kind)
  const card = await screen.findByRole('region', { name: 'Carteirinha detectada' })
  expect(within(card).getByRole('combobox', { name: 'Paciente' })).toHaveValue('Novo paciente — ELISA FICTICIA ROCHA')
  expect(within(card).getByRole('radio', { name: 'Feminino' })).toBeChecked()
  await userEvent.click(within(card).getByRole('button', { name: 'Salvar' }))
  await waitFor(() => expect(savedBodies).toEqual([{ new_patient: { sex: 'F' } }]))
})

it.each(LAYOUTS)('new Patient: sends the sex she changed to (%s)', async (kind) => {
  serveThread(NEW_PATIENT, kind)
  const card = await screen.findByRole('region', { name: 'Carteirinha detectada' })
  await userEvent.click(within(card).getByText('Masculino'))
  await userEvent.click(within(card).getByRole('button', { name: 'Salvar' }))
  await waitFor(() => expect(savedBodies).toEqual([{ new_patient: { sex: 'M' } }]))
})

it.each(LAYOUTS)('tie: Salvar waits for a pick, then sends the picked Patient (%s)', async (kind) => {
  serveThread(TIE, kind)
  const card = await screen.findByRole('region', { name: 'Carteirinha detectada' })
  expect(within(card).getByText('Escolha o paciente.')).toBeInTheDocument()
  expect(within(card).getByRole('button', { name: 'Salvar' })).toBeDisabled()
  expect(within(card).queryByRole('radio')).not.toBeInTheDocument()
  await choosePatient(card, 'Davi Inventado Lima · 22/07/1980')
  await userEvent.click(within(card).getByRole('button', { name: 'Salvar' }))
  await waitFor(() => expect(savedBodies).toEqual([{ patient_id: 5 }]))
})

it.each(LAYOUTS)('tie: Novo paciente shows the sex toggle and creates the Patient (%s)', async (kind) => {
  serveThread({ ...TIE, sex_guess: 'M' }, kind)
  const card = await screen.findByRole('region', { name: 'Carteirinha detectada' })
  await choosePatient(card, 'Novo paciente — DAVI INVENTADO LIMA')
  expect(within(card).getByRole('radio', { name: 'Masculino' })).toBeChecked()
  await userEvent.click(within(card).getByRole('button', { name: 'Salvar' }))
  await waitFor(() => expect(savedBodies).toEqual([{ new_patient: { sex: 'M' } }]))
})

it.each(LAYOUTS)('tie: a new Patient with no sex guess needs the sex first (%s)', async (kind) => {
  serveThread({ ...TIE, sex_guess: '' }, kind)
  const card = await screen.findByRole('region', { name: 'Carteirinha detectada' })
  await choosePatient(card, 'Novo paciente — DAVI INVENTADO LIMA')
  expect(within(card).getByText('Escolha o sexo.')).toBeInTheDocument()
  expect(within(card).getByRole('button', { name: 'Salvar' })).toBeDisabled()
  await userEvent.click(within(card).getByText('Feminino'))
  expect(within(card).getByRole('button', { name: 'Salvar' })).toBeEnabled()
})

it.each(LAYOUTS)('re-pick: the matched Patient is pre-selected and can be swapped for a new one (%s)', async (kind) => {
  serveThread(PENDING, kind)
  const card = await screen.findByRole('region', { name: 'Carteirinha detectada' })
  expect(within(card).getByRole('combobox', { name: 'Paciente' })).toHaveValue('Caio Fictício Souza')
  await choosePatient(card, 'Novo paciente — CAIO FICTICIO SOUZA')
  await userEvent.click(within(card).getByRole('button', { name: 'Salvar' }))
  await waitFor(() => expect(savedBodies).toEqual([{ new_patient: { sex: 'M' } }]))
})

it.each(LAYOUTS)('re-pick: a wrong match can move to another Patient on file (%s)', async (kind) => {
  serveThread(PENDING, kind)
  const card = await screen.findByRole('region', { name: 'Carteirinha detectada' })
  await searchPatient(card, 'Fábio', /Fábio Exemplo Nunes/)
  await userEvent.click(within(card).getByRole('button', { name: 'Salvar' }))
  await waitFor(() => expect(savedBodies).toEqual([{ patient_id: 9 }]))
})

it.each(LAYOUTS)('new Patient: a missed match can go to a Patient on file (%s)', async (kind) => {
  serveThread(NEW_PATIENT, kind)
  const card = await screen.findByRole('region', { name: 'Carteirinha detectada' })
  await searchPatient(card, 'Fábio', /Fábio Exemplo Nunes/)
  expect(within(card).queryByRole('radio')).not.toBeInTheDocument()
  await userEvent.click(within(card).getByRole('button', { name: 'Salvar' }))
  await waitFor(() => expect(savedBodies).toEqual([{ patient_id: 9 }]))
})

it.each(LAYOUTS)('tie: an unknown plan still blocks Salvar after a pick (%s)', async (kind) => {
  serveThread({ ...TIE, plan_name: 'outra', dental_plan: null, save_blocked_reason: 'Convênio não cadastrado.' }, kind)
  const card = await screen.findByRole('region', { name: 'Carteirinha detectada' })
  await choosePatient(card, 'Davi Inventado Lima · 09/01/2012')
  expect(within(card).getByText('Convênio não cadastrado.')).toBeInTheDocument()
  expect(within(card).getByRole('button', { name: 'Salvar' })).toBeDisabled()
})

it.each(LAYOUTS)('new Patient: an unknown plan is said before asking for the sex (%s)', async (kind) => {
  serveThread({ ...NEW_PATIENT, sex_guess: '', plan_name: 'outra', dental_plan: null }, kind)
  const card = await screen.findByRole('region', { name: 'Carteirinha detectada' })
  expect(within(card).getByText('Convênio não cadastrado.')).toBeInTheDocument()
  expect(within(card).queryByText('Escolha o sexo.')).not.toBeInTheDocument()
})

it.each(LAYOUTS)('re-pick: the matched Patient sends its id (%s)', async (kind) => {
  serveThread(PENDING, kind)
  await userEvent.click(await screen.findByRole('button', { name: 'Salvar' }))
  await waitFor(() => expect(savedBodies).toEqual([{ patient_id: 3 }]))
})

it.each(LAYOUTS)('shows the API error and keeps the card (%s)', async (kind) => {
  serveThread(PENDING, kind)
  server.use(
    http.post<PathParams, never, CardReviewError>('/api/card-reads/:id/save/', () =>
      HttpResponse.json({ code: 'not_pending', detail: 'Esta carteirinha já foi revisada.' }, { status: 400 }),
    ),
  )
  await userEvent.click(await screen.findByRole('button', { name: 'Salvar' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Esta carteirinha já foi revisada.')
  expect(screen.getByRole('region', { name: 'Carteirinha detectada' })).toBeInTheDocument()
})

it.each(LAYOUTS)('shows the detail of a patient error (%s)', async (kind) => {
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

it.each(LAYOUTS)('keeps the plain placeholder for a failed read (%s)', async (kind) => {
  serveThread({ ...PENDING, status: 'failed' }, kind)
  expect(await screen.findByText(/Imagem — ver no WhatsApp/)).toBeInTheDocument()
  expect(screen.queryByRole('region', { name: 'Carteirinha detectada' })).not.toBeInTheDocument()
})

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

it.each(LAYOUTS)('Editar: saves the edited plan, card number and birth date (%s)', async (kind) => {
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

it.each(LAYOUTS)('Editar: a birth date in the future blocks Salvar (%s)', async (kind) => {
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

it.each(LAYOUTS)('Editar: shows the server error for invalid values (%s)', async (kind) => {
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

it.each(LAYOUTS)('shows current → new only for differing fields, and again after a re-pick (%s)', async (kind) => {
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

it.each(LAYOUTS)('other plan: shows the text read and saves the Dental plan she picks (%s)', async (kind) => {
  serveThread(OUTRA, kind)
  const card = await screen.findByRole('region', { name: 'Carteirinha detectada' })
  expect(within(card).getByText('Lido: ODONTO NOVA')).toBeInTheDocument()
  await pickPlan(card, 'Sorriso Fictício')
  expect(within(card).queryByText('Convênio não cadastrado.')).not.toBeInTheDocument()
  await userEvent.click(within(card).getByRole('button', { name: 'Salvar' }))
  await waitFor(() => expect(savedBodies).toEqual([{ patient_id: 3, values: { dental_plan_id: 6 } }]))
})

it.each(LAYOUTS)('other plan: creates the Dental plan in one tap and saves it (%s)', async (kind) => {
  serveThread(OUTRA, kind)
  const card = await screen.findByRole('region', { name: 'Carteirinha detectada' })
  await userEvent.click(within(card).getByRole('button', { name: 'Criar convênio ODONTO NOVA' }))
  await waitFor(() => expect(within(card).getByRole('button', { name: 'Salvar' })).toBeEnabled())
  await userEvent.click(within(card).getByRole('button', { name: 'Salvar' }))
  await waitFor(() => expect(savedBodies).toEqual([{ patient_id: 3, values: { dental_plan_id: 50 } }]))
})

it.each(LAYOUTS)('other plan: says when the Dental plan already exists (%s)', async (kind) => {
  serveThread({ ...OUTRA, plan_text_read: 'SORRISO FICTÍCIO' }, kind)
  const card = await screen.findByRole('region', { name: 'Carteirinha detectada' })
  await userEvent.click(within(card).getByRole('button', { name: 'Criar convênio SORRISO FICTÍCIO' }))
  expect(await within(card).findByText('Já existe um convênio com este nome.')).toBeInTheDocument()
  expect(within(card).getByRole('button', { name: 'Salvar' })).toBeDisabled()
  await pickPlan(card, 'Sorriso Fictício')
  expect(within(card).queryByText('Já existe um convênio com este nome.')).not.toBeInTheDocument()
  expect(within(card).getByRole('button', { name: 'Salvar' })).toBeEnabled()
})

it.each(LAYOUTS)('an expired card shows "vencida" and still saves (%s)', async (kind) => {
  const requests = serveThread({ ...PENDING, expired: true, expiry: '2020-01-31' }, kind)
  const card = await screen.findByRole('region', { name: 'Carteirinha detectada' })
  expect(within(card).getByText('vencida')).toBeInTheDocument()
  await userEvent.click(within(card).getByRole('button', { name: 'Salvar' }))
  await waitFor(() => expect(requests).toEqual(['/api/card-reads/7/save/']))
})

it.each(LAYOUTS)('marks an unreadable field and asks for another photo (%s)', async (kind) => {
  serveThread({ ...PENDING, birth_date: null, unreadable: ['birth_date'] }, kind)
  const card = await screen.findByRole('region', { name: 'Carteirinha detectada' })
  expect(within(card).getByText('ilegível')).toBeInTheDocument()
  expect(within(card).getByText('peça outra foto')).toBeInTheDocument()
})

it.each(LAYOUTS)('an unreadable plan shows "ilegível", not the picker (%s)', async (kind) => {
  serveThread({ ...PENDING, plan_name: '', dental_plan: null, plan_text_read: '', unreadable: ['plan'] }, kind)
  const card = await screen.findByRole('region', { name: 'Carteirinha detectada' })
  expect(within(card).getByText('ilegível')).toBeInTheDocument()
  expect(within(card).queryByRole('textbox', { name: 'Convênio' })).not.toBeInTheDocument()
})

it.each(LAYOUTS)('highlights an empty card number (%s)', async (kind) => {
  serveThread({ ...PENDING, card_number: '', unreadable: ['card_number'] }, kind)
  const card = await screen.findByRole('region', { name: 'Carteirinha detectada' })
  expect(within(card).getByText('Confira o número na foto').tagName).toBe('MARK')
})

it.each(LAYOUTS)('an auto-saved read shows only the "já cadastrada" note (%s)', async (kind) => {
  serveThread({ ...PENDING, status: 'saved', auto_saved: true }, kind)
  expect(await screen.findByText('Carteirinha já cadastrada em Caio Fictício Souza')).toBeInTheDocument()
  expect(screen.queryByRole('region', { name: 'Carteirinha detectada' })).not.toBeInTheDocument()
})
