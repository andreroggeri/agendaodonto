import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { beforeEach, describe, expect, it } from 'vitest'
import type { MessagingError, WhatsAppQr, WhatsAppStatus } from '../api/generated/model'
import { mockScreen, renderApp } from '../test/render'
import { server } from '../test/server'

const CONNECTED: WhatsAppStatus = { state: 'connected', phone: '5511912345678' }
const PAIRING: WhatsAppStatus = { state: 'qr', phone: null }
const DOWN: MessagingError = { code: 'messaging_unavailable', detail: 'O serviço do WhatsApp está fora do ar.' }

// Answers status from a list, one per request, repeating the last. Counts the requests.
function serveStatus(...answers: WhatsAppStatus[]) {
  const seen = { requests: 0 }
  server.use(
    http.get('/api/whatsapp/status/', () =>
      HttpResponse.json<WhatsAppStatus>(answers[Math.min(seen.requests++, answers.length - 1)]),
    ),
  )
  return seen
}

function serveQr(qr: string | null) {
  server.use(http.get('/api/whatsapp/qr/', () => HttpResponse.json<WhatsAppQr>({ qr })))
}

describe('WhatsAppScreen', () => {
  beforeEach(() => mockScreen('laptop'))

  it('shows the paired phone when connected', async () => {
    serveStatus(CONNECTED)
    renderApp('/whatsapp')
    expect(await screen.findByRole('heading', { name: 'Conectado' })).toBeInTheDocument()
    expect(screen.getByText('(11) 91234-5678')).toBeInTheDocument()
  })

  it('shows that it is connecting', async () => {
    serveStatus({ state: 'connecting', phone: null })
    renderApp('/whatsapp')
    expect(await screen.findByRole('heading', { name: 'Conectando…' })).toBeInTheDocument()
  })

  it('shows the QR code while waiting for pairing', async () => {
    serveStatus(PAIRING)
    serveQr('2@pairing-code')
    renderApp('/whatsapp')
    expect(await screen.findByRole('heading', { name: 'Aguardando conexão' })).toBeInTheDocument()
    expect(await screen.findByRole('img', { name: 'Código QR do WhatsApp' })).toBeInTheDocument()
  })

  it('keeps checking while pairing and shows the phone once paired', async () => {
    const status = serveStatus(PAIRING, CONNECTED)
    serveQr('2@pairing-code')
    renderApp('/whatsapp')
    await screen.findByRole('img', { name: 'Código QR do WhatsApp' })
    expect(await screen.findByRole('heading', { name: 'Conectado' }, { timeout: 5000 })).toBeInTheDocument()
    expect(status.requests).toBeGreaterThanOrEqual(2)
  })

  it('shows the API message when messaging is unavailable', async () => {
    server.use(http.get('/api/whatsapp/status/', () => HttpResponse.json(DOWN, { status: 503 })))
    renderApp('/whatsapp')
    expect(await screen.findByRole('heading', { name: 'WhatsApp indisponível' })).toBeInTheDocument()
    expect(screen.getByText(DOWN.detail)).toBeInTheDocument()
  })

  it('disconnects after confirming, then shows the new pairing', async () => {
    serveStatus(CONNECTED)
    serveQr('2@new-pairing')
    let loggedOut = 0
    server.use(
      http.post('/api/whatsapp/logout/', () => {
        loggedOut++
        serveStatus(PAIRING)
        return new HttpResponse(null, { status: 204 })
      }),
    )
    renderApp('/whatsapp')

    await userEvent.click(await screen.findByRole('button', { name: 'Desconectar' }))
    const dialog = screen.getByRole('dialog', { name: 'Desconectar WhatsApp' })
    expect(loggedOut).toBe(0)

    await userEvent.click(within(dialog).getByRole('button', { name: 'Desconectar' }))
    expect(await screen.findByRole('heading', { name: 'Aguardando conexão' })).toBeInTheDocument()
    expect(loggedOut).toBe(1)
  })

  it('does nothing when the Dentist cancels the confirm step', async () => {
    serveStatus(CONNECTED)
    renderApp('/whatsapp')
    await userEvent.click(await screen.findByRole('button', { name: 'Desconectar' }))
    await userEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.getByRole('heading', { name: 'Conectado' })).toBeInTheDocument()
  })

  it('shows the API message when disconnecting fails', async () => {
    serveStatus(CONNECTED)
    server.use(http.post('/api/whatsapp/logout/', () => HttpResponse.json(DOWN, { status: 503 })))
    renderApp('/whatsapp')
    await userEvent.click(await screen.findByRole('button', { name: 'Desconectar' }))
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Desconectar' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(DOWN.detail)
  })
})
