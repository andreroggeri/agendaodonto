import { focusManager } from '@tanstack/react-query'
import { act, fireEvent, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse, type PathParams } from 'msw'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ClinicSettings, WorkingWeek, WorkingWeekRequest } from '../api/generated/model'
import { mockScreen, renderApp } from '../test/render'
import { server } from '../test/server'

const URL = '/api/settings/working-hours/'
const SETTINGS: ClinicSettings = {
  clinic_faq: '',
  scheduling_rules: '',
  style_profile: '',
  style_profile_edited_by_user: false,
  updated_at: '2026-12-07T12:00:00Z',
}
const WEEK: WorkingWeek = {
  ranges: [
    { weekday: 0, start_time: '08:00:00', end_time: '12:00:00' },
    { weekday: 0, start_time: '13:00:00', end_time: '18:00:00' },
    { weekday: 5, start_time: '08:00:00', end_time: '12:00:00' },
  ],
}

function dayRow(name: string) {
  const row = screen.getByText(name, { selector: 'p' }).closest('li')
  if (!row) throw new Error(`No row for ${name}`)
  return within(row)
}

describe('Horário de atendimento', () => {
  beforeEach(() => {
    mockScreen('laptop')
    server.use(
      http.get('/api/settings/clinic/', () => HttpResponse.json(SETTINGS)),
      http.get(URL, () => HttpResponse.json(WEEK)),
      http.get('/api/settings/time-off/', () => HttpResponse.json([])),
    )
  })

  it.each(['laptop', 'phone'] as const)('shows the saved week on %s, closed days included', async (device) => {
    mockScreen(device)
    renderApp('/configuracoes')

    expect(await screen.findByLabelText('Início do 1º horário de Segunda')).toHaveValue('08:00')
    expect(screen.getByLabelText('Fim do 2º horário de Segunda')).toHaveValue('18:00')
    expect(screen.getByLabelText('Início do 1º horário de Sábado')).toHaveValue('08:00')
    expect(dayRow('Domingo').getByText('Fechado')).toBeInTheDocument()
    expect(dayRow('Segunda').queryByText('Fechado')).not.toBeInTheDocument()
  })

  it('adds and removes ranges and saves the whole week', async () => {
    const put = vi.fn()
    server.use(
      http.put<PathParams, WorkingWeekRequest>(URL, async ({ request }) => {
        const body = await request.json()
        put(body)
        return HttpResponse.json<WorkingWeek>({
          ranges: body.ranges.map((r) => ({ ...r, start_time: `${r.start_time}:00`, end_time: `${r.end_time}:00` })),
        })
      }),
    )

    const user = userEvent.setup()
    renderApp('/configuracoes')
    await screen.findByLabelText('Início do 1º horário de Segunda')
    const save = screen.getByRole('button', { name: 'Salvar horário' })
    expect(save).toBeDisabled()

    await user.click(screen.getByRole('button', { name: 'Adicionar horário em Terça' }))
    await user.click(screen.getByRole('button', { name: 'Adicionar horário em Terça' }))
    await user.click(screen.getByRole('button', { name: 'Adicionar horário em Segunda' }))
    expect(screen.getByLabelText('Início do 3º horário de Segunda')).toHaveValue('20:00')
    expect(screen.getByLabelText('Fim do 3º horário de Segunda')).toHaveValue('23:55')
    await user.click(screen.getByRole('button', { name: 'Remover 1º horário de Sábado' }))
    expect(dayRow('Sábado').getByText('Fechado')).toBeInTheDocument()
    await user.click(save)

    expect(await screen.findByText('Horário salvo.')).toBeInTheDocument()
    expect(put).toHaveBeenCalledExactlyOnceWith({
      ranges: [
        { weekday: 0, start_time: '08:00', end_time: '12:00' },
        { weekday: 0, start_time: '13:00', end_time: '18:00' },
        { weekday: 0, start_time: '20:00', end_time: '23:55' },
        { weekday: 1, start_time: '08:00', end_time: '12:00' },
        { weekday: 1, start_time: '14:00', end_time: '18:00' },
      ],
    })
    expect(screen.getByLabelText('Fim do 2º horário de Terça')).toHaveValue('18:00')
    expect(save).toBeDisabled()
  })

  it('stops adding ranges once the day is full', async () => {
    const user = userEvent.setup()
    renderApp('/configuracoes')
    await screen.findByLabelText('Início do 1º horário de Segunda')
    const add = screen.getByRole('button', { name: 'Adicionar horário em Segunda' })
    const end = screen.getByLabelText('Fim do 2º horário de Segunda')
    await user.clear(end)
    await user.type(end, '18:02')
    await user.click(add)

    expect(screen.getByLabelText('Início do 3º horário de Segunda')).toHaveValue('20:05')
    expect(screen.getByLabelText('Fim do 3º horário de Segunda')).toHaveValue('23:55')
    expect(add).toBeDisabled()
    expect(add).toHaveAccessibleDescription('Não há mais horário livre neste dia.')
    expect(dayRow('Terça').queryByText('Não há mais horário livre neste dia.')).not.toBeInTheDocument()
  })

  it('blocks overlapping ranges before saving', async () => {
    const put = vi.fn()
    server.use(http.put(URL, put))

    const user = userEvent.setup()
    renderApp('/configuracoes')
    const start = await screen.findByLabelText('Início do 2º horário de Segunda')
    await user.clear(start)
    await user.type(start, '11:00')
    await user.click(screen.getByRole('button', { name: 'Salvar horário' }))

    expect(await screen.findAllByText('Este horário se sobrepõe a outro do mesmo dia.')).toHaveLength(2)
    expect(put).not.toHaveBeenCalled()
  })

  // A stored time such as 08:02 (from an older client or the admin) is off the inputs' 5-minute
  // step; the browser's step check must not block saving the week.
  it('saves a time that is off the 5-minute grid', async () => {
    const put = vi.fn(() => HttpResponse.json(WEEK))
    server.use(http.put(URL, put))

    const user = userEvent.setup()
    renderApp('/configuracoes')
    const start = await screen.findByLabelText('Início do 1º horário de Segunda')
    // fireEvent, not user.type: jsdom only runs the step check on a value set this way.
    fireEvent.change(start, { target: { value: '08:02' } })
    await user.click(screen.getByRole('button', { name: 'Salvar horário' }))

    expect(await screen.findByText('Horário salvo.')).toBeInTheDocument()
    expect(put).toHaveBeenCalledOnce()
  })

  it('shows a week refetched during edits once the edits are undone', async () => {
    const user = userEvent.setup()
    renderApp('/configuracoes')
    await user.click(await screen.findByRole('button', { name: 'Adicionar horário em Terça' }))

    const refetch = vi.fn(() =>
      HttpResponse.json<WorkingWeek>({ ranges: [{ weekday: 0, start_time: '07:00:00', end_time: '12:00:00' }] }),
    )
    server.use(http.get(URL, refetch))
    act(() => {
      focusManager.setFocused(false)
      focusManager.setFocused(undefined)
    })
    await vi.waitFor(() => expect(refetch).toHaveBeenCalled())
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
    expect(screen.getByLabelText('Início do 1º horário de Segunda')).toHaveValue('08:00')

    await user.click(screen.getByRole('button', { name: 'Remover 1º horário de Terça' }))
    expect(await screen.findByLabelText('Início do 1º horário de Segunda')).toHaveValue('07:00')
    expect(screen.queryByLabelText('Início do 2º horário de Segunda')).not.toBeInTheDocument()
  })

  it('hides the save error once the ranges change', async () => {
    server.use(http.put(URL, () => HttpResponse.json({ detail: 'Erro ao salvar.' }, { status: 500 })))

    const user = userEvent.setup()
    renderApp('/configuracoes')
    await user.click(await screen.findByRole('button', { name: 'Adicionar horário em Terça' }))
    await user.click(screen.getByRole('button', { name: 'Salvar horário' }))
    expect(await screen.findByRole('alert')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Remover 1º horário de Terça' }))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it("shows the server's validation message", async () => {
    server.use(
      http.put(URL, () => HttpResponse.json({ ranges: ['Os horários de Terça se sobrepõem.'] }, { status: 400 })),
    )

    const user = userEvent.setup()
    renderApp('/configuracoes')
    await user.click(await screen.findByRole('button', { name: 'Adicionar horário em Terça' }))
    await user.click(screen.getByRole('button', { name: 'Salvar horário' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Os horários de Terça se sobrepõem.')
    expect(screen.getByLabelText('Início do 1º horário de Terça')).toHaveValue('08:00')
  })

  it('lets the dentist retry when the week cannot load', async () => {
    server.use(http.get(URL, () => new HttpResponse(null, { status: 403 }), { once: true }))

    const user = userEvent.setup()
    renderApp('/configuracoes')
    expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível carregar o horário de atendimento.')
    await user.click(screen.getByRole('button', { name: 'Tentar de novo' }))

    expect(await screen.findByLabelText('Início do 1º horário de Segunda')).toHaveValue('08:00')
  })
})
