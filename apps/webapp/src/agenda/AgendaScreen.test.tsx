import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse, type PathParams } from 'msw'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  Appointment,
  AppointmentRequest,
  PaginatedPatientList,
  PatchedAppointmentRequest,
  Patient,
  TimeOff,
  WorkingWeek,
} from '../api/generated/model'
import { mockScreen, renderApp } from '../test/render'
import { server } from '../test/server'
import { media } from '../tokens'

// "Now" is Wednesday 2 December 2026, 10:00, local time.
const at = (hour: number, minute = 0, day = 2) => new Date(2026, 11, day, hour, minute)
const NOW = at(10)

const PATIENTS: Patient[] = [
  {
    id: 1,
    name: 'Paciente Alfa',
    phone: '+5511911110001',
    sex: 'F',
    dental_plan: null,
    dental_plan_name: null,
    card_number: '',
  },
  {
    id: 2,
    name: 'Paciente Beta',
    phone: '+5511911110002',
    sex: 'M',
    dental_plan: null,
    dental_plan_name: null,
    card_number: '',
  },
  {
    id: 3,
    name: 'Paciente Gama',
    phone: '+5511911110003',
    sex: 'F',
    dental_plan: 1,
    dental_plan_name: 'Plano Teste',
    card_number: '',
  },
  // An imported phone that could not be read as E.164.
  {
    id: 4,
    name: 'Paciente Delta',
    phone: '1234-5678',
    sex: 'M',
    dental_plan: null,
    dental_plan_name: null,
    card_number: '',
  },
]

const appointment = (id: number, patientId: number, start: Date, extra: Partial<Appointment> = {}): Appointment => {
  const patient = PATIENTS.find((p) => p.id === patientId)!
  return {
    id,
    patient: patient.id,
    patient_name: patient.name,
    patient_phone: patient.phone,
    patient_dental_plan_name: patient.dental_plan_name,
    start: start.toISOString(),
    duration: 30,
    status: 'pending',
    reminders: [],
    ...extra,
  }
}

type ErrorBody = Record<string, unknown>

// Answers /api/appointments/ (date-range filter, create, patch) and /api/patients/ (search) like the
// Django API, keeping the Appointments in memory for this test. `failSave` answers every create and
// patch with that status and body. `workingHours` and `timeOff` answer the availability settings
// (none set up by default). Returns what the app sent, so tests can check what reached the server.
function serveAgenda(
  initial: Appointment[],
  {
    failSave,
    workingHours = [],
    timeOff = [],
  }: { failSave?: { status: number; body: ErrorBody }; workingHours?: WorkingWeek['ranges']; timeOff?: TimeOff[] } = {},
) {
  let appointments = [...initial]
  let nextId = 100
  const received = {
    appointmentQueries: [] as URLSearchParams[],
    patientSearches: [] as string[],
    created: [] as AppointmentRequest[],
    updated: [] as { id: number; body: PatchedAppointmentRequest }[],
  }
  const withPatient = (data: PatchedAppointmentRequest, base: Partial<Appointment> = {}): Appointment => {
    const merged = { reminders: [], ...base, ...data } as Appointment
    const patient = PATIENTS.find((p) => p.id === merged.patient)!
    return {
      ...merged,
      patient_name: patient.name,
      patient_phone: patient.phone,
      patient_dental_plan_name: patient.dental_plan_name,
    }
  }
  const failure = () => failSave && HttpResponse.json<ErrorBody>(failSave.body, { status: failSave.status })

  server.use(
    http.get<PathParams, never, Appointment[]>('/api/appointments/', ({ request }) => {
      const query = new URL(request.url).searchParams
      received.appointmentQueries.push(query)
      const from = new Date(query.get('start__gte') ?? 0).getTime()
      const to = new Date(query.get('start__lt') ?? 8.64e15).getTime()
      const found = appointments.filter((a) => new Date(a.start).getTime() >= from && new Date(a.start).getTime() < to)
      return HttpResponse.json(found.sort((a, b) => a.start.localeCompare(b.start)))
    }),
    http.post<PathParams, AppointmentRequest, Appointment | ErrorBody>('/api/appointments/', async ({ request }) => {
      const body = await request.json()
      received.created.push(body)
      const failed = failure()
      if (failed) return failed
      const created = withPatient({ duration: 30, status: 'pending', ...body }, { id: nextId++ })
      appointments.push(created)
      return HttpResponse.json(created, { status: 201 })
    }),
    http.patch<{ id: string }, PatchedAppointmentRequest, Appointment | ErrorBody>(
      '/api/appointments/:id/',
      async ({ request, params }) => {
        const id = Number(params.id)
        const body = await request.json()
        received.updated.push({ id, body })
        const failed = failure()
        if (failed) return failed
        const updated = withPatient(
          body,
          appointments.find((a) => a.id === id),
        )
        appointments = appointments.map((a) => (a.id === id ? updated : a))
        return HttpResponse.json(updated)
      },
    ),
    http.get<PathParams, never, PaginatedPatientList>('/api/patients/', ({ request }) => {
      const search = new URL(request.url).searchParams.get('search') ?? ''
      received.patientSearches.push(search)
      const results = PATIENTS.filter((p) => p.name.toLowerCase().includes(search.toLowerCase()))
      return HttpResponse.json({ count: results.length, next: null, previous: null, results })
    }),
    http.get('/api/settings/working-hours/', () => HttpResponse.json<WorkingWeek>({ ranges: workingHours })),
    http.get('/api/settings/time-off/', () => HttpResponse.json(timeOff)),
  )
  return received
}

