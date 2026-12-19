import { fireEvent, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse, type PathParams } from 'msw'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ClinicSettings, TimeOff, TimeOffRequest } from '../api/generated/model'
import { mockScreen, renderApp } from '../test/render'
import { server } from '../test/server'

const URL = '/api/settings/time-off/'
const Y = 2027
const SETTINGS: ClinicSettings = {
  clinic_faq: '',
  scheduling_rules: '',
  style_profile: '',
  style_profile_edited_by_user: false,
  updated_at: '2026-12-07T12:00:00Z',
}
const CURSO = '15/01, 14:00 às 18:00 · Curso'
const FERIAS = '20/01 a 24/01 · Férias'

let store: TimeOff[]
let received: { created: TimeOffRequest[]; updated: TimeOffRequest[]; deleted: number[] }

describe('Ausências', () => {
  beforeEach(() => {
    mockScreen('laptop')
    received = { created: [], updated: [], deleted: [] }
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(`${Y}-01-10T12:00:00-03:00`))
    store = [
      { id: 4, start_date: `${Y}-01-05`, end_date: `${Y}-01-09`, start_time: null, end_time: null, label: 'Feriado' },
      {
        id: 2,
        start_date: `${Y}-01-15`,
        end_date: `${Y}-01-15`,
        start_time: '14:00:00',
        end_time: '18:00:00',
        label: 'Curso',
      },
      { id: 1, start_date: `${Y}-01-20`, end_date: `${Y}-01-24`, start_time: null, end_time: null, label: 'Férias' },
    ]
    server.use(
      http.get('/api/settings/clinic/', () => HttpResponse.json(SETTINGS)),
      http.get('/api/settings/working-hours/', () => HttpResponse.json({ ranges: [] })),
      http.get(URL, () => HttpResponse.json(store)),
      http.post<PathParams, TimeOffRequest>(URL, async ({ request }) => {
        const body = await request.json()
        received.created.push(body)
        const created = { id: 3, ...body }
        store = [...store, created]
        return HttpResponse.json(created, { status: 201 })
      }),
      http.put<{ id: string }, TimeOffRequest>(`${URL}:id/`, async ({ params, request }) => {
        const body = await request.json()
        received.updated.push(body)
        const updated = { id: Number(params.id), ...body }
        store = store.map((t) => (t.id === updated.id ? updated : t))
        return HttpResponse.json(updated)
      }),
      http.delete<{ id: string }>(`${URL}:id/`, ({ params }) => {
        received.deleted.push(Number(params.id))
        store = store.filter((t) => t.id !== Number(params.id))
        return new HttpResponse(null, { status: 204 })
      }),
    )
  })

  afterEach(() => vi.useRealTimers())

  it.each(['laptop', 'phone'] as const)('lists time off not yet over on %s', async (device) => {
    mockScreen(device)
    renderApp('/configuracoes')

    const items = await screen.findAllByText(/ · (Curso|Férias|Feriado)$/)
    expect(items.map((i) => i.textContent)).toEqual([CURSO, FERIAS])
  })

  it('says when there is no time off', async () => {
    store = []
    renderApp('/configuracoes')
    expect(await screen.findByText('Nenhuma ausência marcada.')).toBeInTheDocument()
  })

  it('adds a whole-day time off; the last day follows the first', async () => {
    const user = userEvent.setup()
    renderApp('/configuracoes')
    await user.click(await screen.findByRole('button', { name: 'Adicionar ausência' }))

    const dialog = within(await screen.findByRole('dialog', { name: 'Nova ausência' }))
    await user.type(dialog.getByLabelText('Descrição'), 'Congresso')
    fireEvent.change(dialog.getByLabelText('Primeiro dia'), { target: { value: `${Y}-03-10` } })
    expect(dialog.getByLabelText('Último dia')).toHaveValue(`${Y}-03-10`)
    await user.click(dialog.getByRole('button', { name: 'Salvar' }))

    expect(await screen.findByText('10/03 · Congresso')).toBeInTheDocument()
    expect(received.created).toEqual([
      { start_date: `${Y}-03-10`, end_date: `${Y}-03-10`, start_time: null, end_time: null, label: 'Congresso' },
    ])
  })

  it('keeps the last day following the first until a later one is picked', async () => {
    const user = userEvent.setup()
    renderApp('/configuracoes')
    await user.click(await screen.findByRole('button', { name: 'Adicionar ausência' }))

    const dialog = within(await screen.findByRole('dialog', { name: 'Nova ausência' }))
    const first = dialog.getByLabelText('Primeiro dia')
    const last = dialog.getByLabelText('Último dia')
    fireEvent.change(first, { target: { value: `${Y}-01-20` } })
    fireEvent.change(first, { target: { value: `${Y}-01-15` } })
    expect(last).toHaveValue(`${Y}-01-15`)

    fireEvent.change(last, { target: { value: `${Y}-01-25` } })
    fireEvent.change(first, { target: { value: `${Y}-01-18` } })
    expect(last).toHaveValue(`${Y}-01-25`)
  })

  it('keeps a picked last day after the first day passes through it', async () => {
    const user = userEvent.setup()
    renderApp('/configuracoes')
    await user.click(await screen.findByRole('button', { name: 'Adicionar ausência' }))

    const dialog = within(await screen.findByRole('dialog', { name: 'Nova ausência' }))
    const first = dialog.getByLabelText('Primeiro dia')
    const last = dialog.getByLabelText('Último dia')
    fireEvent.change(first, { target: { value: `${Y}-01-15` } })
    fireEvent.change(last, { target: { value: `${Y}-01-25` } })
    fireEvent.change(first, { target: { value: `${Y}-01-25` } })
    fireEvent.change(first, { target: { value: `${Y}-01-18` } })
    expect(last).toHaveValue(`${Y}-01-25`)
  })

  it('does not close a dialog opened while an earlier save was still running', async () => {
    let finishSave = () => {}
    const saved = new Promise<void>((resolve) => (finishSave = resolve))
    // Holds the save, then falls through to the handler above.
    server.use(
      http.post(URL, async () => {
        await saved
      }),
    )
    const user = userEvent.setup()
    renderApp('/configuracoes')
    await user.click(await screen.findByRole('button', { name: 'Adicionar ausência' }))

    const first = within(await screen.findByRole('dialog', { name: 'Nova ausência' }))
    fireEvent.change(first.getByLabelText('Primeiro dia'), { target: { value: `${Y}-03-10` } })
    await user.click(first.getByRole('button', { name: 'Salvar' }))
    await user.click(first.getByRole('button', { name: 'Cancelar' }))
    await user.click(screen.getByRole('button', { name: `Editar ausência ${FERIAS}` }))
    const second = await screen.findByRole('dialog', { name: 'Editar ausência' })

    finishSave()
    expect(await screen.findByText('10/03')).toBeInTheDocument()
    expect(second).toBeVisible()
  })

  it('shows a failed refresh after a save, and retrying only reloads the list', async () => {
    const user = userEvent.setup()
    renderApp('/configuracoes')
    await user.click(await screen.findByRole('button', { name: 'Adicionar ausência' }))
    server.use(http.get(URL, () => new HttpResponse(null, { status: 403 }), { once: true }))

    const dialog = within(await screen.findByRole('dialog', { name: 'Nova ausência' }))
    await user.type(dialog.getByLabelText('Descrição'), 'Congresso')
    fireEvent.change(dialog.getByLabelText('Primeiro dia'), { target: { value: `${Y}-03-10` } })
    await user.click(dialog.getByRole('button', { name: 'Salvar' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível atualizar as ausências.')
    expect(screen.getByText(FERIAS)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Tentar de novo' }))

    expect(await screen.findByText('10/03 · Congresso')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(received.created).toHaveLength(1)
  })

  it('edits the times of a time off', async () => {
    const user = userEvent.setup()
    renderApp('/configuracoes')
    await user.click(await screen.findByRole('button', { name: `Editar ausência ${FERIAS}` }))

    const dialog = within(await screen.findByRole('dialog', { name: 'Editar ausência' }))
    expect(dialog.getByLabelText('Descrição')).toHaveValue('Férias')
    await user.type(dialog.getByLabelText('A partir de'), '13:00')
    await user.type(dialog.getByLabelText('Até'), '12:00')
    await user.click(dialog.getByRole('button', { name: 'Salvar' }))

    expect(await screen.findByText('20/01 13:00 a 24/01 12:00 · Férias')).toBeInTheDocument()
    expect(received.updated).toEqual([
      { start_date: `${Y}-01-20`, end_date: `${Y}-01-24`, start_time: '13:00', end_time: '12:00', label: 'Férias' },
    ])
  })

  it('blocks a last day before the first', async () => {
    const user = userEvent.setup()
    renderApp('/configuracoes')
    await user.click(await screen.findByRole('button', { name: `Editar ausência ${FERIAS}` }))

    const dialog = within(await screen.findByRole('dialog', { name: 'Editar ausência' }))
    fireEvent.change(dialog.getByLabelText('Último dia'), { target: { value: `${Y}-01-19` } })
    await user.click(dialog.getByRole('button', { name: 'Salvar' }))

    expect(await dialog.findByText('O último dia não pode ser antes do primeiro.')).toBeInTheDocument()
    expect(received.updated).toEqual([])
  })

  it("shows the server's validation message", async () => {
    server.use(http.post(URL, () => HttpResponse.json({ label: ['Descrição muito longa.'] }, { status: 400 })))
    const user = userEvent.setup()
    renderApp('/configuracoes')
    await user.click(await screen.findByRole('button', { name: 'Adicionar ausência' }))

    const dialog = within(await screen.findByRole('dialog', { name: 'Nova ausência' }))
    fireEvent.change(dialog.getByLabelText('Primeiro dia'), { target: { value: `${Y}-03-10` } })
    await user.click(dialog.getByRole('button', { name: 'Salvar' }))

    expect(await dialog.findByText('Descrição muito longa.')).toBeInTheDocument()
  })

  it('deletes a time off after confirming', async () => {
    const user = userEvent.setup()
    renderApp('/configuracoes')
    await user.click(await screen.findByRole('button', { name: `Excluir ausência ${CURSO}` }))

    const dialog = within(await screen.findByRole('dialog', { name: 'Excluir ausência' }))
    expect(received.deleted).toEqual([])
    await user.click(dialog.getByRole('button', { name: 'Excluir' }))

    await screen.findByRole('button', { name: `Excluir ausência ${FERIAS}` })
    expect(await screen.findAllByText(/ · (Curso|Férias)$/)).toHaveLength(1)
    expect(received.deleted).toEqual([2])
  })
})
