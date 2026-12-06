import { useQueryClient, type Query } from '@tanstack/react-query'
import { ApiError } from '../api/fetcher'
import {
  getApiWhatsappQrQueryKey,
  getApiWhatsappStatusQueryKey,
  useApiWhatsappStatus,
} from '../api/generated/endpoints'
import type { MessagingError, WhatsAppStatus } from '../api/generated/model'

// While pairing the QR changes every few seconds; the banner only needs to notice a drop.
export const PAIRING_POLL_MS = 3_000
export const BANNER_POLL_MS = 60_000

const FALLBACK_ERROR = 'Não foi possível falar com o WhatsApp. Tente novamente em alguns minutos.'

// The API's 503/502 bodies carry a message written for the Dentist.
export function messagingErrorText(error: unknown): string {
  const detail = error instanceof ApiError ? (error.data as Partial<MessagingError> | undefined)?.detail : undefined
  return typeof detail === 'string' ? detail : FALLBACK_ERROR
}

export function isConnected(query: Query<WhatsAppStatus, ApiError<MessagingError>>) {
  return query.state.status === 'success' && query.state.data?.state === 'connected'
}

// The page polls every 3s, so it skips retries and shows a failure at once. The banner keeps the
// app's default retries, so one blip doesn't show it on every screen for a minute.
// Both share one cache entry, so the banner turns its query off on the page (see SessionBanner).
export function useWhatsAppStatus(
  refetchInterval: number | ((query: Query<WhatsAppStatus, ApiError<MessagingError>>) => number | false),
  options: { retry?: false; enabled?: boolean } = {},
) {
  return useApiWhatsappStatus({ query: { refetchInterval, ...options } })
}

export function useRefreshWhatsApp() {
  const queryClient = useQueryClient()
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: getApiWhatsappStatusQueryKey() }),
      queryClient.invalidateQueries({ queryKey: getApiWhatsappQrQueryKey() }),
    ])
}