const todayCards = async () => {
  const list = await screen.findByRole('list', { name: 'Consultas de hoje' })
  return within(list).getAllByRole('article')
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
})

afterEach(() => {
  vi.useRealTimers()
})

describe('Agenda, today cards', () => {
  it('shows Próximo first, then the rest of today in time order', async () => {
    mockScreen('laptop')
    serveAgenda([
      appointment(1, 1, at(15)),
      appointment(2, 2, at(8)),
      appointment(3, 3, at(11), { status: 'confirmed' }),
      appointment(4, 1, at(10, 30), { status: 'cancelled' }),
      appointment(5, 2, at(9, 0, 3)), // tomorrow
    ])
    renderApp()

    const cards = await todayCards()

    expect(cards.map((card) => card.getAttribute('aria-label'))).toEqual([
      '11:00, Paciente Gama',
      '08:00, Paciente Beta',
      '10:30, Paciente Alfa',
      '15:00, Paciente Alfa',
    ])
    expect(within(cards[0]).getByText('Próximo, às 11:00').parentElement).toHaveTextContent(
      'Próximo, às 11:00 · 30 min · Plano Teste',
    )
    expect(within(cards[0]).getByText('Confirmada')).toBeInTheDocument()
    expect(within(cards[0]).getByRole('link', { name: 'Abrir conversa de Paciente Gama' })).toHaveAttribute(
      'href',
      '/mensagens?patientId=3',
    )
    expect(within(cards[2]).getByText('Cancelada')).toBeInTheDocument()
  })

  it('runs in the practice timezone', () => {
    expect(NOW.getTimezoneOffset()).toBe(180)
  })

  it('uses local midnight for today: late tonight is in, late last night is out', async () => {
    mockScreen('laptop')
    // 22:30 tonight is 01:30 UTC tomorrow; 23:30 last night is 02:30 UTC today.
    serveAgenda([appointment(1, 1, at(22, 30)), appointment(2, 2, at(23, 30, 1))])
    renderApp()

    const cards = await todayCards()

    expect(cards.map((card) => card.getAttribute('aria-label'))).toEqual(['22:30, Paciente Alfa'])
  })

  it('says so when there is nothing today', async () => {
    mockScreen('laptop')
    serveAgenda([])
    renderApp()

    expect(await screen.findByText('Nenhuma consulta hoje.')).toBeInTheDocument()
  })

  it.each([
    ['Confirmar', 'confirmed', 'Confirmada'],
    ['Faltou', 'no_show', 'Faltou'],
    ['Cancelar', 'cancelled', 'Cancelada'],
  ])('%s sets the status in one tap', async (button, status, badge) => {
    mockScreen('laptop')
    const received = serveAgenda([appointment(1, 1, at(11))])
    renderApp()

    const [card] = await todayCards()
    await userEvent.click(within(card).getByRole('button', { name: button }))

    // The card is drawn again (a no-show or cancelled one is no longer Próximo), so find it again.
    await waitFor(async () => {
      const [updated] = await todayCards()
      expect(within(updated).getByText(badge, { selector: '.mantine-Badge-label' })).toBeInTheDocument()
      expect(within(updated).getByRole('button', { name: button })).toBeDisabled()
    })
    expect(received.updated).toEqual([{ id: 1, body: { status } }])
  })

  it('shows an error when the status cannot be saved', async () => {
    mockScreen('laptop')
    serveAgenda([appointment(1, 1, at(11))], { failSave: { status: 500, body: { detail: 'Erro.' } } })
    renderApp()

    const [card] = await todayCards()
    await userEvent.click(within(card).getByRole('button', { name: 'Confirmar' }))

    expect(await screen.findByText('Não foi possível mudar o status. Tente de novo.')).toBeInTheDocument()
  })
})

