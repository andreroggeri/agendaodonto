import { describe, expect, it } from 'vitest'
import { describePreview } from './preview'

const none = { planned: 0, rescheduled: 0, skipped: 0, cancelled: 0 }

describe('describePreview', () => {
  it('lists the non-zero buckets, plural or singular', () => {
    expect(describePreview({ ...none, rescheduled: 12, cancelled: 3, skipped: 2 })).toBe(
      '12 reagendados, 3 cancelados, 2 ignorados',
    )
    expect(describePreview({ planned: 1, rescheduled: 1, cancelled: 1, skipped: 1 })).toBe(
      '1 planejado, 1 reagendado, 1 cancelado, 1 ignorado',
    )
  })

  it('is null when nothing changes', () => {
    expect(describePreview(none)).toBeNull()
  })
})
