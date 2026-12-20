import { UnstyledButton } from '@mantine/core'
import { useRef, type TouchEvent } from 'react'
import type { Appointment } from '../api/generated/model'
import { countOn, sameDay, startOf } from './appointments'
import classes from './Agenda.module.css'

type Props = {
  days: Date[] // Sunday to Saturday
  selected: Date
  today: Date
  // The week's Appointments, or undefined while they load.
  appointments: readonly Appointment[] | undefined
  opensOnSunday: boolean
  onSelect: (day: Date) => void
  onWeek: (weeks: -1 | 1) => void
}

// A sideways swipe at least this long moves a week.
const SWIPE_MIN = 48

// The phone's week: one button per day with how many Patients are coming. Sunday shows only when
// the Clinic opens on Sunday, it has Appointments or it is the selected day, like the laptop calendar.
export function WeekStrip({ days, selected, today, appointments, opensOnSunday, onSelect, onWeek }: Props) {
  const touch = useRef<{ x: number; y: number } | null>(null)
  const shown = days.filter(
    (day) =>
      day.getDay() !== 0 ||
      opensOnSunday ||
      sameDay(day, selected) ||
      appointments?.some((a) => sameDay(startOf(a), day)),
  )

  const onTouchStart = (event: TouchEvent) => {
    const { clientX, clientY } = event.touches[0]
    touch.current = { x: clientX, y: clientY }
  }
  const onTouchEnd = (event: TouchEvent) => {
    const start = touch.current
    touch.current = null
    if (!start) return
    const dx = event.changedTouches[0].clientX - start.x
    const dy = event.changedTouches[0].clientY - start.y
    if (Math.abs(dx) >= SWIPE_MIN && Math.abs(dx) > Math.abs(dy)) onWeek(dx < 0 ? 1 : -1)
  }

  return (
    <div
      className={classes.strip}
      // A <fieldset> is for form controls and brings its own border and padding.
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
      role="group"
      aria-label="Dias da semana"
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
    >
      {shown.map((day) => {
        const count = appointments ? countOn(appointments, day) : null
        const countText = count === null ? 'carregando' : count === 1 ? '1 consulta' : `${count} consultas`
        return (
          <UnstyledButton
            key={day.getTime()}
            className={classes.stripDay}
            data-today={sameDay(day, today) || undefined}
            aria-pressed={sameDay(day, selected)}
            aria-label={`${day.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })}, ${countText}`}
            onClick={() => onSelect(day)}
          >
            <span className={classes.stripWeekday}>
              {day.toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', '')}
            </span>
            <span className={`${classes.stripDate} ao-num`}>{day.getDate()}</span>
            <span className={`${classes.stripCount} ao-num`}>{count ? count : '–'}</span>
          </UnstyledButton>
        )
      })}
    </div>
  )
}