describe('Agenda, week calendar', () => {
  // The [from, to) the calendar asked for: the longest range requested (today's cards ask for one day).
  const requestedWeek = (received: ReturnType<typeof serveAgenda>) =>
    received.appointmentQueries
      .map((q) => [new Date(q.get('start__gte')!), new Date(q.get('start__lt')!)])
      .find(([from, to]) => to.getTime() - from.getTime() > 2 * 86_400_000)

  it('asks the API for the visible week only', async () => {
    mockScreen('laptop')
    const received = serveAgenda([])
    renderApp()

    // Sunday 29 November to Sunday 6 December: the whole pt-BR week, hidden Sunday included.
    await waitFor(() => expect(requestedWeek(received)).toEqual([new Date(2026, 10, 29), new Date(2026, 11, 6)]))
  })

  it('opens on the coming week on a Sunday', async () => {
    vi.setSystemTime(at(18, 0, 6)) // Sunday 6 December, 18:00
    mockScreen('laptop')
    const received = serveAgenda([])
    renderApp()

    await waitFor(() => expect(requestedWeek(received)).toEqual([new Date(2026, 11, 6), new Date(2026, 11, 13)]))
  })

  it('shows the week as events and opens one to edit', async () => {
    mockScreen('laptop')
    // Tomorrow: in the calendar, not in today's cards.
    serveAgenda([appointment(1, 3, at(9, 0, 3), { duration: 60 })])
    renderApp()

    const event = await screen.findByRole('button', { name: /Paciente Gama/ })
    expect(screen.getByRole('tab', { name: /semana/i })).toBeInTheDocument()
    expect(event).toHaveTextContent('09:00 – 10:00')
    await userEvent.click(event)

    const dialog = await screen.findByRole('dialog', { name: 'Editar consulta' })
    expect(within(dialog).getByLabelText('Data')).toHaveValue('2026-12-03')
  })

  it('draws Appointments outside 07:00–20:00 and on Sunday', async () => {
    mockScreen('laptop')
    serveAgenda([
      appointment(1, 1, at(20, 30, 3)),
      appointment(2, 2, at(6, 30, 4)),
      appointment(3, 3, new Date(2026, 10, 29, 10)), // Sunday 29 November, this week
    ])
    renderApp()

    expect(await screen.findByRole('button', { name: /Paciente Alfa/ })).toHaveTextContent('20:30 – 21:00')
    expect(screen.getByRole('button', { name: /Paciente Beta/ })).toHaveTextContent('06:30 – 07:00')
    expect(screen.getByRole('button', { name: /Paciente Gama/ })).toHaveTextContent('10:00 – 10:30')
  })

  it('shows Sunday only when the Clinic opens on Sunday', async () => {
    mockScreen('laptop')
    serveAgenda([], { workingHours: [{ weekday: 6, start_time: '08:00:00', end_time: '12:00:00' }] })
    renderApp()

    await waitFor(() => expect(document.querySelector('[role="cell"][data-date="2026-11-29"]')).not.toBeNull())
  })

  it('hides an empty Sunday when the Clinic is closed on Sunday', async () => {
    mockScreen('laptop')
    serveAgenda([], { workingHours: [{ weekday: 0, start_time: '08:00:00', end_time: '12:00:00' }] })
    renderApp()

    await waitFor(() => expect(document.querySelector('[role="cell"][data-date="2026-11-30"]')).not.toBeNull())
    expect(document.querySelector('[role="cell"][data-date="2026-11-29"]')).toBeNull()
  })
})

