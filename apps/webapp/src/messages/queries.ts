import { useApiConversationsSummary } from '../api/generated/endpoints'

const ACTIVE_MS = 5_000
const IDLE_MS = 30_000

export const useAwaitingReplySummary = (isOnMessages: boolean) =>
  useApiConversationsSummary({
    query: { refetchInterval: isOnMessages ? ACTIVE_MS : IDLE_MS, refetchIntervalInBackground: false },
  })
