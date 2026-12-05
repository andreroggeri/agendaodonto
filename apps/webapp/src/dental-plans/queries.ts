import { useQueryClient } from '@tanstack/react-query'
import { getApiDentalPlansListQueryKey } from '../api/generated/endpoints'

// Refetches every Dental plan list after a change.
export function useRefreshDentalPlans() {
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries({ queryKey: getApiDentalPlansListQueryKey() })
}
