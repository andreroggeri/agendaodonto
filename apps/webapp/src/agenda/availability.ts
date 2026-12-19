// Which times of a day the Clinic is not open: outside its working hours (lunch and closed
// weekdays included) and during time off. The Agenda greys these out but still lets her book over
// them. Dates are the browser's local time, like the rest of the Agenda.
import type { TimeOff, WorkingHours } from '../api/generated/model'
import { dayRange } from './appointments'

type BlockedTime = { start: Date; end: Date; kind: 'closed' | 'timeOff'; label?: string }

// "14:30:00" on `day`, local time.
function at(day: Date, time: string) {
  const [hours, minutes] = time.split(':').map(Number)
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), hours, minutes)
}

// The API counts weekdays from Monday (0); Date.getDay() from Sunday.
const apiWeekday = (day: Date) => (day.getDay() + 6) % 7

// "2026-12-02": the API's date format, compared as text.
const isoDate = (day: Date) =>
  [day.getFullYear(), day.getMonth() + 1, day.getDate()].map((n) => String(n).padStart(2, '0')).join('-')

export function blockedTimes(day: Date, workingHours: readonly WorkingHours[], timeOff: readonly TimeOff[]) {
  const { start: midnight, end: nextMidnight } = dayRange(day)
  const blocked: BlockedTime[] = []

  // No working hours at all means they were never set up, so nothing is closed.
  if (workingHours.length > 0) {
    const open = workingHours
      .filter((range) => range.weekday === apiWeekday(day))
      .map((range) => ({ start: at(day, range.start_time), end: at(day, range.end_time) }))
      .sort((a, b) => a.start.getTime() - b.start.getTime())
    let closedFrom = midnight
    for (const range of open) {
      if (range.start > closedFrom) blocked.push({ start: closedFrom, end: range.start, kind: 'closed' })
      if (range.end > closedFrom) closedFrom = range.end
    }
    if (closedFrom < nextMidnight) blocked.push({ start: closedFrom, end: nextMidnight, kind: 'closed' })
  }

  // One time off is one block: its start time applies to its first day and its end time to its
  // last day; the days between are whole.
  const date = isoDate(day)
  for (const off of timeOff) {
    if (date < off.start_date || date > off.end_date) continue
    const start = date === off.start_date && off.start_time ? at(day, off.start_time) : midnight
    const end = date === off.end_date && off.end_time ? at(day, off.end_time) : nextMidnight
    if (start < end) blocked.push({ start, end, kind: 'timeOff', label: off.label || 'Ausência' })
  }
  return blocked
}
