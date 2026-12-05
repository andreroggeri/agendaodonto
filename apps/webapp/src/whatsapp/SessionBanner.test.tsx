import { screen, waitFor } from '@testing-library/react'
import { http, HttpResponse, type PathParams } from 'msw'
import { beforeEach, describe, expect, it } from 'vitest'
import type { DentalPlan, MessagingError, WhatsAppQr, WhatsAppStatus } from '../api/generated/model'
import { mockScreen, renderApp } from '../test/render'
import { server } from '../test/server'

const BANNER = /WhatsApp está (desconectado|fora do ar)/

function serveStatus(status: WhatsAppStatus) {
  server.use(http.get('/api/whatsapp/status/', () => HttpResponse.json<WhatsAppStatus>(status)))
}

describe('SessionBanner', () => {
  beforeEach(() => {
    mockScreen('laptop')
    server.use(http.get<PathParams, never, DentalPlan[]>('/api/dental-plans/', () => HttpResponse.json([])))
  })

  it('stays hidden while WhatsApp is connected', async () => {
    renderApp('/convenios')
    await screen.findByRole('heading', { level: 1, name: 'Convênios' })
    // Let the status request settle before checking nothing showed up.
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(screen.queryByText(BANNER)).not.toBeInTheDocument()
  })

  it('stays hidden during a routine reconnect', async () => {
    serveStatus({ state: 'connecting', phone: null })
    renderApp('/convenios')
    await screen.findByRole('heading', { level: 1, name: 'Convênios' })
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(screen.queryByText(BANNER)).not.toBeInTheDocument()
  })

  it('shows on other screens when the session dropped, linking to the WhatsApp page', async () => {
    serveStatus({ state: 'qr', phone: null })
    renderApp('/convenios')
    const banner = await screen.findByRole('status')
    expect(banner).toHaveTextContent('O WhatsApp está desconectado.')
    expect(screen.getByRole('link', { name: 'Ver WhatsApp' })).toHaveAttribute('href', '/whatsapp')
  })

  it('shows when messaging stays unavailable after the retries', async () => {
    server.use(
      http.get('/api/whatsapp/status/', () =>
        HttpResponse.json<MessagingError>({ code: 'messaging_unavailable', detail: 'Fora do ar.' }, { status: 503 }),
      ),
    )
    renderApp('/convenios')
    // The app retries a 5xx twice (about 3s) before giving up.
    expect(await screen.findByRole('status', {}, { timeout: 5000 })).toHaveTextContent('O WhatsApp está fora do ar.')
  })

  it('stays hidden when one request fails and the retry succeeds', async () => {
    let calls = 0
    server.use(
      http.get('/api/whatsapp/status/', () =>
        calls++ === 0
          ? HttpResponse.json({ code: 'messaging_error', detail: 'Erro.' }, { status: 502 })
          : HttpResponse.json({ state: 'connected', phone: null }),
      ),
    )
    renderApp('/convenios')
    await waitFor(() => expect(calls).toBe(2), { timeout: 3000 })
    expect(screen.queryByText(BANNER)).not.toBeInTheDocument()
  })

  it('stays hidden on the WhatsApp page itself', async () => {
    serveStatus({ state: 'qr', phone: null })
    server.use(http.get('/api/whatsapp/qr/', () => HttpResponse.json<WhatsAppQr>({ qr: '2@pairing-code' })))
    renderApp('/whatsapp')
    await screen.findByRole('heading', { name: 'Aguardando conexão' })
    expect(screen.queryByText(BANNER)).not.toBeInTheDocument()
  })
})
