import { useQueryClient } from '@tanstack/react-query'
import { getApiDentalPlansListQueryKey } from '../api/generated/endpoints'

export const NAME_MAX_LENGTH = 100

export const validateName = (name: string) => (name.trim() ? null : 'Informe o nome do convênio.')

// Refetches the list after any change.
export function useRefreshDentalPlans() {
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries({ queryKey: getApiDentalPlansListQueryKey() })
}