describe('Agenda, blocked times', () => {
  // Wednesdays 08:00–12:00 and 13:00–18:00; every other day closed. Time off on Thursday afternoon.
  const availability = {
    workingHours: [
      { weekday: 2, start_time: '13:00:00', end_time: '18:00:00' },
      { weekday: 2, start_time: '08:00:00', end_time: '12:00:00' },
    ] satisfies WorkingWeek['ranges'],
    timeOff: [
      {
        id: 1,
        start_date: '2026-12-03',
        end_date: '2026-12-03',
        start_time: '14:00:00',
        end_time: '16:00:00',
        label: 'Congresso',
      },
    ],
  }

  // What the calendar greys out in one day's column: how many closed-hours blocks, and whether the
  // Congresso time off is there.
  const blockedOn = (date: string) => {
    const column = document.querySelector(`[role="cell"][data-date="${date}"]`)!
    return {
      closed: column.querySelectorAll('.ao-closed-time').length,
      timeOff: within(column as HTMLElement).queryByText('Congresso') !== null,
    }
  }

  it('greys out closed hours, lunch and time off in the week', async () => {
    mockScreen('laptop')
    serveAgenda([], availability)
    renderApp()

    await screen.findByText('Congresso')
    // Before opening, lunch, after closing.
    expect(blockedOn('2026-12-02')).toEqual({ closed: 3, timeOff: false })
    expect(blockedOn('2026-12-03')).toEqual({ closed: 1, timeOff: true })
    expect(blockedOn('2026-11-30')).toEqual({ closed: 1, timeOff: false })
  })

  it('greys nothing while working hours are not set up', async () => {
    mockScreen('laptop')
    serveAgenda([appointment(1, 3, at(9, 0, 3))])
    renderApp()

    await screen.findByRole('button', { name: /Paciente Gama/ })
    expect(blockedOn('2026-12-02')).toEqual({ closed: 0, timeOff: false })
  })

  it('says when the availability cannot load, and greys it out after a retry', async () => {
    mockScreen('laptop')
    serveAgenda([], availability)
    let timeOffCalls = 0
    server.use(
      http.get('/api/settings/time-off/', () =>
        ++timeOffCalls === 1
          ? HttpResponse.json({ detail: 'Erro.' }, { status: 403 })
          : HttpResponse.json(availability.timeOff),
      ),
    )
    renderApp()

    expect(await screen.findByText('Não foi possível carregar o horário de atendimento.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Consulta' })).toBeEnabled()

    await userEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }))

    expect(await screen.findByText('Congresso')).toBeInTheDocument()
    expect(screen.queryByText('Não foi possível carregar o horário de atendimento.')).not.toBeInTheDocument()
  })

  it('greys out the day in Horários on a phone', async () => {
    mockScreen('phone')
    serveAgenda([], availability)
    renderApp()

    await userEvent.click(await screen.findByRole('radio', { name: 'Horários' }))
    await waitFor(() => expect(blockedOn('2026-12-02')).toEqual({ closed: 3, timeOff: false }))

    await userEvent.click(screen.getByRole('button', { name: /^quinta-feira/ }))
    expect(await screen.findByText('Congresso')).toBeInTheDocument()
    expect(blockedOn('2026-12-03')).toEqual({ closed: 1, timeOff: true })
  })

  it('still books over closed hours, with no warning', async () => {
    mockScreen('laptop')
    // Open 08:00–10:00 today, so "+ Consulta" at 10:30 is in closed hours.
    const received = serveAgenda([], { workingHours: [{ weekday: 2, start_time: '08:00:00', end_time: '10:00:00' }] })
    renderApp()

    await userEvent.click(await screen.findByRole('button', { name: 'Consulta' }))
    const dialog = await screen.findByRole('dialog', { name: 'Nova consulta' })
    await userEvent.type(within(dialog).getByRole('combobox', { name: 'Paciente' }), 'Beta')
    await userEvent.click(await screen.findByRole('option', { name: /Paciente Beta/ }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Salvar' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(received.created).toEqual([{ patient: 2, start: at(10, 30).toISOString(), duration: 30, status: 'pending' }])
  })
})

