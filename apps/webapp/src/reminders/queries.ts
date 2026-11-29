import { useQueryClient } from '@tanstack/react-query'
import { getApiAppointmentsListQueryKey, getApiReminderRulesListQueryKey } from '../api/generated/endpoints'

// After a rule changes: the rules, and the Appointments whose Reminders were re-planned.
export function useRefreshReminderRules() {
  const queryClient = useQueryClient()
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: getApiReminderRulesListQueryKey() }),
      queryClient.invalidateQueries({ queryKey: getApiAppointmentsListQueryKey() }),
    ])
}
