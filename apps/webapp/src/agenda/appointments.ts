// Plain functions over the API's Appointments: status labels and colors, times, today's order,
// and the mapping to and from FullCalendar events. Dates are the browser's local time.
import type { EventInput } from '@fullcalendar/react'
import type { Appointment, AppointmentStatusEnum } from '../api/generated/model'
import { status as statusTokens } from '../tokens'

export type Status = AppointmentStatusEnum

export const STATUS_LABEL: Record<Status, string> = {
  pending: 'Pendente',
  confirmed: 'Confirmada',
  no_show: 'Faltou',
  cancelled: 'Cancelada',
}

// The fixed status colors from DESIGN.md.
export const STATUS_COLORS = {
  pending: statusTokens.pending,
  confirmed: statusTokens.confirmed,
  no_show: statusTokens.noShow,
  cancelled: statusTokens.cancelled,
} as const satisfies Record<Status, unknown>

export const DEFAULT_DURATION = 30
const MINUTE = 60_000

export const minutesBetween = (start: Date, end: Date) => Math.round((end.getTime() - start.getTime()) / MINUTE)

export const statusOf = (appointment: Appointment): Status => appointment.status ?? 'pending'
export const durationOf = (appointment: Appointment) => appointment.duration ?? DEFAULT_DURATION
export const startOf = (appointment: Appointment) => new Date(appointment.start)
export const endOf = (appointment: Appointment) => new Date(startOf(appointment).getTime() + durationOf(appointment) * MINUTE)

// "09:00"
export const formatTime = (date: Date) => date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })

// "sexta-feira, 4 de dezembro"
export const formatLongDate = (date: Date) =>
  date.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })

// Local midnight of `date`, and of the day after: the range for one day's Appointments.
export function dayRange(date: Date) {
  const start = new Date(date.getFullYear(), date.getMonth(), date.getDate())
  const end = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1)
  return { start, end }
}

// Today's Appointments by start time. `next` is the first one still to happen or in progress
// (cancelled and no-show ones are skipped); `rest` is every other one, in order.
export function todaySchedule(appointments: readonly Appointment[], now: Date) {
  const sorted = [...appointments].sort((a, b) => startOf(a).getTime() - startOf(b).getTime() || a.id - b.id)
  const next =
    sorted.find((a) => ['pending', 'confirmed'].includes(statusOf(a)) && endOf(a).getTime() > now.getTime()) ?? null
  return { next, rest: sorted.filter((a) => a !== next) }
}

export function toCalendarEvent(appointment: Appointment, cancelledClass?: string): EventInput {
  const status = statusOf(appointment)
  const colors = STATUS_COLORS[status]
  return {
    id: String(appointment.id),
    title: appointment.patient_name,
    start: startOf(appointment),
    end: endOf(appointment),
    color: colors.solid,
    contrastColor: colors.onSolid,
    className: status === 'cancelled' ? cancelledClass : undefined,
  }
}

// The PATCH body after an event is dragged or resized in the calendar.
export function movedTimes(event: { start: Date | null; end: Date | null }) {
  if (!event.start) throw new Error('A timed event always has a start.')
  const end = event.end ?? new Date(event.start.getTime() + DEFAULT_DURATION * MINUTE)
  return { start: event.start.toISOString(), duration: minutesBetween(event.start, end) }
}

// The next half hour from `now`: where "+ Consulta" puts a new Appointment by default.
export function nextSlot(now: Date) {
  const slot = new Date(now)
  slot.setSeconds(0, 0)
  slot.setMinutes(slot.getMinutes() < 30 ? 30 : 60)
  return slot
}
