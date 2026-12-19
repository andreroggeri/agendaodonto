import { useQueryClient } from '@tanstack/react-query'
import {
  getApiConversationsListQueryKey,
  getApiConversationsMessagesListQueryKey,
  getApiConversationsRetrieveQueryKey,
  getApiConversationsSummaryQueryKey,
  useApiCardReadsIgnore,
  useApiCardReadsRetry,
  useApiCardReadsSave,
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
  useApiMeRetrieve,
} from '../api/generated/endpoints'
import { ApiError } from '../api/fetcher'
import type { ApiConversationsListFilter, CardRead, ChatMessage } from '../api/generated/model'
import { sendFailure } from './schedulingAction'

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

// Drafts carry a scheduling action only while this is on; then sending one must confirm or drop it.
// `enabled` is undefined while /api/me/ is loading or failed: not known to be off.
export function useAiScheduling() {
  const me = useApiMeRetrieve()
  return {
    enabled: me.data?.ai_scheduling_enabled,
    failed: me.isError && !me.isFetching,
    retry: () => void me.refetch(),
  }
}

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

function useSendMutationOptions() {
  const refresh = useRefreshInbox()
  return {
    mutation: {
      onSuccess: (_data: unknown, { id }: { id: number }) => refresh(id, true),
      onError: (error: unknown, { id }: { id: number }) => {
        // After a booking the card must show the action as done, so a retry can't change it.
        if (error instanceof ApiError && (error.status === 409 || sendFailure(error).appointment)) return refresh(id)
      },
    },
  }
}

export const useSendReply = () => useApiConversationsMessagesCreate(useSendMutationOptions())

export const useSendSuggestion = () => useApiConversationsSuggestionsSend(useSendMutationOptions())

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

// Salvar, Ignorar and Tentar novamente write the answer into the thread at once, then refetch: the Patient's plan
// may have changed, and a pending read counts as awaiting reply, so the badge and the list change too.
export function useCardReview(conversationId: number) {
  const qc = useQueryClient()
  const messagesKey = getApiConversationsMessagesListQueryKey(conversationId)
  const refresh = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: messagesKey }),
      qc.invalidateQueries({ queryKey: getApiConversationsRetrieveQueryKey(conversationId) }),
      qc.invalidateQueries({ queryKey: getApiConversationsListQueryKey() }),
      qc.invalidateQueries({ queryKey: getApiConversationsSummaryQueryKey() }),
    ])
  const options = {
    mutation: {
      onSuccess: (read: CardRead) => {
        qc.setQueryData<ChatMessage[]>(messagesKey, (messages) =>
          messages?.map((m) => (m.card_read?.id === read.id ? { ...m, card_read: read } : m)),
        )
        void refresh()
      },
      onError: (error: unknown) => {
        if (error instanceof ApiError && error.status === 409) void refresh()
      },
    },
  }
  return {
    save: useApiCardReadsSave(options),
    ignore: useApiCardReadsIgnore(options),
    retry: useApiCardReadsRetry(options),
  }
}
