import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse, type PathParams } from 'msw'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Appointment, ClinicSettings, PatchedClinicSettingsRequest, WorkingWeek } from '../api/generated/model'
import { mockScreen, renderApp } from '../test/render'
import { server } from '../test/server'

const SETTINGS_URL = '/api/settings/clinic/'
const SETTINGS: ClinicSettings = {
  clinic_faq: 'Atendimento de segunda a sexta.',
  scheduling_rules: 'Consultas de 30 minutos.',
  style_profile: 'Cumprimento breve e tom informal.',
  style_profile_edited_by_user: false,
  updated_at: '2026-12-07T12:00:00Z',
}

describe('Configurações', () => {
  beforeEach(() => {
    mockScreen('laptop')
    server.use(
      http.get(SETTINGS_URL, () => HttpResponse.json(SETTINGS)),
      http.get('/api/settings/working-hours/', () => HttpResponse.json<WorkingWeek>({ ranges: [] })),
      http.get('/api/settings/time-off/', () => HttpResponse.json([])),
    )
  })

  it.each(['laptop', 'phone'] as const)('opens from the header on %s', async (device) => {
    server.use(
      http.get<PathParams, never, Appointment[]>('/api/appointments/', () => HttpResponse.json([])),
      http.get('/api/settings/working-hours/', () => HttpResponse.json({ ranges: [] })),
      http.get('/api/settings/time-off/', () => HttpResponse.json([])),
    )
    mockScreen(device)
    const user = userEvent.setup()
    renderApp()

    const link = await screen.findByRole('link', { name: 'Configurações' })
    await user.click(link)

    expect(await screen.findByRole('heading', { name: 'Configurações' })).toBeInTheDocument()
    expect(link).toHaveAttribute('aria-current', 'page')
    expect(await screen.findByRole('textbox', { name: 'Informações da clínica' })).toHaveValue(SETTINGS.clinic_faq)
    expect(screen.getByRole('textbox', { name: 'Regras de agendamento' })).toHaveValue(SETTINGS.scheduling_rules)
    expect(screen.getByRole('textbox', { name: 'Estilo de resposta' })).toHaveValue(SETTINGS.style_profile)
    if (device === 'phone') {
      const tabs = screen.getByRole('navigation', { name: 'Abas' })
      expect(within(tabs).getAllByRole('link')).toHaveLength(5)
    }
  })

  it('saves the editors and shows the values returned by the API', async () => {
    const patch = vi.fn()
    server.use(
      http.patch<PathParams, PatchedClinicSettingsRequest>(SETTINGS_URL, async ({ request }) => {
        patch(await request.json())
        return HttpResponse.json({
          ...SETTINGS,
          clinic_faq: 'Pagamentos via Pix.',
          scheduling_rules: 'Encaixes só pela manhã.',
          style_profile: 'Use frases curtas.',
          style_profile_edited_by_user: true,
        })
      }),
    )

    const user = userEvent.setup()
    renderApp('/configuracoes')
    const faq = await screen.findByRole('textbox', { name: 'Informações da clínica' })
    const rules = screen.getByRole('textbox', { name: 'Regras de agendamento' })
    const style = screen.getByRole('textbox', { name: 'Estilo de resposta' })
    const save = screen.getByRole('button', { name: 'Salvar' })
    expect(save).toBeDisabled()
    await user.clear(faq)
    await user.type(faq, 'Pagamentos via Pix.')
    await user.clear(rules)
    await user.type(rules, 'Encaixes só pela manhã.')
    await user.clear(style)
    await user.type(style, 'Use frases curtas. ')
    await user.click(save)

    expect(await screen.findByText('Configurações salvas.')).toBeInTheDocument()
    expect(patch).toHaveBeenCalledExactlyOnceWith({
      clinic_faq: 'Pagamentos via Pix.',
      scheduling_rules: 'Encaixes só pela manhã.',
      style_profile: 'Use frases curtas. ',
    })
    expect(style).toHaveValue('Use frases curtas.')
    expect(save).toBeDisabled()
  })

  it('keeps unsaved changes after a failed save and only patches edited fields', async () => {
    const patch = vi.fn()
    server.use(
      http.patch<PathParams, PatchedClinicSettingsRequest>(SETTINGS_URL, async ({ request }) => {
        patch(await request.json())
        if (patch.mock.calls.length === 1) return new HttpResponse(null, { status: 500 })
        return HttpResponse.json({ ...SETTINGS, clinic_faq: '' })
      }),
    )

    const user = userEvent.setup()
    renderApp('/configuracoes')
    const faq = await screen.findByRole('textbox', { name: 'Informações da clínica' })
    const save = screen.getByRole('button', { name: 'Salvar' })
    await user.clear(faq)
    await user.click(save)

    expect(await screen.findByRole('alert')).toHaveTextContent('Algo deu errado no servidor.')
    expect(faq).toHaveValue('')
    await user.click(save)

    expect(await screen.findByText('Configurações salvas.')).toBeInTheDocument()
    expect(patch.mock.calls).toEqual([[{ clinic_faq: '' }], [{ clinic_faq: '' }]])
  })

  it('refreshes cached settings while preserving a dirty field', async () => {
    const user = userEvent.setup()
    renderApp('/configuracoes')
    await screen.findByRole('textbox', { name: 'Informações da clínica' })
    await user.click(screen.getByRole('link', { name: /WhatsApp/ }))
    await screen.findByRole('heading', { name: 'WhatsApp' })

    const fresh = { ...SETTINGS, clinic_faq: 'Atendimento também aos sábados.' }
    let releaseReload!: () => void
    const reload = new Promise<void>((resolve) => {
      releaseReload = resolve
    })
    const patch = vi.fn()
    server.use(
      http.get(SETTINGS_URL, async () => {
        await reload
        return HttpResponse.json(fresh)
      }),
      http.patch(SETTINGS_URL, async ({ request }) => {
        patch(await request.json())
        return HttpResponse.json({ ...fresh, style_profile: '' })
      }),
    )

    await user.click(screen.getByRole('link', { name: 'Configurações' }))
    const faq = await screen.findByRole('textbox', { name: 'Informações da clínica' })
    const style = screen.getByRole('textbox', { name: 'Estilo de resposta' })
    expect(faq).toHaveValue(SETTINGS.clinic_faq)
    await user.clear(style)
    releaseReload()

    expect(await screen.findByDisplayValue(fresh.clinic_faq)).toBe(faq)
    expect(style).toHaveValue('')
    await user.click(screen.getByRole('button', { name: 'Salvar' }))
    expect(await screen.findByText('Configurações salvas.')).toBeInTheDocument()
    expect(patch).toHaveBeenCalledExactlyOnceWith({ style_profile: '' })
  })

  it('lets the dentist retry when the editors cannot load', async () => {
    server.use(http.get(SETTINGS_URL, () => new HttpResponse(null, { status: 403 }), { once: true }))

    const user = userEvent.setup()
    renderApp('/configuracoes')
    expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível carregar as configurações.')
    await user.click(screen.getByRole('button', { name: 'Tentar de novo' }))

    expect(await screen.findByRole('textbox', { name: 'Estilo de resposta' })).toHaveValue(SETTINGS.style_profile)
  })
})
