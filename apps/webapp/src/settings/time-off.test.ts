import { describe, expect, it } from 'vitest'
import { describeTimeOff } from './time-off'

const base = { id: 1, label: '' }

describe('describeTimeOff', () => {
  it.each([
    [{ start_date: '2027-01-15', end_date: '2027-01-15' }, '15/01'],
    [{ start_date: '2027-01-15', end_date: '2027-01-15', start_time: '14:00:00' }, '15/01, a partir das 14:00'],
    [{ start_date: '2027-01-15', end_date: '2027-01-15', end_time: '12:00:00' }, '15/01, até as 12:00'],
    [{ start_date: '2027-01-20', end_date: '2027-01-24', start_time: '14:00:00' }, '20/01 14:00 a 24/01'],
    [{ start_date: '2026-12-28', end_date: '2027-01-02' }, '28/12/2026 a 02/01'],
  ])('describes %o as %s', (t, text) => {
    expect(describeTimeOff({ ...base, ...t }, 2027)).toBe(text)
  })
})
