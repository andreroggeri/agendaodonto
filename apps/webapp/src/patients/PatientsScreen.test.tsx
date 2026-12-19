import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse, type PathParams } from 'msw'
import { describe, expect, it } from 'vitest'
import type { DentalPlan, PaginatedPatientList, Patient, PatientRequest } from '../api/generated/model'
import { mockScreen, renderApp } from '../test/render'
import { server } from '../test/server'
import { PAGE_SIZE } from './PatientsScreen'

const PHONE_ERROR = { phone: ['Telefone inválido. Use DDD e número, ex.: (11) 91234-5678.'] }
const FUTURE_BIRTH_DATE = 'A data de nascimento não pode ser no futuro.'
const PLANS: DentalPlan[] = [
  { id: 1, name: 'Plano Alfa' },
  { id: 2, name: 'Plano Beta' },
]

const patient = (id: number, name: string, extra: Partial<Patient> = {}): Patient => ({
  id,
  name,
  phone: '+5511900000000',
  sex: 'F',
  dental_plan: null,
  dental_plan_name: null,
  card_number: '',
  ...extra,
})

type FieldErrors = Record<string, string[]>
type ErrorDetail = { detail: string }

// Answers /api/patients/ and /api/dental-plans/ like the Django API, keeping the Patients in
// memory for this test: search by name or phone digits, and a rough E.164 normalization so saved
// phones look like the server's. Returns what the app sent, so tests can check what reached the server.
function servePatients(initial: Patient[]) {
  let patients = [...initial]
  const received = {
    listQueries: [] as URLSearchParams[],
    created: [] as PatientRequest[],
    updated: [] as { id: number; body: PatientRequest }[],
  }
  let nextId = 100
  const withPlan = (data: PatientRequest) => ({
    dental_plan_name: PLANS.find((p) => p.id === data.dental_plan)?.name ?? null,
  })
  // The saved fields, or undefined for a bad phone.
  const save = (data: PatientRequest): Omit<Patient, 'id'> | undefined => {
    const digits = data.phone.replace(/\D/g, '')
    if (digits.length < 10) return undefined
    return { ...data, phone: `+55${digits.slice(-11)}`, ...withPlan(data) }
  }

  server.use(
    http.get<PathParams, never, DentalPlan[]>('/api/dental-plans/', () => HttpResponse.json(PLANS)),
    http.get<PathParams, never, PaginatedPatientList>('/api/patients/', ({ request }) => {
      const query = new URL(request.url).searchParams
      received.listQueries.push(query)
      const search = (query.get('search') ?? '').toLowerCase()
      const digits = search.replace(/\D/g, '')
      const page = Number(query.get('page') ?? 1)
      // Not the server's default of 50, so a screen that forgets page_size shows the wrong pages.
      const pageSize = Number(query.get('page_size') ?? 10)
      const found = patients
        .filter(
          (p) => !search || p.name.toLowerCase().includes(search) || (digits.length >= 4 && p.phone.includes(digits)),
        )
        .sort((a, b) => a.name.localeCompare(b.name))
      return HttpResponse.json({
        count: found.length,
        next: null,
        previous: null,
        results: found.slice((page - 1) * pageSize, page * pageSize),
      })
    }),
    http.post<PathParams, PatientRequest, Patient | FieldErrors>('/api/patients/', async ({ request }) => {
      const body = await request.json()
      received.created.push(body)
      const saved = save(body)
      if (!saved) return HttpResponse.json(PHONE_ERROR, { status: 400 })
      const created = { ...saved, id: nextId++ }
      patients.push(created)
      return HttpResponse.json(created, { status: 201 })
    }),
    http.patch<{ id: string }, PatientRequest, Patient | FieldErrors>(
      '/api/patients/:id/',
      async ({ request, params }) => {
        const id = Number(params.id)
        const body = await request.json()
        received.updated.push({ id, body })
        const saved = save(body)
        if (!saved) return HttpResponse.json(PHONE_ERROR, { status: 400 })
        const updated = { ...saved, id }
        patients = patients.map((p) => (p.id === id ? updated : p))
        return HttpResponse.json(updated)
      },
    ),
  )
  return received
}

async function shownPatients() {
  const list = await screen.findByRole('list', { name: 'Pacientes' })
  return within(list)
    .getAllByRole('button')
    .map((row) => row.textContent)
}

async function chooseOption(label: string, option: string) {
  await userEvent.click(screen.getByRole('combobox', { name: label }))
  await userEvent.click(await screen.findByRole('option', { name: option }))
}