describe('Agenda, Appointment form', () => {
  it('creates an Appointment with the Patient picker', async () => {
    mockScreen('laptop')
    const received = serveAgenda([])
    renderApp()

    await userEvent.click(await screen.findByRole('button', { name: 'Consulta' }))
    const dialog = await screen.findByRole('dialog', { name: 'Nova consulta' })
    await userEvent.type(within(dialog).getByRole('combobox', { name: 'Paciente' }), 'Beta')
    await userEvent.click(await screen.findByRole('option', { name: /Paciente Beta/ }))
    await userEvent.clear(within(dialog).getByLabelText('Duração (min)'))
    await userEvent.type(within(dialog).getByLabelText('Duração (min)'), '45')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Salvar' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    // "+ Consulta" starts at the next half hour.
    expect(received.created).toEqual([{ patient: 2, start: at(10, 30).toISOString(), duration: 45, status: 'pending' }])
    const cards = await todayCards()
    expect(cards[0]).toHaveAccessibleName('10:30, Paciente Beta')
  })

  it('searches Patients on the server', async () => {
    mockScreen('laptop')
    const received = serveAgenda([])
    renderApp()

    await userEvent.click(await screen.findByRole('button', { name: 'Consulta' }))
    await userEvent.type(await screen.findByRole('combobox', { name: 'Paciente' }), 'gam')

    await waitFor(() => expect(received.patientSearches).toContain('gam'))
    await waitFor(() =>
      expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([
        expect.stringContaining('Paciente Gama'),
      ]),
    )
  })

  it('asks for a Patient before saving', async () => {
    mockScreen('laptop')
    const received = serveAgenda([])
    renderApp()

    await userEvent.click(await screen.findByRole('button', { name: 'Consulta' }))
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Salvar' }))

    expect(await screen.findByText('Escolha o paciente.')).toBeInTheDocument()
    expect(received.created).toEqual([])
  })

  it('edits an Appointment from its card', async () => {
    mockScreen('laptop')
    const received = serveAgenda([appointment(1, 1, at(11))])
    renderApp()

    const [card] = await todayCards()
    await userEvent.click(within(card).getByRole('button', { name: 'Editar consulta de Paciente Alfa' }))
    const dialog = await screen.findByRole('dialog', { name: 'Editar consulta' })
    expect(within(dialog).getByRole('combobox', { name: 'Paciente' })).toHaveValue('Paciente Alfa')
    expect(within(dialog).getByLabelText('Horário')).toHaveValue('11:00')
    await userEvent.clear(within(dialog).getByLabelText('Horário'))
    await userEvent.type(within(dialog).getByLabelText('Horário'), '14:30')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Salvar' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(received.updated).toEqual([
      { id: 1, body: { patient: 1, start: at(14, 30).toISOString(), duration: 30, status: 'pending' } },
    ])
  })

  it('keeps the chosen Patient when a new search does not list them', async () => {
    mockScreen('laptop')
    const received = serveAgenda([appointment(1, 1, at(11))])
    renderApp()

    const [card] = await todayCards()
    await userEvent.click(within(card).getByRole('button', { name: 'Editar consulta de Paciente Alfa' }))
    const dialog = await screen.findByRole('dialog', { name: 'Editar consulta' })
    const picker = within(dialog).getByRole('combobox', { name: 'Paciente' })
    await userEvent.clear(picker)
    await userEvent.type(picker, 'Beta')
    // The server finds only Beta; the chosen Patient stays listed first.
    await waitFor(() =>
      expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([
        expect.stringContaining('Paciente Alfa'),
        expect.stringContaining('Paciente Beta'),
      ]),
    )
    // Close the list and leave the field without choosing.
    await userEvent.keyboard('{Escape}')
    await userEvent.tab()

    await waitFor(() => expect(picker).toHaveValue('Paciente Alfa'))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Salvar' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(received.updated).toEqual([{ id: 1, body: expect.objectContaining({ patient: 1 }) }])
  })

  it('puts server field errors under their fields', async () => {
    mockScreen('laptop')
    serveAgenda([appointment(1, 1, at(11))], {
      failSave: { status: 400, body: { start: ['Informe uma data e hora válidas.'], duration: ['Máximo de 480.'] } },
    })
    renderApp()

    const [card] = await todayCards()
    await userEvent.click(within(card).getByRole('button', { name: 'Editar consulta de Paciente Alfa' }))
    const dialog = await screen.findByRole('dialog', { name: 'Editar consulta' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Salvar' }))

    expect(await within(dialog).findByLabelText('Data')).toHaveAccessibleDescription('Informe uma data e hora válidas.')
    expect(within(dialog).getByLabelText('Duração (min)')).toHaveAccessibleDescription('Máximo de 480.')
    expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument()
  })

  it('shows other server errors on the form', async () => {
    mockScreen('laptop')
    serveAgenda([appointment(1, 1, at(11))], {
      failSave: { status: 400, body: { non_field_errors: ['Horário indisponível.'] } },
    })
    renderApp()

    const [card] = await todayCards()
    await userEvent.click(within(card).getByRole('button', { name: 'Editar consulta de Paciente Alfa' }))
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Salvar' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Horário indisponível.')
  })
})

