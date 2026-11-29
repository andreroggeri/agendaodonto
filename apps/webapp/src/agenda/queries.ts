import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { getApiAppointmentsListQueryKey, useApiAppointmentsPartialUpdate } from '../api/generated/endpoints'
import type { Status } from './appointments'

// Refetches every Appointment list (today's cards and any calendar week) after a change.
export function useRefreshAppointments() {
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries({ queryKey: getApiAppointmentsListQueryKey() })
}

// One-tap status change from an Appointment card.
export function useSetStatus() {
  const update = useApiAppointmentsPartialUpdate()
  const refresh = useRefreshAppointments()
  const setStatus = async (id: number, status: Status) => {
    await update.mutateAsync({ id, data: { status } })
    await refresh()
  }
  return { setStatus, pending: update.isPending ? update.variables : undefined, error: update.isError }
}

const TICK_MS = 60_000

// The current time, updated every minute, so "Próximo" moves on as the day goes.
export function useNow() {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), TICK_MS)
    return () => clearInterval(timer)
  }, [])
  return now
}