describe.each(['laptop', 'phone'] as const)('Pacientes screen (%s)', (kind) => {
  function open() {
    mockScreen(kind)
    renderApp('/pacientes')
  }

  it('lists Patients with phone in national format and plan', async () => {
    servePatients([
      patient(1, 'Paciente Teste', { phone: '+5511912345678', dental_plan: 1, dental_plan_name: 'Plano Alfa' }),
      patient(2, 'Ana Exemplo'),
      patient(3, 'Sem Telefone', { phone: '' }),
    ])
    open()
    expect(await shownPatients()).toEqual([
      'AEAna Exemplo(11) 90000-0000',
      'PTPaciente Teste(11) 91234-5678 · Plano Alfa',
      'STSem Telefone',
    ])
    expect(screen.getByRole('link', { name: 'Abrir conversa de Paciente Teste' })).toHaveAttribute(
      'href',
      '/mensagens?patientId=1',
    )
    expect(screen.queryByRole('link', { name: 'Abrir conversa de Sem Telefone' })).not.toBeInTheDocument()
  })

  it('searches as the Dentist types', async () => {
    const received = servePatients([patient(1, 'Paciente Teste'), patient(2, 'Ana Exemplo')])
    open()
    await shownPatients()

    await userEvent.type(screen.getByRole('searchbox', { name: 'Buscar paciente' }), 'ana')

    await waitFor(async () => expect(await shownPatients()).toEqual(['AEAna Exemplo(11) 90000-0000']))
    // Debounced: one request for the whole word, not one per letter.
    expect(received.listQueries.map((q) => q.get('search') ?? '')).toEqual(['', 'ana'])
  })

  it('says when a search finds nothing', async () => {
    servePatients([patient(1, 'Paciente Teste')])
    open()
    await shownPatients()

    await userEvent.type(screen.getByRole('searchbox', { name: 'Buscar paciente' }), 'zzz')

    expect(await screen.findByText('Nenhum paciente encontrado para “zzz”.')).toBeInTheDocument()
  })

  it('adds a Patient with a Dental plan', async () => {
    const received = servePatients([])
    open()
    await screen.findByText('Nenhum paciente cadastrado.')

    await userEvent.click(screen.getByRole('button', { name: 'Novo paciente' }))
    const dialog = await screen.findByRole('dialog', { name: 'Novo paciente' })
    await userEvent.type(within(dialog).getByLabelText('Nome'), ' Paciente Teste ')
    await userEvent.type(within(dialog).getByLabelText('Telefone'), '(11) 91234-5678')
    await userEvent.click(within(dialog).getByLabelText('Masculino'))
    await chooseOption('Convênio', 'Plano Beta')
    await userEvent.type(within(dialog).getByLabelText('Carteirinha'), '000123')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Salvar' }))

    await waitFor(async () => expect(await shownPatients()).toEqual(['PTPaciente Teste(11) 91234-5678 · Plano Beta']))
    expect(received.created).toEqual([
      {
        name: 'Paciente Teste',
        phone: '(11) 91234-5678',
        sex: 'M',
        dental_plan: 2,
        card_number: '000123',
        birth_date: null,
      },
    ])
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('offers the Dental plans from the Convênios screen', async () => {
    servePatients([])
    open()
    await userEvent.click(await screen.findByRole('button', { name: 'Novo paciente' }))
    await screen.findByRole('dialog', { name: 'Novo paciente' })

    await userEvent.click(screen.getByRole('combobox', { name: 'Convênio' }))

    const options = await screen.findAllByRole('option')
    expect(options.map((o) => o.textContent)).toEqual(['Plano Alfa', 'Plano Beta'])
  })

  it('edits a Patient, starting from the saved values', async () => {
    const received = servePatients([
      patient(1, 'Paciente Teste', {
        phone: '+5511912345678',
        dental_plan: 1,
        dental_plan_name: 'Plano Alfa',
        card_number: '42',
      }),
    ])
    open()

    await userEvent.click(await screen.findByRole('button', { name: 'Editar Paciente Teste' }))
    const dialog = await screen.findByRole('dialog', { name: 'Editar paciente' })
    expect(within(dialog).getByLabelText('Telefone')).toHaveValue('(11) 91234-5678')
    expect(within(dialog).getByLabelText('Feminino')).toBeChecked()
    await waitFor(() => expect(within(dialog).getByRole('combobox', { name: 'Convênio' })).toHaveValue('Plano Alfa'))

    const name = within(dialog).getByLabelText('Nome')
    await userEvent.clear(name)
    await userEvent.type(name, 'Paciente Editado')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Salvar' }))

    await waitFor(async () => expect(await shownPatients()).toEqual(['PEPaciente Editado(11) 91234-5678 · Plano Alfa']))
    expect(received.updated).toEqual([
      {
        id: 1,
        body: {
          name: 'Paciente Editado',
          phone: '(11) 91234-5678',
          sex: 'F',
          dental_plan: 1,
          card_number: '42',
          birth_date: null,
        },
      },
    ])
  })

  it('shows the birth date in pt-BR format on its own line', async () => {
    servePatients([
      patient(1, 'Paciente Teste', { birth_date: '1990-05-07', dental_plan: 1, dental_plan_name: 'Plano Alfa' }),
      patient(2, 'Ana Exemplo'),
    ])
    open()
    expect(await shownPatients()).toEqual([
      'AEAna Exemplo(11) 90000-0000',
      'PTPaciente Teste(11) 90000-0000 · Plano AlfaNasc. 07/05/1990',
    ])
    // Not in the phone · plan line, which is cut with an ellipsis when long.
    expect(screen.getByText('Nasc. 07/05/1990')).not.toHaveTextContent('Plano Alfa')
  })

  it('sets a birth date on a Patient', async () => {
    const received = servePatients([patient(1, 'Paciente Teste')])
    open()

    await userEvent.click(await screen.findByRole('button', { name: 'Editar Paciente Teste' }))
    const dialog = await screen.findByRole('dialog', { name: 'Editar paciente' })
    const birthDate = within(dialog).getByLabelText('Data de nascimento')
    expect(birthDate).toHaveValue('')
    await userEvent.type(birthDate, '1990-05-07')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Salvar' }))

    await waitFor(async () =>
      expect(await shownPatients()).toEqual(['PTPaciente Teste(11) 90000-0000Nasc. 07/05/1990']),
    )
    expect(received.updated.map((u) => u.body.birth_date)).toEqual(['1990-05-07'])
  })

  it('clears a birth date', async () => {
    const received = servePatients([patient(1, 'Paciente Teste', { birth_date: '1990-05-07' })])
    open()

    await userEvent.click(await screen.findByRole('button', { name: 'Editar Paciente Teste' }))
    const dialog = await screen.findByRole('dialog', { name: 'Editar paciente' })
    const birthDate = within(dialog).getByLabelText('Data de nascimento')
    expect(birthDate).toHaveValue('1990-05-07')
    await userEvent.clear(birthDate)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Salvar' }))

    await waitFor(async () => expect(await shownPatients()).toEqual(['PTPaciente Teste(11) 90000-0000']))
    expect(received.updated.map((u) => u.body.birth_date)).toEqual([null])
  })

  it('rejects a birth date in the future before calling the API', async () => {
    const received = servePatients([patient(1, 'Paciente Teste')])
    open()

    await userEvent.click(await screen.findByRole('button', { name: 'Editar Paciente Teste' }))
    const dialog = await screen.findByRole('dialog', { name: 'Editar paciente' })
    const birthDate = within(dialog).getByLabelText('Data de nascimento')
    await userEvent.type(birthDate, '2999-01-01')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Salvar' }))

    expect(birthDate).toHaveAccessibleDescription(FUTURE_BIRTH_DATE)
    expect(received.updated).toEqual([])
  })

  it('shows the server birth date error under the field', async () => {
    servePatients([patient(1, 'Paciente Teste')])
    // The server's today can be ahead of the browser's (time zones), so its check can still fail.
    server.use(
      http.patch<PathParams, PatientRequest, FieldErrors>('/api/patients/:id/', () =>
        HttpResponse.json({ birth_date: [FUTURE_BIRTH_DATE] }, { status: 400 }),
      ),
    )
    open()

    await userEvent.click(await screen.findByRole('button', { name: 'Editar Paciente Teste' }))
    const dialog = await screen.findByRole('dialog', { name: 'Editar paciente' })
    const birthDate = within(dialog).getByLabelText('Data de nascimento')
    await userEvent.type(birthDate, '1990-05-07')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Salvar' }))

    await waitFor(() => expect(birthDate).toHaveAccessibleDescription(FUTURE_BIRTH_DATE))
    expect(screen.getByRole('dialog', { name: 'Editar paciente' })).toBeInTheDocument()
  })

  it('shows the server phone error under the phone field', async () => {
    servePatients([])
    open()
    await userEvent.click(await screen.findByRole('button', { name: 'Novo paciente' }))
    const dialog = await screen.findByRole('dialog', { name: 'Novo paciente' })

    await userEvent.type(within(dialog).getByLabelText('Nome'), 'Paciente Teste')
    const phone = within(dialog).getByLabelText('Telefone')
    await userEvent.type(phone, '1234')
    await userEvent.click(within(dialog).getByLabelText('Feminino'))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Salvar' }))

    await waitFor(() => expect(phone).toHaveAccessibleDescription(PHONE_ERROR.phone[0]))
    expect(phone).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByRole('dialog', { name: 'Novo paciente' })).toBeInTheDocument()
  })

  it('shows a raw imported phone as stored and asks to fix it on save', async () => {
    servePatients([patient(1, 'Paciente Teste', { phone: '(11) 1234' })])
    open()

    await userEvent.click(await screen.findByRole('button', { name: 'Editar Paciente Teste' }))
    const dialog = await screen.findByRole('dialog', { name: 'Editar paciente' })
    const phone = within(dialog).getByLabelText('Telefone')
    expect(phone).toHaveValue('(11) 1234')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Salvar' }))

    await waitFor(() => expect(phone).toHaveAccessibleDescription(PHONE_ERROR.phone[0]))
    expect(screen.getByRole('dialog', { name: 'Editar paciente' })).toBeInTheDocument()
  })

  it('checks required fields before calling the API', async () => {
    const received = servePatients([])
    open()
    await userEvent.click(await screen.findByRole('button', { name: 'Novo paciente' }))
    const dialog = await screen.findByRole('dialog', { name: 'Novo paciente' })

    await userEvent.click(within(dialog).getByRole('button', { name: 'Salvar' }))

    expect(within(dialog).getByLabelText('Nome')).toHaveAccessibleDescription('Informe o nome do paciente.')
    expect(within(dialog).getByLabelText('Telefone')).toHaveAccessibleDescription('Informe o telefone.')
    expect(within(dialog).getByText('Informe o sexo.')).toBeInTheDocument()
    expect(received.created).toEqual([])
  })
})

describe('Pacientes screen states', () => {
  it('pages through many Patients', async () => {
    mockScreen('laptop')
    const many = Array.from({ length: PAGE_SIZE + 1 }, (_, i) =>
      patient(i + 1, `Paciente ${String(i).padStart(3, '0')}`),
    )
    const received = servePatients(many)
    renderApp('/pacientes')

    expect(await shownPatients()).toHaveLength(PAGE_SIZE)
    expect(screen.getByText(`${PAGE_SIZE + 1} pacientes`)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Próxima página' }))

    await waitFor(async () => expect(await shownPatients()).toEqual([`PAPaciente 0${PAGE_SIZE}(11) 90000-0000`]))
    expect(received.listQueries.every((q) => q.get('page_size') === String(PAGE_SIZE))).toBe(true)
  })

  it('goes back to page 1 when the search changes', async () => {
    mockScreen('laptop')
    const many = Array.from({ length: PAGE_SIZE + 1 }, (_, i) =>
      patient(i + 1, `Paciente ${String(i).padStart(3, '0')}`),
    )
    const received = servePatients(many)
    renderApp('/pacientes')
    await shownPatients()
    await userEvent.click(screen.getByRole('button', { name: 'Próxima página' }))
    await waitFor(async () => expect(await shownPatients()).toHaveLength(1))

    await userEvent.type(screen.getByRole('searchbox', { name: 'Buscar paciente' }), 'Paciente 001')

    await waitFor(async () => expect(await shownPatients()).toEqual(['PAPaciente 001(11) 90000-0000']))
    const last = received.listQueries[received.listQueries.length - 1]
    expect([last.get('search'), last.get('page')]).toEqual(['Paciente 001', '1'])
  })

  it('shows a loading state', async () => {
    mockScreen('laptop')
    server.use(http.get<PathParams, never, PaginatedPatientList>('/api/patients/', () => delay('infinite')))
    renderApp('/pacientes')
    expect(await screen.findByLabelText('Carregando pacientes')).toBeInTheDocument()
  })

  it('shows an error with a retry when the list fails', async () => {
    mockScreen('laptop')
    let fail = true
    server.use(
      http.get<PathParams, never, PaginatedPatientList | ErrorDetail>('/api/patients/', () =>
        fail
          ? HttpResponse.json({ detail: 'Proibido.' }, { status: 403 })
          : HttpResponse.json({ count: 0, next: null, previous: null, results: [] }),
      ),
    )
    renderApp('/pacientes')

    expect(await screen.findByText('Não foi possível carregar os pacientes.')).toBeInTheDocument()
    fail = false
    await userEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }))
    expect(await screen.findByText('Nenhum paciente cadastrado.')).toBeInTheDocument()
  })
})
