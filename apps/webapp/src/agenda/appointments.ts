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
const STATUS_COLORS = {
  pending: statusTokens.pending,
  confirmed: statusTokens.confirmed,
  no_show: statusTokens.noShow,
  cancelled: statusTokens.cancelled,
} as const satisfies Record<Status, unknown>

export const DEFAULT_DURATION = 30
export const MIN_DURATION = 5
export const MAX_DURATION = 480

// Why a duration (minutes) can't be booked, or null when it can.
export const durationError = (v: unknown) =>
  typeof v === 'number' && Number.isInteger(v) && v >= MIN_DURATION && v <= MAX_DURATION
    ? null
    : `A duração vai de ${MIN_DURATION} a ${MAX_DURATION} minutos.`
const MINUTE = 60_000

export const minutesBetween = (start: Date, end: Date) => Math.round((end.getTime() - start.getTime()) / MINUTE)

export const statusOf = (appointment: Appointment): Status => appointment.status ?? 'pending'
export const durationOf = (appointment: Appointment) => appointment.duration ?? DEFAULT_DURATION
export const startOf = (appointment: Appointment) => new Date(appointment.start)
const endOf = (appointment: Appointment) => new Date(startOf(appointment).getTime() + durationOf(appointment) * MINUTE)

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

export const byStart = (appointments: readonly Appointment[]) =>
  [...appointments].sort((a, b) => startOf(a).getTime() - startOf(b).getTime() || a.id - b.id)

export const sameDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()

// Local midnight `days` days after `date`'s day.
export const addDays = (date: Date, days: number) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate() + days)

// Sunday to Saturday of the week holding `day`, at local midnight (a pt-BR week starts on Sunday,
// like the laptop calendar).
export function weekDays(day: Date) {
  const sunday = addDays(day, -day.getDay())
  return Array.from({ length: 7 }, (_, i) => addDays(sunday, i))
}

// How many Appointments `day` has, cancelled ones left out.
export const countOn = (appointments: readonly Appointment[], day: Date) =>
  appointments.filter((a) => statusOf(a) !== 'cancelled' && sameDay(startOf(a), day)).length

// Today's Appointments by start time. `next` is the first one still to happen or in progress
// (cancelled and no-show ones are skipped); `rest` is every other one, in order.
export function todaySchedule(appointments: readonly Appointment[], now: Date) {
  const sorted = byStart(appointments)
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

// What the calendar shows by default (DESIGN.md: 07:00–20:00, Sunday hidden unless the Clinic opens).
const CALENDAR_HOURS = { first: 7, last: 20 }
const SUNDAY = 0
const HOUR = 60 * MINUTE
const hhmm = (hour: number) => `${String(hour).padStart(2, '0')}:00:00`

// The calendar's hours and days: the defaults, widened so every loaded Appointment is drawn.
// Sunday shows when the Clinic opens on Sunday or an Appointment falls on one.
export function calendarBounds(appointments: readonly Appointment[], opensOnSunday = false) {
  let first = CALENDAR_HOURS.first
  let last = CALENDAR_HOURS.last
  for (const appointment of appointments) {
    const start = startOf(appointment)
    const midnight = dayRange(start).start
    first = Math.min(first, start.getHours())
    // Hours from the start's midnight to the end, capped at the end of that day.
    last = Math.max(last, Math.min(24, Math.ceil((endOf(appointment).getTime() - midnight.getTime()) / HOUR)))
  }
  return {
    slotMinTime: hhmm(first),
    slotMaxTime: hhmm(last),
    hiddenDays: opensOnSunday || appointments.some((a) => startOf(a).getDay() === SUNDAY) ? [] : [SUNDAY],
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
