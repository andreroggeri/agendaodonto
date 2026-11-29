import { useQueryClient } from '@tanstack/react-query'
import { getApiPatientsListQueryKey } from '../api/generated/endpoints'

// Refetches every Patient list (any search or page) after a change.
export function useRefreshPatients() {
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries({ queryKey: getApiPatientsListQueryKey() })
}