describe('Agenda, phone', () => {
  const strip = () => screen.findByRole('group', { name: 'Dias da semana' })
  const dayButtons = async () => within(await strip()).getAllByRole('button')
  const dayCards = async () => {
    const list = await screen.findByRole('list', { name: 'Consultas do dia' })
    return within(list).getAllByRole('article')
  }

  it('switches layout at the breakpoint', async () => {
    expect(media.phone).toBe('(max-width: 768px)')
    mockScreen('phone')
    serveAgenda([])
    const phone = renderApp()

    expect(await strip()).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Consulta' })).not.toBeInTheDocument()
    phone.unmount()

    mockScreen('laptop')
    renderApp()
    expect(await screen.findByRole('button', { name: 'Consulta' })).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Dias da semana' })).not.toBeInTheDocument()
  })

  it('shows the week with how many Patients come each day, cancelled left out', async () => {
    mockScreen('phone')
    serveAgenda([
      appointment(1, 1, at(11)),
      appointment(2, 2, at(15)),
      appointment(3, 3, at(16), { status: 'cancelled' }),
      appointment(4, 3, at(9, 0, 3)),
    ])
    renderApp()

    // Monday 30 November to Saturday 5 December; Sunday is empty, so hidden.
    await waitFor(async () =>
      expect((await dayButtons()).map((b) => b.getAttribute('aria-label'))).toEqual([
        'segunda-feira, 30 de novembro, 0 consultas',
        'terça-feira, 1 de dezembro, 0 consultas',
        'quarta-feira, 2 de dezembro, 2 consultas',
        'quinta-feira, 3 de dezembro, 1 consulta',
        'sexta-feira, 4 de dezembro, 0 consultas',
        'sábado, 5 de dezembro, 0 consultas',
      ]),
    )
    expect(screen.getByRole('button', { name: /^quarta-feira/ })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Hoje')
  })

  it('shows Sunday when it has Appointments', async () => {
    mockScreen('phone')
    serveAgenda([appointment(1, 1, new Date(2026, 10, 29, 10))])
    renderApp()

    await waitFor(async () => expect(await dayButtons()).toHaveLength(7))
    expect((await dayButtons())[0]).toHaveAccessibleName('domingo, 29 de novembro, 1 consulta')
  })

  it('shows Sunday when the Clinic opens on Sunday', async () => {
    mockScreen('phone')
    serveAgenda([], { workingHours: [{ weekday: 6, start_time: '08:00:00', end_time: '12:00:00' }] })
    renderApp()

    await waitFor(async () => expect(await dayButtons()).toHaveLength(7))
    expect((await dayButtons())[0]).toHaveAccessibleName('domingo, 29 de novembro, 0 consultas')
  })

  it('says when the working hours cannot load, and shows Sunday after a retry', async () => {
    mockScreen('phone')
    serveAgenda([])
    let calls = 0
    server.use(
      http.get('/api/settings/working-hours/', () =>
        ++calls === 1
          ? HttpResponse.json({ detail: 'Erro.' }, { status: 403 })
          : HttpResponse.json<WorkingWeek>({ ranges: [{ weekday: 6, start_time: '08:00:00', end_time: '12:00:00' }] }),
      ),
    )
    renderApp()

    expect(await screen.findByText('Não foi possível carregar o horário de atendimento.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }))

    await waitFor(async () => expect(await dayButtons()).toHaveLength(7))
    expect(screen.queryByText('Não foi possível carregar o horário de atendimento.')).not.toBeInTheDocument()
  })

  it('lists the chosen day', async () => {
    mockScreen('phone')
    serveAgenda([appointment(1, 1, at(11)), appointment(2, 2, at(9, 0, 3)), appointment(3, 3, at(8, 0, 3))])
    renderApp()

    expect((await dayCards()).map((c) => c.getAttribute('aria-label'))).toEqual(['11:00, Paciente Alfa'])
    await userEvent.click(screen.getByRole('button', { name: /^quinta-feira/ }))

    await waitFor(async () =>
      expect((await dayCards()).map((c) => c.getAttribute('aria-label'))).toEqual([
        '08:00, Paciente Gama',
        '09:00, Paciente Beta',
      ]),
    )
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Quinta-feira')
    // Not today: no Próximo card, and the status buttons still work in one tap.
    expect(screen.queryByText(/Próximo/)).not.toBeInTheDocument()
    expect(within((await dayCards())[0]).getByRole('button', { name: 'Confirmar' })).toBeEnabled()
  })

  it('moves a week with the arrows and with a swipe', async () => {
    mockScreen('phone')
    serveAgenda([appointment(1, 1, at(9, 0, 9))])
    renderApp()

    await userEvent.click(await screen.findByRole('button', { name: 'Próxima semana' }))
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Quarta-feira')
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /^quarta-feira/ })).toHaveAccessibleName(
        'quarta-feira, 9 de dezembro, 1 consulta',
      ),
    )

    // Swipe right: back a week.
    const group = await strip()
    fireEvent.touchStart(group, { touches: [{ clientX: 50, clientY: 100 }] })
    fireEvent.touchEnd(group, { changedTouches: [{ clientX: 200, clientY: 110 }] })
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Hoje')

    await userEvent.click(screen.getByRole('button', { name: 'Semana anterior' }))
    expect(screen.getByRole('button', { name: /^quarta-feira/ })).toHaveAccessibleName(/25 de novembro/)
    await userEvent.click(screen.getByRole('button', { name: 'Ir para hoje' }))
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Hoje')
  })

  it('shows the day as a timetable with Horários', async () => {
    mockScreen('phone')
    serveAgenda([appointment(1, 1, at(11)), appointment(2, 2, at(9, 0, 3))])
    renderApp()

    await dayCards()
    await userEvent.click(screen.getByRole('radio', { name: 'Horários' }))

    expect(await screen.findByRole('button', { name: /Paciente Alfa/ })).toHaveTextContent('11:00 – 11:30')
    expect(screen.queryByRole('button', { name: /Paciente Beta/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'Consultas do dia' })).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('radio', { name: 'Lista' }))
    expect(await dayCards()).toHaveLength(1)
  })

  it('links Ligar to the dialer and WhatsApp to a chat, only for E.164 phones', async () => {
    mockScreen('phone')
    serveAgenda([appointment(1, 1, at(11)), appointment(2, 4, at(14))])
    renderApp()

    const [alfa, delta] = await dayCards()
    expect(within(alfa).getByRole('link', { name: 'Ligar para Paciente Alfa' })).toHaveAttribute(
      'href',
      'tel:+5511911110001',
    )
    expect(within(alfa).getByRole('link', { name: 'WhatsApp de Paciente Alfa' })).toHaveAttribute(
      'href',
      'https://wa.me/5511911110001',
    )
    expect(within(delta).queryByRole('link', { name: /^(Ligar|WhatsApp)/ })).not.toBeInTheDocument()
    expect(within(delta).getByText('1234-5678')).toBeInTheDocument()
    expect(within(delta).getByText(/Telefone fora do padrão/)).toBeInTheDocument()
  })

  it('moves on to the new day after midnight', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    vi.setSystemTime(at(23, 59))
    mockScreen('phone')
    serveAgenda([appointment(1, 1, at(11)), appointment(2, 2, at(9, 0, 3))])
    renderApp()

    expect((await dayCards()).map((c) => c.getAttribute('aria-label'))).toEqual(['11:00, Paciente Alfa'])

    // The tab stays open overnight: the next clock tick is Thursday 3 December.
    act(() => {
      vi.setSystemTime(at(0, 1, 3))
      vi.advanceTimersByTime(60_000)
    })

    await waitFor(async () =>
      expect((await dayCards()).map((c) => c.getAttribute('aria-label'))).toEqual(['09:00, Paciente Beta']),
    )
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Hoje')
    expect(screen.getByText('3 de dezembro')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Ir para hoje' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Nova consulta' }))
    expect(within(await screen.findByRole('dialog', { name: 'Nova consulta' })).getByLabelText('Data')).toHaveValue(
      '2026-12-03',
    )
  })

  it('opens the new Appointment form full screen from "+"', async () => {
    mockScreen('phone')
    serveAgenda([])
    renderApp()

    await userEvent.click(await screen.findByRole('button', { name: 'Nova consulta' }))
    let dialog = await screen.findByRole('dialog', { name: 'Nova consulta' })
    expect(within(dialog).getByLabelText('Data')).toHaveValue('2026-12-02')
    expect(within(dialog).getByLabelText('Horário')).toHaveValue('10:30')
    expect(dialog.closest('.mantine-Modal-content')).toHaveAttribute('data-full-screen', 'true')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    // On another day, "+" starts at 08:00 that day.
    await userEvent.click(screen.getByRole('button', { name: /^sexta-feira/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Nova consulta' }))
    dialog = await screen.findByRole('dialog', { name: 'Nova consulta' })
    expect(within(dialog).getByLabelText('Data')).toHaveValue('2026-12-04')
    expect(within(dialog).getByLabelText('Horário')).toHaveValue('08:00')
  })
})
