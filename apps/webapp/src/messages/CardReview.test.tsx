import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse, type PathParams } from 'msw'
import { expect, it } from 'vitest'
import type {
  CardRead,
  CardReviewError,
  ChatMessage,
  Conversation,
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

// Bodies of the Salvar requests in the current test.
let savedBodies: unknown[] = []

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
