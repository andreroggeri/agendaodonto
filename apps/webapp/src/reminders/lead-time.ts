// A Reminder rule's lead time is stored in minutes and shown in the largest whole unit.

export type LeadUnit = 'days' | 'hours' | 'minutes'
export type LeadTime = { amount: number; unit: LeadUnit }

export const UNIT_MINUTES: Record<LeadUnit, number> = { days: 24 * 60, hours: 60, minutes: 1 }
const UNIT_NAMES: Record<LeadUnit, [string, string]> = {
  days: ['dia', 'dias'],
  hours: ['hora', 'horas'],
  minutes: ['minuto', 'minutos'],
}
export const UNIT_OPTIONS = (['minutes', 'hours', 'days'] as const).map((unit) => ({
  value: unit,
  label: UNIT_NAMES[unit][1],
}))

// The API's limit: 30 days.
export const MAX_LEAD_MINUTES = 30 * UNIT_MINUTES.days

export function toLeadTime(minutes: number): LeadTime {
  const unit = (['days', 'hours'] as const).find((u) => minutes % UNIT_MINUTES[u] === 0) ?? 'minutes'
  return { amount: minutes / UNIT_MINUTES[unit], unit }
}

export const fromLeadTime = ({ amount, unit }: LeadTime) => amount * UNIT_MINUTES[unit]

// "1 dia antes", "3 horas antes", "90 minutos antes"
export function formatLeadTime(minutes: number) {
  const { amount, unit } = toLeadTime(minutes)
  return `${amount} ${UNIT_NAMES[unit][amount === 1 ? 0 : 1]} antes`
}
