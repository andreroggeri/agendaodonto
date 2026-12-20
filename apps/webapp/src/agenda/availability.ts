// When the Clinic is not open, for the Agenda to grey out: its working hours (as FullCalendar
// business hours) and its time off. She can still book over both. Dates are the browser's local
// time, like the rest of the Agenda.
import type { BusinessHoursInput } from '@fullcalendar/react'
import type { TimeOff, WorkingHours } from '../api/generated/model'
import { dayRange } from './appointments'

// The working hours as FullCalendar business hours: lunch is the gap between two ranges, and a
// weekday with none is closed. No working hours at all means they were never set up, so nothing
// is greyed out.
export function businessHours(workingHours: readonly WorkingHours[] = []): BusinessHoursInput {
  if (workingHours.length === 0) return false
  return workingHours.map((range) => ({
    // The API counts weekdays from Monday (0); FullCalendar from Sunday.
    daysOfWeek: [(range.weekday + 1) % 7],
    startTime: range.start_time,
    endTime: range.end_time,
  }))
}

// Whether the Clinic has working hours on Sunday (the API's weekday 6), so the Agenda shows it.
export const opensOnSunday = (workingHours: readonly WorkingHours[] = []) =>
  workingHours.some((range) => range.weekday === 6)

// "14:30:00" on `day`, local time.
function at(day: Date, time: string) {
  const [hours, minutes, seconds = 0] = time.split(':').map(Number)
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), hours, minutes, seconds)
}

// "2026-12-02": the API's date format, compared as text.
const isoDate = (day: Date) =>
  [day.getFullYear(), day.getMonth() + 1, day.getDate()].map((n) => String(n).padStart(2, '0')).join('-')

// The part of one time off on `day`, if any. One time off is one block: its start time applies to
// its first day and its end time to its last day; the days between are whole.
function timeOffOn(day: Date, off: TimeOff) {
  const date = isoDate(day)
  if (date < off.start_date || date > off.end_date) return []
  const { start: midnight, end: nextMidnight } = dayRange(day)
  const start = date === off.start_date && off.start_time ? at(day, off.start_time) : midnight
  const end = date === off.end_date && off.end_time ? at(day, off.end_time) : nextMidnight
  return start < end ? [{ start, end, label: off.label || 'Ausência' }] : []
}

export const timeOffBlocks = (day: Date, timeOff: readonly TimeOff[]) => timeOff.flatMap((off) => timeOffOn(day, off))
