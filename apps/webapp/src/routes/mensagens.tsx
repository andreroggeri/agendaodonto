import { createFileRoute } from '@tanstack/react-router'
import { MessagesScreen } from '../messages/MessagesScreen'

const intParam = (v: unknown) => (Number.isInteger(Number(v)) && Number(v) > 0 ? Number(v) : undefined)

type MessagesSearch = { patientId?: number; conversationId?: number }

export const Route = createFileRoute('/mensagens')({
  validateSearch: (s: Record<string, unknown>): MessagesSearch => ({
    patientId: intParam(s.patientId),
    conversationId: intParam(s.conversationId),
  }),
  component: () => {
    const { patientId, conversationId } = Route.useSearch()
    const key = `${patientId ?? ''}-${conversationId ?? ''}`
    return <MessagesScreen key={key} initialPatientId={patientId} initialConversationId={conversationId} />
  },
})
