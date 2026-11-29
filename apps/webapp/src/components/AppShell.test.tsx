import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mockScreen, renderApp } from '../test/render'

const LABELS = ['Agenda', 'Pacientes', 'Convênios', 'Lembretes', 'WhatsApp']

afterEach(() => vi.unstubAllGlobals())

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

  it('opens Agenda first and marks it as the current page', async () => {
    mockScreen('laptop')
    renderApp()
    expect(await screen.findByRole('heading', { level: 1, name: 'Agenda' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Agenda' })).toHaveAttribute('aria-current', 'page')
  })

  it.each(LABELS)('navigates to %s', async (label) => {
    mockScreen('phone')
    renderApp()
    await userEvent.click(await screen.findByRole('link', { name: label }))
    expect(await screen.findByRole('heading', { level: 1, name: label })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: label })).toHaveAttribute('aria-current', 'page')
  })
})
