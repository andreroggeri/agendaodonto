import type { ReminderRulePreview } from '../api/generated/model'

// Buckets as the API counts them (backend reminders/planning.py, preview_bucket).
const BUCKETS: [keyof ReminderRulePreview, string, string][] = [
  ['planned', 'planejado', 'planejados'],
  ['rescheduled', 'reagendado', 'reagendados'],
  ['cancelled', 'cancelado', 'cancelados'],
  ['skipped', 'ignorado', 'ignorados'],
]

// "12 reagendados, 3 cancelados, 2 ignorados"; null when nothing changes.
export function describePreview(preview: ReminderRulePreview): string | null {
  const parts = BUCKETS.filter(([key]) => preview[key] > 0).map(
    ([key, one, many]) => `${preview[key]} ${preview[key] === 1 ? one : many}`,
  )
  return parts.length ? parts.join(', ') : null
}
