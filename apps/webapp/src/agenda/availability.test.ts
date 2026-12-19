import { describe, expect, it } from 'vitest'
import type { TimeOff } from '../api/generated/model'
import { businessHours, timeOffBlocks } from './availability'

// Local times in December 2026.
const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute)

let nextId = 1
const timeOff = (extra: Partial<TimeOff> & Pick<TimeOff, 'start_date' | 'end_date'>): TimeOff => ({
  id: nextId++,
  start_time: null,
  end_time: null,
  label: '',
  ...extra,
})

const spans = (blocks: ReturnType<typeof timeOffBlocks>) => blocks.map(({ start, end }) => [start, end])

describe('businessHours', () => {
  it('maps each range to its weekday, Monday first in the API, Sunday first in FullCalendar', () => {
    expect(
      businessHours([
        { weekday: 0, start_time: '08:00:00', end_time: '12:00:00' },
        { weekday: 0, start_time: '13:00:00', end_time: '18:00:00' },
        { weekday: 6, start_time: '09:00:00', end_time: '12:00:00' },
      ]),
    ).toEqual([
      { daysOfWeek: [1], startTime: '08:00:00', endTime: '12:00:00' },
      { daysOfWeek: [1], startTime: '13:00:00', endTime: '18:00:00' },
      { daysOfWeek: [0], startTime: '09:00:00', endTime: '12:00:00' },
    ])
  })

  it('greys nothing while no working hours are set up', () => {
    expect(businessHours([])).toBe(false)
    expect(businessHours(undefined)).toBe(false)
  })
})

describe('timeOffBlocks', () => {
  it('blocks the whole day when it has no times', () => {
    const blocks = timeOffBlocks(at(2, 0), [timeOff({ start_date: '2026-12-02', end_date: '2026-12-02' })])

    expect(blocks).toEqual([{ start: at(2, 0), end: at(3, 0), label: 'Ausência' }])
  })

  it('is one block over several days: start time on the first day, end time on the last', () => {
    const off = timeOff({
      start_date: '2026-12-01',
      end_date: '2026-12-03',
      start_time: '14:00:00',
      end_time: '10:30:00',
      label: 'Congresso',
    })
    const on = (day: number) => spans(timeOffBlocks(at(day, 0), [off]))

    expect(spans(timeOffBlocks(new Date(2026, 10, 30), [off]))).toEqual([]) // 30 November
    expect(on(1)).toEqual([[at(1, 14), at(2, 0)]])
    expect(on(2)).toEqual([[at(2, 0), at(3, 0)]])
    expect(on(3)).toEqual([[at(3, 0), at(3, 10, 30)]])
    expect(on(4)).toEqual([])
    expect(timeOffBlocks(at(1, 0), [off])[0].label).toBe('Congresso')
  })

  it('blocks part of a single day', () => {
    const off = timeOff({
      start_date: '2026-12-02',
      end_date: '2026-12-02',
      start_time: '15:00:00',
      end_time: '17:00:00',
    })

    expect(spans(timeOffBlocks(at(2, 0), [off]))).toEqual([[at(2, 15), at(2, 17)]])
  })

  it('keeps the seconds of its times', () => {
    const off = timeOff({
      start_date: '2026-12-02',
      end_date: '2026-12-02',
      start_time: '14:30:15',
      end_time: '14:30:45',
    })

    expect(spans(timeOffBlocks(at(2, 0), [off]))).toEqual([
      [new Date(2026, 11, 2, 14, 30, 15), new Date(2026, 11, 2, 14, 30, 45)],
    ])
  })
})
