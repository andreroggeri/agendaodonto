import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse, type PathParams } from 'msw'
import { describe, expect, it } from 'vitest'
import type { DentalPlan, PaginatedPatientList } from '../api/generated/model'
import { mockScreen, renderApp } from '../test/render'
import { server } from '../test/server'

const LABELS = ['Agenda', 'Pacientes', 'Convênios', 'Lembretes', 'WhatsApp']

describe('AppShell', () => {
  it('shows the top nav on a laptop', async () => {
    mockScreen('laptop')
    renderApp()
    const nav = await screen.findByRole('navigation', { name: 'Menu' })
    expect(within(nav).getAllByRole('link').map((l) => l.textContent)).toEqual(LABELS)
    expect(screen.queryByRole('navigation', { name: 'Abas' })).not.toBeInTheDocument()
  })

  it('shows the bottom tab bar on a phone', async () => {
    mockScreen('phone')
    renderApp()
    const tabs = await screen.findByRole('navigation', { name: 'Abas' })
    expect(within(tabs).getAllByRole('link').map((l) => l.textContent)).toEqual(LABELS)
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
    expect(await screen.findByRole('heading', { level: 1, name: 'Agenda' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Agenda' })).toHaveAttribute('aria-current', 'page')
  })

  it.each(LABELS)('navigates to %s', async (label) => {
    // Screens load their data on open; answer with empty lists.
    server.use(
      http.get<PathParams, never, DentalPlan[]>('/api/dental-plans/', () => HttpResponse.json([])),
      http.get<PathParams, never, PaginatedPatientList>('/api/patients/', () =>
        HttpResponse.json({ count: 0, next: null, previous: null, results: [] }),
      ),
    )
    mockScreen('phone')
    renderApp()
    await userEvent.click(await screen.findByRole('link', { name: label }))
    expect(await screen.findByRole('heading', { level: 1, name: label })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: label })).toHaveAttribute('aria-current', 'page')
  })
})
