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

// A new range goes after the day's last one: morning first, then afternoon (the gap is lunch).
export function nextRange(day: Range[]): Range {
  return day.length ? { start: '14:00', end: '18:00' } : { start: '08:00', end: '12:00' }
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
