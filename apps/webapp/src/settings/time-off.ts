import type { TimeOff, TimeOffRequest } from '../api/generated/model'

// A time off as the form edits it. Dates are "YYYY-MM-DD" and times "HH:MM", as date and time
// inputs give them; an empty time means the whole day.
export type TimeOffValues = {
  start_date: string
  start_time: string
  end_date: string
  end_time: string
  label: string
}

export const LABEL_MAX_LENGTH = 100

export const EMPTY_TIME_OFF: TimeOffValues = { start_date: '', start_time: '', end_date: '', end_time: '', label: '' }

export function toValues(t: TimeOff): TimeOffValues {
  return {
    start_date: t.start_date,
    start_time: t.start_time?.slice(0, 5) ?? '',
    end_date: t.end_date,
    end_time: t.end_time?.slice(0, 5) ?? '',
    label: t.label ?? '',
  }
}

export function toRequest(v: TimeOffValues): TimeOffRequest {
  return {
    start_date: v.start_date,
    start_time: v.start_time || null,
    end_date: v.end_date || v.start_date,
    end_time: v.end_time || null,
    label: v.label.trim(),
  }
}

// Time off that hasn't ended by today (São Paulo date), kept in the API's order (by start).
export function upcomingTimeOff(list: TimeOff[], now = new Date()): TimeOff[] {
  const today = now.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
  return list.filter((t) => t.end_date >= today)
}

// Errors keyed by field. Start time belongs to the first day and end time to the last day.
export function validateTimeOff(v: TimeOffValues): Partial<Record<keyof TimeOffValues, string>> {
  const errors: Partial<Record<keyof TimeOffValues, string>> = {}
  if (!v.start_date) errors.start_date = 'Informe o primeiro dia.'
  else if (v.end_date && v.end_date < v.start_date) errors.end_date = 'O último dia não pode ser antes do primeiro.'
  else if ((v.end_date || v.start_date) === v.start_date && v.start_time && v.end_time && v.end_time <= v.start_time)
    errors.end_time = 'O fim deve ser depois do início.'
  return errors
}

// "15/01", with the year only when it isn't the current one.
function day(iso: string, thisYear: number): string {
  const [y, m, d] = iso.split('-')
  return Number(y) === thisYear ? `${d}/${m}` : `${d}/${m}/${y}`
}

// One line in pt-BR: "20/01 a 24/01 · Férias", "15/01, 14:00 às 18:00 · Curso".
export function describeTimeOff(t: TimeOff, thisYear = new Date().getFullYear()): string {
  const start = t.start_time?.slice(0, 5)
  const end = t.end_time?.slice(0, 5)
  let when: string
  if (t.start_date === t.end_date) {
    when = day(t.start_date, thisYear)
    if (start && end) when += `, ${start} às ${end}`
    else if (start) when += `, a partir das ${start}`
    else if (end) when += `, até as ${end}`
  } else {
    when = `${day(t.start_date, thisYear)}${start ? ` ${start}` : ''} a ${day(t.end_date, thisYear)}${end ? ` ${end}` : ''}`
  }
  return t.label ? `${when} · ${t.label}` : when
}
