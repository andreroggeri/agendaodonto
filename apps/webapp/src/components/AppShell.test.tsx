import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse, type PathParams } from 'msw'
import { beforeEach, describe, expect, it } from 'vitest'
import type {
  Appointment,
  Conversation,
  ConversationSummary,
  DentalPlan,
  Me,
  PaginatedPatientList,
  ReminderRule,
  TimeOff,
  WorkingWeek,
} from '../api/generated/model'
import { mockScreen, renderApp } from '../test/render'
import { server } from '../test/server'

const LABELS = ['Agenda', 'Pacientes', 'Convênios', 'Lembretes', 'Mensagens']
// Each screen's page title. Agenda's is the day it shows.
const TITLES: Record<string, string> = { Agenda: 'Hoje' }
const titleOf = (label: string) => TITLES[label] ?? label

describe('AppShell', () => {
  // Screens load their data on open; answer with empty lists.
  beforeEach(() => {
    server.use(
      http.get<PathParams, never, Appointment[]>('/api/appointments/', () => HttpResponse.json([])),
      http.get<PathParams, never, Conversation[]>('/api/conversations/', () => HttpResponse.json([])),
      http.get<PathParams, never, DentalPlan[]>('/api/dental-plans/', () => HttpResponse.json([])),
      http.get<PathParams, never, PaginatedPatientList>('/api/patients/', () =>
        HttpResponse.json({ count: 0, next: null, previous: null, results: [] }),
      ),
      http.get<PathParams, never, ReminderRule[]>('/api/reminder-rules/', () => HttpResponse.json([])),
      http.get<PathParams, never, WorkingWeek>('/api/settings/working-hours/', () => HttpResponse.json({ ranges: [] })),
      http.get<PathParams, never, TimeOff[]>('/api/settings/time-off/', () => HttpResponse.json([])),
    )
  })

  it('shows the top nav on a laptop', async () => {
    mockScreen('laptop')
    renderApp()
    const nav = await screen.findByRole('navigation', { name: 'Menu' })
    expect(
      within(nav)
        .getAllByRole('link')
        .map((l) => l.textContent),
    ).toEqual(LABELS)
    expect(screen.queryByRole('navigation', { name: 'Abas' })).not.toBeInTheDocument()
  })

  it('shows the bottom tab bar on a phone', async () => {
    mockScreen('phone')
    renderApp()
    const tabs = await screen.findByRole('navigation', { name: 'Abas' })
    expect(
      within(tabs)
        .getAllByRole('link')
        .map((l) => l.textContent),
    ).toEqual(LABELS)
    expect(screen.queryByRole('navigation', { name: 'Menu' })).not.toBeInTheDocument()
  })

  it('marks <html> as phone, so tap-target styles reach portals too', async () => {
    mockScreen('phone')
    renderApp()
    await screen.findByRole('navigation', { name: 'Abas' })
    expect(document.documentElement).toHaveAttribute('data-phone')
  })

  it('leaves <html> unmarked on a laptop', async () => {
    mockScreen('laptop')
    renderApp()
    await screen.findByRole('navigation', { name: 'Menu' })
    expect(document.documentElement).not.toHaveAttribute('data-phone')
  })

  it('opens Agenda first and marks it as the current page', async () => {
    mockScreen('laptop')
    renderApp()
    expect(await screen.findByRole('heading', { level: 1, name: 'Hoje' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Agenda' })).toHaveAttribute('aria-current', 'page')
  })

  it("shows the signed-in User's name in the header", async () => {
    server.use(
      http.get('/api/me/', () =>
        HttpResponse.json<Me>({
          email: 'andre@example.com',
          name: 'Andre Roggeri Campos',
          ai_scheduling_enabled: false,
        }),
      ),
    )
    mockScreen('laptop')
    renderApp()
    expect(await screen.findByText('Andre Roggeri Campos')).toBeInTheDocument()
    expect(screen.queryByText('andre@example.com')).not.toBeInTheDocument()
  })

  it('shows the email when the name is unknown', async () => {
    server.use(
      http.get('/api/me/', () =>
        HttpResponse.json<Me>({ email: 'andre@example.com', name: '', ai_scheduling_enabled: false }),
      ),
    )
    mockScreen('laptop')
    renderApp()
    expect(await screen.findByText('andre@example.com')).toBeInTheDocument()
  })

  it.each(LABELS)('navigates to %s', async (label) => {
    mockScreen('phone')
    renderApp()
    await userEvent.click(await screen.findByRole('link', { name: label }))
    expect(await screen.findByRole('heading', { level: 1, name: titleOf(label) })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: label })).toHaveAttribute('aria-current', 'page')
  })

  it('shows the awaiting-reply badge on Mensagens when count > 0', async () => {
    server.use(
      http.get('/api/conversations/summary/', () =>
        HttpResponse.json<ConversationSummary>({ awaiting_reply_count: 3 }),
      ),
    )
    mockScreen('laptop')
    renderApp()
    expect(await screen.findByLabelText('3 aguardando resposta')).toHaveTextContent('3')
  })

  it.each([
    ['connected', 'WhatsApp conectado'],
    ['connecting', 'WhatsApp conectando'],
  ] as const)('names the phone WhatsApp link by its state (%s)', async (state, name) => {
    server.use(http.get('/api/whatsapp/status/', () => HttpResponse.json({ state })))
    mockScreen('phone')
    renderApp()
    expect(await screen.findByRole('link', { name })).toHaveTextContent(/^WhatsApp$/)
  })

  // A persistent polite region, so a connected -> connecting change is announced too.
  it.each([
    ['connected', 'WhatsApp conectado'],
    ['connecting', 'WhatsApp conectando'],
    ['qr', 'WhatsApp desconectado'],
  ] as const)('announces the WhatsApp state in the header status region (%s)', async (state, text) => {
    server.use(http.get('/api/whatsapp/status/', () => HttpResponse.json({ state })))
    mockScreen('phone')
    renderApp()
    const header = await screen.findByRole('banner')
    await waitFor(() => expect(within(header).getByRole('status')).toHaveTextContent(text))
  })

  it('reaches WhatsApp from the header link', async () => {
    mockScreen('laptop')
    renderApp()
    await userEvent.click(await screen.findByRole('link', { name: /WhatsApp/ }))
    expect(await screen.findByRole('heading', { level: 1, name: 'WhatsApp' })).toBeInTheDocument()
  })
})
