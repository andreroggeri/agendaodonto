import {
  useApiConversationsList,
  useApiConversationsMessagesList,
  useApiConversationsSummary,
} from '../api/generated/endpoints'
import type { ApiConversationsListFilter } from '../api/generated/model'

const ACTIVE_MS = 5_000
const IDLE_MS = 30_000
const POLL = { refetchInterval: ACTIVE_MS, refetchIntervalInBackground: false } as const

export const useConversations = (args: { filter?: ApiConversationsListFilter; search?: string; patientId?: number }) =>
  useApiConversationsList(
    {
      ...(args.filter ? { filter: args.filter } : {}),
      ...(args.search?.trim() ? { search: args.search.trim() } : {}),
      ...(args.patientId ? { patient_id: args.patientId } : {}),
    },
    { query: POLL },
  )

export const useConversationMessages = (id: number | null) =>
  useApiConversationsMessagesList(id ?? 0, { query: { enabled: id !== null, ...POLL } })

export const useAwaitingReplySummary = (isOnMessages: boolean) =>
  useApiConversationsSummary({
    query: { refetchInterval: isOnMessages ? ACTIVE_MS : IDLE_MS, refetchIntervalInBackground: false },
  })
