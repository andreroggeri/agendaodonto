import { useQueryClient } from '@tanstack/react-query'
import {
  getApiConversationsListQueryKey,
  getApiConversationsMessagesListQueryKey,
  getApiConversationsRetrieveQueryKey,
  getApiConversationsSummaryQueryKey,
  useApiConversationsList,
  useApiConversationsMessagesCreate,
  useApiConversationsMessagesList,
  useApiConversationsMessagesTranscribe,
  useApiConversationsPartialUpdate,
  useApiConversationsRetrieve,
  useApiConversationsSuggestionsDismiss,
  useApiConversationsSuggestionsGenerate,
  useApiConversationsSuggestionsSend,
  useApiConversationsSummary,
} from '../api/generated/endpoints'
import { ApiError } from '../api/fetcher'
import type { ApiConversationsListFilter } from '../api/generated/model'

const ACTIVE_MS = 5_000
const IDLE_MS = 30_000
const POLL = { refetchInterval: ACTIVE_MS, refetchIntervalInBackground: false } as const

export const useConversations = (args: { filter?: ApiConversationsListFilter; search?: string; patientId?: number }) =>
  useApiConversationsList(
    {
      // A Patient deep-link sends no inbox filter, so the API also returns a muted Conversation.
      ...(args.filter && !args.patientId ? { filter: args.filter } : {}),
      ...(args.search?.trim() ? { search: args.search.trim() } : {}),
      ...(args.patientId ? { patient_id: args.patientId } : {}),
    },
    { query: POLL },
  )

// One conversation by id, whatever the list filter. Muted ones too, for deep links.
export const useConversation = (id: number | null, enabled: boolean) =>
  useApiConversationsRetrieve(id ?? 0, { query: { enabled: enabled && id !== null, ...POLL } })

export const useConversationMessages = (id: number | null) =>
  useApiConversationsMessagesList(id ?? 0, { query: { enabled: id !== null, ...POLL } })

export const useAwaitingReplySummary = (isOnMessages: boolean) =>
  useApiConversationsSummary({
    query: { refetchInterval: isOnMessages ? ACTIVE_MS : IDLE_MS, refetchIntervalInBackground: false },
  })

export function useToggleMute() {
  const qc = useQueryClient()
  return useApiConversationsPartialUpdate({
    mutation: {
      onSuccess: (_data, vars) => {
        void qc.invalidateQueries({ queryKey: getApiConversationsListQueryKey() })
        void qc.invalidateQueries({ queryKey: getApiConversationsRetrieveQueryKey(vars.id) })
        void qc.invalidateQueries({ queryKey: getApiConversationsSummaryQueryKey() })
      },
    },
  })
}

function useRefreshInbox() {
  const qc = useQueryClient()
  return (id: number, sent = false) =>
    Promise.all([
      qc.invalidateQueries({ queryKey: getApiConversationsRetrieveQueryKey(id) }),
      qc.invalidateQueries({ queryKey: getApiConversationsListQueryKey() }),
      ...(sent
        ? [
            qc.invalidateQueries({ queryKey: getApiConversationsMessagesListQueryKey(id) }),
            qc.invalidateQueries({ queryKey: getApiConversationsSummaryQueryKey() }),
          ]
        : []),
    ])
}

export function useSendReply() {
  const refresh = useRefreshInbox()
  return useApiConversationsMessagesCreate({
    mutation: {
      onSuccess: (_data, { id }) => refresh(id, true),
      onError: (error, { id }) => {
        if (error instanceof ApiError && error.status === 409) return refresh(id)
      },
    },
  })
}

export function useSendSuggestion() {
  const refresh = useRefreshInbox()
  return useApiConversationsSuggestionsSend({
    mutation: {
      onSuccess: (_data, { id }) => refresh(id, true),
      onError: (error, { id }) => {
        if (error instanceof ApiError && error.status === 409) return refresh(id)
      },
    },
  })
}

export function useSuggestionActions() {
  const refresh = useRefreshInbox()
  const generate = useApiConversationsSuggestionsGenerate({
    mutation: { onSuccess: (_data, { id }) => refresh(id) },
  })
  const dismiss = useApiConversationsSuggestionsDismiss({
    mutation: {
      onSuccess: (_data, { id }) => refresh(id),
      onError: (error, { id }) => {
        if (error instanceof ApiError && error.status === 409) return refresh(id)
      },
    },
  })
  return { generate, dismiss }
}

export function useRetryTranscription() {
  const qc = useQueryClient()
  return useApiConversationsMessagesTranscribe({
    mutation: {
      // Settle only after the refresh, so the retry button never re-enables over a stale "failed".
      onSuccess: (_data, vars) => qc.invalidateQueries({ queryKey: getApiConversationsMessagesListQueryKey(vars.id) }),
    },
  })
}
