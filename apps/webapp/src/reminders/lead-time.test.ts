import { describe, expect, it } from 'vitest'
import { formatLeadTime, fromLeadTime, toLeadTime } from './lead-time'

describe('lead time', () => {
  it.each([
    [1440, '1 dia antes'],
    [2880, '2 dias antes'],
    [60, '1 hora antes'],
    [180, '3 horas antes'],
    [90, '90 minutos antes'],
    [1, '1 minuto antes'],
  ])('%i minutes reads as "%s"', (minutes, text) => {
    expect(formatLeadTime(minutes)).toBe(text)
  })

  it('splits minutes into the largest whole unit', () => {
    expect(toLeadTime(2880)).toEqual({ amount: 2, unit: 'days' })
    expect(toLeadTime(120)).toEqual({ amount: 2, unit: 'hours' })
    expect(toLeadTime(1500)).toEqual({ amount: 25, unit: 'hours' })
    expect(toLeadTime(45)).toEqual({ amount: 45, unit: 'minutes' })
  })

  it('turns an amount and unit back into minutes', () => {
    expect(fromLeadTime({ amount: 2, unit: 'days' })).toBe(2880)
    expect(fromLeadTime({ amount: 3, unit: 'hours' })).toBe(180)
    expect(fromLeadTime({ amount: 30, unit: 'minutes' })).toBe(30)
  })
})
