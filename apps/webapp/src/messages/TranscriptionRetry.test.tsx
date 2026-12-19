import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse, type PathParams } from 'msw'
import { expect, it } from 'vitest'
import type { ChatMessage, Conversation } from '../api/generated/model'
import { mockScreen, renderApp } from '../test/render'
import { server } from '../test/server'

const CONVERSATION: Conversation = {
  id: 1,
  remote_jid: '5511900000001@s.whatsapp.net',
  phone: '+5511900000001',
  push_name: 'Ana Exemplo',
  muted: false,
  awaiting_reply: true,
  last_message_at: '2026-05-10T10:00:00Z',
  last_message: null,
  patients: [],
  active_suggestion: null,
}

const failedAudio = (id: number): ChatMessage => ({
  id,
  external_id: `ext-${id}`,
  from_me: false,
  type: 'audioMessage',
  text: '',
  transcript: '',
  transcript_status: 'failed',
  source: 'live',
  is_reminder: false,
  timestamp: '2026-05-10T10:00:00Z',
  card_read: null,
})

it('keeps every in-flight transcription retry disabled, not only the latest', async () => {
  const release: (() => void)[] = []
  server.use(
    http.get<PathParams, never, Conversation[]>('/api/conversations/', () => HttpResponse.json([CONVERSATION])),
    http.get<PathParams, never, ChatMessage[]>('/api/conversations/:id/messages/', () =>
      HttpResponse.json([failedAudio(11), failedAudio(12)]),
    ),
    http.post<{ messageId: string }, never, ChatMessage>(
      '/api/conversations/:id/messages/:messageId/transcribe/',
      async ({ params }) => {
        await new Promise<void>((resolve) => release.push(resolve))
        return HttpResponse.json({ ...failedAudio(Number(params.messageId)), transcript_status: 'pending' })
      },
    ),
  )
  mockScreen('laptop')
  renderApp('/mensagens')

  const [first, second] = await screen.findAllByRole('button', { name: 'Tentar novamente' })
  await userEvent.click(first)
  await userEvent.click(second)

  await waitFor(() => expect(release).toHaveLength(2))
  expect(first).toBeDisabled()
  expect(second).toBeDisabled()
  for (const done of release) done()
  await waitFor(() => expect(first).toBeEnabled())
})

it('keeps the retry button disabled until the refreshed messages arrive', async () => {
  let transcribed = false
  let refreshed: (() => void) | undefined
  server.use(
    http.get<PathParams, never, Conversation[]>('/api/conversations/', () => HttpResponse.json([CONVERSATION])),
    http.get<PathParams, never, ChatMessage[]>('/api/conversations/:id/messages/', async () => {
      if (!transcribed) return HttpResponse.json([failedAudio(11)])
      await new Promise<void>((resolve) => (refreshed = resolve))
      return HttpResponse.json([{ ...failedAudio(11), transcript_status: 'pending' }])
    }),
    http.post<PathParams, never, ChatMessage>('/api/conversations/:id/messages/:messageId/transcribe/', () => {
      transcribed = true
      return HttpResponse.json({ ...failedAudio(11), transcript_status: 'pending' })
    }),
  )
  mockScreen('laptop')
  renderApp('/mensagens')

  const button = await screen.findByRole('button', { name: 'Tentar novamente' })
  await userEvent.click(button)
  await waitFor(() => expect(refreshed).toBeDefined())
  expect(button).toBeDisabled()
  refreshed?.()
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Tentar novamente' })).not.toBeInTheDocument())
})
