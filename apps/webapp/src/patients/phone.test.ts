import { describe, expect, it } from 'vitest'
import { contactLinks, formatPhone } from './phone'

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

describe('contactLinks', () => {
  it('links an E.164 phone to the dialer and to WhatsApp', () => {
    expect(contactLinks('+5511912345678')).toEqual({
      call: 'tel:+5511912345678',
      whatsapp: 'https://wa.me/5511912345678',
    })
  })

  it.each(['(11) 1234', '11912345678', '+55 11 91234-5678', '+0123456789', ''])('has no links for %j', (raw) => {
    expect(contactLinks(raw)).toBeNull()
  })
})
