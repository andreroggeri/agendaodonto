import type { WorkingHours, WorkingHoursRequest, WorkingWeek } from '../api/generated/model'

// The week as the form edits it: one list of ranges per weekday, Monday (0) to Sunday (6).
// Times are "HH:MM", as a time input gives them. A day with no ranges is closed.
export type Range = { start: string; end: string }
export type Week = Range[][]

export const WEEKDAYS = ['Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado', 'Domingo'] as const

export function toWeek({ ranges }: WorkingWeek): Week {
  const week: Week = WEEKDAYS.map(() => [])
  for (const r of ranges) week[r.weekday].push({ start: r.start_time.slice(0, 5), end: r.end_time.slice(0, 5) })
  for (const day of week) day.sort((a, b) => a.start.localeCompare(b.start))
  return week
}

export function toRanges(week: Week): WorkingHoursRequest[] {
  return week.flatMap((day, weekday) =>
    day.map((r) => ({ weekday: weekday as WorkingHours['weekday'], start_time: r.start, end_time: r.end })),
  )
}

const toMinutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5))
const toTime = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
// Time inputs step by 5 minutes, so generated times stay on that grid and end by 23:55.
const LAST_MINUTE = 23 * 60 + 55
const roundUp = (minutes: number) => Math.ceil(minutes / 5) * 5

// A new range starts 2 hours after the day's latest end (the gap is lunch) and lasts 4 hours,
// so 08:00–12:00 is followed by 14:00–18:00. An empty day starts with 08:00–12:00.
// Returns null when nothing fits after the latest end.
export function nextRange(day: Range[]): Range | null {
  const ends = day.filter((r) => r.end).map((r) => toMinutes(r.end))
  if (!ends.length) return { start: '08:00', end: '12:00' }
  const latest = Math.max(...ends)
  if (roundUp(latest) >= LAST_MINUTE) return null
  const start = Math.min(roundUp(latest + 120), LAST_MINUTE - 5)
  return { start: toTime(start), end: toTime(Math.min(start + 240, LAST_MINUTE)) }
}

// Form errors keyed by field path ("days.0.1.end"). Touching ranges (12:00 to 12:00) are allowed.
export function validateWeek(week: Week): Record<string, string> {
  const errors: Record<string, string> = {}
  week.forEach((day, d) => {
    day.forEach((r, i) => {
      const path = `days.${d}.${i}`
      if (!r.start) errors[`${path}.start`] = 'Informe o início.'
      if (!r.end) errors[`${path}.end`] = 'Informe o fim.'
      else if (r.start && r.end <= r.start) errors[`${path}.end`] = 'O fim deve ser depois do início.'
      else if (day.some((o, j) => j !== i && o.start && o.end && r.start < o.end && o.start < r.end))
        errors[`${path}.start`] = 'Este horário se sobrepõe a outro do mesmo dia.'
    })
  })
  return errors
}
