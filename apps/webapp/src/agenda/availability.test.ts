import { describe, expect, it } from 'vitest'
import type { TimeOff, WorkingHours } from '../api/generated/model'
import { blockedTimes } from './availability'

// Local times in December 2026. The 2nd is a Wednesday (API weekday 2).
const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute)
const WEDNESDAY = 2

const range = (weekday: WorkingHours['weekday'], start_time: string, end_time: string): WorkingHours => ({
  weekday,
  start_time,
  end_time,
})

let nextId = 1
const timeOff = (extra: Partial<TimeOff> & Pick<TimeOff, 'start_date' | 'end_date'>): TimeOff => ({
  id: nextId++,
  start_time: null,
  end_time: null,
  label: '',
  ...extra,
})

const spans = (blocked: ReturnType<typeof blockedTimes>) => blocked.map(({ start, end }) => [start, end])

describe('blockedTimes, working hours', () => {
  it('closes the hours around the ranges, lunch included', () => {
    const week = [range(WEDNESDAY, '13:00:00', '18:00:00'), range(WEDNESDAY, '08:00:00', '12:00:00')]

    const blocked = blockedTimes(at(2, 0), week, [])

    expect(spans(blocked)).toEqual([
      [at(2, 0), at(2, 8)],
      [at(2, 12), at(2, 13)],
      [at(2, 18), at(3, 0)],
    ])
    expect(blocked.every((b) => b.kind === 'closed')).toBe(true)
  })

  it('closes the whole day on a weekday with no ranges', () => {
    // Thursday 3 December has none.
    expect(spans(blockedTimes(at(3, 0), [range(WEDNESDAY, '08:00:00', '12:00:00')], []))).toEqual([
      [at(3, 0), at(4, 0)],
    ])
  })

  it('maps the API weekday, Monday first, to the right day', () => {
    // Sunday 6 December is API weekday 6.
    expect(spans(blockedTimes(at(6, 0), [range(6, '09:00:00', '12:00:00')], []))).toEqual([
      [at(6, 0), at(6, 9)],
      [at(6, 12), at(7, 0)],
    ])
  })

  it('closes nothing while no working hours are set up', () => {
    expect(blockedTimes(at(2, 0), [], [])).toEqual([])
  })
})

describe('blockedTimes, time off', () => {
  it('blocks the whole day when it has no times', () => {
    const blocked = blockedTimes(at(2, 0), [], [timeOff({ start_date: '2026-12-02', end_date: '2026-12-02' })])

    expect(blocked).toEqual([{ start: at(2, 0), end: at(3, 0), kind: 'timeOff', label: 'Ausência' }])
  })

  it('is one block over several days: start time on the first day, end time on the last', () => {
    const off = timeOff({
      start_date: '2026-12-01',
      end_date: '2026-12-03',
      start_time: '14:00:00',
      end_time: '10:30:00',
      label: 'Congresso',
    })
    const on = (day: number) => spans(blockedTimes(at(day, 0), [], [off]))

    expect(spans(blockedTimes(new Date(2026, 10, 30), [], [off]))).toEqual([]) // 30 November
    expect(on(1)).toEqual([[at(1, 14), at(2, 0)]])
    expect(on(2)).toEqual([[at(2, 0), at(3, 0)]])
    expect(on(3)).toEqual([[at(3, 0), at(3, 10, 30)]])
    expect(on(4)).toEqual([])
    expect(blockedTimes(at(1, 0), [], [off])[0].label).toBe('Congresso')
  })

  it('blocks part of a single day', () => {
    const off = timeOff({
      start_date: '2026-12-02',
      end_date: '2026-12-02',
      start_time: '15:00:00',
      end_time: '17:00:00',
    })

    expect(spans(blockedTimes(at(2, 0), [], [off]))).toEqual([[at(2, 15), at(2, 17)]])
  })

  it('comes on top of the closed hours', () => {
    const off = timeOff({
      start_date: '2026-12-02',
      end_date: '2026-12-02',
      start_time: '09:00:00',
      end_time: '10:00:00',
    })

    const kinds = blockedTimes(at(2, 0), [range(WEDNESDAY, '08:00:00', '18:00:00')], [off]).map((b) => b.kind)

    expect(kinds).toEqual(['closed', 'closed', 'timeOff'])
  })
})
