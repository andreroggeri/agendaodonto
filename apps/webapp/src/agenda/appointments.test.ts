import { describe, expect, it } from 'vitest'
import type { Appointment } from '../api/generated/model'
import { status as statusTokens } from '../tokens'
import { calendarBounds, countOn, movedTimes, nextSlot, toCalendarEvent, todaySchedule, weekDays } from './appointments'

// Local times on Wednesday 2 December 2026.
const at = (hour: number, minute = 0) => new Date(2026, 11, 2, hour, minute)

const appointment = (id: number, start: Date, extra: Partial<Appointment> = {}): Appointment => ({
  id,
  patient: 1,
  patient_name: `Paciente ${id}`,
  patient_phone: '+5511900000000',
  patient_dental_plan_name: null,
  start: start.toISOString(),
  duration: 30,
  status: 'pending',
  reminders: [],
  ...extra,
})

describe('todaySchedule', () => {
  it('puts the next Appointment first and keeps the rest in time order', () => {
    const early = appointment(1, at(8))
    const late = appointment(2, at(15))
    const soon = appointment(3, at(11))

    const { next, rest } = todaySchedule([late, soon, early], at(10))

    expect(next).toBe(soon)
    expect(rest).toEqual([early, late])
  })

  it('counts an Appointment in progress as next', () => {
    const now = appointment(1, at(9, 45))

    expect(todaySchedule([now, appointment(2, at(11))], at(10)).next).toBe(now)
  })

  it('skips cancelled and no-show Appointments', () => {
    const cancelled = appointment(1, at(10, 30), { status: 'cancelled' })
    const noShow = appointment(2, at(11), { status: 'no_show' })
    const confirmed = appointment(3, at(12), { status: 'confirmed' })

    expect(todaySchedule([cancelled, noShow, confirmed], at(10)).next).toBe(confirmed)
  })

  it('has no next once the day is over', () => {
    const { next, rest } = todaySchedule([appointment(1, at(8))], at(18))

    expect(next).toBeNull()
    expect(rest).toHaveLength(1)
  })
})

describe('toCalendarEvent', () => {
  it('spans the duration and uses the status colors from the tokens', () => {
    const event = toCalendarEvent(appointment(7, at(9), { duration: 45, status: 'confirmed' }))

    expect(event).toMatchObject({
      id: '7',
      title: 'Paciente 7',
      start: at(9),
      end: at(9, 45),
      color: statusTokens.confirmed.solid,
      contrastColor: statusTokens.confirmed.onSolid,
    })
  })

  it.each([
    ['pending', statusTokens.pending],
    ['no_show', statusTokens.noShow],
    ['cancelled', statusTokens.cancelled],
  ] as const)('colors %s with its fixed color', (status, colors) => {
    expect(toCalendarEvent(appointment(1, at(9), { status })).color).toBe(colors.solid)
  })

  it('marks cancelled Appointments with the given class', () => {
    expect(toCalendarEvent(appointment(1, at(9), { status: 'cancelled' }), 'faded').className).toBe('faded')
    expect(toCalendarEvent(appointment(1, at(9)), 'faded').className).toBeUndefined()
  })
})

describe('movedTimes', () => {
  it('turns a dragged or resized event into start and duration', () => {
    expect(movedTimes({ start: at(14, 15), end: at(15, 45) })).toEqual({
      start: at(14, 15).toISOString(),
      duration: 90,
    })
  })
})

describe('nextSlot', () => {
  it.each([
    [at(10, 0), at(10, 30)],
    [at(10, 12), at(10, 30)],
    [at(10, 30), at(11)],
    [at(10, 50), at(11)],
  ])('from %s is %s', (now, slot) => {
    expect(nextSlot(now)).toEqual(slot)
  })
})

describe('calendarBounds', () => {
  const day = (date: number, hour: number, minute = 0) => new Date(2026, 11, date, hour, minute)

  it('is 07:00–20:00 without Sundays by default', () => {
    expect(calendarBounds([appointment(1, at(9))])).toEqual({
      slotMinTime: '07:00:00',
      slotMaxTime: '20:00:00',
      hiddenDays: [0],
    })
  })

  it('starts earlier for an early Appointment', () => {
    expect(calendarBounds([appointment(1, at(6, 30))]).slotMinTime).toBe('06:00:00')
  })

  it('ends later for an Appointment at or past 20:00', () => {
    expect(calendarBounds([appointment(1, at(20, 30))]).slotMaxTime).toBe('21:00:00')
    expect(calendarBounds([appointment(1, at(19, 45))]).slotMaxTime).toBe('21:00:00')
  })

  it('stops at midnight for an Appointment that runs past it', () => {
    expect(calendarBounds([appointment(1, at(23, 30), { duration: 60 })]).slotMaxTime).toBe('24:00:00')
  })

  it('shows Sunday when an Appointment falls on one', () => {
    // 6 December 2026 is a Sunday.
    expect(calendarBounds([appointment(1, day(6, 10))]).hiddenDays).toEqual([])
  })

  it('shows Sunday when the Clinic opens on Sunday', () => {
    expect(calendarBounds([], true).hiddenDays).toEqual([])
  })
})

describe('weekDays', () => {
  it('is Sunday to Saturday at local midnight', () => {
    const days = weekDays(at(10))

    expect(days[0]).toEqual(new Date(2026, 10, 29))
    expect(days[6]).toEqual(new Date(2026, 11, 5))
  })

  it('starts on the day itself on a Sunday', () => {
    expect(weekDays(new Date(2026, 11, 6, 18))[0]).toEqual(new Date(2026, 11, 6))
  })
})

describe('countOn', () => {
  it("counts the day's Appointments, leaving cancelled ones out", () => {
    const appointments = [
      appointment(1, at(8)),
      appointment(2, at(9), { status: 'no_show' }),
      appointment(3, at(10), { status: 'cancelled' }),
      appointment(4, new Date(2026, 11, 3, 8)),
    ]

    expect(countOn(appointments, new Date(2026, 11, 2))).toBe(2)
  })
})
