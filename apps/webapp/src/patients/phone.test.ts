import { describe, expect, it } from 'vitest'
import { formatPhone } from './phone'

describe('formatPhone', () => {
  it.each([
    ['+5511912345678', '(11) 91234-5678'],
    ['+551130000000', '(11) 3000-0000'],
    ['+14155550000', '+14155550000'],
    ['(11) 1234', '(11) 1234'],
  ])('%s -> %s', (stored, shown) => {
    expect(formatPhone(stored)).toBe(shown)
  })
})
