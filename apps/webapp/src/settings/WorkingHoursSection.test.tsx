import { focusManager } from '@tanstack/react-query'
import { act, fireEvent, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse, type PathParams } from 'msw'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ClinicSettings, WorkingHours, WorkingWeek, WorkingWeekRequest } from '../api/generated/model'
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
// week('0 08:00-12:00') is Monday 08:00 to 12:00.
const week = (...rows: string[]): WorkingWeek => ({
  ranges: rows.map((row) => {
    const [weekday, start_time, end_time] = row.split(/[ -]/)
    return { weekday: Number(weekday) as WorkingHours['weekday'], start_time, end_time }
  }),
})
const WEEK = week('0 08:00:00-12:00:00', '0 13:00:00-18:00:00', '5 08:00:00-12:00:00')

const field = (label: string) => screen.getByLabelText(label)
const button = (name: string) => screen.getByRole('button', { name })
const dayRow = (name: string) => within(screen.getByText(name, { selector: 'p' }).closest('li')!)

async function openSettings() {
  const user = userEvent.setup()
  renderApp('/configuracoes')
  await screen.findByLabelText('Início do 1º horário de Segunda')
  return user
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
    await openSettings()

    expect(field('Início do 1º horário de Segunda')).toHaveValue('08:00')
    expect(field('Fim do 2º horário de Segunda')).toHaveValue('18:00')
    expect(field('Início do 1º horário de Sábado')).toHaveValue('08:00')
    expect(dayRow('Domingo').getByText('Fechado')).toBeInTheDocument()
    expect(dayRow('Segunda').queryByText('Fechado')).not.toBeInTheDocument()
  })

  it('adds and removes ranges and saves the whole week', async () => {
    const put = vi.fn()
    server.use(
      http.put<PathParams, WorkingWeekRequest>(URL, async ({ request }) => {
        const body = await request.json()
        put(body)
        return HttpResponse.json(week(...body.ranges.map((r) => `${r.weekday} ${r.start_time}:00-${r.end_time}:00`)))
      }),
    )
    const user = await openSettings()
    const save = button('Salvar horário')
    expect(save).toBeDisabled()

    for (const day of ['Terça', 'Terça', 'Segunda']) await user.click(button(`Adicionar horário em ${day}`))
    expect(field('Início do 3º horário de Segunda')).toHaveValue('20:00')
    expect(field('Fim do 3º horário de Segunda')).toHaveValue('23:55')
    await user.click(button('Remover 1º horário de Sábado'))
    expect(dayRow('Sábado').getByText('Fechado')).toBeInTheDocument()
    await user.click(save)

    expect(await screen.findByText('Horário salvo.')).toBeInTheDocument()
    expect(put).toHaveBeenCalledExactlyOnceWith(
      week('0 08:00-12:00', '0 13:00-18:00', '0 20:00-23:55', '1 08:00-12:00', '1 14:00-18:00'),
    )
    expect(field('Fim do 2º horário de Terça')).toHaveValue('18:00')
    expect(save).toBeDisabled()
  })

  it('stops adding ranges once the day is full', async () => {
    const user = await openSettings()
    const add = button('Adicionar horário em Segunda')
    await user.clear(field('Fim do 2º horário de Segunda'))
    await user.type(field('Fim do 2º horário de Segunda'), '18:02')
    await user.click(add)
    expect(field('Início do 3º horário de Segunda')).toHaveValue('20:05')
    expect(field('Fim do 3º horário de Segunda')).toHaveValue('23:55')
    expect(add).toBeDisabled()
    expect(add).toHaveAccessibleDescription('Não há mais horário livre neste dia.')
    expect(dayRow('Terça').queryByText('Não há mais horário livre neste dia.')).not.toBeInTheDocument()
  })

  it('blocks overlapping ranges before saving', async () => {
    const put = vi.fn()
    server.use(http.put(URL, put))
    const user = await openSettings()
    await user.clear(field('Início do 2º horário de Segunda'))
    await user.type(field('Início do 2º horário de Segunda'), '11:00')
    await user.click(button('Salvar horário'))

    expect(await screen.findAllByText('Este horário se sobrepõe a outro do mesmo dia.')).toHaveLength(2)
    expect(put).not.toHaveBeenCalled()
  })

  // A stored time such as 08:02 (from an older client or the admin) is off the inputs' 5-minute
  // step; the browser's step check must not block saving the week.
  it('saves a time that is off the 5-minute grid', async () => {
    const put = vi.fn(() => HttpResponse.json(WEEK))
    server.use(http.put(URL, put))
    const user = await openSettings()
    // fireEvent, not user.type: jsdom only runs the step check on a value set this way.
    fireEvent.change(field('Início do 1º horário de Segunda'), { target: { value: '08:02' } })
    await user.click(button('Salvar horário'))

    expect(await screen.findByText('Horário salvo.')).toBeInTheDocument()
    expect(put).toHaveBeenCalledOnce()
  })

  it('shows a week refetched during edits once the edits are undone', async () => {
    const user = await openSettings()
    await user.click(button('Adicionar horário em Terça'))
    const refetch = vi.fn(() => HttpResponse.json(week('0 07:00:00-12:00:00')))
    server.use(http.get(URL, refetch))
    act(() => {
      focusManager.setFocused(false)
      focusManager.setFocused(undefined)
    })
    await vi.waitFor(() => expect(refetch).toHaveBeenCalled())
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
    expect(field('Início do 1º horário de Segunda')).toHaveValue('08:00')

    await user.click(button('Remover 1º horário de Terça'))
    await vi.waitFor(() => expect(field('Início do 1º horário de Segunda')).toHaveValue('07:00'))
    expect(screen.queryByLabelText('Início do 2º horário de Segunda')).not.toBeInTheDocument()
  })

  it.each([
    [500, { detail: 'Erro ao salvar.' }, 'Erro ao salvar.'],
    [400, { ranges: ['Os horários de Terça se sobrepõem.'] }, 'Os horários de Terça se sobrepõem.'],
  ])('shows a %i save error until the ranges change', async (status, body, message) => {
    server.use(http.put(URL, () => HttpResponse.json(body, { status })))
    const user = await openSettings()
    await user.click(button('Adicionar horário em Terça'))
    await user.click(button('Salvar horário'))
    expect(await screen.findByRole('alert')).toHaveTextContent(message)
    expect(field('Início do 1º horário de Terça')).toHaveValue('08:00')

    await user.click(button('Remover 1º horário de Terça'))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('lets the dentist retry when the week cannot load', async () => {
    server.use(http.get(URL, () => new HttpResponse(null, { status: 403 }), { once: true }))
    const user = userEvent.setup()
    renderApp('/configuracoes')
    expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível carregar o horário de atendimento.')
    await user.click(button('Tentar de novo'))
    expect(await screen.findByLabelText('Início do 1º horário de Segunda')).toHaveValue('08:00')
  })
})
