import { afterEach, describe, expect, it, vi } from 'vitest'
import { describeTimeOff, toRequest, toValues } from './time-off'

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

describe('describeTimeOff without a year', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
  })

  it('takes the current year from the São Paulo date, whatever the browser clock', () => {
    vi.stubEnv('TZ', 'UTC')
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2027-01-01T01:00:00Z')) // still 31/12/2026 in São Paulo
    expect(describeTimeOff({ ...base, start_date: '2027-01-02', end_date: '2027-01-02' })).toBe('02/01/2027')
    expect(describeTimeOff({ ...base, start_date: '2026-12-31', end_date: '2026-12-31' })).toBe('31/12')
  })
})

describe('toRequest', () => {
  const stored = {
    ...base,
    start_date: '2027-01-15',
    end_date: '2027-01-15',
    start_time: '09:30:15',
    end_time: '12:00:45',
  }

  it('keeps the stored seconds of a time she did not edit', () => {
    const values = { ...toValues(stored), start_time: '10:00', label: 'Curso' }
    expect(toRequest(values, stored)).toEqual({
      start_date: '2027-01-15',
      start_time: '10:00',
      end_date: '2027-01-15',
      end_time: '12:00:45',
      label: 'Curso',
    })
  })
})
